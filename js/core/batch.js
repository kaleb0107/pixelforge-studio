// Batch: fila de processamento + lote de imagens sobre o pipeline real
// (processing.js). Puro/testável em Node: sem DOM, sem dependências.
// A UI (js/ui/protools.js) decodifica arquivos e entrega pixels RGBA;
// aqui só entram imagens ImageData-like {data, width, height}.
import { processImage } from './processing.js';

/** Cede o controle ao event loop (a UI respira entre um item e outro). */
export const yieldToEventLoop = () => new Promise((resolve) => setTimeout(resolve, 0));

function cancelledError() {
  const err = new Error('Cancelado pelo usuário.');
  err.name = 'AbortError';
  err.cancelled = true;
  return err;
}
const isAbortError = (err) => Boolean(err) && (err.cancelled === true || err.name === 'AbortError');

/**
 * Fila de jobs assíncronos com concorrência limitada.
 *
 * Job: { name, run } — run recebe { signal, index, name } (signal é um
 * AbortSignal de verdade quando o ambiente tem AbortController; jobs
 * longos podem ouvi-lo, jobs curtos podem ignorar) e devolve o resultado
 * (ou uma Promise dele). Erro de um job NÃO derruba a fila: vira um
 * resultado { ok:false, error } na posição dele.
 *
 * @param {object} [opts]
 * @param {number} [opts.concurrency=1] jobs simultâneos (1..16).
 * @param {(event:object)=>void} [opts.onProgress] chamado em cada
 *   mudança: { phase:'added'|'start'|'done'|'error'|'cancelled'|'finish',
 *   done, total, percent, current, index, name, status, succeeded,
 *   failed, cancelled, result?, error? }. `done` conta itens finalizados
 *   (sucesso + erro + cancelados); `current` é o nome do item que acabou
 *   de começar/terminar (null no finish). Exceção no callback é ignorada
 *   para não derrubar a fila.
 * @returns {{add, run, cancel, clear, getState, getResults}}
 *   add(job) -> índice do job (pode adicionar durante a execução; o
 *   total cresce). run() -> Promise com os resultados NA ORDEM de
 *   entrada: [{ index, name, status:'done'|'error'|'cancelled', ok,
 *   result?, error? }]. Chamar run() de novo durante a execução devolve
 *   a mesma Promise; depois de terminar, só roda de novo se houver job
 *   novo pendente. cancel() marca os pendentes como cancelados e aborta
 *   o signal dos que estão rodando (quem ignorar o signal e resolver
 *   conta como concluído; quem rejeitar por abort conta como cancelado).
 *   A Promise de run() nunca rejeita por erro/cancelamento de job.
 */
export function createBatchQueue(opts = {}) {
  const concurrency = Math.max(1, Math.min(16, Math.floor(opts.concurrency ?? 1) || 1));
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;

  const entries = []; // {index,name,run,status,result,error}
  let running = false;
  let cancelRequested = false;
  let controller = null;
  let runPromise = null;

  const counts = () => {
    let succeeded = 0, failed = 0, cancelled = 0, active = 0, pending = 0;
    for (const e of entries) {
      if (e.status === 'done') succeeded++;
      else if (e.status === 'error') failed++;
      else if (e.status === 'cancelled') cancelled++;
      else if (e.status === 'running') active++;
      else pending++;
    }
    return { succeeded, failed, cancelled, active, pending };
  };
  const emit = (phase, entry) => {
    if (!onProgress) return;
    const c = counts();
    const done = c.succeeded + c.failed + c.cancelled;
    const total = entries.length;
    try {
      onProgress({
        phase,
        done,
        total,
        percent: total ? Math.round((done / total) * 100) : 100,
        current: entry ? entry.name : null,
        index: entry ? entry.index : null,
        name: entry ? entry.name : null,
        status: entry ? entry.status : null,
        ...c,
        ...(entry && entry.status === 'done' ? { result: entry.result } : {}),
        ...(entry && (entry.status === 'error' || entry.status === 'cancelled')
          ? { error: entry.error } : {}),
      });
    } catch { /* callback da UI não pode derrubar a fila */ }
  };

  function add(job) {
    if (!job || typeof job.run !== 'function') {
      throw new Error('createBatchQueue.add: job precisa de {name, run: async () => resultado}.');
    }
    const entry = {
      index: entries.length,
      name: String(job.name ?? `Item ${entries.length + 1}`),
      run: job.run,
      status: 'pending',
      result: undefined,
      error: undefined,
    };
    entries.push(entry);
    emit('added', entry);
    return entry.index;
  }

  async function worker() {
    for (;;) {
      if (cancelRequested) return;
      const entry = entries.find((e) => e.status === 'pending');
      if (!entry) return;
      entry.status = 'running';
      emit('start', entry);
      try {
        entry.result = await entry.run({
          signal: controller ? controller.signal : undefined,
          index: entry.index,
          name: entry.name,
        });
        entry.status = 'done';
        emit('done', entry);
      } catch (err) {
        if (cancelRequested && isAbortError(err)) {
          entry.status = 'cancelled';
          entry.error = isAbortError(err) ? err : cancelledError();
          emit('cancelled', entry);
        } else {
          entry.status = 'error';
          entry.error = err instanceof Error ? err : new Error(String(err));
          emit('error', entry);
        }
      }
    }
  }

  function run() {
    if (running && runPromise) return runPromise;
    if (!entries.some((e) => e.status === 'pending')) {
      return Promise.resolve(getResults());
    }
    running = true;
    cancelRequested = false;
    controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    runPromise = (async () => {
      try {
        // Laço externo: job adicionado durante a execução (add) também
        // roda nesta mesma chamada, mesmo se um worker já tiver saído.
        while (!cancelRequested && entries.some((e) => e.status === 'pending')) {
          const workers = Array.from(
            { length: Math.min(concurrency, entries.length) },
            () => worker(),
          );
          await Promise.all(workers);
        }
      } finally {
        running = false;
        emit('finish', null);
      }
      return getResults();
    })();
    return runPromise;
  }

  function cancel() {
    if (!running && !entries.some((e) => e.status === 'pending')) return false;
    cancelRequested = true;
    if (controller) controller.abort();
    for (const entry of entries) {
      if (entry.status === 'pending') {
        entry.status = 'cancelled';
        entry.error = cancelledError();
        emit('cancelled', entry);
      }
    }
    return true;
  }

  function clear() {
    if (running) return false;
    entries.length = 0;
    cancelRequested = false;
    runPromise = null;
    return true;
  }

  function getResults() {
    return entries.map((e) => ({
      index: e.index,
      name: e.name,
      status: e.status,
      ok: e.status === 'done',
      ...(e.status === 'done' ? { result: e.result } : {}),
      ...(e.status === 'error' || e.status === 'cancelled' ? { error: e.error } : {}),
      ...(e.status === 'cancelled' ? { cancelled: true } : {}),
    }));
  }

  function getState() {
    const c = counts();
    const done = c.succeeded + c.failed + c.cancelled;
    return {
      total: entries.length,
      done,
      percent: entries.length ? Math.round((done / entries.length) * 100) : 100,
      running,
      cancelRequested,
      current: entries.filter((e) => e.status === 'running').map((e) => e.name),
      ...c,
    };
  }

  return { add, run, cancel, clear, getState, getResults };
}

/**
 * Processa um lote de imagens com o pipeline real (processImage).
 *
 * @param {Array<{name?:string, image?:object, data?:object, width?:number, height?:number}>} items
 *   Cada item traz a imagem em `item.image` ou direto no item
 *   ({data:RGBA, width, height}). Item inválido vira erro isolado.
 * @param {object|string} [pipelineConfig] config do processImage
 *   (ou nome de preset dele, ex. '16-bit'). Pode ser também a config de
 *   um preset profissional de library.js (presetToPipelineConfig).
 * @param {(image:object, config:object, item:object, index:number)=>any} [processFn]
 *   Substituto opcional do processImage (a UI usa para atualizar a linha
 *   do arquivo e ainda chamar o pipeline de verdade). Sem ele, usa
 *   processImage direto.
 * @param {object} [opts] { concurrency=1, onProgress, yieldFn, onQueue }
 *   yieldFn é aguardado ENTRE itens (não antes do primeiro) para não
 *   travar a UI; padrão cede via setTimeout(0). Injetável para teste.
 *   onQueue(queue) entrega a fila (para cancelar de fora).
 * @returns {Promise<Array<{index,name,status,ok,result?,error?,cancelled?}>>}
 *   Resultados na ordem de entrada; result é o retorno do pipeline
 *   ({image, palette, stats} no caminho padrão). A Promise tem métodos
 *   extras: .cancel() e .queue.
 */
export function processImageBatch(items, pipelineConfig = {}, processFn = null, opts = {}) {
  if (!Array.isArray(items)) {
    throw new Error('processImageBatch: items precisa ser um array de {name, image}.');
  }
  if (typeof pipelineConfig === 'function' && processFn === null) {
    processFn = pipelineConfig;
    pipelineConfig = {};
  }
  const runOne = typeof processFn === 'function'
    ? processFn
    : (image, config) => processImage(image, config);
  const yieldFn = typeof opts.yieldFn === 'function' ? opts.yieldFn : yieldToEventLoop;

  const queue = createBatchQueue({
    concurrency: opts.concurrency ?? 1,
    onProgress: opts.onProgress,
  });
  items.forEach((item, index) => {
    const name = String(item?.name ?? `Imagem ${index + 1}`);
    queue.add({
      name,
      run: async () => {
        if (index > 0) await yieldFn(index);
        const image = item?.image ?? item;
        if (!image || !image.data || !image.width || !image.height) {
          throw new Error(`"${name}": imagem inválida (esperado {data:RGBA, width, height}).`);
        }
        return runOne(image, pipelineConfig, item, index);
      },
    });
  });
  if (typeof opts.onQueue === 'function') opts.onQueue(queue);

  const promise = queue.run();
  promise.cancel = () => queue.cancel();
  promise.queue = queue;
  return promise;
}

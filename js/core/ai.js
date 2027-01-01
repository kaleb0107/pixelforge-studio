// Provedor de IA real (núcleo, sem DOM — fetch injetável para testes).
//
// Provedores:
// - 'pollinations' (padrão): Pollinations Classic gratuito, sem chave.
//   GET https://image.pollinations.ai/prompt/{prompt}?width=&height=&seed=&model=sana
//   Limites conhecidos do plano gratuito: área máxima ~768x768,
//   ~1 imagem a cada 45s por IP; ao exceder, HTTP 402 com Retry-After.
//   A imagem vem com um logo pequeno no canto inferior — ver
//   POLLINATIONS_INFO.logoWarning e a opção cropBorder.
// - 'custom': endpoint compatível com a API da OpenAI
//   (POST {endpoint}/images/generations), endpoint/modelo/chave do usuário.
// - 'local-onnx': NÃO conectado. Lança erro claro; nunca fingimos gerar.
//
// Sem retry automático: erro (incl. 402) vira AiProviderError tipado com
// status e retryAfterSeconds quando o provedor informa. Quem chama decide
// se espera e tenta de novo (respeitando o rate limit).
import { styleById } from './color.js';

export const POLLINATIONS_INFO = Object.freeze({
  id: 'pollinations',
  name: 'Pollinations Classic (gratuito, sem chave)',
  requiresKey: false,
  baseUrl: 'https://image.pollinations.ai/prompt/',
  defaultModel: 'sana',
  maxArea: 768 * 768,
  rateLimit: 'Cerca de 1 imagem a cada 45 segundos por IP no plano gratuito; ao exceder, o provedor responde HTTP 402 com Retry-After.',
  logoWarning: 'A imagem gratuita do Pollinations vem com um logo pequeno no canto inferior. Ative "recortar borda inferior" (cropBorder) para remover a faixa de baixo no pós-processamento, ou use um provedor próprio.',
  cropBottomFraction: 0.08,
});

export const AI_PROVIDERS = Object.freeze([
  { id: 'pollinations', name: POLLINATIONS_INFO.name, requiresKey: false, connected: true },
  { id: 'custom', name: 'Provedor próprio (compatível com OpenAI)', requiresKey: true, connected: true },
  { id: 'local-onnx', name: 'Modelo local (ONNX no navegador)', requiresKey: false, connected: false },
]);

export class AiProviderError extends Error {
  constructor(message, { code = 'provider-error', status = null, retryAfterSeconds = null, provider = null } = {}) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code; // 'rate-limit' | 'http' | 'network' | 'not-connected' | 'config' | 'bad-response'
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.provider = provider;
  }
}

// ---- Prompt ---------------------------------------------------------------

const CATEGORY_DIRECTIVES = {
  character: 'single full-body character sprite, centered, standing pose, clear silhouette',
  sprite: 'single game sprite, centered, clear silhouette',
  item: 'single item icon, centered, clear silhouette',
  icon: 'single game icon, centered, clear silhouette',
  tile: 'seamless game tile texture, top-down view',
  background: 'game background scene, no characters in the foreground',
  portrait: 'character portrait, head and shoulders, centered',
  scene: 'game scene, clear composition',
};

/**
 * Monta o prompt final acrescentando diretivas de pixel art ao texto do
 * usuário. Não inclui nenhum dado pessoal — só o prompt, o estilo e a
 * categoria escolhidos.
 * @param {string} userPrompt
 * @param {{style?: string|{name:string}, category?: string}} [opts]
 *   style: id de um preset de STYLES (ex.: '16bit-rpg') ou objeto {name}.
 */
export function buildPrompt(userPrompt, opts = {}) {
  const base = String(userPrompt ?? '').trim();
  if (!base) throw new AiProviderError('Escreva um prompt antes de gerar.', { code: 'config' });
  const parts = [base];
  const category = CATEGORY_DIRECTIVES[String(opts.category || 'sprite').toLowerCase()]
    || CATEGORY_DIRECTIVES.sprite;
  parts.push(category);
  if (opts.style) {
    const name = typeof opts.style === 'string' ? styleById(opts.style)?.name : opts.style.name;
    // styleById cai num padrão para id desconhecido; só usa se o id bater.
    const known = typeof opts.style !== 'string' || styleById(opts.style)?.id === opts.style;
    if (name && known) parts.push(`${name} style`);
  }
  parts.push(
    'pixel art',
    'clean dark outline',
    'limited color palette',
    'crisp hard edges, no blur, no anti-aliasing',
    'transparent background if supported, otherwise plain solid background, easy to cut out',
    'no text, no watermark, no logo',
  );
  return parts.join(', ');
}

// ---- Pollinations ---------------------------------------------------------

/** Reduz w/h proporcionalmente se a área passar do teto do plano gratuito. */
export function clampPollinationsSize(width = 512, height = 512) {
  let w = Math.max(64, Math.round(Number(width) || 512));
  let h = Math.max(64, Math.round(Number(height) || 512));
  const area = w * h;
  if (area > POLLINATIONS_INFO.maxArea) {
    const scale = Math.sqrt(POLLINATIONS_INFO.maxArea / area);
    w = Math.max(64, Math.floor(w * scale));
    h = Math.max(64, Math.floor(h * scale));
  }
  return { width: w, height: h };
}

export function buildPollinationsUrl({ prompt, width = 512, height = 512, seed, model } = {}) {
  if (!String(prompt ?? '').trim()) {
    throw new AiProviderError('Escreva um prompt antes de gerar.', { code: 'config', provider: 'pollinations' });
  }
  const size = clampPollinationsSize(width, height);
  const params = new URLSearchParams({
    width: String(size.width),
    height: String(size.height),
  });
  if (seed !== undefined && seed !== null && seed !== '') params.set('seed', String(Math.trunc(Number(seed))));
  params.set('model', model || POLLINATIONS_INFO.defaultModel);
  return `${POLLINATIONS_INFO.baseUrl}${encodeURIComponent(prompt)}?${params.toString()}`;
}

/** Retry-After pode vir em segundos ou como data HTTP. Retorna segundos ou null. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value === null || value === undefined || value === '') return null;
  const secs = Number(value);
  if (Number.isFinite(secs)) return Math.max(0, Math.ceil(secs));
  const when = Date.parse(value);
  if (Number.isFinite(when)) return Math.max(0, Math.ceil((when - now) / 1000));
  return null;
}

// ---- Configuração ---------------------------------------------------------

/**
 * null = pronto para gerar; senão, o motivo (para a UI mostrar).
 * Sem provedor informado e sem nenhum campo custom preenchido, o padrão
 * é o Pollinations (sem chave) — pronto. Se o usuário começou a preencher
 * endpoint/modelo/chave, tratamos como provedor 'custom' incompleto.
 */
export function aiConfigProblem(cfg = {}) {
  const provider = cfg?.provider
    || (cfg?.endpoint || cfg?.model || cfg?.apiKey ? 'custom' : 'pollinations');
  if (provider === 'pollinations') return null;
  if (provider === 'local-onnx') {
    return 'Modelo local (ONNX) ainda não conectado: nenhum modelo foi baixado/carregado neste aparelho.';
  }
  if (provider !== 'custom') return `Provedor de IA desconhecido: “${provider}”.`;
  if (!cfg?.endpoint) return 'Nenhum modelo conectado: informe o endpoint do provedor.';
  if (!cfg?.model) return 'Nenhum modelo conectado: informe o nome do modelo.';
  if (!cfg?.apiKey) return 'Nenhum modelo conectado: informe sua chave de API.';
  try {
    const url = new URL(cfg.endpoint);
    if (!/^https?:$/.test(url.protocol)) return 'Endpoint inválido: use http(s)://.';
  } catch {
    return 'Endpoint inválido: confira o endereço (ex.: https://api.openai.com/v1).';
  }
  return null;
}

// ---- Recorte da borda inferior (logo) -------------------------------------

/**
 * Recorta a faixa inferior de um buffer RGBA puro (remove o logo do canto).
 * @returns {{rgba: Uint8ClampedArray, width:number, height:number, croppedRows:number}}
 */
export function cropRgbaBottom(rgba, width, height, fraction = POLLINATIONS_INFO.cropBottomFraction) {
  if (!rgba || rgba.length !== width * height * 4) {
    throw new Error('cropRgbaBottom: buffer RGBA não bate com as dimensões.');
  }
  const f = Math.max(0, Math.min(0.5, Number(fraction) || 0));
  const croppedRows = Math.floor(height * f);
  const newHeight = Math.max(1, height - croppedRows);
  return {
    rgba: rgba.slice(0, width * newHeight * 4),
    width,
    height: newHeight,
    croppedRows: height - newHeight,
  };
}

// ---- Geração --------------------------------------------------------------

async function readError(response, provider) {
  const retryAfterSeconds = parseRetryAfter(response.headers?.get?.('retry-after'));
  let detail = '';
  try {
    const text = await response.text();
    try { detail = JSON.parse(text)?.error?.message || ''; } catch { detail = text.slice(0, 300); }
  } catch { /* corpo ilegível: fica só o status */ }
  if (response.status === 402 || response.status === 429) {
    const wait = retryAfterSeconds !== null
      ? ` Espere cerca de ${retryAfterSeconds}s e tente de novo.`
      : ' Espere um pouco (limite do plano gratuito: ~1 imagem/45s) e tente de novo.';
    return new AiProviderError(
      `Limite do provedor atingido (HTTP ${response.status}).${wait}${detail ? ` Detalhe: ${detail}` : ''}`,
      { code: 'rate-limit', status: response.status, retryAfterSeconds, provider },
    );
  }
  return new AiProviderError(
    `Provedor respondeu ${response.status}${detail ? `: ${detail}` : ''}`,
    { code: 'http', status: response.status, retryAfterSeconds, provider },
  );
}

function base64ToBlob(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/png' });
}

/**
 * Gera uma imagem de verdade no provedor escolhido. Sem retry automático.
 * @param {object} opts
 * @param {string} opts.prompt texto do usuário (diretivas são acrescentadas,
 *   a menos que opts.rawPrompt seja true)
 * @param {string} [opts.style] id de preset de estilo
 * @param {string} [opts.category] 'character'|'sprite'|'item'|'tile'|...
 * @param {number} [opts.width=512] @param {number} [opts.height=512]
 * @param {number} [opts.seed] mesma seed + mesmo prompt = mesma imagem
 *   (variações = seeds diferentes)
 * @param {'pollinations'|'custom'|'local-onnx'} [opts.provider='pollinations']
 * @param {string} [opts.endpoint] @param {string} [opts.model] @param {string} [opts.apiKey]
 * @param {boolean} [opts.cropBorder] pede recorte da borda inferior (logo);
 *   o núcleo só registra a intenção em result.cropBorder — quem tem canvas
 *   (js/ui/ai.js) aplica; em buffers puros use cropRgbaBottom.
 * @param {Function} [opts.fetchImpl] injetável para testes
 * @returns {Promise<{blob:Blob, provider:string, model:string, seed:(number|null),
 *   width:number, height:number, prompt:string, url:(string|null),
 *   cropBorder:boolean, cropBottomFraction:number, warnings:string[]}>}
 */
export async function generateImage(opts = {}) {
  const provider = opts.provider || 'pollinations';
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new AiProviderError('fetch indisponível neste ambiente.', { code: 'network', provider });
  }
  const prompt = opts.rawPrompt ? String(opts.prompt ?? '').trim() : buildPrompt(opts.prompt, opts);
  if (!prompt) throw new AiProviderError('Escreva um prompt antes de gerar.', { code: 'config', provider });
  const seed = (opts.seed === undefined || opts.seed === null || opts.seed === '')
    ? null : Math.trunc(Number(opts.seed));
  const warnings = [];
  const cropBorder = Boolean(opts.cropBorder);
  const base = {
    provider, seed, prompt, url: null, cropBorder,
    cropBottomFraction: POLLINATIONS_INFO.cropBottomFraction, warnings,
  };

  if (provider === 'local-onnx') {
    throw new AiProviderError(
      'Modelo local (ONNX) ainda não conectado: nenhum modelo foi baixado/carregado neste aparelho. Use o Pollinations (grátis, sem chave) ou um provedor próprio.',
      { code: 'not-connected', provider },
    );
  }

  if (provider === 'pollinations') {
    const { width, height } = clampPollinationsSize(opts.width ?? 512, opts.height ?? 512);
    if (width !== Math.round(opts.width ?? 512) || height !== Math.round(opts.height ?? 512)) {
      warnings.push(`Tamanho reduzido para ${width}x${height} (teto de área do plano gratuito: ~768x768).`);
    }
    warnings.push(POLLINATIONS_INFO.logoWarning, POLLINATIONS_INFO.rateLimit);
    const url = buildPollinationsUrl({ prompt, width, height, seed, model: opts.model });
    let response;
    try {
      response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'image/*' } });
    } catch (err) {
      throw new AiProviderError(`Não consegui falar com o Pollinations (${err.message}). Confira a internet.`,
        { code: 'network', provider });
    }
    if (!response.ok) throw await readError(response, provider);
    const type = response.headers?.get?.('content-type') || '';
    if (type && !type.startsWith('image/')) {
      const retryAfterSeconds = parseRetryAfter(response.headers?.get?.('retry-after'));
      throw new AiProviderError(
        `Pollinations respondeu ${response.status} sem imagem (content-type: ${type}).`,
        { code: 'bad-response', status: response.status, retryAfterSeconds, provider });
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0) {
      throw new AiProviderError('Pollinations respondeu sem imagem (arquivo vazio).',
        { code: 'bad-response', status: response.status, provider });
    }
    return { ...base, blob, model: opts.model || POLLINATIONS_INFO.defaultModel, width, height, url };
  }

  if (provider === 'custom') {
    const problem = aiConfigProblem({ ...opts, provider: 'custom' });
    if (problem) throw new AiProviderError(problem, { code: 'config', provider });
    const width = Math.max(64, Math.round(Number(opts.width) || 512));
    const height = Math.max(64, Math.round(Number(opts.height) || 512));
    const endpoint = String(opts.endpoint).replace(/\/+$/, '');
    const body = {
      model: opts.model, prompt, size: `${width}x${height}`, n: 1, response_format: 'b64_json',
    };
    if (seed !== null) body.seed = seed;
    let response;
    try {
      response = await fetchImpl(`${endpoint}/images/generations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new AiProviderError(`Não consegui falar com o provedor (${err.message}). Confira endpoint e internet.`,
        { code: 'network', provider });
    }
    if (!response.ok) throw await readError(response, provider);
    let data = null;
    try { data = await response.json(); } catch { /* tratado abaixo */ }
    const item = data?.data?.[0];
    let blob = null;
    if (item?.b64_json) blob = base64ToBlob(item.b64_json);
    else if (item?.url) {
      const imgRes = await fetchImpl(item.url);
      if (!imgRes.ok) throw await readError(imgRes, provider);
      blob = await imgRes.blob();
    }
    if (!blob) {
      throw new AiProviderError('Provedor respondeu sem imagem (sem b64_json nem url).',
        { code: 'bad-response', status: response.status, provider });
    }
    return { ...base, blob, model: opts.model, width, height, url: item?.url || null };
  }

  throw new AiProviderError(`Provedor de IA desconhecido: “${provider}”. Use 'pollinations', 'custom' ou 'local-onnx'.`,
    { code: 'config', provider });
}

/**
 * Variações = mesmo prompt, seeds diferentes (seedBase, seedBase+1, ...).
 * Sequencial de propósito (rate limit do plano gratuito); para no primeiro
 * erro e devolve o que já gerou junto do erro, sem retry automático.
 * @returns {Promise<{results:object[], error:(AiProviderError|null)}>}
 */
export async function generateVariations(opts = {}, count = 4) {
  const n = Math.max(1, Math.min(8, Math.floor(Number(count) || 1)));
  const seedBase = (opts.seed === undefined || opts.seed === null)
    ? Math.floor(Math.random() * 1e9) : Math.trunc(Number(opts.seed));
  const results = [];
  for (let i = 0; i < n; i++) {
    try {
      results.push(await generateImage({ ...opts, seed: seedBase + i }));
    } catch (error) {
      return { results, error };
    }
  }
  return { results, error: null };
}

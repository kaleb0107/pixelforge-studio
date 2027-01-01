// Provedor de IA modular: qualquer endpoint compatível com a API da
// OpenAI, rota POST {endpoint}/images/generations.
// Sem endpoint/modelo/chave configurados, a geração fica desabilitada
// com o motivo explícito — nunca simulamos uma imagem.

export function aiConfigProblem(cfg) {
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

/**
 * Chama o provedor de verdade. Retorna um Blob de imagem.
 * Lança Error com a mensagem do provedor em caso de falha.
 */
export async function generateImage(cfg, prompt, size = '1024x1024') {
  const problem = aiConfigProblem(cfg);
  if (problem) throw new Error(problem);
  const base = cfg.endpoint.replace(/\/+$/, '');
  let response;
  try {
    response = await fetch(`${base}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({ model: cfg.model, prompt, size, n: 1, response_format: 'b64_json' }),
    });
  } catch (err) {
    throw new Error(`Não consegui falar com o provedor (${err.message}). Confira endpoint e internet.`);
  }
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* resposta não-JSON tratada abaixo */ }
  if (!response.ok) {
    const msg = data?.error?.message || text.slice(0, 300) || response.statusText;
    throw new Error(`Provedor respondeu ${response.status}: ${msg}`);
  }
  const item = data?.data?.[0];
  if (item?.b64_json) {
    const bin = atob(item.b64_json);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  }
  if (item?.url) {
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) throw new Error(`Provedor gerou, mas baixar a imagem falhou (${imgRes.status}).`);
    return imgRes.blob();
  }
  throw new Error('Provedor respondeu sem imagem (sem b64_json nem url).');
}

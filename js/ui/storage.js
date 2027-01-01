// Persistência local: autosave em IndexedDB (projeto pode passar do
// limite do localStorage), com fallback para localStorage. Config de IA
// e tema ficam no localStorage (pequenos). Nada sai do aparelho.

const DB_NAME = 'pixelforge-studio';
const STORE = 'autosave';
const KEY = 'current-project';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb(op, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, op === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore(STORE);
    const req = op === 'get' ? store.get(KEY)
      : op === 'put' ? store.put(value, KEY)
        : store.delete(KEY);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

export async function saveAutosave(jsonText) {
  try {
    await idb('put', jsonText);
  } catch {
    try { localStorage.setItem(`pf:${KEY}`, jsonText); } catch { /* aparelho cheio: autosave é best-effort */ }
  }
  // Pede persistência para o navegador não apagar o autosave à toa.
  try { await navigator.storage?.persist?.(); } catch { /* opcional */ }
}
export async function loadAutosave() {
  try {
    const fromDb = await idb('get');
    if (fromDb) return fromDb;
  } catch { /* cai para localStorage */ }
  try { return localStorage.getItem(`pf:${KEY}`); } catch { return null; }
}
export async function clearAutosave() {
  try { await idb('delete'); } catch { /* ignore */ }
  try { localStorage.removeItem(`pf:${KEY}`); } catch { /* ignore */ }
}

// ---- Configuração do provedor de IA (só local) ----
const AI_KEY = 'pf:ai-provider';
export function loadAiConfig() {
  try { return JSON.parse(localStorage.getItem(AI_KEY) || 'null') || { endpoint: '', model: '', apiKey: '' }; }
  catch { return { endpoint: '', model: '', apiKey: '' }; }
}
export function saveAiConfig(cfg) {
  localStorage.setItem(AI_KEY, JSON.stringify(cfg));
}
export function clearAiConfig() {
  localStorage.removeItem(AI_KEY);
}

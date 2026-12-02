/**
 * api.js — comunicazione con il foglio Google (tramite Apps Script) e cache locale.
 *
 * Lettura:  GET  apiUrl            → { ok, games: [...] }
 * Scrittura: POST apiUrl (JSON)    → { ok, id? } oppure { ok: false, error }
 *   azioni: check (verifica PIN), save (aggiunge o aggiorna), delete
 *
 * Le POST vengono inviate come testo semplice: così il browser non fa la
 * richiesta preliminare CORS, che Apps Script non sa gestire.
 */
import { CONFIG } from '../config.js';

const store = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* spazio pieno o navigazione privata */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* niente */ }
  },
};

export const hasApi = Boolean(CONFIG.apiUrl && CONFIG.apiUrl.trim());

/** Errore con un codice leggibile (es. "pin", "esiste", "rete"). */
export class ApiError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

/** Ultima lista salvata nel browser, per mostrare subito qualcosa. */
export function readCache() {
  const list = store.get(CONFIG.storage.cache);
  return Array.isArray(list) ? list : null;
}

/** Scarica la lista aggiornata dal foglio e la salva in cache. */
export async function fetchGames({ timeout = 15000 } = {}) {
  if (!hasApi) return fetchFallback();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const url = `${CONFIG.apiUrl}${CONFIG.apiUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
    const res = await fetch(url, { signal: ctrl.signal });
    const json = await res.json();
    if (!json.ok || !Array.isArray(json.games)) throw new ApiError('risposta');
    store.set(CONFIG.storage.cache, json.games);
    return json.games;
  } catch (err) {
    throw err instanceof ApiError ? err : new ApiError('rete', err.message);
  } finally {
    clearTimeout(timer);
  }
}

/** Copia di riserva inclusa nel sito (sola lettura). */
export async function fetchFallback() {
  const res = await fetch(CONFIG.fallbackUrl);
  if (!res.ok) throw new ApiError('riserva');
  return res.json();
}

/* ---------- PIN dell'area riservata ---------- */

/* Il PIN non viene mai salvato: dopo l'accesso lo script restituisce un "gettone"
   (firma del PIN con una chiave segreta) e il browser conserva solo quello. */
export const getToken = () => store.get(CONFIG.storage.token) || '';
export const saveToken = token => store.set(CONFIG.storage.token, token);
export const clearToken = () => store.remove(CONFIG.storage.token);
store.remove('collezione:pin'); // pulizia: versioni precedenti salvavano il PIN

/**
 * Invia un'azione di scrittura al foglio.
 * @param {object} auth  { pin } solo al primo accesso, altrimenti il gettone salvato
 */
async function post(body, auth = { token: getToken() }) {
  if (!hasApi) throw new ApiError('offline');
  let json;
  try {
    const res = await fetch(CONFIG.apiUrl, { method: 'POST', body: JSON.stringify({ ...body, ...auth }) });
    json = await res.json();
  } catch (err) {
    throw new ApiError('rete', err.message);
  }
  if (!json.ok) throw new ApiError(json.error || 'errore');
  return json;
}

export const checkPin = pin => post({ action: 'check' }, { pin });      // → { ok, token, docUrl }
export const checkToken = () => post({ action: 'check' });               // → { ok, token, docUrl }
export const saveGame = (id, game) => post({ action: 'save', id, game });
export const deleteGame = id => post({ action: 'delete', id });
export const importGames = games => post({ action: 'import', games });  // → { ok, added, skipped }
export const updateDocument = () => post({ action: 'doc' });            // → { ok, docUrl }

/* ---------- Filtri salvati ---------- */

export const loadFilters = () => store.get(CONFIG.storage.filters);
export const saveFilters = filters => store.set(CONFIG.storage.filters, filters);

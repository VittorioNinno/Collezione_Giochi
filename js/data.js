/**
 * data.js — costanti del catalogo e conversione dei dati.
 *
 * Il foglio (tramite Apps Script) restituisce record compatti:
 *   { id, t: titolo, s: sezione (c|a|s|w), pl: giocatori, dl: durata,
 *     e: età, f: difficoltà, g: [categorie], x: descrizione }
 * normalizeGame() li trasforma negli oggetti usati dall'interfaccia.
 */

/** Sezioni del catalogo. `code` è la lettera salvata nel foglio. */
export const STATUSES = [
  { id: 'collezione', code: 'c', label: 'Collezione', icon: 'ti-box' },
  { id: 'arrivo',     code: 'a', label: 'In arrivo',  icon: 'ti-truck-delivery' },
  { id: 'sviluppo',   code: 's', label: 'In sviluppo', icon: 'ti-tools' },
  { id: 'wishlist',   code: 'w', label: 'Wishlist',   icon: 'ti-heart' },
  { id: 'tutto',      code: null, label: 'Tutto',     icon: 'ti-layout-grid' },
];

const CODE_TO_STATUS = Object.fromEntries(STATUSES.filter(s => s.code).map(s => [s.code, s.id]));
export const STATUS_TO_CODE = Object.fromEntries(STATUSES.filter(s => s.code).map(s => [s.id, s.code]));

export const SORTS = [
  { id: 'az',         label: 'Dalla A alla Z' },
  { id: 'duration',   label: 'Più brevi prima' },
  { id: 'easy',       label: 'Più facili prima' },
  { id: 'hard',       label: 'Più impegnativi prima' },
];

/** Scorciatoie "Stasera": ognuna ha una funzione che dice se un gioco va bene. */
export const PRESETS = [
  { id: 'per-due',     label: 'Per due',        icon: 'ti-swords',       test: g => g.minPlayers <= 2 && g.maxPlayers >= 2 },
  { id: 'party',       label: 'Party e gruppi', icon: 'ti-confetti',     test: g => g.tags.includes('Party game') || g.maxPlayers >= 6 },
  { id: 'cooperativi', label: 'Cooperativi',    icon: 'ti-shield-heart', test: g => g.tags.includes('Cooperativo') },
  { id: 'veloci',      label: 'Partite veloci', icon: 'ti-bolt',         test: g => g.maxMinutes <= 30 },
  { id: 'lunghe',      label: 'Serate lunghe',  icon: 'ti-moon-stars',   test: g => g.maxMinutes >= 60 },
  { id: 'solitario',   label: 'In solitario',   icon: 'ti-user',         test: g => g.minPlayers <= 1 },
];

export const DURATIONS = [
  { id: 'any',  label: 'Qualsiasi',     test: () => true },
  { id: '20',   label: 'Fino a 20 min', test: g => g.maxMinutes <= 20 },
  { id: '45',   label: 'Fino a 45 min', test: g => g.maxMinutes <= 45 },
  { id: '90',   label: 'Fino a 1 h 30', test: g => g.maxMinutes <= 90 },
  { id: 'long', label: 'Serata lunga',  test: g => g.maxMinutes >= 90 },
];

export const DIFFICULTIES = ['Molto facile', 'Facile', 'Facile/Medio', 'Medio', 'Medio/Difficile', 'Difficile', 'Molto difficile'];

/** Categorie scelte a mano (salvate nel foglio). */
export const GENRES = [
  'Strategico', 'Cooperativo', 'Party game', 'Carte', 'Dadi', 'Deduzione', 'Bluff', 'Famiglia',
  'Gioco di ruolo', 'Tessere', 'Riflessi', 'Avventura', 'Parole', 'Investigativo', 'Disegno',
];

/** Categorie calcolate in automatico dal numero di giocatori. */
export const AUTO_TAGS = ['Anche in solitario', 'Per 2', 'Gruppi numerosi'];

/** Colore del pallino di ogni categoria. */
export const TAG_COLORS = {
  'Strategico': '#60a5fa',
  'Carte': '#c084fc',
  'Cooperativo': '#34d399',
  'Tessere': '#2dd4bf',
  'Party game': '#f472b6',
  'Per 2': '#fbbf24',
  'Anche in solitario': '#a78bfa',
  'Avventura': '#fb923c',
  'Deduzione': '#38bdf8',
  'Famiglia': '#facc15',
  'Gruppi numerosi': '#f87171',
  'Dadi': '#fdba74',
  'Bluff': '#e879f9',
  'Riflessi': '#4ade80',
  'Parole': '#93c5fd',
  'Investigativo': '#5eead4',
  'Gioco di ruolo': '#d6a77a',
  'Disegno': '#f9a8d4',
};

/** Tono di colore della difficoltà: easy, med o hard. */
export function difficultyTone(diff = '') {
  if (diff.includes('Difficile') || diff.includes('difficile')) return 'hard';
  if (diff.includes('Medio')) return 'med';
  return 'easy';
}

export function difficultyRank(diff) {
  const i = DIFFICULTIES.indexOf(diff);
  return i === -1 ? 99 : i;
}

/** Trasforma un titolo in un identificativo semplice: "Bang!: The Duel" → "bang-the-duel". */
export function slugify(text) {
  return String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || `gioco-${Date.now()}`;
}

/** Estrae i numeri da un testo: "2-3 (con espansione)" → [2, 3]. */
const numbers = text => (String(text).match(/\d+/g) || []).map(Number);

/**
 * Converte un record del foglio in un oggetto gioco completo.
 * Calcola minimo/massimo di giocatori e minuti e aggiunge le categorie automatiche.
 */
export function normalizeGame(raw) {
  const p = numbers(raw.pl);
  const minPlayers = p[0] ?? 1;
  // "3-8+" o "6+" significano "anche di più": usiamo un massimo alto
  let maxPlayers = p.length > 1 ? p[1] : minPlayers;
  if (/\+/.test(raw.pl)) maxPlayers = Math.max(maxPlayers, 12);

  const d = numbers(raw.dl);
  const minMinutes = d[0] ?? 0;
  const maxMinutes = d.length > 1 ? d[1] : minMinutes;

  const genres = (raw.g || []).filter(t => GENRES.includes(t));
  const tags = [...genres];
  if (minPlayers <= 1) tags.push('Anche in solitario');
  if (maxPlayers <= 2) tags.push('Per 2');
  if (maxPlayers >= 7) tags.push('Gruppi numerosi');

  // Nota tra parentesi nel numero di giocatori, es. "(con espansione)"
  const note = (String(raw.pl).match(/\(([^)]*)\)/) || [])[1] || '';

  return {
    id: raw.id || slugify(raw.t),
    title: String(raw.t || '').trim(),
    status: CODE_TO_STATUS[raw.s] || 'collezione',
    difficulty: raw.f || 'Medio',
    minPlayers, maxPlayers, playersNote: note,
    minMinutes, maxMinutes,
    age: Number(raw.e) || 0,
    genres,
    tags,
    description: String(raw.x || '').trim(),
    raw,                                   // record originale, usato dal modulo di modifica
    signature: JSON.stringify(raw),        // serve a capire se la scheda va ridisegnata
  };
}

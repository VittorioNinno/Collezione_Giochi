/**
 * config.js — impostazioni del sito.
 *
 * apiUrl: indirizzo dell'applicazione web di Google Apps Script collegata al
 *         foglio "Collezione Giochi – Database" (quello che finisce con /exec).
 *         Se lo lasci vuoto il sito mostra solo la copia di riserva in
 *         data/games.json, in sola lettura.
 */
export const CONFIG = {
  apiUrl: 'https://script.google.com/macros/s/AKfycbwlDwcQsFWp967ABCn2VMQri-gSjTxZKxY4zd3VJBITTC8z9DVkIBRy4YedFGgv72bg/exec',

  // File di riserva usato se il foglio non risponde
  fallbackUrl: 'data/games.json',

  // Chiavi usate per salvare dati nel browser del visitatore
  storage: {
    cache: 'collezione:cache',     // ultima lista scaricata (apertura istantanea)
    filters: 'collezione:filtri',  // filtri scelti
    token: 'collezione:accesso',   // gettone dell'area riservata (il PIN non viene salvato)
    evening: 'collezione:serata',  // giochi scelti per la serata
  },
};

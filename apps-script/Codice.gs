/**
 * Collezione Giochi – collegamento tra il foglio e il sito.
 *
 * 1. Cambia il PIN qui sotto con uno tuo (serve per aggiungere e modificare dal sito).
 * 2. Esegui > Pubblica > Nuovo deployment > Tipo: Applicazione web
 *    Esegui come: Me · Chi ha accesso: Chiunque
 * 3. Copia l'URL che finisce con /exec e incollalo in config.js (apiUrl).
 */
const PIN = 'cambiami';

// Ordine delle colonne nel foglio (non spostarle).
const COLS = ['id', 't', 's', 'pl', 'dl', 'e', 'f', 'g', 'x'];
const SEZ = { 'Collezione': 'c', 'In arrivo': 'a', 'In sviluppo': 's', 'Wishlist': 'w' };
const SEZ_INV = { c: 'Collezione', a: 'In arrivo', s: 'In sviluppo', w: 'Wishlist' };

function foglio_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
}

function leggi_() {
  const v = foglio_().getDataRange().getDisplayValues();
  const out = [];
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    if (!String(r[1]).trim()) continue;
    out.push({
      id: String(r[0] || '').trim() || slug_(String(r[1])),
      t: String(r[1]).trim(),
      s: SEZ[String(r[2]).trim()] || 'c',
      pl: String(r[3]).trim(),
      dl: String(r[4]).trim(),
      e: Number(r[5]) || 0,
      f: String(r[6]).trim(),
      g: String(r[7]).split(',').map(s => s.trim()).filter(Boolean),
      x: String(r[8] || '').trim()
    });
  }
  return out;
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function slug_(t) {
  return t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || ('gioco-' + Date.now());
}

function doGet() {
  return json_({ ok: true, games: leggi_() });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'richiesta' }); }
  if (String(b.pin) !== String(PIN)) return json_({ ok: false, error: 'pin' });
  if (b.action === 'check') return json_({ ok: true });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = foglio_();
    const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues().map(r => String(r[0]));
    const id = String(b.id || (b.game && b.game.id) || '');
    const riga = ids.indexOf(id) + 1; // 0 se non esiste

    if (b.action === 'delete') {
      if (riga > 1) sh.deleteRow(riga);
      return json_({ ok: true });
    }
    if (b.action === 'save') {
      const g = b.game || {};
      const nuovoId = id || slug_(String(g.t || ''));
      if (!id && ids.indexOf(nuovoId) > -1) return json_({ ok: false, error: 'esiste' });
      const valori = [[nuovoId, g.t, SEZ_INV[g.s] || 'Collezione', g.pl, g.dl, Number(g.e) || '', g.f,
        (g.g || []).join(', '), g.x || '']];
      const r = riga > 1 ? riga : sh.getLastRow() + 1;
      const rng = sh.getRange(r, 1, 1, COLS.length);
      rng.setNumberFormat('@'); // testo semplice: "2-4" non deve diventare una data
      rng.setValues(valori.map(v => v.map(c => String(c))));
      sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).sort({ column: 2, ascending: true });
      return json_({ ok: true, id: nuovoId });
    }
    return json_({ ok: false, error: 'azione' });
  } finally {
    lock.releaseLock();
  }
}

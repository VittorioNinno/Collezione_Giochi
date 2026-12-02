/**
 * Collezione Giochi – collegamento tra il foglio, il sito e il documento stampabile.
 *
 * COSA FA
 *  - doGet:  restituisce i giochi al sito (sola lettura, nessun PIN).
 *  - doPost: aggiunge, modifica, elimina e importa giochi (serve il PIN).
 *  - Documento stampabile su Drive, nello stile del sito, aggiornato in tre modi:
 *      1. dal menu del foglio "Collezione → Aggiorna documento ora";
 *      2. ogni notte, solo se nel foglio è cambiato qualcosa;
 *      3. circa un minuto dopo ogni salvataggio fatto dal sito.
 *
 * INSTALLAZIONE (una volta sola)
 *  1. Incolla questo codice al posto di quello vecchio e salva.
 *  2. In alto scegli la funzione "configura" e premi Esegui: Google chiede le nuove
 *     autorizzazioni (documenti, attivatori, accesso web per le icone).
 *  3. Apri il foglio: dal menu "Collezione → Imposta PIN" scegli il PIN.
 *     Il PIN viene salvato nelle proprietà dello script, NON nel codice.
 *  4. Esegui il deployment → Gestisci deployment → matita → Versione: Nuova versione → Esegui il deployment.
 *     L'URL dell'app web resta lo stesso.
 *
 * SICUREZZA DEL PIN
 *  - Il PIN non è scritto nel codice: sta nelle proprietà dello script, visibili solo a te.
 *  - Il sito non salva il PIN: dopo il primo accesso conserva un "gettone" ricavato dal PIN
 *    con una chiave segreta. Se cambi il PIN, tutti i gettoni smettono di funzionare.
 *  - Dopo 10 tentativi sbagliati la scrittura si blocca per 10 minuti.
 */

/** Indirizzo pubblico del sito: da qui il documento scarica le icone. */
const SITE_URL = 'https://vittorioninno.github.io/Collezione_Giochi/';
const DOC_TITLE = 'Collezione Giochi – Edizione stampabile';

// Ordine delle colonne nel foglio (non spostarle).
const COLS = ['id', 't', 's', 'pl', 'dl', 'e', 'f', 'g', 'x'];
const SEZ = { 'Collezione': 'c', 'In arrivo': 'a', 'In sviluppo': 's', 'Wishlist': 'w' };
const SEZ_INV = { c: 'Collezione', a: 'In arrivo', s: 'In sviluppo', w: 'Wishlist' };

/* =========================================================================
   LETTURA E SCRITTURA DEL FOGLIO
   ========================================================================= */

function foglio_() {
  return SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
}

/** Legge tutte le righe come record compatti { id, t, s, pl, dl, e, f, g, x }. */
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
  return String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || ('gioco-' + Date.now());
}

/** Converte un record nella riga del foglio (tutto testo, così "2-4" non diventa una data). */
function riga_(id, g) {
  const sez = SEZ_INV[g.s] || (SEZ[g.s] ? g.s : 'Collezione');
  const cat = Array.isArray(g.g) ? g.g.join(', ') : String(g.g || '');
  return [id, g.t, sez, g.pl, g.dl, Number(g.e) || '', g.f, cat, g.x || ''].map(c => String(c));
}

function ordina_(sh) {
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, COLS.length).sort({ column: 2, ascending: true });
}

/* =========================================================================
   APP WEB (usata dal sito)
   ========================================================================= */

function doGet() {
  return json_({ ok: true, games: leggi_() });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'richiesta' }); }
  const auth = autorizza_(b);
  if (auth) return json_({ ok: false, error: auth });
  if (b.action === 'check') return json_({ ok: true, token: gettone_(), docUrl: urlDocumento_() });

  // Aggiornamento immediato del documento (pulsante nell'area riservata del sito)
  if (b.action === 'doc') {
    const url = aggiornaDocumento(true);
    return json_({ ok: true, docUrl: url });
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let risposta;
  try {
    const sh = foglio_();
    const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getDisplayValues().map(r => String(r[0]));

    if (b.action === 'delete') {
      const riga = ids.indexOf(String(b.id)) + 1;
      if (riga > 1) sh.deleteRow(riga);
      risposta = { ok: true };

    } else if (b.action === 'save') {
      const g = b.game || {};
      const id = String(b.id || '');
      const nuovoId = id || slug_(g.t || '');
      if (!id && ids.indexOf(nuovoId) > -1) return json_({ ok: false, error: 'esiste' });
      const riga = id ? ids.indexOf(id) + 1 : 0;
      const r = riga > 1 ? riga : sh.getLastRow() + 1;
      const rng = sh.getRange(r, 1, 1, COLS.length);
      rng.setNumberFormat('@');
      rng.setValues([riga_(nuovoId, g)]);
      ordina_(sh);
      risposta = { ok: true, id: nuovoId };

    } else if (b.action === 'import') {
      // Aggiunge solo i giochi che non ci sono già (stesso identificativo)
      const presenti = new Set(ids);
      const righe = [];
      let saltati = 0;
      (b.games || []).forEach(g => {
        if (!g || !String(g.t || '').trim()) return;
        const id = slug_(g.t);
        if (presenti.has(id)) { saltati++; return; }
        presenti.add(id);
        righe.push(riga_(id, g));
      });
      if (righe.length) {
        const rng = sh.getRange(sh.getLastRow() + 1, 1, righe.length, COLS.length);
        rng.setNumberFormat('@');
        rng.setValues(righe);
        ordina_(sh);
      }
      risposta = { ok: true, added: righe.length, skipped: saltati };

    } else {
      return json_({ ok: false, error: 'azione' });
    }
  } finally {
    lock.releaseLock();
  }

  programmaAggiornamento_();   // metodo 3: documento aggiornato poco dopo
  return json_(risposta);
}

/* =========================================================================
   PIN E GETTONE D'ACCESSO
   ========================================================================= */

function pin_() {
  return PropertiesService.getScriptProperties().getProperty('PIN') || '';
}

/** Gettone = firma HMAC del PIN con una chiave segreta casuale creata una volta sola. */
function gettone_() {
  const props = PropertiesService.getScriptProperties();
  let segreto = props.getProperty('SEGRETO');
  if (!segreto) {
    segreto = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SEGRETO', segreto);
  }
  const firma = Utilities.computeHmacSha256Signature(pin_(), segreto);
  return Utilities.base64EncodeWebSafe(firma);
}

/** Controlla PIN o gettone. Restituisce '' se va bene, altrimenti il codice d'errore. */
function autorizza_(b) {
  const cache = CacheService.getScriptCache();
  const errori = Number(cache.get('errori') || 0);
  if (errori >= 10) return 'bloccato';
  if (!pin_()) return 'nopin';
  const ok = (b.token && b.token === gettone_()) || (b.pin !== undefined && String(b.pin) === pin_());
  if (ok) return '';
  cache.put('errori', String(errori + 1), 600);   // il conteggio si azzera dopo 10 minuti
  return 'pin';
}

/** Menu "Imposta PIN": chiede il nuovo PIN e invalida i vecchi accessi. */
function impostaPin() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Imposta PIN', 'Scrivi il nuovo PIN per modificare la collezione dal sito (almeno 4 caratteri).', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const nuovo = r.getResponseText().trim();
  if (nuovo.length < 4) { ui.alert('Il PIN deve avere almeno 4 caratteri.'); return; }
  PropertiesService.getScriptProperties().setProperty('PIN', nuovo);
  CacheService.getScriptCache().remove('errori');
  ui.alert('PIN salvato. Sui dispositivi già collegati dovrai inserirlo di nuovo.');
}

/* =========================================================================
   MENU DEL FOGLIO E AGGIORNAMENTI AUTOMATICI
   ========================================================================= */

/** Aggiunge il menu "Collezione" quando si apre il foglio. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Collezione')
    .addItem('Aggiorna documento ora', 'menuAggiorna')
    .addItem('Apri documento', 'menuApri')
    .addSeparator()
    .addItem('Imposta PIN', 'impostaPin')
    .addItem('Configura aggiornamenti automatici', 'configura')
    .addToUi();
}

/** Da eseguire una volta: crea il documento e attiva l'aggiornamento notturno. */
function configura() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'aggiornamentoNotturno')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('aggiornamentoNotturno').timeBased().everyDays(1).atHour(3).create();
  const url = aggiornaDocumento(true);
  mostraLink_('Aggiornamenti automatici attivi', 'Il documento si aggiorna ogni notte e dopo ogni salvataggio dal sito.', url);
}

/** Metodo 1: menu del foglio. */
function menuAggiorna() {
  const url = aggiornaDocumento(true);
  mostraLink_('Documento aggiornato', 'Il documento stampabile ora rispecchia il foglio.', url);
}

function menuApri() {
  const url = urlDocumento_() || aggiornaDocumento(true);
  mostraLink_('Documento stampabile', '', url);
}

/** Metodo 2: ogni notte, solo se il foglio è cambiato. */
function aggiornamentoNotturno() {
  aggiornaDocumento(false);
}

/** Metodo 3: un attivatore che parte un minuto dopo l'ultima modifica dal sito. */
function programmaAggiornamento_() {
  try {
    ScriptApp.getProjectTriggers()
      .filter(t => t.getHandlerFunction() === 'aggiornaDopoModifica')
      .forEach(t => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger('aggiornaDopoModifica').timeBased().after(60 * 1000).create();
  } catch (err) {
    console.warn('Attivatore non creato: ' + err);
  }
}

function aggiornaDopoModifica() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'aggiornaDopoModifica')
    .forEach(t => ScriptApp.deleteTrigger(t));
  aggiornaDocumento(false);
}

function mostraLink_(titolo, testo, url) {
  try {
    const html = HtmlService.createHtmlOutput(
      '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">' +
      (testo ? '<p>' + testo + '</p>' : '') +
      '<p><a href="' + url + '" target="_blank" style="color:#b45309;font-weight:bold">Apri il documento</a></p></div>'
    ).setWidth(380).setHeight(140);
    SpreadsheetApp.getUi().showModalDialog(html, titolo);
  } catch (err) {
    console.log(titolo + ': ' + url); // eseguito dall'editor o da un attivatore: niente finestra
  }
}

function urlDocumento_() {
  const id = PropertiesService.getScriptProperties().getProperty('DOC_ID');
  if (!id) return '';
  try { return DocumentApp.openById(id).getUrl(); } catch (err) { return ''; }
}

/* =========================================================================
   DOCUMENTO STAMPABILE — versione "carta" dello stile del sito
   Stessi caratteri, stesso accento ambra, stessa barra colorata della difficoltà
   e stesse etichette con pallino, ma su fondo chiaro: pensato per la stampa.
   ========================================================================= */

const C = {
  border: '#e3e6ec', soft: '#f6f7f9', inset: '#f4f5f8',
  text: '#111318', textSoft: '#4b5263', muted: '#7a8296',
  accent: '#f59e0b', accentDark: '#b45309'
};
/** Difficoltà: barra (come sul sito), testo leggibile su bianco, fondo dell'etichetta. */
const TONI = {
  easy: { bar: '#10b981', text: '#047857', bg: '#ecfdf5' },
  med:  { bar: '#f59e0b', text: '#b45309', bg: '#fffbeb' },
  hard: { bar: '#f43f5e', text: '#be123c', bg: '#fff1f2' }
};
const F = { display: 'Outfit', sans: 'Plus Jakarta Sans' };

const LIVELLI = ['Molto facile', 'Facile', 'Facile/Medio', 'Medio', 'Medio/Difficile', 'Difficile', 'Molto difficile'];
const GENERI = ['Strategico', 'Cooperativo', 'Party game', 'Carte', 'Dadi', 'Deduzione', 'Bluff', 'Famiglia',
  'Gioco di ruolo', 'Tessere', 'Riflessi', 'Avventura', 'Parole', 'Investigativo', 'Disegno'];
const TAG_COLORI = {
  'Strategico': '#60a5fa', 'Carte': '#c084fc', 'Cooperativo': '#34d399', 'Tessere': '#2dd4bf',
  'Party game': '#f472b6', 'Per 2': '#fbbf24', 'Anche in solitario': '#a78bfa', 'Avventura': '#fb923c',
  'Deduzione': '#38bdf8', 'Famiglia': '#facc15', 'Gruppi numerosi': '#f87171', 'Dadi': '#fdba74',
  'Bluff': '#e879f9', 'Riflessi': '#4ade80', 'Parole': '#93c5fd', 'Investigativo': '#5eead4',
  'Gioco di ruolo': '#d6a77a', 'Disegno': '#f9a8d4'
};
const SEZIONI = [
  { code: 'c', label: 'Collezione', sub: 'I giochi sullo scaffale' },
  { code: 'a', label: 'In arrivo', sub: 'Ordinati o in crowdfunding' },
  { code: 's', label: 'In sviluppo', sub: 'Progetti in lavorazione' },
  { code: 'w', label: 'Wishlist', sub: 'Da tenere d\'occhio' }
];

/** Arricchisce un record con i numeri e le categorie automatiche, come fa il sito. */
function arricchisci_(r) {
  const p = (String(r.pl).match(/\d+/g) || ['1']).map(Number);
  const d = (String(r.dl).match(/\d+/g) || ['0']).map(Number);
  const pmin = p[0];
  let pmax = p.length > 1 ? p[1] : p[0];
  if (/\+/.test(r.pl)) pmax = Math.max(pmax, 12);
  const generi = r.g.filter(t => GENERI.indexOf(t) > -1);
  const tags = generi.slice();
  if (pmin <= 1) tags.push('Anche in solitario');
  if (pmax <= 2) tags.push('Per 2');
  if (pmax >= 7) tags.push('Gruppi numerosi');
  return Object.assign({}, r, {
    pmin: pmin, pmax: pmax, dmin: d[0], dmax: d.length > 1 ? d[1] : d[0], tags: tags,
    giocatori: pmin === pmax ? String(pmin) : (pmax >= 12 && /\+/.test(r.pl) ? pmin + '+' : pmin + '–' + pmax),
    durata: (d.length > 1 && d[0] !== d[1] ? d[0] + '–' + d[1] : d[0]) + "'"
  });
}

function tono_(f) {
  if (/ifficile/.test(f)) return TONI.hard;
  if (/Medio/.test(f)) return TONI.med;
  return TONI.easy;
}

/** Scarica (una volta per esecuzione) le icone PNG pubblicate con il sito. */
const ICONE_ = {};
function icona_(nome) {
  if (nome in ICONE_) return ICONE_[nome];
  try {
    const res = UrlFetchApp.fetch(SITE_URL + 'assets/doc/' + nome + '.png', { muteHttpExceptions: true });
    ICONE_[nome] = res.getResponseCode() === 200 ? res.getBlob() : null;
  } catch (err) {
    ICONE_[nome] = null;
  }
  return ICONE_[nome];
}

/**
 * Applica carattere, dimensione, colore e spaziature a un paragrafo.
 * Usa setAttributes perché in DocumentApp il paragrafo non ha metodi diretti
 * per carattere e colore (quelli stanno sul testo). color = null lascia i colori dei singoli pezzi.
 */
function stile_(par, font, size, color, opts) {
  opts = opts || {};
  const A = DocumentApp.Attribute;
  const st = {};
  st[A.FONT_FAMILY] = font;
  st[A.FONT_SIZE] = size;
  st[A.BOLD] = !!opts.bold;
  st[A.ITALIC] = false;
  if (color) st[A.FOREGROUND_COLOR] = color;
  par.setAttributes(st);
  par.setSpacingBefore(opts.before || 0);
  par.setSpacingAfter(opts.after || 0);
  par.setLineSpacing(opts.line || 1.15);
  if (opts.align) par.setAlignment(opts.align);
  return par;
}

function padding_(cell, top, right, bottom, left) {
  cell.setPaddingTop(top).setPaddingRight(right).setPaddingBottom(bottom).setPaddingLeft(left);
  return cell;
}

/** Imposta il testo di un paragrafo e lo restituisce (setText di DocumentApp non restituisce nulla). */
function testo_(par, text) {
  text = String(text == null ? '' : text);
  if (text) par.setText(text);
  else if (par.getText()) par.clear();   // Docs non accetta setText('') su un paragrafo vuoto
  return par;
}

/** Prima riga vuota che DocumentApp crea in ogni cella: la riusiamo. */
function primo_(cell) {
  return cell.getChild(0).asParagraph();
}

/**
 * Crea o aggiorna il documento stampabile.
 * @param {boolean} forza  true = ricostruisce sempre; false = solo se il foglio è cambiato
 * @return {string} indirizzo del documento
 */
function aggiornaDocumento(forza) {
  const props = PropertiesService.getScriptProperties();
  const dati = leggi_();
  const hash = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(dati)));

  let doc = null;
  const docId = props.getProperty('DOC_ID');
  if (docId) { try { doc = DocumentApp.openById(docId); } catch (err) { doc = null; } }
  if (doc && !forza && props.getProperty('DOC_HASH') === hash) return doc.getUrl();
  if (!doc) {
    doc = DocumentApp.create(DOC_TITLE);
    props.setProperty('DOC_ID', doc.getId());
  }

  costruisci_(doc, dati.map(arricchisci_));
  doc.saveAndClose();
  props.setProperty('DOC_HASH', hash);
  return DocumentApp.openById(doc.getId()).getUrl();
}

function costruisci_(doc, giochi) {
  const body = doc.getBody();
  doc.getBookmarks().forEach(b => b.remove());
  body.clear();
  body.setMarginTop(42).setMarginBottom(42).setMarginLeft(46).setMarginRight(46);
  const W = body.getPageWidth() - 92; // larghezza utile in punti

  const collator = (a, b) => a.t.localeCompare(b.t, 'it', { numeric: true, sensitivity: 'base' });
  giochi.sort(collator);
  const collezione = giochi.filter(g => g.s === 'c');
  const oggi = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Europe/Rome', 'd/M/yyyy');

  // Piè di pagina
  const footer = doc.getFooter() || doc.addFooter();
  footer.clear();
  const fp = footer.getNumChildren() ? footer.getChild(0).asParagraph() : footer.appendParagraph('');
  stile_(testo_(fp, 'La mia collezione di giochi  ·  aggiornata il ' + oggi),
    F.sans, 8, C.muted, { align: DocumentApp.HorizontalAlignment.RIGHT });

  copertina_(body, W, giochi, collezione, oggi);
  const links = [];   // { text, start, end, id } da collegare ai segnalibri alla fine
  body.appendPageBreak();
  indice_(body, W, giochi, links);

  // Schede, divise per sezione
  const segnalibri = {};
  SEZIONI.forEach(sez => {
    const lista = giochi.filter(g => g.s === sez.code);
    if (!lista.length) return;
    body.appendPageBreak();
    fascia_(body, W, sez.label, lista.length + (lista.length === 1 ? ' gioco' : ' giochi') + '  ·  ' + sez.sub);
    lista.forEach(g => { segnalibri[g.id] = scheda_(doc, body, W, g); });
  });

  // Collega i titoli dell'indice alle schede
  links.forEach(l => {
    const bm = segnalibri[l.id];
    if (bm) l.text.setLinkUrl(l.start, l.end, '#bookmark=' + bm.getId());
  });

  // DocumentApp lascia un paragrafo vuoto in cima: lo togliamo se possibile
  const primo = body.getChild(0);
  if (primo.getType() === DocumentApp.ElementType.PARAGRAPH && !primo.asParagraph().getText() && body.getNumChildren() > 1) {
    try { primo.removeFromParent(); } catch (err) { /* non sempre consentito */ }
  }
}

/** Copertina chiara: icona ambra, titolo, numeri delle sezioni e legenda della difficoltà. */
function copertina_(body, W, giochi, collezione, oggi) {
  const ic = icona_('dice');
  const p0 = body.appendParagraph('');
  if (ic) p0.appendInlineImage(ic).setWidth(54).setHeight(54);
  stile_(p0, F.display, 10, C.accent, { before: 120, after: 22 });

  stile_(body.appendParagraph('LA MIA'), F.display, 13, C.accent, { bold: true });
  stile_(body.appendParagraph('Collezione di giochi'), F.display, 40, C.text, { bold: true, line: 1.0, after: 8 });
  stile_(body.appendParagraph('Edizione stampabile  ·  aggiornata il ' + oggi), F.sans, 11, C.muted, { after: 26 });
  regola_(body, W, C.accent, 3, 140);

  // Numeri principali
  const conta = code => giochi.filter(g => g.s === code).length;
  const stats = [[conta('c'), 'in collezione'], [conta('a'), 'in arrivo'], [conta('s'), 'in sviluppo'], [conta('w'), 'in wishlist']];
  stile_(body.appendParagraph(''), F.sans, 6, null, { before: 18 });
  const st = body.appendTable([stats.map(() => '')]);
  st.setBorderColor('#ffffff').setBorderWidth(3);
  stats.forEach((d, i) => {
    st.setColumnWidth(i, W / 4);
    const c = padding_(st.getCell(0, i), 12, 10, 12, 14).setBackgroundColor(C.inset);
    stile_(testo_(primo_(c), String(d[0])), F.display, 26, C.text, { bold: true });
    stile_(c.appendParagraph(d[1]), F.sans, 9, C.muted);
  });

  // Legenda difficoltà con i conteggi della collezione
  stile_(body.appendParagraph('DIFFICOLTÀ NELLA COLLEZIONE'), F.sans, 8, C.muted, { bold: true, before: 26, after: 8 });
  const lv = LIVELLI.filter(l => collezione.some(g => g.f === l));
  if (lv.length) {
    const lt = body.appendTable([lv.map(() => '')]);
    lt.setBorderColor('#ffffff').setBorderWidth(3);
    lv.forEach((l, i) => {
      lt.setColumnWidth(i, W / lv.length);
      const t = tono_(l);
      const c = padding_(lt.getCell(0, i), 7, 6, 7, 8).setBackgroundColor(t.bg);
      stile_(testo_(primo_(c), String(collezione.filter(g => g.f === l).length)), F.display, 15, t.text, { bold: true });
      stile_(c.appendParagraph(l), F.sans, 7.5, t.text);
    });
  }

  stile_(body.appendParagraph('Ogni scheda riporta giocatori, durata in minuti ed età minima; la barra colorata in alto indica la difficoltà. Nell\'indice ogni titolo porta alla sua scheda.'),
    F.sans, 9, C.muted, { before: 26, line: 1.4 });
}

/** Linea colorata sottile (una tabella di una riga, alta pochi punti). */
function regola_(body, W, colore, spessore, larghezza) {
  const t = body.appendTable([['']]);
  t.setBorderWidth(0).setColumnWidth(0, larghezza || W);
  const c = padding_(t.getCell(0, 0), 0, 0, 0, 0).setBackgroundColor(colore);
  stile_(primo_(c), F.sans, Math.max(1, spessore - 1), null, { line: 1 });
  return t;
}

/** Apertura di una sezione: titolo grande, sottotitolo ambra e linea ambra. */
function fascia_(body, W, titolo, sotto) {
  stile_(body.appendParagraph(titolo), F.display, 26, C.text, { bold: true, after: 2 });
  if (sotto) stile_(body.appendParagraph(sotto), F.sans, 10, C.accentDark, { after: 8 });
  regola_(body, W, C.accent, 3, 90);
  stile_(body.appendParagraph(''), F.sans, 8, null);
}

/** Indice alfabetico su due colonne, con lettere ambra e pallino della difficoltà. */
function indice_(body, W, giochi, links) {
  fascia_(body, W, 'Indice', giochi.length + ' giochi in ordine alfabetico');
  const t = body.appendTable([['', '']]);
  t.setBorderWidth(0);
  t.setColumnWidth(0, W / 2).setColumnWidth(1, W / 2);
  const meta = Math.ceil(giochi.length / 2);
  [giochi.slice(0, meta), giochi.slice(meta)].forEach((parte, col) => {
    const cell = padding_(t.getCell(0, col), 0, 10, 0, col ? 10 : 0);
    let lettera = '';
    let primo = true;
    parte.forEach(g => {
      const l = (g.t.normalize('NFD')[0] || '#').toUpperCase();
      const L = /[A-Z]/.test(l) ? l : '#';
      if (L !== lettera) {
        lettera = L;
        const lp = primo ? testo_(primo_(cell), L) : cell.appendParagraph(L);
        stile_(lp, F.display, 12, C.accent, { bold: true, before: primo ? 0 : 8, after: 2 });
        primo = false;
      }
      const p = cell.appendParagraph('');
      const dot = p.appendText('●  ');
      const tt = p.appendText(g.t);
      p.appendText('   ' + g.giocatori + ' · ' + g.durata);
      stile_(p, F.sans, 8.5, C.muted, { line: 1.25, after: 1 });
      const tx = p.editAsText();
      tx.setForegroundColor(0, 0, tono_(g.f).bar);
      tx.setForegroundColor(3, 3 + g.t.length - 1, C.text);
      tx.setBold(3, 3 + g.t.length - 1, true);
      links.push({ text: tx, start: 3, end: 3 + g.t.length - 1, id: g.id });
    });
  });
}

/** Rende quasi invisibile un paragrafo vuoto obbligatorio (prima o dopo una tabella annidata). */
function minuscolo_(par) {
  if (par.getText()) par.clear();
  return stile_(par, F.sans, 1, null, { line: 1 });
}

/** Tabella senza bordi dentro una cella, con colonne di larghezza data. */
function annidata_(cell, larghezze) {
  minuscolo_(primo_(cell));
  const t = cell.appendTable([larghezze.map(() => '')]);
  t.setBorderWidth(0);
  larghezze.forEach((w, i) => t.setColumnWidth(i, w));
  // dopo una tabella Docs aggiunge sempre un paragrafo: lo rimpiccioliamo
  const ultimo = cell.getChild(cell.getNumChildren() - 1);
  if (ultimo.getType() === DocumentApp.ElementType.PARAGRAPH) minuscolo_(ultimo.asParagraph());
  return t;
}

/**
 * Scheda di un gioco, versione carta della scheda del sito:
 * barra colorata della difficoltà, titolo con etichetta della difficoltà,
 * riquadro con giocatori/durata/età, etichette con pallino e descrizione.
 * È una tabella a una colonna; le righe con più colonne usano tabelle annidate
 * (DocumentApp non sa unire le celle in modo affidabile).
 */
function scheda_(doc, body, W, g) {
  const tono = tono_(g.f);
  const t = body.appendTable([[''], [''], [''], [''], ['']]);
  t.setBorderColor(C.border).setBorderWidth(0.75).setColumnWidth(0, W);
  const inner = W - 2;

  // Riga 0: barra colorata della difficoltà, come la linea in cima alle schede del sito
  const c0 = padding_(t.getCell(0, 0), 0, 0, 0, 0).setBackgroundColor(tono.bar);
  stile_(primo_(c0), F.sans, 2, null, { line: 1 });

  // Riga 1: titolo + etichetta della difficoltà
  const c1 = padding_(t.getCell(1, 0), 0, 0, 0, 0);
  const head = annidata_(c1, [inner * 0.74, inner * 0.26]);
  const tc = padding_(head.getCell(0, 0), 10, 8, 6, 12);
  const titolo = stile_(testo_(primo_(tc), g.t), F.display, 14, C.text, { bold: true });
  if (g.s !== 'c') {
    const sez = SEZIONI.find(s => s.code === g.s);
    stile_(tc.appendParagraph(sez.label), F.sans, 8, C.muted, { before: 2 });
  }
  const dc = padding_(head.getCell(0, 1), 10, 12, 6, 6).setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
  const badge = annidata_(dc, [inner * 0.26 - 18]);
  const bc = padding_(badge.getCell(0, 0), 3, 6, 3, 6).setBackgroundColor(tono.bg);
  stile_(testo_(primo_(bc), g.f), F.sans, 8, tono.text, { bold: true, align: DocumentApp.HorizontalAlignment.CENTER });

  // Riga 2: giocatori, durata, età
  const c2 = padding_(t.getCell(2, 0), 4, 10, 6, 10);
  const stats = annidata_(c2, [(inner - 20) / 3, (inner - 20) / 3, (inner - 20) / 3]);
  stats.setBorderColor('#ffffff').setBorderWidth(2);
  [['users', g.giocatori, g.pmax === 1 ? 'giocatore' : 'giocatori'], ['clock', g.durata, 'durata'], ['cake', g.e + '+', 'anni']]
    .forEach((d, i) => {
      const c = padding_(stats.getCell(0, i), 7, 6, 7, 6).setBackgroundColor(C.inset);
      const p = primo_(c);
      const ic = icona_(d[0]);
      if (ic) p.appendInlineImage(ic).setWidth(12).setHeight(12);
      p.appendText((ic ? ' ' : '') + d[1]);
      stile_(p, F.display, 12, C.text, { bold: true, align: DocumentApp.HorizontalAlignment.CENTER });
      stile_(c.appendParagraph(d[2]), F.sans, 7.5, C.muted, { align: DocumentApp.HorizontalAlignment.CENTER });
    });

  // Riga 3: etichette con pallino colorato
  const c3 = padding_(t.getCell(3, 0), 2, 12, 4, 12);
  const tp = primo_(c3);
  g.tags.forEach(tag => {
    tp.appendText('●').setForegroundColor(TAG_COLORI[tag] || '#9ca3af');
    tp.appendText(' ' + tag + '     ').setForegroundColor(C.textSoft);
  });
  stile_(tp, F.sans, 8.5, null, { line: 1.3 });

  // Riga 4: descrizione su fondo appena grigio
  const c4 = padding_(t.getCell(4, 0), 8, 12, 10, 12).setBackgroundColor(C.soft);
  stile_(testo_(primo_(c4), g.x || 'Nessuna descrizione.'), F.sans, 9, C.textSoft, { line: 1.35 });
  if (/\(/.test(g.pl)) stile_(c4.appendParagraph('Giocatori: ' + g.pl), F.sans, 8, C.muted, { before: 4 });

  // spazio tra le schede
  stile_(body.appendParagraph(''), F.sans, 8, null);

  return doc.addBookmark(doc.newPosition(titolo, 0));
}

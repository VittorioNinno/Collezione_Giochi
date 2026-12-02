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
   DOCUMENTO STAMPABILE — stesso stile del sito
   Pagine chiare per la stampa; intestazioni scure e accento ambra come il sito.
   ========================================================================= */

const C = {
  page: '#0c0e14', surface: '#151923', surfaceTop: '#1b202d', inset: '#f4f5f8',
  border: '#e3e6ec', text: '#111318', textSoft: '#4b5263', muted: '#6c758c',
  white: '#f4f6fa', accent: '#f59e0b', accentBright: '#fbbf24', accentDark: '#b45309',
  easy: '#34d399', med: '#fbbf24', hard: '#fb7185'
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
const SCORCIATOIE = [
  { label: 'Per due', test: g => g.pmin <= 2 && g.pmax >= 2 },
  { label: 'Party e gruppi', test: g => g.tags.indexOf('Party game') > -1 || g.pmax >= 6 },
  { label: 'Cooperativi', test: g => g.tags.indexOf('Cooperativo') > -1 },
  { label: 'Partite veloci (fino a 30 min)', test: g => g.dmax <= 30 },
  { label: 'Serate lunghe (60 min e oltre)', test: g => g.dmax >= 60 },
  { label: 'In solitario', test: g => g.pmin <= 1 }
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
  if (/ifficile/.test(f)) return C.hard;
  if (/Medio/.test(f)) return C.med;
  return C.easy;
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

/** Applica carattere, dimensione e colore a un paragrafo. */
function stile_(par, font, size, color, opts) {
  opts = opts || {};
  par.setFontFamily(font).setFontSize(size).setForegroundColor(color)
    .setBold(!!opts.bold).setItalic(false)
    .setSpacingBefore(opts.before || 0).setSpacingAfter(opts.after || 0)
    .setLineSpacing(opts.line || 1.15);
  if (opts.align) par.setAlignment(opts.align);
  return par;
}

function padding_(cell, top, right, bottom, left) {
  cell.setPaddingTop(top).setPaddingRight(right).setPaddingBottom(bottom).setPaddingLeft(left);
  return cell;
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
  stile_(fp.setText('La mia collezione di giochi  ·  aggiornata il ' + oggi),
    F.sans, 8, C.muted, { align: DocumentApp.HorizontalAlignment.RIGHT });

  copertina_(body, W, giochi, collezione, oggi);
  const links = [];   // { text, start, end, id } da collegare ai segnalibri alla fine
  body.appendPageBreak();
  stasera_(body, W, collezione, links);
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

  // Collega titoli dell'indice e degli elenchi alle schede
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

/** Copertina scura con titolo, numeri e legenda della difficoltà. */
function copertina_(body, W, giochi, collezione, oggi) {
  const t = body.appendTable([['']]);
  t.setBorderWidth(0).setColumnWidth(0, W);
  const cell = padding_(t.getCell(0, 0), 46, 40, 46, 40).setBackgroundColor(C.page);

  const ic = icona_('dice');
  const p0 = primo_(cell);
  if (ic) p0.appendInlineImage(ic).setWidth(40).setHeight(40);
  stile_(p0, F.display, 10, C.accent, { after: 18 });

  stile_(cell.appendParagraph('LA MIA'), F.display, 14, C.accentBright, { bold: true });
  stile_(cell.appendParagraph('Collezione di giochi'), F.display, 40, C.white, { bold: true, line: 1.0, after: 10 });
  stile_(cell.appendParagraph('Edizione stampabile  ·  aggiornata il ' + oggi), F.sans, 11, '#a1a9bc', { after: 34 });

  // Numeri principali
  const conta = code => giochi.filter(g => g.s === code).length;
  const stats = [[String(conta('c')), 'in collezione'], [String(conta('a')), 'in arrivo'],
    [String(conta('s')), 'in sviluppo'], [String(conta('w')), 'in wishlist']];
  const st = cell.appendTable([stats.map(s => '')]);
  st.setBorderWidth(0);
  stats.forEach((s, i) => {
    const c = padding_(st.getCell(0, i), 12, 10, 12, 12).setBackgroundColor(C.surfaceTop);
    st.setColumnWidth(i, (W - 80) / 4);
    stile_(primo_(c).setText(s[0]), F.display, 26, C.white, { bold: true });
    stile_(c.appendParagraph(s[1]), F.sans, 9, '#a1a9bc');
  });

  // Legenda difficoltà con i conteggi della collezione
  stile_(cell.appendParagraph('DIFFICOLTÀ'), F.sans, 8, C.muted, { bold: true, before: 26, after: 6 });
  const leg = cell.appendParagraph('');
  LIVELLI.forEach(l => {
    const n = collezione.filter(g => g.f === l).length;
    if (!n) return;
    const dot = leg.appendText('●  ');
    dot.setForegroundColor(tono_(l));
    const tx = leg.appendText(l + '  ' + n + '      ');
    tx.setForegroundColor('#d4d8e2');
  });
  stile_(leg, F.sans, 10, '#d4d8e2', { line: 1.6 });
  // ricolora i pallini (stile_ ha impostato il colore su tutto il paragrafo)
  const txt = leg.editAsText();
  const s = txt.getText();
  for (let i = 0; i < s.length; i++) if (s[i] === '●') {
    const lv = LIVELLI.find(l => s.indexOf(l, i) === i + 3);
    txt.setForegroundColor(i, i, tono_(lv || ''));
  }

  stile_(cell.appendParagraph('Come leggere le schede: giocatori, durata in minuti ed età minima; la barra in alto riporta il nome e la difficoltà. Nell\'indice ogni titolo porta alla sua scheda.'),
    F.sans, 9, C.muted, { before: 26 });
}

/** Fascia scura che apre una sezione o un capitolo. */
function fascia_(body, W, titolo, sotto) {
  const t = body.appendTable([['']]);
  t.setBorderWidth(0).setColumnWidth(0, W);
  const c = padding_(t.getCell(0, 0), 16, 20, 16, 20).setBackgroundColor(C.surface);
  stile_(primo_(c).setText(titolo), F.display, 22, C.white, { bold: true });
  if (sotto) stile_(c.appendParagraph(sotto), F.sans, 9.5, C.accentBright, { before: 2 });
  stile_(body.appendParagraph(''), F.sans, 6, C.text);
}

/** "Cosa giochiamo stasera?": elenchi pronti con i titoli collegati alle schede. */
function stasera_(body, W, collezione, links) {
  fascia_(body, W, 'Cosa giochiamo stasera?', 'Scorciatoie dalla collezione, come sul sito');
  SCORCIATOIE.forEach(sc => {
    const lista = collezione.filter(sc.test);
    if (!lista.length) return;
    const h = body.appendParagraph('');
    h.appendText(sc.label + '  ');
    h.appendText(String(lista.length));
    stile_(h, F.display, 13, C.text, { bold: true, before: 10, after: 4 });
    h.editAsText().setForegroundColor(sc.label.length + 2, h.getText().length - 1, C.accentDark);

    const p = body.appendParagraph('');
    stile_(p, F.sans, 9.5, C.textSoft, { line: 1.45, after: 4 });
    const text = p.editAsText();
    lista.forEach((g, i) => {
      const start = text.getText().length;
      text.appendText(g.t);
      links.push({ text: text, start: start, end: start + g.t.length - 1, id: g.id });
      if (i < lista.length - 1) text.appendText('  ·  ');
    });
  });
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
        const lp = primo ? primo_(cell).setText(L) : cell.appendParagraph(L);
        stile_(lp, F.display, 12, C.accent, { bold: true, before: primo ? 0 : 8, after: 2 });
        primo = false;
      }
      const p = cell.appendParagraph('');
      const dot = p.appendText('●  ');
      const tt = p.appendText(g.t);
      p.appendText('   ' + g.giocatori + ' · ' + g.durata);
      stile_(p, F.sans, 8.5, C.muted, { line: 1.25, after: 1 });
      const tx = p.editAsText();
      tx.setForegroundColor(0, 0, tono_(g.f));
      tx.setForegroundColor(3, 3 + g.t.length - 1, C.text);
      tx.setBold(3, 3 + g.t.length - 1, true);
      links.push({ text: tx, start: 3, end: 3 + g.t.length - 1, id: g.id });
    });
  });
}

/** Rende quasi invisibile un paragrafo vuoto obbligatorio (prima o dopo una tabella annidata). */
function minuscolo_(par) {
  par.setText('');
  par.setFontSize(1).setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(1);
  return par;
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
 * Scheda di un gioco, come sul sito:
 * barra scura con titolo e difficoltà, riquadro con giocatori/durata/età,
 * etichette con pallino colorato e descrizione.
 * È una tabella a una colonna; le righe con più colonne usano tabelle annidate
 * (DocumentApp non sa unire le celle in modo affidabile).
 */
function scheda_(doc, body, W, g) {
  const t = body.appendTable([[''], [''], [''], ['']]);
  t.setBorderColor(C.border).setBorderWidth(0.75).setColumnWidth(0, W);
  const inner = W - 2;

  // Riga 1: titolo + difficoltà su fondo scuro
  const c0 = padding_(t.getCell(0, 0), 0, 0, 0, 0).setBackgroundColor(C.surfaceTop);
  const head = annidata_(c0, [inner * 0.72, inner * 0.28]);
  const tc = padding_(head.getCell(0, 0), 10, 8, 10, 12).setBackgroundColor(C.surfaceTop);
  const titolo = stile_(primo_(tc).setText(g.t), F.display, 14, C.white, { bold: true });
  if (g.s !== 'c') {
    const sez = SEZIONI.find(s => s.code === g.s);
    stile_(tc.appendParagraph(sez.label), F.sans, 8, '#a1a9bc', { before: 2 });
  }
  const dc = padding_(head.getCell(0, 1), 10, 12, 10, 8).setBackgroundColor(C.surfaceTop)
    .setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);
  stile_(primo_(dc).setText(g.f), F.sans, 9, tono_(g.f), { bold: true, align: DocumentApp.HorizontalAlignment.RIGHT });

  // Riga 2: giocatori, durata, età
  const c1 = padding_(t.getCell(1, 0), 6, 10, 6, 10);
  const stats = annidata_(c1, [(inner - 20) / 3, (inner - 20) / 3, (inner - 20) / 3]);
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
  const c2 = padding_(t.getCell(2, 0), 2, 12, 4, 12);
  const tp = primo_(c2);
  g.tags.forEach(tag => {
    tp.appendText('●').setForegroundColor(TAG_COLORI[tag] || '#9ca3af');
    tp.appendText(' ' + tag + '     ').setForegroundColor(C.textSoft);
  });
  tp.setFontFamily(F.sans).setFontSize(8.5).setSpacingAfter(0).setSpacingBefore(0);

  // Riga 4: descrizione
  const c3 = padding_(t.getCell(3, 0), 4, 12, 10, 12);
  stile_(primo_(c3).setText(g.x || 'Nessuna descrizione.'), F.sans, 9, C.textSoft, { line: 1.3 });
  if (/\(/.test(g.pl)) stile_(c3.appendParagraph('Giocatori: ' + g.pl), F.sans, 8, C.muted, { before: 4 });

  // spazio tra le schede
  stile_(body.appendParagraph(''), F.sans, 6, C.text);

  return doc.addBookmark(doc.newPosition(titolo, 0));
}

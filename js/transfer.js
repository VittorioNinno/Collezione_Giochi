/**
 * transfer.js — esportazione (CSV, JSON), importazione da file e documento stampabile.
 *
 * Formato dei file (uguale per esportazione e importazione):
 *  - CSV: colonne Titolo, Sezione, Giocatori, Durata, Età, Difficoltà, Categorie, Descrizione
 *         (le stesse del foglio; si apre con Excel o Fogli Google)
 *  - JSON: elenco di record { t, s, pl, dl, e, f, g, x } come quelli del foglio
 * In importazione si accettano anche intestazioni simili (es. "Nome", "Eta", "Players").
 */
import { STATUSES, STATUS_TO_CODE, GENRES, slugify } from './data.js';
import { importGames, updateDocument, fetchGames } from './api.js';
import { $, escapeHtml, toast, openDialog, closeDialog, wireDialog } from './ui.js';

const CSV_HEADERS = ['Titolo', 'Sezione', 'Giocatori', 'Durata', 'Età', 'Difficoltà', 'Categorie', 'Descrizione'];
const CODE_TO_LABEL = Object.fromEntries(STATUSES.filter(s => s.code).map(s => [s.code, s.label]));

/** Riconosce le intestazioni delle colonne, con o senza accenti e in più lingue. */
const HEADER_MAP = {
  t: ['titolo', 'nome', 'gioco', 'title', 'name', 't'],
  s: ['sezione', 'stato', 'section', 'status', 's'],
  pl: ['giocatori', 'players', 'numero giocatori', 'pl'],
  dl: ['durata', 'tempo', 'duration', 'time', 'dl'],
  e: ['eta', 'eta minima', 'age', 'e'],
  f: ['difficolta', 'livello', 'difficulty', 'f'],
  g: ['categorie', 'categoria', 'tag', 'tags', 'categories', 'g'],
  x: ['descrizione', 'description', 'x'],
};
const fold = s => String(s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export class Transfer {
  /** @param {object} app  { getGames(), getRawGames(), onImported(list) } */
  constructor(app) {
    this.app = app;
    this.pending = [];
    this.docUrl = '';
    this.dialog = $('#import-dialog');
    wireDialog(this.dialog);
    this.bind();
  }

  /** Mostra o nasconde gli strumenti riservati. */
  setOwner(canEdit, docUrl) {
    $('#owner-tools').hidden = !canEdit;
    if (docUrl !== undefined) this.docUrl = docUrl || '';
    const link = $('#doc-open');
    link.hidden = !this.docUrl;
    if (this.docUrl) link.href = this.docUrl;
  }

  bind() {
    $('#export-csv').addEventListener('click', () => this.exportCsv());
    $('#export-json').addEventListener('click', () => this.exportJson());
    $('#import-button').addEventListener('click', () => $('#import-file').click());
    $('#import-file').addEventListener('change', e => {
      const file = e.target.files[0];
      e.target.value = '';           // permette di riscegliere lo stesso file
      if (file) this.readFile(file);
    });
    $('#import-form').addEventListener('submit', e => {
      e.preventDefault();
      this.confirmImport();
    });
    $('#doc-update').addEventListener('click', () => this.refreshDocument());
  }

  /* ---------- Esportazione ---------- */

  fileName(ext) {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `collezione-giochi-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.${ext}`;
  }

  download(content, type, name) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  exportCsv() {
    const quote = v => {
      const s = String(v ?? '');
      return /[";\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = this.app.getRawGames().map(r => [
      r.t, CODE_TO_LABEL[r.s] || 'Collezione', r.pl, r.dl, r.e, r.f, (r.g || []).join(', '), r.x,
    ].map(quote).join(','));
    // ﻿: fa riconoscere a Excel i caratteri accentati
    this.download('﻿' + [CSV_HEADERS.join(','), ...rows].join('\r\n'), 'text/csv;charset=utf-8', this.fileName('csv'));
    toast(`Esportati ${rows.length} giochi in CSV`, { icon: 'ti-file-spreadsheet' });
  }

  exportJson() {
    const list = this.app.getRawGames().map(({ t, s, pl, dl, e, f, g, x }) => ({ t, s, pl, dl, e, f, g, x }));
    this.download(JSON.stringify(list, null, 2), 'application/json', this.fileName('json'));
    toast(`Esportati ${list.length} giochi in JSON`, { icon: 'ti-braces' });
  }

  /* ---------- Importazione ---------- */

  async readFile(file) {
    let records;
    try {
      const text = (await file.text()).replace(/^﻿/, '');
      records = /\.json$/i.test(file.name) || /^\s*[[{]/.test(text) ? this.fromJson(text) : this.fromCsv(text);
    } catch {
      toast('Non riesco a leggere il file: usa un CSV o un JSON esportato dal sito', { error: true, duration: 4000 });
      return;
    }
    const existing = new Set(this.app.getGames().map(g => g.id));
    const seen = new Set();
    const fresh = [];
    let dup = 0;
    let invalid = 0;
    for (const r of records) {
      if (!r.t) { invalid++; continue; }
      const id = slugify(r.t);
      if (existing.has(id) || seen.has(id)) { dup++; continue; }
      seen.add(id);
      fresh.push(r);
    }
    this.pending = fresh;
    this.showSummary(file.name, fresh, dup, invalid);
  }

  fromJson(text) {
    const data = JSON.parse(text);
    const list = Array.isArray(data) ? data : data.games || [];
    return list.map(o => this.normalize(o));
  }

  /** Lettore CSV che gestisce virgolette, a capo nelle celle e separatore ; o , */
  fromCsv(text) {
    const first = text.split(/\r?\n/)[0];
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }

    const headers = rows.shift().map(fold);
    const index = {};
    for (const [key, names] of Object.entries(HEADER_MAP)) {
      const i = headers.findIndex(h => names.includes(h));
      if (i > -1) index[key] = i;
    }
    if (index.t === undefined) throw new Error('manca la colonna Titolo');
    return rows
      .filter(r => r.some(c => c.trim()))
      .map(r => this.normalize(Object.fromEntries(Object.entries(index).map(([k, i]) => [k, r[i] ?? '']))));
  }

  /** Porta un record importato nel formato del foglio. */
  normalize(o) {
    const pick = keys => {
      for (const k of Object.keys(o)) if (keys.includes(fold(k))) return o[k];
      return '';
    };
    const raw = {};
    for (const [key, names] of Object.entries(HEADER_MAP)) raw[key] = pick(names);
    const status = fold(raw.s);
    const code = ['c', 'a', 's', 'w'].includes(status) ? status
      : STATUS_TO_CODE[(STATUSES.find(s => fold(s.label) === status) || {}).id] || 'c';
    let genres = Array.isArray(raw.g) ? raw.g : String(raw.g || '').split(/[,;|]/);
    genres = genres.map(g => GENRES.find(x => fold(x) === fold(g))).filter(Boolean);
    let dl = String(raw.dl || '').trim();
    if (dl && !/min|ora|ore/i.test(dl)) dl += ' minuti';
    return {
      t: String(raw.t || '').trim(),
      s: code,
      pl: String(raw.pl || '').trim(),
      dl,
      e: parseInt(raw.e, 10) || 0,
      f: String(raw.f || '').trim() || 'Medio',
      g: genres,
      x: String(raw.x || '').trim(),
    };
  }

  showSummary(name, fresh, dup, invalid) {
    const list = fresh.slice(0, 12).map(r => `<li>${escapeHtml(r.t)}</li>`).join('');
    $('#import-summary').innerHTML = `
      <p>File: <strong>${escapeHtml(name)}</strong></p>
      <div class="import-stats">
        <div class="import-stat new"><b>${fresh.length}</b>giochi nuovi</div>
        <div class="import-stat"><b>${dup}</b>già presenti, saltati</div>
      </div>
      ${invalid ? `<p>${invalid} righe senza titolo verranno ignorate.</p>` : ''}
      ${fresh.length ? `<ul class="import-list">${list}${fresh.length > 12 ? `<li>…e altri ${fresh.length - 12}</li>` : ''}</ul>` : '<p>Non c\'è nessun gioco nuovo da aggiungere.</p>'}`;
    $('#import-error').textContent = '';
    $('#import-submit').disabled = !fresh.length;
    openDialog(this.dialog);
  }

  async confirmImport() {
    const btn = $('#import-submit');
    btn.disabled = true;
    try {
      const res = await importGames(this.pending);
      closeDialog(this.dialog);
      toast(`Aggiunti ${res.added} giochi${res.skipped ? ` (${res.skipped} già presenti)` : ''}`, { icon: 'ti-file-import' });
      this.app.onImported(await fetchGames());
    } catch (err) {
      $('#import-error').textContent = err.code === 'pin'
        ? 'PIN non valido: esci dall\'area riservata ed entra di nuovo.'
        : 'Importazione non riuscita. Se hai appena aggiornato lo script, controlla di aver pubblicato la nuova versione.';
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------- Documento stampabile ---------- */

  async refreshDocument() {
    const btn = $('#doc-update');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.querySelector('i').classList.add('spin');
    toast('Aggiorno il documento, ci vuole circa un minuto…', { icon: 'ti-refresh', duration: 4000 });
    try {
      const res = await updateDocument();
      this.setOwner(true, res.docUrl);
      toast('Documento aggiornato', { icon: 'ti-file-text' });
    } catch {
      toast('Non sono riuscito ad aggiornare il documento', { error: true });
    } finally {
      btn.disabled = false;
      btn.querySelector('i').classList.remove('spin');
    }
  }
}

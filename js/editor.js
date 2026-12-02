/**
 * editor.js — area riservata (PIN) e modulo per aggiungere, modificare ed eliminare giochi.
 */
import { STATUSES, STATUS_TO_CODE, DIFFICULTIES, GENRES, TAG_COLORS, slugify } from './data.js';
import { checkPin, checkToken, saveGame, deleteGame, saveToken, clearToken, getToken, hasApi } from './api.js';
import { $, escapeHtml, toast, openDialog, closeDialog, wireDialog, replayClass } from './ui.js';

const ERRORS = {
  pin: 'Accesso scaduto (il PIN è cambiato): esci dall\'area riservata ed entra di nuovo.',
  bloccato: 'Troppi tentativi sbagliati: riprova tra 10 minuti.',
  esiste: 'Questo gioco è già nel catalogo.',
  rete: 'Non riesco a raggiungere il foglio. Controlla la connessione e riprova.',
};

export class Editor {
  /**
   * @param {object} app  { getGames(), onAuthChange(canEdit), onSaved(rawGame), onDeleted(id) }
   */
  constructor(app) {
    this.app = app;
    this.editing = null;        // gioco in modifica (null = nuovo)
    this.genres = new Set();
    this.status = 'collezione';
    this.difficulty = 'Facile';

    this.pinDialog = $('#pin-dialog');
    this.gameDialog = $('#game-dialog');
    wireDialog(this.pinDialog);
    wireDialog(this.gameDialog);

    this.buildForm();
    this.bindPin();
    this.bindForm();
  }

  get canEdit() {
    return hasApi && Boolean(getToken());
  }

  /* ---------- Area riservata ---------- */

  bindPin() {
    const lockBtn = $('#lock-button');
    lockBtn.hidden = !hasApi;
    this.updateLockButton();

    lockBtn.addEventListener('click', () => {
      if (this.canEdit) {
        clearToken();
        this.updateLockButton();
        this.app.onAuthChange(false);
        toast('Modifica disattivata', { icon: 'ti-lock' });
        return;
      }
      $('#pin-input').value = '';
      $('#pin-error').textContent = '';
      openDialog(this.pinDialog);
      $('#pin-input').focus();
    });

    $('#pin-form').addEventListener('submit', async e => {
      e.preventDefault();
      const pin = $('#pin-input').value.trim();
      if (!pin) return this.fail('#pin-error', 'Scrivi il PIN.', '#pin-input');
      const btn = $('#pin-submit');
      btn.disabled = true;
      try {
        const res = await checkPin(pin);
        if (!res.token) throw Object.assign(new Error('script'), { code: 'script' });
        saveToken(res.token);
        closeDialog(this.pinDialog);
        this.updateLockButton();
        this.app.onAuthChange(true, res.docUrl);
        toast('Ora puoi aggiungere e modificare i giochi', { icon: 'ti-lock-open' });
      } catch (err) {
        const msg = {
          pin: 'PIN sbagliato.',
          bloccato: ERRORS.bloccato,
          nopin: 'Nessun PIN impostato: nel foglio usa il menu Collezione → Imposta PIN.',
          script: 'Lo script del foglio è da aggiornare all\'ultima versione.',
        }[err.code] || ERRORS.rete;
        this.fail('#pin-error', msg, '#pin-input');
      } finally {
        btn.disabled = false;
      }
    });
  }

  /** All'avvio, se c'è un PIN salvato, lo verifica in silenzio e recupera il link al documento. */
  async verifySavedPin() {
    if (!this.canEdit) return;
    try {
      const res = await checkToken();
      this.app.onAuthChange(true, res.docUrl);
    } catch (err) {
      if (err.code === 'pin' || err.code === 'nopin') {   // PIN cambiato: si esce dall'area riservata
        clearToken();
        this.updateLockButton();
        this.app.onAuthChange(false);
      }
    }
  }

  updateLockButton() {
    const btn = $('#lock-button');
    btn.innerHTML = this.canEdit
      ? '<i class="ti ti-lock-open" aria-hidden="true"></i><span>Esci dalla modifica</span>'
      : '<i class="ti ti-lock" aria-hidden="true"></i><span>Area riservata</span>';
    $('#add-game').hidden = !this.canEdit;
  }

  /* ---------- Modulo del gioco ---------- */

  /** Crea i pulsanti di sezione, difficoltà e categorie. */
  buildForm() {
    $('#f-status').innerHTML = STATUSES.filter(s => s.code).map(s => `
      <button type="button" role="radio" data-value="${s.id}" aria-checked="false">
        <i class="ti ${s.icon}" aria-hidden="true"></i>${s.label}
      </button>`).join('');

    // "Molto difficile" resta valido nei dati ma non si propone nel modulo
    $('#f-difficulty').innerHTML = DIFFICULTIES.slice(0, 6).map(d => `
      <button type="button" role="radio" data-value="${escapeHtml(d)}" aria-checked="false">${escapeHtml(d)}</button>`).join('');

    $('#f-genres').innerHTML = GENRES.map(g => `
      <button type="button" class="chip" data-value="${escapeHtml(g)}" aria-pressed="false">
        <span class="tag-dot" style="--dot-color:${TAG_COLORS[g] || '#9ca3af'}"></span>${escapeHtml(g)}
      </button>`).join('');
  }

  syncChoices() {
    for (const b of $('#f-status').children) b.setAttribute('aria-checked', String(b.dataset.value === this.status));
    for (const b of $('#f-difficulty').children) b.setAttribute('aria-checked', String(b.dataset.value === this.difficulty));
    for (const b of $('#f-genres').children) {
      const on = this.genres.has(b.dataset.value);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }

  bindForm() {
    $('#add-game').addEventListener('click', () => this.open(null));

    $('#f-status').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) { this.status = b.dataset.value; this.syncChoices(); }
    });
    $('#f-difficulty').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (b) { this.difficulty = b.dataset.value; this.syncChoices(); }
    });
    $('#f-genres').addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      const v = b.dataset.value;
      this.genres.has(v) ? this.genres.delete(v) : this.genres.add(v);
      this.syncChoices();
    });

    // Eliminazione in due tocchi: il primo "arma" il pulsante, il secondo conferma
    const del = $('#f-delete');
    del.addEventListener('click', async () => {
      if (!del.classList.contains('armed')) {
        del.classList.add('armed');
        del.querySelector('span').textContent = 'Conferma eliminazione';
        return;
      }
      del.disabled = true;
      try {
        await deleteGame(this.editing.id);
        closeDialog(this.gameDialog);
        this.app.onDeleted(this.editing.id);
        toast(`${this.editing.title} eliminato`, { icon: 'ti-trash' });
      } catch (err) {
        this.fail('#game-error', ERRORS[err.code] || ERRORS.rete);
      } finally {
        del.disabled = false;
      }
    });

    $('#game-form').addEventListener('submit', e => {
      e.preventDefault();
      this.submit();
    });
  }

  /** Apre il modulo vuoto (game = null) o precompilato. */
  open(game) {
    this.editing = game;
    const raw = game?.raw || {};
    $('#game-dialog-title').textContent = game ? `Modifica ${game.title}` : 'Aggiungi gioco';
    $('#f-title').value = raw.t || '';
    $('#f-players').value = raw.pl || '';
    $('#f-duration').value = raw.dl || '';
    $('#f-age').value = raw.e || '';
    $('#f-description').value = raw.x || '';
    this.status = game?.status || this.app.currentStatus();
    this.difficulty = game?.difficulty || 'Facile';
    this.genres = new Set(game?.genres || []);
    this.syncChoices();

    const del = $('#f-delete');
    del.hidden = !game;
    del.classList.remove('armed');
    del.querySelector('span').textContent = 'Elimina';
    $('#game-error').textContent = '';
    this.gameDialog.querySelectorAll('.invalid').forEach(el => el.classList.remove('invalid'));

    openDialog(this.gameDialog);
    this.gameDialog.querySelector('.modal-body').scrollTop = 0;
    if (!game) $('#f-title').focus();
  }

  /** Controlla i campi, salva nel foglio e aggiorna la griglia. */
  async submit() {
    const title = $('#f-title').value.trim();
    const players = $('#f-players').value.trim();
    let duration = $('#f-duration').value.trim();
    const age = parseInt($('#f-age').value, 10);

    if (!title) return this.fail('#game-error', 'Scrivi il nome del gioco.', '#f-title');
    if (!/\d/.test(players)) return this.fail('#game-error', 'Indica il numero di giocatori, per esempio 2-4.', '#f-players');
    if (!/\d/.test(duration)) return this.fail('#game-error', 'Indica la durata in minuti, per esempio 30-45.', '#f-duration');
    if (!(age > 0)) return this.fail('#game-error', 'Indica l\'età minima.', '#f-age');
    if (!/min|ora|ore/i.test(duration)) duration += ' minuti';

    const id = this.editing?.id || '';
    if (!id && this.app.getGames().some(g => g.id === slugify(title))) {
      return this.fail('#game-error', ERRORS.esiste, '#f-title');
    }

    const record = {
      t: title,
      s: STATUS_TO_CODE[this.status] || 'c',
      pl: players,
      dl: duration,
      e: age,
      f: this.difficulty,
      g: [...this.genres],
      x: $('#f-description').value.trim(),
    };

    const btn = $('#f-save');
    btn.disabled = true;
    $('#game-error').textContent = '';
    try {
      const res = await saveGame(id, record);
      record.id = res.id || id || slugify(title);
      closeDialog(this.gameDialog);
      this.app.onSaved(record);
      toast(this.editing ? 'Modifiche salvate' : `${title} aggiunto`, { icon: this.editing ? 'ti-device-floppy' : 'ti-circle-plus' });
    } catch (err) {
      this.fail('#game-error', ERRORS[err.code] || ERRORS.rete);
    } finally {
      btn.disabled = false;
    }
  }

  /** Mostra un errore e fa "tremare" il campo sbagliato. */
  fail(errorSel, message, fieldSel) {
    $(errorSel).textContent = message;
    if (fieldSel) {
      const field = $(fieldSel);
      field.classList.add('invalid');
      field.addEventListener('input', () => field.classList.remove('invalid'), { once: true });
      replayClass(field, 'shake');
      field.focus();
    }
  }
}

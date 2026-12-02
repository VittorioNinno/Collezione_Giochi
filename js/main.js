/**
 * main.js — avvio del sito: costruisce i controlli, carica i giochi e
 * collega filtri, griglia e area riservata.
 *
 * Flusso di caricamento:
 *  1. mostra subito l'ultima lista salvata nel browser (se c'è);
 *  2. scarica la lista aggiornata dal foglio;
 *  3. ridisegna solo se qualcosa è cambiato (nessun lampeggio).
 */
import { STATUSES, SORTS, PRESETS, DURATIONS, DIFFICULTIES, GENRES, AUTO_TAGS, TAG_COLORS, normalizeGame } from './data.js';
import { hasApi, readCache, fetchGames, fetchFallback, saveGame } from './api.js';
import { createState, persistState, resetState, activeFilterCount, filterGames } from './filters.js';
import { Grid } from './grid.js';
import { Editor } from './editor.js';
import { Transfer } from './transfer.js';
import { Evening } from './evening.js';
import { $, $$, escapeHtml, debounce, animateNumber, replayClass, toast, reducedMotion } from './ui.js';

class App {
  constructor() {
    this.games = [];
    this.rawSignature = '';
    this.state = createState();
    this.sortOpen = false;
    this.filtersOpen = false;
    this.picking = false;

    this.grid = new Grid($('#games-grid'), {
      onEdit: game => this.editor.open(game),
      onPick: id => this.evening.toggle(id),
      onMove: (game, button) => this.moveToCollection(game, button),
    });
    this.evening = new Evening({
      getGames: () => this.games,
      onToggle: (id, picked) => this.grid.setPicked(id, picked),
      onViewChange: () => { this.grid.highlight(null); this.updateUI(); },
    });
    this.grid.isPicked = id => this.evening.has(id);
    this.editor = new Editor({
      getGames: () => this.games,
      currentStatus: () => (this.state.status === 'tutto' ? 'collezione' : this.state.status),
      onAuthChange: (canEdit, docUrl) => { this.transfer.setOwner(this.editor.canEdit, docUrl); this.refreshMode(); },
      onSaved: raw => this.upsert(raw),
      onDeleted: id => this.remove(id),
    });

    this.transfer = new Transfer({
      getGames: () => this.games,
      getRawGames: () => this.games.map(g => g.raw),
      onImported: list => this.setGames(list),
    });

    this.buildControls();
    this.bindEvents();
    this.transfer.setOwner(this.editor.canEdit);
    this.refreshMode(false);
    this.load();
    this.editor.verifySavedPin();
  }

  /* ================================================================== */
  /*  Dati                                                               */
  /* ================================================================== */

  async load() {
    // 1) apertura istantanea dalla cache del browser
    const cached = hasApi ? readCache() : null;
    if (cached) this.setGames(cached, { animate: true });

    // 2) dati aggiornati dal foglio (o dalla copia di riserva)
    try {
      const fresh = await fetchGames();
      this.setGames(fresh, { animate: true });
      this.notice('');
    } catch {
      if (!this.games.length) {
        try {
          this.setGames(await fetchFallback(), { animate: true });
        } catch {
          this.notice('Non riesco ad aprire la lista dei giochi. Riprova più tardi.');
          this.grid.render([], { emptyLabel: 'questa lista' });
          return;
        }
      }
      this.notice('Il foglio non risponde: mostro l\'ultima copia salvata.');
    }
  }

  /** Imposta la lista completa; se è identica a quella mostrata non fa nulla. */
  setGames(rawList, opts) {
    const signature = JSON.stringify(rawList);
    if (signature === this.rawSignature) return;
    this.rawSignature = signature;
    this.games = rawList.map(normalizeGame);
    this.updateUI(opts);
    this.evening.render();
  }

  /** Aggiunge o aggiorna un gioco dopo il salvataggio, senza riscaricare tutto. */
  upsert(raw) {
    const game = normalizeGame(raw);
    const i = this.games.findIndex(g => g.id === game.id);
    if (i >= 0) this.games[i] = game; else this.games.push(game);
    this.rawSignature = '';
    // se il gioco non è visibile con i filtri attuali, si passa alla sua sezione
    if (!filterGames([game], this.state).length) {
      resetState(this.state);
      $('#search-input').value = '';
      this.state.status = game.status;
    }
    this.grid.highlight(game.id);
    this.updateUI();
    requestAnimationFrame(() => {
      this.grid.highlight(game.id, { pop: true });
      this.grid.cards.get(game.id)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    });
    fetchGames().then(list => this.setGames(list)).catch(() => {});
  }

  /** "Sposta in Collezione": cambia solo la sezione del gioco, resta nella vista attuale. */
  async moveToCollection(game, button) {
    if (button) { button.disabled = true; button.querySelector('i').className = 'ti ti-loader-2 spin'; }
    const raw = { ...game.raw, s: 'c' };
    try {
      await saveGame(game.id, raw);
      const i = this.games.findIndex(g => g.id === game.id);
      if (i >= 0) this.games[i] = normalizeGame(raw);
      this.rawSignature = '';
      this.updateUI();               // se si sta guardando un'altra sezione, la scheda esce con un'animazione
      toast(`${game.title} spostato in Collezione`, { icon: 'ti-package-import' });
      fetchGames().then(list => this.setGames(list)).catch(() => {});
    } catch (err) {
      if (button) { button.disabled = false; button.querySelector('i').className = 'ti ti-package-import'; }
      toast(err.code === 'pin' ? 'Accesso scaduto: rientra nell\'area riservata' : 'Spostamento non riuscito, riprova', { error: true });
    }
  }

  remove(id) {
    this.games = this.games.filter(g => g.id !== id);
    this.rawSignature = '';
    this.updateUI();
    fetchGames().then(list => this.setGames(list)).catch(() => {});
  }

  notice(text) {
    const el = $('#notice');
    el.textContent = text;
    el.hidden = !text;
  }

  /** Entrata/uscita dall'area riservata: ridisegna le schede con o senza "Modifica". */
  refreshMode(render = true) {
    this.grid.setMode({ canEdit: this.editor.canEdit, showStatus: this.state.status === 'tutto' });
    if (render) this.updateUI({ animate: false });
  }

  /* ================================================================== */
  /*  Controlli                                                          */
  /* ================================================================== */

  buildControls() {
    // Schede di stato con indicatore scorrevole
    $('#status-tabs').innerHTML = `<span class="tab-indicator" aria-hidden="true"></span>` + STATUSES.map(s => `
      <button class="tab" type="button" data-status="${s.id}">
        ${s.label} <span class="tab-num" data-count="${s.id}">0</span>
      </button>`).join('');

    $('#sort-menu').innerHTML = SORTS.map(s => `
      <button class="select-option" type="button" role="option" data-sort="${s.id}">
        <span>${s.label}</span><i class="ti ti-check" aria-hidden="true"></i>
      </button>`).join('');

    $('#quick-presets').insertAdjacentHTML('beforeend', PRESETS.map(p => `
      <button class="chip" type="button" data-preset="${p.id}" aria-pressed="false">
        <i class="ti ${p.icon}" aria-hidden="true"></i><span>${p.label}</span>
      </button>`).join(''));

    $('#duration-options').innerHTML = DURATIONS.map(d => `
      <button class="chip" type="button" data-duration="${d.id}">${d.label}</button>`).join('');

    $('#difficulty-options').innerHTML = DIFFICULTIES.slice(0, 6).map(d => `
      <button class="chip" type="button" data-difficulty="${escapeHtml(d)}">${escapeHtml(d)}</button>`).join('');

    $('#tag-options').innerHTML = [...GENRES, ...AUTO_TAGS].map(t => `
      <button class="chip" type="button" data-tag="${escapeHtml(t)}" aria-pressed="false">
        <span class="tag-dot" style="--dot-color:${TAG_COLORS[t] || '#9ca3af'}"></span>${escapeHtml(t)}
      </button>`).join('');
  }

  bindEvents() {
    const s = this.state;
    const changed = () => {
      // toccare un filtro fa uscire dalla vista "Serata"
      if (this.evening.viewing) { this.evening.viewing = false; this.evening.fromLink = false; this.evening.render(); }
      this.grid.highlight(null);
      this.updateUI();
    };

    $('#status-tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-status]');
      if (!b || b.dataset.status === s.status) return;
      s.status = b.dataset.status;
      this.grid.setMode({ showStatus: s.status === 'tutto' });
      changed();
    });

    // Ricerca: aspetta una frazione di secondo dopo l'ultimo tasto
    const search = $('#search-input');
    search.addEventListener('input', debounce(() => { s.search = search.value; changed(); }, 110));

    // Menu di ordinamento
    const dropdown = $('#sort-dropdown');
    const setSortOpen = open => {
      this.sortOpen = open;
      dropdown.classList.toggle('open', open);
      $('#sort-trigger').setAttribute('aria-expanded', String(open));
    };
    $('#sort-trigger').addEventListener('click', e => { e.stopPropagation(); setSortOpen(!this.sortOpen); });
    $('#sort-menu').addEventListener('click', e => {
      const b = e.target.closest('[data-sort]');
      if (!b) return;
      s.sort = b.dataset.sort;
      setSortOpen(false);
      changed();
    });
    document.addEventListener('click', e => { if (this.sortOpen && !dropdown.contains(e.target)) setSortOpen(false); });

    // Pannello filtri
    $('#toggle-filters').addEventListener('click', () => {
      this.filtersOpen = !this.filtersOpen;
      $('#filters-collapse').classList.toggle('open', this.filtersOpen);
      $('#toggle-filters').classList.toggle('is-open', this.filtersOpen);
      $('#toggle-filters').setAttribute('aria-expanded', String(this.filtersOpen));
    });

    $('#pick-random').addEventListener('click', () => this.pickRandom());
    document.querySelector('[data-evening-exit]').addEventListener('click', () => this.evening.setViewing(false));
    $('#reset-filters').addEventListener('click', () => {
      resetState(s);
      search.value = '';
      changed();
    });

    $('#quick-presets').addEventListener('click', e => {
      const b = e.target.closest('[data-preset]');
      if (!b) return;
      s.preset = s.preset === b.dataset.preset ? null : b.dataset.preset;
      changed();
    });

    $('#players-dec').addEventListener('click', () => { s.players = Math.max(0, s.players - 1); changed(); });
    $('#players-inc').addEventListener('click', () => { s.players = Math.min(12, s.players + 1); changed(); });

    $('#duration-options').addEventListener('click', e => {
      const b = e.target.closest('[data-duration]');
      if (b) { s.duration = b.dataset.duration; changed(); }
    });
    $('#difficulty-options').addEventListener('click', e => {
      const b = e.target.closest('[data-difficulty]');
      if (b) { s.difficulty = s.difficulty === b.dataset.difficulty ? 'any' : b.dataset.difficulty; changed(); }
    });
    $('#tag-options').addEventListener('click', e => {
      const b = e.target.closest('[data-tag]');
      if (!b) return;
      const t = b.dataset.tag;
      s.tags.has(t) ? s.tags.delete(t) : s.tags.add(t);
      changed();
    });

    // Scorciatoie da tastiera: "/" cerca, Esc chiude il menu
    document.addEventListener('keydown', e => {
      const typing = /input|textarea/i.test(document.activeElement?.tagName || '');
      if (e.key === '/' && !typing && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        search.focus();
      }
      if (e.key === 'Escape' && this.sortOpen) setSortOpen(false);
    });

    // Pulsante "torna su"
    const toTop = $('#to-top');
    let ticking = false;
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        toTop.classList.toggle('show', window.scrollY > 600);
        ticking = false;
      });
    }, { passive: true });
    toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }));

    // L'indicatore delle schede segue i cambi di dimensione della finestra
    new ResizeObserver(() => this.moveTabIndicator(false)).observe($('#status-tabs'));
  }

  /* ================================================================== */
  /*  Aggiornamento dell'interfaccia                                     */
  /* ================================================================== */

  updateUI({ animate = true } = {}) {
    const s = this.state;
    persistState(s);

    // Schede di stato e conteggi
    $$('[data-status]').forEach(b => {
      const on = b.dataset.status === s.status;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    STATUSES.forEach(st => {
      const n = st.id === 'tutto' ? this.games.length : this.games.filter(g => g.status === st.id).length;
      animateNumber($(`[data-count="${st.id}"]`), n);
    });
    this.moveTabIndicator(true);

    // Ordinamento
    $('#sort-label').textContent = SORTS.find(x => x.id === s.sort)?.label || SORTS[0].label;
    $$('[data-sort]').forEach(b => {
      const on = b.dataset.sort === s.sort;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-selected', String(on));
    });

    // Numero di filtri attivi
    const count = activeFilterCount(s);
    const badge = $('#filter-count-badge');
    if (badge.textContent !== String(count) && count > 0) replayClass(badge, 'bump');
    badge.textContent = count;
    badge.hidden = count === 0;
    $('#toggle-filters').classList.toggle('has-filters', count > 0);

    // Stato di chip e pulsanti
    const press = (sel, test) => $$(sel).forEach(b => {
      const on = test(b);
      b.classList.toggle('active', on);
      if (b.hasAttribute('aria-pressed')) b.setAttribute('aria-pressed', String(on));
    });
    press('[data-preset]', b => b.dataset.preset === s.preset);
    press('[data-duration]', b => b.dataset.duration === s.duration);
    press('[data-difficulty]', b => b.dataset.difficulty === s.difficulty);
    press('[data-tag]', b => s.tags.has(b.dataset.tag));
    $('#players-value').textContent = s.players === 0 ? 'Tutti' : s.players;

    // Griglia e contatore (in modalità "Serata" si vedono solo i giochi scelti, senza filtri)
    const evening = this.evening.viewing;
    const list = evening ? this.evening.games() : filterGames(this.games, s);
    const status = STATUSES.find(x => x.id === s.status);
    this.grid.setMode({ showStatus: evening || s.status === 'tutto' });
    this.grid.render(list, { emptyLabel: evening ? 'questa serata' : status.label, animate });
    document.body.classList.toggle('evening-view', evening);
    $('#evening-banner').hidden = !evening;
    $('#evening-banner-text').textContent = this.evening.fromLink
      ? 'Ti hanno condiviso questi giochi per la serata.'
      : 'Stai vedendo solo i giochi scelti per la serata.';

    const counter = $('#visible-count');
    const label = n => `${n === 1 ? '1 gioco' : `${n} giochi`}${evening ? ' · Serata' : s.status === 'collezione' ? '' : ` · ${status.label}`}`;
    if (counter.dataset.value !== String(list.length)) replayClass(counter, 'bump');
    animateNumber(counter, list.length, label);
    this.lastList = list;
  }

  /** Sposta l'indicatore sotto la scheda di stato attiva. */
  moveTabIndicator(animate) {
    const indicator = $('.tab-indicator');
    const active = $(`.tab[data-status="${this.state.status}"]`);
    if (!indicator || !active) return;
    if (!animate || !this.indicatorReady) indicator.style.transition = 'none';
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
    // sul telefono le schede scorrono di lato: porta in vista quella attiva
    const bar = $('#status-tabs');
    if (bar.scrollWidth > bar.clientWidth) {
      const target = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
      bar.scrollTo({ left: Math.max(0, target), behavior: animate && !reducedMotion() ? 'smooth' : 'auto' });
    }
    if (!animate || !this.indicatorReady) {
      void indicator.offsetWidth;
      indicator.style.transition = '';
      this.indicatorReady = true;
    }
  }

  /** "Pesca un gioco": estrazione animata tra i giochi filtrati. */
  async pickRandom() {
    if (this.picking) return;
    const list = this.lastList || [];
    if (!list.length) {
      toast('Nessun gioco con questi filtri', { error: true });
      return;
    }
    this.picking = true;
    const btn = $('#pick-random');
    btn.classList.add('rolling');
    btn.disabled = true;
    try {
      const chosen = await this.grid.roulette(list);
      toast(`Stasera: ${chosen.title}`, { icon: 'ti-dice-5' });
    } finally {
      btn.classList.remove('rolling');
      btn.disabled = false;
      this.picking = false;
    }
  }
}

new App();

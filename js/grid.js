/**
 * grid.js — griglia delle schede, senza tremolio.
 *
 * Perché prima la pagina tremolava: a ogni tasto premuto nella ricerca o a
 * ogni filtro l'intera griglia veniva ricostruita con innerHTML, quindi tutte
 * le schede ripartivano con l'animazione di entrata, le fisarmoniche aperte si
 * richiudevano e la pagina cambiava altezza di colpo.
 *
 * Qui invece ogni scheda viene creata una sola volta e poi riutilizzata:
 *  - le schede che restano vengono solo spostate, con un'animazione FLIP
 *    (si misura la posizione prima e dopo e si anima la differenza);
 *  - solo le schede nuove fanno l'animazione di entrata;
 *  - le schede che escono svaniscono sul posto invece di sparire di colpo;
 *  - una scheda viene ridisegnata solo se i suoi dati sono cambiati.
 *
 * Un clic su una scheda la espande a tutta riga (descrizione accanto ai dati);
 * un altro clic la richiude. Si espande una scheda alla volta.
 */
import { STATUSES, TAG_COLORS, difficultyTone } from './data.js';
import { escapeHtml, reducedMotion } from './ui.js';

const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export class Grid {
  /**
   * @param {HTMLElement} root  contenitore della griglia
   * @param {object} handlers   { onEdit(game), onPick(id), onMove(game) }
   */
  constructor(root, handlers = {}) {
    this.root = root;
    this.handlers = handlers;
    this.cards = new Map();      // id → elemento della scheda
    this.games = new Map();      // id → gioco mostrato
    this.highlightedId = null;
    this.expandedId = null;      // scheda espansa a tutta riga
    this.isPicked = () => false; // impostato da main.js: il gioco è nella serata?
    this.canEdit = false;
    this.showStatus = false;
    this.firstRender = true;
    this.emptyEl = null;
    this.bindEvents();
  }

  /* ------------------------------------------------------------------ */
  /*  Disegno della lista                                                */
  /* ------------------------------------------------------------------ */

  /**
   * Mostra esattamente questi giochi, in quest'ordine.
   * @param {Array} list    giochi già filtrati e ordinati
   * @param {object} opts   { emptyLabel, animate }
   */
  render(list, { emptyLabel = '', animate = true } = {}) {
    const motion = animate && !reducedMotion();
    const gridBox = this.root.getBoundingClientRect();

    // 1) FIRST: posizione attuale di ogni scheda visibile
    const before = new Map();
    if (motion && !this.firstRender) {
      for (const [id, el] of this.cards) {
        if (el.isConnected) before.set(id, el.getBoundingClientRect());
      }
    }

    // Rimuove le schede scheletro del primo caricamento
    if (this.firstRender) {
      [...this.root.childNodes].forEach(node => node.remove()); // scheletri e spazi vuoti
      this.root.removeAttribute('aria-busy');
    }

    // 2) Schede che escono: svaniscono sul posto
    const nextIds = new Set(list.map(g => g.id));
    if (this.expandedId && !nextIds.has(this.expandedId)) this.expandedId = null;
    const leaving = [];
    for (const [id, el] of this.cards) {
      if (!nextIds.has(id) && el.isConnected) leaving.push([id, el]);
    }
    for (const [id, el] of leaving) {
      this.cards.delete(id);
      this.games.delete(id);
      const rect = before.get(id);
      if (motion && rect && leaving.length <= 40 && this.inViewport(rect)) {
        this.fadeOut(el, rect, gridBox);
      } else {
        el.remove();
      }
    }

    // 3) Inserisce o sposta le schede nell'ordine giusto (spostando solo quelle fuori posto)
    const entering = [];
    let anchor = this.root.firstChild;
    for (const game of list) {
      let el = this.cards.get(game.id);
      if (!el) {
        el = this.createCard(game);
        this.cards.set(game.id, el);
        entering.push(el);
      } else {
        this.updateCard(el, game);
      }
      this.games.set(game.id, game);
      el.classList.toggle('highlighted', this.highlightedId === game.id);

      // salta eventuali schede in uscita, che restano in fondo
      while (anchor && anchor.classList && anchor.classList.contains('leaving')) anchor = anchor.nextSibling;
      if (el !== anchor) this.root.insertBefore(el, anchor);
      else anchor = anchor.nextSibling;
    }

    // Stato vuoto
    this.renderEmpty(list.length === 0, emptyLabel);

    if (!motion) {
      this.firstRender = false;
      return;
    }

    // 4) LAST + INVERT + PLAY: anima lo spostamento delle schede rimaste
    for (const [id, rect] of before) {
      const el = this.cards.get(id);
      if (!el) continue;
      const now = el.getBoundingClientRect();
      const dx = rect.left - now.left;
      const dy = rect.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      if (!this.inViewport(rect) && !this.inViewport(now)) continue; // fuori schermo: inutile animare
      el.getAnimations().forEach(a => a.id === 'flip' && a.cancel());
      const anim = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: 420, easing: EASE },
      );
      anim.id = 'flip';
    }

    // 5) Entrata delle schede nuove, una dopo l'altra (solo quelle sullo schermo)
    let order = 0;
    for (const el of entering) {
      const rect = el.getBoundingClientRect();
      if (!this.inViewport(rect)) continue;
      const delay = Math.min(order++, 14) * (this.firstRender ? 35 : 25);
      el.animate(
        [
          { opacity: 0, transform: 'translateY(12px) scale(0.985)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 380, delay, easing: EASE, fill: 'backwards' },
      );
    }

    this.firstRender = false;
  }

  /** Scheda in uscita: viene tolta dal flusso e svanisce dove si trovava. */
  fadeOut(el, rect, gridBox) {
    el.classList.add('leaving');
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'absolute',
      left: `${rect.left - gridBox.left}px`,
      top: `${rect.top - gridBox.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      margin: '0',
      pointerEvents: 'none',
      zIndex: '0',
    });
    this.root.append(el);
    const anim = el.animate(
      [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.94)' }],
      { duration: 220, easing: 'ease-in', fill: 'forwards' },
    );
    anim.onfinish = () => el.remove();
  }

  inViewport(rect) {
    return rect.bottom > -100 && rect.top < window.innerHeight + 100;
  }

  renderEmpty(isEmpty, label) {
    if (!isEmpty) {
      this.emptyEl?.remove();
      return;
    }
    if (!this.emptyEl) {
      this.emptyEl = document.createElement('div');
      this.emptyEl.className = 'empty-state';
    }
    this.emptyEl.innerHTML = `
      <i class="ti ti-mood-empty" aria-hidden="true"></i>
      <p>Nessun gioco in <strong>${escapeHtml(label)}</strong> corrisponde a questi filtri.</p>
      <p style="font-size:.85rem;color:var(--text-muted)">Prova ad allargare la durata o a togliere una categoria.</p>`;
    if (!this.emptyEl.isConnected) this.root.prepend(this.emptyEl);
  }

  /* ------------------------------------------------------------------ */
  /*  Singola scheda                                                     */
  /* ------------------------------------------------------------------ */

  /** Chiave che decide se una scheda va ridisegnata. */
  cardKey(game) {
    return `${game.signature}|${this.canEdit}|${this.showStatus}`;
  }

  createCard(game) {
    const el = document.createElement('article');
    el.dataset.gameId = game.id;
    this.fillCard(el, game);
    return el;
  }

  updateCard(el, game) {
    if (el.dataset.key === this.cardKey(game)) return;   // nulla da cambiare: niente ridisegno
    this.fillCard(el, game);
  }

  fillCard(el, game) {
    const tone = difficultyTone(game.difficulty);
    el.className = `game-card tone-${tone}`;
    el.dataset.key = this.cardKey(game);
    const expanded = this.expandedId === game.id;

    const players = game.minPlayers === game.maxPlayers
      ? `${game.minPlayers}`
      : game.maxPlayers >= 12 && /\+/.test(game.raw.pl) ? `${game.minPlayers}+` : `${game.minPlayers}–${game.maxPlayers}`;
    const duration = game.minMinutes === game.maxMinutes ? `${game.minMinutes}'` : `${game.minMinutes}–${game.maxMinutes}'`;
    const status = STATUSES.find(s => s.id === game.status);
    const detailsId = `d-${game.id}`;

    el.innerHTML = `
      <div class="card-header">
        <div>
          <h2 class="game-title">${escapeHtml(game.title)}</h2>
          ${this.showStatus && game.status !== 'collezione'
            ? `<span class="where-badge"><i class="ti ${status.icon}" aria-hidden="true"></i>${escapeHtml(status.label)}</span>` : ''}
        </div>
        <span class="diff-badge diff-${tone}">${escapeHtml(game.difficulty)}</span>
      </div>

      <div class="card-meta">
        <div class="meta-item" ${game.playersNote ? `title="${escapeHtml(game.raw.pl)}"` : ''}>
          <span class="meta-value"><i class="ti ti-users" aria-hidden="true"></i>${players}</span>
          <span class="meta-label">${game.maxPlayers === 1 ? 'giocatore' : 'giocatori'}${game.playersNote ? '*' : ''}</span>
        </div>
        <div class="meta-item">
          <span class="meta-value"><i class="ti ti-clock" aria-hidden="true"></i>${duration}</span>
          <span class="meta-label">durata</span>
        </div>
        <div class="meta-item">
          <span class="meta-value"><i class="ti ti-cake" aria-hidden="true"></i>${game.age}+</span>
          <span class="meta-label">anni</span>
        </div>
      </div>

      <div class="card-tags">
        ${game.tags.map(t => `
          <span class="tag"><span class="tag-dot" style="--dot-color:${TAG_COLORS[t] || '#9ca3af'}"></span>${escapeHtml(t)}</span>`).join('')}
      </div>

      <div class="card-details">
        <div class="details-row">
          <button class="details-trigger" type="button" aria-expanded="false" aria-controls="${detailsId}">
            <span>Di che cosa parla</span>
            <span class="chevron-btn" aria-hidden="true"><i class="ti ti-chevron-down"></i></span>
          </button>
          <button class="pick-btn" type="button" data-pick aria-pressed="false" aria-label="Aggiungi ${escapeHtml(game.title)} alla serata" title="Aggiungi alla serata"><i class="ti ti-circle-plus"></i></button>
          ${this.canEdit && game.status !== 'collezione' ? `<button class="move-btn" type="button" data-move aria-label="Sposta ${escapeHtml(game.title)} in Collezione" title="Sposta in Collezione"><i class="ti ti-package-import"></i></button>` : ''}
          ${this.canEdit ? `<button class="edit-btn" type="button" data-edit aria-label="Modifica ${escapeHtml(game.title)}"><i class="ti ti-pencil"></i></button>` : ''}
        </div>
        <div class="details-collapse" id="${detailsId}">
          <div class="details-collapse-inner">
            <div class="details-body">
              ${escapeHtml(game.description || 'Nessuna descrizione.')}
              ${game.playersNote ? `<br><br><small>* Giocatori: ${escapeHtml(game.raw.pl)}</small>` : ''}
            </div>
          </div>
        </div>
      </div>`;
    this.applyExpanded(el, expanded);
    this.applyPicked(el, this.isPicked(game.id));
  }

  /** Segna una scheda come scelta per la serata (senza ridisegnarla). */
  applyPicked(el, picked) {
    el.classList.toggle('picked', picked);
    const b = el.querySelector('[data-pick]');
    if (!b) return;
    b.setAttribute('aria-pressed', String(picked));
    b.title = picked ? 'Togli dalla serata' : 'Aggiungi alla serata';
    b.querySelector('i').className = `ti ${picked ? 'ti-circle-check' : 'ti-circle-plus'}`;
  }

  setPicked(id, picked) {
    const el = this.cards.get(id);
    if (!el) return;
    this.applyPicked(el, picked);
    if (picked && !reducedMotion()) {
      el.querySelector('[data-pick] i')?.animate(
        [{ transform: 'scale(0.4) rotate(-90deg)' }, { transform: 'scale(1.25)' }, { transform: 'none' }],
        { duration: 380, easing: 'cubic-bezier(0.2, 1.3, 0.3, 1)' },
      );
    }
  }

  /** Imposta classi e attributi di una scheda espansa o chiusa. */
  applyExpanded(el, expanded) {
    el.classList.toggle('expanded', expanded);
    el.querySelector('.card-details')?.classList.toggle('open', expanded);
    el.querySelector('.details-trigger')?.setAttribute('aria-expanded', String(expanded));
  }

  /**
   * Espande una scheda a tutta riga (id) o chiude quella aperta (null).
   *
   * Animazione in tre parti, tutte insieme:
   *  - la scheda che si apre "cresce" dalla sua vecchia posizione e dimensione
   *    (spostamento + ritaglio che si allarga, senza deformare il testo);
   *  - le altre schede scivolano nei nuovi posti, con un piccolo ritardo
   *    che aumenta con la distanza, così il riordino si legge come un'onda;
   *  - la pagina scorre per mettere la scheda aperta al centro dello schermo.
   */
  setExpanded(id, { scroll = true } = {}) {
    if (id === this.expandedId) return;
    const motion = !reducedMotion();
    const DURATION = 520;
    const SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)';

    // FIRST: posizioni di tutte le schede prima del cambio
    const before = new Map();
    if (motion) {
      for (const [cid, card] of this.cards) {
        if (card.isConnected && !card.classList.contains('leaving')) before.set(cid, card.getBoundingClientRect());
      }
    }

    const prev = this.cards.get(this.expandedId);
    if (prev) this.applyExpanded(prev, false);
    this.expandedId = id;
    const el = this.cards.get(id);
    if (el) this.applyExpanded(el, true);

    // Dove dovrà scorrere la pagina (calcolato sul layout finale)
    const focusCard = el || prev;
    let scrollTarget = null;
    if (scroll && focusCard) {
      const r = focusCard.getBoundingClientRect();
      const fits = r.height < window.innerHeight - 48;
      const top = window.scrollY + r.top;
      scrollTarget = fits ? top - (window.innerHeight - r.height) / 2 : top - 24;
      // chiudendo, si scorre solo se la scheda è finita fuori dallo schermo
      if (!el && r.top >= 0 && r.bottom <= window.innerHeight) scrollTarget = null;
    }

    if (motion) {
      const origin = el ? before.get(id) : null;
      const now = el?.getBoundingClientRect();

      for (const [cid, r0] of before) {
        const card = this.cards.get(cid);
        if (!card) continue;
        const r1 = card.getBoundingClientRect();
        const visible = this.inViewport(r0) || this.inViewport(r1);
        if (!visible) continue;
        const dx = r0.left - r1.left;
        const dy = r0.top - r1.top;
        card.getAnimations().forEach(a => (a.id === 'flip' || a.id === 'grow') && a.cancel());

        if (card === el) {
          // Cresce dalla vecchia scheda: parte ritagliata alla vecchia misura
          const right = Math.max(0, r1.width - r0.width);
          const bottom = Math.max(0, r1.height - r0.height);
          const a = card.animate([
            { transform: `translate(${dx}px, ${dy}px)`, clipPath: `inset(0 ${right}px ${bottom}px 0 round 14px)` },
            { transform: 'none', clipPath: 'inset(0 0 0 0 round 14px)' },
          ], { duration: DURATION, easing: SPRING });
          a.id = 'grow';
          continue;
        }
        if (card === prev) {
          // Si richiude: scivola al suo posto con una leggera dissolvenza
          const a = card.animate([
            { transform: `translate(${dx}px, ${dy}px) scale(0.98)`, opacity: 0.55 },
            { transform: 'none', opacity: 1 },
          ], { duration: DURATION, easing: SPRING });
          a.id = 'flip';
          continue;
        }
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        // Onda: le schede più lontane dalla scheda aperta partono un attimo dopo
        const ref = now || r1;
        const dist = Math.hypot(r1.left - ref.left, r1.top - ref.top);
        const a = card.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration: DURATION, delay: Math.min(140, dist / 8), easing: SPRING, fill: 'backwards' },
        );
        a.id = 'flip';
      }

      // Il contenuto della scheda aperta entra dopo che ha iniziato a crescere
      if (el && origin) {
        const body = el.querySelector('.details-body');
        body?.animate(
          [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
          { duration: 380, delay: 160, easing: SPRING, fill: 'backwards' },
        );
      }
    }

    // Porta la scheda al centro dello schermo e le dà il focus (utile da tastiera)
    if (scrollTarget !== null) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: Math.max(0, Math.min(max, scrollTarget)), behavior: motion ? 'smooth' : 'auto' });
    }
    if (el) {
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      el.focus({ preventScroll: true });
    }
  }

  /** Ridisegna tutte le schede (es. quando si entra o si esce dall'area riservata). */
  setMode({ canEdit = this.canEdit, showStatus = this.showStatus }) {
    this.canEdit = canEdit;
    this.showStatus = showStatus;
  }

  /* ------------------------------------------------------------------ */
  /*  Eventi: fisarmonica, modifica, alone che segue il puntatore        */
  /* ------------------------------------------------------------------ */

  bindEvents() {
    this.root.addEventListener('click', e => {
      const card = e.target.closest('.game-card');
      if (!card || card.classList.contains('leaving')) return;

      if (e.target.closest('[data-pick]')) {
        this.handlers.onPick?.(card.dataset.gameId);
        return;
      }

      if (e.target.closest('[data-move]')) {
        const game = this.games.get(card.dataset.gameId);
        if (game) this.handlers.onMove?.(game, e.target.closest('[data-move]'));
        return;
      }

      if (e.target.closest('[data-edit]')) {
        const game = this.games.get(card.dataset.gameId);
        if (game) this.handlers.onEdit?.(game);
        return;
      }

      // Clic in un punto qualsiasi della scheda: espande o richiude.
      // Non scatta se si sta selezionando del testo (es. per copiarlo).
      if (window.getSelection()?.toString().trim() && e.target.closest('.details-body')) return;
      const id = card.dataset.gameId;
      this.setExpanded(this.expandedId === id ? null : id);
    });

    // L'alone segue il puntatore: aggiornato al massimo una volta per fotogramma
    let frame = 0;
    let last = null;
    this.root.addEventListener('pointermove', e => {
      if (e.pointerType !== 'mouse') return;
      last = e;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const card = last.target.closest?.('.game-card');
        if (!card) return;
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${last.clientX - r.left}px`);
        card.style.setProperty('--my', `${last.clientY - r.top}px`);
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /*  Evidenziazione e "Pesca un gioco"                                  */
  /* ------------------------------------------------------------------ */

  highlight(id, { pop = false } = {}) {
    this.highlightedId = id;
    for (const [cid, el] of this.cards) {
      el.classList.toggle('highlighted', cid === id);
      el.classList.remove('just-picked');
    }
    const el = this.cards.get(id);
    if (el && pop) {
      void el.offsetWidth;
      el.classList.add('just-picked');
      el.addEventListener('animationend', ev => ev.animationName === 'pickGlow' && el.classList.remove('just-picked'));
    }
  }

  /**
   * Estrazione "a roulette": una luce salta tra le schede sullo schermo,
   * rallenta e si ferma sul gioco scelto.
   * @returns {Promise<void>}
   */
  async roulette(list) {
    const chosen = list[Math.floor(Math.random() * list.length)];
    this.highlight(null);

    if (!reducedMotion() && list.length > 1) {
      const onScreen = list
        .map(g => this.cards.get(g.id))
        .filter(el => el && this.inViewport(el.getBoundingClientRect()));
      const pool = onScreen.length > 1 ? onScreen : list.map(g => this.cards.get(g.id)).filter(Boolean);
      let prev = null;
      const steps = 11;
      for (let i = 0; i < steps; i++) {
        let el;
        do { el = pool[Math.floor(Math.random() * pool.length)]; } while (pool.length > 1 && el === prev);
        prev?.classList.remove('roulette');
        el.classList.add('roulette');
        prev = el;
        await new Promise(r => setTimeout(r, 55 + i * i * 2.2)); // rallenta verso la fine
      }
      prev?.classList.remove('roulette');
    }

    const el = this.cards.get(chosen.id);
    if (el) {
      el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
      await new Promise(r => setTimeout(r, reducedMotion() ? 0 : 280));
      this.setExpanded(chosen.id);
      this.highlight(chosen.id, { pop: true });
    }
    return chosen;
  }
}

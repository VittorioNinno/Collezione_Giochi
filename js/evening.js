/**
 * evening.js — "Serata": selezione di uno o più giochi da condividere.
 *
 * - Ogni scheda ha un pulsante per aggiungerla o toglierla dalla serata.
 * - Quando c'è almeno un gioco selezionato compare una barra in basso con:
 *   numero di giochi, giocatori adatti a tutti, durata totale,
 *   "Mostra" (vede solo la serata), "Condividi" e "Svuota".
 * - "Condividi" usa la condivisione del telefono (WhatsApp, Telegram…) se c'è,
 *   altrimenti copia testo e link negli appunti.
 * - Il link condiviso ha la forma  …/?serata=azul,camel-up  : chi lo apre vede
 *   subito solo quei giochi.
 * La selezione resta salvata nel browser tra una visita e l'altra.
 */
import { CONFIG } from '../config.js';
import { $, escapeHtml, toast, animateNumber, replayClass, reducedMotion } from './ui.js';

export class Evening {
  /**
   * @param {object} app  { getGames(), onToggle(id, picked), onViewChange() }
   */
  constructor(app) {
    this.app = app;
    this.picked = new Set(this.load());
    this.viewing = false;
    this.fromLink = false;
    this.bar = $('#evening-bar');
    this.readLink();
    this.bind();
  }

  /* ---------- Salvataggio ---------- */

  load() {
    try { return JSON.parse(localStorage.getItem(CONFIG.storage.evening)) || []; } catch { return []; }
  }

  save() {
    try { localStorage.setItem(CONFIG.storage.evening, JSON.stringify([...this.picked])); } catch { /* niente */ }
  }

  /** Se la pagina è stata aperta da un link condiviso, carica quella serata. */
  readLink() {
    const param = new URLSearchParams(location.search).get('serata');
    if (!param) return;
    const ids = param.split(',').map(s => s.trim()).filter(Boolean);
    if (!ids.length) return;
    this.picked = new Set(ids);
    this.viewing = true;
    this.fromLink = true;
    this.save();
    // toglie il parametro dall'indirizzo: ricaricando si torna al catalogo normale
    history.replaceState(null, '', location.pathname + location.hash);
  }

  has(id) {
    return this.picked.has(id);
  }

  /* ---------- Selezione ---------- */

  toggle(id) {
    const on = !this.picked.has(id);
    on ? this.picked.add(id) : this.picked.delete(id);
    this.save();
    this.app.onToggle(id, on);
    if (!this.picked.size && this.viewing) this.setViewing(false);
    else if (this.viewing && !on) this.app.onViewChange();
    this.render();
  }

  clear() {
    const ids = [...this.picked];
    this.picked.clear();
    this.save();
    ids.forEach(id => this.app.onToggle(id, false));
    if (this.viewing) this.setViewing(false);
    this.render();
    toast('Serata svuotata', { icon: 'ti-trash' });
  }

  setViewing(on) {
    this.viewing = on;
    this.fromLink = this.fromLink && on;
    this.app.onViewChange();
    this.render();
    window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  /** Giochi della serata presenti nel catalogo, in ordine alfabetico. */
  games() {
    return this.app.getGames()
      .filter(g => this.picked.has(g.id))
      .sort((a, b) => a.title.localeCompare(b.title, 'it', { numeric: true }));
  }

  /* ---------- Barra in basso ---------- */

  bind() {
    this.bar.addEventListener('click', e => {
      const b = e.target.closest('[data-evening]');
      if (!b) return;
      const action = b.dataset.evening;
      if (action === 'view') this.setViewing(!this.viewing);
      if (action === 'share') this.share();
      if (action === 'clear') this.clear();
    });
  }

  /** Riassunto: quanti giocatori vanno bene per tutti i giochi e quanto dura la serata. */
  summary(list) {
    const min = Math.max(...list.map(g => g.minPlayers));
    const max = Math.min(...list.map(g => g.maxPlayers));
    let players = 'giocatori diversi';
    if (min <= max) {
      if (max >= 12) players = `${min}+ giocatori`;
      else if (min === max) players = `${min} ${min === 1 ? 'giocatore' : 'giocatori'}`;
      else players = `${min}–${max} giocatori`;
    }
    const tMin = list.reduce((s, g) => s + g.minMinutes, 0);
    const tMax = list.reduce((s, g) => s + g.maxMinutes, 0);
    const fmt = m => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}'` : ''}` : `${m}'`);
    const time = tMin === tMax ? fmt(tMin) : `${fmt(tMin)}–${fmt(tMax)}`;
    return { players, time, fits: min <= max };
  }

  render() {
    const list = this.games();
    const show = list.length > 0;
    this.bar.classList.toggle('show', show);
    this.bar.toggleAttribute('inert', !show);
    this.bar.setAttribute('aria-hidden', String(!show));
    document.body.classList.toggle('has-evening', show);
    if (!show) return;

    const { players, time, fits } = this.summary(list);
    const count = $('#evening-count');
    if (count.dataset.value !== String(list.length)) replayClass(count, 'bump');
    animateNumber(count, list.length);
    $('#evening-label').textContent = list.length === 1 ? 'gioco per la serata' : 'giochi per la serata';
    $('#evening-meta').innerHTML = `
      <span class="${fits ? '' : 'warn'}"><i class="ti ti-users" aria-hidden="true"></i>${escapeHtml(players)}</span>
      <span><i class="ti ti-clock" aria-hidden="true"></i>${escapeHtml(time)} in tutto</span>`;
    const view = this.bar.querySelector('[data-evening="view"]');
    view.innerHTML = this.viewing
      ? '<i class="ti ti-layout-grid" aria-hidden="true"></i><span>Catalogo</span>'
      : '<i class="ti ti-eye" aria-hidden="true"></i><span>Mostra</span>';
    view.setAttribute('aria-pressed', String(this.viewing));
  }

  /* ---------- Condivisione ---------- */

  link() {
    const ids = this.games().map(g => g.id).join(',');
    return `${location.origin}${location.pathname}?serata=${encodeURIComponent(ids).replace(/%2C/g, ',')}`;
  }

  text() {
    const lines = this.games().map(g => {
      const pl = g.minPlayers === g.maxPlayers ? g.minPlayers : `${g.minPlayers}–${g.maxPlayers >= 12 ? '+' : g.maxPlayers}`;
      const dur = g.minMinutes === g.maxMinutes ? `${g.minMinutes}'` : `${g.minMinutes}–${g.maxMinutes}'`;
      return `• ${g.title} (${pl} giocatori, ${dur})`;
    });
    return `Stasera si gioca a:\n${lines.join('\n')}`;
  }

  async share() {
    const url = this.link();
    const text = this.text();
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Giochi per la serata', text, url });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return; // l'utente ha chiuso la finestra di condivisione
      }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n\n${url}`);
      toast('Lista e link copiati: incollali dove vuoi', { icon: 'ti-copy', duration: 3200 });
    } catch {
      prompt('Copia questo link:', url);
    }
  }
}

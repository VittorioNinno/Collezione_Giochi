/**
 * filters.js — stato dei filtri, filtro e ordinamento della lista.
 */
import { PRESETS, DURATIONS, difficultyRank } from './data.js';
import { loadFilters, saveFilters } from './api.js';

/** Stato iniziale (o ripristinato dall'ultima visita). */
export function createState() {
  const saved = loadFilters() || {};
  return {
    status: saved.status || 'collezione',
    search: '',
    sort: saved.sort || 'az',
    preset: null,
    players: saved.players || 0,
    duration: saved.duration || 'any',
    difficulty: saved.difficulty || 'any',
    tags: new Set(saved.tags || []),
  };
}

/** Salva le scelte che ha senso ritrovare alla prossima visita. */
export function persistState(state) {
  saveFilters({
    status: state.status,
    sort: state.sort,
    players: state.players,
    duration: state.duration,
    difficulty: state.difficulty,
    tags: [...state.tags],
  });
}

export function resetState(state) {
  Object.assign(state, { search: '', preset: null, players: 0, duration: 'any', difficulty: 'any' });
  state.tags.clear();
}

/** Quanti filtri avanzati sono attivi (numero sul pulsante "Filtri"). */
export function activeFilterCount(state) {
  return (state.players > 0) + (state.duration !== 'any') + (state.difficulty !== 'any') + state.tags.size;
}

/** Confronto senza accenti né maiuscole: "citta" trova "Città". */
const fold = text => String(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const collator = new Intl.Collator('it', { numeric: true, sensitivity: 'base' });

/** Restituisce i giochi che passano tutti i filtri, già ordinati. */
export function filterGames(games, state) {
  const q = fold(state.search.trim());
  const preset = PRESETS.find(p => p.id === state.preset);
  const duration = DURATIONS.find(d => d.id === state.duration) || DURATIONS[0];

  const list = games.filter(game => {
    if (state.status !== 'tutto' && game.status !== state.status) return false;
    if (q && !fold(`${game.title} ${game.description} ${game.tags.join(' ')}`).includes(q)) return false;
    if (state.players > 0 && (state.players < game.minPlayers || state.players > game.maxPlayers)) return false;
    if (!duration.test(game)) return false;
    if (state.difficulty !== 'any' && game.difficulty !== state.difficulty) return false;
    for (const tag of state.tags) if (!game.tags.includes(tag)) return false;
    if (preset && !preset.test(game)) return false;
    return true;
  });

  const byTitle = (a, b) => collator.compare(a.title, b.title);
  const sorters = {
    az: byTitle,
    duration: (a, b) => a.minMinutes - b.minMinutes || a.maxMinutes - b.maxMinutes || byTitle(a, b),
    easy: (a, b) => difficultyRank(a.difficulty) - difficultyRank(b.difficulty) || byTitle(a, b),
    hard: (a, b) => difficultyRank(b.difficulty) - difficultyRank(a.difficulty) || byTitle(a, b),
  };
  return list.sort(sorters[state.sort] || byTitle);
}

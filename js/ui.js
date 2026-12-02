/**
 * ui.js — piccoli strumenti condivisi: selettori, avvisi, finestre, numeri animati.
 */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** Rende sicuro un testo prima di inserirlo nell'HTML (i dati arrivano dal foglio). */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** true se il visitatore ha chiesto al sistema di ridurre le animazioni. */
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Esegue fn solo dopo che l'utente ha smesso di scrivere per `wait` ms. */
export function debounce(fn, wait = 120) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/** Riavvia un'animazione CSS di classe (es. "bump") sullo stesso elemento. */
export function replayClass(el, className) {
  if (!el) return;
  el.classList.remove(className);
  void el.offsetWidth; // forza il browser a "dimenticare" l'animazione precedente
  el.classList.add(className);
  el.addEventListener('animationend', () => el.classList.remove(className), { once: true });
}

/** Fa scorrere un numero da quello attuale al nuovo valore. */
export function animateNumber(el, to, format = n => String(n), duration = 380) {
  const from = Number(el.dataset.value ?? to);
  el.dataset.value = to;
  if (from === to || reducedMotion()) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const step = now => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = format(Math.round(from + (to - from) * eased));
    if (t < 1 && Number(el.dataset.value) === to) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- Avvisi a comparsa ---------- */

export function toast(message, { icon = 'ti-circle-check', error = false, duration = 2600 } = {}) {
  const stack = $('#toast-stack');
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.innerHTML = `<i class="ti ${error ? 'ti-alert-circle' : icon}" aria-hidden="true"></i><span>${escapeHtml(message)}</span>`;
  stack.append(el);
  // al massimo tre avvisi insieme
  while (stack.children.length > 3) stack.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400); // sicurezza se l'animazione è disattivata
  }, duration);
}

/* ---------- Finestre (dialog) con animazione di chiusura ---------- */

export function openDialog(dialog) {
  cancelClosing(dialog);
  if (!dialog.open) dialog.showModal();
}

/** Annulla una chiusura animata ancora in corso (es. riapertura veloce). */
function cancelClosing(dialog) {
  if (dialog._closing) {
    dialog.removeEventListener('animationend', dialog._closing.onEnd);
    clearTimeout(dialog._closing.timer);
    dialog._closing = null;
  }
  dialog.classList.remove('closing');
}

export function closeDialog(dialog) {
  if (!dialog.open || dialog._closing) return;
  if (reducedMotion()) { dialog.close(); return; }
  const done = () => { cancelClosing(dialog); dialog.close(); };
  const onEnd = e => { if (e.target === dialog && e.animationName === 'modalOut') done(); };
  dialog._closing = { onEnd, timer: setTimeout(done, 320) }; // sicurezza se l'animazione non parte
  dialog.addEventListener('animationend', onEnd);
  dialog.classList.add('closing');
}

/** Collega i pulsanti [data-close], il tasto Esc e il clic sullo sfondo alla chiusura animata. */
export function wireDialog(dialog) {
  dialog.addEventListener('cancel', e => { e.preventDefault(); closeDialog(dialog); });
  dialog.addEventListener('click', e => {
    if (e.target === dialog) closeDialog(dialog);           // clic sullo sfondo scuro
    if (e.target.closest('[data-close]')) closeDialog(dialog);
  });
}

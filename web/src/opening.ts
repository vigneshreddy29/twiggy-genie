/**
 * The opening is drawn by the page itself (index.html), so it is there before this script is, and the app starts behind it.
 * It ends after five seconds or on Skip. If the app is not ready by then, the logo stays and says so.
 */
const LASTS = 5000, FADE = 450, AT_MOST = 15_000;
const page = document.documentElement, opening = document.getElementById('opening'), app = document.getElementById('root')!;
const full = page.dataset.opening === 'full';
let ready = false, over = !full, left = false;

function leave() {
  if (left) return;
  left = true;
  clearTimeout(end); clearTimeout(limit);
  app.inert = false;
  if (!full) return opening?.remove();
  page.classList.add('opened');
  setTimeout(() => opening?.remove(), FADE);
}
function settle() { if (over && ready) leave(); else if (over && full) opening?.classList.add('late'); }

/** There is something to show: the first screen, or the reason why there is none. */
export const openingReady = () => { ready = true; settle(); };
/** Someone who is waiting for an order wants to see the order. */
export const endOpening = () => { over = true; settle(); };

// Counted from the moment the person first saw something, not from when this script arrived.
const since = performance.getEntriesByName('first-paint')[0]?.startTime ?? performance.now();
const end = full ? setTimeout(endOpening, Math.max(0, LASTS - (performance.now() - since))) : undefined;
const limit = setTimeout(leave, AT_MOST);
if (full) { app.inert = true; opening?.querySelector('button')?.addEventListener('click', endOpening); }
if (page.dataset.opening === 'none') leave();

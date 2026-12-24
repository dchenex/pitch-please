export const $ = (id) => document.getElementById(id);

export const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
  drop(key) { try { localStorage.removeItem(key); } catch { /* private mode */ } }
};

export async function api(path, { token, body } = {}) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body)
    });
  } catch {
    throw Object.assign(new Error("Can't reach the party. Check your Wi-Fi."), { status: 0 });
  }
  const data = await response.json().catch(() => null);
  // Only the party's own server can say that something is gone. A tunnel or router in between may answer too.
  if (!data || (!response.ok && !data.error)) throw Object.assign(new Error("Can't reach the party. Check your Wi-Fi."), { status: 0 });
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

/** Follows a party live. Reconnects by itself, and at once when a sleeping phone wakes. */
export function follow(code, onState, onLost, query = '') {
  let source, retry, over;
  let history = []; // only sent when it grew
  const open = () => {
    if (over) return;
    clearTimeout(retry);
    source?.close();
    source = new EventSource(`/api/rooms/${code}/events${query}`);
    source.onmessage = (event) => {
      const view = JSON.parse(event.data);
      if (!view.ended) return onState({ ...view, history: history = view.history ?? history });
      source.close();
      over = true;
      onLost();
    };
    source.onerror = async () => {
      if (source.readyState !== EventSource.CLOSED) return;
      const gone = await api(`rooms/${code}`).then(() => false, (error) => error.status === 404);
      if (gone) { over = true; onLost(); } else retry = setTimeout(open, 3000);
    };
  };
  open();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) open(); });
}

/** Builds an element. Text goes in as text, never as markup. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return node;
}

/** The first press asks, and a second one within four seconds does it. */
export function confirmed(button, work) {
  const face = [...button.childNodes]; // words, or an icon
  const name = button.ariaLabel;
  let timer = null;
  const reset = () => {
    clearTimeout(timer);
    timer = null;
    button.replaceChildren(...face);
    if (name) button.ariaLabel = name;
    button.classList.remove('asking');
  };
  button.onclick = () => {
    if (timer) { reset(); return work(); }
    button.textContent = 'Are you sure?';
    if (name) button.ariaLabel = `${name}. Are you sure?`;
    button.classList.add('asking');
    timer = setTimeout(reset, 4000);
  };
  return reset;
}

/** A square button with a drawn icon. */
export function iconButton(path, name, disabled, onclick) {
  const button = el('button', { type: 'button', 'aria-label': name, disabled, onclick });
  button.dataset.key = name;
  button.innerHTML = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.5"><path d="${path}"/></svg>`;
  return button;
}
export const ICONS = { up: 'M9 16V3M3 9L9 3L15 9', down: 'M9 2V15M3 9L9 15L15 9', remove: 'M3 3L15 15M15 3L3 15' };

/** Answers and live news can arrive out of order. This keeps the newer one. */
export const latestOf = (room, view) => (room && view.rev < room.rev ? room : view);

/** Gives short messages a place of their own on the page, before `node`, so they cover nothing. Without one they float. */
export function dock(node) {
  const toast = $('toast');
  if (node ? node.previousSibling !== toast : toast.parentNode !== document.body) node ? node.before(toast) : document.body.append(toast);
  toast.classList.toggle('docked', Boolean(node));
}

/** YouTube's player code. The page can only ask for it once. */
let youtube;
export const loadYouTube = () => (youtube ??= new Promise((resolve, reject) => {
  window.onYouTubeIframeAPIReady = () => resolve(window.YT);
  document.head.append(el('script', { src: 'https://www.youtube.com/iframe_api', onerror: () => reject(new Error("YouTube didn't load. Check the internet connection and refresh.")) }));
}));

/* Motion. Nothing moves for people who ask their device for less of it. */
const still = matchMedia('(prefers-reduced-motion: reduce)');
const spring = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'ease-out'; // from app.css
const SPRING = spring('--spring');
const BOUNCE = spring('--bounce');

/* Buttons answer the moment a finger lands, even when the tap is too short for the browser to show it. */
let release = () => {};
document.addEventListener('pointerdown', (event) => {
  release();
  const button = event.target.closest?.('button, .button');
  if (!button || button.disabled || event.button) return;
  let down = 0;
  const press = () => { button.classList.add('pressed'); down = performance.now(); };
  const wait = setTimeout(press, button.closest('#results') ? 60 : 0); // in a list, the finger may be about to scroll
  release = (event) => {
    release = () => {};
    clearTimeout(wait);
    if (event?.type === 'pointerup' && !down) press();
    if (down) setTimeout(() => button.classList.remove('pressed'), Math.max(0, 110 - (performance.now() - down)));
  };
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (event) => release(event));

/** Fades something in where it stands, for text and pictures that change in place. */
export function appear(...nodes) {
  if (still.matches) return;
  nodes.filter((node) => !node.hidden).forEach((node, i) => node.animate([{ opacity: 0, transform: 'translateY(10px)' }, {}], { duration: 500, delay: i * 30, easing: SPRING, fill: 'backwards' }));
}

/** A short beat for something that just changed in place, like a countdown. */
export const pop = (node) => still.matches || node.animate([{ transform: 'scale(1.16)' }, {}], { duration: 520, easing: BOUNCE });
/**
 * Lets the rows of a list slide to their new places. Call it before anything on the page
 * changes, then call what it returns with the new rows, each carrying its own data-id.
 */
export function glide(list) {
  const seen = list.getClientRects().length > 0 && !still.matches;
  const rows = () => [...list.children].filter((row) => !row.inert);
  const old = new Map(seen ? rows().map((row) => [row.dataset.id, { row, box: row.getBoundingClientRect() }]) : []);
  return (next) => {
    const looks = next.map((row) => row.outerHTML).join('');
    if (list.looks !== looks) { list.looks = looks; list.replaceChildren(...next); }
    if (!seen) return;
    const home = list.getBoundingClientRect();
    const zoom = list.currentCSSZoom ?? 1; // on very large screens
    for (const row of rows()) {
      const was = old.get(row.dataset.id)?.box;
      old.delete(row.dataset.id);
      if (!was) { appear(row); continue; }
      const now = row.getBoundingClientRect();
      const [x, y] = [(was.left - now.left) / zoom, (was.top - now.top) / zoom];
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      row.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 500, easing: SPRING, composite: 'add' });
      if (y < -20) row.animate([{ opacity: 1 }, { opacity: .35 }, { opacity: 1 }], { duration: 320 }); // lets the one passing it stand out
    }
    for (const { row, box } of old.values()) { // gone from the list: fade out on the spot
      row.inert = true;
      Object.assign(row.style, { position: 'absolute', top: `${(box.top - home.top) / zoom + list.scrollTop}px`, width: `${box.width / zoom}px` });
      list.append(row);
      row.animate([{}, { opacity: 0, transform: 'scale(.96)' }], { duration: 200, easing: 'ease-out' }).finished.then(() => row.remove(), () => row.remove());
    }
  };
}

/** The fold-out list of songs already sung, newest first. `coverOf` gives a song's picture. */
export function sung(history, coverOf) {
  $('sung').hidden = !history.length;
  $('sung-count').textContent = `Already sung (${history.length})`;
  glide($('history'))(history.map((song) => {
    const row = el('li', {},
      el('img', { className: 'art', src: coverOf(song), alt: '', loading: 'lazy', onerror: (event) => event.target.classList.add('none') }),
      el('div', { className: 'words' }, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer)));
    row.dataset.id = song.id;
    return row;
  }));
}

/** What was sung at a party that has ended, or null when there is nothing to show. */
export async function recapOf(code) {
  for (let tries = 0; tries < 4; tries++) {
    try { return await api(`rooms/${code}/recap`); } catch (error) { if (error.status && error.status < 500) return null; }
    await pause(1500);
  }
  return null;
}

/** Hands the list over: to the phone's share sheet where there is one (only on https), or else as a file. */
export async function saveRecap({ name, songs, ended }) {
  const day = new Date(ended).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const title = name || 'Karaoke';
  const text = [`${title}, ${day}`, '', ...songs.map((song, i) => `${i + 1}. ${[song.title, song.artist].filter(Boolean).join(', ')} (${song.singer})`), ''].join('\n');
  if (navigator.share) {
    try { return await navigator.share({ title, text }); } catch (error) { if (error.name === 'AbortError') return; }
  }
  const link = el('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), download: `${title.replace(/[^\p{L}\p{N} -]/gu, '').trim() || 'Karaoke'} songs.txt` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/** A song's picture. The address changes with the song's details, so a corrected title gets its own cover. */
export const coverFor = (code, { id, videoId, title, artist }) => `/api/cover/${code}/${id}?${new URLSearchParams({ v: `${videoId} ${title} ${artist}` })}`;
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

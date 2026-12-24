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
  let source, retry;
  const open = () => {
    clearTimeout(retry);
    source?.close();
    source = new EventSource(`/api/rooms/${code}/events${query}`);
    source.onmessage = (event) => {
      const view = JSON.parse(event.data);
      if (!view.ended) return onState(view);
      source.close();
      onLost();
    };
    source.onerror = async () => {
      if (source.readyState !== EventSource.CLOSED) return;
      const gone = await api(`rooms/${code}`).then(() => false, (error) => error.status === 404);
      if (gone) onLost(); else retry = setTimeout(open, 3000);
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

/** YouTube's player code. The page can only ask for it once. */
let youtube;
export const loadYouTube = () => (youtube ??= new Promise((resolve, reject) => {
  window.onYouTubeIframeAPIReady = () => resolve(window.YT);
  document.head.append(el('script', { src: 'https://www.youtube.com/iframe_api', onerror: () => reject(new Error("YouTube didn't load. Check the internet connection and refresh.")) }));
}));

/* Motion. Nothing moves for people who ask their device for less of it. */
export const still = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.2, .8, .2, 1)';

/** Fades something in where it stands, for text and pictures that change in place. */
export function appear(...nodes) {
  if (!still.matches) for (const node of nodes) node.animate([{ opacity: 0, transform: 'translateY(8px)' }, {}], { duration: 280, easing: EASE });
}

/**
 * Lets the rows of a list slide to their new places. Call it before anything on the page
 * changes, then call what it returns with the new rows, each carrying its own data-id.
 */
/** A short beat for something that just changed in place, like a countdown. */
export const pop = (node) => still.matches || node.animate([{ transform: 'scale(1.12)' }, {}], { duration: 260, easing: EASE });
export function glide(list) {
  const seen = list.getClientRects().length > 0 && !still.matches;
  const rows = () => [...list.children].filter((row) => !row.inert);
  const old = new Map(seen ? rows().map((row) => [row.dataset.id, { row, box: row.getBoundingClientRect() }]) : []);
  return (next) => {
    const looks = next.map((row) => row.outerHTML).join('');
    if (list.looks !== looks) { list.looks = looks; list.replaceChildren(...next); }
    if (!seen) return;
    const home = list.getBoundingClientRect();
    for (const row of rows()) {
      const was = old.get(row.dataset.id)?.box;
      old.delete(row.dataset.id);
      if (!was) { appear(row); continue; }
      const now = row.getBoundingClientRect();
      const [x, y] = [was.left - now.left, was.top - now.top];
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      row.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { duration: 320, easing: EASE, composite: 'add' });
      if (y < -20) row.animate([{ opacity: 1 }, { opacity: .35 }, { opacity: 1 }], { duration: 320 }); // lets the one passing it stand out
    }
    for (const { row, box } of old.values()) { // gone from the list: fade out on the spot
      row.inert = true;
      Object.assign(row.style, { position: 'absolute', top: `${box.top - home.top + list.scrollTop}px`, width: `${box.width}px` });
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

/** A song's picture. The address changes with the song's details, so a corrected title gets its own cover. */
export const coverFor = (code, { id, videoId, title, artist }) => `/api/cover/${code}/${id}?${new URLSearchParams({ v: `${videoId} ${title} ${artist}` })}`;
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

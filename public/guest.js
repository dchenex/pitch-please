import { $, api, el, follow, store } from './common.js';

const code = location.pathname.slice(1).toUpperCase();
const key = `pp-guest-${code}`;
const IDEAS = [
  ["Don't Stop Believin'", 'Journey'], ['Dancing Queen', 'ABBA'], ['Mr. Brightside', 'The Killers'],
  ['Shallow', 'Lady Gaga'], ['Valerie', 'Amy Winehouse'], ['Total Eclipse of the Heart', 'Bonnie Tyler'],
  ['Islands in the Stream', 'Dolly Parton'], ['Someone Like You', 'Adele'], ['Wannabe', 'Spice Girls'],
  ['I Wanna Dance with Somebody', 'Whitney Houston']
];
let me = code ? store.get(key) : null;
let room = null;
let picking = null; // 'find' or 'confirm' while the guest is choosing
let adding = false; // choosing one more song while the current one is up or on stage
let picked = null;
let before = {};
let shown = null;
let latest = 0;
let shelves = null; // playlists from the karaoke channels, once they arrive
let featured = []; // songs from the first one

const mine = () => room?.queue.find((entry) => entry.guestId === me?.id);
/** The guest's song after the one that is up or on stage. */
const afterThis = () => {
  const own = room?.queue.filter((entry) => entry.guestId === me?.id) ?? [];
  return room?.now?.guestId === me?.id ? own[0] : own[1];
};
const call = (action, body = {}) => api(`rooms/${code}/${action}`, { token: me.token, body });
const label = (song) => [song.title, song.artist].filter(Boolean).join(', ');

function say(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}
const problem = (node, message) => { node.textContent = message ?? ''; node.hidden = !message; };

function show(id) {
  for (const section of document.querySelectorAll('section')) section.hidden = section.id !== id;
  if (shown !== id) scrollTo(0, 0);
  shown = id;
}

function render() {
  if (!room) return;
  if (!me) {
    $('where').textContent = `You're at ${room.name || 'the party'}. Room ${room.code}.`;
    $('join').hidden = false;
    return show('welcome');
  }
  const entry = mine();
  const singing = room.now?.guestId === me.id;
  const up = Boolean(entry) && !room.now && room.nextId === entry.id;
  const later = afterThis();

  if (singing && !before.singing && !adding) picking = null;
  if (before.singing && !singing && !entry && !adding) picking = null;
  if (before.entry && !entry && !singing && !before.leaving) say('The host took your song off the line.');
  if (up && !before.up) {
    picking = null;
    adding = false;
    try { navigator.vibrate?.([200, 100, 200]); } catch { /* not allowed until the first tap */ }
  }
  if (entry?.blocked && !before.blocked) { picking = 'find'; adding = false; }
  before = { singing, up, entry: Boolean(entry), blocked: Boolean(entry?.blocked) };

  $('spot').hidden = !singing && (!entry || entry.blocked);
  if (singing) $('spot-place').textContent = 'On stage';
  else if (entry) $('spot-place').textContent = up || room.queue.indexOf(entry) === 0 ? 'Next' : ordinal(room.queue.indexOf(entry) + 1);
  $('spot').setAttribute('aria-label', 'See your place in line');
  problem($('find-note'), entry?.blocked && `"${entry.title}" won't play at this party. Pick another and you'll keep your spot.`);
  $('submit').textContent = (adding ? later : entry) ? 'Use this song' : 'Get in line';
  for (const id of ['u', 'o']) {
    $(`${id}-later`).textContent = later ? `Your next song: ${label(later)}, ${ordinal(room.queue.indexOf(later) + 1)} in line.` : '';
    $(`${id}-later`).hidden = !later;
    $(`${id}-add`).textContent = later ? 'Change your next song' : 'Add another song';
  }

  if (singing && !(picking && adding)) {
    stage(room.now, 'The words are on the big screen.');
    return show('onstage');
  }
  if (picking === 'confirm') return show('confirm');
  if (picking === 'find' || !entry) return show('find');
  if (up && entry.ready) {
    stage(entry, 'It starts when the host presses the button.');
    return show('onstage');
  }
  if (up) {
    $('u-title').textContent = entry.title;
    $('u-artist').textContent = entry.artist;
    $('u-singer').textContent = `${entry.singer}, grab the mic.`;
    $('yield').hidden = !room.queue.some((other, i) => i > room.queue.indexOf(entry) && !other.blocked && other.guestId !== me.id);
    return show('up');
  }
  const place = room.queue.indexOf(entry) + 1;
  $('l-singer').textContent = `${entry.singer}, you're`;
  $('l-place').textContent = place === 1 ? 'next' : `${ordinal(place)} in line`;
  $('l-song').textContent = label(entry);
  const waiting = (song, tag) => el('li', {}, el('div', {}, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer)), tag ? el('em', {}, tag) : null);
  $('l-list').replaceChildren(
    ...(room.now ? [waiting(room.now, 'Singing now')] : []),
    ...room.queue.map((song) => waiting(song, song.guestId === me.id ? 'You' : song.blocked ? 'Picking again' : ''))
  );
  show('line');
}

function stage(song, words) {
  $('o-title').textContent = song.title;
  $('o-artist').textContent = song.artist;
  $('o-text').textContent = words;
}
const ordinal = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

/** Runs one tap at a time and shows what went wrong, if anything. */
async function tap(button, work, onError = say) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    const view = await work();
    if (view?.queue) { room = view; render(); }
  } catch (error) {
    if (error.status === 401) { me = null; store.drop(key); render(); }
    onError(error.message);
  } finally {
    button.disabled = false;
  }
}

const art = (id, size = 'mq') => el('img', { src: `https://i.ytimg.com/vi/${id}/${size}default.jpg`, alt: '', loading: 'lazy' });
const clock = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
const names = (song) => el('div', {}, el('b', {}, song.title), el('span', {}, song.artist || song.channel));
const row = (song) => el('button', { type: 'button', className: 'song', onclick: () => choose(song) }, art(song.videoId), names(song), el('small', {}, clock(song.seconds)));
const cover = (song) => el('button', { type: 'button', className: 'cover', onclick: () => choose(song) }, art(song.videoId, 'hq'), names(song));
const more = () => el('button', { type: 'button', className: 'line wide', onclick: () => search(true) }, 'Search all of YouTube');
const credit = () => el('p', { className: 'credit' }, 'Videos from YouTube');

function fill(view, ...nodes) {
  $('results').dataset.view = view;
  $('results').replaceChildren(...nodes.flat().filter(Boolean));
}

/** Search results: the best match large, the rest in a list. */
function list(songs, extra) {
  fill('songs', cover(songs[0]), songs.slice(1).map(row), extra, credit());
}

async function browse(shelf) {
  const turn = ++latest;
  const heading = el('div', { className: 'heading' }, el('h1', {}, shelf.title), el('p', {}, shelf.channel), el('button', { type: 'button', className: 'line', onclick: () => ideas() }, 'All playlists'));
  fill('songs', heading, el('p', { className: 'wait' }, 'Getting the songs...'));
  scrollTo(0, 0);
  try {
    const songs = await api(`rooms/${code}/playlists?id=${encodeURIComponent(shelf.id)}`, { token: me.token });
    if (turn === latest) fill('songs', heading, songs.map(row), credit());
  } catch (error) { if (turn === latest) ideas(error.message); }
}

async function loadShelves() {
  if (!me?.canSearch) return;
  shelves = await api(`rooms/${code}/playlists`, { token: me.token }).catch(() => []);
  if (shelves.length) featured = await api(`rooms/${code}/playlists?id=${encodeURIComponent(shelves[0].id)}`, { token: me.token }).catch(() => []);
  if (!$('q').value && $('results').dataset.view === 'ideas') ideas();
}

/** What guests see before they search. */
function ideas(message) {
  const bad = message && el('p', { className: 'bad' }, message);
  if (me?.canSearch && !shelves) return fill('ideas', bad, el('p', { className: 'wait' }, 'Getting song ideas...'));
  if (shelves?.length) {
    return fill('ideas', bad,
      el('h2', {}, shelves[0].title),
      el('div', { className: 'strip' }, featured.slice(0, 12).map(cover)),
      shelves.length > 1 && [el('h2', {}, 'Playlists'), el('div', { className: 'tiles' }, shelves.slice(1).map((shelf) =>
        el('button', { type: 'button', className: 'tile', onclick: () => browse(shelf) }, art(shelf.videoId, 'hq'), el('b', {}, shelf.title), el('span', {}, shelf.channel))))],
      credit());
  }
  if (me?.canSearch) {
    return fill('ideas', bad, el('h2', {}, 'Try one of these'), IDEAS.map(([title, artist]) =>
      el('button', { type: 'button', className: 'song', onclick: () => { $('q').value = `${title} ${artist}`; typed(); search(); } }, names({ title, artist }))));
  }
  fill('ideas', bad, el('h2', {}, 'Paste a YouTube link'), el('p', { className: 'wait' }, 'Find a karaoke video on YouTube, copy its link, then paste it above.'),
    el('a', { className: 'button main wide', href: 'https://www.youtube.com/results?search_query=karaoke', target: '_blank', rel: 'noopener' }, 'Open YouTube'));
}

function choose(song) {
  picked = song;
  picking = 'confirm';
  $('shot').src = `https://i.ytimg.com/vi/${song.videoId}/hqdefault.jpg`;
  $('song').value = song.title;
  $('artist').value = song.artist;
  $('fix').open = false;
  naming();
  problem($('confirm-bad'));
  render();
}
function naming() {
  $('c-title').textContent = $('song').value;
  $('c-artist').textContent = $('artist').value;
}

const isLink = (words) => /youtu\.?be/i.test(words) && /[/.]/.test(words);

/** Shows matches from the playlists as the guest types, which costs no searches. */
let pause;
function typed() {
  const words = $('q').value.trim();
  const turn = ++latest;
  $('clear').hidden = !$('q').value;
  clearTimeout(pause);
  if (!words) return ideas();
  if (isLink(words)) { pause = setTimeout(search, 300); return; }
  if (!me.canSearch || words.length < 2) return;
  pause = setTimeout(async () => {
    const songs = await api(`rooms/${code}/instant?q=${encodeURIComponent(words)}`, { token: me.token }).catch(() => []);
    if (turn !== latest) return;
    if (songs.length) list(songs, more());
    else fill('songs', el('p', { className: 'wait' }, `"${words}" isn't in the playlists.`), more());
  }, 150);
}

async function search(everywhere) {
  const words = $('q').value.trim();
  if (!words) return ideas();
  const turn = ++latest;
  clearTimeout(pause);
  $('q').blur();
  fill('songs', el('p', { className: 'wait' }, 'Looking on YouTube...'));
  scrollTo(0, 0);
  try {
    if (isLink(words)) {
      const link = words.match(/\S*youtu\S*/i)[0];
      const song = await api(`rooms/${code}/lookup?link=${encodeURIComponent(link)}`, { token: me.token });
      if (turn === latest) { ideas(); choose(song); }
      return;
    }
    const found = await api(`rooms/${code}/search?q=${encodeURIComponent(words)}${everywhere === true ? '&all' : ''}`, { token: me.token });
    if (turn !== latest) return;
    if (found.songs.length) list(found.songs, found.more && more()); else ideas('No karaoke video found. Try fewer words.');
  } catch (error) {
    if (error.status === 401) { me = null; store.drop(key); return render(); }
    if (turn === latest) ideas(error.message);
  }
}

$('join').addEventListener('submit', (event) => {
  event.preventDefault();
  problem($('join-bad'));
  tap(event.submitter ?? $('join').querySelector('button'), async () => {
    me = await api(`rooms/${code}/join`, { body: { name: $('name').value } });
    store.set(key, me);
    ideas();
    loadShelves();
    render();
  }, (message) => problem($('join-bad'), message));
});
$('enter').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('code').value.trim().toUpperCase();
  if (/^[A-Z]{4}$/.test(value)) location.href = `/${value}`;
  else problem($('code-bad'), 'The code is four letters.');
});
$('search').addEventListener('submit', (event) => { event.preventDefault(); search(); });
$('q').addEventListener('input', typed);
$('clear').onclick = () => { $('q').value = ''; typed(); $('q').focus(); };
for (const id of ['song', 'artist']) $(id).addEventListener('input', naming);
for (const id of ['u-add', 'o-add']) $(id).onclick = () => { adding = true; picking = 'find'; render(); };
$('spot').onclick = () => { adding = false; picking = null; render(); };
$('back').onclick = () => { picking = 'find'; render(); };
$('swap').onclick = () => { [$('song').value, $('artist').value] = [$('artist').value, $('song').value]; naming(); };
$('submit').onclick = () => tap($('submit'), async () => {
  if (!$('song').value.trim()) throw new Error('Add the name of the song.');
  const replace = (adding ? afterThis() : mine())?.id;
  const view = await call('song', { replace, videoId: picked.videoId, title: $('song').value, artist: $('artist').value, partner: $('partner').value });
  picking = null;
  adding = false;
  $('q').value = '';
  $('clear').hidden = true;
  $('partner').value = '';
  ideas();
  return view;
}, (message) => problem($('confirm-bad'), message));
$('change').onclick = () => { adding = false; picking = 'find'; render(); };
$('leave').onclick = () => tap($('leave'), () => { before.leaving = true; return call('leave'); });
$('coming').onclick = () => tap($('coming'), () => call('ready'));
$('yield').onclick = () => tap($('yield'), () => call('yield'));

async function begin() {
  if (!code) {
    $('enter').hidden = false;
    $('over').hidden = !new URLSearchParams(location.search).has('over');
    return;
  }
  try {
    room = await api(`rooms/${code}`);
  } catch (error) {
    $('enter').hidden = false;
    return problem($('code-bad'), error.message);
  }
  if (me) {
    try { me = { ...me, ...(await api(`rooms/${code}/me`, { token: me.token })) }; } catch (error) { if (error.status === 401) me = null; }
  }
  if (me) { ideas(); loadShelves(); }
  render();
  follow(code, (view) => { room = view; render(); }, () => { store.drop(key); location.replace('/?over'); });
}
begin();

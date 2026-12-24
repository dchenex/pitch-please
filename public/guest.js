import { $, api, el, follow, latestOf, store } from './common.js';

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
$('to-host').hidden = !code || store.get('pp-remote')?.code !== code;
let picking = null; // 'find' or 'confirm' while the guest is choosing
let swapping = null; // id of the waiting song being replaced; otherwise a pick is one more song
const dropped = new Set(); // songs this guest took off the line
let picked = null;
let before = {};
let shown = null;
let latest = 0;
let shelves = null; // playlists from the karaoke channels, once they arrive
let featured = []; // songs from the first one

const mine = () => room.queue.filter((entry) => entry.guestId === me.id);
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
  const songs = mine();
  const singing = room.now?.guestId === me.id;
  const entry = songs.find((song) => !song.blocked);
  const refused = songs.find((song) => song.blocked);
  const up = Boolean(entry) && !room.now && room.nextId === entry.id;
  const later = songs.filter((song) => !up || song !== entry);

  if (before.songs?.some((id) => room.taken.includes(id) && !dropped.has(id))) say('The host took a song of yours off the line.');
  if (swapping && !songs.some((song) => song.id === swapping)) { swapping = null; picking = null; }
  if (up && !before.up) {
    picking = null;
    swapping = null;
    try { navigator.vibrate?.([200, 100, 200]); } catch { /* not allowed until the first tap */ }
  }
  if (refused && refused.id !== before.refused) { swapping = refused.id; picking = 'find'; }
  if (refused && !entry && !singing && !picking) swapping = refused.id;
  before = { up, refused: refused?.id, songs: songs.map((song) => song.id) };

  $('spot').hidden = !singing && !entry;
  if (singing) $('spot-place').textContent = 'On stage';
  else if (entry) $('spot-place').textContent = up || room.queue.indexOf(entry) === 0 ? 'Next' : ordinal(room.queue.indexOf(entry) + 1);
  $('spot').setAttribute('aria-label', 'See your place in line');
  const swap = songs.find((song) => song.id === swapping);
  problem($('find-note'), swap && (swap.blocked
    ? `"${swap.title}" won't play at this party. Pick another and you'll keep your spot.`
    : `Pick a song to replace "${swap.title}". You'll keep its spot.`));
  $('submit').textContent = swap ? 'Use this song' : 'Get in line';
  for (const id of ['l', 'u', 'o']) $(`${id}-add`).hidden = later.length >= room.maxWaiting;
  for (const id of ['u-later', 'o-later']) $(id).replaceChildren(...later.map((song) => waiting(song, `${ordinal(room.queue.indexOf(song) + 1)} in line`)));

  if (singing && !picking) {
    stage(room.now, 'The words are on the big screen.');
    return show('onstage');
  }
  if (picking === 'confirm') return show('confirm');
  if (picking === 'find' || !entry) return show('find');
  if (up) {
    $('u-title').textContent = entry.title;
    $('u-artist').textContent = entry.artist;
    $('u-singer').textContent = `${entry.singer}, grab the mic. Your song is about to start.`;
    $('yield').hidden = !room.queue.some((other, i) => i > room.queue.indexOf(entry) && !other.blocked && other.guestId !== me.id);
    return show('up');
  }
  const place = room.queue.indexOf(entry) + 1;
  $('l-singer').textContent = `${entry.singer}, you're`;
  $('l-place').textContent = place === 1 ? 'next' : `${ordinal(place)} in line`;
  $('l-song').textContent = label(entry);
  $('l-list').replaceChildren(
    ...(room.now ? [waiting(room.now, 'Singing now')] : []),
    ...room.queue.map((song) => waiting(song, song.guestId === me.id ? 'You' : song.blocked ? 'Picking again' : ''))
  );
  show('line');
}

/** One song in the line. The guest's own can be changed or taken off. */
function waiting(song, tag) {
  const own = song.guestId === me.id && song.id !== room.now?.id;
  return el('li', {},
    el('img', { className: 'art', src: `/api/cover/${code}/${song.id}?v=${song.videoId}`, alt: '', onerror: (event) => event.target.classList.add('none') }),
    el('div', { className: 'words' }, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer),
    own ? el('div', { className: 'own' },
      el('button', { type: 'button', className: 'line', 'aria-label': `Change ${song.title}`, onclick: () => pick(song.id) }, 'Change'),
      el('button', { type: 'button', className: 'line', 'aria-label': `Remove ${song.title}`, onclick: (event) => tap(event.currentTarget, () => { dropped.add(song.id); return call('leave', { id: song.id }); }) }, 'Remove')) : null),
  tag ? el('em', {}, tag) : null);
}

/** Opens the song picker, to add a song or to replace the one with this id. */
function pick(id = null) {
  swapping = id;
  picking = 'find';
  render();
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
    if (view?.queue) { room = latestOf(room, view); render(); }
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
  naming.quick = true;
  naming();
  problem($('confirm-bad'));
  render();
}
function naming() {
  $('c-title').textContent = $('song').value;
  $('c-artist').textContent = $('artist').value;
  clearTimeout(naming.timer);
  naming.timer = setTimeout(showCover, naming.quick ? 0 : 500);
  naming.quick = false;
}

/** The album cover for the title and artist as they stand. No sure match, no picture. */
function showCover() {
  const song = { title: $('song').value.trim(), artist: $('artist').value.trim() };
  const src = `/api/cover/${code}?${new URLSearchParams(song)}`;
  if ($('c-art').getAttribute('src') === src) return;
  $('c-art').hidden = true;
  if (song.title && song.artist) $('c-art').src = src; else $('c-art').removeAttribute('src');
}
$('c-art').onload = () => { $('c-art').hidden = false; };
$('c-art').onerror = () => { $('c-art').hidden = true; };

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
for (const id of ['l-add', 'u-add', 'o-add']) $(id).onclick = () => pick();
$('spot').onclick = () => { swapping = null; picking = null; render(); };
$('back').onclick = () => { picking = 'find'; render(); };
$('swap').onclick = () => { [$('song').value, $('artist').value] = [$('artist').value, $('song').value]; naming(); };
$('submit').onclick = () => tap($('submit'), async () => {
  if (!$('song').value.trim()) throw new Error('Add the name of the song.');
  const view = await call('song', { replace: swapping, videoId: picked.videoId, title: $('song').value, artist: $('artist').value, partner: $('partner').value });
  picking = null;
  swapping = null;
  $('q').value = '';
  $('clear').hidden = true;
  $('partner').value = '';
  ideas();
  return view;
}, (message) => problem($('confirm-bad'), message));
$('leave').onclick = () => tap($('leave'), () => { for (const song of mine()) dropped.add(song.id); return call('leave'); });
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
  follow(code, (view) => { room = latestOf(room, view); render(); }, () => { store.drop(key); location.replace('/?over'); });
}
begin();

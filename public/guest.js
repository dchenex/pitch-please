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
let picked = null;
let before = {};
let shown = null;
let latest = 0;
let shelves = null; // playlists from the karaoke channels, once they arrive

const mine = () => room?.queue.find((entry) => entry.guestId === me?.id);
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

  if (before.singing && !singing && !entry) picking = null;
  if (before.entry && !entry && !singing && !before.leaving) say('The host took your song off the line.');
  if (up && !before.up) {
    picking = null;
    try { navigator.vibrate?.([200, 100, 200]); } catch { /* not allowed until the first tap */ }
  }
  if (entry?.blocked && !before.blocked) picking = 'find';
  before = { singing, up, entry: Boolean(entry), blocked: Boolean(entry?.blocked) };

  $('spot').hidden = !entry || entry.blocked;
  problem($('find-note'), entry?.blocked && `"${entry.title}" won't play at this party. Pick another and you'll keep your spot.`);
  $('submit').textContent = entry ? 'Use this song' : 'Get in line';

  if (singing) {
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
    $('yield').hidden = !room.queue.some((other, i) => i > room.queue.indexOf(entry) && !other.blocked);
    return show('up');
  }
  const place = room.queue.indexOf(entry) + 1;
  $('l-singer').textContent = `${entry.singer}, you're`;
  $('l-place').textContent = place === 1 ? 'next' : `${ordinal(place)} in line`;
  $('l-song').textContent = label(entry);
  const row = (song, tag) => el('li', {}, el('div', {}, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer)), tag ? el('em', {}, tag) : null);
  $('l-list').replaceChildren(
    ...(room.now ? [row(room.now, 'Singing now')] : []),
    ...room.queue.map((song) => row(song, song === entry ? 'You' : song.blocked ? 'Picking again' : ''))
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

function list(songs, { title, more } = {}) {
  $('results').dataset.view = 'songs';
  $('results').replaceChildren(...(title ? [heading(title)] : []), ...songs.map((song) => el('button', { type: 'button', onclick: () => choose(song) },
    el('img', { src: `https://i.ytimg.com/vi/${song.videoId}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
    el('div', {}, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, [song.channel, clock(song.seconds)].filter(Boolean).join(', ')))
  )), ...(more ? [el('p', {}, "Don't see it?"), el('button', { type: 'button', className: 'line wide', onclick: () => search(true) }, 'Search all of YouTube')] : []),
  el('p', { style: 'font-size:14px;font-weight:400' }, 'Videos from YouTube'));
}
const heading = (title) => el('div', { className: 'top shelf' }, el('b', {}, title), el('button', { type: 'button', className: 'line', onclick: () => ideas() }, 'All playlists'));

async function browse(shelf) {
  const turn = ++latest;
  $('results').replaceChildren(heading(shelf.title), el('p', {}, 'Getting the songs...'));
  scrollTo(0, 0);
  try {
    const songs = await api(`rooms/${code}/playlists?id=${encodeURIComponent(shelf.id)}`, { token: me.token });
    if (turn === latest) list(songs, { title: shelf.title });
  } catch (error) { if (turn === latest) ideas(error.message); }
}

async function loadShelves() {
  if (!me?.canSearch) return;
  shelves = await api(`rooms/${code}/playlists`, { token: me.token }).catch(() => []);
  if (!$('q').value && $('results').dataset.view === 'ideas') ideas();
}
const clock = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');

function ideas(message) {
  $('results').dataset.view = 'ideas';
  const nodes = message ? [el('p', { className: 'bad' }, message)] : [];
  if (me?.canSearch && !shelves) nodes.push(el('p', {}, 'Getting song ideas...'));
  else if (shelves?.length) {
    nodes.push(el('p', {}, 'Browse the karaoke channels'), ...shelves.map((shelf) => el('button', { type: 'button', onclick: () => browse(shelf) },
      el('img', { src: `https://i.ytimg.com/vi/${shelf.videoId}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
      el('div', {}, el('b', {}, shelf.title), el('span', {}, shelf.channel), el('small', {}, `${shelf.count} songs`)))));
  } else if (me?.canSearch) {
    nodes.push(el('p', {}, 'Not sure? Try one of these.'), ...IDEAS.map(([title, artist]) =>
      el('button', { type: 'button', onclick: () => { $('q').value = `${title} ${artist}`; search(); } }, el('div', {}, el('b', {}, title), el('span', {}, artist)))));
  } else {
    nodes.push(el('p', {}, 'Find a karaoke video on YouTube, copy its link, then paste it here.'),
      el('a', { className: 'button main', href: 'https://www.youtube.com/results?search_query=karaoke', target: '_blank', rel: 'noopener' }, 'Open YouTube'));
  }
  $('results').replaceChildren(...nodes);
}

function choose(song) {
  picked = song;
  picking = 'confirm';
  $('shot').src = `https://i.ytimg.com/vi/${song.videoId}/mqdefault.jpg`;
  $('song').value = song.title;
  $('artist').value = song.artist;
  problem($('confirm-bad'));
  render();
}

async function search(everywhere = false) {
  const words = $('q').value.trim();
  if (!words) return ideas();
  const turn = ++latest;
  $('q').blur();
  $('results').dataset.view = 'search';
  $('results').replaceChildren(el('p', {}, 'Looking on YouTube...'));
  try {
    if (/youtu\.?be/i.test(words) && /[/.]/.test(words)) {
      const link = words.match(/\S*youtu\S*/i)[0];
      const song = await api(`rooms/${code}/lookup?link=${encodeURIComponent(link)}`, { token: me.token });
      if (turn === latest) { ideas(); choose(song); }
      return;
    }
    const { songs, more } = await api(`rooms/${code}/search?q=${encodeURIComponent(words)}${everywhere ? '&all' : ''}`, { token: me.token });
    if (turn !== latest) return;
    if (songs.length) list(songs, { more }); else ideas('No karaoke video found. Try fewer words.');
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
$('q').addEventListener('input', () => { if (!$('q').value) { latest++; ideas(); } });
$('spot').onclick = () => { picking = null; render(); };
$('back').onclick = () => { picking = 'find'; render(); };
$('swap').onclick = () => { [$('song').value, $('artist').value] = [$('artist').value, $('song').value]; };
$('submit').onclick = () => tap($('submit'), async () => {
  if (!$('song').value.trim()) throw new Error('Add the name of the song.');
  const view = await call('song', { videoId: picked.videoId, title: $('song').value, artist: $('artist').value, partner: $('partner').value });
  picking = null;
  $('q').value = '';
  $('partner').value = '';
  ideas();
  return view;
}, (message) => problem($('confirm-bad'), message));
$('change').onclick = () => { picking = 'find'; render(); };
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

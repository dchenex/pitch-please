import { $, api, appear, confirmed, coverFor, el, follow, glide, ICONS, iconButton, latestOf, pause as wait, still, store, sung } from './common.js';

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
let adding = false; // a song is on its way to the line
let fresh = null; // the song that was just added, which flickers once
let watching = false; // looking at the line without a song in it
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
  if (shown !== id) {
    scrollTo(0, 0);
    const steps = ['welcome', 'find', 'confirm', 'line'];
    $(id).style.setProperty('--from', steps.indexOf(id) < steps.indexOf(shown) ? '-28px' : '28px'); // back comes from the left
  }
  shown = id;
  if (id === 'confirm') check(picked); else if (preview) endPreview();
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
  if (!adding && swapping && !songs.some((song) => song.id === swapping)) { swapping = null; picking = null; }
  if (up && !before.up && !adding) {
    picking = null;
    swapping = null;
    buzz([200, 100, 200]);
  }
  if (refused && refused.id !== before.refused) { swapping = refused.id; picking = 'find'; }
  if (refused && !entry && !singing && !picking) swapping = refused.id;
  before = { up, refused: refused?.id, songs: songs.map((song) => song.id) };

  $('spot').hidden = !singing && !entry && !room.now && !room.queue.length && !room.history.length;
  if (singing) $('spot-place').textContent = 'Live';
  else if (entry) $('spot-place').textContent = up || room.queue.indexOf(entry) === 0 ? 'Next' : ordinal(room.queue.indexOf(entry) + 1);
  else $('spot-place').textContent = 'Line';
  $('spot').classList.toggle('yours', Boolean(singing || entry));
  $('spot').setAttribute('aria-label', 'See the line');
  const swap = songs.find((song) => song.id === swapping);
  problem($('find-note'), swap && (swap.blocked
    ? `"${swap.title}" won't play at this party. Pick another and you'll keep your spot.`
    : `Pick a song to replace "${swap.title}". You'll keep its spot.`));
  $('submit').textContent = swap ? 'Use this song' : 'Get in line';
  $('l-add').hidden = later.length >= room.maxWaiting;
  $('l-add').textContent = songs.length || singing ? 'Add another song' : 'Add a song';
  if (entry || singing) watching = false;

  if (picking === 'confirm') return show('confirm');
  if (picking === 'find' || (!entry && !singing && !watching)) return show('find');
  const place = room.queue.indexOf(entry) + 1;
  const [name, headline, about] = singing ? [`${room.now.singer},`, 'the stage is yours', `${room.now.title}. The words are on the big screen.`]
    : up ? [`${entry.singer},`, "it's your turn", `Grab the mic. ${entry.title} is about to start.`]
      : !entry ? [`${me.name}, you're`, 'not in line', 'Add a song to get a spot.']
      : [`${entry.singer}, you're`, place === 1 ? 'next' : `${ordinal(place)} in line`, label(entry)];
  if ($('l-place').textContent !== headline) appear($('l-place'));
  $('l-singer').textContent = name;
  $('l-place').textContent = headline;
  $('l-song').textContent = about;
  glide($('l-list'))([
    ...(room.now ? [waiting(room.now, 'Singing now')] : []),
    ...room.queue.map((song) => waiting(song, song.blocked ? 'Picking again' : ''))
  ]);
  sung(room.history, coverOf);
  show('line');
  const added = fresh && $('l-list').querySelector('.fresh');
  if (added && flying) land(flying, added);
  else added?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  flying = null;
}

/** One song in the line. The guest's own can be changed or taken off. */
function waiting(song, tag) {
  const own = song.guestId === me.id && song.id !== room.now?.id;
  const row = el('li', {},
    el('img', { className: 'art', src: coverOf(song), alt: '', onerror: (event) => event.target.classList.add('none') }),
    el('div', { className: 'words' }, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer),
      own ? el('div', { className: 'own' }, el('button', { type: 'button', className: 'line', 'aria-label': `Change ${song.title}`, onclick: () => pick(song.id) }, 'Change')) : null),
    tag ? el('em', {}, tag) : null,
    own ? leaving(song) : null);
  row.classList.toggle('yours', song.guestId === me.id);
  row.classList.toggle('fresh', song.id === fresh);
  row.dataset.id = song.id;
  return row;
}
function leaving(song) {
  const button = iconButton(ICONS.remove, `Take ${song.title} off the line`, false);
  confirmed(button, () => tap(button, () => { dropped.add(song.id); return call('leave', { id: song.id }); }));
  return button;
}
const coverOf = (song) => coverFor(code, song);

/** Makes the phone buzz. iPhones have no way to ask for that, but they tap when a switch flips. */
function buzz(pattern) {
  try {
    if (navigator.vibrate) return void navigator.vibrate(pattern);
    const flip = el('label', { hidden: true }, el('input', { type: 'checkbox' }));
    flip.firstChild.setAttribute('switch', '');
    document.body.append(flip);
    flip.click();
    flip.remove();
  } catch { /* not allowed until the first tap */ }
}

/** The song card flies from the confirm page to its place in the line, and lands with a burst of color. */
let flying = null;
function lift() {
  if (still.matches) return null;
  const from = $('confirm').querySelector('.playing');
  const card = from.cloneNode(true);
  card.className = 'flying';
  card.setAttribute('aria-hidden', 'true');
  for (const node of card.querySelectorAll('[id]')) node.removeAttribute('id');
  return { card, box: from.getBoundingClientRect() };
}
function land({ card, box }, row) {
  const time = 560;
  row.scrollIntoView({ block: 'center' });
  for (const motion of $('line').getAnimations()) motion.finish(); // the page stands still, so the card meets its row
  const spot = row.querySelector('.art').getBoundingClientRect();
  Object.assign(card.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width + 28}px` }); // 14px more on each side for its frame
  document.body.append(card);
  const size = spot.width / 88;
  const [x, y] = [spot.left - box.left, spot.top - box.top];
  row.animate([{ opacity: 0 }, { opacity: 0 }], time);
  card.animate([
    { transform: 'none', easing: 'cubic-bezier(.2, .8, .4, 1)' },
    { transform: 'translateY(-26px) scale(1.05)', offset: .32, easing: 'cubic-bezier(.6, 0, .8, .6)' },
    { transform: `translate(${x}px, ${y}px) scale(${size})` }
  ], time).finished.then(() => {
    card.remove();
    if (!row.isConnected) return;
    row.animate([{ transform: 'scale(1.05)' }, { transform: 'scale(.985)', offset: .5 }, {}], { duration: 320, easing: 'ease-out' });
    burst(row.getBoundingClientRect());
    buzz([30, 40, 50]);
  }, () => card.remove());
}
function burst({ left, top, width, height }) {
  for (let i = 0; i < 22; i++) {
    const [u, v] = i % 2 ? [Math.random(), i % 4 === 1 ? 0 : 1] : [i % 4 ? 0 : 1, Math.random()]; // a point on the border
    const away = 22 + Math.random() * 40;
    const angle = Math.atan2((v - .5) * height, (u - .5) * width) + Math.random() - .5;
    const spark = el('i', { className: 'spark' });
    Object.assign(spark.style, { left: `${left + u * width}px`, top: `${top + v * height}px`, background: u < .5 ? '#FF4F9A' : '#FFB03A' });
    document.body.append(spark);
    spark.animate([{ transform: 'scale(1)' }, { transform: `translate(${Math.cos(angle) * away}px, ${Math.sin(angle) * away}px) scale(0)` }],
      { duration: 450 + Math.random() * 300, easing: 'cubic-bezier(.1, .7, .3, 1)' }).finished.finally(() => spark.remove());
  }
}

/** Flashes a button in the party's colors. Done when the flash is. */
async function flash(button) {
  button.classList.add('chosen');
  await wait(440);
  button.classList.remove('chosen');
}

/** Opens the song picker, to add a song or to replace the one with this id. */
function pick(id = null) {
  watching = false;
  swapping = id;
  picking = 'find';
  render();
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
  const fresh = $('results').dataset.view !== view || !$('results').childElementCount;
  $('results').dataset.view = view;
  $('results').replaceChildren(...nodes.flat().filter(Boolean));
  // A new list arrives row by row. Results that only narrow while typing stay still.
  if (fresh) [...$('results').children].slice(0, 9).forEach((node, i) => { node.style.animationDelay = `${i * 35}ms`; node.classList.add('arrive'); });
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
  $('song').value = song.title;
  $('artist').value = song.artist;
  $('fix').open = false;
  naming.quick = true;
  naming();
  problem($('confirm-bad'));
  render();
  straighten(song);
}
/** Playlist titles may have the song and artist swapped. Leaves anything the guest typed alone. */
async function straighten(song) {
  const { title, artist } = song;
  if (!title) return;
  const right = await api(`rooms/${code}/names?${new URLSearchParams({ title, artist, video: song.videoTitle ?? '' })}`, { token: me.token }).catch(() => null);
  if (!right || (right.title === title && right.artist === artist) || picked !== song || $('song').value !== title || $('artist').value !== artist) return;
  $('song').value = right.title;
  $('artist').value = right.artist;
  naming.quick = true;
  naming();
}

/* The video on the confirm page is the real one, so guests can see for themselves that it plays. */

let preview = null;
const verdict = (message) => problem($('c-note'), message);
function check({ videoId }) {
  if (preview?.videoId === videoId) return;
  endPreview();
  const mine = preview = { videoId };
  $('shot').style.backgroundImage = `url(https://i.ytimg.com/vi/${videoId}/hqdefault.jpg)`;
  $('submit').disabled = false;
  verdict('Press play to check the video.');
  playerAddress().then((address) => {
    if (preview !== mine) return;
    if (address === null) return elsewhere(videoId);
    mine.frame = el('iframe', { src: `${address}/player?v=${videoId}`, title: 'Video check', allow: 'autoplay; encrypted-media; fullscreen' });
    $('shot').replaceChildren(mine.frame);
    mine.timer = setTimeout(() => elsewhere(videoId), 5000); // some phones can't find a computer by its name
  });
}
let found;
const playerAddress = () => (found ??= api('player').then(({ address }) => address, () => { found = null; return null; }));
/** When the player can't run here, the guest can still look at the video on YouTube. */
function elsewhere(videoId) {
  clearTimeout(preview?.timer);
  found = Promise.resolve(null);
  $('shot').replaceChildren(el('a', { className: 'button main', href: `https://www.youtube.com/watch?v=${videoId}`, target: '_blank', rel: 'noopener' }, 'Watch on YouTube'));
  verdict('Check the video on YouTube, then come back here.');
}
addEventListener('message', ({ source, data }) => {
  if (!preview?.frame || source !== preview.frame.contentWindow || data?.player !== preview.videoId) return;
  clearTimeout(preview.timer);
  if (data.news === 'plays') verdict("It plays. You're all set.");
  if (data.news === 'bad') verdict("This one won't play. Go back and pick another.");
  if (data.news === 'unsure') verdict();
  if (data.news === 'long') { verdict('This one is longer than 12 minutes. Go back and pick a shorter one.'); $('submit').disabled = true; }
});
function endPreview() {
  clearTimeout(preview?.timer);
  preview = null;
  $('shot').replaceChildren();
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
    if (turn !== latest) return;
    if (everywhere === true) { say(error.message); return search(); } // back to the matches that were there
    ideas(error.message);
  }
}

$('join').addEventListener('submit', (event) => {
  event.preventDefault();
  problem($('join-bad'));
  tap(event.submitter ?? $('join').querySelector('button'), async () => {
    [me] = await Promise.all([api(`rooms/${code}/join`, { body: { name: $('name').value } }), flash($('join').querySelector('button'))]);
    store.set(key, me);
    ideas();
    loadShelves();
    render();
  }, (message) => problem($('join-bad'), message));
});
$('enter').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = $('code').value.trim().toUpperCase();
  if (/^[A-Z]{4}$/.test(value)) flash($('enter').querySelector('button')).then(() => { location.href = `/${value}`; });
  else problem($('code-bad'), 'The code is four letters.');
});
$('search').addEventListener('submit', (event) => { event.preventDefault(); search(); });
$('q').addEventListener('input', typed);
$('clear').onclick = () => { $('q').value = ''; typed(); $('q').focus(); };
for (const id of ['song', 'artist']) $(id).addEventListener('input', naming);
$('l-add').onclick = () => tap($('l-add'), () => flash($('l-add')).then(() => pick()));
$('spot').onclick = () => { swapping = null; picking = null; watching = true; render(); };
$('back').onclick = () => { picking = 'find'; render(); };
$('swap').onclick = () => { [$('song').value, $('artist').value] = [$('artist').value, $('song').value]; naming(); };
$('submit').onclick = () => tap($('submit'), async () => {
  if (!$('song').value.trim()) throw new Error('Add the name of the song.');
  const had = new Set(mine().map((song) => song.id));
  adding = true;
  buzz(20);
  const sent = call('song', { replace: swapping, videoId: picked.videoId, title: $('song').value, artist: $('artist').value, partner: $('partner').value });
  // The button flickers in the party's colors before the line shows the song in the same ones.
  const view = await Promise.all([sent, flash($('submit'))]).then(([answer]) => answer).finally(() => {
    adding = false;
  });
  fresh = view.queue.find((song) => song.guestId === me.id && !had.has(song.id))?.id ?? swapping;
  setTimeout(() => { fresh = null; }, 1700);
  flying = lift();
  picking = null;
  swapping = null;
  $('q').value = '';
  $('clear').hidden = true;
  $('partner').value = '';
  ideas();
  return view;
}, (message) => problem($('confirm-bad'), message));

async function begin() {
  if (!code) {
    $('enter').hidden = false;
    $('over').hidden = !new URLSearchParams(location.search).has('over');
    return;
  }
  while (!room) {
    try { room = await api(`rooms/${code}`); } catch (error) {
      if (error.status) {
        $('enter').hidden = false;
        return problem($('code-bad'), error.message);
      }
      say("Can't reach the party. Trying again…");
      await wait(3000);
    }
  }
  if (me) {
    try { me = { ...me, ...(await api(`rooms/${code}/me`, { token: me.token })) }; } catch (error) { if (error.status === 401) me = null; }
  }
  if (me) { ideas(); loadShelves(); }
  render();
  follow(code, (view) => { room = latestOf(room, view); render(); }, () => { store.drop(key); location.replace('/?over'); });
}
begin();

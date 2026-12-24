import { $, api, appear, confirmed, coverFor, el, follow, glide, ICONS, iconButton, latestOf, pause as wait, recapOf, saveRecap, store, sung, dock } from './common.js';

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
let over = false; // the party has ended, and only its recap is left
$('to-host').hidden = !code || store.get('pp-remote')?.code !== code;
let picking = null; // 'find' or 'confirm' while the guest is choosing
let adding = false; // a song is on its way to the line
let fresh = null; // the song that was just added, which glows once
let watching = false; // looking at the line without a song in it
const dropped = new Set(); // songs this guest took off the line
let looked = false; // opened the line from the song picker, so there is a way back to it
let fromLine = false; // opened the song picker from the line
let picked = null;
let before = {};
let shown = null;
let latest = 0;
let shelves = null; // playlists from the karaoke channels, once they arrive
let featured = []; // songs from the first one

const listed = () => room.lists.filter((entry) => entry.guestId === me.id);
const mine = () => room.queue.filter((entry) => entry.guestId === me.id);
const call = (action, body = {}) => api(`rooms/${code}/${action}`, { token: me.token, body });
const count = (n) => `${n} ${n === 1 ? 'song' : 'songs'}`;
const label = (song) => [song.title, song.artist].filter(Boolean).join(', ');

/** The buttons at the bottom of the page that shows. Messages go right above them. */
const seat = () => dock(document.querySelector('section:not([hidden]) :is(.bar, .foot) > :not(#toast)'));
function say(message) {
  seat();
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
    const steps = ['welcome', 'find', 'confirm', 'line', 'recap'];
    $(id).style.setProperty('--from', steps.indexOf(id) < steps.indexOf(shown) ? '-28px' : '28px'); // back comes from the left
  }
  if (shown && shown !== id) { // screen readers and keyboards go on from the top of the new page
    const title = $(id).querySelector('h1');
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }
  shown = id;
  seat();
  if (id === 'confirm') check(picked); else if (preview) endPreview();
  arrows();
}

/** What going back does from here, or null when this is where the guest started. */
function backStep() {
  if (shown === 'confirm') return () => { picking = 'find'; render(); };
  if (shown === 'line') return looked ? () => { looked = false; fromLine = false; watching = false; picking = 'find'; render(); } : null;
  if (shown !== 'find') return null;
  if ($('q').value || $('results').dataset.view === 'songs') return () => { $('q').value = ''; typed(); scrollTo(0, 0); };
  return fromLine ? () => { fromLine = false; picking = null; watching = true; render(); } : null;
}
function arrows() {
  const step = backStep();
  $('find-back').hidden = !step;
  $('line-top').hidden = !step;
  // One extra step in the browser's history, so the phone's own back goes back in here and doesn't leave the party.
  if (step && !history.state?.inside) history.pushState({ inside: true }, '');
}
function goBack() {
  backStep()?.();
  arrows();
}
addEventListener('popstate', goBack);

function render() {
  if (!room || over) return;
  if (!me) {
    $('where').textContent = `You're at ${room.name || 'the party'}. Room\u00a0${room.code}.`;
    $('join').hidden = false;
    $('rule').textContent = `You can have ${count(room.maxWaiting)} in the queue at a time. Add more to your own list, and they join the queue as you sing.`;
    $('welcome-top').hidden = false;
    return show('welcome');
  }
  const songs = mine();
  const singing = room.now?.guestId === me.id;
  const [entry] = songs;
  const up = Boolean(entry) && !room.now && room.nextId === entry.id;
  const later = songs.filter((song) => !up || song !== entry);

  const lost = before.songs?.some((id) => room.taken.includes(id) && !dropped.has(id));
  const failed = before.all?.find((song) => room.unplayable.includes(song.id));
  if (up && !before.up && !adding) picking = null;
  const moved = songs.find((song) => before.list?.includes(song.id));
  const news = [failed && `${failed.title} couldn't be played, so it came off the line.`, lost && 'The host took a song of yours off the line.', moved && `${moved.title} moved from your list to the queue.`].filter(Boolean);
  if (news.length) say(news.join(' '));
  before = { up, all: [singing && room.now, ...songs, ...listed()].filter(Boolean), songs: songs.map((song) => song.id), list: listed().map((song) => song.id) };

  const waits = room.queue.length;
  $('spot-place').textContent = singing ? "You're on"
    : entry ? `You're ${up || room.queue.indexOf(entry) === 0 ? 'next' : ordinal(room.queue.indexOf(entry) + 1)}`
      : waits ? `${waits} ${waits === 1 ? 'song' : 'songs'}` : '';
  $('spot-place').hidden = !$('spot-place').textContent;
  $('spot').classList.toggle('yours', Boolean(singing || entry));
  const full = later.length >= room.maxWaiting; // the next song goes on the guest's own list
  $('submit').textContent = full ? 'Add to your list' : 'Get in line';
  problem($('c-rule'), full && `You have ${count(later.length)} in the queue already. This one waits on your list and joins when a spot opens.`);
  $('l-rule').textContent = full ? `You have ${count(later.length)} in the queue, the most at a time. More go on your list.`
    : later.length ? `You have ${later.length} of ${count(room.maxWaiting)} in the queue.` : `You can have ${count(room.maxWaiting)} in the queue at a time.`;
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
    ...room.queue.map((song) => waiting(song))
  ]);
  $('own').hidden = !listed().length;
  $('own-rule').textContent = `Only ${room.maxWaiting} of your songs can wait in the queue at a time. The next one here joins by itself when a spot opens.`;
  const focus = document.activeElement?.dataset?.key; // moving a song makes new buttons
  glide($('own-list'))(listed().map((song, i, all) => waiting(song, '', [i, all.length])));
  if (focus) $('own-list').querySelector(`[data-key="${CSS.escape(focus)}"]:not(:disabled)`)?.focus({ preventScroll: true });
  sung(room.history, coverOf);
  show('line');
  if (fresh) $('line').querySelector('.fresh')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/** One song in the line, or on the guest's own list at `place`. Their own can be taken off, and moved within the list. */
function waiting(song, tag, place) {
  const own = song.guestId === me.id && song.id !== room.now?.id;
  const row = el('li', {},
    el('img', { className: 'art', src: coverOf(song), alt: '', onerror: (event) => event.target.classList.add('none') }),
    el('div', { className: 'words' }, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, place && song.singer === me.name ? null : el('small', {}, song.singer)),
    tag ? el('em', {}, tag) : null,
    place ? moving(song, ...place) : null,
    own ? leaving(song, place ? 'your list' : 'the line') : null);
  row.classList.toggle('yours', song.guestId === me.id && !place);
  row.classList.toggle('fresh', song.id === fresh);
  row.dataset.id = song.id;
  return row;
}
function moving(song, i, length) {
  const move = (icon, way, disabled, to) => iconButton(icon, `Move ${song.title} ${way}`, disabled, (event) => tap(event.currentTarget, () => call('arrange', { id: song.id, index: to })));
  return el('div', { className: 'moves' }, move(ICONS.up, 'up', i === 0, i - 1), move(ICONS.down, 'down', i === length - 1, i + 1));
}
function leaving(song, from) {
  const button = iconButton(ICONS.remove, `Take ${song.title} off ${from}`, false);
  confirmed(button, () => tap(button, () => { dropped.add(song.id); return call('leave', { id: song.id }); }));
  return button;
}
const coverOf = (song) => coverFor(code, song);

/** Fills a button with the party's colors. Done as soon as that was seen, so nobody waits for it; `tap` clears it. */
async function flash(button, ms = 140) {
  button.classList.add('chosen');
  await wait(ms);
}

/** Opens the song picker. */
function pick() {
  watching = false;
  looked = false;
  fromLine = shown === 'line';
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
    button.classList.remove('chosen');
  }
}

const art = (id, size = 'mq') => el('img', { src: `https://i.ytimg.com/vi/${id}/${size}default.jpg`, alt: '', loading: 'lazy' });
const clock = (s) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
const names = (song) => el('div', {}, el('b', {}, song.title), el('span', {}, song.artist || song.channel));
const row = (song) => el('button', { type: 'button', className: 'song', value: song.videoId, onclick: () => choose(song) }, art(song.videoId), names(song), el('small', {}, clock(song.seconds)));
const cover = (song) => el('button', { type: 'button', className: 'cover', value: song.videoId, onclick: () => choose(song) }, art(song.videoId, 'hq'), names(song));
const more = () => el('button', { type: 'button', className: 'line wide', onclick: () => search(true) }, 'Search all of YouTube');
const credit = () => el('p', { className: 'credit' }, 'Videos from YouTube');

function fill(view, ...nodes) {
  const fresh = $('results').dataset.view !== view || !$('results').childElementCount;
  $('results').dataset.view = view;
  $('results').replaceChildren(...nodes.flat().filter(Boolean));
  // A new list arrives row by row. Results that only narrow while typing stay still.
  arrows();
  if (fresh) [...$('results').children].slice(0, 7).forEach((node, i) => { node.style.animationDelay = `${i * 25}ms`; node.classList.add('arrive'); });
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
  shelves = await api(`rooms/${code}/playlists`, { token: me.token }).catch(() => { setTimeout(loadShelves, 20000); return []; });
  featured = shelves[0]?.songs ?? [];
  if (!$('q').value && $('results').dataset.view === 'ideas') ideas();
}

/** What guests see before they search. */
function ideas(message) {
  const bad = message && el('p', { className: 'bad' }, message);
  if (me?.canSearch && !shelves) return fill('ideas', bad, el('p', { className: 'wait' }, 'Getting song ideas...'));
  if (shelves?.length) {
    return fill('ideas', bad,
      featured.length > 0 && [el('h2', { className: 'small' }, shelves[0].title), el('div', { className: 'strip' }, featured.map(cover))],
      el('h2', { className: 'small' }, 'YouTube playlist recommendations'),
      el('div', { className: 'tiles' }, shelves.map((shelf) =>
        el('button', { type: 'button', className: 'tile', onclick: () => browse(shelf) }, art(shelf.videoId, 'hq'), el('b', {}, shelf.title), el('span', {}, shelf.channel), el('span', {}, count(shelf.count))))),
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
  $('toast').hidden = true; // it was about another song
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

/* The video on the confirm page is the real one. A song can only be added once YouTube has it ready to play. */

let preview = null;
const verdict = (message) => problem($('c-note'), message);
function check({ videoId }) {
  if (preview?.videoId === videoId) return;
  endPreview();
  const mine = preview = { videoId };
  $('shot').style.backgroundImage = `url(https://i.ytimg.com/vi/${videoId}/hqdefault.jpg)`;
  $('submit').disabled = true;
  verdict('Checking the video...');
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
  $('submit').disabled = false;
  $('shot').replaceChildren(el('a', { className: 'button main', href: `https://www.youtube.com/watch?v=${videoId}`, target: '_blank', rel: 'noopener' }, 'Watch on YouTube'));
  verdict('Check the video on YouTube, then come back here.');
}
addEventListener('message', ({ source, data }) => {
  if (!preview?.frame || source !== preview.frame.contentWindow || data?.player !== preview.videoId) return;
  clearTimeout(preview.timer);
  const allow = (message) => { verdict(message); $('submit').disabled = false; };
  if (data.news === 'here') preview.timer = setTimeout(allow, 8000); // a slow YouTube shouldn't keep anyone waiting for good
  if (data.news === 'ready') preview.timer = setTimeout(allow, 400, 'Press play to preview it.'); // a refusal comes right after this, if at all
  if (data.news === 'plays') allow("It plays. You're all set.");
  if (data.news === 'bad') unplayable(preview.videoId);
  if (data.news === 'unsure') allow();
  if (data.news === 'long') { verdict('This one is longer than 12 minutes. Go back and pick a shorter one.'); $('submit').disabled = true; }
});
/** YouTube refused the video, so it leaves the page and nobody at this party is offered it again. */
function unplayable(videoId) {
  call('unplayable', { videoId }).catch(() => {});
  featured = featured.filter((song) => song.videoId !== videoId);
  for (const button of $('results').querySelectorAll(`button[value="${videoId}"]`)) button.remove();
  if (shown !== 'confirm') return;
  if (!$('results').querySelector('.song, .cover')) { $('q').value = ''; typed(); } // it was the only match
  picking = 'find';
  render();
  say("That video can't be played here, so it's off the list.");
}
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
  $('toast').hidden = true;
  const words = $('q').value.trim();
  const turn = ++latest;
  $('clear').hidden = !$('q').value;
  arrows();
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
$('l-add').onclick = () => tap($('l-add'), () => flash($('l-add')).then(pick));
$('spot').onclick = () => { looked = true; picking = null; watching = true; render(); };
for (const id of ['back', 'find-back', 'line-back']) $(id).onclick = goBack;
$('swap').onclick = () => { [$('song').value, $('artist').value] = [$('artist').value, $('song').value]; naming(); };
$('submit').onclick = () => tap($('submit'), async () => {
  if (!$('song').value.trim()) throw new Error('Add the name of the song.');
  const had = new Set([...mine(), ...listed()].map((song) => song.id));
  adding = true;
  const sent = call('song', { videoId: picked.videoId, title: $('song').value, artist: $('artist').value, partner: $('partner').value });
  // The button flickers in the party's colors before the line shows the song in the same ones.
  const view = await Promise.all([sent, flash($('submit'), 300)]).then(([answer]) => answer).finally(() => {
    adding = false;
  });
  fresh = [...view.queue, ...view.lists].find((song) => song.guestId === me.id && !had.has(song.id))?.id;
  setTimeout(() => { fresh = null; }, 1700);
  picking = null;
  looked = false;
  $('q').value = '';
  $('clear').hidden = true;
  $('partner').value = '';
  ideas();
  return view;
}, (message) => problem($('confirm-bad'), message));

/** The party has ended. Shows what everyone sang, with this guest's own songs marked. */
async function finale() {
  const recap = await recapOf(code);
  if (!recap) return false;
  over = true;
  $('to-host').hidden = true;
  $('welcome-top').hidden = true;
  $('r-name').textContent = recap.name;
  $('r-count').textContent = `${count(recap.songs.length)} tonight. Thanks for singing!`;
  $('r-list').replaceChildren(...recap.songs.map((song) => el('li', { className: song.guestId === me?.id ? 'yours' : '' },
    el('img', { className: 'art', src: coverOf(song), alt: '', loading: 'lazy', onerror: (event) => event.target.classList.add('none') }),
    el('div', { className: 'words' }, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer)))));
  $('r-save').onclick = () => saveRecap(recap);
  show('recap');
  return true;
}

async function begin() {
  if (!code) {
    $('enter').hidden = false;
    $('over').hidden = !new URLSearchParams(location.search).has('over');
    return;
  }
  while (!room) {
    try { room = await api(`rooms/${code}`); } catch (error) {
      if (error.status === 404 && await finale()) return;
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
  follow(code, (view) => { room = latestOf(room, view); render(); }, async () => {
    if (await finale()) return;
    store.drop(key);
    location.replace('/?over');
  });
}
begin();

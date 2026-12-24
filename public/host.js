import { $, api, confirmed, el, follow, ICONS, iconButton, latestOf, store } from './common.js';
import { videoShades } from './color.js';

let host = store.get('pp-host');
let room = null;
let editing = false;
let removed = null;
let playingId = null; // the song this window's player has loaded
let player = null;
let playerReady = false;
let canSearch = false;
let fixing = null; // 'ask' or 'find' while the host deals with a video that won't play
let fixId = null;
let turn = 0;
// Where the letters sit inside logo.svg, as shares of the picture.
const LOGO_NAME = 0.9375;
const LOGO_EDGE = 0.0312;
const LOGO_TOP = 0.3943;
const COUNTDOWN = 5; // seconds the next singer gets to reach the microphone
let started = false; // someone clicked start in this window, so later songs may start by themselves
let held = false; // the host asked the countdown to wait
let count = null; // { id, until } while counting down
let pending = null; // the song the server is being asked to start
let asked = null; // the song the skip button is about
let starting = Promise.resolve(); // settles once the server knows which song is on

const send = (action, extra = {}) => api(`rooms/${host.code}/host`, { token: host.hostToken, body: { action, ...extra } })
  .then((view) => { room = latestOf(room, view); render(); }, (error) => { say(error.message); throw error; });
const quiet = (promise) => promise.catch(() => {});

function say(message, ms = 7000) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => { $('toast').hidden = true; }, ms);
}

/* The YouTube player */

const youtube = new Promise((resolve, reject) => {
  window.onYouTubeIframeAPIReady = () => resolve(window.YT);
  document.head.append(el('script', { src: 'https://www.youtube.com/iframe_api', onerror: () => reject(new Error("YouTube didn't load. Check the internet connection and refresh.")) }));
});
youtube.catch((error) => say(error.message, 60000));

async function load(song) {
  playingId = song.id;
  const YT = await youtube;
  if (playingId !== song.id) return;
  if (player) {
    if (playerReady) player.loadVideoById(song.videoId);
    return;
  }
  const slot = el('div');
  $('video').replaceChildren(slot);
  player = new YT.Player(slot, {
    width: '100%', height: '100%', videoId: song.videoId,
    playerVars: { autoplay: 1, playsinline: 1, rel: 0, origin: location.origin },
    events: {
      onReady: () => {
        playerReady = true;
        const wanted = room?.now;
        if (wanted && wanted.id === playingId && wanted.id !== song.id) player.loadVideoById(wanted.videoId);
        else player.playVideo();
      },
      onStateChange: ({ data }) => {
        const now = room?.now;
        if (!now || now.id !== playingId) return;
        if (data === YT.PlayerState.ENDED) quiet(send('finish', { id: now.id }));
        else if (data === YT.PlayerState.PLAYING && !room.playing) quiet(send('play', { id: now.id }));
        else if (data === YT.PlayerState.PAUSED && room.playing) quiet(send('pause', { id: now.id }));
      },
      onError: async ({ data }) => {
        if (data === 153) return say(`YouTube won't play on this address. Open http://localhost:${location.port || 80}/host on this computer instead.`, 60000);
        if (fixing) return; // the host is already choosing what to do
        const failed = playingId;
        await starting; // YouTube can refuse a video before the server has answered
        if (failed && room?.now?.id === failed && failed === playingId) quiet(send('blocked', { id: playingId }));
      }
    }
  });
}

function stop() {
  playingId = null;
  if (playerReady) player.stopVideo();
}

/* The screen */

let colorFor = null;
async function paint(song) {
  const videoId = song?.videoId ?? null;
  if (videoId === colorFor) return;
  colorFor = videoId;
  const colors = videoId ? await videoShades(videoId) : null;
  if (colorFor !== videoId) return;
  const set = (name, rgb) => (rgb ? document.body.style.setProperty(name, `rgb(${rgb.join(' ')})`) : document.body.style.removeProperty(name));
  set('--page', colors?.page);
  set('--panel', colors?.panel);
}

const move = (path, name, disabled, work) => iconButton(path, name, disabled, () => quiet(work()));

function text(id, value) {
  $(id).textContent = value ?? '';
  $(id).hidden = !value;
}

function render() {
  if (!room) return;
  const { now, queue, notice } = room;
  if (playingId && playingId !== pending && now?.id !== playingId) stop();
  const live = Boolean(now) && now.id === playingId;
  if (fixing && (!live || now.id !== fixId)) fixing = null;
  const next = queue.find((song) => song.id === room.nextId);
  const song = now ?? next;
  paint(song);

  $('panel').hidden = live;
  $('fix').hidden = !fixing;
  $('fix-ask').hidden = fixing !== 'ask';
  $('fix-find').hidden = fixing !== 'find';
  $('controls').hidden = Boolean(fixing);
  $('video').style.visibility = live && !fixing ? 'visible' : 'hidden';
  $('now').hidden = !live;
  if (asked !== (live && now.id)) { asked = live && now.id; resetSkip(); } // never carry a "sure?" over to the next song
  if (live) {
    if ($('n-art').getAttribute('src') !== coverOf(now)) { $('n-art').classList.remove('none'); $('n-art').src = coverOf(now); }
    text('n-title', now.title);
    text('n-artist', now.artist);
    text('n-singer', `Sung by ${now.singer}`);
    $('toggle').setAttribute('aria-label', room.playing ? 'Pause' : 'Play');
    $('toggle-icon').setAttribute('d', room.playing ? 'M6 4H10V20H6ZM14 4H18V20H14Z' : 'M6 3L21 12L6 21Z');
  }
  text('p-note', notice && `${notice.title} wouldn't play here. ${notice.singer}, pick another on your phone.`);
  text('p-lead', now ? 'Paused song' : next ? 'Next song' : '');
  text('p-title', song ? song.title : 'The stage is open');
  $('p-title').classList.toggle('long', (song?.title.length ?? 0) > 24);
  text('p-artist', song?.artist);
  text('p-singer', now ? `Sung by ${now.singer}` : next ? `Sung by ${next.singer}` : 'Scan the code and pick a song.');
  $('play-next').hidden = !song;
  $('play-next').textContent = now ? 'Play it from the top' : started ? 'Start now' : 'Start the song';
  countdown(next);

  $('party').classList.toggle('editing', editing);
  $('edit').textContent = editing ? 'Done' : 'Edit';
  $('edit').setAttribute('aria-pressed', editing);
  $('manage').hidden = !editing;
  $('phone').hidden = !editing;
  if (!editing) unpair();
  $('blocked').hidden = !live || Boolean(fixing);
  const focus = document.activeElement?.dataset?.key;
  $('queue').replaceChildren(...queue.map((item, i) => el('li', {},
    sleeve(item),
    el('div', { className: 'words', title: [item.title, item.artist, item.singer].filter(Boolean).join(', ') }, el('b', {}, item.title),
      item.artist && !editing ? el('span', {}, item.artist) : null,
      el('small', {}, item.blocked ? `${item.singer}, picking another video` : editing && item.artist ? `${item.singer} · ${item.artist}` : item.singer)),
    editing ? el('div', { className: 'moves' },
      move(ICONS.up, `Move ${item.title} up`, i === 0, () => send('move', { id: item.id, index: i - 1 })),
      move(ICONS.down, `Move ${item.title} down`, i === queue.length - 1, () => send('move', { id: item.id, index: i + 1 })),
      move(ICONS.remove, `Remove ${item.title}`, false, async () => { await send('remove', { id: item.id }); removed = item; render(); })
    ) : null
  )));
  if (!queue.length) $('queue').append(el('li', {}, el('div', { style: 'font-size:20px' }, 'Scan to add the first song.')));
  if (focus) document.querySelector(`[data-key="${CSS.escape(focus)}"]:not(:disabled)`)?.focus();
  $('undo').hidden = !removed;
  if (removed) $('undo-text').textContent = `Removed ${removed.title}`;
}

function start(song) {
  removed = null;
  if (held) { held = false; report(); }
  count = null;
  pending = song.id;
  const sent = room.now ? send('play', { id: song.id }) : send('start', { id: song.id });
  // Load right away: browsers only allow sound that begins with a click. After the
  // first click this player may go on by itself.
  load(song).catch((error) => say(error.message));
  starting = sent.catch(() => { if (playingId === song.id) stop(); }).then(() => { pending = null; render(); });
}
$('play-next').onclick = () => {
  const song = room.now ?? room.queue.find((item) => item.id === room.nextId);
  if (!song) return;
  started = true;
  start(song);
  report();
};
$('n-art').onerror = () => $('n-art').classList.add('none');
const hold = (on) => { held = on; count = null; render(); report(); };
$('hold').onclick = () => hold(!held);

/** The address changes with the song, so a new pick never shows the old cover. */
const coverOf = (song) => `/api/cover/${host.code}/${song.id}?v=${song.videoId}`;
const sleeve = (song) => el('img', { className: 'art', src: coverOf(song), alt: '', onerror: (event) => event.target.classList.add('none') });

/** Between songs: counts down for the next singer, and starts over if someone else is next. */
function countdown(next) {
  if (!started || held || pending || room.now || !next) count = null;
  else if (count?.id !== next.id) count = { id: next.id, until: Date.now() + COUNTDOWN * 1000 };
  $('p-count').hidden = !count;
  if (count) $('p-count').textContent = `Starts in ${Math.max(1, Math.ceil((count.until - Date.now()) / 1000))}`;
  $('hold').hidden = !started || Boolean(room.now) || !next;
  $('hold').textContent = held ? 'Resume countdown' : 'Wait';
}
setInterval(() => {
  if (!count) return;
  const next = room.queue.find((item) => item.id === room.nextId);
  if (next && next.id === count.id && Date.now() >= count.until) start(next);
  else countdown(next);
}, 200);
$('toggle').onclick = () => { if (playerReady) room.playing ? player.pauseVideo() : player.playVideo(); };

/* The host's phone. It asks through the server, and this window, which has the player, does it. */

let cueSeen;
let heard = false; // the first news may carry an old request, which must not be repeated after a refresh
function report() {
  if (room?.screen?.started !== started || room?.screen?.held !== held) quiet(send('screen', { started, held }));
}
function hear(view) {
  const first = !heard;
  heard = true;
  if (room && view.rev < room.rev) return;
  const cue = view.cue;
  room = latestOf(room, view);
  render();
  if (first) report();
  if (!first && cue?.id === cueSeen) return;
  cueSeen = cue?.id;
  if (first || !cue) return;
  if (cue.type === 'paired') { unpair(); return say('Your phone is connected.'); }
  if (cue.type === 'hold' || cue.type === 'resume') return hold(cue.type === 'hold');
  const live = room.now && room.now.id === playingId;
  if (cue.type === 'go') {
    const song = room.now ?? room.queue.find((item) => item.id === room.nextId);
    if (started && !live && song?.id === cue.song) start(song);
    return;
  }
  if (!live || room.now.id !== cue.song || !playerReady) return;
  if (cue.type === 'pause') player.pauseVideo();
  if (cue.type === 'play') { fixing = null; render(); player.playVideo(); }
  if (cue.type === 'find') { $('blocked').click(); $('f-find').click(); }
}

let pairTimer = null;
function unpair() {
  clearTimeout(pairTimer);
  $('pair').hidden = true;
  $('scan').hidden = false;
}
$('phone').onclick = async () => {
  if (!$('pair').hidden) return unpair();
  try {
    const { svg, seconds } = await api(`rooms/${host.code}/pair`, { token: host.hostToken, body: {} });
    $('pair-qr').innerHTML = svg;
    $('scan').hidden = true;
    $('pair').hidden = false;
    clearTimeout(pairTimer);
    pairTimer = setTimeout(unpair, seconds * 1000);
  } catch (error) { say(error.message); }
};

/* When a video won't play: another version, or on to the next singer */

$('blocked').onclick = () => {
  if (!room.now) return;
  fixing = 'ask';
  fixId = room.now.id;
  if (playerReady) player.pauseVideo(); // it is hidden while the host decides
  $('f-title').textContent = `${room.now.title} won't play?`;
  $('f-singer').textContent = `Sung by ${room.now.singer}`;
  $('f-phone').textContent = `Let ${room.now.singer} pick on their phone`;
  render();
  $('f-find').focus();
};
$('f-cancel').onclick = () => { fixing = null; render(); if (playerReady) player.playVideo(); };
$('f-skip').onclick = () => quiet(send('skip', { id: fixId }));
$('f-phone').onclick = () => quiet(send('blocked', { id: fixId }));
$('f-back').onclick = () => { turn++; fixing = 'ask'; render(); };
$('f-find').onclick = () => {
  fixing = 'find';
  $('f-q').placeholder = canSearch ? 'Search, or paste a YouTube link' : 'Paste a YouTube link';
  $('f-q').setAttribute('aria-label', $('f-q').placeholder);
  $('f-q').value = '';
  $('f-results').replaceChildren();
  render();
  const words = [room.now.title, room.now.artist].filter(Boolean).join(' ');
  if (canSearch) look(words, room.now);
  else {
    $('f-results').append(el('a', { className: 'button line', target: '_blank', rel: 'noopener', href: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${words} karaoke`)}` }, 'Look on YouTube, then paste the link above'));
    $('f-q').focus();
  }
};
$('f-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const words = $('f-q').value.trim();
  if (words) look(words);
});

const plain = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Finds videos. Given the song to replace, it plays the next version of it without asking. */
async function look(words, song = null) {
  const mine = ++turn;
  const note = (message) => $('f-results').replaceChildren(el('p', {}, message));
  const link = /youtu\.?be/i.test(words) && /[/.]/.test(words);
  note(link ? 'Checking that link...' : 'Looking for other versions...');
  try {
    const path = link ? `lookup?link=${encodeURIComponent(words)}` : `search?q=${encodeURIComponent(words)}`;
    const found = await api(`rooms/${host.code}/${path}`, { token: host.hostToken });
    if (mine !== turn || fixing !== 'find') return;
    if (link) return replace(found);
    const songs = found.songs.filter((item) => item.videoId !== room.now.videoId).slice(0, 12);
    // The server leaves out videos that already failed, so asking again moves on to the next one.
    const next = song && songs.find((item) => ` ${plain(`${item.title} ${item.videoTitle ?? ''}`)} `.includes(` ${plain(song.title)} `));
    if (next) return replace({ videoId: next.videoId, title: song.title, artist: song.artist });
    if (!songs.length) return note('No other version found. Try other words, or paste a link.');
    $('f-results').replaceChildren(...songs.map((item) => el('button', { type: 'button', onclick: () => replace(item) },
      el('img', { src: `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`, alt: '' }),
      el('span', {}, el('b', {}, item.title), el('small', {}, [item.artist, item.channel].filter(Boolean).join(', '))))));
  } catch (error) { if (mine === turn) note(error.message); }
}

async function replace({ videoId, title, artist }) {
  try { await send('replace', { id: fixId, videoId, title, artist }); } catch { return; }
  if (!room.now) return;
  fixing = null;
  load(room.now).catch((error) => say(error.message));
  render();
}

$('edit').onclick = () => { editing = !editing; removed = null; render(); };
$('undo-button').onclick = () => { const { id } = removed; removed = null; quiet(send('undo', { id })); render(); };
const resetSkip = confirmed($('finish'), () => room.now && quiet(send('finish', { id: room.now.id })));
confirmed($('end'), () => api(`rooms/${host.code}/end`, { token: host.hostToken, body: {} }).then(leave, (error) => {
  if (error.status === 404) leave(); else say(error.message);
}));
function leave() {
  store.drop('pp-host');
  location.reload();
}

$('create').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('open').disabled = true;
  try {
    host = await api('rooms', { body: { name: $('party-name').value } });
    store.set('pp-host', host);
    if (await enter()) celebrate($('party-name').value.trim());
  } catch (error) { say(error.message); }
  $('open').disabled = false;
});

/** A short opener over the party screen, ending with the name in its corner. A click or a key skips it. */
function celebrate(name) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const bars = el('div', { className: 'bars' }, ...Array.from({ length: 28 }, (_, i) => {
    const bar = el('i');
    bar.style.setProperty('--top', (0.35 + 0.6 * Math.abs(Math.sin(i * 1.7))).toFixed(2));
    bar.style.animationDelay = `${(0.3 + (i % 7) * 0.06).toFixed(2)}s`;
    return bar;
  }));
  // Its own address, so the logo plays from the beginning.
  const logo = el('img', { src: `/logo.svg?${Date.now()}`, alt: '' });
  const intro = el('div', { id: 'intro' }, el('div', { className: 'stage' }, bars), logo, name ? el('p', {}, name) : null);
  const done = () => {
    clearTimeout(timer);
    removeEventListener('keydown', done);
    intro.remove();
    $('party').classList.remove('opening');
  };
  const settle = () => {
    const from = logo.getBoundingClientRect();
    const to = $('mark').getBoundingClientRect();
    // Line the letters up: mark.svg is only the letters, while logo.svg has room around them.
    const scale = to.width / (from.width * LOGO_NAME);
    const x = to.right - from.left - from.width * (1 - LOGO_EDGE) * scale;
    const y = to.top - from.top - from.height * LOGO_TOP * scale;
    intro.classList.add('leaving');
    logo.animate({ transform: ['none', `translate(${x}px, ${y}px) scale(${scale})`] }, { duration: 900, easing: 'cubic-bezier(.6, 0, .2, 1)', fill: 'forwards' }).finished.then(done, () => {});
  };
  let timer = setTimeout(settle, 3200);
  intro.onclick = done;
  addEventListener('keydown', done);
  $('party').classList.add('opening');
  document.body.append(intro);
}

async function open() {
  const info = await api(`rooms/${host.code}/host`, { token: host.hostToken });
  const { joinUrl } = info;
  canSearch = info.canSearch;
  $('room-code').textContent = host.code;
  $('address').textContent = new URL(joinUrl).host;
  $('qr').src = `/api/rooms/${host.code}/qr.svg`;
  $('start').hidden = true;
  $('party').hidden = false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) && location.hostname !== '127.0.0.1') {
    say(`Songs may not play on this address. On the party computer, open http://localhost:${location.port || 80}/host instead.`, 20000);
  }
  follow(host.code, hear, leave);
}

/** Keeps trying after a dropped connection. Offering a new party here would lose the key to this one. */
async function enter() {
  let waited = false;
  for (;;) {
    try { await open(); if (waited) $('toast').hidden = true; return true; } catch (error) {
      if (error.status === 403 || error.status === 404) {
        store.drop('pp-host');
        host = null;
        $('start').hidden = false;
        return false;
      }
      $('start').hidden = true;
      waited = true;
      say("Can't reach your party. Trying again…", 5000);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

if (host?.code) enter(); else $('start').hidden = false;

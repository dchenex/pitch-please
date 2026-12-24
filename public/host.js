import { $, api, appear, confirmed, el, follow, glide, ICONS, iconButton, coverFor, latestOf, loadYouTube, pause, pop, recapOf, store, dock } from './common.js';
import { pictureShades } from './color.js';

let host = store.get('pp-host');
let room = null;
let editing = false;
let removed = null;
let back = null; // the song Undo is bringing back
let playingId = null; // the song this window's player has loaded
let player = null;
let playerReady = false;
// Where the letters sit inside logo.svg, as shares of the picture.
const LOGO_NAME = 0.9375;
const LOGO_EDGE = 0.0312;
const LOGO_TOP = 0.3943;
const COUNTDOWN = 8; // seconds the next singer gets to reach the microphone
const BEEPS = 5; // it beeps from here down
const LEAD = 4; // the video starts this many seconds before the countdown ends, and its sound fades in
let started = false; // someone clicked start in this window, so later songs may start by themselves
let held = false; // the host asked the countdown to wait
let count = null; // { id, until } while counting down
let lead = null; // the next song, once its video plays under the end of the countdown
let pending = null; // the song the server is being asked to start
let asked = null; // the song the skip button is about
let starting = Promise.resolve(); // settles once the server knows which song is on

const send = (action, extra = {}) => api(`rooms/${host.code}/host`, { token: host.hostToken, body: { action, ...extra } })
  .then((view) => { room = latestOf(room, view); render(); }, (error) => { say(error.message); throw error; });
const quiet = (promise) => promise.catch(() => {});
/** For news only this window has, such as a song ending: keeps at it until the server knows. */
async function insist(action, id) {
  while (room?.now?.id === id) {
    try { await send(action, { id }); return; } catch (error) { if (error.status && error.status < 500) return; }
    await pause(3000);
  }
}

function say(message, ms = 7000) {
  dock($('party').hidden ? null : $('scan'));
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => { $('toast').hidden = true; }, ms);
}

/* The YouTube player */

const youtube = loadYouTube();
youtube.catch((error) => say(error.message, 60000));

let loaded = null; // the song the player was last asked for
async function load(song) {
  playingId = song.id;
  loaded = song;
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
        if (lead && lead === playingId) quieten(); // the first song of this window
        if (!playingId) player.stopVideo();
        else if (playingId !== song.id) player.loadVideoById(loaded.videoId);
        else player.playVideo();
      },
      onStateChange: ({ data }) => {
        const now = room?.now;
        if (!now || now.id !== playingId) return;
        if (data === YT.PlayerState.ENDED) insist('finish', now.id);
        else if (data === YT.PlayerState.PLAYING && !room.playing) quiet(send('play', { id: now.id }));
        else if (data === YT.PlayerState.PAUSED && room.playing) quiet(send('pause', { id: now.id }));
      },
      onError: async ({ data }) => {
        if (data === 153) return say(`YouTube won't play on this address. Open http://localhost:${location.port || 80}/host on this computer instead.`, 60000);
        const failed = playingId;
        if (failed && failed === lead) start(loaded); // the server only hears about songs that are on
        await starting; // YouTube can refuse a video before the server has answered
        if (failed && room?.now?.id === failed && failed === playingId) insist('blocked', playingId);
      }
    }
  });
}

function stop() {
  playingId = null;
  lead = null;
  if (playerReady) player.stopVideo();
  full();
}

let fade = null; // { from, until, volume } while the sound comes up to the volume it had before
function full() {
  if (fade && playerReady) player.setVolume(fade.volume);
  fade = null;
}
function quieten() {
  fade = { from: Date.now(), until: count.until, volume: player.getVolume() };
  player.setVolume(0);
}
/** The next video starts under the end of the countdown, so a quiet opening is over sooner. */
function early(song) {
  lead = song.id;
  render(); // YouTube wants its player in plain view whenever it plays
  if (playerReady) quieten();
  load(song).catch((error) => say(error.message));
}

/* The screen */

let colorFor = null;
async function paint(song) {
  const picture = song ? coverOf(song) : null;
  if (picture === colorFor) return;
  colorFor = picture;
  const colors = picture ? await pictureShades(picture) : null;
  if (colorFor !== picture) return;
  const set = (name, rgb) => (rgb ? document.body.style.setProperty(name, `rgb(${rgb.join(' ')})`) : document.body.style.removeProperty(name));
  set('--page', colors?.page);
  set('--panel', colors?.panel);
}

let showing = null; // what the panel or the bar under the video is about
const row = (id, ...parts) => {
  const item = el('li', {}, ...parts);
  item.dataset.id = id;
  return item;
};
/** A button of a song. One with nothing to do can still be selected, so a remote or keyboard stays in its column. */
const move = (path, name, key, idle, work) => {
  const button = iconButton(path, name, false, () => idle || quiet(work()));
  button.dataset.key = key;
  if (idle) button.setAttribute('aria-disabled', 'true');
  return button;
};

function text(id, value) {
  $(id).textContent = value ?? '';
  $(id).hidden = !value;
}

function render() {
  if (!room) return;
  const { now, queue, notice } = room;
  const settle = glide($('queue'));
  text('room-name', room.name);
  $('room-name').classList.toggle('long', room.name.length > 26);
  const next = queue.find((song) => song.id === room.nextId);
  if (lead && (held || !started || now || next?.id !== lead)) lead = null;
  if (playingId && playingId !== pending && playingId !== lead && now?.id !== playingId) stop();
  countdown(next);
  const live = Boolean(now) && now.id === playingId;
  const shown = live || Boolean(lead) || (Boolean(pending) && pending === playingId && !now && next?.id === pending); // the video, rather than the panel
  const bar = shown || Boolean(count); // what's under the video: the song, with the countdown or the controls
  const song = now ?? next;
  paint(song);

  $('panel').hidden = shown;
  $('video').style.visibility = shown ? 'visible' : 'hidden';
  $('now').hidden = !bar && !editing; // the party can also be ended between songs
  for (const node of [$('progress'), $('toggle'), $('finish')]) node.hidden = !live;
  $('n-art').parentElement.hidden = !bar;
  if (asked !== (live && now.id)) { asked = live && now.id; resetSkip(); } // never carry a "sure?" over to the next song
  if (bar) {
    if ($('n-art').getAttribute('src') !== coverOf(song)) { $('n-art').classList.remove('none'); $('n-art').src = coverOf(song); }
    text('n-title', song.title);
    text('n-artist', song.artist);
    text('n-singer', `Sung by ${song.singer}`);
  }
  if (live) {
    if ($('toggle').ariaLabel !== (room.playing ? 'Pause' : 'Play')) pop($('toggle').firstElementChild);
    $('toggle').setAttribute('aria-label', room.playing ? 'Pause' : 'Play');
    $('toggle-icon').setAttribute('d', room.playing ? 'M6 4H10V20H6ZM14 4H18V20H14Z' : 'M6 3L21 12L6 21Z');
  }
  text('p-note', notice && `Skipped a song that couldn't be played: ${notice.title}`);
  text('p-lead', now ? 'Paused song' : next ? 'Next song' : '');
  text('p-title', song ? song.title : 'The stage is open');
  $('p-title').classList.toggle('long', (song?.title.length ?? 0) > 24);
  text('p-artist', song?.artist);
  text('p-singer', now ? `Sung by ${now.singer}` : next ? `Sung by ${next.singer}` : 'Scan the code and pick a song.');
  $('play-next').hidden = !song || Boolean(count); // the countdown is on its way already
  $('play-next').textContent = now ? 'Play it from the top' : 'Start now';

  $('party').classList.toggle('editing', editing);
  $('edit').textContent = editing ? 'Done' : 'Edit';
  $('edit').setAttribute('aria-pressed', editing);
  $('end').hidden = !editing;
  $('phone').hidden = !editing;
  if (!editing) unpair();
  const picked = document.activeElement?.closest?.('#queue .moves button');
  const focus = picked && { key: picked.dataset.key, column: [...picked.parentElement.children].indexOf(picked), row: [...$('queue').querySelectorAll('li:not([inert]) .moves')].indexOf(picked.parentElement) };
  const rows = queue.map((item, i) => row(item.id,
    sleeve(item),
    el('div', { className: 'words', title: [item.title, item.artist, item.singer].filter(Boolean).join(', ') }, el('b', {}, item.title),
      editing || !item.artist // who sings matters while arranging, or when it is all there is to say
        ? el('small', {}, [item.singer, item.artist].filter(Boolean).join(' · '))
        : el('span', {}, item.artist)),
    editing ? el('div', { className: 'moves' },
      move(ICONS.up, `Move ${item.title} up`, `${item.id} up`, i === 0, () => send('move', { id: item.id, index: i - 1 })),
      move(ICONS.down, `Move ${item.title} down`, `${item.id} down`, i === queue.length - 1, () => send('move', { id: item.id, index: i + 1 })),
      move(ICONS.remove, `Remove ${item.title}`, `${item.id} remove`, false, async () => { await send('remove', { id: item.id }); removed = item; render(); })
    ) : null
  ));
  if (!queue.length) rows.push(row('empty', el('div', { style: 'font-size:20px' }, 'Scan to add the first song.')));
  settle(rows);
  const about = `${song?.id ?? ''} ${bar}`;
  if (showing !== about) {
    if (showing !== null) appear(...(bar ? $('now').children : []), ...(shown ? [] : $('panel').children));
    fit(); // sized for the countdown, which leaves less room, and kept for the song
    showing = about;
  }
  if (focus) { // stays with its song, or on the one that took its place
    const lists = [...$('queue').querySelectorAll('li:not([inert]) .moves')];
    ($('queue').querySelector(`li:not([inert]) [data-key="${CSS.escape(focus.key)}"]`) ?? lists[Math.min(focus.row, lists.length - 1)]?.children[focus.column] ?? $('edit')).focus();
  }
  const again = back && $('queue').querySelector(`[data-key="${CSS.escape(back)} remove"]`);
  if (again) { back = null; if (document.activeElement === $('edit')) again.focus(); }
  $('undo').hidden = !removed;
  if (removed) $('undo-text').textContent = `Removed ${removed.title}`;
}

function start(song) {
  removed = null;
  if (held) { held = false; report(); }
  count = null;
  const on = lead === song.id; // its video is already playing
  lead = null;
  pending = song.id;
  const sent = room.now ? send('play', { id: song.id }) : send('start', { id: song.id });
  if (on) render();
  else { full(); load(song).catch((error) => say(error.message)); }
  starting = sent.catch(() => { if (playingId === song.id) stop(); }).then(() => {
    pending = null;
    render();
    if (on && room.now?.id === song.id && room.playing && player?.getPlayerState?.() === window.YT.PlayerState.PAUSED) quiet(send('pause', { id: song.id }));
  });
}
$('play-next').onclick = () => {
  const song = room.now ?? room.queue.find((item) => item.id === room.nextId);
  if (!song) return;
  started = true;
  try { audio ??= new AudioContext(); quiet(audio.resume()); } catch { /* no beeps, then */ } // sound needs a click first
  if (!room.now) return hold(false); // every song gets the countdown, the first one too
  start(song);
  report();
};
$('n-art').onerror = () => $('n-art').classList.add('none');
const hold = (on) => { held = on; count = null; render(); report(); };
$('wait').onclick = () => hold(true);

const coverOf = (song) => coverFor(host.code, song);
const sleeve = (song) => el('img', { className: 'art', src: coverOf(song), alt: '', onerror: (event) => event.target.classList.add('none') });

let audio;
/** The beep of a film's countdown leader: a clean 1000 Hz tone, cut short. */
function beep() {
  if (audio?.state !== 'running') return;
  const at = audio.currentTime;
  const tone = new OscillatorNode(audio, { frequency: 1000 });
  const volume = new GainNode(audio, { gain: 0 });
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(.2, at + .004); // the tiny ramps keep it from clicking
  volume.gain.setValueAtTime(.2, at + .08);
  volume.gain.linearRampToValueAtTime(0, at + .086);
  tone.connect(volume).connect(audio.destination);
  tone.start(at);
  tone.stop(at + .09);
}

/** Between songs: counts down for the next singer, and starts over if someone else is next. */
function countdown(next) {
  if (!started || held || pending || room.now || !next) count = null;
  else if (count?.id !== next.id) count = { id: next.id, until: Date.now() + COUNTDOWN * 1000 };
  for (const id of ['n-count', 'wait']) $(id).hidden = !count;
  if (!count) $('n-count').textContent = '';
  else {
    const left = Math.max(1, Math.ceil((count.until - Date.now()) / 1000));
    const words = `Starts in ${left}`;
    if ($('n-count').textContent !== words) {
      pop($('n-count'));
      if (left <= BEEPS && left > 1) beep(); // the last second is silent, like on a film set before "action"
    }
    $('n-count').textContent = words;
  }
}
setInterval(() => {
  if (!count) return;
  const next = room.queue.find((item) => item.id === room.nextId);
  if (next && next.id === count.id && Date.now() >= count.until) start(next);
  else {
    countdown(next);
    if (count && !lead && Date.now() >= count.until - LEAD * 1000) early(next);
  }
}, 40); // often enough for the beeps to sound even
setInterval(() => {
  if (!fade || !playerReady) return;
  const part = (Date.now() - fade.from) / (fade.until - fade.from);
  if (part >= 1) full();
  else player.setVolume(Math.round(fade.volume * part ** 2)); // squared, because ears hear the first steps most
}, 60);
/** How far along the song is. YouTube only tells when asked. */
let measured = null; // the song the bar was last about
setInterval(() => {
  const live = playerReady && room?.now?.id === playingId && playingId;
  if (!live) return;
  if (measured !== live) { measured = live; $('played').style.transform = 'scaleX(0)'; return; }
  const length = player.getDuration?.() || 0;
  $('played').style.transform = `scaleX(${length ? Math.min(1, player.getCurrentTime() / length) : 0})`;
}, 250);
$('toggle').onclick = () => { if (playerReady) room.playing ? player.pauseVideo() : player.playVideo(); };

/* The host's phone. It asks through the server, and this window, which has the player, does it. */

let cueSeen;
let heard = false; // the first news may carry an old request, which must not be repeated after a refresh
// Kept for this tab, so a refresh is known to be the same window.
const screen = sessionStorage.getItem('pp-screen') ?? Math.random().toString(36).slice(2);
sessionStorage.setItem('pp-screen', screen);
let claiming = 0; // reports on their way
function report() {
  const known = room?.screen;
  if (known?.id === screen && known.started === started && known.held === held) return;
  claiming++;
  quiet(send('screen', { screen, started, held }).finally(() => { claiming--; }));
}
/** Songs play in one window. When someone starts them in another, this one stops. */
function share() {
  if (!started || claiming) return;
  if (!room.screen?.started || room.screen.id === screen) return report();
  started = false;
  held = false;
  stop();
  render();
  say('The party is now playing in another window.', 20000);
}
function hear(view) {
  const first = !heard;
  heard = true;
  if (room && view.rev < room.rev) return;
  const cue = view.cue;
  room = latestOf(room, view);
  render();
  if (first) report(); else share();
  if (!first && cue?.id === cueSeen) return;
  cueSeen = cue?.id;
  if (first || !cue) return;
  if (cue.type === 'paired') { unpair(); return say('Your phone is connected.'); }
  if (!started) return; // another window has the player
  if (cue.type === 'hold') return hold(true);
  if (cue.type === 'go' || cue.type === 'resume') return held && hold(false);
  const live = room.now && room.now.id === playingId;
  if (!live || room.now.id !== cue.song || !playerReady) return;
  if (cue.type === 'pause') player.pauseVideo();
  if (cue.type === 'play') player.playVideo();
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

/* Editing */

/** Makes long song titles smaller, so they stay on one line. Only a very long one is cut off. */
function fit() {
  for (const title of [$('p-title'), $('n-title')]) {
    title.style.fontSize = '';
    const share = title.clientWidth / title.scrollWidth; // not a number while hidden
    if (share < 1) title.style.fontSize = `${parseFloat(getComputedStyle(title).fontSize) * Math.max(.6, share * .98)}px`;
  }
}
addEventListener('resize', fit);
document.fonts.ready.then(fit);
let closing = null;
$('edit').onclick = () => {
  if (closing) { // changed their mind: keep editing
    clearTimeout(closing);
    closing = null;
    return $('party').classList.remove('closing');
  }
  const flip = () => {
    closing = null;
    $('party').classList.remove('closing');
    editing = !editing;
    removed = null;
    render();
  };
  if (!editing) return flip();
  // The buttons fade first, then the video takes its room back.
  $('party').classList.add('closing');
  closing = setTimeout(flip, 140);
};
$('undo-button').onclick = () => {
  const { id } = removed;
  removed = null;
  back = id;
  quiet(send('undo', { id }));
  $('edit').focus(); // the button goes away. The selection moves on to the song once it is back
  render();
};
const resetSkip = confirmed($('finish'), () => room.now && quiet(send('finish', { id: room.now.id })));
confirmed($('end'), () => api(`rooms/${host.code}/end`, { token: host.hostToken, body: {} }).then(leave, (error) => {
  if (error.status === 404) leave(); else say(error.message);
}));
let leaving = null;
/** The party is over, here or from the host's phone. Shows what was sung, if anything was. */
const leave = () => { leaving ??= wrap().then((shown) => shown || location.reload()); };
$('again').onclick = () => location.reload();

async function wrap() {
  const { code } = host;
  store.drop('pp-host');
  started = false;
  count = null;
  stop();
  const recap = await recapOf(code);
  if (!recap) return false;
  room = null;
  paint(null);
  dock(null);
  $('toast').hidden = true;
  $('intro')?.remove();
  text('w-name', recap.name);
  $('w-count').textContent = `${recap.songs.length} ${recap.songs.length === 1 ? 'song' : 'songs'} tonight. Thanks for singing!`;
  $('w-list').replaceChildren(...recap.songs.map((song) => el('li', {},
    el('img', { className: 'art', src: coverFor(code, song), alt: '', onerror: (event) => event.target.classList.add('none') }),
    el('div', { className: 'words' }, el('b', {}, song.title), song.artist ? el('span', {}, song.artist) : null, el('small', {}, song.singer)))));
  $('start').hidden = true;
  $('party').hidden = true;
  $('wrap').hidden = false;
  appear(...$('wrap').children);
  roll($('w-list'));
  return true;
}

/** Rolls slowly through a list too long for the screen, like credits, until someone scrolls it. */
function roll(list) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const SPEED = 30; // pixels a second
  let rest = performance.now() + 4000;
  let last = 0;
  let at = 0; // finer than what the page scrolls by, so the pace stays even
  let rolling = true;
  const step = (now) => {
    if (!rolling) return;
    requestAnimationFrame(step);
    const passed = Math.min(100, now - last);
    last = now;
    const end = list.scrollHeight - list.clientHeight;
    if (now < rest || end <= 0) return;
    if (at >= end) { at = 0; list.scrollTo({ top: 0, behavior: 'smooth' }); rest = now + 6000; return; }
    at = Math.min(end, at + SPEED * passed / 1000);
    list.scrollTop = at;
    if (at >= end) rest = now + 5000;
  };
  requestAnimationFrame(step);
  for (const type of ['wheel', 'pointerdown', 'keydown']) addEventListener(type, () => { rolling = false; }, { once: true });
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

/** A short opener over the party screen, ending with the name in its corner. A click or a key hurries it along. */
function celebrate(name) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Its own address, so the logo plays from the beginning.
  const logo = el('img', { src: `/logo.svg?${Date.now()}`, alt: '' });
  const intro = el('div', { id: 'intro' }, el('div', { className: 'stage' }), logo, name ? el('p', {}, name) : null);
  const done = () => {
    clearTimeout(timer);
    for (const act of [settle, done]) removeEventListener('keydown', act);
    intro.remove();
    $('party').classList.remove('opening');
  };
  const settle = () => {
    clearTimeout(timer);
    intro.onclick = done;
    removeEventListener('keydown', settle);
    addEventListener('keydown', done);
    const from = logo.getBoundingClientRect();
    const to = $('mark').getBoundingClientRect();
    // Line the letters up: mark.svg is only the letters, while logo.svg has room around them.
    const scale = to.width / (from.width * LOGO_NAME);
    const x = to.right - from.left - from.width * (1 - LOGO_EDGE) * scale;
    const y = to.top - from.top - from.height * LOGO_TOP * scale;
    intro.classList.add('leaving');
    logo.animate({ transform: ['none', `translate(${x}px, ${y}px) scale(${scale})`] }, { duration: 900, easing: 'cubic-bezier(.5, 0, .1, 1)', fill: 'forwards' }).finished.then(done, () => {});
  };
  let timer = setTimeout(settle, 3200);
  intro.onclick = settle; // the first click sends the name home early, the second ends it
  addEventListener('keydown', settle);
  $('party').classList.add('opening');
  document.body.append(intro);
}

async function open() {
  const info = await api(`rooms/${host.code}/host`, { token: host.hostToken });
  const { joinUrl } = info;
  $('room-code').textContent = host.code;
  $('address').textContent = new URL(joinUrl).host;
  $('qr').src = `/api/rooms/${host.code}/qr.svg`;
  $('start').hidden = true;
  $('party').hidden = false;
  dock($('scan')); // a message from before the party may still be up
  if (/^\d+\.\d+\.\d+\.\d+$/.test(location.hostname) && location.hostname !== '127.0.0.1') {
    say(`Songs may not play on this address. On the party computer, open http://localhost:${location.port || 80}/host instead.`, 20000);
  }
  follow(host.code, hear, leave, `?screen=${screen}`);
}

/** Keeps trying after a dropped connection. Offering a new party here would lose the key to this one. */
async function enter() {
  let waited = false;
  for (;;) {
    try { await open(); if (waited) $('toast').hidden = true; return true; } catch (error) {
      if (error.status === 403 || error.status === 404) {
        if (error.status === 404 && await wrap()) return false;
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

// A free Render server sleeps after 15 minutes without a new request, and the open connections don't count.
setInterval(() => { if (host?.code) quiet(fetch('/healthz')); }, 5 * 60 * 1000);

if (navigator.userAgent.includes('PitchPleaseTV')) import('./tv.js').then((tv) => tv.start());
if (host?.code) enter(); else $('start').hidden = false;

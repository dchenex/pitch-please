// The host's phone. Songs are moved and skipped on the server; anything about the player is
// asked of the big screen, which is the only place a video plays.
import { $, api, appear, confirmed, coverFor, el, follow, glide, ICONS, iconButton, latestOf, recapOf, store, sung } from './common.js';

let host = store.get('pp-remote');
let room = null;
let removed = null;
let about = null; // the song the card is showing

const send = (action, extra = {}) => api(`rooms/${host.code}/host`, { token: host.hostToken, body: { action, ...extra } })
  .then((view) => { room = latestOf(room, view); render(); }, (error) => { say(error.message); throw error; });
const quiet = (promise) => promise.catch(() => {});
const cue = (type) => quiet(send('cue', { type, id: about }));

function say(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(say.timer);
  say.timer = setTimeout(() => { $('toast').hidden = true; }, 6000);
}

function off(message) {
  $('on').hidden = true;
  $('off').hidden = false;
  $('off-text').textContent = message;
}

function text(id, value) {
  $(id).textContent = value ?? '';
  $(id).hidden = !value;
}

const coverOf = (song) => coverFor(host.code, song);
const noArt = (event) => event.target.classList.add('none');
$('art').onerror = noArt;

function render() {
  if (!room) return;
  const { now, queue, screen } = room;
  const settle = glide($('queue'));
  const song = now ?? queue.find((item) => item.id === room.nextId);
  if (about !== (song?.id ?? null)) {
    appear($('card').querySelector('.playing'));
    about = song?.id ?? null;
    resetSkip();
  }
  $('where').textContent = [room.name, `Room\u00a0${room.code}`].filter(Boolean).join('\n');
  $('sing').href = `/${room.code}`;
  text('lead', now ? (room.playing ? 'Singing now' : 'Paused') : song ? 'Next song' : '');
  text('title', song ? song.title : 'The stage is open');
  text('artist', song?.artist);
  text('singer', song && `Sung by ${song.singer}`);
  $('art').hidden = !song;
  if (song && $('art').getAttribute('src') !== coverOf(song)) { $('art').classList.remove('none'); $('art').src = coverOf(song); }
  $('live').hidden = !now;
  $('toggle').textContent = room.playing ? 'Pause' : 'Play';
  $('toggle').disabled = !screen?.started;
  $('between').hidden = Boolean(now) || !song || !screen?.started;
  $('go').hidden = !screen?.held; // it starts the countdown, so it is only there while none is running
  $('hold').hidden = Boolean(screen?.held);
  text('hint', song && !screen?.started && `Press "${now ? 'Play it from the top' : 'Start now'}" on the big screen once. After that you can run everything from here.`);

  $('next-title').hidden = !queue.length;
  const focus = document.activeElement?.dataset?.key;
  const move = (path, name, disabled, work) => iconButton(path, name, disabled, () => quiet(work()));
  const rows = queue.map((item, i) => el('li', {},
    el('img', { className: 'art', src: coverOf(item), alt: '', onerror: noArt }),
    el('div', { className: 'words' }, el('b', {}, item.title), el('small', {}, item.singer)),
    el('div', { className: 'moves' },
      move(ICONS.up, `Move ${item.title} up`, i === 0, () => send('move', { id: item.id, index: i - 1 })),
      move(ICONS.down, `Move ${item.title} down`, i === queue.length - 1, () => send('move', { id: item.id, index: i + 1 })),
      move(ICONS.remove, `Remove ${item.title}`, false, async () => { await send('remove', { id: item.id }); removed = item; render(); }))
  ));
  rows.forEach((row, i) => { row.dataset.id = queue[i].id; });
  settle(rows);
  sung(room.history, coverOf);
  if (focus) document.querySelector(`[data-key="${CSS.escape(focus)}"]:not(:disabled)`)?.focus();
  $('undo').hidden = !removed;
  if (removed) $('undo-text').textContent = `Removed ${removed.title}`;
}

$('toggle').onclick = () => cue(room.playing ? 'pause' : 'play');
$('go').onclick = () => cue('go');
$('hold').onclick = () => cue('hold');
$('undo-button').onclick = () => { const { id } = removed; removed = null; quiet(send('undo', { id })); render(); };
const resetSkip = confirmed($('finish'), () => quiet(send('finish', { id: about })));
confirmed($('end'), () => api(`rooms/${host.code}/end`, { token: host.hostToken, body: {} }).then(over, (error) => {
  if (error.status === 404) over(); else say(error.message);
}));

function over() {
  store.drop('pp-remote');
  off('That party has ended. Thanks for hosting!');
  $('recap').href = `/${host.code}`;
  recapOf(host.code).then((recap) => { $('recap').hidden = !recap; });
}

async function open() {
  const [code, key] = location.hash.slice(1).split('.');
  if (key) {
    try {
      host = await api(`rooms/${code}/claim`, { body: { key } });
      store.set('pp-remote', host);
      history.replaceState(null, '', '/remote');
    } catch (error) {
      // Opening the same link again on the phone that used it is fine.
      if (host?.code !== code) return off(error.message);
    }
  }
  if (!host) return off('On the big screen, press Edit, then "Use my phone", and scan the code.');
  for (;;) {
    try { await api(`rooms/${host.code}/host`, { token: host.hostToken }); break; } catch (error) {
      if (error.status === 403 || error.status === 404) return over();
      say("Can't reach your party. Trying again…");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  $('off').hidden = true;
  $('on').hidden = false;
  follow(host.code, (view) => { room = latestOf(room, view); render(); }, over);
}
open();
// Scanning another code may only change the end of the address, which doesn't load the page again.
addEventListener('hashchange', () => { if (location.hash.includes('.')) location.reload(); });

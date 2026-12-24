// The host's phone. Songs are moved and skipped on the server; anything about the player is
// asked of the big screen, which is the only place a video plays.
import { $, api, confirmed, el, follow, ICONS, iconButton, latestOf, store } from './common.js';

let host = store.get('pp-remote');
let room = null;
let canSearch = false;
let removed = null;
let about = null; // the song the card is showing
let more = false; // the choices for a video that won't play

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

const coverOf = (song) => `/api/cover/${host.code}/${song.id}?v=${song.videoId}`;
const noArt = (event) => event.target.classList.add('none');
$('art').onerror = noArt;

function render() {
  if (!room) return;
  const { now, queue, screen } = room;
  const song = now ?? queue.find((item) => item.id === room.nextId);
  if (about !== (song?.id ?? null)) { about = song?.id ?? null; more = false; resetSkip(); }
  $('where').textContent = [room.name, `Room ${room.code}`].filter(Boolean).join(' · ');
  $('sing').href = `/${room.code}`;
  text('lead', now ? (room.playing ? 'Singing now' : 'Paused') : song ? 'Next song' : '');
  text('title', song ? song.title : 'The stage is open');
  text('artist', song?.artist);
  text('singer', song && `Sung by ${song.singer}`);
  $('art').hidden = !song;
  if (song && $('art').getAttribute('src') !== coverOf(song)) { $('art').classList.remove('none'); $('art').src = coverOf(song); }
  $('live').hidden = !now;
  $('toggle').textContent = room.playing ? 'Pause' : 'Play';
  $('bad').hidden = !now || more;
  $('bad-more').hidden = !now || !more;
  $('find').hidden = !canSearch;
  $('singer-picks').textContent = now ? `Let ${now.singer} pick another` : '';
  $('between').hidden = Boolean(now) || !song || !screen?.started;
  $('hold').textContent = screen?.held ? 'Resume' : 'Wait';
  text('hint', song && !now && !screen?.started && 'Press "Start the song" on the big screen once. After that you can run everything from here.');

  $('next-title').hidden = !queue.length;
  const focus = document.activeElement?.dataset?.key;
  const move = (path, name, disabled, work) => iconButton(path, name, disabled, () => quiet(work()));
  $('queue').replaceChildren(...queue.map((item, i) => el('li', {},
    el('img', { className: 'art', src: coverOf(item), alt: '', onerror: noArt }),
    el('div', { className: 'words' }, el('b', {}, item.title), el('small', {}, item.blocked ? `${item.singer}, picking another video` : item.singer)),
    el('div', { className: 'moves' },
      move(ICONS.up, `Move ${item.title} up`, i === 0, () => send('move', { id: item.id, index: i - 1 })),
      move(ICONS.down, `Move ${item.title} down`, i === queue.length - 1, () => send('move', { id: item.id, index: i + 1 })),
      move(ICONS.remove, `Remove ${item.title}`, false, async () => { await send('remove', { id: item.id }); removed = item; render(); }))
  )));
  if (focus) document.querySelector(`[data-key="${CSS.escape(focus)}"]:not(:disabled)`)?.focus();
  $('undo').hidden = !removed;
  if (removed) $('undo-text').textContent = `Removed ${removed.title}`;
}

$('toggle').onclick = () => cue(room.playing ? 'pause' : 'play');
$('go').onclick = () => cue('go');
$('hold').onclick = () => cue(room.screen?.held ? 'resume' : 'hold');
$('bad').onclick = () => { more = true; render(); };
$('find').onclick = () => { more = false; cue('find'); say('Looking for another version. Watch the big screen.'); };
$('singer-picks').onclick = () => quiet(send('blocked', { id: about }));
$('undo-button').onclick = () => { const { id } = removed; removed = null; quiet(send('undo', { id })); render(); };
const resetSkip = confirmed($('finish'), () => quiet(send('finish', { id: about })));
confirmed($('end'), () => api(`rooms/${host.code}/end`, { token: host.hostToken, body: {} }).then(over, (error) => {
  if (error.status === 404) over(); else say(error.message);
}));

function over() {
  store.drop('pp-remote');
  off('That party has ended. Thanks for hosting!');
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
    try { ({ canSearch } = await api(`rooms/${host.code}/host`, { token: host.hostToken })); break; } catch (error) {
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

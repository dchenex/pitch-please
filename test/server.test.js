import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get } from 'node:http';
import test, { after, before } from 'node:test';
import { createApp } from '../lib/app.js';
import { Covers } from '../lib/covers.js';
import { Library } from '../lib/library.js';
import { Rooms } from '../lib/rooms.js';
import { YouTube } from '../lib/youtube.js';
import { fakeYouTube } from './fake-youtube.js';

let server, base;
before(async () => {
  const youtube = new YouTube({ key: 'k', fetch: fakeYouTube().fetch });
  server = createApp({ rooms: new Rooms(), youtube, library: new Library({ youtube, channels: ['good'] }), covers: new Covers({ fetch: async () => { throw new Error('offline'); } }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const call = async (path, { token, body, type = 'application/json' } = {}) => {
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': type }) }, body: body && JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => null), response };
};

test('a guest joins, picks a song, and the host plays it, live on every screen', async () => {
  const { data: host } = await call('/api/rooms', { body: { name: 'NYE' } });
  const room = `/api/rooms/${host.code}`;
  const stream = await fetch(`${base}${room}/events`);
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.match((await reader.read()).value, /"name":"NYE"/);
  const { data: guest } = await call(`${room}/join`, { body: { name: 'Ana' } });
  await reader.read();
  const { data: found } = await call(`${room}/search?q=brightside`, { token: guest.token });
  const { data: view } = await call(`${room}/song`, { token: guest.token, body: found.songs[0] });
  assert.equal(view.queue[0].title, 'Mr. Brightside');
  assert.match((await reader.read()).value, /Mr\. Brightside/);
  const started = await call(`${room}/host`, { token: host.hostToken, body: { action: 'start', id: view.nextId } });
  assert.equal(started.data.now.singer, 'Ana');
  await reader.cancel();
});

test('refuses strangers, bad codes, other sites and huge requests', async () => {
  const { data: host } = await call('/api/rooms', { body: {} });
  const room = `/api/rooms/${host.code}`;
  assert.equal((await call(`${room}/host`, { body: { action: 'finish' } })).status, 403);
  assert.equal((await call(`${room}/search?q=hello`)).status, 401);
  assert.equal((await call(`${room}/song`, { token: 'x', body: { videoId: 'ccccccccccc' } })).status, 401);
  assert.equal((await call('/api/rooms/AAAA')).status, 404);
  assert.equal((await call('/api/rooms', { body: {}, type: 'text/plain' })).status, 415);
  assert.equal((await call('/api/rooms', { body: { name: 'x'.repeat(20000) } })).status, 413);
  assert.equal((await call('/server.js')).status, 404);
  assert.equal((await call('/../package.json')).status, 404);
});

test('serves the pages, a QR code, and what the YouTube player needs', async () => {
  const { data: host } = await call('/api/rooms', { body: {} });
  for (const path of ['/', '/host', `/${host.code}`, '/app.css', '/guest.js', '/host.js', '/common.js', '/color.js', '/icon.svg', '/logo.svg', '/mark.svg', '/remote', '/remote.js', '/tv.js', '/player', '/player.js', '/api/player']) assert.equal((await call(path)).status, 200, path);
  const { response } = await call('/host');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match((await call(`/api/rooms/${host.code}/qr.svg`)).response.headers.get('content-type'), /svg/);
  assert.equal((await call('/api/thumb/ccccccccccc')).status, 200);
});

test('hands out the TV app, and gives a TV a page of its own width', async () => {
  for (const path of ['/tv', '/tv.apk']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  }
  const page = async (agent) => (await fetch(`${base}/host`, { headers: { 'user-agent': agent } })).text();
  assert.match(await page('Chrome PitchPleaseTV/1.0'), /content="width=1280"/);
  assert.match(await page('Chrome'), /content="width=device-width, initial-scale=1"/);
});

test('behind Render, every guest has limits of their own', async () => {
  const youtube = new YouTube({ key: 'k', fetch: fakeYouTube().fetch });
  const online = createApp({ rooms: new Rooms(), youtube, library: new Library({ youtube, channels: ['good'] }), publicUrl: 'https://party.onrender.com' });
  online.listen(0, '127.0.0.1');
  await once(online, 'listening');
  const create = async (ip) => {
    const response = await fetch(`http://127.0.0.1:${online.address().port}/api/rooms`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-forwarded-for': `${ip}, 10.0.0.1`, 'cf-connecting-ip': ip } });
    return { status: response.status, data: await response.json() };
  };
  let made;
  for (let i = 0; i < 30; i++) made = await create('1.1.1.1');
  assert.equal(made.status, 201);
  assert.equal((await create('1.1.1.1')).status, 429);
  assert.equal((await create('2.2.2.2')).status, 201);
  const { data: host } = made;
  const info = await fetch(`http://127.0.0.1:${online.address().port}/api/rooms/${host.code}/host`, { headers: { authorization: `Bearer ${host.hostToken}` } });
  assert.equal((await info.json()).joinUrl, `https://party.onrender.com/${host.code}`);
  online.closeAllConnections();
  online.close();
});

test('files travel small, and only once while they stay the same', async () => {
  const { response } = await call('/guest.js');
  assert.equal(response.headers.get('content-encoding'), 'gzip');
  const again = await fetch(`${base}/guest.js`, { headers: { 'if-none-match': response.headers.get('etag') } });
  assert.equal(again.status, 304);
  const plain = await new Promise((resolve) => { get(`${base}/guest.js`, (answer) => { answer.resume(); resolve(answer.headers); }); });
  assert.equal(plain['content-encoding'], undefined);
});

test('a phone becomes the host remote once, and ends the party for everyone', async () => {
  const { data: host } = await call('/api/rooms', { body: {} });
  const room = `/api/rooms/${host.code}`;
  assert.equal((await call(`${room}/pair`, { body: {} })).status, 403);
  const { data: pair } = await call(`${room}/pair`, { token: host.hostToken, body: {} });
  const key = pair.link.split('.').at(-1);
  assert.match(pair.svg, /<svg/);
  assert.equal((await call(`${room}/claim`, { body: { key } })).data.hostToken, host.hostToken);
  assert.equal((await call(`${room}/claim`, { body: { key } })).status, 403);
  assert.equal((await call(`${room}/end`, { body: {} })).status, 403);
  assert.equal((await call(`${room}/end`, { token: host.hostToken, body: {} })).data.ended, true);
  assert.equal((await call(room)).status, 404);
  assert.equal((await call(`${room}/recap`)).status, 404); // nobody sang
});

test('a guest browses, pastes a link, and looks after their own songs', async () => {
  const { data: host } = await call('/api/rooms', { body: {} });
  const room = `/api/rooms/${host.code}`;
  const { data: { token, id } } = await call(`${room}/join`, { body: { name: 'Ana' } });
  assert.equal((await call(`${room}/me`, { token })).data.id, id);
  const { data: lists } = await call(`${room}/playlists`, { token });
  assert.ok((await call(`${room}/playlists?id=${lists[0].id}`, { token })).data.length >= 3);
  assert.equal((await call(`${room}/playlists?id=nope`, { token })).status, 404);
  assert.equal((await call(`${room}/instant?q=jolene`, { token })).data[0].title, 'Jolene');
  assert.equal((await call(`${room}/names?title=Jolene&artist=Dolly`, { token })).data.title, 'Jolene');
  assert.equal((await call(`${room}/lookup?link=youtu.be/aaaaaaaaaa4`, { token })).data.artist, 'Dolly Parton');
  assert.equal((await call(`${room}/song`, { token, body: { videoId: 'no' } })).status, 400);
  let view;
  for (const n of [1, 2, 3, 4]) ({ data: view } = await call(`${room}/song`, { token, body: { videoId: `aaaaaaaaaa${n}`, title: `Song ${n}`, artist: 'A' } }));
  ({ data: view } = await call(`${room}/song`, { token, body: { videoId: 'ccccccccccc', title: 'Song 5', artist: 'A' } }));
  const listed = view.lists.map((song) => song.id);
  assert.equal(listed.length, 2);
  ({ data: view } = await call(`${room}/arrange`, { token, body: { id: listed[1], index: 0 } }));
  assert.equal(view.lists[0].id, listed[1]);
  assert.equal((await call(`/api/cover/${host.code}/${view.queue[0].id}`)).status, 200); // no album cover, so the video's own picture
  assert.equal((await call(`/api/cover/${host.code}/nope`)).status, 404);
  assert.equal((await call(`/api/cover/${host.code}?title=Jolene&artist=Dolly`)).status, 404);
  await call(`${room}/unplayable`, { token, body: { videoId: 'aaaaaaaaaa4' } });
  assert.equal((await call(`${room}/lookup?link=youtu.be/aaaaaaaaaa4`, { token })).status, 422);
  await call(`${room}/host`, { token: host.hostToken, body: { action: 'start', id: view.queue[0].id } });
  const sung = view.queue[0];
  ({ data: view } = await call(`${room}/leave`, { token, body: {} }));
  assert.equal(view.queue.length + view.lists.length, 0);
  await call(`${room}/end`, { token: host.hostToken, body: {} });
  assert.deepEqual((await call(`${room}/recap`)).data.songs.map((song) => song.title), [sung.title]);
  assert.equal((await call(`/api/cover/${host.code}/${sung.id}`)).status, 200);
});

test('phones get the list of sung songs only when it grew', async () => {
  const { data: host } = await call('/api/rooms', { body: {} });
  const room = `/api/rooms/${host.code}`;
  const { data: { token } } = await call(`${room}/join`, { body: { name: 'Ana' } });
  const reader = (await fetch(`${base}${room}/events`)).body.pipeThrough(new TextDecoderStream()).getReader();
  const news = async () => JSON.parse((await reader.read()).value.slice(6));
  const act = (action, id) => call(`${room}/host`, { token: host.hostToken, body: { action, id } });
  assert.deepEqual((await news()).history, []);
  const { data: view } = await call(`${room}/song`, { token, body: { videoId: 'aaaaaaaaaa1', title: 'One', artist: 'A' } });
  assert.ok(!('history' in await news()));
  await act('start', view.nextId);
  await news();
  await act('finish', view.nextId);
  assert.equal((await news()).history[0].title, 'One');
  for (const action of ['finish', 'blocked', 'pause']) assert.equal((await act(action)).status, 200); // nothing is on, so nothing happens
  await reader.cancel();
});

test('the fonts come from the party itself', async () => {
  const { response } = await call('/fonts/figtree.woff2');
  assert.equal(response.headers.get('content-type'), 'font/woff2');
  assert.match(response.headers.get('cache-control'), /max-age/);
  for (const path of ['/', '/host', '/remote', '/app.css']) assert.doesNotMatch(await (await fetch(base + path)).text(), /fonts\.g/);
});

test('odd addresses get a plain answer', async () => {
  const ask = (path) => new Promise((resolve, reject) => { get({ host: '127.0.0.1', port: server.address().port, path }, (answer) => { answer.resume(); resolve(answer.statusCode); }).on('error', reject); });
  assert.deepEqual(await Promise.all(['//', '/%', '/%2e%2e/server.js', '/api/nothing'].map(ask)), [400, 404, 404, 404]);
});

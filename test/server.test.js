import assert from 'node:assert/strict';
import { once } from 'node:events';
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

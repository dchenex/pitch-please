import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { after, before } from 'node:test';
import { createApp } from '../lib/app.js';
import { Library } from '../lib/library.js';
import { Rooms } from '../lib/rooms.js';
import { YouTube } from '../lib/youtube.js';
import { fakeYouTube } from './fake-youtube.js';

let server, base;
before(async () => {
  const youtube = new YouTube({ key: 'k', fetch: fakeYouTube().fetch });
  server = createApp({ rooms: new Rooms(), youtube, library: new Library({ youtube, channels: ['good'] }) });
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
  assert.equal((await call(`${room}/search?q=queen`, { token: host.hostToken })).data.songs.length, 3);
  const swap = { action: 'replace', id: view.nextId };
  assert.equal((await call(`${room}/host`, { token: host.hostToken, body: { ...swap, videoId: 'nope' } })).status, 400);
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
  for (const path of ['/', '/host', `/${host.code}`, '/app.css', '/guest.js', '/host.js', '/common.js', '/color.js', '/icon.svg', '/logo.svg', '/mark.svg', '/remote', '/remote.js']) assert.equal((await call(path)).status, 200, path);
  const { response } = await call('/host');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match((await call(`/api/rooms/${host.code}/qr.svg`)).response.headers.get('content-type'), /svg/);
  assert.equal((await call('/api/thumb/ccccccccccc')).status, 200);
});

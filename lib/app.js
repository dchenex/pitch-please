import { Covers } from './covers.js';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { hostname, networkInterfaces } from 'node:os';
import QRCode from 'qrcode';
import { fillLine } from './demo.js';
import { AppError } from './rooms.js';
import { isVideoId } from './youtube.js';

const PUBLIC = new URL('../public/', import.meta.url);
const FILES = {
  '/app.css': 'text/css', '/guest.js': 'text/javascript', '/host.js': 'text/javascript', '/remote.js': 'text/javascript', '/player.js': 'text/javascript',
  '/common.js': 'text/javascript', '/color.js': 'text/javascript', '/icon.svg': 'image/svg+xml', '/logo.svg': 'image/svg+xml', '/mark.svg': 'image/svg+xml',
  '/tv.js': 'text/javascript', '/fonts/figtree.woff2': 'font/woff2', '/fonts/figtree-ext.woff2': 'font/woff2', '/fonts/righteous.woff2': 'font/woff2', '/fonts/righteous-ext.woff2': 'font/woff2'
};
const FRAMES = "frame-src 'self' https://www.youtube.com";
const HEADERS = {
  'x-content-type-options': 'nosniff',
  // YouTube's player refuses to run when it can't see which site it is on.
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'picture-in-picture=()', // no pop-out button on videos
  'content-security-policy':
    "default-src 'self'; script-src 'self' https://www.youtube.com; " + FRAMES + '; ' +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' https://i.ytimg.com; frame-ancestors 'none'; base-uri 'none'"
};

/** The country a party is in, as two letters: from the web host when it says, or else from the host's browser language. */
export const countryOf = ({ headers }) => [headers['cf-ipcountry'], headers['accept-language']?.match(/^[a-z]+(?:-[a-z]{4})?-([a-z]{2})\b/i)?.[1]]
  .map((value) => value?.toUpperCase()).find((value) => /^[A-Z]{2}$/.test(value ?? '') && value !== 'XX') ?? '';

export function wifiAddress(interfaces = networkInterfaces()) {
  const all = Object.entries(interfaces)
    .flatMap(([name, list]) => (list ?? []).map((item) => ({ name, ...item })))
    .filter((item) => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.'));
  const rank = (item) => (/^(utun|tun|tap|docker|br-|veth|vmnet|bridge|vEthernet)/i.test(item.name) ? 2 : /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(item.address) ? 0 : 1);
  return all.sort((a, b) => rank(a) - rank(b))[0]?.address ?? null;
}

/** The name phones on the same Wi-Fi can use for this computer, such as my-mac.local. */
export function computerName({ platform = process.platform, run = execFileSync, host = hostname } = {}) {
  let name = host().split('.')[0];
  if (platform === 'darwin') try { name = String(run('scutil', ['--get', 'LocalHostName'])).trim(); } catch { /* the plain name will do */ }
  return /^[a-z\d-]+$/i.test(name) && name !== 'localhost' ? `${name.toLowerCase()}.local` : null;
}

const MAX_BACKLOG = 1000000; // bytes waiting for a phone that doesn't take them
const zipped = new Map(); // the app's own files, compressed once each
function zip(data, tag) {
  if (!tag) return gzipSync(data);
  if (!zipped.has(tag)) {
    if (zipped.size > 50) zipped.clear();
    zipped.set(tag, gzipSync(data, { level: 9 }));
  }
  return zipped.get(tag);
}

export function createApp({ rooms, youtube, library, covers = new Covers(), publicUrl = '', localName = null, demo = false }) {
  const limits = new Map();
  const limit = (key, max, ms, message) => {
    const now = Date.now();
    if (limits.size > 5000) for (const [k, hits] of limits) if (now - hits.at(-1) > 3600000) limits.delete(k);
    const hits = (limits.get(key) ?? []).filter((at) => now - at < ms);
    if (hits.length >= max) throw new AppError(429, message);
    hits.push(now);
    limits.set(key, hits);
  };

  const baseUrl = (req) => {
    if (publicUrl) return publicUrl.replace(/\/+$/, '');
    const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : 'localhost';
    const url = new URL(`http://${host}`);
    if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      const address = wifiAddress();
      if (address) url.hostname = address;
    } else if (req.headers['x-forwarded-proto'] === 'https') url.protocol = 'https:';
    return url.origin;
  };

  const send = (res, status, body, type = 'application/json', extra = {}) => {
    let data = type === 'application/json' ? JSON.stringify(body) : body;
    const headers = { ...HEADERS, 'content-type': /^(text\/|application\/json)/.test(type) ? `${type}; charset=utf-8` : type, 'cache-control': 'no-store', ...extra };
    if (/^text\/|json|svg/.test(type) && data.length > 1000) {
      headers.vary = 'accept-encoding';
      if (/\bgzip\b/.test(res.req.headers['accept-encoding'])) {
        data = zip(data, extra.etag);
        headers['content-encoding'] = 'gzip';
      }
    }
    res.writeHead(status, headers);
    res.end(data);
  };
  const page = async (res, name, policy = HEADERS['content-security-policy']) =>
    send(res, 200, await readFile(new URL(name, PUBLIC)), 'text/html', { 'content-security-policy': policy });
  // YouTube refuses most videos on pages whose address is a bare number, which is how guests reach a home computer.
  // The preview player is therefore framed from the same server under this computer's name.
  const playerAt = (req) => {
    const host = req.headers.host ?? '';
    if (publicUrl || !/^[\d.]+(:\d+)?$/.test(host) || host.startsWith('127.')) return '';
    if (!localName) return null;
    return `http://${localName}${host.match(/:\d+$/)?.[0] ?? ''}`;
  };


  // Behind a proxy (there is a public address) every guest shares its address, and the proxy adds the real one last.
  // Render sits behind Cloudflare, which names the guest in a header of its own.
  const address = (req) => (publicUrl && (req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for']?.split(',').at(-1).trim())) || req.socket.remoteAddress;

  async function route(req, res) {
    if (!URL.canParse(req.url, 'http://x')) throw new AppError(400, 'Nothing here.');
    const { pathname, searchParams } = new URL(req.url, 'http://x');
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    const get = req.method === 'GET' || req.method === 'HEAD';

    if (get && FILES[pathname]) {
      // Phones keep these files, and only ask whether they are still the same.
      const file = await readFile(new URL(`.${pathname}`, PUBLIC));
      const etag = `W/"${createHash('sha256').update(file).digest('base64url').slice(0, 20)}"`;
      const known = { 'cache-control': pathname.startsWith('/fonts/') ? 'public, max-age=2592000' : 'no-cache', etag };
      if (req.headers['if-none-match'] === etag) return res.writeHead(304, known).end();
      return send(res, 200, file, FILES[pathname], known);
    }
    if (get && pathname === '/host') {
      library.warm();
      if (!req.headers['user-agent']?.includes('PitchPleaseTV')) return page(res, 'host.html');
      // TVs call themselves half as wide as they are, which would make everything huge.
      const html = await readFile(new URL('host.html', PUBLIC), 'utf8');
      return send(res, 200, html.replace('width=device-width, initial-scale=1', 'width=1280'), 'text/html');
    }
    // The TV app. Short, because it's typed with a remote.
    if (get && /^\/tv(\.apk)?$/i.test(pathname)) {
      const file = await readFile(new URL('pitch-please-tv.apk', PUBLIC)).catch(() => { throw new AppError(404, 'The TV app is missing.'); });
      return send(res, 200, file, 'application/vnd.android.package-archive', { 'content-disposition': 'attachment; filename="pitch-please-tv.apk"' });
    }
    if (get && pathname === '/remote') return page(res, 'remote.html');
    if (get && pathname === '/player') return page(res, 'player.html', HEADERS['content-security-policy'].replace("frame-ancestors 'none'", 'frame-ancestors *'));
    if (get && pathname === '/api/player') return send(res, 200, { address: playerAt(req) });
    if (get && pathname === '/healthz') return send(res, 200, { ok: true });
    if (get && (pathname === '/' || /^\/[a-z]{4}$/i.test(pathname))) return page(res, 'index.html', HEADERS['content-security-policy'].replace(FRAMES, `${FRAMES} ${playerAt(req) ?? ''}`));

    const thumb = pathname.match(/^\/api\/thumb\/([\w-]{11})$/);
    if (get && thumb) return send(res, 200, await youtube.thumbnail(thumb[1]), 'image/jpeg', { 'cache-control': 'public, max-age=86400' });

    // Album cover for a song in a party, or the video's thumbnail when there is none.
    const cover = pathname.match(/^\/api\/cover\/([a-z]{4})\/([\w-]+)$/i);
    if (get && cover) {
      const song = rooms.song(cover[1], cover[2]);
      let keep = 86400;
      const art = await covers.find(song).catch(() => { keep = 60; return null; });
      return send(res, 200, art ?? await youtube.thumbnail(song.videoId), 'image/jpeg', { 'cache-control': `public, max-age=${keep}` });
    }

    // The cover for a song a guest is about to add. Only a sure match.
    const maybe = pathname.match(/^\/api\/cover\/([a-z]{4})$/i);
    if (get && maybe) {
      rooms.get(maybe[1]);
      limit(`cover:${address(req)}`, 200, 600000, 'Too many covers. Give it a few minutes.');
      const [title, artist] = ['title', 'artist'].map((name) => (searchParams.get(name) ?? '').slice(0, 120));
      const art = await covers.find({ title, artist }).catch(() => null);
      if (!art) throw new AppError(404, 'No cover.');
      return send(res, 200, art, 'image/jpeg', { 'cache-control': 'public, max-age=86400' });
    }

    if (req.method === 'POST' && pathname === '/api/rooms') {
      const body = await json(req);
      limit(`room:${address(req)}`, 30, 3600000, 'Too many new parties. Wait a while and try again.');
      library.warm();
      return send(res, 201, rooms.create(body.name, countryOf(req)));
    }

    const match = pathname.match(/^\/api\/rooms\/([a-z]{4})(?:\/([\w.]+))?$/i);
    if (!match) throw new AppError(404, 'Nothing here.');
    const [, code, action] = match;

    if (get) {
      if (!action) return send(res, 200, rooms.view(code));
      if (action === 'events') return events(req, res, code, searchParams.get('screen')?.slice(0, 40));
      if (action === 'recap') return send(res, 200, rooms.recap(code));
      if (action === 'me') {
        const { id, name } = rooms.guest(code, token);
        return send(res, 200, { id, name, canSearch: youtube.canSearch });
      }
      if (action === 'host') {
        if (!rooms.isHost(code, token)) throw new AppError(403, 'Only the host can do that.');
        if (demo) fillLine(rooms, code);
        return send(res, 200, { joinUrl: `${baseUrl(req)}/${rooms.get(code).code}` });
      }
      if (action === 'qr.svg') {
        const link = `${baseUrl(req)}/${rooms.get(code).code}`;
        return send(res, 200, await QRCode.toString(link, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }), 'image/svg+xml');
      }
      if (action === 'instant') {
        rooms.guest(code, token);
        return send(res, 200, (await library.instant(searchParams.get('q'), rooms.get(code))).slice(0, 20));
      }
      if (action === 'search') {
        limit(`search:${rooms.guest(code, token).id}`, 20, 600000, 'That was a lot of searches. Give it a few minutes.');
        const found = await library.search(searchParams.get('q'), rooms.get(code), searchParams.has('all'));
        return send(res, 200, { ...found, songs: await covers.order(found.songs) });
      }
      if (action === 'playlists') {
        rooms.guest(code, token);
        const list = searchParams.get('id');
        return send(res, 200, list ? await library.playlist(list, rooms.get(code)) : await library.playlists(rooms.get(code)));
      }
      // Puts a picked song's title and artist the right way round.
      if (action === 'names') {
        limit(`names:${rooms.guest(code, token).id}`, 60, 600000, 'Give it a few minutes.');
        const [title, artist, videoTitle] = ['title', 'artist', 'video'].map((name) => (searchParams.get(name) ?? '').slice(0, 200));
        return send(res, 200, (await covers.order([{ title, artist, videoTitle }]))[0]);
      }
      if (action === 'lookup') {
        limit(`lookup:${rooms.guest(code, token).id}`, 30, 600000, 'That was a lot of links. Give it a few minutes.');
        const { country, failed = [] } = rooms.get(code);
        const song = await youtube.lookup(searchParams.get('link'), country);
        if (failed.includes(song.videoId)) throw new AppError(422, "That video can't be played at this party.");
        return send(res, 200, (await covers.order([song]))[0]);
      }
    }
    if (req.method === 'POST') {
      const body = await json(req);
      if (action === 'join') {
        const guest = rooms.join(code, body.name);
        return send(res, 201, { id: guest.id, token: guest.token, name: guest.name, canSearch: youtube.canSearch });
      }
      if (action === 'pair') {
        const { key, seconds } = rooms.pair(code, token);
        // The key sits after the #, so it never reaches a server log.
        const link = `${baseUrl(req)}/remote#${rooms.get(code).code}.${key}`;
        return send(res, 200, { link, seconds, svg: await QRCode.toString(link, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) });
      }
      if (action === 'claim') {
        limit(`claim:${address(req)}`, 20, 600000, 'Too many tries. Give it a few minutes.');
        return send(res, 200, rooms.claim(code, body.key));
      }
      if (action === 'end') {
        rooms.end(code, token);
        return send(res, 200, { ended: true });
      }
      if (action === 'song') {
        if (!isVideoId(body.videoId)) throw new AppError(400, 'Pick a video first.');
        rooms.submit(code, token, body, body.partner);
      } else if (action === 'unplayable') {
        if (isVideoId(body.videoId)) rooms.unplayable(code, token, body.videoId);
      } else if (action === 'leave') rooms.leave(code, token, body.id);
      else if (action === 'arrange') rooms.arrange(code, token, body.id, body.index);
      else if (action === 'host') {
        rooms.host(code, token, body);
      } else throw new AppError(404, 'Nothing here.');
      return send(res, 200, rooms.view(code));
    }
    throw new AppError(404, 'Nothing here.');
  }

  const texts = new WeakMap(); // each piece of news as text, made once for everyone who gets it
  const textOf = (view, part) => {
    if (!texts.has(view)) texts.set(view, {});
    return (texts.get(view)[part] ??= `data: ${JSON.stringify(part === 'all' ? view : { ...view, history: undefined })}\n\n`);
  };
  const screens = new Map(); // open connections from each window that can play
  function events(req, res, code, screenId) {
    const first = rooms.view(code);
    res.writeHead(200, { ...HEADERS, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    let newest; // the last sung song this phone knows of. The list only goes along when it grew
    const push = (view) => {
      if (res.writableLength > MAX_BACKLOG) return res.destroy(); // it stopped listening, and connects again when it wakes
      const last = view.history?.[0]?.id ?? '';
      res.write(textOf(view, last === newest ? 'news' : 'all'));
      newest = last;
    };
    push(first);
    const stop = rooms.watch(code, push);
    const screen = screenId && `${rooms.get(code).code} ${screenId}`;
    if (screen) screens.set(screen, (screens.get(screen) ?? 0) + 1);
    const beat = setInterval(() => res.write(': still here\n\n'), 20000);
    res.on('close', () => { clearInterval(beat);
      stop();
      if (!screen) return;
      screens.set(screen, screens.get(screen) - 1);
      setTimeout(() => { // a refresh or a short drop comes back within this time
        if (screens.get(screen)) return;
        screens.delete(screen);
        rooms.screenGone(code, screenId);
      }, 10000).unref();
    });
  }

  return createServer((req, res) => {
    route(req, res).catch((error) => {
      if (!(error instanceof AppError)) console.error(error);
      if (res.headersSent) return res.destroy();
      send(res, error.status ?? 500, { error: error instanceof AppError ? error.message : 'Something went wrong. Try again.' });
    });
  });
}

async function json(req) {
  // Browsers can't send this type to another site without asking, which stops forged requests.
  if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new AppError(415, 'Send JSON.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 10000) throw new AppError(413, 'That is too long.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (body && typeof body === 'object') return body;
  } catch { /* falls through */ }
  throw new AppError(400, 'Send JSON.');
}


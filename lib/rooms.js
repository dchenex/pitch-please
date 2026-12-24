import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so a code never spells a word
const KEEP_MS = 48 * 60 * 60 * 1000;
const MAX_ROOMS = 500;
const MAX_QUEUE = 100;
const MAX_GUESTS = 300;
const MAX_WAITING = 2; // songs per guest, besides the one that is up or on stage

export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const CUES = ['play', 'pause', 'go', 'hold', 'resume', 'find'];
const PAIR_MS = 120000; // how long the code that connects the host's phone works
const id = () => randomBytes(9).toString('base64url');
const text = (value, max) =>
  typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** All parties, kept in memory and saved to one JSON file so a restart loses nothing. */
export class Rooms {
  #rooms = new Map();
  #listeners = new Map();
  #timer = null;
  #pairs = new Map(); // room code -> { key, until }, never saved

  constructor({ file = null, now = Date.now } = {}) {
    this.file = file;
    this.now = now;
    if (!file) return;
    try {
      for (const room of JSON.parse(readFileSync(file, 'utf8'))) this.#rooms.set(room.code, room);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(`Could not read saved parties, starting fresh: ${error.message}`);
    }
    this.#prune();
  }

  create(name) {
    this.#prune();
    if (this.#rooms.size >= MAX_ROOMS) throw new AppError(503, 'Too many parties are running right now.');
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (this.#rooms.has(code));
    const room = {
      code, name: text(name, 40), hostToken: id(), guests: {}, queue: [],
      now: null, playing: false, notice: null, failed: [], played: [], touched: this.now()
    };
    this.#rooms.set(code, room);
    this.#changed(room);
    return { code, hostToken: room.hostToken };
  }

  get(code) {
    const room = this.#rooms.get(String(code).toUpperCase());
    if (!room) throw new AppError(404, "That party isn't running. Check the code on the big screen.");
    return room;
  }

  /** What everyone may see. Tokens never leave the server through here. */
  view(code) {
    const { name, queue, now, playing, notice, taken = [], screen = null, cue = null, rev = 0, ...room } = this.get(code);
    return { rev, code: room.code, name, queue, now, playing, notice, taken, screen, cue, maxWaiting: MAX_WAITING, nextId: nextUp(queue)?.id ?? null };
  }

  join(code, name) {
    const room = this.get(code);
    const clean = text(name, 18);
    if (!clean) throw new AppError(400, 'Add a name so the host can call you up.');
    if (Object.keys(room.guests).length >= MAX_GUESTS) throw new AppError(503, 'This party is full.');
    const guest = { id: id(), token: id(), name: clean };
    room.guests[guest.id] = guest;
    this.#changed(room);
    return guest;
  }

  /**
   * Puts a song in line, or swaps the guest's song with the id `replace` and keeps
   * its place. A guest can have a few songs waiting, plus the one that is up or on stage.
   */
  submit(code, token, song, partner, replace) {
    const room = this.get(code);
    const guest = this.guest(code, token);
    const other = text(partner, 18);
    const details = {
      singer: other ? `${guest.name} and ${other}` : guest.name,
      videoId: song.videoId,
      title: text(song.title, 120) || 'YouTube video',
      artist: text(song.artist, 80),
      blocked: false
    };
    const own = room.queue.filter((entry) => entry.guestId === guest.id);
    if (replace) {
      const waiting = own.find((entry) => entry.id === replace);
      if (!waiting) throw new AppError(409, "That song is no longer in line, so it can't be changed.");
      if (waiting.blocked) room.notice = null;
      Object.assign(waiting, details);
    }
    else {
      if (waitingFor(room, guest.id) >= MAX_WAITING) throw new AppError(409, `You already have ${MAX_WAITING} songs waiting. Change one of those instead.`);
      if (room.queue.length >= MAX_QUEUE) throw new AppError(409, 'The line is full. Try again after the next song.');
      room.queue.push({ id: id(), guestId: guest.id, ...details });
    }
    this.#changed(room);
  }

  /** Takes one of the guest's songs off the line, or all of them. */
  leave(code, token, entryId) {
    const room = this.get(code);
    const guest = this.guest(code, token);
    room.queue = room.queue.filter((entry) => entry.guestId !== guest.id || (entryId && entry.id !== entryId));
    this.#changed(room);
  }

  /** Lets the next singer who can start go first. */
  yield(code, token) {
    const room = this.get(code);
    const guest = this.guest(code, token);
    const from = room.queue.findIndex((entry) => entry.guestId === guest.id && !entry.blocked);
    const to = room.queue.findIndex((entry, i) => i > from && !entry.blocked && entry.guestId !== guest.id);
    if (from < 0 || to < 0) throw new AppError(409, 'Nobody else is waiting, so the stage is yours.');
    // Bring the other singer forward, so none of this guest's songs can jump in between.
    room.queue.splice(from, 0, ...room.queue.splice(to, 1));
    this.#changed(room);
  }

  /**
   * Host controls. Actions on a song carry its id, so a second tap, or a second
   * host window, can't end the following song by accident.
   */
  host(code, token, { action, id: entryId, index, ...song }) {
    const room = this.get(code);
    if (!token || token !== room.hostToken) throw new AppError(403, 'Only the host can do that.');
    const at = room.queue.findIndex((entry) => entry.id === entryId);
    const current = room.now?.id === entryId;
    switch (action) {
      case 'start':
        if (current) return;
        if (room.now || at < 0) throw new AppError(409, 'That song is no longer next.');
        if (room.queue[at].blocked) throw new AppError(409, "That video won't play here.");
        [room.now] = room.queue.splice(at, 1);
        room.playing = true;
        room.notice = null;
        break;
      case 'play':
      case 'pause':
        if (!current) return;
        room.playing = action === 'play';
        break;
      case 'finish':
        if (!current) return;
        room.played = [...new Set([...(room.played ?? []), room.now.videoId])].slice(-200);
        room.now = null;
        room.playing = false;
        room.notice = null;
        break;
      case 'blocked': // the singer keeps the front spot while they pick another video
        if (!current) return;
        markFailed(room);
        room.queue.unshift({ ...room.now, blocked: true });
        room.notice = { title: room.now.title, singer: room.now.singer };
        room.now = null;
        room.playing = false;
        break;
      case 'skip': // like finish, but remembers that the video doesn't play
        if (!current) return;
        markFailed(room);
        room.now = null;
        room.playing = false;
        room.notice = null;
        break;
      case 'replace': // same singer, another video. A new id keeps late news about the old one out.
        if (!current) throw new AppError(409, 'That song is already over.');
        markFailed(room);
        room.now = {
          ...room.now, id: id(), videoId: song.videoId,
          title: text(song.title, 120) || room.now.title, artist: text(song.artist, 80)
        };
        room.playing = true;
        room.notice = null;
        break;
      case 'move': {
        if (at < 0 || !Number.isInteger(index)) return;
        const [entry] = room.queue.splice(at, 1);
        room.queue.splice(Math.max(0, Math.min(index, room.queue.length)), 0, entry);
        break;
      }
      case 'remove':
        if (at < 0) return;
        room.removed = { entry: room.queue[at], index: at };
        room.taken = [...(room.taken ?? []), entryId].slice(-50); // so a phone can tell this from a song that was sung
        room.queue.splice(at, 1);
        break;
      case 'undo': {
        const back = room.removed;
        if (!back || back.entry.id !== entryId) return;
        room.removed = null;
        if (waitingFor(room, back.entry.guestId) >= MAX_WAITING) throw new AppError(409, `${back.entry.singer} already has ${MAX_WAITING} other songs waiting.`);
        room.queue.splice(Math.min(back.index, room.queue.length), 0, back.entry);
        room.taken = (room.taken ?? []).filter((id) => id !== entryId);
        break;
      }
      case 'cue': // a phone asks the big screen, which owns the player, to do something
        if (!CUES.includes(song.type)) throw new AppError(400, 'Unknown action.');
        if (!room.screen?.started && song.type === 'go') throw new AppError(409, 'Press "Start the song" on the big screen once. After that you can start songs from here.');
        room.cue = { id: id(), type: song.type, song: entryId };
        break;
      case 'screen': // the big screen says how it's doing, so phones show the right buttons
        room.screen = { started: Boolean(song.started), held: Boolean(song.held) };
        break;
      default:
        throw new AppError(400, 'Unknown action.');
    }
    this.#changed(room);
  }

  /** A one-time key that turns the phone that scans it into a remote control. */
  pair(code, token) {
    const room = this.get(code);
    if (!this.isHost(code, token)) throw new AppError(403, 'Only the host can do that.');
    const pair = { key: id(), until: this.now() + PAIR_MS };
    this.#pairs.set(room.code, pair);
    return { key: pair.key, seconds: PAIR_MS / 1000 };
  }

  claim(code, key) {
    const room = this.get(code);
    const pair = this.#pairs.get(room.code);
    if (!pair || typeof key !== 'string' || key !== pair.key || this.now() > pair.until) {
      throw new AppError(403, 'That code was already used or ran out. Press "Use my phone" on the big screen for a new one.');
    }
    this.#pairs.delete(room.code);
    room.cue = { id: id(), type: 'paired' };
    this.#changed(room);
    return { code: room.code, hostToken: room.hostToken };
  }

  /** Ends the party for everyone. Its code stops working at once. */
  end(code, token) {
    const room = this.get(code);
    if (!this.isHost(code, token)) throw new AppError(403, 'Only the host can do that.');
    this.#rooms.delete(room.code);
    this.#pairs.delete(room.code);
    const listeners = this.#listeners.get(room.code) ?? [];
    this.#listeners.delete(room.code);
    for (const listener of listeners) listener({ ended: true });
    this.#saveSoon();
  }

  guest(code, token) {
    const guest = token && Object.values(this.get(code).guests).find((g) => g.token === token);
    if (!guest) throw new AppError(401, 'Join the party again to pick a song.');
    return guest;
  }

  isHost(code, token) {
    return Boolean(token) && this.get(code).hostToken === token;
  }

  watch(code, listener) {
    const key = this.get(code).code;
    if (!this.#listeners.has(key)) this.#listeners.set(key, new Set());
    const set = this.#listeners.get(key);
    set.add(listener);
    return () => set.delete(listener);
  }

  save() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify([...this.#rooms.values()]), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  #changed(room) {
    room.rev = Math.max((room.rev ?? 0) + 1, Date.now()); // only goes up, even across a restart
    room.touched = this.now();
    this.#saveSoon();
    const listeners = this.#listeners.get(room.code);
    if (!listeners?.size) return;
    const view = this.view(room.code);
    for (const listener of listeners) listener(view);
  }

  #saveSoon() {
    if (!this.file || this.#timer) return;
    this.#timer = setTimeout(() => {
      try { this.save(); } catch (error) { console.error(`Could not save parties: ${error.message}`); }
    }, 300);
    this.#timer.unref();
  }

  #prune() {
    for (const [code, room] of this.#rooms) {
      if (this.now() - room.touched > KEEP_MS && !this.#listeners.get(code)?.size) {
        this.#rooms.delete(code);
        this.#listeners.delete(code);
      }
    }
  }
}

const markFailed = (room) => {
  room.failed = [...new Set([...(room.failed ?? []), room.now.videoId])].slice(-200);
};

/** How many songs a guest has in line, not counting one that is up right now. */
const waitingFor = (room, guestId) => {
  const up = room.now ? null : nextUp(room.queue);
  return room.queue.filter((entry) => entry.guestId === guestId && entry !== up).length;
};

export const nextUp = (queue) => queue.find((entry) => !entry.blocked);

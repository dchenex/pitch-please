import { mkdir, rename, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { AppError } from './rooms.js';
import { splitTitle, turnAround } from './titles.js';
import { playsIn } from './youtube.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const PATCH_MS = 60 * 60 * 1000; // when to try again after YouTube missed part of the list
const PLAYLISTS_PER_CHANNEL = 6; // the longest ones. All can be searched, one per channel is shown
const SHOWN = 6; // playlists guests always see, with more than one from a channel if that's what it takes
const AT_ONCE = 24; // requests to YouTube at a time. Hundreds at once make some fail
const PAGES = 4; // of 50, when reading a channel's playlists or the songs in one
const FEWEST = 3; // playable songs that make a playlist worth showing
const TOP_ROW = 12; // songs of the first playlist that guests see right away
const GIVE_UP = 3; // failed videos before a channel is hidden from a party

// Channel ids, or @handles. Change them with KARAOKE_CHANNELS in .env. Only channels whose videos may play
// outside YouTube are worth adding: Sing King and KaraFun block nearly all of theirs.
export const CHANNELS = [
  '@ZoomKaraokeOfficial',
  'UCYi9TC1HC_U2kaRAK6I4FSQ', // Stingray Karaoke
  'UCutZyApGOjqhOS-pp7yAj4Q', // Atomic Karaoke
  'UCgTrJ_j4rlHyBUlAnU1cHYg', // Vocal Star Karaoke
  'UCwXOPyNfdUIhsM4NykfhPFw', // CC Karaoke
  'UCJw1qyMF4m3ZIBWdhogkcsw', // Musisi Karaoke
  'UC_uNoaCpdy6DrpNO7nNFOQw', // Vocal Hero Karaoke Rock
  'UCgJdYYa_ikkx_2eU5pNU3nw' // Party Tyme Karaoke en español
];

const plain = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const NAMES = 2; // goes up when song names are read in a better way, so saved ones are read again
const EXTRA = new Set(['karaoke', 'by', 'the', 'a', 'lyrics', 'song', 'and']);
const wordsIn = (query) => plain(String(query ?? '').slice(0, 100)).split(' ').filter((word) => word && !EXTRA.has(word));

/** Gives every song its title and artist, the right way round for its channel. Starts over each time, as more songs tell more. */
function arrange({ songs }) {
  const all = [...songs.values()];
  for (const song of all) Object.assign(song, splitTitle(song.videoTitle));
  turnAround(all);
}

/**
 * Playlists from the big karaoke channels, and every song in them. YouTube allows
 * only 100 searches a day, but reading playlists draws on a separate allowance of
 * 10,000, so guests browse and search here first.
 */
export class Library {
  #data = null;
  #loading = null;
  #first = null; // settles once there is enough to show
  #asking = 0;
  #waiting = [];
  #retryAt = 0;

  constructor({ youtube, channels = CHANNELS, now = Date.now, file = null }) {
    this.youtube = youtube;
    this.channels = channels;
    this.now = now;
    this.file = file;
    if (!file) return;
    try { // what the last run read, so a restart shows playlists at once
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (String(saved.channels) === String(channels) && saved.names === NAMES) this.#data = { ...saved, songs: new Map(saved.songs) };
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(`Could not read the saved playlists: ${error.message}`);
    }
  }

  /** Reads the playlists ahead of time, so the first guest doesn't wait for them. */
  warm() {
    this.#load();
  }

  async #save({ playlists, songs, at }) {
    if (!this.file) return;
    try {
      await mkdir(dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify({ channels: this.channels, names: NAMES, playlists, songs: [...songs], at }));
      await rename(`${this.file}.tmp`, this.file);
    } catch (error) { console.error(`Could not save the playlists: ${error.message}`); }
  }

  /** Each channel's longest playlist, counting what this party can play. The first comes with songs. Never fails: no playlists is an answer. */
  async playlists(room) {
    const { playlists, songs } = await this.#load();
    const all = playlists.map((list) => {
      const left = this.playable(list.songs.map((id) => songs.get(id)), room);
      return { ...list, songs: left, size: list.size * left.length / list.read }; // only the start of a long playlist was read, so this is a fair guess
    }).filter((list) => list.songs.length >= FEWEST);
    const bySize = [...all].sort((a, b) => b.size - a.size);
    const longest = all.filter((list) => list === bySize.find((other) => other.source === list.source));
    const others = bySize.filter((list) => !longest.includes(list)).slice(0, Math.max(0, SHOWN - longest.length));
    const order = (list) => this.channels.indexOf(list.source); // whichever arrived first
    return [...longest, ...others].sort((a, b) => order(a) - order(b)).map(({ id, title, channel, songs: left }, i) =>
      ({ id, title, channel, count: left.length, videoId: left[0].videoId, ...(i ? {} : { songs: left.slice(0, TOP_ROW) }) }));
  }

  async playlist(id, room) {
    const { playlists, songs } = await this.#load();
    const list = playlists.find((item) => item.id === id);
    if (!list) throw new AppError(404, "That playlist isn't available any more.");
    return this.playable(list.songs.map((videoId) => songs.get(videoId)), room);
  }

  /** Matches while the guest types. Only looks in the playlists, so it is free. */
  async instant(query, room) {
    const words = wordsIn(query);
    if (!words.length) return [];
    const { songs } = await this.#load();
    const starts = (song) => (words.every((word) => ` ${plain(song.title)}`.includes(` ${word}`)) ? 0 : 1);
    return this.playable([...songs.values()].filter(({ find }) => words.every((word) => find.includes(` ${word}`))), room)
      .sort((a, b) => starts(a) - starts(b));
  }

  /** Looks through the playlists first. YouTube allows 100 searches a day, so one is only spent when nothing matches or the guest asks. */
  async search(query, room, everywhere = false) {
    const found = everywhere ? [] : await this.instant(query, room);
    if (found.length) return { songs: found.slice(0, 30), more: true };
    return { songs: this.playable(await this.youtube.search(query), room), more: false };
  }

  /** Drops videos that failed at this party or don't play in its country, and channels where nothing but failures played. */
  playable(songs, { failed = [], played = [], country } = {}) {
    const known = this.#data?.songs;
    const count = (ids) => ids.reduce((sum, id) => {
      const channel = known?.get(id)?.channelId;
      return channel ? sum.set(channel, (sum.get(channel) ?? 0) + 1) : sum;
    }, new Map());
    const bad = count(failed);
    const good = count(played);
    return songs
      .filter((song) => song && playsIn(song, country) && !failed.includes(song.videoId) && !((bad.get(song.channelId) ?? 0) >= GIVE_UP && !good.get(song.channelId)))
      .map(({ find, channelId, regions, ...song }) => song);
  }

  async #load() {
    const empty = { playlists: [], songs: new Map(), at: 0 };
    if (!this.youtube.canSearch) return empty;
    if (this.#data && this.now() - this.#data.at < DAY_MS) return this.#data;
    if (!this.#loading && this.now() >= this.#retryAt) {
      let enough;
      this.#first = new Promise((resolve) => { enough = resolve; });
      this.#loading = this.#read((start) => { arrange(start); if (start.playlists.length) { this.#data ??= start; enough(); } })
        .then((data) => { arrange(data); if (data.playlists.length) { this.#data = data; if (!data.patchy) this.#save(data); } else this.#retryAt = this.now() + RETRY_MS; })
        .catch((error) => { this.#retryAt = this.now() + RETRY_MS; console.error(`Could not read the karaoke channels: ${error.message}`); })
        .finally(() => { this.#loading = null; enough(); });
    }
    if (!this.#data && this.#loading) await this.#first; // yesterday's list is fine while a new one loads
    return this.#data ?? empty;
  }

  /** Reads every channel's longest playlist first and hands those to `early`, then reads the rest, which is mostly for searching. */
  async #read(early) {
    const songs = new Map();
    const old = this.#data;
    let patchy = false;
    const soon = () => this.now() - DAY_MS + PATCH_MS;
    // YouTube only hiccuped, so yesterday's list is better than nothing.
    const kept = (which) => {
      const lists = old?.playlists.filter(which) ?? [];
      for (const id of lists.flatMap((list) => list.songs)) if (!songs.has(id)) songs.set(id, old.songs.get(id));
      return lists;
    };
    const read = (channel, list) => this.#playlist(channel, list, songs).catch((error) => {
      console.error(`Skipped a playlist from ${channel}: ${error.message}`);
      patchy = true;
      return kept(({ id }) => id === list.id)[0];
    });
    const ready = [];
    const channels = await Promise.all(this.channels.map(async (channel) => {
      try {
        const lists = await this.#lists(channel);
        const top = lists.length ? await read(channel, lists[0]) : null;
        if (top?.songs.length >= FEWEST && ready.push(top) === SHOWN) early({ playlists: [...ready], songs, at: soon() });
        return { channel, top, rest: lists.slice(1) };
      } catch (error) {
        console.error(`Skipped karaoke channel ${channel}: ${error.message}`);
        if (!error.status) return { channel, rest: [] }; // there is no such channel
        patchy = true;
        return { channel, rest: [], had: kept(({ source }) => source === channel) };
      }
    }));
    early({ playlists: ready, songs, at: soon() });
    const all = await Promise.all(channels.map(async ({ channel, top, rest, had }) => had ?? [top, ...await Promise.all(rest.map((list) => read(channel, list)))]));
    return { playlists: all.flat().filter((list) => list?.songs.length), songs, patchy, at: patchy ? soon() : this.now() };
  }

  /** Takes a turn, and asks a second time after a hiccup, because a single slow answer shouldn't cost anyone a playlist. */
  async #ask(question) {
    if (this.#asking >= AT_ONCE) await new Promise((resolve) => { this.#waiting.push(resolve); });
    else this.#asking++;
    try {
      return await question().catch((error) => { if (error.status >= 500) return question(); throw error; });
    } finally {
      const next = this.#waiting.shift();
      if (next) next(); else this.#asking--; // the turn is handed on
    }
  }

  /** A channel's longest playlists, longest first. */
  async #lists(channel) {
    const { items: [info] = [] } = await this.#ask(() => this.youtube.get('channels', { part: 'snippet', ...(channel.startsWith('@') ? { forHandle: channel } : { id: channel }) }));
    if (!info) throw new Error('not found');
    const items = await this.#pages('playlists', { part: 'snippet,contentDetails', channelId: info.id });
    return items.map((item) => ({ id: item.id, title: item.snippet.title, size: item.contentDetails?.itemCount ?? 0, channelId: info.id, channel: info.snippet.title }))
      .filter((list) => list.size >= FEWEST).sort((a, b) => b.size - a.size).slice(0, PLAYLISTS_PER_CHANNEL);
  }

  async #playlist(source, { channelId, ...list }, songs) {
    const entries = await this.#pages('playlistItems', { part: 'contentDetails', playlistId: list.id });
    const ids = [...new Set(entries.map((entry) => entry.contentDetails?.videoId).filter(Boolean))];
    const fifties = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50)); // the most YouTube takes at once
    const found = (await Promise.all(fifties.map((some) => this.#ask(() => this.youtube.details(some))))).flat(); // leaves out what YouTube says can't be embedded
    for (const song of found) songs.set(song.videoId, { ...song, channelId, find: ` ${plain(`${song.title} ${song.artist} ${song.videoTitle}`)}` });
    return { ...list, source, read: ids.length, songs: found.map((song) => song.videoId) };
  }

  /** Reads on past the first 50. If a later page fails, what came before it still counts. */
  async #pages(path, params) {
    const items = [];
    let pageToken;
    for (let page = 0; page < PAGES; page++) {
      const answer = await this.#ask(() => this.youtube.get(path, { ...params, maxResults: '50', ...(pageToken ? { pageToken } : {}) }))
        .catch((error) => { if (!page) throw error; return {}; });
      items.push(...(answer.items ?? []));
      pageToken = answer.nextPageToken;
      if (!pageToken) break;
    }
    return items;
  }
}

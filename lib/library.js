import { AppError } from './rooms.js';
import { playsIn } from './youtube.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const PATCH_MS = 60 * 60 * 1000; // when to try again after YouTube missed part of the list
const PLAYLISTS_PER_CHANNEL = 6; // the longest ones. All can be searched, one per channel is shown
const PAGES = 4; // of 50, when reading a channel's playlists or the songs in one
const FEWEST = 3; // playable songs that make a playlist worth showing
const ENOUGH = 3; // matches that spare a real search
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
const EXTRA = new Set(['karaoke', 'by', 'the', 'a', 'lyrics', 'song', 'and']);
const wordsIn = (query) => plain(String(query ?? '').slice(0, 100)).split(' ').filter((word) => word && !EXTRA.has(word));

/**
 * Playlists from the big karaoke channels, and every song in them. YouTube allows
 * only 100 searches a day, but reading playlists draws on a separate allowance of
 * 10,000, so guests browse and search here first.
 */
export class Library {
  #data = null;
  #loading = null;
  #retryAt = 0;

  constructor({ youtube, channels = CHANNELS, now = Date.now }) {
    this.youtube = youtube;
    this.channels = channels;
    this.now = now;
  }

  /** Each channel's longest playlist, counting what this party can play. Never fails: no playlists is an answer. */
  async playlists(room) {
    const { playlists, songs } = await this.#load();
    const longest = new Map();
    for (const list of playlists) {
      const left = this.playable(list.songs.map((id) => songs.get(id)), room);
      const size = list.size * left.length / list.read; // only the start of a long playlist was read, so this is a fair guess
      if (left.length >= FEWEST && size > (longest.get(list.source)?.size ?? 0)) longest.set(list.source, { ...list, size, songs: left });
    }
    return [...longest.values()].map(({ songs: left, source, size, read, ...list }) => ({ ...list, count: left.length, videoId: left[0].videoId }));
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

  /** Looks through the playlists first and only spends a YouTube search when it has to. */
  async search(query, room, everywhere = false) {
    const found = everywhere ? [] : await this.instant(query, room);
    if (found.length >= ENOUGH) return { songs: found.slice(0, 30), more: true };
    try {
      const wider = this.playable(await this.youtube.search(query), room);
      return { songs: [...found, ...wider.filter((song) => !found.some((had) => had.videoId === song.videoId))], more: false };
    } catch (error) {
      if (!found.length) throw error;
      return { songs: found, more: true }; // a few matches beat an error
    }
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
      this.#loading = this.#read()
        .then((data) => { if (data.playlists.length) this.#data = data; else this.#retryAt = this.now() + RETRY_MS; })
        .catch((error) => { this.#retryAt = this.now() + RETRY_MS; console.error(`Could not read the karaoke channels: ${error.message}`); })
        .finally(() => { this.#loading = null; });
    }
    if (!this.#data) await this.#loading; // yesterday's list is fine while a new one loads
    return this.#data ?? empty;
  }

  async #read() {
    const songs = new Map();
    let patchy = false;
    const perChannel = await Promise.all(this.channels.map((channel) => this.#channel(channel, songs, () => { patchy = true; }).catch((error) => {
      console.error(`Skipped karaoke channel ${channel}: ${error.message}`);
      if (!error.status) return []; // there is no such channel
      patchy = true;
      const old = this.#data?.playlists.filter((list) => list.source === channel) ?? [];
      for (const id of old.flatMap((list) => list.songs)) songs.set(id, this.#data.songs.get(id));
      return old; // YouTube only hiccuped, so yesterday's list is better than nothing
    })));
    return { playlists: perChannel.flat(), songs, at: this.now() - (patchy ? DAY_MS - PATCH_MS : 0) };
  }

  /** One quick second try, because a single slow answer shouldn't cost anyone a playlist. */
  #twice(ask) {
    return ask().catch((error) => { if (error.status >= 500) return ask(); throw error; });
  }

  /** Calls `missed` when a playlist couldn't be read. The others still count. */
  async #channel(channel, songs, missed) {
    const { items: [info] = [] } = await this.#twice(() => this.youtube.get('channels', { part: 'snippet', ...(channel.startsWith('@') ? { forHandle: channel } : { id: channel }) }));
    if (!info) throw new Error('not found');
    const items = await this.#pages('playlists', { part: 'snippet,contentDetails', channelId: info.id });
    const size = (item) => item.contentDetails?.itemCount ?? 0;
    const lists = items.filter((item) => size(item) >= 5).sort((a, b) => size(b) - size(a)).slice(0, PLAYLISTS_PER_CHANNEL);
    const readOne = async (list) => {
      const entries = await this.#pages('playlistItems', { part: 'contentDetails', playlistId: list.id });
      const ids = [...new Set(entries.map((entry) => entry.contentDetails?.videoId).filter(Boolean))];
      const fifties = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50)); // the most YouTube takes at once
      const found = (await Promise.all(fifties.map((some) => this.#twice(() => this.youtube.details(some))))).flat(); // leaves out what YouTube says can't be embedded
      for (const song of found) {
        songs.set(song.videoId, { ...song, channelId: info.id, find: ` ${plain(`${song.title} ${song.artist} ${song.videoTitle}`)}` });
      }
      return { source: channel, id: list.id, title: list.snippet.title, channel: info.snippet.title, size: size(list), read: ids.length, songs: found.map((song) => song.videoId) };
    };
    let failure = null;
    const read = await Promise.all(lists.map((list) => readOne(list).catch((error) => {
      failure = error;
      const old = this.#data?.playlists.find((item) => item.id === list.id);
      for (const id of old?.songs ?? []) if (!songs.has(id)) songs.set(id, this.#data.songs.get(id));
      return old;
    })));
    const kept = read.filter((list) => list?.songs.length);
    if (failure && !kept.length) throw failure;
    if (failure) missed();
    return kept;
  }

  /** Reads on past the first 50. If a later page fails, what came before it still counts. */
  async #pages(path, params) {
    const items = [];
    let pageToken;
    for (let page = 0; page < PAGES; page++) {
      const answer = await this.#twice(() => this.youtube.get(path, { ...params, maxResults: '50', ...(pageToken ? { pageToken } : {}) }))
        .catch((error) => { if (!page) throw error; return {}; });
      items.push(...(answer.items ?? []));
      pageToken = answer.nextPageToken;
      if (!pageToken) break;
    }
    return items;
  }
}

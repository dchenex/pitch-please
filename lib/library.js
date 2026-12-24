import { AppError } from './rooms.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const PATCH_MS = 60 * 60 * 1000; // when to try again after YouTube missed part of the list
const PLAYLISTS_PER_CHANNEL = 12;
const ENOUGH = 3; // matches that spare a real search
const GIVE_UP = 3; // failed videos before a channel is hidden from a party

// Channel ids, or @handles. Change them with KARAOKE_CHANNELS in .env.
export const CHANNELS = [
  '@ZoomKaraokeOfficial',
  'UCwTRjvjVge51X-ILJ4i22ew', // Sing King
  'UCYi9TC1HC_U2kaRAK6I4FSQ', // Stingray Karaoke
  'UCbqcG1rdt9LMwOJN4PyGTKg' // KaraFun Karaoke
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

  /** The playlists this party can play. Never fails: no playlists is an answer. */
  async playlists(room) {
    const { playlists, songs } = await this.#load();
    return playlists
      .map((list) => ({ ...list, songs: this.playable(list.songs.map((id) => songs.get(id)), room) }))
      .filter((list) => list.songs.length)
      .map(({ songs: left, source, ...list }) => ({ ...list, count: left.length, videoId: left[0].videoId }));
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
      return { songs: this.playable(await this.youtube.search(query), room), more: false };
    } catch (error) {
      if (!found.length) throw error;
      return { songs: found, more: true }; // a few matches beat an error
    }
  }

  /** Drops videos that failed at this party, and channels where nothing but failures played. */
  playable(songs, { failed = [], played = [] } = {}) {
    const known = this.#data?.songs;
    const count = (ids) => ids.reduce((sum, id) => {
      const channel = known?.get(id)?.channelId;
      return channel ? sum.set(channel, (sum.get(channel) ?? 0) + 1) : sum;
    }, new Map());
    const bad = count(failed);
    const good = count(played);
    return songs
      .filter((song) => song && !failed.includes(song.videoId) && !((bad.get(song.channelId) ?? 0) >= GIVE_UP && !good.get(song.channelId)))
      .map(({ find, channelId, ...song }) => song);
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
    const perChannel = await Promise.all(this.channels.map((channel) => this.#channel(channel, songs).catch((error) => {
      console.error(`Skipped karaoke channel ${channel}: ${error.message}`);
      if (!(error.status >= 500)) return [];
      patchy = true;
      const old = this.#data?.playlists.filter((list) => list.source === channel) ?? [];
      for (const id of old.flatMap((list) => list.songs)) songs.set(id, this.#data.songs.get(id));
      return old; // YouTube only hiccuped, so yesterday's list is better than nothing
    })));
    // Take turns, so the first screen shows every channel and not twelve playlists of one.
    const playlists = [];
    for (let i = 0; i < PLAYLISTS_PER_CHANNEL; i++) for (const lists of perChannel) if (lists[i]) playlists.push(lists[i]);
    return { playlists, songs, at: this.now() - (patchy ? DAY_MS - PATCH_MS : 0) };
  }

  async #channel(channel, songs) {
    const { items: [info] = [] } = await this.youtube.get('channels', { part: 'snippet', ...(channel.startsWith('@') ? { forHandle: channel } : { id: channel }) });
    if (!info) throw new Error('not found');
    const { items = [] } = await this.youtube.get('playlists', { part: 'snippet,contentDetails', channelId: info.id, maxResults: '50' });
    const lists = items.filter((item) => item.contentDetails?.itemCount >= 5).slice(0, PLAYLISTS_PER_CHANNEL);
    const read = await Promise.all(lists.map(async (list) => {
      const { items: entries = [] } = await this.youtube.get('playlistItems', { part: 'contentDetails', playlistId: list.id, maxResults: '50' });
      const ids = [...new Set(entries.map((entry) => entry.contentDetails?.videoId).filter(Boolean))];
      const found = ids.length ? await this.youtube.details(ids) : []; // leaves out what YouTube says can't be embedded
      for (const song of found) {
        songs.set(song.videoId, { ...song, channelId: info.id, find: ` ${plain(`${song.title} ${song.artist} ${song.videoTitle}`)}` });
      }
      return { source: channel, id: list.id, title: list.snippet.title, channel: info.snippet.title, songs: found.map((song) => song.videoId) };
    }));
    return read.filter((list) => list.songs.length);
  }
}

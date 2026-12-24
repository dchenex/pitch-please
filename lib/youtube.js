import { AppError } from './rooms.js';
import { splitTitle } from './titles.js';

const API = 'https://www.googleapis.com/youtube/v3';
const CACHE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;
const MAX_SECONDS = 12 * 60;
const SHORT_SECONDS = 183; // YouTube's Shorts are up to 3 minutes
const TEASER_SECONDS = 60; // too short to be a whole song
// The largest size a player may have. YouTube answers with the video's own shape.
const DETAILS = { part: 'snippet,status,contentDetails,player', maxWidth: '1000', maxHeight: '1000' };

/** YouTube doesn't label Shorts, but they are the only short videos that are tall or square. Clips under a minute go too. */
export const isShort = ({ snippet, contentDetails, player }) => {
  const length = seconds(contentDetails?.duration);
  if (/#shorts?\b/i.test(snippet?.title ?? '')) return true;
  if (!length || length > SHORT_SECONDS) return false;
  return length < TEASER_SECONDS || Number(player?.embedHeight ?? 0) >= Number(player?.embedWidth ?? 1);
};
const NO_SHORTS = "That's a YouTube Short. Paste a link to the full song.";

/** Finds the video id in any kind of YouTube link. Returns null for anything else. */
export function videoIdFrom(input) {
  let url;
  try {
    const value = String(input).trim();
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  let found = null;
  if (host === 'youtu.be') found = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    found = url.pathname === '/watch'
      ? url.searchParams.get('v')
      : url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)/)?.[1];
  }
  return isVideoId(found) ? found : null;
}

export const isVideoId = (value) => typeof value === 'string' && /^[\w-]{11}$/.test(value);

export const seconds = (iso) => {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
};

/** Some videos only play in certain countries. Without a country to go by, they get the benefit of the doubt. */
export const playsIn = ({ regions }, country) =>
  !country || !regions || (regions.allowed ? regions.allowed.includes(country) : !regions.blocked?.includes(country));

export class YouTube {
  #cache = new Map();

  constructor({ key = '', fetch = globalThis.fetch, now = Date.now } = {}) {
    this.key = key;
    this.fetch = fetch;
    this.now = now;
  }

  get canSearch() {
    return Boolean(this.key);
  }

  /** YouTube allows about 100 searches a day, so every answer is shared and reused. */
  search(query) {
    if (!this.key) throw new AppError(503, "Search isn't set up yet. Paste a YouTube link instead.");
    const words = String(query ?? '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 100);
    if (words.length < 2) throw new AppError(400, 'Type a song or an artist.');
    const hit = this.#cache.get(words);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.songs;
    const songs = this.#search(words);
    this.#cache.set(words, { at: this.now(), songs });
    if (this.#cache.size > CACHE_MAX) this.#cache.delete(this.#cache.keys().next().value);
    songs.catch(() => this.#cache.delete(words));
    return songs;
  }

  async #search(words) {
    const found = await this.get('search', {
      part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', maxResults: '15',
      safeSearch: 'moderate', q: /karaoke/.test(words) ? words : `${words} karaoke`
    });
    const ids = (found.items ?? []).map((item) => item.id?.videoId).filter(isVideoId);
    return ids.length ? this.details(ids) : [];
  }

  /** Looks up one pasted link. Works without a key too, with less checking. */
  async lookup(link, country) {
    const videoId = videoIdFrom(link);
    if (!videoId) throw new AppError(400, "That doesn't look like a YouTube link.");
    if (/youtube\.com\/shorts\//i.test(link)) throw new AppError(422, NO_SHORTS);
    if (this.key) {
      const ask = () => this.get('videos', { ...DETAILS, id: videoId });
      // If YouTube won't say, the guest's phone still checks the length when it loads the video.
      const { items: [item] = [] } = await ask().catch(ask).catch(() => ({}));
      if (item) {
        const [song] = this.usable([item]);
        if (song && playsIn(song, country)) {
          const { regions, ...rest } = song;
          return rest;
        }
        if (isShort(item)) throw new AppError(422, NO_SHORTS);
        if (seconds(item.contentDetails?.duration) > MAX_SECONDS) throw new AppError(422, `That video is longer than ${MAX_SECONDS / 60} minutes. Try a shorter one.`);
        throw new AppError(422, "That video can't play outside YouTube. Try another version.");
      }
    }
    let response;
    try {
      const watch = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
      response = await this.fetch(`https://www.youtube.com/oembed?format=json&url=${watch}`, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new AppError(502, "YouTube didn't answer. Try again in a moment.");
    }
    if (response.status === 401 || response.status === 403) throw new AppError(422, "That video can't play outside YouTube. Try another version.");
    if (!response.ok) throw new AppError(422, "YouTube can't find that video. Try another link.");
    const info = await response.json();
    if (info.height > info.width && /\bshorts?\b/i.test(info.title)) throw new AppError(422, NO_SHORTS);
    return { videoId, videoTitle: info.title, channel: info.author_name ?? '', seconds: 0, ...splitTitle(info.title) };
  }

  async details(ids) {
    const { items = [] } = await this.get('videos', { ...DETAILS, id: ids.join(',') });
    const byId = new Map(items.map((item) => [item.id, item]));
    return this.usable(ids.map((videoId) => byId.get(videoId)).filter(Boolean));
  }

  /** Turns YouTube's answers into songs, leaving out what can't play at a party. */
  usable(items) {
    return items
      .filter((item) => !isShort(item) && item.status?.embeddable !== false && item.contentDetails?.contentRating?.ytRating !== 'ytAgeRestricted'
        && !['live', 'upcoming'].includes(item.snippet.liveBroadcastContent) && item.contentDetails?.duration !== 'P0D')
      .map((item) => ({
        videoId: item.id, videoTitle: item.snippet.title, channel: item.snippet.channelTitle ?? '',
        seconds: seconds(item.contentDetails?.duration), regions: item.contentDetails?.regionRestriction, ...splitTitle(item.snippet.title)
      }))
      .filter((song) => song.seconds <= MAX_SECONDS);
  }

  /** One Data API call. Everything but search costs 1 of 10,000 daily units. */
  async get(path, params) {
    let response;
    try {
      response = await this.fetch(`${API}/${path}?${new URLSearchParams(params)}`, {
        headers: { 'x-goog-api-key': this.key }, signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw new AppError(502, "YouTube didn't answer. Try again in a moment.");
    }
    if (response.ok) return response.json();
    const body = await response.json().catch(() => null);
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    if (response.status === 429 || /quota|rateLimit/i.test(reason)) {
      throw new AppError(429, "Today's searches are used up. Paste a YouTube link instead.");
    }
    console.error(`YouTube refused a ${path} request: ${response.status} ${reason} ${body?.error?.message ?? ''}`);
    throw new AppError(502, "Search isn't working right now. Paste a YouTube link instead.");
  }

  /** The thumbnail comes through this server so the host page may read its colors. */
  async thumbnail(videoId) {
    if (!isVideoId(videoId)) throw new AppError(404, 'No such video.');
    let response;
    try {
      response = await this.fetch(`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new AppError(502, 'No thumbnail.');
    }
    if (!response.ok) throw new AppError(404, 'No thumbnail.');
    return Buffer.from(await response.arrayBuffer());
  }
}

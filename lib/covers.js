// Album covers from Apple's iTunes Search. It is free and needs no key.
// Only the song and artist are sent.
const plain = (text) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\b(feat|ft|featuring)\b.*$/, ' ').replace(/&/g, ' and ').replace(/['’.]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const names = (artist) => plain(artist).split(' ').filter((word) => !['the', 'and', 'a', 'of', 'with'].includes(word));
const IMITATION = /karaoke|tribute|made famous|in the style of|instrumental|originally performed|cover version/i;
const LIMIT = 500;

/** The artwork address for the result that is really this song, or null. A wrong cover is worse than none. */
export function pickCover(results, { title, artist }) {
  const song = plain(title);
  const wanted = names(artist);
  if (!song || !wanted.length) return null;
  const score = (item) => {
    if (!item?.artworkUrl100 || IMITATION.test(`${item.trackName} ${item.artistName} ${item.collectionName}`)) return 0;
    const found = names(item.artistName);
    const shared = wanted.filter((word) => found.includes(word)).length;
    if (shared < Math.min(wanted.length, found.length) / 2 || !shared) return 0;
    const track = plain(item.trackName);
    const close = track === song ? 2 : track.startsWith(`${song} `) || song.startsWith(`${track} `) ? 1 : 0;
    // Prefer the artist's own record over a compilation.
    return close && close * 2 + (/various artists/i.test(item.collectionArtistName ?? '') ? 0 : 1);
  };
  let best = null;
  let top = 0;
  for (const item of results ?? []) if (score(item) > top) { best = item; top = score(item); }
  if (!best) return null;
  try {
    const url = new URL(best.artworkUrl100);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.mzstatic.com')) return null;
    return url.href.replace(/\/\d+x\d+bb\./, '/300x300bb.');
  } catch { return null; }
}

export class Covers {
  constructor({ fetch: get = fetch } = {}) {
    this.fetch = get;
    this.known = new Map();
  }

  /** The cover as JPEG bytes, or null when there is no sure match. Throws when Apple can't be reached. */
  find(song) {
    const key = `${plain(song.title)}|${plain(song.artist)}`;
    if (!this.known.has(key)) {
      if (this.known.size >= LIMIT) this.known.delete(this.known.keys().next().value);
      const work = this.look(song);
      this.known.set(key, work);
      work.catch(() => this.known.delete(key)); // try again next time
    }
    return this.known.get(key);
  }

  async look({ title, artist }) {
    if (!names(artist).length) return null;
    const query = new URLSearchParams({ term: `${title} ${artist}`, media: 'music', entity: 'song', limit: '15' });
    const get = async (url) => {
      const response = await this.fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`Cover lookup answered ${response.status}`);
      return response;
    };
    const { results } = await (await get(`https://itunes.apple.com/search?${query}`)).json();
    const url = pickCover(results, { title, artist });
    return url ? Buffer.from(await (await get(url)).arrayBuffer()) : null;
  }
}

// Album covers from Apple's iTunes Search. It is free and needs no key.
// Only the song and artist are sent.
const plain = (text) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\b(feat|ft|featuring)\b.*$/, ' ').replace(/&/g, ' and ').replace(/['’.]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const names = (artist) => plain(artist).split(' ').filter((word) => word && !['the', 'and', 'a', 'of', 'with'].includes(word));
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

/** Calls work once per key and shares the answer. A failure is tried again next time. */
function remembered(map, key, work) {
  if (!map.has(key)) {
    if (map.size >= LIMIT) map.delete(map.keys().next().value);
    const answer = work();
    map.set(key, answer);
    answer.catch(() => map.delete(key));
  }
  return map.get(key);
}

/** Finds the song whose name and artist both appear in a video's title, however the title is written. */
const flat = (text) => ` ${plain(String(text ?? '').replace(/[()[\]]/g, ' '))} `;
export function pickNamed(results, videoTitle) {
  const all = flat(videoTitle);
  const fits = (results ?? []).filter((item) => {
    const [track, artist] = [plain(item?.trackName), plain(item?.artistName)];
    return track && artist && track !== artist && all.includes(` ${track} `) && all.replace(` ${track} `, ' ').includes(` ${artist.replace(/^the /, '')} `)
      && pickCover([item], { title: item.trackName, artist: item.artistName });
  });
  const best = fits.sort((a, b) => plain(b.trackName).length - plain(a.trackName).length)[0];
  return best ? { title: best.trackName.replace(/\s*[([].*$/, ''), artist: best.artistName } : null;
}
const CHATTER = /\b(?:karaoke|versions?|lyrics?|instrumental|official|video|audio|hd|4k|with|on screen|backing|vocals?|tracks?|made (?:popular|famous) by|in the style of|originally performed by|(?:higher|lower|original|male|female) key)\b/gi;

export class Covers {
  constructor({ fetch: get = fetch } = {}) {
    this.fetch = get;
    this.known = new Map();
    this.lists = new Map();
  }

  /** The cover as JPEG bytes, or null when there is no sure match. Throws when Apple can't be reached. */
  find(song) {
    return remembered(this.known, `${plain(song.title)}|${plain(song.artist)}`, async () => {
      const match = await this.match(song);
      return match ? Buffer.from(await (await this.get(match.url)).arrayBuffer()) : null;
    });
  }

  /** Many uploaders write "Song - Artist" instead of "Artist - Song", so both ways round are tried. */
  async match({ title, artist }) {
    if (!plain(title) || !names(artist).length) return null;
    const results = await this.search([plain(title), plain(artist)].sort().join('|'), `${title} ${artist}`);
    const url = pickCover(results, { title, artist });
    if (url) return { url, swapped: false };
    const other = pickCover(results, { title: artist, artist: title });
    return other && { url: other, swapped: true };
  }

  search(key, term) {
    return remembered(this.lists, key, async () => {
      const query = new URLSearchParams({ term, media: 'music', entity: 'song', limit: '15' });
      return (await (await this.get(`https://itunes.apple.com/search?${query}`)).json()).results ?? [];
    });
  }

  /** For titles that don't split neatly: looks for a real song in the whole title, then in its first part. */
  async named(videoTitle) {
    const words = (text) => text.replace(CHATTER, ' ').replace(/[^\p{L}\p{N}'’.]+/gu, ' ').trim();
    const [first] = String(videoTitle ?? '').split('|').filter((part) => words(part));
    for (const term of new Set([words(String(videoTitle ?? '').replace(/\(.*?\)|\[.*?\]/g, ' ')), words(first ?? '')])) {
      const found = term && pickNamed(await this.search(term.toLowerCase(), term), videoTitle);
      if (found) return found;
    }
    return null;
  }

  /** The songs with title and artist the right way round, where Apple's catalog is sure of it. Never fails. */
  async order(songs) {
    const pairs = new Set();
    const fix = async (song) => {
      const pair = [plain(song.title), plain(song.artist)].sort().join('|');
      if (pairs.size >= 3 && !pairs.has(pair)) return song; // most results are versions of the same song
      pairs.add(pair);
      try {
        const match = await this.match(song);
        if (match) return match.swapped ? { ...song, title: song.artist, artist: song.title } : song;
        return { ...song, ...(song.videoTitle && await this.named(song.videoTitle)) };
      } catch { return song; }
    };
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, 2500); });
    const fixed = await Promise.all(songs.map((song) => Promise.race([fix(song), late.then(() => song)])));
    clearTimeout(timer);
    return fixed;
  }

  async get(url) {
    const response = await this.fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(`Cover lookup answered ${response.status}`);
    return response;
  }
}

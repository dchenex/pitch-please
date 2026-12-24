const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** YouTube's search results arrive with HTML entities in the titles. */
export const decode = (value) =>
  String(value ?? '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const point = dec ? Number(dec) : parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });

const NOISE = /karaoke|instrumental|backing track|lyrics?|sing[- ]?along|minus one|vocals?|official|remaster|version|video|\bhd\b|\b4k\b|\bkey\b/i;

/**
 * Splits a karaoke video's title into song and artist. Uploaders have no shared
 * format, so this is a guess that the singer can flip or fix before queueing.
 */
export function splitTitle(raw) {
  let title = decode(raw).replace(/\s+/g, ' ').trim();
  const original = title;
  let artist = '';
  const style = title.match(/\b(?:in the style of|made famous by|originally performed by|as made famous by)\s+([^()[\]|]+)/i);
  if (style) {
    artist = style[1].replace(/^["“](.+?)["”].*$/, '$1').split(/\s+[-–—]\s+|\s+with\s+lyrics/i)[0];
    title = title.replace(style[0], ' ');
  }
  title = title
    .replace(/[([{]([^()[\]{}]*)[)\]}]/g, (all, inside) => (!inside.trim() || NOISE.test(inside) ? ' ' : all))
    .split(/\s*[|•]\s*|\s+\/\/\s+/)
    .filter((part) => part.trim())
    .filter((part, i) => i === 0 || !NOISE.test(part))
    .join(' - ');
  const parts = title
    .split(/\s+[-–—]+\s+|\s+[-–—]+$|^[-–—]+\s+/)
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const kept = parts.filter((part) => !/^(?:karaoke|instrumental|lyrics?|hd|4k)\b.*$|^.*\bkaraoke(?: version| video| instrumental)?$/i.test(part));
  const strip = (part) => tidy(part.replace(/\b(?:karaoke|instrumental)\b(?:\s+(?:version|video|with lyrics|lyrics))?/gi, ' '));
  const names = (kept.length ? kept : parts.map(strip)).map(tidy).filter(Boolean);
  if (artist) return { title: names[0] || original, artist: tidy(artist) };
  if (names.length > 1) return { title: names[1], artist: names[0] }; // "Artist - Song" is the usual order
  const by = names[0]?.match(/^(.+?)\s+by\s+(.+)$/i);
  if (by) return { title: by[1], artist: by[2] };
  return { title: names[0] || original, artist: '' };
}

const tidy = (part) => part.replace(/\s+/g, ' ').replace(/^[\s"“”'‘*-]+(?=\w)|[\s"“”*,-]+$/g, '').trim();

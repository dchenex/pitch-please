const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** YouTube's search results arrive with HTML entities in the titles. */
export const decode = (value) =>
  String(value ?? '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const point = dec ? Number(dec) : parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });

const NOISE = /karaoke|instrumental|backing track|lyrics?|sing[- ]?along|minus one|vocals?|official|remaster|version|video|\bhd\b|\b4k\b|\bkey\b|\b(?:fe)?male\b|^\s*(?:higher|lower)\s*$|^\s*[+-]\d+\s*$/i;

// Words about the recording rather than the song. "Higher" or "Female" alone may be the
// song's real name, so those only go together with a word like "key" or "version".
const PHRASES = [
  /\b(?:in\s+)?(?:an?\s+|the\s+)?(?:(?:original|higher|lower|high|low|male|female)[\s/&,]+)+(?:key|version|pitch|range|vocals?|singers?|voices?)\b/gi,
  /\bfor\s+(?:(?:fe)?male[\s/&]*)+$/gi,
  /(?:^|\s)[+-]\d+\s*(?:keys?|semitones?|steps?)\b/gi,
  /\b(?:in\s+)?(?:the\s+)?key\s+of\s+[A-G](?:#|b|♯|♭)?(?:\s*(?:major|minor))?(?=\s|$)/gi,
  /\b(?:karaoke|instrumental)\b(?:\s+(?:version|video|track|with lyrics|lyrics))*/gi,
  /\bwith\s+(?:on[- ]screen\s+)?lyrics\b/gi
];
const GENDERED = /\b(?:fe)?male\s+(?=karaoke|instrumental)|(?<=\b(?:karaoke|instrumental)\s+)(?:fe)?male\b/gi;
const strip = (part) => {
  if (/^low key$/i.test(part)) return part; // a real title, unlike "Lower Key"
  const plain = tidy(PHRASES.reduce((text, phrase) => text.replace(phrase, ' '), part));
  // "Hello Female Karaoke" loses both words, but "Female Karaoke" is the song "Female".
  return tidy(PHRASES.reduce((text, phrase) => text.replace(phrase, ' '), part.replace(GENDERED, ' '))) || plain;
};
const BARE = /^(?:(?:fe)?male|higher|lower|hd|4k|lyrics?)$/i;
const CHANNEL = /^(?:zoom|sing king|karafun|stingray|party tyme|sunfly|mr entertainer|singalong)(?:\s+karaoke)?$/i;
const FROM = /^karaoke\b.*\b(?:from|by)\b/i;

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
  let names = parts.filter((part) => !CHANNEL.test(part) && !FROM.test(part))
    .map((part) => ({ part, name: strip(part) })).filter(({ name }) => name);
  // With a song and an artist found, leftovers like "Female" or "Someone's Karaoke" are not names.
  const sure = names.filter(({ part, name }) => !BARE.test(name) && !/\bkaraoke$/i.test(part));
  if (sure.length > 1 || (artist && sure.length)) names = sure;
  names = names.map(({ name }) => name);
  if (!names.length && parts.length) names = [tidy(parts[0])];
  if (artist) return { title: names[0] || original, artist: tidy(artist) };
  if (names.length > 1) return { title: names[1], artist: names[0] }; // "Artist - Song" is the usual order
  const by = names[0]?.match(/^(.+?)\s+by\s+(.+)$/i);
  if (by) return { title: by[1], artist: by[2] };
  return { title: names[0] || original, artist: '' };
}

const tidy = (part) => part.replace(/\s+/g, ' ').replace(/^[\s"“”'‘*-]+(?=\w)|[\s"“”*,-]+$/g, '').trim();

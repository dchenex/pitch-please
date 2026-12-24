const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** YouTube's search results arrive with HTML entities in the titles. */
export const decode = (value) =>
  String(value ?? '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const point = dec ? Number(dec) : parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });

/** How many single-letter slips (added, missing, wrong or swapped) separate two words. */
function slips(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

/** Spells misspelled labels the usual way: "Karoke Intrumentals" becomes "karaoke instrumental". */
function spell(title) {
  return title
    .replace(/カラオケ|노래방|卡拉\s*ok|караоке/giu, ' karaoke ')
    .replace(/[\p{L}\p{M}]+/gu, (word, at) => {
      const plain = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      // The extra checks keep real words that are nearly the same: "karate", "instrument", "flower".
      if (/^[kc]/.test(plain) && /o[ak]/.test(plain) && slips(plain, 'karaoke') <= 2) return 'karaoke';
      if (/^i.*[ae]le?s?$/.test(plain) && slips(plain, 'instrumental') <= 2) return 'instrumental';
      if (/^fe?m/.test(plain) && !['female', 'females', 'femme'].includes(plain) && slips(plain, 'female') <= 1) return 'female';
      if (/^[\s-]+keys?\b/i.test(title.slice(at + word.length))) {
        if (/^h/.test(plain) && plain !== 'higher' && slips(plain, 'higher') <= 1) return 'higher';
        if (/^lo/.test(plain) && plain !== 'lower' && slips(plain, 'lower') <= 1) return 'lower';
      }
      return word;
    });
}

const NOISE = /karaoke|instrumental|\binst(?:r|ru)?\b|backing track|lyrics?|sing[- ]?along|minus one|vocals?|official|remaster|version|video|\bhd\b|\b4k\b|\bkeys?\b|\b(?:fe)?males?\b|^\s*(?:higher|lower)\s*$|^\s*[+-]\s?\d+\s*$|\b(?:semi)?tones?\b|\boctaves?\b|\btransposed\b|\bpitched\b|\buvr\b/i;

// Words about the recording rather than the song. "Higher" or "Female" alone may be the
// song's real name, so those only go together with a word like "key" or "version".
const WHO = "(?:fe)?males?|m[ae]n(?:['’]?s)?|wom[ae]n(?:['’]?s)?|girls?|boys?|lad(?:y|ies)|gents?";
const PHRASES = [
  new RegExp(`\\b(?:in\\s+)?(?:an?\\s+|the\\s+)?(?:(?:original|orig|higher|lower|high|hi|low|lowered|raised|${WHO})['’]?[\\s/&,-]+)+(?:keys?|versions?|ver|pitch|range|vocals?|singers?|voices?|octaves?)\\b\\.?`, 'gi'),
  new RegExp(`\\bfor\\s+(?:(?:${WHO})[\\s/&]*)+$`, 'gi'),
  /(?:(?:^|\s)[+-]?\s?\d+\s*)?\b(?:keys?|(?:semi|half\s)?tones?|half[- ]?steps?|octaves?|pitch(?:ed)?|transposed)\s*:?\s*(?:higher|lower|up|down|(?:fe)?male)\b/gi,
  /(?:^|\s)[+-]\s?\d+\s*(?:keys?|(?:semi)?tones?|(?:half[- ]?)?steps?)\b/gi,
  /\b(?:in\s+)?(?:the\s+)?key\s+of\s+[A-G](?:#|b|♯|♭)?(?:\s*(?:major|minor))?(?=\s|$)/gi,
  /\b(?:karaoke|instrumental)\b(?:[\s-]+(?:version|ver|video|track|with lyrics(?: on[- ]screen)?|lyrics(?: on[- ]screen)?)\b\.?)*/gi,
  /\b(?:backing tracks?|off[- ]vocals?|(?:no|without|minus) (?:lead )?vocals?)\b|\binstr?\b\.?$/gi,
  /\bwith\s+(?:on[- ]screen\s+)?lyrics\b(?:\s+on[- ]screen\b)?/gi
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
  let title = spell(decode(raw))
    .replace(/(?:\p{Extended_Pictographic}\uFE0F?\s*)+karaoke\b.*$/iu, '') // "Africa 🎤 Karaoke ⚡Rock 80's"
    .replace(/(?![❤♥])\p{Extended_Pictographic}\uFE0F?/gu, ' ')
    .replace(/(?<!\w)@\w+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const original = decode(raw).replace(/\s+/g, ' ').trim();
  let artist = '';
  const style = title.match(/\b(?:in the style of|(?:as )?made (?:famous|popular) by|popular(?:i[sz]ed)? by|(?:as |originally )?(?:performed|sung) by)\s+([^()[\]|]+)/i);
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

const nameKey = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/^the\s+|[^\p{L}\p{N}&,\s]/gu, '').trim();
const acts = (name) => [nameKey(name), ...nameKey(name).split(/\s*(?:&|,|\b(?:feat|ft|and)\b)\s*/)].filter(Boolean);

/**
 * Some channels write "Song - Artist" instead. Across a few hundred songs that shows: singers come back while
 * songs don't, and other channels know the same singers. Turns the songs of such channels around.
 */
export function turnAround(songs) {
  const channels = new Map();
  for (const song of songs) {
    if (!song.title || !song.artist) continue;
    if (!channels.has(song.channelId)) channels.set(song.channelId, []);
    channels.get(song.channelId).push(song);
  }
  const different = (list, field) => new Set(list.map((song) => nameKey(song[field]))).size;
  const lists = [...channels.values()].filter((list) => list.length >= 10); // too few to tell
  const usual = lists.filter((list) => different(list, 'artist') <= different(list, 'title') * .95).flat();
  const artists = new Set(usual.flatMap((song) => acts(song.artist)));
  const titles = new Set(usual.map((song) => nameKey(song.title)));
  const looksLikeArtist = (name) => acts(name).some((act) => artists.has(act)) - titles.has(nameKey(name));
  const known = new Set(usual);
  for (const list of lists.filter(([song]) => !known.has(song))) {
    const signs = list.map((song) => Math.sign(looksLikeArtist(song.title) - looksLikeArtist(song.artist))); // 1 when it is the wrong way round
    const most = Math.sign(signs.reduce((sum, sign) => sum + sign, 0)) || Math.sign(different(list, 'artist') - different(list, 'title'));
    list.forEach((song, i) => { if ((signs[i] || most) > 0) [song.title, song.artist] = [song.artist, song.title]; });
  }
}

const tidy = (part) => part.replace(/\s+/g, ' ').replace(/^[\s"“”'‘*-]+(?=\w)|[\s"“”*,-]+$/g, '').trim();

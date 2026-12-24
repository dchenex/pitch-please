import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { computerName, countryOf, wifiAddress } from '../lib/app.js';
import { fillLine } from '../lib/demo.js';
import { Library } from '../lib/library.js';
import { Rooms } from '../lib/rooms.js';
import { splitTitle, turnAround } from '../lib/titles.js';
import { isShort, playsIn, seconds, videoIdFrom, YouTube } from '../lib/youtube.js';
import { average, contrastWithWhite, shades } from '../public/color.js';
import { fakeYouTube } from './fake-youtube.js';

const song = (n) => ({ videoId: `video-${String(n).padStart(5, '0')}`, title: `Song ${n}`, artist: 'Band' });
function party(names = ['Ana', 'Ben', 'Cy']) {
  const rooms = new Rooms();
  const { code, hostToken } = rooms.create('Test');
  const guests = names.map((name) => rooms.join(code, name));
  guests.forEach((guest, i) => rooms.submit(code, guest.token, song(i)));
  const host = (action, extra) => rooms.host(code, hostToken, { action, ...extra });
  return { rooms, code, guests, host, view: () => rooms.view(code) };
}
const titles = (view) => view.queue.map((entry) => entry.title);

test('songs play in order and a second tap on End does nothing', () => {
  const { host, view } = party();
  const first = view().queue[0].id;
  host('start', { id: first });
  assert.equal(view().now.title, 'Song 0');
  assert.throws(() => host('start', { id: view().queue[0].id }), /no longer next/);
  host('finish', { id: first });
  host('start', { id: view().nextId });
  host('finish', { id: first });
  assert.equal(view().now.title, 'Song 1');
});

test('a guest can have two songs waiting besides the one that is up or on stage, and more on a list', () => {
  const { rooms, code, guests, host, view } = party(['Ana', 'Ben']);
  const [ana, ben] = guests.map((guest) => guest.token);
  const list = () => view().lists.map((entry) => entry.title);
  const first = view().nextId;
  for (const n of [5, 6]) rooms.submit(code, ana, song(n)); // up: these go to the back
  assert.deepEqual(titles(view()), ['Song 0', 'Song 1', 'Song 5', 'Song 6']);
  for (const n of [7, 8]) rooms.submit(code, ana, song(n)); // no room: these wait on the list
  assert.equal(view().queue.length, 4);
  assert.deepEqual(list(), ['Song 7', 'Song 8']);
  host('start', { id: first });
  assert.deepEqual(titles(view()), ['Song 1', 'Song 5', 'Song 6']);
  rooms.leave(code, ben, view().queue[1].id); // someone else's song stays
  assert.equal(view().queue.length, 3);
  rooms.leave(code, ana, view().queue[2].id); // a spot opens, and the list's first song takes it
  assert.deepEqual(titles(view()), ['Song 1', 'Song 5', 'Song 7']);
  assert.deepEqual(list(), ['Song 8']);
  rooms.leave(code, ana);
  assert.deepEqual([titles(view()), list()], [['Song 1'], []]);
  rooms.submit(code, ben, song(9), 'Dee');
  assert.equal(view().queue.at(-1).singer, 'Ben and Dee');
});

test("songs come off a guest's list as they sing, behind everyone who waited", () => {
  const { rooms, code, guests, host, view } = party(['Ana', 'Ben']);
  const ana = guests[0].token;
  for (const n of [2, 3, 4, 5]) rooms.submit(code, ana, song(n));
  const sung = [];
  while (view().nextId) {
    const { nextId, queue } = view();
    assert.ok(queue.filter((entry) => entry.singer === 'Ana' && entry.id !== nextId).length <= 2);
    host('start', { id: nextId });
    sung.push(view().now.title);
    host('finish', { id: nextId });
  }
  assert.deepEqual(sung, ['Song 0', 'Song 1', 'Song 2', 'Song 3', 'Song 4', 'Song 5']);
  assert.deepEqual(view().lists, []);
});

test('guests can move and drop songs on their own list, and nobody else can', () => {
  const { rooms, code, guests, view } = party(['Ana', 'Ben']);
  const [ana, ben] = guests.map((guest) => guest.token);
  for (const n of [2, 3, 4, 5, 6]) rooms.submit(code, ana, song(n));
  for (const n of [7, 8, 9]) rooms.submit(code, ben, song(n));
  const list = (at) => view().lists.filter((entry) => entry.guestId === guests[at].id).map((entry) => entry.title);
  const id = (title) => view().lists.find((entry) => entry.title === title).id;
  assert.deepEqual([list(0), list(1)], [['Song 4', 'Song 5', 'Song 6'], ['Song 8', 'Song 9']]);
  rooms.arrange(code, ana, id('Song 6'), 0);
  rooms.arrange(code, ana, id('Song 4'), 99);
  rooms.arrange(code, ben, id('Song 6'), 1);
  rooms.leave(code, ben, id('Song 6'));
  assert.deepEqual([list(0), list(1)], [['Song 6', 'Song 5', 'Song 4'], ['Song 8', 'Song 9']]);
  rooms.leave(code, ana, id('Song 5'));
  assert.deepEqual(list(0), ['Song 6', 'Song 4']);
  rooms.leave(code, ana, view().queue.at(-2).id); // the new first one takes the spot
  assert.equal(view().queue.at(-1).title, 'Song 6');
});

test('undo works after a song from the list took the place, and a list has an end', () => {
  const { rooms, code, guests, host, view } = party(['Ana', 'Ben']);
  const ana = guests[0].token;
  for (const n of [2, 3, 4]) rooms.submit(code, ana, song(n));
  const gone = view().queue[2];
  assert.equal(gone.title, 'Song 2');
  host('remove', { id: gone.id });
  assert.deepEqual(titles(view()), ['Song 0', 'Song 1', 'Song 3', 'Song 4']);
  host('undo', { id: gone.id });
  assert.deepEqual(titles(view()), ['Song 0', 'Song 1', 'Song 2', 'Song 3']);
  assert.deepEqual(view().lists.map((entry) => entry.title), ['Song 4']);
  for (let n = 0; n < 19; n++) rooms.submit(code, ana, song(9));
  assert.throws(() => rooms.submit(code, ana, song(9)), /list is full/);
});

test('phones can tell a removed song from one that was sung', () => {
  const { host, view } = party();
  const [a, b] = view().queue;
  host('start', { id: a.id });
  host('finish', { id: a.id });
  assert.deepEqual(view().taken, []);
  host('remove', { id: b.id });
  assert.deepEqual(view().taken, [b.id]);
  host('undo', { id: b.id });
  assert.deepEqual(view().taken, []);
});

test('a video that will not play is skipped for good and the party goes on', () => {
  const { rooms, code, guests, host, view } = party();
  const { nextId: id, queue: [first, second] } = view();
  rooms.submit(code, guests[1].token, first);
  const twin = view().queue.at(-1).id;
  host('start', { id });
  host('blocked', { id });
  assert.equal(view().nextId, second.id);
  assert.deepEqual(view().unplayable, [id, twin]);
  assert.equal(view().notice.title, first.title);
  assert.ok(!view().queue.some((entry) => entry.videoId === first.videoId));
  assert.throws(() => rooms.submit(code, guests[0].token, first), /can't be played/);
});

test('a video that failed on one phone is not offered or accepted again', async () => {
  const { rooms, code, guests } = party();
  assert.throws(() => rooms.unplayable(code, 'stranger', 'aaaaaaaaaa4'), /Join the party/);
  rooms.unplayable(code, guests[0].token, 'aaaaaaaaaa4');
  const library = new Library({ youtube: new YouTube({ key: 'k', fetch: fakeYouTube().fetch }), channels: ['good'] });
  assert.equal((await library.instant('jolene', rooms.get(code))).length, 0);
  assert.throws(() => rooms.submit(code, guests[1].token, { videoId: 'aaaaaaaaaa4', title: 'Jolene' }), /can't be played/);
});

test('videos that do not play in the party country are left out', async () => {
  const fake = fakeYouTube();
  const fetch = async (url) => {
    const response = await fake.fetch(url);
    if (!String(url).includes('/videos?')) return response;
    const body = await response.json();
    for (const item of body.items) if (item.id === 'aaaaaaaaaa4') item.contentDetails = { ...item.contentDetails, regionRestriction: { blocked: ['US'] } };
    return new Response(JSON.stringify(body));
  };
  const youtube = new YouTube({ key: 'k', fetch });
  const library = new Library({ youtube, channels: ['good'] });
  const count = async (country) => (await library.instant('jolene', { country })).length;
  assert.deepEqual([await count('US'), await count('CA'), await count('')], [0, 1, 1]);
  assert.ok(!('regions' in (await library.instant('jolene', {}))[0]));
  await assert.rejects(youtube.lookup('https://youtu.be/aaaaaaaaaa4', 'US'), /can't play/);
  assert.ok(playsIn({ regions: { allowed: ['US'] } }, 'US') && !playsIn({ regions: { allowed: ['GB'] } }, 'US'));
  const from = (headers) => countryOf({ headers });
  assert.deepEqual([from({ 'cf-ipcountry': 'CA', 'accept-language': 'en-US' }), from({ 'accept-language': 'en-US,en;q=0.9' }), from({ 'cf-ipcountry': 'XX' }), from({ 'accept-language': 'en' })], ['CA', 'US', '', '']);
});

test('songs that were sung are kept, newest first, but not videos that failed', () => {
  const { host, view } = party();
  for (let i = 0; i < 2; i++) {
    const id = view().nextId;
    host('start', { id });
    host('finish', { id });
  }
  const id = view().nextId;
  host('start', { id });
  host('blocked', { id });
  assert.deepEqual(view().history.map((song) => song.title), ['Song 1', 'Song 0']);
  assert.ok(!('guestId' in view().history[0]));
});

test('guests can leave the line', () => {
  const { rooms, code, guests, view } = party();
  rooms.leave(code, guests[1].token);
  assert.deepEqual(titles(view()), ['Song 0', 'Song 2']);
});

test('the host can reorder, remove and undo; guests cannot', () => {
  const { rooms, code, guests, host, view } = party();
  const [a, , c] = view().queue;
  host('move', { id: c.id, index: 0 });
  assert.deepEqual(titles(view()), ['Song 2', 'Song 0', 'Song 1']);
  host('remove', { id: a.id });
  host('undo', { id: a.id });
  assert.deepEqual(titles(view()), ['Song 2', 'Song 0', 'Song 1']);
  for (const token of [guests[0].token, '', undefined]) assert.throws(() => rooms.host(code, token, { action: 'remove', id: a.id }), /Only the host/);
});

test('a party that ended leaves the list of what was sung, for two days', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pp-')), 'rooms.json');
  let now = 1000;
  const rooms = new Rooms({ file, now: () => now });
  const { code, hostToken } = rooms.create('NYE');
  const guest = rooms.join(code, 'Ana');
  const host = (action, id) => rooms.host(code, hostToken, { action, id });
  for (let i = 0; i < 60; i++) {
    rooms.submit(code, guest.token, { videoId: i === 58 ? 'bbbbbbbbbb1' : 'aaaaaaaaaa1', title: `Song ${i}`, artist: 'A' }, i ? '' : 'Ben');
    const id = rooms.view(code).nextId;
    host('start', id);
    if (i < 58) host('finish', id);
    if (i === 58) host('blocked', id);
  } // the last one is still on stage
  assert.equal(rooms.view(code).history.length, 50);
  assert.throws(() => rooms.recap(code), { status: 404 }); // not while it runs
  rooms.end(code, hostToken);
  rooms.save();
  for (const from of [rooms, new Rooms({ file, now: () => now })]) {
    const { name, songs } = from.recap(code.toLowerCase());
    assert.equal(name, 'NYE');
    assert.deepEqual([songs.length, songs[0].title, songs[0].singer, songs[58].title], [59, 'Song 0', 'Ana and Ben', 'Song 59']);
    assert.equal(songs[0].guestId, guest.id);
    assert.equal(from.song(code, songs[0].id).title, 'Song 0');
    assert.throws(() => from.view(code), { status: 404 });
    assert.ok(!JSON.stringify(from.recap(code)).includes(guest.token));
  }
  now += 49 * 60 * 60 * 1000;
  assert.throws(() => rooms.recap(code), { status: 404 });
});

test('only the host can end the party, and every screen hears about it', () => {
  const { rooms, code, guests } = party();
  const { code: other } = rooms.create('Other');
  const heard = [];
  rooms.watch(code, (view) => heard.push(view));
  assert.throws(() => rooms.end(code, guests[0].token), { status: 403 });
  assert.equal(heard.length, 0);
  rooms.end(code, rooms.get(code).hostToken);
  assert.deepEqual(heard, [{ ended: true }]);
  assert.throws(() => rooms.view(code), { status: 404 });
  assert.equal(rooms.view(other).name, 'Other');
});

test("the host's phone connects with a key that works once and runs out", () => {
  let now = 0;
  const rooms = new Rooms({ now: () => now });
  const { code, hostToken } = rooms.create('Test');
  const guest = rooms.join(code, 'Ana');
  assert.throws(() => rooms.pair(code, guest.token), /Only the host/);
  assert.throws(() => rooms.claim(code, undefined), /already used or ran out/);
  const { key } = rooms.pair(code, hostToken);
  assert.ok(!JSON.stringify(rooms.view(code)).includes(key));
  assert.throws(() => rooms.claim(code, 'guess'), /already used/);
  assert.equal(rooms.claim(code, key).hostToken, hostToken);
  assert.throws(() => rooms.claim(code, key), /already used/);
  const late = rooms.pair(code, hostToken).key;
  now += 121000;
  assert.throws(() => rooms.claim(code, late), /ran out/);
});

test('a phone can only start songs once the big screen has been clicked', () => {
  const { rooms, code, guests, host, view } = party();
  const { nextId } = view();
  assert.throws(() => host('cue', { type: 'go', id: nextId }), /big screen once/);
  host('screen', { started: true, held: false });
  host('cue', { type: 'go', id: nextId });
  assert.deepEqual([view().cue.type, view().cue.song], ['go', nextId]);
  assert.throws(() => host('cue', { type: 'explode' }), /Unknown/);
  assert.throws(() => rooms.host(code, guests[0].token, { action: 'cue', type: 'pause' }), /Only the host/);
});

test('what guests see never includes a token', () => {
  const { rooms, code, guests, view } = party();
  const seen = JSON.stringify(view());
  for (const secret of [rooms.get(code).hostToken, ...guests.map((g) => g.token)]) assert.ok(!seen.includes(secret));
});

test('a party survives a restart', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pp-')), 'rooms.json');
  const rooms = new Rooms({ file });
  const { code } = rooms.create('');
  rooms.submit(code, rooms.join(code, 'Ana').token, song(1));
  rooms.save();
  assert.deepEqual(new Rooms({ file }).view(code), rooms.view(code));
});

test('finds the video in every kind of link and rejects the rest', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [`https://www.youtube.com/watch?v=${id}&t=3`, `youtu.be/${id}?si=x`, `https://m.youtube.com/watch?v=${id}`, `https://music.youtube.com/watch?v=${id}`, `https://youtube.com/shorts/${id}`, `https://www.youtube.com/embed/${id}`]) assert.equal(videoIdFrom(link), id, link);
  for (const link of ['', 'hello', `https://evil.com/watch?v=${id}`, `https://youtube.com.evil.com/watch?v=${id}`, 'https://youtu.be/short', 'https://youtube.com/@SingKing']) assert.equal(videoIdFrom(link), null, link);
});

test('"made popular by" names the artist', () => {
  assert.deepEqual(splitTitle('All I Want For Christmas Is You (Made Popular By Mariah Carey) [Karaoke Version]'), { title: 'All I Want For Christmas Is You', artist: 'Mariah Carey' });
});

test('reads the titles of the channels guests see most', () => {
  for (const [video, title, artist] of [
    ['Gloria Gaynor - I Will Survive (Karaoke Version) with Lyrics On Screen', 'I Will Survive', 'Gloria Gaynor'],
    ['McFly - I\'ve Got You (Karaoke Studio Version) (No Backing Vocals) with Lyrics On Screen', "I've Got You", 'McFly'],
    ["Toto - Africa 🎤 Karaoke ⚡Rock 80's", 'Africa', 'Toto'],
    ["Ramones - Merry Christmas (I Don't Want to Fight Tonight)🎄 Karaoke ⚡Rock 80's", "Merry Christmas (I Don't Want to Fight Tonight)", 'Ramones'],
    ['Radiohead • High And Dry (CC Karaoke / Instrumental) [UVR]', 'High And Dry', 'Radiohead'],
    ['Harry Styles - As It Was (Karaoke With Lyrics)@StingrayKaraoke', 'As It Was', 'Harry Styles'],
    ['Pink Floyd • Another Brick In The Wall [Part 2] (CC Karaoke) [UVR]', 'Another Brick In The Wall [Part 2]', 'Pink Floyd'],
    ['Ke$ha - Tik Tok (Karaoke Version)', 'Tik Tok', 'Ke$ha']
  ]) assert.deepEqual(splitTitle(video), { title, artist }, video);
});

test('channels that write the song before the artist are turned around, and the others are not', () => {
  const singers = ['ABBA', 'Queen', 'Adele', 'The Beatles'];
  const song = (channelId, first, second) => ({ channelId, artist: first, title: second });
  const usual = Array.from({ length: 24 }, (_, i) => song('usual', singers[i % 4], `Song ${i}`));
  const other = Array.from({ length: 24 }, (_, i) => song('other', `Tune ${i}`, i < 12 ? singers[i % 4] : 'Local Band'));
  const mixed = song('other', 'Beatles', 'Hey Jude'); // one the usual way round, in a channel that isn't
  const few = [song('few', 'Tune', 'ABBA')];
  turnAround([...usual, ...other, mixed, ...few]);
  assert.deepEqual([usual[0].artist, other[0].artist, other[20].artist, other[20].title, mixed.artist, few[0].artist], ['ABBA', 'ABBA', 'Local Band', 'Tune 20', 'Beatles', 'Tune']);
});

test('splits karaoke titles into song and artist', () => {
  const cases = {
    "Journey - Don&#39;t Stop Believin&#39; (Karaoke Version)": ["Don't Stop Believin'", 'Journey'],
    'Adele - Someone Like You | Karaoke Version | KaraFun': ['Someone Like You', 'Adele'],
    'Dancing Queen in the Style of "ABBA" with lyrics (no lead vocal)': ['Dancing Queen', 'ABBA'],
    'ABBA - Dancing Queen - Karaoke Version from Zoom Karaoke': ['Dancing Queen', 'ABBA'],
    'Queen - Bohemian Rhapsody (Official Video Remastered)': ['Bohemian Rhapsody', 'Queen'],
    'Jolene by Dolly Parton (Karaoke)': ['Jolene', 'Dolly Parton'],
    'Wannabe karaoke': ['Wannabe', ''],
    // Words about the recording go, with or without brackets.
    'Adele - Hello (Higher Key) Karaoke': ['Hello', 'Adele'],
    'Adele - Hello Lower Key Karaoke Instrumental': ['Hello', 'Adele'],
    'Adele - Hello (Karaoke Instrumental) [Female Key]': ['Hello', 'Adele'],
    'Adele - Hello - Female - Karaoke': ['Hello', 'Adele'],
    'Adele - Hello Female Karaoke': ['Hello', 'Adele'],
    'Adele - Hello Karaoke Male Version': ['Hello', 'Adele'],
    'Adele - Hello (Male)': ['Hello', 'Adele'],
    'Adele - Hello -3 Semitones (Instrumental)': ['Hello', 'Adele'],
    'Adele - Hello in the key of F# minor | Karaoke': ['Hello', 'Adele'],
    'Adele - Hello Male/Female Key': ['Hello', 'Adele'],
    'Dancing Queen Karaoke - ABBA': ['ABBA', 'Dancing Queen'],
    'Karaoke Jolene': ['Jolene', ''],
    'Adele - Hello - Sing King Karaoke': ['Hello', 'Adele'],
    'KARAOKE | Adele - Hello': ['Hello', 'Adele'],
    // Misspellings, plurals, other wordings and other languages.
    'Adele - Hello (Karoke Verison)': ['Hello', 'Adele'],
    'Adele - Hello Kareoke': ['Hello', 'Adele'],
    'Adele - Hello karoake Intrumental': ['Hello', 'Adele'],
    'Adele - Hello Karaokê': ['Hello', 'Adele'],
    'Adele - Hello カラオケ': ['Hello', 'Adele'],
    'Adele - Hello Instrumentals': ['Hello', 'Adele'],
    'Adele - Hello (Inst.)': ['Hello', 'Adele'],
    'Adele - Hello Higher-Key': ['Hello', 'Adele'],
    'Adele - Hello Hgher Key Karaoke': ['Hello', 'Adele'],
    'Adele - Hello in a Lowered Key': ['Hello', 'Adele'],
    'Adele - Hello 2 keys lower': ['Hello', 'Adele'],
    'Adele - Hello Key Up (Karaoke)': ['Hello', 'Adele'],
    'Adele - Hello (Transposed -2)': ['Hello', 'Adele'],
    "Adele - Hello Women's Key": ['Hello', 'Adele'],
    'Adele - Hello Men’s Version Karaoke': ['Hello', 'Adele'],
    'Adele - Hello (Femal Version)': ['Hello', 'Adele'],
    'Adele - Hello Backing Track No Vocals': ['Hello', 'Adele'],
    // Songs that are really called that keep their names.
    'Creed - Higher (Karaoke Version)': ['Higher', 'Creed'],
    'Steve Winwood - Higher Love (Lower Key Karaoke)': ['Higher Love', 'Steve Winwood'],
    'Keith Urban - Female (Karaoke)': ['Female', 'Keith Urban'],
    'Keith Urban - Female Karaoke': ['Female', 'Keith Urban'],
    'Ally Brooke - Low Key (Karaoke)': ['Low Key', 'Ally Brooke'],
    'Alicia Keys - No One Karaoke': ['No One', 'Alicia Keys'],
    'BABYMETAL - Karate (Karaoke)': ['Karate', 'BABYMETAL'],
    'Coldplay - Higher Power Karaoke': ['Higher Power', 'Coldplay'],
    'Moby - Flower Karaoke': ['Flower', 'Moby'],
    "Shania Twain - Man! I Feel Like a Woman! (Karaoke)": ['Man! I Feel Like a Woman!', 'Shania Twain'],
    'Boys Like Girls - The Great Escape Karaoke': ['The Great Escape', 'Boys Like Girls'],
    'Carole King - Tapestry Karaoke': ['Tapestry', 'Carole King'],
    'Cyndi Lauper - Girls Just Want to Have Fun Karaoke': ['Girls Just Want to Have Fun', 'Cyndi Lauper'],
    'Tones and I - Dance Monkey (Karaoke)': ['Dance Monkey', 'Tones and I'],
    'Beyoncé - Déjà Vu (Karaoke)': ['Déjà Vu', 'Beyoncé'],
    'The Buggles - Video Killed the Radio Star (Karaoke)': ['Video Killed the Radio Star', 'The Buggles']
  };
  for (const [raw, [title, artist]] of Object.entries(cases)) assert.deepEqual(splitTitle(raw), { title, artist }, raw);
});

test('reads video lengths', () => {
  assert.equal(seconds('PT4M5S'), 245);
  assert.equal(seconds('PT1H'), 3600);
  assert.equal(seconds(undefined), 0);
});

test('the page is a tad darker than the cover and white text stays readable', () => {
  assert.deepEqual(average([10, 20, 30, 255, 30, 40, 50, 255]).map(Math.round), [20, 30, 40]);
  const [red, green] = average([200, 20, 20, 255, 0, 0, 0, 255, 255, 255, 255, 255]); // red on a black and white cover
  assert.ok(red > 150 && green < 60);
  assert.deepEqual(shades([40, 80, 100]), { panel: [40, 80, 100], page: [33, 66, 82] });
  for (const rgb of [[255, 255, 255], [250, 230, 40], [0, 0, 0], [120, 200, 120]]) {
    const { panel, page } = shades(rgb);
    assert.ok(contrastWithWhite(panel) >= 4.5 && contrastWithWhite(page) > contrastWithWhite(panel), String(rgb));
  }
});

test('repeated searches cost one YouTube search', async () => {
  const { fetch, calls } = fakeYouTube();
  const youtube = new YouTube({ key: 'k', fetch });
  const [a, b] = await Promise.all([youtube.search('Mr Brightside'), youtube.search(' mr  brightside ')]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.map((s) => s.title), ['Mr. Brightside']);
  assert.equal(calls.filter((c) => c.path === 'search').length, 1);
});

test('used-up searches are explained and not remembered', async () => {
  let refuse = true;
  const fake = fakeYouTube();
  const youtube = new YouTube({ key: 'k', fetch: (...args) => (refuse ? new Response(JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }] } }), { status: 403 }) : fake.fetch(...args)) });
  await assert.rejects(async () => youtube.search('hello'), /used up/);
  refuse = false;
  assert.equal((await youtube.search('hello')).length, 1);
});

test('pasted links work without a key and say why a video is refused', async () => {
  const youtube = new YouTube({ fetch: fakeYouTube().fetch });
  assert.equal((await youtube.lookup('https://youtu.be/aaaaaaaaaa4')).artist, 'Dolly Parton');
  await assert.rejects(youtube.lookup('https://youtu.be/aaaaaaaaaa5'), /can't play outside YouTube/);
  await assert.rejects(youtube.lookup('https://example.com'), /doesn't look like/);
});

test('with a key, pasted links that are too long or blocked are refused', async () => {
  const youtube = new YouTube({ key: 'k', fetch: fakeYouTube().fetch });
  assert.equal((await youtube.lookup('https://youtu.be/aaaaaaaaaa4')).seconds, 245);
  await assert.rejects(youtube.lookup('https://youtu.be/aaaaaaaaaa6'), /longer than 12 minutes/);
  await assert.rejects(youtube.lookup('https://youtu.be/aaaaaaaaaa5'), /can't play outside YouTube/);
});

test('playlist matches survive when YouTube searches run out', async () => {
  const fake = fakeYouTube();
  const fetch = (url, ...rest) => (String(url).includes('/search?') ? new Response(JSON.stringify({ error: { errors: [{ reason: 'quotaExceeded' }] } }), { status: 403 }) : fake.fetch(url, ...rest));
  const library = new Library({ youtube: new YouTube({ key: 'k', fetch }), channels: ['good'] });
  const { songs, more } = await library.search('jolene', {});
  assert.deepEqual([songs.map((item) => item.title), more], [['Jolene'], true]);
  await assert.rejects(library.search('brightside', {}), /used up/);
});

test('a match in the playlists spends no YouTube search, unless the guest asks', async () => {
  const { fetch, calls } = fakeYouTube();
  const library = new Library({ youtube: new YouTube({ key: 'k', fetch }), channels: ['good'] });
  const searches = () => calls.filter(({ path }) => path === 'search').length;
  const near = await library.search('jolene', {});
  assert.deepEqual([near.songs.map((song) => song.title), near.more, searches()], [['Jolene'], true, 0]);
  const wide = await library.search('jolene', {}, true);
  assert.deepEqual([wide.songs.map((song) => song.title), wide.more, searches()], [['Mr. Brightside'], false, 1]);
  assert.deepEqual((await library.search('jolene', { failed: ['ccccccccccc'] }, true)).songs, []);
});

test('playlists leave out channels and videos that cannot be embedded', async () => {
  const { fetch, calls } = fakeYouTube();
  const library = new Library({ youtube: new YouTube({ key: 'k', fetch }), channels: ['good', 'blocked', '@gone'] });
  const lists = await library.playlists({});
  assert.deepEqual(lists.map((l) => [l.channel, l.count]), [['good', 4]]); // one per channel
  assert.equal((await library.playlist('good-hits', {})).length, 4);
  const before = calls.length;
  await library.playlists({});
  assert.equal(calls.length, before);
});

test("shows each channel's longest playlist, however far down YouTube lists it, and reads past the first 50 songs", async () => {
  const sizes = { short: 6, blocked: 150, big: 250, long: 700, middle: 30 };
  const names = Object.keys(sizes);
  const page = (all, q) => ({ items: all.slice(+(q.pageToken ?? 0), +(q.pageToken ?? 0) + 50), ...(all.length > +(q.pageToken ?? 0) + 50 ? { nextPageToken: String(+(q.pageToken ?? 0) + 50) } : {}) });
  const youtube = new YouTube({ key: 'k' });
  youtube.get = async (path, q) => {
    if (path === 'channels') return { items: [{ id: 'c', snippet: { title: 'Channel' } }] };
    if (path === 'playlists') return page([...Array(55).fill({ id: 'tiny', snippet: { title: 'tiny' }, contentDetails: { itemCount: 1 } }), ...names.map((name) => ({ id: name, snippet: { title: name }, contentDetails: { itemCount: sizes[name] } }))], q);
    if (path === 'playlistItems') return page(Array.from({ length: sizes[q.playlistId] }, (_, i) => ({ contentDetails: { videoId: `${names.indexOf(q.playlistId)}${String(i).padStart(10, '0')}` } })), q);
    const ids = q.id.split(',');
    assert.ok(ids.length <= 50);
    return { items: ids.map((id) => ({ id, snippet: { title: `Band - Song ${id}` }, status: { embeddable: !id.startsWith('1') || id.endsWith('00') }, contentDetails: { duration: 'PT3M' } })) };
  };
  const library = new Library({ youtube, channels: ['c'] });
  assert.deepEqual((await library.playlists({})).map((list) => [list.title, list.count]), [['long', 200]]); // the blocked one has only 2 that play
  assert.equal((await library.playlist('long', {})).length, 200);
});

test('playlists are read ahead of time and kept for the next start', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pp-')), 'data', 'playlists.json');
  const fake = fakeYouTube();
  const youtube = new YouTube({ key: 'k', fetch: fake.fetch });
  const first = new Library({ youtube, channels: ['good'], file });
  first.warm();
  assert.ok(fake.calls.length);
  assert.ok((await first.playlists({}))[0].songs.length >= 3);
  while (!existsSync(file)) await new Promise((done) => setTimeout(done, 5));
  const lists = await first.playlists({});
  const before = fake.calls.length;
  assert.deepEqual(await new Library({ youtube, channels: ['good'], file }).playlists({}), lists);
  assert.equal(fake.calls.length, before); // nothing was asked again
  assert.equal((await new Library({ youtube, channels: ['more'], file }).playlists({}))[0].id, 'more-hits'); // other channels, so a new read
});

test('at least six playlists show, one per channel first, in the order of the channels', async () => {
  const youtube = new YouTube({ key: 'k', fetch: fakeYouTube().fetch });
  const shown = async (channels) => {
    const library = new Library({ youtube, channels });
    await library.playlists({});
    await new Promise((done) => setTimeout(done, 30));
    return (await library.playlists({})).map((list) => list.id);
  };
  const eight = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  assert.deepEqual(await shown(eight), eight.map((name) => `${name}-hits`));
  assert.deepEqual(await shown(['a', 'b', '@gone', 'c']), ['a-hits', 'a-old', 'b-hits', 'b-old', 'c-hits', 'c-old']);
});

test('Shorts are hidden, but short songs are not', async () => {
  const item = (duration, embedWidth, embedHeight, title = 'ABBA - Dancing Queen') => ({ snippet: { title }, contentDetails: { duration }, player: { embedWidth, embedHeight } });
  assert.ok(isShort(item('PT45S', '562', '1000')) && isShort(item('PT2M50S', '562', '1000')) && isShort(item('PT1M30S', '1000', '1000')));
  assert.ok(isShort(item('PT26S', '1000', '562')) && isShort(item('PT2M', '1000', '562', 'Hello #Shorts')));
  assert.ok(!isShort(item('PT2M10S', '1000', '562')) && !isShort(item('PT4M', '562', '1000')) && !isShort(item('PT2M10S')));
  await assert.rejects(new YouTube({ fetch: fakeYouTube().fetch }).lookup('https://youtube.com/shorts/aaaaaaaaaa4'), /Short/);
});

test('one playlist YouTube fails on does not cost the whole channel, and a used-up allowance keeps the old ones', async () => {
  let now = 1;
  let broken = (address) => address.includes('playlistId=good-hits');
  let fails = 0;
  const { fetch } = fakeYouTube();
  const error = (status, reason) => new Response(JSON.stringify({ error: { errors: [{ reason }] } }), { status });
  let answer = () => error(500, 'backendError');
  const youtube = new YouTube({ key: 'k', fetch: (url, options) => (broken(String(url)) ? (fails++, answer()) : fetch(url, options)) });
  const library = new Library({ youtube, channels: ['good', 'more'], now: () => now });
  const ids = async () => { await library.playlists({}); await new Promise((done) => setTimeout(done, 20)); return (await library.playlists({})).map((list) => list.id); };
  assert.deepEqual(await ids(), ['good-old', 'more-hits', 'more-old']);
  assert.equal(fails, 2); // it asked a second time
  broken = () => false;
  now += 61 * 60 * 1000;
  assert.deepEqual(await ids(), ['good-hits', 'good-old', 'more-hits', 'more-old']);
  broken = (address) => address.includes('channels') && address.includes('id=good');
  answer = () => error(403, 'quotaExceeded');
  now += 25 * 60 * 60 * 1000;
  assert.deepEqual(await ids(), ['good-hits', 'good-old', 'more-hits', 'more-old']);
});

test('songs already in the playlists cost no search, until someone asks for more', async () => {
  const { fetch, calls } = fakeYouTube();
  const library = new Library({ youtube: new YouTube({ key: 'k', fetch }), channels: ['good'] });
  const searches = () => calls.filter((c) => c.path === 'search').length;
  const local = await library.search('queen karaoke', {});
  assert.equal(local.songs.length, 3);
  assert.deepEqual((await library.instant('que', {})).map((s) => s.title), ['Killer Queen', 'Dancing Queen', 'Bohemian Rhapsody']);
  assert.deepEqual(await library.instant('the', {}), []);
  assert.equal(local.more, true);
  assert.equal(searches(), 0);
  assert.equal((await library.search('queen', {}, true)).more, false);
  assert.equal(searches(), 1);
  await library.search('brightside', {});
  assert.equal(searches(), 2);
});

test('a channel whose videos keep failing disappears from that party', async () => {
  const library = new Library({ youtube: new YouTube({ key: 'k', fetch: fakeYouTube().fetch }), channels: ['good'] });
  await library.playlists({});
  const failed = ['aaaaaaaaaa1', 'aaaaaaaaaa2', 'aaaaaaaaaa3'];
  assert.equal((await library.playlists({ failed: failed.slice(0, 1) }))[0].count, 3);
  assert.equal((await library.playlists({ failed })).length, 0);
  assert.equal((await library.instant('jolene', { failed })).length, 0);
  assert.equal((await library.instant('jolene', { failed, played: ['aaaaaaaaaa4'] })).length, 1); // back, but one song isn't a playlist
  assert.equal((await library.playlists({ failed, played: ['aaaaaaaaaa4'] })).length, 0);
});

test('picks the Wi-Fi address over a VPN', () => {
  const ip = (address, internal = false) => [{ family: 'IPv4', address, internal }];
  assert.equal(wifiAddress({ lo0: ip('127.0.0.1', true), utun3: ip('10.8.0.2'), en0: ip('192.168.1.20') }), '192.168.1.20');
  assert.equal(wifiAddress({ lo0: ip('127.0.0.1', true) }), null);
});

test('one window plays the songs, and a watching window cannot take over by itself', () => {
  const { rooms, code, host } = party();
  const screen = (id, started) => host('screen', { screen: id, started, held: false });
  screen('tv', true);
  screen('laptop', false);
  assert.equal(rooms.view(code).screen.id, 'tv');
  screen('laptop', true);
  assert.equal(rooms.view(code).screen.id, 'laptop');
  rooms.screenGone(code, 'tv');
  assert.equal(rooms.view(code).screen.id, 'laptop');
  rooms.screenGone(code, 'laptop');
  assert.equal(rooms.view(code).screen, null);
});

test('songs removed from two devices can both come back, once', () => {
  const { rooms, code, host: act } = party();
  const [a, b] = rooms.view(code).queue;
  const host = (action, id) => act(action, { id });
  host('remove', a.id);
  host('remove', b.id);
  host('undo', a.id);
  host('undo', b.id);
  assert.equal(rooms.view(code).queue.length, 3);
  assert.throws(() => host('undo', a.id), { status: 409 });
});

test('a channel YouTube fails to answer for keeps its old playlists and is tried again within the hour', async () => {
  let now = 1;
  let down = false;
  const { fetch, calls } = fakeYouTube();
  const youtube = new YouTube({ key: 'k', fetch: (url, options) => (down && url.includes('forHandle=%40b') ? Promise.reject(new Error('timeout')) : fetch(url, options)) });
  const library = new Library({ youtube, channels: ['@a', '@b'], now: () => now });
  const settle = async () => { await library.playlists({}); await new Promise((done) => setTimeout(done, 20)); return (await library.playlists({})).length; };
  assert.equal(await settle(), 4);
  down = true;
  now += 25 * 60 * 60 * 1000;
  assert.equal(await settle(), 4);
  down = false;
  now += 61 * 60 * 1000;
  const before = calls.length;
  await settle();
  assert.ok(calls.length > before);
});

test("knows the computer's name on the Wi-Fi", () => {
  assert.equal(computerName({ platform: 'darwin', run: () => 'My-MacBook\n', host: () => 'mac.lan' }), 'my-macbook.local');
  assert.equal(computerName({ platform: 'darwin', run: () => { throw new Error('none'); }, host: () => 'mac.lan' }), 'mac.local');
  assert.equal(computerName({ platform: 'linux', host: () => 'localhost' }), null);
});

test('the demo only fills an empty line', () => {
  const rooms = new Rooms();
  const { code } = rooms.create('Demo');
  fillLine(rooms, code);
  fillLine(rooms, code);
  assert.equal(rooms.view(code).queue.length, 5);
});

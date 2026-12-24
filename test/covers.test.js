import assert from 'node:assert/strict';
import test from 'node:test';
import { Covers, pickCover, pickNamed } from '../lib/covers.js';

const art = (name) => `https://is1-ssl.mzstatic.com/image/thumb/${name}/100x100bb.jpg`;
const item = (trackName, artistName, name, extra = {}) => ({ trackName, artistName, artworkUrl100: art(name), collectionName: 'Album', ...extra });

test('a cover is only used when the song and the artist both match', () => {
  const song = { title: 'Jolene', artist: 'Dolly Parton' };
  assert.equal(pickCover([
    item('Jolene (Karaoke Version)', 'Dolly Parton Tribute', 'karaoke'), item('Jolene', 'Ray LaMontagne', 'other'), item('9 to 5', 'Dolly Parton', 'wrong'),
    item('Jolene', 'Dolly Parton', 'mix', { collectionArtistName: 'Various Artists' }), item('Jolene', 'Dolly Parton', 'right')
  ], song), art('right').replace('100x100', '300x300'));
  assert.equal(pickCover([item('Jolene', 'Ray LaMontagne', 'other')], song), null);
  assert.equal(pickCover([item('Jolene', 'Dolly Parton', 'right')], { title: 'Jolene', artist: '' }), null);
  assert.equal(pickCover([{ ...item('Jolene', 'Dolly Parton', 'x'), artworkUrl100: 'https://example.com/100x100bb.jpg' }], song), null);
  assert.ok(pickCover([item('Beyoncé Song (feat. JAY-Z)', 'Beyoncé', 'b')], { title: 'Beyonce Song', artist: 'Beyonce and Jay-Z' }));
  assert.ok(pickCover([item("Don't Stop Believin' (2022 Remaster)", 'Journey', 'j')], { title: 'Don’t Stop Believin’', artist: 'Journey' }));
});

test('covers are looked up once, and a failure is tried again', async () => {
  let calls = 0;
  let down = true;
  const covers = new Covers({ fetch: async (url) => {
    calls++;
    if (down) throw new Error('offline');
    return String(url).includes('itunes') ? Response.json({ results: [item('Jolene', 'Dolly Parton', 'right')] }) : new Response('cover');
  } });
  const song = { title: 'Jolene', artist: 'Dolly Parton' };
  await assert.rejects(covers.find(song));
  down = false;
  assert.equal(String(await covers.find(song)), 'cover');
  await covers.find(song);
  assert.equal(calls, 3);
});

test('a title and artist the wrong way round are put right, and still get their cover', async () => {
  let searches = 0;
  const covers = new Covers({ fetch: async (url) => {
    if (!String(url).includes('itunes')) return new Response('cover');
    searches++;
    return Response.json({ results: [item('All I Want for Christmas Is You', 'Mariah Carey', 'right')] });
  } });
  const right = { title: 'All I Want For Christmas Is You', artist: 'Mariah Carey' };
  const wrong = { title: right.artist, artist: right.title };
  assert.deepEqual(await covers.order([wrong, right, { title: 'Someone', artist: '' }]), [right, right, { title: 'Someone', artist: '' }]);
  assert.equal(String(await covers.find(wrong)), 'cover');
  assert.equal(searches, 1);
});

test('names stay as they are when the catalog is out of reach', async () => {
  const covers = new Covers({ fetch: async () => { throw new Error('offline'); } });
  assert.deepEqual(await covers.order([{ title: 'A', artist: 'B' }]), [{ title: 'A', artist: 'B' }]);
});

test('a real song is found inside a messy video title', () => {
  const results = [item('Mr. Brightside', 'The Killers', 'a'), item('Espresso', 'Sabrina Carpenter', 'b'), item('Last Christmas', 'Wham!', 'c'), item('Hello', 'Adele', 'd')];
  assert.deepEqual(pickNamed(results, 'MR. Brightside Karaoke – The Killers (With Lyrics) | Kantana'), { title: 'Mr. Brightside', artist: 'The Killers' });
  assert.deepEqual(pickNamed(results, 'Karaoke | Espresso (with backing vocals) Sabrina Carpenter'), { title: 'Espresso', artist: 'Sabrina Carpenter' });
  assert.equal(pickNamed(results, 'Hello (Karaoke Version)'), null);
});

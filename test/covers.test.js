import assert from 'node:assert/strict';
import test from 'node:test';
import { Covers, pickCover } from '../lib/covers.js';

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

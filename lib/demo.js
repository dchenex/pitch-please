// Songs for trying things out: `npm run demo` puts these in line when a party's line is empty.
// All from Zoom Karaoke, whose videos may be played outside YouTube.
const SONGS = [
  ['Ana', 'NvZyU7ij_bs', 'Mr. Brightside', 'The Killers'],
  ['Ben', 'p7xsd0dHtlI', 'All I Want For Christmas Is You', 'Mariah Carey'],
  ['Cy', 's9A_V4HhSgY', 'Jolene', 'Dolly Parton'],
  ['Dee', 'a3vO3thiYV4', 'Dancing Queen', 'ABBA', 'Eli'],
  ['Fay', '4Vgstvv3u1M', 'Sweet Caroline', 'Neil Diamond']
];

export function fillLine(rooms, code) {
  const { now, queue } = rooms.view(code);
  if (now || queue.length) return;
  for (const [name, videoId, title, artist, partner] of SONGS) {
    rooms.submit(code, rooms.join(code, name).token, { videoId, title, artist }, partner);
  }
}

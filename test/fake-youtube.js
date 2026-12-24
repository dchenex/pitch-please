// Answers like YouTube's API, so tests need no key and no internet.
const video = (id, title, embeddable = true, duration = 'PT4M5S') => ({
  id, snippet: { title, channelTitle: 'Test Karaoke' }, status: { embeddable }, contentDetails: { duration }
});
export const VIDEOS = [
  video('aaaaaaaaaa1', 'Queen - Bohemian Rhapsody (Karaoke Version)'), video('aaaaaaaaaa2', 'Queen - Killer Queen (Karaoke Version)'),
  video('aaaaaaaaaa3', 'ABBA - Dancing Queen (Karaoke Version)'), video('aaaaaaaaaa4', 'Dolly Parton - Jolene (Karaoke Version)'),
  video('aaaaaaaaaa5', 'Adele - Hello (Karaoke Version)', false), video('aaaaaaaaaa6', 'Three hours of karaoke', true, 'PT3H'),
  video('bbbbbbbbbb1', 'Blocked Band - One (Karaoke)', false), video('ccccccccccc', 'The Killers - Mr. Brightside (Karaoke)')
];
export function fakeYouTube({ jpeg = Buffer.from('jpeg') } = {}) {
  const calls = [];
  const reply = (body, status = 200) => new Response(Buffer.isBuffer(body) ? body : JSON.stringify(body), { status });
  const fetch = async (address) => {
    const url = new URL(address);
    const q = Object.fromEntries(url.searchParams);
    const path = url.pathname.split('/').pop();
    calls.push({ path, ...q });
    if (url.hostname === 'i.ytimg.com') return reply(jpeg);
    if (path === 'oembed') {
      const id = new URL(q.url).searchParams.get('v');
      const found = VIDEOS.find((v) => v.id === id);
      if (!found) return reply({}, 404);
      return found.status.embeddable ? reply({ title: found.snippet.title, author_name: 'Test Karaoke' }) : reply({}, 401);
    }
    if (path === 'search') return reply({ items: [{ id: { videoId: 'ccccccccccc' } }, { id: { videoId: 'aaaaaaaaaa5' } }] });
    if (path === 'videos') return reply({ items: VIDEOS.filter((v) => q.id.split(',').includes(v.id)) });
    if (path === 'channels') return reply({ items: q.forHandle === '@gone' ? [] : [{ id: q.id ?? `id${q.forHandle}`, snippet: { title: q.id ?? q.forHandle } }] });
    if (path === 'playlists') return reply({ items: [{ id: `${q.channelId}-hits`, snippet: { title: 'Party hits' }, contentDetails: { itemCount: 6 } }, { id: `${q.channelId}-old`, snippet: { title: 'Old favorites' }, contentDetails: { itemCount: 6 } }, { id: `${q.channelId}-tiny`, snippet: { title: 'Tiny' }, contentDetails: { itemCount: 1 } }] });
    if (path === 'playlistItems') {
      const start = q.playlistId.includes('blocked') ? 'b' : 'a';
      return reply({ items: VIDEOS.filter((v) => v.id.startsWith(start)).map((v) => ({ contentDetails: { videoId: v.id } })) });
    }
    return reply({}, 404);
  };
  return { fetch, calls };
}

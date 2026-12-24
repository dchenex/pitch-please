import { fileURLToPath } from 'node:url';
import { createApp, wifiAddress } from './lib/app.js';
import { CHANNELS, Library } from './lib/library.js';
import { Rooms } from './lib/rooms.js';
import { YouTube } from './lib/youtube.js';

try { process.loadEnvFile(new URL('.env', import.meta.url)); } catch { /* no .env file is fine */ }

const port = Number(process.env.PORT) || 3000;
const rooms = new Rooms({ file: process.env.DATA_FILE || fileURLToPath(new URL('data/rooms.json', import.meta.url)) });
const youtube = new YouTube({ key: process.env.YOUTUBE_API_KEY?.trim() });
const channels = process.env.KARAOKE_CHANNELS?.split(',').map((channel) => channel.trim()).filter(Boolean);
const library = new Library({ youtube, channels: channels?.length ? channels : CHANNELS });
const server = createApp({ rooms, youtube, library, publicUrl: process.env.PUBLIC_URL?.trim() });

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is busy. Set another PORT in .env.` : error);
  process.exit(1);
});
server.listen(port, () => {
  console.log(`\nPitch, Please is running.\n\n  Host screen: http://localhost:${port}/host`);
  const address = wifiAddress();
  if (address && !process.env.PUBLIC_URL) console.log(`  Guests on the same Wi-Fi: http://${address}:${port}`);
  if (!youtube.canSearch) console.log('\n  Song search is off: add YOUTUBE_API_KEY to .env. Pasting links still works.');
  console.log('');
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { rooms.save(); process.exit(0); });
}

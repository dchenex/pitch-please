// The small player on a guest's confirm page. It tells the page around it how the video does.
import { loadYouTube } from './common.js';

const videoId = new URLSearchParams(location.search).get('v') ?? '';
const tell = (news) => parent.postMessage({ player: videoId, news }, '*');

tell('here');
if (/^[\w-]{11}$/.test(videoId)) {
  loadYouTube().then((YT) => {
    let player;
    const long = () => (player?.getDuration?.() ?? 0) > 720; // YouTube tells the length once the video has loaded
    player = new YT.Player(document.getElementById('video'), {
      width: '100%', height: '100%', videoId,
      playerVars: { playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onReady: () => tell(long() ? 'long' : 'ready'),
        onStateChange: ({ data }) => { if (long()) tell('long'); else if (data === YT.PlayerState.PLAYING) tell('plays'); },
        // Only the errors that are about the video itself: gone, or not allowed outside YouTube.
        onError: ({ data }) => tell([2, 100, 101, 150].includes(data) ? 'bad' : 'unsure')
      }
    });
  }, () => tell('unsure'));
}

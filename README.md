# Pitch, Please (beta)

<p align="center">
  <img src="docs/screenshots/big-screen.jpg" width="820" alt="The big screen: the next song with a Start now button, the line beside it, and the code to join">
</p>
<p align="center">
  <img src="docs/screenshots/guest-phone.jpg" width="270" alt="A guest's phone: Maya is 3rd in line, with everyone's songs below">
  &nbsp;&nbsp;
  <img src="docs/screenshots/host-phone.jpg" width="270" alt="The host's phone: start the next song, and move or remove songs in the line">
</p>
<p align="center"><em>The big screen between songs, a guest's phone, and the host's phone.</em></p>

A karaoke queue for parties. The big screen plays karaoke videos from YouTube on a TV or laptop.
Guests scan a code, pick a song in their phone's browser and get in line. They install nothing and need no account.

**Live site:** [join a party](https://pitch-please-k8z4.onrender.com) or [open the big screen](https://pitch-please-k8z4.onrender.com/host).
It can take about a minute to wake up.

- **Guests** search or browse karaoke playlists, paste YouTube links, sing alone or with someone, and see their place in line.
- **The big screen** shows the video, who is up next and the code to join. It counts down and starts each song by itself.
- **The host** can reorder, skip and remove songs, on the big screen or from a phone.
- **At the end** everyone gets the list of what was sung.

There are two ways to run it: [on a computer at home](#run-it-at-home), or [online with Render](#put-it-online-with-render).
[The TV app](#the-tv-app) needs the online one.

## Run it at home

You need [Node.js](https://nodejs.org) 20.12 or newer on the computer that plays the videos.

```sh
npm install
npm start
```

1. On that computer, open <http://localhost:3000/host> and press **Start the party**. Use
   `localhost` here, because YouTube may refuse to play on a numbered address.
2. Guests join the same Wi-Fi and scan the code on the screen.
3. When the first song is in line, press **Start now** on the big screen.

To try it without adding songs by hand, run `npm run demo` instead of `npm start`. It puts five songs
in line whenever you open or refresh the host screen with an empty line.

If phones can't connect, allow Node.js through the computer's firewall, and check
that the Wi-Fi isn't a guest network that keeps devices apart.

## Turn on search and playlists

Pasting YouTube links works right away. Search and the karaoke channels' playlists
need a free YouTube API key:

1. In the [Google Cloud console](https://console.cloud.google.com/apis/library/youtube.googleapis.com),
   create a project and enable **YouTube Data API v3**.
2. Under **Credentials**, create an API key and restrict it to that API.
3. Copy `.env.example` to `.env`, add the key as `YOUTUBE_API_KEY`, and restart.

Google allows 100 searches a day. The app looks through the channels' playlists first, which don't count
toward that limit. It only searches YouTube when nothing there matches or a guest presses
**Search all of YouTube**, and it remembers every search for a day.

## Put it online with Render

On [Render](https://render.com)'s free plan the party runs without a computer at home.

1. Sign up at Render with your GitHub account, and let it see this repository.
2. Choose **New**, then **Blueprint**, and pick this repository. `render.yaml` holds the settings.
3. Paste your YouTube API key when it asks for `YOUTUBE_API_KEY`, or leave it empty to go without search.
4. When it's live, Render shows an address such as `https://pitch-please-ab12.onrender.com`. Add `/host` for the big screen.

A free server falls asleep after 15 minutes without visitors, and needs about a minute to wake up. An open
big screen keeps it awake. Parties are lost when it sleeps, restarts or gets a new version, so don't merge
changes during a party. Anyone who knows the address can start a party there and use up the day's searches.

## During the party

**Songs and the line**

- Each guest can have two songs waiting in the queue. Up to 20 more go on the guest's own list, and join
  the queue by themselves, in the order the guest puts them, when a spot opens.
- When a guest picks a song, their phone tries the real video first. If YouTube refuses it, the song can't be
  added and nobody at that party is offered it again. Some phones can't run this check with a home computer. They
  show a link to the video on YouTube instead.
- If a video is still refused on the big screen, the party skips it and goes on.
- Videos longer than 12 minutes and YouTube Shorts are left out. With an API key, so are videos that YouTube says
  can't play outside its own site or in the party's country.
- Phones keep the last 50 songs under **Already sung**, including ones the host skipped.

**The big screen**

- The host presses **Start now** once, because browsers block sound until someone clicks. Every song
  then starts after an 8-second countdown. Its video begins under the last 4 seconds, with the sound
  fading in, so a quiet opening is over sooner. Refreshing the page means one more click.
- **Wait** stops the countdown and **Start now** starts it again.
- **Edit** shows the buttons to move and remove songs.
- Ads may play. The app doesn't cover or change YouTube's player.

**The host's phone**

Press **Edit**, then **Use my phone**, and scan the code with your own phone. The code works once and runs out
after 2 minutes. From the phone you can pause, skip, start or hold the next song, reorder and remove songs, and
end the party. The very first song still has to be started on the big screen.

**The end**

Press **Edit**, then **End the party**, then **Are you sure?** That ends it on every phone too. The big screen and the
phones then show what everyone sang, and **Save the list** on a phone keeps it. The party's link shows the list for two days.

## The TV app

`android-tv/` is a small app for Google TV and Android TV that shows the big screen and works with the
remote. It only connects to a server with an `https` address, such as one on Render, and not to a computer at home.
Everything else runs on the server, so most changes need no new app.

On the TV, install **Downloader** by AFTVnews from the Play Store, and enter your server's address followed
by `/tv`. The TV asks once to allow apps from Downloader. Then open **Pitch, Please** and type the address.
You can leave out `.onrender.com`.

To build it, open `android-tv/` in Android Studio, or run `gradle assembleRelease` there, and copy the result
to `public/pitch-please-tv.apk`. Raise `versionCode` each time. An update only installs over the old app when
it's signed with the same key: put `pitch-please.keystore` and `signing.properties` in `android-tv/`. They
are left out of GitHub on purpose, so keep a copy somewhere safe.

## Settings

All of these are optional. At home they go in `.env`, and on Render under **Environment**.

| Setting | What it does |
| --- | --- |
| `YOUTUBE_API_KEY` | Turns on search and playlists. |
| `KARAOKE_CHANNELS` | YouTube channels whose playlists guests can browse, as ids or `@handles` separated by commas. The built-in list is in `lib/library.js`. |
| `PORT` | The port the app runs on. It is 3000 unless you change it. |
| `PUBLIC_URL` | The address guests open, when the app runs on a domain of its own. Leave it empty at home and on Render. |
| `DATA_FILE` | Where parties are saved. It is `data/rooms.json` unless you change it. |

Pick channels that let their videos play on other sites. Sing King and KaraFun block nearly all of theirs.

## What it keeps and sends

- Parties are saved in `data/`, so restarting the app at home doesn't lose the line. They are removed after two days without activity.
- Album covers come from Apple's iTunes Search, which is free and needs no key. The server sends only the song and
  artist, or words from the video's title when it can't tell those apart. Without a sure match, the YouTube
  thumbnail is shown instead. The big screen takes its color from the same picture.

## Develop

`npm test` runs the tests. They need no key and no internet. There is no build step.

| Folder | What's in it |
| --- | --- |
| `server.js`, `lib/` | The server: parties, YouTube, playlists and covers |
| `public/` | What browsers load: the guest page, the big screen and the host's phone |
| `android-tv/` | The TV app |
| `test/` | The tests |

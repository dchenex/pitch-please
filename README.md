# Pitch, Please (beta)

A karaoke queue for parties. The host screen plays karaoke videos from YouTube on
a TV or laptop. Guests scan a code, pick a song on their phones and get in line.

## Run it at home

You need [Node.js](https://nodejs.org) 20.12 or newer on the computer that plays the videos.

```sh
npm install
npm start
```

1. On that computer, open <http://localhost:3000/host> and start the party. Use
   `localhost` here, because YouTube may refuse to play on a numbered address.
2. Guests join the same Wi-Fi and scan the code on the screen.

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

Google allows 100 searches a day. The app looks through the channels' playlists
first, which don't count toward that limit, and only searches YouTube when nothing there matches or a guest presses
**Search all of YouTube**. It remembers every search for a day.

## Good to know

- To finish, click **Edit**, then **End the party**, then **Are you sure?** That ends it on every phone too.
  The big screen and the phones then show what everyone sang, and **Save the list** on a phone keeps it. The party's link
  shows the list for two days. Skipped songs are on it as well.
- The host clicks **Start now** once, because browsers block sound until someone clicks. Every song
  then starts after a 8-second countdown, without another click. Its video begins under the last 4
  seconds, with the sound fading in, so a quiet opening is over sooner. **Wait** stops the countdown
  and **Start now** starts it again. Refreshing the host screen means one more click.
- Each guest can have two songs waiting in the queue. More go on the guest's own list, and join the queue by
  themselves, in the order they were added, when a spot opens.
- YouTube doesn't let every video play on other sites. The app only offers
  songs that YouTube says can play outside its own site, in the country the host's browser is set to.
- Phones keep a list of the last 50 songs under **Already sung**, including ones the host skipped.
- When a guest picks a song, their phone loads the real video first. If YouTube refuses it, the song can't be added
  and nobody at that party is offered it again. If one is still refused on the big screen, it is skipped.
- Ads may play. The app doesn't cover or change YouTube's player.
- Parties are saved in `data/`, so a restart doesn't lose the line. They are removed
  after two days without activity.

## Host controls on a phone

On the big screen, press **Edit**, then **Use my phone**, and scan the code with your own phone. The code works once and runs out after 2 minutes. From the phone you can pause, skip, start or hold the next song, reorder and remove songs, and end the party. The very first song still has to be started on the big screen, because browsers block sound until someone clicks there.

## Put it online with Render

On [Render](https://render.com)'s free plan the party runs without a computer at home.

1. Sign up at Render with your GitHub account, and let it see this repository.
2. Choose **New**, then **Blueprint**, and pick this repository. `render.yaml` holds the settings.
3. Paste your YouTube API key when it asks for `YOUTUBE_API_KEY`, or leave it empty to go without search.
4. When it's live, Render shows an address such as `https://pitch-please-ab12.onrender.com`. Add `/host` for the big screen.

A free server falls asleep after 15 minutes without visitors, and needs about a minute to wake up. An open
big screen keeps it awake. Parties are lost when it sleeps, restarts or gets a new version, so don't merge
changes during a party. Anyone who knows the address can start a party there and use up the day's searches.

## The TV app

`android-tv/` is a small app for Google TV and Android TV that shows the big screen and works with the
remote. Everything else runs on the server, so most changes need no new app.

On the TV, install **Downloader** by AFTVnews from the Play Store, and enter your server's address followed
by `/tv`. The TV asks once to allow apps from Downloader. Then open **Pitch, Please** and type the address.

To build it, open `android-tv/` in Android Studio, or run `gradle assembleRelease` there, and copy the result
to `public/pitch-please-tv.apk`. Raise `versionCode` each time. An update only installs over the old app when
it's signed with the same key: put `pitch-please.keystore` and `signing.properties` in `android-tv/`. They
are left out of GitHub on purpose, so keep a copy somewhere safe.

## Develop

`npm test` runs the tests. They need no key and no internet. There is no build step:
`lib/` is the server and `public/` is what browsers load.

## Album covers

Covers come from Apple's iTunes Search, which is free and needs no key. The server sends only the song
and artist. When there is no sure match, the YouTube thumbnail is shown instead. The big screen takes its color from the same picture.

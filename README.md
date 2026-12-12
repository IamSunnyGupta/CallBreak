# Call Break (Lakdi) Online

Play Call Break with friends over the internet. One person creates a game, shares the link,
everyone types their name and sits down. Empty seats can be filled with computer players.

## Features

- Create a game, get a 5-letter room code and an invite link (Copy or WhatsApp share)
- Friends join from the link and type their name, no account needed
- Host can add or remove computer players, choose 3 / 5 / 7 / 10 rounds, and start
- Standard rules: spades are trump, follow suit and beat if you can, trump when void, calls 2–8
- Scoring: call + 0.1 per extra trick, or minus the call if you fall short
  or win double your call or more (call 3 and win 6+ scores -3)
- Sound effects for dealing, calls, card plays, trumps, tricks, round and game results,
  with a Sound button to mute (remembered on each device)
- Cards are dealt on the server and each player only receives their own hand (no peeking)
- Refreshing the page or losing connection puts you back in your seat
- If someone drops out mid-game, the host can let a computer play for them
  (this also happens automatically after 45 seconds), and they take over again when they return

## Run it on your own computer

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. Friends on the same Wi-Fi can join using your computer's
local IP address, for example http://192.168.1.20:3000.

## Put it online for free (Render)

1. Create a free account on [GitHub](https://github.com) and make a new repository,
   for example `callbreak`. Click **uploading an existing file** and drag in everything from this
   folder (`server.js`, `game.js`, `package.json`, `README.md` and the `public` folder).
   Leave out `node_modules` if you have one. Click **Commit changes**.
2. Create a free account on [Render](https://render.com) and sign in with GitHub.
3. Click **New +** → **Web Service**, then pick your `callbreak` repository.
4. Use these settings:
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: **Free**
5. Click **Create Web Service**. After a minute or two you get a link like
   `https://callbreak-xxxx.onrender.com`. Open it, create a game and share the invite link.

Notes on the free plan: the app goes to sleep after about 15 minutes with nobody playing, so the
first visit after that takes up to a minute to load. Games are kept in memory, so a game in
progress is lost if the app restarts or goes to sleep. For game nights, open the site a minute
before everyone joins.

Railway, Fly.io or any host that runs Node.js also works with the same build and start commands.
The server reads the port from the `PORT` environment variable.

## Files

- `server.js`: web server and real-time connections (Express + Socket.IO)
- `game.js`: rules, scoring, computer players and room logic
- `public/`: the page players see (`index.html`, `style.css`, `app.js`)

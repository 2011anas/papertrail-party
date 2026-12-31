# Papertrail Party

A browser-based drawing-and-caption party game for 2–10 players. One player creates a room; everyone else joins with a six-character code on their own phone. Keep the host screen mirrored to a TV for the lobby and final reveal.

## Live demo

Play Papertrail Party: https://papertrail-party.onrender.com

## Run locally

Requires Node.js 18 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. For phones on the same Wi-Fi, open http://YOUR-COMPUTER-LAN-IP:3000.

## Deploy

Deploy as a Node.js web service on a host that supports long-lived WebSocket connections (for example Render, Railway, or Fly.io). Set the start command to `npm start`. Do not deploy this Socket.IO server as a static GitHub Pages site.

## Gameplay

- 2–10 players per room.
- Everyone writes an opening sentence privately.
- Each pass alternates between drawing and captioning.
- Each player's notebook is passed around the group.
- The final reveal displays the full chain.

## Notes

Rooms are held in server memory and are temporary. Restarting the server clears rooms. This is a first playable prototype; persistent rooms, reconnect recovery, moderation tools, and configurable round settings are not implemented yet.

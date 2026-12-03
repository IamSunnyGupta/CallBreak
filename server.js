// Call Break (Lakdi) online: Express serves the page, Socket.IO runs the rooms.
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { Room } = require('./game');

const PORT = process.env.PORT || 3000;
const AWAY_TAKEOVER_MS = Number(process.env.AWAY_TAKEOVER_MS ?? 45000);
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000;

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.send('ok'));

const server = http.createServer(app);
const io = new Server(server);
const rooms = new Map();

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c;
  do c = Array.from({ length: 5 }, () => A[crypto.randomInt(A.length)]).join('');
  while (rooms.has(c));
  return c;
}
function cleanName(n) {
  return String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}
function broadcast(room) {
  for (const s of room.sockets) s.emit('state', room.view(s.data.seat));
}
function createRoom() {
  const code = makeCode();
  const room = new Room(code, () => broadcast(room));
  room.sockets = new Set();
  rooms.set(code, room);
  return room;
}
function attach(socket, room, seat) {
  detach(socket);
  socket.data.code = room.code;
  socket.data.seat = seat;
  room.sockets.add(socket);
  const s = room.seats[seat];
  if (s) {
    s.conns++;
    clearTimeout(s.awayTimer);
    if (!s.isBot) s.bot = false; // a returning player takes their seat back from the computer
  }
  room.changed();
}
function detach(socket) {
  const room = rooms.get(socket.data.code);
  if (!room) return;
  room.sockets.delete(socket);
  const s = room.seats[socket.data.seat];
  if (s && !s.isBot) {
    s.conns = Math.max(0, s.conns - 1);
    if (s.conns === 0 && room.phase !== 'lobby' && room.phase !== 'over') {
      clearTimeout(s.awayTimer);
      s.awayTimer = setTimeout(() => {
        if (s.conns === 0 && room.seats.includes(s)) { s.bot = true; room.changed(); }
      }, AWAY_TAKEOVER_MS);
    }
  }
  socket.data.code = null;
  socket.data.seat = -1;
  room.changed();
}

io.on('connection', socket => {
  socket.data.seat = -1;
  const ok = (ack, v = {}) => typeof ack === 'function' && ack({ ok: true, ...v });
  const fail = (ack, error) => typeof ack === 'function' && ack({ ok: false, error });
  const ctx = () => {
    const room = rooms.get(socket.data.code);
    return room ? { room, seat: socket.data.seat } : null;
  };
  const hostAction = (ack, fn) => {
    const c = ctx();
    if (!c) return fail(ack, 'You are not in a game');
    if (!c.room.isHost(c.seat)) return fail(ack, 'Only the host can do that');
    const err = fn(c.room, c.seat);
    if (err) return fail(ack, err);
    ok(ack);
  };

  socket.on('create', (d = {}, ack) => {
    const name = cleanName(d.name);
    if (!name) return fail(ack, 'Please type your name');
    const room = createRoom();
    const rounds = Number(d.rounds);
    if ([3, 5, 7, 10].includes(rounds)) room.rounds = rounds;
    const token = crypto.randomUUID();
    const seat = room.addHuman(name, token);
    attach(socket, room, seat);
    ok(ack, { code: room.code, token, seat });
  });

  socket.on('join', (d = {}, ack) => {
    const code = String(d.code || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return fail(ack, 'Game not found. Check the code, or ask your friend for a new link.');
    const mine = d.token ? room.seatOf(String(d.token)) : -1;
    if (mine >= 0) {
      const nm = cleanName(d.name);
      if (nm && room.phase === 'lobby') room.seats[mine].name = nm;
      attach(socket, room, mine);
      return ok(ack, { code, token: d.token, seat: mine });
    }
    const name = cleanName(d.name);
    if (!name) {
      return ok(ack, { needName: true, code, phase: room.phase,
        players: room.seats.filter(Boolean).map(s => s.name) });
    }
    if (room.phase !== 'lobby') return fail(ack, 'This game has already started. Ask the host to start a new one.');
    if (room.seats.some(s => s && !s.isBot && s.name.toLowerCase() === name.toLowerCase()))
      return fail(ack, 'Someone at the table already has that name');
    const token = crypto.randomUUID();
    const seat = room.addHuman(name, token);
    if (seat < 0) return fail(ack, 'The table is full (4 players)');
    attach(socket, room, seat);
    ok(ack, { code, token, seat });
  });

  socket.on('leave', (_d, ack) => {
    const c = ctx();
    if (!c) return ok(ack);
    if (c.room.phase === 'lobby') {
      detach(socket);
      c.room.removeSeat(c.seat);
      c.room.changed();
    } else detach(socket);
    ok(ack);
  });

  socket.on('addBot', (d = {}, ack) => hostAction(ack, room =>
    room.addBot(Number(d.seat)) ? (room.changed(), null) : 'That seat is not free'));
  socket.on('removeSeat', (d = {}, ack) => hostAction(ack, (room, me) => {
    const i = Number(d.seat);
    if (i === me) return 'You cannot remove yourself';
    const s = room.seats[i];
    if (!room.removeSeat(i)) return 'Cannot remove that seat now';
    for (const so of room.sockets) if (so.data.seat === i && s) { so.emit('kicked'); room.sockets.delete(so); so.data.code = null; so.data.seat = -1; }
    room.changed();
    return null;
  }));
  socket.on('setRounds', (d = {}, ack) => hostAction(ack, room => {
    const r = Number(d.rounds);
    if (room.phase !== 'lobby') return 'Game already started';
    if (![3, 5, 7, 10].includes(r)) return 'Choose 3, 5, 7 or 10 rounds';
    room.rounds = r; room.changed(); return null;
  }));
  socket.on('start', (_d, ack) => hostAction(ack, room => room.start()));
  socket.on('nextRound', (_d, ack) => hostAction(ack, room => room.nextRound()));
  socket.on('lobby', (_d, ack) => hostAction(ack, room => room.backToLobby()));
  socket.on('takeover', (d = {}, ack) => hostAction(ack, room => {
    const s = room.seats[Number(d.seat)];
    if (!s || s.isBot) return 'No player there';
    if (s.conns > 0) return 'That player is online';
    s.bot = !s.bot; room.changed(); return null;
  }));

  socket.on('bid', (d = {}, ack) => {
    const c = ctx();
    if (!c) return fail(ack, 'You are not in a game');
    const err = c.room.bid(c.seat, d.n);
    err ? fail(ack, err) : ok(ack);
  });
  socket.on('play', (d = {}, ack) => {
    const c = ctx();
    if (!c) return fail(ack, 'You are not in a game');
    const err = c.room.play(c.seat, String(d.card || ''));
    err ? fail(ack, err) : ok(ack);
  });

  socket.on('disconnect', () => detach(socket));
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.sockets.size === 0 && now - room.active > ROOM_IDLE_MS) { room.destroy(); rooms.delete(code); }
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => console.log(`Call Break running on http://localhost:${PORT}`));

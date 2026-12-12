// Call Break (Lakdi) game rules, computer players and a Room that runs one game.
const SUITS = ['S', 'H', 'D', 'C'];
const key = c => c.s + c.r;
const val = c => c.r + (c.s === 'S' ? 20 : 0);

function newDeck() {
  const d = [];
  for (const s of SUITS) for (let r = 2; r <= 14; r++) d.push({ s, r });
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}
function sortHand(h) {
  const o = { S: 0, H: 1, C: 2, D: 3 };
  h.sort((a, b) => o[a.s] - o[b.s] || b.r - a.r);
}
function beats(c, w) { return c.s === w.s ? c.r > w.r : c.s === 'S'; }
function winner(t) { let w = t[0]; for (const p of t) if (beats(p.c, w.c)) w = p; return w; }

// Standard Call Break rules: follow suit and beat if you can; otherwise trump
// (and over-trump if you can); if you can't over-trump, play anything.
function legal(h, t) {
  if (!t.length) return h.slice();
  const led = t[0].c.s, w = winner(t).c, same = h.filter(c => c.s === led);
  if (same.length) {
    if (w.s === led) { const hi = same.filter(c => c.r > w.r); if (hi.length) return hi; }
    return same;
  }
  const sp = h.filter(c => c.s === 'S');
  if (sp.length) {
    if (w.s !== 'S') return sp;
    const hi = sp.filter(c => c.r > w.r);
    return hi.length ? hi : h.slice();
  }
  return h.slice();
}
// Score for one round. Short of the call, or double the call or more: minus the call.
// Otherwise: the call plus 0.1 for each extra trick.
const MIN_BID = 2, MAX_BID = 8;
function roundScore(bid, won) {
  if (won < bid || won >= bid * 2) return -bid;
  return Math.round((bid + (won - bid) / 10) * 10) / 10;
}

function botBid(h) {
  const by = s => h.filter(c => c.s === s).map(c => c.r), sp = by('S');
  let t = 0;
  for (const r of sp) {
    if (r === 14) t += 1;
    else if (r === 13) t += sp.length >= 2 ? 1 : 0.4;
    else if (r === 12) t += sp.length >= 3 ? 0.8 : 0.2;
  }
  t += Math.max(0, sp.length - 3) * 0.9;
  for (const s of ['H', 'D', 'C']) {
    const a = by(s);
    if (a.includes(14)) t += a.length <= 5 ? 1 : 0.6;
    if (a.includes(13) && a.length >= 2) t += a.length <= 4 ? 0.6 : 0.25;
    if (a.length <= 1 && sp.length >= 3) t += a.length === 0 ? 0.7 : 0.35;
  }
  return Math.max(MIN_BID, Math.min(MAX_BID, Math.round(t)));
}
function isTop(room, p, c) {
  for (let r = c.r + 1; r <= 14; r++) {
    const k = c.s + r;
    if (!room.played.has(k) && !room.hands[p].some(x => key(x) === k)) return false;
  }
  return true;
}
function botPick(room, p) {
  const L = legal(room.hands[p], room.trick), need = room.won[p] < room.bids[p];
  const lo = a => a.reduce((x, y) => (val(y) < val(x) ? y : x));
  const hi = a => a.reduce((x, y) => (val(y) > val(x) ? y : x));
  if (!room.trick.length) {
    if (need) {
      const tops = L.filter(c => c.s !== 'S' && isTop(room, p, c));
      if (tops.length) return hi(tops);
      const sp = L.filter(c => c.s === 'S');
      if (sp.length && isTop(room, p, hi(sp))) return hi(sp);
    }
    const non = L.filter(c => c.s !== 'S');
    return lo(non.length ? non : L);
  }
  const w = winner(room.trick).c;
  const win = L.filter(c => beats(c, w)), lose = L.filter(c => !beats(c, w));
  if (need && win.length) {
    if (room.trick.length === 3) return lo(win);
    const sure = win.filter(c => isTop(room, p, c));
    return sure.length ? lo(sure) : hi(win);
  }
  if (!need && lose.length) return hi(lose);
  return lo(L);
}

const BOT_NAMES = ['Arjun', 'Meera', 'Kabir', 'Zoya', 'Dev', 'Isha', 'Rohan', 'Tara'];
const BOT_DELAY = Number(process.env.BOT_DELAY ?? 800);
const TRICK_PAUSE = Number(process.env.TRICK_PAUSE ?? 1400);

class Room {
  constructor(code, onChange) {
    this.code = code;
    this.onChange = onChange;
    this.seats = [null, null, null, null];
    this.hostSeat = 0;
    this.rounds = 5;
    this.phase = 'lobby';
    this.reset();
    this.touch();
  }
  touch() { this.active = Date.now(); }
  reset() {
    this.scores = [[], [], [], []];
    this.round = 0;
    this.dealer = Math.floor(Math.random() * 4);
    this.hands = [[], [], [], []];
    this.bids = [null, null, null, null];
    this.won = [0, 0, 0, 0];
    this.trick = [];
    this.lastTrick = null;
    this.played = new Set();
    this.turn = -1;
  }
  seatOf(token) { return this.seats.findIndex(s => s && !s.isBot && s.token === token); }
  humans() { return this.seats.filter(s => s && !s.isBot); }
  addHuman(name, token) {
    const i = this.seats.findIndex(s => !s);
    if (i < 0) return -1;
    this.seats[i] = { name, token, isBot: false, bot: false, conns: 0 };
    if (this.humans().length === 1) this.hostSeat = i;
    return i;
  }
  addBot(i) {
    if (this.phase !== 'lobby' || this.seats[i]) return false;
    const used = new Set(this.seats.filter(Boolean).map(s => s.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || 'Computer';
    this.seats[i] = { name, isBot: true, bot: true, conns: 0 };
    return true;
  }
  removeSeat(i) {
    if (this.phase !== 'lobby' || !this.seats[i]) return false;
    this.seats[i] = null;
    if (i === this.hostSeat) {
      const h = this.seats.findIndex(s => s && !s.isBot);
      this.hostSeat = h >= 0 ? h : 0;
    }
    return true;
  }
  connected(i) { const s = this.seats[i]; return !!s && (s.isBot || s.conns > 0); }
  effectiveHost() {
    if (this.connected(this.hostSeat) && !this.seats[this.hostSeat].isBot) return this.hostSeat;
    const i = this.seats.findIndex((s, j) => s && !s.isBot && this.connected(j));
    return i >= 0 ? i : this.hostSeat;
  }
  isHost(i) { return i >= 0 && i === this.effectiveHost(); }
  botControls(i) { const s = this.seats[i]; return !!s && (s.isBot || s.bot); }

  start() {
    if (this.phase !== 'lobby' && this.phase !== 'over') return 'The game has already started';
    if (this.seats.some(s => !s)) return 'Fill all 4 seats first (add computer players for empty seats)';
    this.reset();
    this.startRound();
    return null;
  }
  startRound() {
    this.round++;
    this.dealer = (this.dealer + 1) % 4;
    const d = newDeck();
    this.hands = [0, 1, 2, 3].map(i => d.slice(i * 13, i * 13 + 13));
    this.hands.forEach(sortHand);
    this.bids = [null, null, null, null];
    this.won = [0, 0, 0, 0];
    this.trick = [];
    this.lastTrick = null;
    this.played = new Set();
    this.phase = 'bid';
    this.turn = (this.dealer + 1) % 4;
    this.changed();
  }
  bid(i, n) {
    n = Number(n);
    if (this.phase !== 'bid' || this.turn !== i) return 'Not your turn to call';
    if (!Number.isInteger(n) || n < MIN_BID || n > MAX_BID) return `Call must be between ${MIN_BID} and ${MAX_BID}`;
    this.bids[i] = n;
    if (this.bids.every(b => b !== null)) {
      this.phase = 'play';
      this.turn = (this.dealer + 1) % 4;
    } else this.turn = (i + 1) % 4;
    this.changed();
    return null;
  }
  play(i, k) {
    if (this.phase !== 'play' || this.turn !== i || this.trick.length >= 4) return 'Not your turn';
    const h = this.hands[i], idx = h.findIndex(c => key(c) === k);
    if (idx < 0) return 'You do not have that card';
    if (!legal(h, this.trick).some(c => key(c) === k)) return 'You cannot play that card now';
    const [c] = h.splice(idx, 1);
    this.trick.push({ p: i, c });
    this.played.add(k);
    if (this.trick.length === 4) {
      this.turn = -1;
      clearTimeout(this.resolveTimer);
      this.resolveTimer = setTimeout(() => this.resolveTrick(), TRICK_PAUSE);
    } else this.turn = (i + 1) % 4;
    this.changed();
    return null;
  }
  resolveTrick() {
    if (this.trick.length !== 4) return;
    const w = winner(this.trick).p;
    this.won[w]++;
    this.lastTrick = { cards: this.trick, w };
    this.trick = [];
    if (!this.hands[0].length) return this.endRound();
    this.turn = w;
    this.changed();
  }
  endRound() {
    for (let i = 0; i < 4; i++) this.scores[i].push(roundScore(this.bids[i], this.won[i]));
    this.turn = -1;
    this.phase = this.round >= this.rounds ? 'over' : 'roundEnd';
    this.changed();
  }
  nextRound() {
    if (this.phase !== 'roundEnd') return 'Round is not finished';
    this.startRound();
    return null;
  }
  backToLobby() {
    if (this.phase !== 'over') return 'Game is not over';
    this.phase = 'lobby';
    this.reset();
    this.changed();
    return null;
  }
  changed() {
    this.touch();
    this.onChange();
    this.scheduleBot();
  }
  scheduleBot() {
    clearTimeout(this.botTimer);
    if ((this.phase === 'bid' || this.phase === 'play') && this.turn >= 0 && this.botControls(this.turn)) {
      const t = this.turn, ph = this.phase;
      this.botTimer = setTimeout(() => {
        if (this.turn !== t || this.phase !== ph || !this.botControls(t)) return;
        if (ph === 'bid') this.bid(t, botBid(this.hands[t]));
        else this.play(t, key(botPick(this, t)));
      }, BOT_DELAY);
    }
  }
  total(i) { return Math.round(this.scores[i].reduce((a, b) => a + b, 0) * 10) / 10; }

  // What one player is allowed to see. Other players' hands are never sent.
  view(me) {
    const myTurn = me >= 0 && this.turn === me && this.phase === 'play' && this.trick.length < 4;
    return {
      code: this.code,
      phase: this.phase,
      rounds: this.rounds,
      round: this.round,
      dealer: this.dealer,
      turn: this.turn,
      you: me,
      host: this.effectiveHost(),
      seats: this.seats.map((s, i) => s && {
        name: s.name,
        computer: s.isBot,
        auto: !s.isBot && s.bot,
        online: this.connected(i),
        cards: this.hands[i].length,
      }),
      bids: this.bids,
      won: this.won,
      trick: this.trick,
      trickWinner: this.trick.length === 4 ? winner(this.trick).p : -1,
      lastTrick: this.lastTrick,
      scores: this.scores,
      totals: [0, 1, 2, 3].map(i => this.total(i)),
      hand: me >= 0 ? this.hands[me] : [],
      legal: myTurn ? legal(this.hands[me], this.trick).map(key) : [],
      hint: me >= 0 && this.phase === 'bid' && this.turn === me ? botBid(this.hands[me]) : null,
    };
  }
  destroy() {
    clearTimeout(this.botTimer);
    clearTimeout(this.resolveTimer);
    for (const s of this.seats) if (s) clearTimeout(s.awayTimer);
  }
}

module.exports = { Room, legal, winner, botBid, roundScore, key, MIN_BID, MAX_BID };

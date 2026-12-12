(() => {
  const socket = io();
  const $ = id => document.getElementById(id);
  const SYM = { S: '♠', H: '♥', D: '♦', C: '♣' }, RN = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const SN = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
  const POS = ['s', 'w', 'n', 'e'];
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rk = r => RN[r] || r, key = c => c.s + c.r;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
  };
  let me = { code: null, token: null }, S = null, prevTrick = [];

  // ---------- sound effects (made in the browser, no audio files) ----------
  const Snd = (() => {
    let ctx = null, on = store.get('cb-sound') !== 'off';
    const ac = () => {
      if (!ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ctx = new C(); }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    };
    function tone(freq, dur, { type = 'sine', vol = 0.2, at = 0, slide = 0 } = {}) {
      const c = ac(); if (!c) return;
      const t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.03);
    }
    function noise(dur, { vol = 0.3, at = 0, freq = 2000, q = 1, type = 'bandpass' } = {}) {
      const c = ac(); if (!c) return;
      const t = c.currentTime + at, n = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
      const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      src.buffer = b; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
      src.connect(f).connect(g).connect(c.destination); src.start(t);
    }
    const notes = (list, opts) => list.forEach(([f, at, dur]) => tone(f, dur, { ...opts, at }));
    const fx = {
      card() { noise(0.07, { vol: 0.55, freq: 2600, q: 0.8 }); tone(170, 0.06, { type: 'triangle', vol: 0.08 }); },
      trump() { noise(0.12, { vol: 0.6, freq: 1100, q: 0.7 }); tone(120, 0.3, { type: 'triangle', vol: 0.28, slide: 0.55 }); tone(392, 0.18, { type: 'square', vol: 0.04, at: 0.04 }); },
      deal() { for (let i = 0; i < 13; i++) noise(0.035, { vol: 0.35, freq: 2800 + Math.random() * 1800, q: 1.2, at: i * 0.05 }); },
      bid() { tone(660, 0.08, { type: 'triangle', vol: 0.15 }); tone(990, 0.1, { type: 'triangle', vol: 0.12, at: 0.06 }); },
      turn() { tone(784, 0.16, { vol: 0.18 }); tone(1175, 0.28, { vol: 0.15, at: 0.12 }); },
      winTrick() { notes([[523, 0, 0.16], [659, 0.08, 0.16], [784, 0.16, 0.26]], { type: 'triangle', vol: 0.16 }); },
      loseTrick() { noise(0.28, { vol: 0.22, freq: 700, q: 0.4, type: 'lowpass' }); },
      roundGood() { notes([[523, 0, 0.25], [659, 0.11, 0.25], [784, 0.22, 0.25], [1047, 0.33, 0.45]], { type: 'triangle', vol: 0.16 }); },
      roundBad() { notes([[392, 0, 0.3], [330, 0.16, 0.3], [262, 0.32, 0.5]], { type: 'sawtooth', vol: 0.06 }); },
      gameWin() { notes([[523, 0, 0.18], [523, 0.15, 0.18], [523, 0.3, 0.18], [698, 0.45, 0.4], [880, 0.8, 0.25], [784, 1, 0.25], [1047, 1.2, 0.7]], { type: 'triangle', vol: 0.17 }); },
      join() { tone(440, 0.1, { vol: 0.15, slide: 2 }); },
      error() { tone(140, 0.18, { type: 'square', vol: 0.06 }); },
    };
    return {
      play(name) { if (!on) return; try { fx[name](); } catch { /* audio unavailable */ } },
      get on() { return on; },
      toggle() { on = !on; store.set('cb-sound', on ? 'on' : 'off'); if (on) ac(); return on; },
      unlock() { if (on) ac(); },
    };
  })();
  const sndBtn = () => {
    const b = $('sndBtn');
    b.setAttribute('aria-pressed', String(Snd.on));
    b.title = Snd.on ? 'Sound on (click to mute)' : 'Sound off (click to unmute)';
    b.classList.toggle('muted', !Snd.on);
  };
  // Browsers only allow sound after the player has touched the page.
  document.addEventListener('pointerdown', () => Snd.unlock());
  document.addEventListener('keydown', () => Snd.unlock());

  // Compare the previous and new game state and play a sound for what changed.
  function sounds(p, s) {
    if (!p || p.code !== s.code) return;
    if (s.phase === 'lobby') {
      if (s.seats.filter(Boolean).length > p.seats.filter(Boolean).length) Snd.play('join');
      return;
    }
    if (s.phase === 'bid' && (p.phase !== 'bid' || s.round !== p.round)) Snd.play('deal');
    if (s.round === p.round && s.bids.some((b, i) => b != null && p.bids[i] == null)) Snd.play('bid');
    if (s.trick.length > (p.trick.length === 4 ? 0 : p.trick.length)) {
      const c = s.trick[s.trick.length - 1].c;
      Snd.play(c.s === 'S' && s.trick[0].c.s !== 'S' ? 'trump' : 'card');
    }
    if (s.trickWinner >= 0 && p.trickWinner < 0) {
      setTimeout(() => Snd.play(s.trickWinner === s.you ? 'winTrick' : 'loseTrick'), 380);
    }
    const mine = v => (v.phase === 'bid' || v.phase === 'play') && v.turn === v.you && v.trick.length < 4;
    if (mine(s) && !mine(p)) setTimeout(() => Snd.play('turn'), 220);
    if (s.phase !== p.phase && (s.phase === 'roundEnd' || s.phase === 'over')) {
      if (s.phase === 'over') {
        const m = Math.max(...s.totals);
        Snd.play(s.totals[s.you] === m ? 'gameWin' : 'roundBad');
      } else Snd.play((s.scores[s.you] || [])[s.round - 1] >= 0 ? 'roundGood' : 'roundBad');
    }
  }
  let urlCode = (new URLSearchParams(location.search).get('room') || '').toUpperCase();

  const show = id => { for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id; };
  const toast = msg => {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800);
  };
  const emit = (ev, data = {}) => new Promise(res => socket.emit(ev, data, r => res(r || { ok: false, error: 'No response' })));
  const setUrl = code => {
    const u = new URL(location.href);
    if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
    history.replaceState(null, '', u);
  };
  const goHome = err => {
    me = { code: null, token: null }; S = null; urlCode = ''; setUrl(null);
    $('hbtns').innerHTML = ''; $('sub').textContent = 'Lakdi · play online with friends';
    $('homeErr').textContent = err || ''; show('home');
  };
  const nm = i => (i === S.you ? 'You' : (S.seats[i] && S.seats[i].name) || '');

  // ---------- joining ----------
  async function tryJoin(code, name) {
    const token = store.get('cb-token-' + code);
    const r = await emit('join', { code, token, name });
    if (!r.ok || r.needName) return r;
    me = { code, token: r.token };
    store.set('cb-token-' + code, r.token);
    setUrl(code);
    return r;
  }
  async function boot() {
    if (!urlCode) return show('home');
    const r = await tryJoin(urlCode, '');
    if (!r.ok) return goHome(r.error);
    if (r.needName) {
      $('joinCode').textContent = urlCode;
      $('joinWho').textContent = r.players.length ? 'At the table: ' + r.players.join(', ') : 'You are the first one here.';
      $('joinErr').textContent = r.phase !== 'lobby' ? 'This game has already started.' : '';
      show('join');
      $('jname').focus();
    }
  }
  $('name').value = $('jname').value = store.get('cb-name') || '';

  $('createBtn').onclick = async () => {
    const name = $('name').value.trim();
    if (!name) { $('homeErr').textContent = 'Please type your name'; return $('name').focus(); }
    store.set('cb-name', name);
    const r = await emit('create', { name, rounds: +$('rounds').value });
    if (!r.ok) return ($('homeErr').textContent = r.error);
    me = { code: r.code, token: r.token };
    urlCode = r.code;
    store.set('cb-token-' + r.code, r.token);
    setUrl(r.code);
  };
  $('joinCodeBtn').onclick = () => {
    const c = $('codeIn').value.trim().toUpperCase();
    if (c.length !== 5) return ($('homeErr').textContent = 'Game codes have 5 letters');
    urlCode = c; setUrl(c); boot();
  };
  $('codeIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('joinCodeBtn').click(); });
  $('name').addEventListener('keydown', e => { if (e.key === 'Enter') $('createBtn').click(); });
  $('jname').addEventListener('keydown', e => { if (e.key === 'Enter') $('joinBtn').click(); });
  $('joinBtn').onclick = async () => {
    const name = $('jname').value.trim();
    if (!name) return ($('joinErr').textContent = 'Please type your name');
    store.set('cb-name', name);
    const r = await tryJoin(urlCode, name);
    if (!r.ok) $('joinErr').textContent = r.error;
  };
  $('homeLink').onclick = e => { e.preventDefault(); if (me.code) emit('leave'); goHome(); };

  socket.on('state', st => { const prev = S; S = st; sounds(prev, st); render(); });
  socket.on('kicked', () => { store.del('cb-token-' + me.code); goHome('The host removed you from the table.'); });
  socket.on('connect', () => {
    if (me.code && me.token) emit('join', { code: me.code, token: me.token }).then(r => { if (!r.ok) goHome(r.error); });
  });
  socket.on('disconnect', () => toast('Connection lost. Reconnecting…'));

  // ---------- actions ----------
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled || !S) return;
    const a = b.dataset.act, seat = +b.dataset.seat;
    let r;
    if (a === 'fillBots') { for (let i = 0; i < 4; i++) if (!S.seats[i]) r = await emit('addBot', { seat: i }); }
    else if (a === 'bid') r = await emit('bid', { n: +b.dataset.n });
    else if (a === 'play') { b.disabled = true; r = await emit('play', { card: b.dataset.card }); }
    else if (a === 'leave') { await emit('leave'); store.del('cb-token-' + me.code); return goHome(); }
    else if (a === 'exit') { await emit('leave'); goHome(); return toast('You can rejoin from the same link'); }
    else r = await emit(a, { seat });
    if (r && !r.ok) { toast(r.error); Snd.play('error'); }
  });
  $('sndBtn').onclick = () => { Snd.toggle(); sndBtn(); if (Snd.on) Snd.play('bid'); };
  sndBtn();
  document.addEventListener('change', e => {
    if (e.target.id === 'rsel') emit('setRounds', { rounds: +e.target.value }).then(r => { if (!r.ok) toast(r.error); });
  });
  $('copyBtn').onclick = async () => {
    try { await navigator.clipboard.writeText($('shareUrl').value); toast('Link copied. Send it to your friends!'); }
    catch { $('shareUrl').select(); toast('Select the link and copy it'); }
  };

  // ---------- drawing ----------
  function card(c, tag = 'span', attrs = '', cls = '') {
    const red = c.s === 'H' || c.s === 'D';
    return `<${tag} class="card ${red ? 'red' : ''} ${cls}" ${attrs} aria-label="${rk(c.r)} of ${SN[c.s]}"><b>${rk(c.r)}<i>${SYM[c.s]}</i></b><em>${SYM[c.s]}</em></${tag}>`;
  }
  function render() {
    if (!S) return;
    if (S.phase === 'lobby') {
      show('lobby');
      $('hbtns').innerHTML = '<button class="btn ghost" data-act="leave">Leave</button>';
      $('sub').textContent = 'Lakdi · waiting for players';
      renderLobby();
    } else {
      show('game');
      $('hbtns').innerHTML = '<button class="btn ghost" data-act="exit">Leave table</button>';
      renderGame();
    }
  }
  function renderLobby() {
    const link = location.origin + '/?room=' + S.code, host = S.you === S.host;
    $('lCode').textContent = S.code;
    $('shareUrl').value = link;
    $('waBtn').href = 'https://wa.me/?text=' + encodeURIComponent('Join my Call Break game: ' + link);
    $('seatList').innerHTML = S.seats.map((s, i) => {
      if (!s) return `<li class="empty"><span class="av">${i + 1}</span><span class="nm">Empty seat</span>${host ? `<button class="btn sm ghost" data-act="addBot" data-seat="${i}">Add computer</button>` : ''}</li>`;
      const tags = [i === S.you ? '<span class="pill gold">You</span>' : '', i === S.host ? '<span class="pill">Host</span>' : '',
        s.computer ? '<span class="pill">Computer</span>' : '', !s.online ? '<span class="pill off">Offline</span>' : ''].join('');
      return `<li><span class="av">${esc(s.name.charAt(0).toUpperCase())}</span><span class="nm">${esc(s.name)}</span>${tags}${host && i !== S.you ? `<button class="btn sm ghost" data-act="removeSeat" data-seat="${i}">Remove</button>` : ''}</li>`;
    }).join('');
    const full = S.seats.every(Boolean), empty = S.seats.filter(s => !s).length;
    const hostName = (S.seats[S.host] && S.seats[S.host].name) || 'the host';
    $('lobbyCtl').innerHTML = host
      ? `<label class="rl">Rounds <select id="rsel">${[3, 5, 7, 10].map(n => `<option ${n === S.rounds ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
         ${empty ? `<button class="btn ghost" data-act="fillBots">Fill ${empty} with computers</button>` : ''}
         <button class="btn" data-act="start" ${full ? '' : 'disabled'}>${full ? 'Start game' : 'Need 4 players'}</button>`
      : `<p class="muted">${S.rounds} rounds · Waiting for ${esc(hostName)} to start the game…</p>`;
  }
  function seatHTML(i, P) {
    const s = S.seats[i], p = P(i), active = (S.phase === 'bid' || S.phase === 'play') && S.turn === i;
    if (!s) return '';
    const b = S.bids[i];
    const bw = b == null ? (active && S.phase === 'bid' ? 'Calling…' : '') : `Call ${b} · Won ${S.won[i]}`;
    const flags = [s.computer ? '<span class="flag">Computer</span>' : '', s.auto ? '<span class="flag">Computer playing</span>' : '',
      !s.online && !s.computer ? '<span class="flag">Offline</span>' : ''].join('');
    const hostBtn = S.you === S.host && !s.computer && !s.online && S.phase !== 'over'
      ? `<button class="btn sm" data-act="takeover" data-seat="${i}">${s.auto ? 'Wait for them' : 'Let computer play'}</button>` : '';
    const backs = p === 's' ? '' : `<div class="backs">${s.cards ? '<i></i>'.repeat(Math.min(3, s.cards)) + `<b>${s.cards}</b>` : ''}</div>`;
    const tag = `<span class="tag ${active ? 'on' : ''}">${i === S.dealer ? '<span class="dl" title="Dealer">D</span>' : ''}<span class="t">${esc(i === S.you ? s.name + ' (you)' : s.name)}</span></span>`;
    return `<div class="seat ${p}">${p === 'n' ? '' : backs}${tag}<span class="bw">${bw}</span>${flags}${hostBtn}${p === 'n' ? backs : ''}</div>`;
  }
  function renderGame() {
    const you = S.you < 0 ? 0 : S.you, P = i => POS[(i - you + 4) % 4];
    $('sub').textContent = `Room ${S.code} · Round ${S.round} of ${S.rounds}`;
    const full = S.trick.length === 4, seen = new Set(prevTrick.map(t => key(t.c)));
    const slots = [0, 1, 2, 3].map(i => {
      const t = S.trick.find(x => x.p === i);
      return `<div class="slot sl-${P(i)}">${t ? card(t.c, 'span', '', (seen.has(key(t.c)) ? '' : 'in-' + P(i)) + (i === S.trickWinner ? ' win' : '')) : ''}</div>`;
    }).join('');
    prevTrick = S.trick;
    $('felt').innerHTML = [0, 1, 2, 3].map(i => seatHTML(i, P)).join('') + `<div class="center">${slots}</div>`;
    overlay();
    const hand = $('hand'), live = S.legal.length > 0;
    hand.classList.toggle('live', live);
    hand.innerHTML = S.hand.map(c => card(c, 'button', `data-act="play" data-card="${key(c)}" ${S.legal.includes(key(c)) ? '' : 'disabled'}`)).join('');
    fit();
    const hostName = nm(S.host);
    let st = '';
    if (S.phase === 'bid') st = S.turn === S.you ? 'Your call: how many tricks will you win?' : `${nm(S.turn)} is calling…`;
    else if (S.phase === 'play') {
      if (full) st = `${nm(S.trickWinner)} ${S.trickWinner === S.you ? 'win' : 'wins'} the trick`;
      else if (S.turn === S.you) st = S.trick.length ? 'Your turn: play a highlighted card' : 'Your lead: play any card';
      else {
        const s = S.seats[S.turn];
        st = `${nm(S.turn)} is playing…` + (s && !s.online && !s.auto ? ' (offline, waiting for them)' : '');
      }
    } else if (S.phase === 'roundEnd') st = S.you === S.host ? `Round ${S.round} done` : `Waiting for ${hostName} to start the next round`;
    else if (S.phase === 'over') st = 'Game over';
    $('status').textContent = st;
    const lt = S.lastTrick;
    $('lastTrick').textContent = lt ? `Last trick: ${nm(lt.w)} won it with ${rk(lt.cards.find(x => x.p === lt.w).c.r)}${SYM[lt.cards.find(x => x.p === lt.w).c.s]}` : '';
    scoreboard();
  }
  function overlay() {
    const ov = $('ov'), host = S.you === S.host;
    if (S.phase === 'bid' && S.turn === S.you) {
      const made = S.bids.map((b, i) => (b != null && i !== S.you ? `${esc(nm(i))} ${b}` : '')).filter(Boolean).join(' · ');
      ov.innerHTML = `<div class="box"><h2>Make your call</h2><p>${made ? 'Calls so far: ' + made + '.' : 'You call first.'} Hint: about ${S.hint} looks right.</p><p class="small">Win double your call or more and you lose your call.</p>
        <div class="bids">${[2, 3, 4, 5, 6, 7, 8].map(n => `<button data-act="bid" data-n="${n}" class="${n === S.hint ? 'sug' : ''}">${n}</button>`).join('')}</div></div>`;
    } else if (S.phase === 'roundEnd' || S.phase === 'over') {
      const r = S.round - 1;
      const rows = [0, 1, 2, 3].map(i => {
        const sc = S.scores[i][r];
        return `<tr><td>${esc(nm(i))}</td><td>${S.bids[i]}</td><td>${S.won[i]}</td><td class="${sc < 0 ? 'neg' : 'pos'}">${sc > 0 ? '+' : ''}${sc.toFixed(1)}</td><td>${S.totals[i].toFixed(1)}</td></tr>`;
      }).join('');
      let head = `Round ${S.round} result`, line = '';
      if (S.phase === 'over') {
        const m = Math.max(...S.totals), w = [0, 1, 2, 3].filter(i => S.totals[i] === m);
        head = w.includes(S.you) ? (w.length > 1 ? 'You tied for the win!' : 'You win! 🏆') : `${esc(w.map(i => nm(i)).join(' & '))} ${w.length > 1 ? 'win' : 'wins'}`;
        line = `<p>Final scores after ${S.rounds} rounds.</p>`;
      }
      const btn = host
        ? `<button class="btn" data-act="${S.phase === 'over' ? 'lobby' : 'nextRound'}">${S.phase === 'over' ? 'Play again' : 'Next round'}</button>`
        : `<p>Waiting for ${esc(nm(S.host))}…</p>`;
      ov.innerHTML = `<div class="box"><h2>${head}</h2>${line}<table class="res"><tr><th>Player</th><th>Call</th><th>Won</th><th>Round</th><th>Total</th></tr>${rows}</table>${btn}</div>`;
    } else ov.innerHTML = '';
  }
  function scoreboard() {
    let body = '';
    for (let r = 0; r < S.rounds; r++) {
      const done = r < S.scores[0].length, cur = r === S.round - 1 && !done;
      body += `<tr><td>Round ${r + 1}</td>${[0, 1, 2, 3].map(i => {
        if (done) { const v = S.scores[i][r]; return `<td class="${v < 0 ? 'neg' : ''}">${v.toFixed(1)}</td>`; }
        if (cur && S.bids[i] != null) return `<td class="cur">${S.won[i]}/${S.bids[i]}</td>`;
        return '<td>–</td>';
      }).join('')}</tr>`;
    }
    $('sc').innerHTML = `<thead><tr><th></th>${[0, 1, 2, 3].map(i => `<th title="${esc(nm(i))}">${esc(nm(i))}</th>`).join('')}</tr></thead><tbody>${body}</tbody>
      <tfoot><tr><td>Total</td>${S.totals.map(t => `<td>${t.toFixed(1)}</td>`).join('')}</tr></tfoot>`;
  }
  function fit() {
    const h = $('hand'), c = h.querySelector('.card');
    if (!c) return;
    const n = h.children.length, cw = c.offsetWidth, W = h.clientWidth - 8;
    const ov = n > 1 ? Math.min(-cw * 0.12, (W - n * cw) / (n - 1)) : 0;
    h.style.setProperty('--ov', Math.max(ov, -cw * 0.78) + 'px');
  }
  const handObs = new ResizeObserver(fit);
  handObs.observe($('hand'));

  boot();
})();

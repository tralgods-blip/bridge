/* «Блек Джек» — правила без інтерфейсу. Справжній стан гри живе лише в хоста; гравцям — view(g, i) (без шуза й закритої карти дилера).
 *
 * Шуз — 6 колод, тасується, коли лишилась чверть. Дилер бере до 17, на м’яких 17 зупиняється; при тузі чи десятці
 * відкритою дивиться закриту карту — блек джек дилера закінчує роздачу одразу (подвоєння/розділення не програються).
 * Блек джек гравця платить 3 до 2. Подвоїти — на двох картах (і після розділення), розділити пару однакової вартості —
 * до 4 рук (тузи — по одній карті, без повторного розділення), здатися — на перших двох картах, повертається половина.
 *
 * Дилер: 'bot' — гра проти «казино» (безкінечний банк); 'rotate' — кожну роздачу банкує наступний гравець: він не ставить,
 * усі виграші/програші йдуть з його фішок (не вистачило — виграші пропорційно урізаються, а він — банкрут).
 * Кінець: 'r10' / 'r20' / 'r30' — стільки роздач; 'bust' — поки фішки не лишаться в одного; 'free' — без кінця (хост завершує).
 * Хто має менше мінімальної ставки — вибуває й дивиться. */
(function (root) {
  'use strict';
  const SUITS = ['S', 'H', 'D', 'C'];
  const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
  const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const RANK_LABEL = { T: '10', J: 'В', Q: 'Д', K: 'К', A: 'Т' };
  const DECKS = 6, MAX_PLAYERS = 7, MAX_HANDS = 4, MIN_BET = 10;
  const TURN_MS = 30000, BET_MS = 30000;
  const END_ROUNDS = { r10: 10, r20: 20, r30: 30 };
  const CHIP_OPTS = [500, 1000, 5000];

  const cardVal = r => r === 'A' ? 11 : 'TJQK'.includes(r) ? 10 : +r;
  function handValue(cards) {
    let t = 0, a = 0;
    for (const c of cards) { if (!c || c.hidden) continue; t += cardVal(c.r); if (c.r === 'A') a++; }
    while (t > 21 && a) { t -= 10; a--; }
    return { total: t, soft: a > 0 };
  }
  const isBJ = h => h.cards.length === 2 && !h.split && handValue(h.cards).total === 21;
  const dealerBJ = d => d.cards.length === 2 && handValue(d.cards).total === 21;

  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function newShoe(g) {
    const s = [];
    for (let d = 0; d < DECKS; d++) for (const su of SUITS) for (const r of RANKS) s.push({ id: 'c' + (++g.cardNo), r, s: su });
    g.shoe = shuffle(s);
    g.shoeN = s.length;
  }
  function draw(g) {
    if (!g.shoe.length) newShoe(g);
    const c = g.shoe.pop();
    c.o = ++g.dealt;   // порядок роздачі — для анімації
    return c;
  }
  function log(g, e) {
    e.seq = ++g.seq;
    g.feed.push(e);
    if (g.feed.length > 160) g.feed.splice(0, g.feed.length - 160);
  }

  function normOpts(o) {
    o = o || {};
    return {
      dealer: 'bot',   // дилер завжди бот (режим «по черзі» в лобі прибрано; код лишився)
      end: ['r10', 'r20', 'r30', 'bust', 'free'].includes(o.end) ? o.end : 'r20',
      chips: CHIP_OPTS.includes(+o.chips) ? +o.chips : 1000,
    };
  }
  const minPlayers = opts => normOpts(opts).dealer === 'rotate' ? 2 : 1;

  function newMatch(players, opts) {
    const o = normOpts(opts);
    const g = {
      v: 1, opts: o, round: 0, seq: 0, feed: [], cardNo: 0, dealt: 0, shoe: [], shoeN: 0,
      players: players.map(p => ({ name: p.name, isBot: !!p.isBot, chips: o.chips, bet: null, hands: [], net: 0, out: false, left: false })),
      dealerSeat: -1, dealer: { cards: [], revealed: false }, phase: 'bet', turn: -1, hand: 0, turnNo: 0, betNo: 0, result: null,
    };
    newShoe(g);
    startRound(g);
    return g;
  }
  const active = (g, i) => { const p = g.players[i]; return p && !p.out && !p.left; };
  // хто ставить у цій роздачі
  function bettors(g) { const r = []; g.players.forEach((p, i) => { if (active(g, i) && i !== g.dealerSeat) r.push(i); }); return r; }
  // порядок ходу: від гравця ліворуч від дилера
  function seatOrder(g) {
    const n = g.players.length, st = g.dealerSeat >= 0 ? g.dealerSeat + 1 : 0, r = [];
    for (let k = 0; k < n; k++) r.push((st + k) % n);
    return r;
  }

  function startRound(g) {
    g.round++;
    if (g.opts.dealer === 'rotate') {
      const n = g.players.length;
      let d = g.dealerSeat;
      for (let k = 1; k <= n; k++) { const i = (d + k + n) % n; if (active(g, i)) { d = i; break; } }
      g.dealerSeat = d;
    }
    g.players.forEach(p => { p.bet = null; p.hands = []; p.net = 0; });
    if (g.shoe.length < g.shoeN * 0.25) { newShoe(g); log(g, { kind: 'shuffle' }); }
    g.dealer = { cards: [], revealed: false };
    g.phase = 'bet'; g.turn = -1; g.hand = 0; g.betNo++;
    log(g, { kind: 'start', round: g.round, dealer: g.dealerSeat });
  }

  function dealIfReady(g) {
    if (g.phase !== 'bet') return;
    const b = bettors(g);
    if (b.some(i => g.players[i].bet == null)) return;
    if (!b.some(i => g.players[i].bet > 0)) {   // ніхто не поставив — чекаємо далі
      b.forEach(i => { g.players[i].bet = null; });
      g.betNo++;
      log(g, { kind: 'nobet' });
      return;
    }
    deal(g);
  }
  function deal(g) {
    const order = seatOrder(g).filter(i => i !== g.dealerSeat && active(g, i) && g.players[i].bet > 0);
    order.forEach(i => { const p = g.players[i]; p.hands = [{ cards: [], bet: p.bet, done: false, doubled: false, split: false, aces: false, res: null, net: 0 }]; });
    for (let pass = 0; pass < 2; pass++) {
      order.forEach(i => g.players[i].hands[0].cards.push(draw(g)));
      g.dealer.cards.push(draw(g));
    }
    log(g, { kind: 'deal', n: order.length * 2 + 2 });
    order.forEach(i => { const h = g.players[i].hands[0]; if (isBJ(h)) { h.done = true; log(g, { kind: 'bj', seat: i }); } });
    // дилер з тузом або десяткою дивиться закриту карту
    if (cardVal(g.dealer.cards[0].r) >= 10 && dealerBJ(g.dealer)) {
      g.dealer.revealed = true;
      log(g, { kind: 'dealerbj' });
      settle(g);
      return;
    }
    g.phase = 'play';
    g.turn = -1;
    advance(g);
  }
  // наступна рука, що ще не дограна
  function advance(g) {
    const order = seatOrder(g).filter(i => g.players[i].hands.length);
    let start = 0;
    if (g.turn >= 0) {
      const p = g.players[g.turn];
      for (let h = g.hand; h < p.hands.length; h++) if (!p.hands[h].done) { g.hand = h; g.turnNo++; return; }
      start = order.indexOf(g.turn) + 1;
    }
    for (let k = start; k < order.length; k++) {
      const i = order[k], hs = g.players[i].hands;
      const h = hs.findIndex(x => !x.done);
      if (h >= 0 && !g.players[i].left) { g.turn = i; g.hand = h; g.turnNo++; return; }
      if (h >= 0) hs.forEach(x => { x.done = true; });   // вийшов — його руки стоять
    }
    g.turn = -1; g.hand = 0;
    dealerStart(g);
  }
  function liveHands(g) {
    const r = [];
    g.players.forEach(p => p.hands.forEach(h => { const v = handValue(h.cards).total; if (h.res !== 'surrender' && v <= 21 && !isBJ(h)) r.push(h); }));
    return r;
  }
  function dealerStart(g) {
    g.phase = 'dealer';
    g.dealer.revealed = true;
    log(g, { kind: 'reveal', total: handValue(g.dealer.cards).total });
  }
  // хост кличе це раз на ~секунду: дилер бере по одній карті
  function dealerStep(g) {
    if (g.phase !== 'dealer') return false;
    const v = handValue(g.dealer.cards);
    if (liveHands(g).length && v.total < 17) {
      const c = draw(g);
      g.dealer.cards.push(c);
      const t = handValue(g.dealer.cards).total;
      log(g, { kind: 'dhit', card: c, total: t });
      return true;
    }
    if (v.total > 21) log(g, { kind: 'dbust', total: v.total });
    settle(g);
    return true;
  }

  function settle(g) {
    const d = handValue(g.dealer.cards).total, dBJ = dealerBJ(g.dealer);
    let W = 0, L = 0;
    const wins = [];
    g.players.forEach(p => p.hands.forEach(h => {
      const v = handValue(h.cards).total, bj = isBJ(h);
      let net;
      if (h.res === 'surrender') net = -Math.ceil(h.bet / 2);
      else if (v > 21) { h.res = 'bust'; net = -h.bet; }
      else if (bj && dBJ) { h.res = 'push'; net = 0; }
      else if (bj) { h.res = 'bj'; net = Math.floor(h.bet * 1.5); }
      else if (dBJ) { h.res = 'lose'; net = -h.bet; }
      else if (d > 21 || v > d) { h.res = 'win'; net = h.bet; }
      else if (v === d) { h.res = 'push'; net = 0; }
      else { h.res = 'lose'; net = -h.bet; }
      h.net = net;
      if (net > 0) { W += net; wins.push(h); } else L -= net;
    }));
    // банк гравця: не вистачає на виграші — урізаємо пропорційно
    if (g.dealerSeat >= 0) {
      const bank = g.players[g.dealerSeat];
      if (bank.chips + L - W < 0 && W > 0) {
        const f = Math.max(0, bank.chips + L) / W;
        let paid = 0;
        wins.forEach(h => { h.net = Math.floor(h.net * f); h.cut = true; paid += h.net; });
        bank.net = bank.chips + L - paid >= 0 ? L - paid : -bank.chips;
      } else bank.net = L - W;
      bank.chips += bank.net;
    }
    g.players.forEach((p, i) => {
      if (i === g.dealerSeat) return;
      let net = 0;
      p.hands.forEach(h => { p.chips += h.bet + h.net; net += h.net; });
      p.net = net;
    });
    g.phase = 'settle';
    g.turn = -1;
    log(g, { kind: 'settle', dealer: dBJ ? 'bj' : d, nets: g.players.map((p, i) => (p.hands.length || i === g.dealerSeat) ? p.net : null) });
  }

  // після підсумку роздачі — наступна або кінець гри
  function proceed(g) {
    if (g.phase !== 'settle') return;
    g.players.forEach((p, i) => { if (!p.out && !p.left && p.chips < MIN_BET) { p.out = true; log(g, { kind: 'broke', seat: i }); } });
    const n = g.players.filter((p, i) => active(g, i)).length, rot = g.opts.dealer === 'rotate';
    const total = g.players.filter(p => !p.left).length;
    let over = n === 0 || (rot && n < 2);
    if (END_ROUNDS[g.opts.end] && g.round >= END_ROUNDS[g.opts.end]) over = true;
    if (g.opts.end === 'bust' && total >= 2 && n <= 1) over = true;
    if (over) finish(g); else startRound(g);
  }
  function finish(g) {
    // фішки, що лежать на столі, повертаються власникам
    if (g.phase === 'bet') g.players.forEach(p => { if (p.bet > 0) p.chips += p.bet; p.bet = null; });
    else if (g.phase === 'play' || g.phase === 'dealer') g.players.forEach(p => { p.hands.forEach(h => { p.chips += h.bet; }); p.hands = []; });
    const rank = g.players.map((p, i) => i).sort((a, b) => g.players[b].chips - g.players[a].chips || a - b);
    const top = g.players[rank[0]].chips;
    g.phase = 'matchOver';
    g.turn = -1;
    g.result = { rank, winners: rank.filter(i => g.players[i].chips === top && top > 0) };
    log(g, { kind: 'end', seat: g.result.winners.length ? g.result.winners[0] : -1 });
  }

  // ---------- дії ----------
  function canFor(g, i) {
    const p = g.players[i], c = {};
    if (!p) return c;
    if (g.phase === 'bet' && bettors(g).includes(i) && p.bet == null) c.bet = true;
    if (g.phase === 'play' && g.turn === i) {
      const h = p.hands[g.hand];
      if (!h || h.done) return c;
      const two = h.cards.length === 2;
      c.hit = c.stand = true;
      c.double = two && !h.aces && p.chips >= h.bet;
      c.split = two && cardVal(h.cards[0].r) === cardVal(h.cards[1].r) && p.hands.length < MAX_HANDS && p.chips >= h.bet && !h.aces;
      c.surrender = two && p.hands.length === 1 && !h.split;
    }
    return c;
  }
  function finishHand(g, i, h) {
    const t = handValue(h.cards).total;
    if (t > 21) { h.done = true; log(g, { kind: 'bust', seat: i, total: t }); }
    else if (t === 21) h.done = true;
  }
  function act(g, i, a) {
    const p = g.players[i];
    if (!p || !a) return 'Невідома дія';
    if (a.type === 'bet') {
      if (g.phase !== 'bet') return 'Ставки вже зроблено';
      if (!bettors(g).includes(i)) return i === g.dealerSeat ? 'Ви банкуєте — ставок не робите' : 'Ви не граєте цю роздачу';
      if (p.bet != null) return 'Ставку вже зроблено';
      const amt = Math.floor(+a.amount || 0);
      if (amt !== 0 && (amt < MIN_BET || amt > p.chips)) return amt > p.chips ? 'Не вистачає фішок' : `Мінімальна ставка — ${MIN_BET}`;
      p.bet = amt;
      p.chips -= amt;
      log(g, { kind: amt ? 'bet' : 'sit', seat: i, amount: amt });
      dealIfReady(g);
      return null;
    }
    if (g.phase !== 'play') return 'Зараз не ваш хід';
    if (g.turn !== i) return 'Зараз не ваш хід';
    const can = canFor(g, i), h = p.hands[g.hand];
    if (!can[a.type]) return a.type === 'double' || a.type === 'split' ? (p.chips < h.bet ? 'Не вистачає фішок' : 'Зараз так не можна') : 'Зараз так не можна';
    const hi = g.hand;
    if (a.type === 'hit') {
      const c = draw(g);
      h.cards.push(c);
      log(g, { kind: 'hit', seat: i, hand: hi, card: c, total: handValue(h.cards).total });
      finishHand(g, i, h);
    } else if (a.type === 'stand') {
      h.done = true;
      log(g, { kind: 'stand', seat: i, hand: hi, total: handValue(h.cards).total });
    } else if (a.type === 'double') {
      p.chips -= h.bet;
      h.bet *= 2;
      h.doubled = true;
      const c = draw(g);
      h.cards.push(c);
      h.done = true;
      log(g, { kind: 'double', seat: i, hand: hi, card: c, total: handValue(h.cards).total });
      if (handValue(h.cards).total > 21) log(g, { kind: 'bust', seat: i, total: handValue(h.cards).total });
    } else if (a.type === 'split') {
      p.chips -= h.bet;
      const aces = h.cards[0].r === 'A';
      const h2 = { cards: [h.cards.pop()], bet: h.bet, done: false, doubled: false, split: true, aces, res: null, net: 0 };
      h.split = true; h.aces = aces;
      h.cards.push(draw(g));
      h2.cards.push(draw(g));
      p.hands.splice(hi + 1, 0, h2);
      log(g, { kind: 'split', seat: i, hand: hi });
      if (aces) { h.done = h2.done = true; }
      else { finishHand(g, i, h); finishHand(g, i, h2); }
    } else if (a.type === 'surrender') {
      h.res = 'surrender';
      h.done = true;
      log(g, { kind: 'surrender', seat: i });
    }
    advance(g);
    return null;
  }

  // хвилина на ставки минула: хто не поставив — пропускає роздачу
  function timeoutBets(g) {
    if (g.phase !== 'bet') return;
    bettors(g).forEach(i => { const p = g.players[i]; if (p.bet == null) { p.bet = 0; log(g, { kind: 'sit', seat: i, amount: 0, timeout: true }); } });
    dealIfReady(g);
  }
  // не встиг походити — «Досить»
  function timeoutTurn(g) {
    if (g.phase !== 'play' || g.turn < 0) return;
    const p = g.players[g.turn], h = p.hands[g.hand];
    log(g, { kind: 'timeout', seat: g.turn });
    if (h) h.done = true;
    advance(g);
  }
  // сів за стіл посеред гри — грає з наступної роздачі (або з цієї, якщо ще йдуть ставки)
  function addPlayer(g, name, isBot) {
    g.players.push({ name, isBot: !!isBot, chips: g.opts.chips, bet: null, hands: [], net: 0, out: false, left: false });
    log(g, { kind: 'join', seat: g.players.length - 1 });
  }
  function removePlayer(g, i) {
    const p = g.players[i];
    if (!p || p.left) return;
    p.left = true;
    log(g, { kind: 'left', seat: i });
    if (g.phase === 'bet') { if (p.bet == null) p.bet = 0; dealIfReady(g); }
    else if (g.phase === 'play' && g.turn === i) { p.hands.forEach(h => { h.done = true; }); advance(g); }
  }

  function view(g, i) {
    const { shoe, ...rest } = g;
    const v = JSON.parse(JSON.stringify(rest));
    if (!g.dealer.revealed && v.dealer.cards[1]) v.dealer.cards[1] = { id: v.dealer.cards[1].id, o: v.dealer.cards[1].o, hidden: true };
    v.shoeLeft = g.shoe.length;
    v.seat = i;
    v.can = i >= 0 ? canFor(g, i) : {};
    v.bettors = bettors(g);
    return v;
  }

  const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c; };
  const chipsWord = n => plural(n, 'фішка', 'фішки', 'фішок');
  // розклад суми на фішки (для малювання стосів)
  const DENOMS = [1000, 500, 100, 25, 10, 5, 1];
  function chipStack(amount, max) {
    const r = [];
    let a = Math.max(0, Math.floor(amount));
    for (const d of DENOMS) while (a >= d && r.length < (max || 12)) { r.push(d); a -= d; }
    return r;
  }

  root.BJEngine = {
    SUITS, RANKS, SUIT_SYM, RANK_LABEL, DECKS, MAX_PLAYERS, MAX_HANDS, MIN_BET, TURN_MS, BET_MS, END_ROUNDS, CHIP_OPTS, DENOMS,
    cardVal, handValue, isBJ, normOpts, minPlayers, newMatch, act, canFor, bettors, timeoutBets, timeoutTurn, dealerStep, proceed, finish,
    addPlayer, removePlayer, view, chipStack, chipsWord, plural,
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* «Техаський холдем» — правила без інтерфейсу. Справжній стан гри живе лише в хоста; гравцям — view(g, i)
 * (без колоди й чужих закритих карт, поки їх не показали).
 *
 * No-limit холдем, 52 карти, 2–10 гравців. Кнопка дилера ходить по колу; малий і великий блайнд (удвох — кнопка ставить малий).
 * Префлоп → флоп (3) → тьорн (1) → рівер (1), перед кожною вулицею «спалюється» карта. Мінімальний рейз — на розмір
 * попереднього рейзу (не менше великого блайнда); неповний ва-банк не відкриває торгівлю тим, хто вже ходив.
 * Побічні банки — за внесками; нічия ділить банк, зайва фішка — першому ліворуч від кнопки.
 *
 * Режими: 'tour' — турнір: однакові фішки, блайнди ростуть кожні N роздач, без фішок — вибув, перемагає останній;
 *         'cash' — кеш: блайнди сталі, без фішок — можна докупити (боти докуповують самі), рахунок — за виграшем від усіх докупок.
 * Фази: 'play' — торгівля; 'street' — вулицю доторговано, хост за мить кличе step() (збирає ставки й викладає карти / вскриття);
 *       'handOver' — підсумок роздачі (переможець без вскриття може показати карти), далі proceed(); 'wait' — у кеші замало гравців з фішками;
 *       'matchOver' — кінець. */
(function (root) {
  'use strict';
  const SUITS = ['S', 'H', 'D', 'C'];
  const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
  const RV = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 10, J: 11, Q: 12, K: 13, A: 14 };
  const VR = { 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const SUIT_SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const RANK_LABEL = { T: '10', J: 'В', Q: 'Д', K: 'К', A: 'Т' };
  const MAX_PLAYERS = 10, MIN_PLAYERS = 2;
  const CHIP_OPTS = [1000, 2000, 5000];
  const SPEED = { fast: 6, normal: 10, slow: 15 };
  const END_HANDS = { h30: 30, h60: 60, h100: 100 };
  const LEVELS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];
  const STREETS = ['префлоп', 'флоп', 'тьорн', 'рівер'];
  const MAX_HANDS = 2000;   // запобіжник

  // ---------- назви ----------
  const R_NOM = { 2: 'двійка', 3: 'трійка', 4: 'четвірка', 5: 'п’ятірка', 6: 'шістка', 7: 'сімка', 8: 'вісімка', 9: 'дев’ятка', 10: 'десятка', 11: 'валет', 12: 'дама', 13: 'король', 14: 'туз' };
  const R_PL = { 2: 'двійки', 3: 'трійки', 4: 'четвірки', 5: 'п’ятірки', 6: 'шістки', 7: 'сімки', 8: 'вісімки', 9: 'дев’ятки', 10: 'десятки', 11: 'вальти', 12: 'дами', 13: 'королі', 14: 'тузи' };
  const R_GPL = { 2: 'двійок', 3: 'трійок', 4: 'четвірок', 5: 'п’ятірок', 6: 'шісток', 7: 'сімок', 8: 'вісімок', 9: 'дев’яток', 10: 'десяток', 11: 'вальтів', 12: 'дам', 13: 'королів', 14: 'тузів' };
  const R_GEN = { 2: 'двійки', 3: 'трійки', 4: 'четвірки', 5: 'п’ятірки', 6: 'шістки', 7: 'сімки', 8: 'вісімки', 9: 'дев’ятки', 10: 'десятки', 11: 'валета', 12: 'дами', 13: 'короля', 14: 'туза' };
  const CAT = ['Старша карта', 'Пара', 'Дві пари', 'Трійка', 'Стріт', 'Флеш', 'Фул-хаус', 'Каре', 'Стріт-флеш', 'Роял-флеш'];
  function handName(cat, k) {
    switch (cat) {
      case 0: return `Старша карта — ${R_NOM[k[0]]}`;
      case 1: return `Пара: ${R_PL[k[0]]}`;
      case 2: return `Дві пари: ${R_PL[k[0]]} і ${R_PL[k[1]]}`;
      case 3: return `Трійка: ${R_PL[k[0]]}`;
      case 4: return `Стріт до ${R_GEN[k[0]]}`;
      case 5: return `Флеш до ${R_GEN[k[0]]}`;
      case 6: return `Фул-хаус: ${R_PL[k[0]]} на ${R_PL[k[1]]}`;
      case 7: return `Каре: ${R_PL[k[0]]}`;
      case 8: return k[0] === 14 ? 'Роял-флеш' : `Стріт-флеш до ${R_GEN[k[0]]}`;
      default: return '';
    }
  }

  // ---------- оцінка руки (5–7 карт) ----------
  const enc = (cat, ks) => { let s = cat; for (let k = 0; k < 5; k++) s = s * 15 + (ks[k] || 0); return s; };
  function straightHigh(vals) {
    const has = new Set(vals);
    if (has.has(14)) has.add(1);
    for (let h = 14; h >= 5; h--) { let ok = true; for (let d = 0; d < 5; d++) if (!has.has(h - d)) { ok = false; break; } if (ok) return h; }
    return 0;
  }
  // { score, cat, name, best: [id × 5] }
  function evaluate(cards) {
    cards = cards.filter(Boolean);
    const cnt = {}, bySuit = { S: [], H: [], D: [], C: [] };
    cards.forEach(c => { const v = RV[c.r]; cnt[v] = (cnt[v] || 0) + 1; bySuit[c.s].push(c); });
    const vals = Object.keys(cnt).map(Number).sort((a, b) => b - a);
    const take = (want, pool) => {   // карти за списком номіналів (туз у «колесі» — як 1)
      const used = new Set(), r = [];
      want.forEach(v => { const x = (pool || cards).find(c => !used.has(c.id) && (RV[c.r] === v || (v === 1 && c.r === 'A'))); if (x) { used.add(x.id); r.push(x.id); } });
      return r;
    };
    const res = (cat, ks, best) => ({ score: enc(cat, ks), cat: cat === 8 && ks[0] === 14 ? 9 : cat, name: handName(cat, ks), best, ks });
    const n = cards.length;
    // стріт-флеш
    for (const s of SUITS) {
      if (bySuit[s].length >= 5) {
        const sv = bySuit[s].map(c => RV[c.r]), h = straightHigh(sv);
        if (h) { const w = [h, h - 1, h - 2, h - 3, h - 4]; return res(8, [h], take(w, bySuit[s])); }
      }
    }
    const quads = vals.filter(v => cnt[v] === 4), trips = vals.filter(v => cnt[v] === 3), pairs = vals.filter(v => cnt[v] === 2);
    if (quads.length) {
      const q = quads[0], k = vals.find(v => v !== q);
      return res(7, [q, k], take([q, q, q, q].concat(k ? [k] : [])));
    }
    if (trips.length && (trips.length > 1 || pairs.length)) {
      const t = trips[0], p = Math.max(trips[1] || 0, pairs[0] || 0);
      return res(6, [t, p], take([t, t, t, p, p]));
    }
    for (const s of SUITS) {
      if (bySuit[s].length >= 5) {
        const top = bySuit[s].map(c => RV[c.r]).sort((a, b) => b - a).slice(0, 5);
        return res(5, top, take(top, bySuit[s]));
      }
    }
    const sh = straightHigh(vals);
    if (sh && n >= 5) return res(4, [sh], take([sh, sh - 1, sh - 2, sh - 3, sh - 4]));
    if (trips.length) {
      const t = trips[0], ks = vals.filter(v => v !== t).slice(0, 2);
      return res(3, [t].concat(ks), take([t, t, t].concat(ks)));
    }
    if (pairs.length >= 2) {
      const a = pairs[0], b = pairs[1], k = vals.filter(v => v !== a && v !== b)[0];
      return res(2, [a, b, k || 0], take([a, a, b, b].concat(k ? [k] : [])));
    }
    if (pairs.length) {
      const a = pairs[0], ks = vals.filter(v => v !== a).slice(0, 3);
      return res(1, [a].concat(ks), take([a, a].concat(ks)));
    }
    const top = vals.slice(0, 5);
    return res(0, top, take(top));
  }
  // підказка гравцю: що зараз у нього (на префлопі — пара / старша карта / одномастні)
  function describe(hole, board) {
    hole = (hole || []).filter(c => c && !c.hidden);
    if (hole.length < 2) return null;
    const e = evaluate(hole.concat(board || []));
    let extra = '';
    if (!board || !board.length) {
      const suited = hole[0].s === hole[1].s, gap = Math.abs(RV[hole[0].r] - RV[hole[1].r]);
      extra = e.cat === 1 ? '' : (suited ? 'одномастні' : '') + (gap === 1 ? (suited ? ', ' : '') + 'підряд' : '');
    }
    return { cat: e.cat, name: e.name, extra, best: board && board.length >= 3 ? e.best : [] };
  }

  // ---------- колода ----------
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function newDeck(g) {
    const d = [];
    for (const s of SUITS) for (const r of RANKS) d.push({ id: 'c' + (++g.cardNo), r, s });
    g.deck = shuffle(d);
  }
  function draw(g) { const c = g.deck.pop(); c.o = ++g.dealt; return c; }
  function log(g, e) {
    e.seq = ++g.seq;
    g.feed.push(e);
    if (g.feed.length > 200) g.feed.splice(0, g.feed.length - 200);
  }

  function normOpts(o) {
    o = o || {};
    return {
      mode: o.mode === 'cash' ? 'cash' : 'tour',
      chips: CHIP_OPTS.includes(+o.chips) ? +o.chips : 1000,
      speed: SPEED[o.speed] ? o.speed : 'normal',
      end: END_HANDS[o.end] || o.end === 'free' ? o.end : 'free',
    };
  }
  const nice = x => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, x)))), m = x / p; return Math.round((m <= 1.2 ? 1 : m <= 1.7 ? 1.5 : m <= 2.2 ? 2 : m <= 2.7 ? 2.5 : m <= 3.5 ? 3 : m <= 4.5 ? 4 : m <= 5.5 ? 5 : m <= 7 ? 6 : m <= 9 ? 8 : 10) * p); };
  function blindsAt(opts, level) {
    if (opts.mode === 'cash') { const bb = Math.max(2, Math.round(opts.chips / 100)); return { sb: Math.floor(bb / 2), bb }; }
    const base = Math.max(2, Math.round(opts.chips / 50));
    const bb = level === 0 ? base : nice(base * LEVELS[Math.min(level, LEVELS.length - 1)]);
    return { sb: Math.floor(bb / 2), bb };
  }
  const levelOf = g => g.opts.mode === 'tour' ? Math.floor(Math.max(0, g.hand - 1) / SPEED[g.opts.speed]) : 0;
  const handsToNext = g => g.opts.mode === 'tour' ? SPEED[g.opts.speed] - ((g.hand - 1) % SPEED[g.opts.speed]) : 0;

  const newStats = () => ({ hands: 0, won: 0, biggest: 0, best: null, allins: 0, showdowns: 0 });
  function newPlayer(p, chips) {
    return { name: p.name, isBot: !!p.isBot, chips, hole: [], bet: 0, total: 0, folded: false, allin: false, acted: false, inHand: false,
      out: false, left: false, broke: false, shown: false, rebuys: 0, place: 0, net: 0, stats: newStats() };
  }
  function newMatch(players, opts) {
    const o = normOpts(opts);
    const g = {
      v: 1, opts: o, hand: 0, seq: 0, feed: [], cardNo: 0, dealt: 0, deck: [], board: [], burned: 0,
      players: players.map(p => newPlayer(p, o.chips)),
      button: -1, sbSeat: -1, bbSeat: -1, blinds: blindsAt(o, 0), level: 0,
      phase: 'play', street: 0, turn: -1, curBet: 0, minRaise: 0, runout: false, turnNo: 0, win: null, result: null, outCount: 0,
    };
    startHand(g);
    return g;
  }
  const seated = (g, i) => { const p = g.players[i]; return p && !p.out && !p.left; };
  const canPlay = (g, i) => seated(g, i) && g.players[i].chips > 0;
  function nextFrom(g, i, pred) {
    const n = g.players.length;
    for (let k = 1; k <= n; k++) { const j = ((i + k) % n + n) % n; if (pred(j)) return j; }
    return -1;
  }
  const inHand = (g, i) => g.players[i].inHand && !g.players[i].folded;
  const needs = (g, i) => { const p = g.players[i]; return p.inHand && !p.folded && !p.allin && (!p.acted || p.bet < g.curBet); };
  const potOf = g => g.players.reduce((s, p) => s + p.total, 0);
  const contenders = g => g.players.map((p, i) => i).filter(i => inHand(g, i));

  function startHand(g) {
    if (g.hand >= MAX_HANDS) { finish(g); return; }
    const ready = g.players.map((p, i) => i).filter(i => canPlay(g, i));
    if (ready.length < 2) {
      if (g.opts.mode === 'cash' && g.players.filter((p, i) => seated(g, i)).length >= 2) { g.phase = 'wait'; g.turn = -1; return; }
      finish(g); return;
    }
    g.hand++;
    const lv = levelOf(g);
    if (lv !== g.level || g.hand === 1) {
      g.level = lv;
      g.blinds = blindsAt(g.opts, lv);
      if (g.hand > 1) log(g, { kind: 'level', level: lv + 1, sb: g.blinds.sb, bb: g.blinds.bb });
    }
    g.players.forEach((p, i) => {
      Object.assign(p, { hole: [], bet: 0, total: 0, folded: false, allin: false, acted: false, shown: false, net: 0, inHand: canPlay(g, i) });
      if (p.inHand) p.stats.hands++;
    });
    g.board = []; g.burned = 0; g.win = null; g.runout = false; g.street = 0;
    newDeck(g);
    g.button = g.button < 0 ? ready[Math.floor(Math.random() * ready.length)] : nextFrom(g, g.button, j => canPlay(g, j));
    const heads = ready.length === 2;
    g.sbSeat = heads ? g.button : nextFrom(g, g.button, j => g.players[j].inHand);
    g.bbSeat = nextFrom(g, g.sbSeat, j => g.players[j].inHand);
    log(g, { kind: 'start', hand: g.hand, button: g.button, sb: g.blinds.sb, bb: g.blinds.bb, level: g.level + 1 });
    post(g, g.sbSeat, g.blinds.sb, 'sb');
    post(g, g.bbSeat, g.blinds.bb, 'bb');
    // роздача — по одній карті, з гравця ліворуч від кнопки
    const order = [];
    for (let k = 1; k <= g.players.length; k++) { const j = (g.button + k) % g.players.length; if (g.players[j].inHand) order.push(j); }
    for (let pass = 0; pass < 2; pass++) order.forEach(j => g.players[j].hole.push(draw(g)));
    log(g, { kind: 'deal', n: order.length * 2 });
    g.curBet = g.blinds.bb;
    g.minRaise = g.blinds.bb;
    g.phase = 'play';
    g.turn = -1;
    const first = nextFrom(g, g.bbSeat, j => needs(g, j));
    if (first < 0) streetDone(g); else { g.turn = first; g.turnNo++; }
  }
  function post(g, i, amount, kind) {
    const p = g.players[i], a = Math.min(amount, p.chips);
    p.chips -= a; p.bet += a; p.total += a;
    if (!p.chips) p.allin = true;
    log(g, { kind: 'blind', seat: i, amount: a, blind: kind });
  }
  function put(g, i, toBet) {   // довести ставку гравця на цій вулиці до toBet (скільки вистачить)
    const p = g.players[i], add = Math.min(p.chips, Math.max(0, toBet - p.bet));
    p.chips -= add; p.bet += add; p.total += add;
    if (!p.chips) { p.allin = true; p.stats.allins++; }
    return add;
  }

  // ---------- дії ----------
  function canFor(g, i) {
    const p = g.players[i], c = {};
    if (!p) return c;
    if (g.phase === 'handOver' && p.inHand && !p.shown && p.hole.length && !(g.win && g.win.showdown && !p.folded)) c.show = true;
    if (g.opts.mode === 'cash' && p.broke && !p.left && g.phase !== 'matchOver') c.rebuy = true;
    if (g.phase !== 'play' || g.turn !== i || !needs(g, i)) return c;
    const owe = Math.max(0, g.curBet - p.bet);
    c.fold = true;
    if (owe === 0) c.check = true; else c.call = Math.min(owe, p.chips);
    const others = contenders(g).filter(j => j !== i && !g.players[j].allin).length;
    const maxTo = p.bet + p.chips;
    if (p.chips > owe && others > 0 && (!p.acted || p.reopen)) {
      c.raise = true;
      c.minTo = Math.min(maxTo, g.curBet + g.minRaise);
      c.maxTo = maxTo;
    }
    if (p.chips > 0 && (c.raise || p.chips <= owe)) c.allin = maxTo;
    c.owe = owe;
    return c;
  }
  function act(g, i, a) {
    const p = g.players[i];
    if (!p || !a) return 'Невідома дія';
    if (a.type === 'show') {
      if (!canFor(g, i).show) return 'Зараз показати не можна';
      p.shown = true;
      const d = describe(p.hole, g.board);
      log(g, { kind: 'show', seat: i, cards: p.hole.slice(), name: d ? d.name : null, vol: true });
      return null;
    }
    if (a.type === 'rebuy') {
      if (!canFor(g, i).rebuy) return 'Докупити зараз не можна';
      rebuy(g, i);
      if (g.phase === 'wait') startHand(g);
      return null;
    }
    if (g.phase !== 'play' || g.turn !== i) return 'Зараз не ваш хід';
    const c = canFor(g, i);
    if (a.type === 'fold') {
      p.folded = true; p.acted = true;
      log(g, { kind: 'fold', seat: i });
    } else if (a.type === 'check') {
      if (!c.check) return 'Треба зрівняти ставку або скинути';
      p.acted = true;
      log(g, { kind: 'check', seat: i });
    } else if (a.type === 'call') {
      if (!c.call) return 'Нема що зрівнювати';
      const add = put(g, i, g.curBet);
      p.acted = true;
      log(g, { kind: 'call', seat: i, amount: add, allin: p.allin });
    } else if (a.type === 'raise' || a.type === 'allin') {
      if (a.type === 'allin' && !c.allin) return 'Зараз так не можна';
      let to = a.type === 'allin' ? p.bet + p.chips : Math.floor(+a.to || 0);
      if (a.type === 'raise') {
        if (!c.raise) return 'Підвищувати зараз не можна';
        if (to > c.maxTo) to = c.maxTo;
        if (to < c.minTo && to !== c.maxTo) return `Мінімум — до ${c.minTo}`;
      }
      if (to <= g.curBet) {   // ва-банк, якого вистачає лише на колл
        const add = put(g, i, to);
        p.acted = true;
        log(g, { kind: 'call', seat: i, amount: add, allin: p.allin });
      } else {
        const wasBet = g.curBet, full = to - wasBet >= g.minRaise;
        put(g, i, to);
        if (full) {
          g.minRaise = to - wasBet;
          g.players.forEach((q, j) => { if (j !== i) { q.acted = false; q.reopen = true; } });
        } else g.players.forEach((q, j) => { if (j !== i) q.reopen = false; });
        g.curBet = to;
        p.acted = true; p.reopen = false;
        log(g, { kind: wasBet === 0 ? 'bet' : 'raise', seat: i, to, allin: p.allin });
      }
    } else return 'Невідома дія';
    p.reopen = false;
    advance(g, i);
    return null;
  }
  function advance(g, from) {
    const live = contenders(g);
    if (live.length === 1) { awardFold(g, live[0]); return; }
    const nx = nextFrom(g, from, j => needs(g, j));
    if (nx < 0) { streetDone(g); return; }
    g.turn = nx; g.turnNo++;
  }
  // вулицю доторговано: хост за мить кличе step()
  function streetDone(g) {
    g.phase = 'street';
    g.turn = -1;
    const live = contenders(g), free = live.filter(j => !g.players[j].allin);
    if (!g.runout && free.length <= 1 && g.street < 3) {
      // далі торгуватись нікому — відкриваємо карти й докладаємо стіл
      g.runout = true;
      live.forEach(j => { if (!g.players[j].shown) { g.players[j].shown = true; log(g, { kind: 'show', seat: j, cards: g.players[j].hole.slice(), allin: true }); } });
    }
    g.turnNo++;
  }
  function collect(g) {
    // невикликана частина останньої ставки повертається
    const bets = g.players.map(p => p.bet).sort((a, b) => b - a);
    if (bets[0] > (bets[1] || 0)) {
      const i = g.players.findIndex(p => p.bet === bets[0]), back = bets[0] - (bets[1] || 0), p = g.players[i];
      p.bet -= back; p.total -= back; p.chips += back;
      if (p.chips > 0) p.allin = false;
      log(g, { kind: 'return', seat: i, amount: back });
    }
    const any = g.players.some(p => p.bet > 0);
    g.players.forEach(p => { p.bet = 0; p.acted = false; p.reopen = false; });
    if (any) log(g, { kind: 'collect', pot: potOf(g) });
  }
  function step(g) {
    if (g.phase !== 'street') return false;
    collect(g);
    if (g.street >= 3) { showdown(g); return true; }
    g.street++;
    g.deck.pop(); g.burned++;
    const n = g.street === 1 ? 3 : 1, cards = [];
    for (let k = 0; k < n; k++) { const c = draw(g); g.board.push(c); cards.push(c); }
    log(g, { kind: 'street', street: g.street, cards });
    g.curBet = 0; g.minRaise = g.blinds.bb;
    if (g.runout) { g.phase = 'street'; g.turnNo++; return true; }
    g.phase = 'play';
    const first = nextFrom(g, g.button, j => needs(g, j));
    if (first < 0) streetDone(g); else { g.turn = first; g.turnNo++; }
    return true;
  }

  // ---------- банки й переможці ----------
  function pots(g) {
    const live = contenders(g), levels = [...new Set(live.map(i => g.players[i].total))].sort((a, b) => a - b);
    const r = [];
    let prev = 0;
    levels.forEach(L => {
      let amount = 0;
      g.players.forEach(p => { amount += Math.max(0, Math.min(p.total, L) - prev); });
      const elig = live.filter(i => g.players[i].total >= L);
      if (amount > 0) r.push({ amount, elig });
      prev = L;
    });
    const rest = g.players.reduce((s, p) => s + Math.max(0, p.total - prev), 0);
    if (rest && r.length) r[r.length - 1].amount += rest;
    return r;
  }
  function pay(g, i, amount) {
    const p = g.players[i];
    p.chips += amount;
    p.net += amount;
  }
  function awardFold(g, w) {
    collect(g);
    const amount = potOf(g);
    pay(g, w, amount);
    const p = g.players[w];
    p.stats.won++;
    if (amount > p.stats.biggest) p.stats.biggest = amount;
    g.players.forEach(q => { q.net -= q.total; });
    g.win = { showdown: false, pots: [{ amount, winners: [w], shares: [amount] }], hands: {} };
    log(g, { kind: 'win', seat: w, amount, fold: true });
    endHand(g);
  }
  function showdown(g) {
    const live = contenders(g), ev = {};
    live.forEach(i => {
      const p = g.players[i], e = evaluate(p.hole.concat(g.board));
      ev[i] = e;
      p.stats.showdowns++;
      if (!p.stats.best || e.score > p.stats.best.score) p.stats.best = { score: e.score, name: e.name, cat: e.cat, cards: p.hole.concat(g.board).filter(c => e.best.includes(c.id)) };
      if (!p.shown) { p.shown = true; log(g, { kind: 'show', seat: i, cards: p.hole.slice(), name: e.name }); }
    });
    const ps = pots(g), out = [], gotAny = new Set(), won = {};
    ps.forEach((pt, k) => {
      const top = Math.max(...pt.elig.map(i => ev[i].score));
      const ws = pt.elig.filter(i => ev[i].score === top);
      // зайва фішка — першому ліворуч від кнопки
      const ordered = ws.slice().sort((a, b) => ((a - g.button - 1 + 100 * g.players.length) % g.players.length) - ((b - g.button - 1 + 100 * g.players.length) % g.players.length));
      const share = Math.floor(pt.amount / ws.length);
      let rem = pt.amount - share * ws.length;
      const shares = ordered.map(i => { const s = share + (rem > 0 ? 1 : 0); if (rem > 0) rem--; pay(g, i, s); won[i] = (won[i] || 0) + s; gotAny.add(i); return s; });
      out.push({ amount: pt.amount, winners: ordered, shares, name: ev[ordered[0]].name, side: k > 0 });
      log(g, { kind: 'win', seat: ordered[0], seats: ordered, amount: pt.amount, name: ev[ordered[0]].name, side: k > 0, split: ordered.length > 1 });
    });
    gotAny.forEach(i => { const p = g.players[i]; p.stats.won++; if (won[i] > p.stats.biggest) p.stats.biggest = won[i]; });
    g.players.forEach(q => { q.net -= q.total; });
    const hands = {};
    live.forEach(i => { hands[i] = { name: ev[i].name, cat: ev[i].cat, best: ev[i].best }; });
    g.win = { showdown: true, pots: out, hands };
    endHand(g);
  }
  function endHand(g) {
    g.phase = 'handOver';
    g.turn = -1;
    g.turnNo++;
  }
  function rebuy(g, i) {
    const p = g.players[i];
    p.chips += g.opts.chips; p.rebuys++; p.broke = false;
    log(g, { kind: 'rebuy', seat: i, amount: g.opts.chips });
  }
  // після підсумку: хто без фішок — вибуває (турнір) або може докупити (кеш); далі наступна роздача або кінець
  function proceed(g) {
    if (g.phase !== 'handOver' && g.phase !== 'wait') return;
    if (g.phase === 'handOver') {
      const busted = g.players.map((p, i) => i).filter(i => seated(g, i) && g.players[i].chips === 0 && !g.players[i].broke);
      if (g.opts.mode === 'tour') {
        // хто вибув в одній роздачі — вище той, у кого на початку роздачі було більше
        const alive = g.players.filter((p, i) => seated(g, i) && p.chips > 0).length;
        busted.sort((a, b) => g.players[b].total - g.players[a].total).forEach((i, k) => {
          const p = g.players[i];
          p.out = true; p.place = alive + 1 + k;
          log(g, { kind: 'out', seat: i, place: p.place });
        });
      } else busted.forEach(i => {
        const p = g.players[i];
        if (p.isBot) rebuy(g, i); else { p.broke = true; log(g, { kind: 'broke', seat: i }); }
      });
      if (END_HANDS[g.opts.end] && g.opts.mode === 'cash' && g.hand >= END_HANDS[g.opts.end]) { finish(g); return; }
    }
    startHand(g);
  }
  function finish(g) {
    if (g.phase === 'matchOver') return;
    // роздача посеред торгівлі — ставки повертаються
    if (g.phase === 'play' || g.phase === 'street') g.players.forEach(p => { p.chips += p.total; p.total = 0; p.bet = 0; });
    const P = g.players, ids = P.map((p, i) => i);
    let rank;
    if (g.opts.mode === 'tour') {
      ids.forEach(i => { if (!P[i].out && !P[i].left && P[i].chips > 0) P[i].place = 0; });
      rank = ids.sort((a, b) => (P[a].place ? 1 : 0) - (P[b].place ? 1 : 0) || (P[a].place ? P[a].place - P[b].place : P[b].chips - P[a].chips) || a - b);
      let pl = 1;
      rank.forEach(i => { if (!P[i].place) P[i].place = pl; pl++; });
    } else rank = ids.sort((a, b) => profit(g, b) - profit(g, a) || a - b);
    const top = rank[0];
    const winners = g.opts.mode === 'tour' ? [top] : rank.filter(i => profit(g, i) === profit(g, top) && profit(g, i) > 0);
    g.phase = 'matchOver';
    g.turn = -1;
    g.result = { rank, winners };
    log(g, { kind: 'end', seat: winners.length ? winners[0] : -1 });
  }
  const profit = (g, i) => { const p = g.players[i]; return p.chips - g.opts.chips * (1 + p.rebuys); };

  // не встиг — чек, якщо можна, інакше пас
  function timeout(g) {
    if (g.phase !== 'play' || g.turn < 0) return null;
    const i = g.turn, c = canFor(g, i);
    log(g, { kind: 'timeout', seat: i });
    return act(g, i, { type: c.check ? 'check' : 'fold' });
  }
  // сів за стіл посеред гри — з наступної роздачі (лише кеш)
  function addPlayer(g, name, isBot) {
    g.players.push(newPlayer({ name, isBot }, g.opts.chips));
    log(g, { kind: 'join', seat: g.players.length - 1 });
    if (g.phase === 'wait') startHand(g);
  }
  function removePlayer(g, i) {
    const p = g.players[i];
    if (!p || p.left) return;
    p.left = true;
    log(g, { kind: 'left', seat: i });
    if (g.opts.mode === 'tour' && !p.out) { p.out = true; p.place = g.players.filter((q, j) => seated(g, j)).length + 1; }
    if ((g.phase === 'play' || g.phase === 'street') && p.inHand && !p.folded) {
      p.folded = true;
      const live = contenders(g);
      if (live.length === 1) { awardFold(g, live[0]); return; }
      if (g.phase === 'play' && g.turn === i) advance(g, i);
      else if (g.phase === 'play' && !g.players.some((q, j) => needs(g, j))) streetDone(g);
    }
    if (g.players.filter((q, j) => seated(g, j)).length < 2 && g.phase !== 'matchOver') {
      if (g.phase === 'handOver' || g.phase === 'wait') finish(g);
    }
  }

  function view(g, i) {
    const { deck, ...rest } = g;
    const v = JSON.parse(JSON.stringify(rest));
    v.players.forEach((p, j) => {
      if (j !== i && !p.shown) p.hole = p.hole.map(c => ({ id: c.id, o: c.o, hidden: true }));
      p.profit = profit(g, j);
    });
    v.pot = potOf(g);
    v.pots = g.phase === 'play' || g.phase === 'street' ? pots(g).map(x => x.amount) : [];
    v.seat = i;
    v.can = i >= 0 ? canFor(g, i) : {};
    v.toNext = handsToNext(g);
    v.nextBlinds = g.opts.mode === 'tour' ? blindsAt(g.opts, g.level + 1) : null;
    v.hint = i >= 0 && g.players[i] && g.players[i].hole.length ? describe(g.players[i].hole, g.board) : null;
    return v;
  }

  const plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k >= 2 && k <= 4 ? b : c; };
  const chipsWord = n => plural(n, 'фішка', 'фішки', 'фішок');
  const DENOMS = [1000, 500, 100, 25, 10, 5, 1];
  function chipStack(amount, max) {
    const r = [];
    let a = Math.max(0, Math.floor(amount));
    for (const d of DENOMS) while (a >= d && r.length < (max || 12)) { r.push(d); a -= d; }
    return r;
  }

  root.PokerEngine = {
    SUITS, RANKS, RV, VR, SUIT_SYM, RANK_LABEL, MAX_PLAYERS, MIN_PLAYERS, CHIP_OPTS, SPEED, END_HANDS, LEVELS, STREETS, CAT, DENOMS,
    evaluate, describe, normOpts, blindsAt, newMatch, act, canFor, step, proceed, finish, timeout, addPlayer, removePlayer, view, pots, profit,
    chipStack, chipsWord, plural, contenders,
  };
})(typeof window !== 'undefined' ? window : globalThis);

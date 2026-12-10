/* «Дурень» — правила гри (без інтерфейсу й мережі).
 * Простий і перевідний. Колода 36 (6–Т) або 52 (2–Т), можна кілька колод (1–4). До 12 гравців.
 * Козир — нижня карта прикупу (лежить відкрито під ним). По 6 карт; після кожного відбою добирають до 6:
 * спершу той, хто почав відбій, далі по колу, той, хто відбивався, — останнім.
 * Відбій: хто ходить, кладе карту; той, хто відбивається, б'є кожну старшою тієї ж масті або козирем — або бере все.
 * Підкидають УСІ (крім того, хто відбивається, і його напарника в командах) карти тих номіналів, що вже є на столі.
 * У відбої не більше 6 карт (у першому відбої партії — 5) і не більше, ніж карт у руці того, хто відбивається.
 * Перевідний: поки нічого не побито, той, хто відбивається, може покласти карту того ж номіналу — і відбиватися
 * буде наступний. Козир того ж номіналу можна лише ПОКАЗАТИ (не кладучи) — один раз за відбій; удруге — тільки класти.
 * Побив усе — відбій іде в «бито», наступним ходить той, хто відбився. Взяв — ходить наступний після нього.
 * Карти скінчились, а прикуп порожній — гравець вийшов. Останній з картами — дурень. Вийшли останні разом — нічия.
 * Очки за партію: перший вийшов +3, другий +2, інші, хто вийшов, +1, дурень 0. Команди (4 → 2×2, 6 → 3×3, напарники
 * через одного): команда, що вийшла вся, — кожному +2; нічия — усім по +1.
 * Погони: останній, хто вийшов, скинув шістку (у колоді 52 — двійку) — дурневі «вішають погони», тому, хто скинув, +1.
 * Перша партія — ходить той, у кого найменший козир; далі «ходять під дурня» (дурень першим відбивається). */
(function (root) {
  'use strict';

  const RANKS36 = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const RANKS52 = ['2', '3', '4', '5'].concat(RANKS36);
  const RV = { 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 10, J: 11, Q: 12, K: 13, A: 14 };
  const SUITS = ['S', 'C', 'D', 'H'];
  const SUIT_SYM = { S: '♠', C: '♣', D: '♦', H: '♥' };
  const SUIT_NAME = { S: 'піки', C: 'хрести', D: 'бубни', H: 'чирви' };
  const RANK_SHORT = { J: 'В', Q: 'Д', K: 'К', A: 'Т' };
  const RANK_NAME = { 2: 'двійка', 3: 'трійка', 4: 'четвірка', 5: 'п’ятірка', 6: 'шістка', 7: 'сімка', 8: 'вісімка', 9: 'дев’ятка', 10: 'десятка', J: 'валет', Q: 'дама', K: 'король', A: 'туз' };
  const HAND = 6, MIN_PLAYERS = 2, MAX_PLAYERS = 12, MAX_DECKS = 4, MAX_BOUTS = 400;
  const END_PARTIES = { p5: 5, p10: 10, free: 0 };
  const PTS = [3, 2];   // перший, другий; решта, хто вийшов, — 1; дурень — 0

  const rs = r => RANK_SHORT[r] || r;
  const cardStr = c => rs(c.r) + SUIT_SYM[c.s];
  const cardsWord = n => (n % 10 === 1 && n % 100 !== 11) ? 'карту' : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'карти' : 'карт';
  const cardsWordN = n => (n % 10 === 1 && n % 100 !== 11) ? 'карта' : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'карти' : 'карт';

  function shuffle(a, rnd) {
    const R = rnd || Math.random;
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // ---------- налаштування ----------
  // найменше колод, щоб узагалі роздати по 6; радимо — щоб на руки пішло не більше половини карт
  const minDecks = (n, deck) => Math.max(1, Math.ceil(n * HAND / deck));
  const recDecks = (n, deck) => Math.min(MAX_DECKS, Math.max(1, Math.ceil(n * HAND * 2 / deck)));
  const teamsFit = n => n === 4 || n === 6;
  function normOpts(o, n) {
    o = o || {};
    const deck = +o.deck === 52 ? 52 : 36;
    let decks = Math.max(1, Math.min(MAX_DECKS, Math.floor(+o.decks || 1)));
    if (n) decks = Math.max(decks, minDecks(n, deck));
    return {
      mode: o.mode === 'transfer' ? 'transfer' : 'simple',
      deck, decks,
      end: Object.prototype.hasOwnProperty.call(END_PARTIES, o.end) ? o.end : 'p10',
      teams: o.teams === true || o.teams === 1 || o.teams === '1' ? 1 : 0,
    };
  }

  // ---------- стан ----------
  function ev(st, e, text) {
    st.seq++;
    st.feed.push({ ...e, seq: st.seq, party: st.party });
    if (st.feed.length > 200) st.feed.splice(0, st.feed.length - 200);
    if (text) { st.log.push(text); if (st.log.length > 500) st.log.splice(0, st.log.length - 500); }
  }
  const P = (st, i) => st.players[i];
  const active = (st, i) => { const p = st.players[i]; return !!p && !p.out; };
  const team = (st, i) => st.teams ? i % 2 : -1;
  const mates = (st, a, b) => st.teams && a !== b && team(st, a) === team(st, b);
  function nextActive(st, i, pred) {
    const n = st.players.length;
    for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (active(st, j) && (!pred || pred(j))) return j; }
    return -1;
  }
  const prevActive = (st, i) => { const n = st.players.length; for (let k = 1; k <= n; k++) { const j = (i - k + n * 2) % n; if (active(st, j)) return j; } return -1; };
  // хто відбивається від att: наступний у грі, але не напарник
  const defenderFor = (st, att) => nextActive(st, att, j => j !== att && !mates(st, att, j));
  const beats = (st, d, a) => d.s === a.s ? RV[d.r] > RV[a.r] : d.s === st.trump && a.s !== st.trump;

  function newMatch(players, opts) {
    const n = players.length;
    const o = normOpts(opts, n);
    const st = {
      opts: o, teams: !!o.teams && teamsFit(n),
      players: players.map(p => ({ name: p.name, isBot: !!p.isBot, pts: 0, hist: [], pog: 0, hand: [], out: false, left: false, outAt: 0 })),
      party: 0, phase: 'play', trump: 'S', trumpCard: null, talon: [], discard: 0, bout: null, boutNo: 0,
      lastFool: -1, partyRes: null, result: null, feed: [], log: [], seq: 0, turnNo: 0, minRank: o.deck === 52 ? '2' : '6',
    };
    startParty(st);
    return st;
  }

  function startParty(st) {
    st.party++;
    st.turnNo++;
    const o = st.opts, ranks = o.deck === 52 ? RANKS52 : RANKS36;
    const live = st.players.map((p, i) => i).filter(i => !st.players[i].left);
    const decks = Math.max(o.decks, minDecks(live.length, o.deck));
    const deck = [];
    for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of ranks) deck.push({ r, s, id: r + s + (d ? d : '') });
    shuffle(deck);
    st.players.forEach(p => { p.hand = []; p.out = !!p.left; p.outAt = 0; p.place = 0; p.lastCard = null; p.pogony = false; });
    for (let k = 0; k < HAND; k++) live.forEach(i => st.players[i].hand.push(deck.shift()));
    st.talon = deck;
    st.trumpCard = deck.length ? deck[deck.length - 1] : st.players[live[live.length - 1]].hand[HAND - 1];
    st.trump = st.trumpCard.s;
    st.discard = 0; st.boutNo = 0; st.firstBout = true; st.outSeq = 0; st.lastOut = null;
    st.partyRes = null;
    st.phase = 'play';
    // хто ходить: під дурня; перша партія / нічия — найменший козир
    let att = -1, why = '';
    if (st.lastFool >= 0 && active(st, st.lastFool)) {
      att = prevActive(st, st.lastFool);
      if (st.teams && mates(st, att, st.lastFool)) att = prevActive(st, att);
      why = `ходять під дурня (${st.players[st.lastFool].name})`;
    }
    if (att < 0 || att === st.lastFool) {
      let best = 99;
      live.forEach(i => st.players[i].hand.forEach(c => { if (c.s === st.trump && RV[c.r] < best) { best = RV[c.r]; att = i; } }));
      if (att >= 0) why = `найменший козир — ${rs(Object.keys(RV).find(r => RV[r] === best))}${SUIT_SYM[st.trump]}`;
      else { att = live[Math.floor(Math.random() * live.length)]; why = 'козирів ні в кого — випадково'; }
    }
    ev(st, { kind: 'party', seat: att, trump: st.trumpCard, decks, total: decks * ranks.length * 4 },
      `— Партія ${st.party}. ${decks > 1 ? decks + ' колоди, ' : ''}${decks * ranks.length * 4} карт. Козир — ${cardStr(st.trumpCard)} (${SUIT_NAME[st.trump]}). Починає ${st.players[att].name}: ${why}.`);
    startBout(st, att);
  }

  function startBout(st, att) {
    if (!active(st, att)) att = nextActive(st, att);
    const def = defenderFor(st, att);
    st.boutNo++;
    st.turnNo++;
    st.bout = { att, first: att, def, table: [], taking: false, passed: [], shown: false, limit: st.firstBout ? 5 : 6, no: st.boutNo };
  }

  // ---------- хто що може ----------
  const unbeaten = b => b.table.filter(p => !p.d).length;
  const tableRanks = b => { const s = new Set(); b.table.forEach(p => { s.add(p.a.r); if (p.d) s.add(p.d.r); }); return s; };
  function isThrower(st, i) {
    const b = st.bout;
    return st.phase === 'play' && !!b && active(st, i) && i !== b.def && !mates(st, i, b.def) && st.players[i].hand.length > 0;
  }
  // скільки ще можна підкинути (0 — не можна)
  function room(st) {
    const b = st.bout;
    // бере — підкидають до ліміту відбою (6, у першому — 5); відбивається — ще й не більше, ніж карт у нього в руці
    if (b.taking) return Math.max(0, b.limit - b.table.length);
    return Math.max(0, Math.min(b.limit - b.table.length, st.players[b.def].hand.length - unbeaten(b)));
  }
  function throwIds(st, i) {
    const b = st.bout;
    if (!b || !b.table.length || !isThrower(st, i) || room(st) <= 0) return [];
    const ranks = tableRanks(b);
    return st.players[i].hand.filter(c => ranks.has(c.r)).map(c => c.id);
  }
  const canOpen = (st, i) => st.phase === 'play' && !!st.bout && !st.bout.table.length && st.bout.att === i && active(st, i) && st.players[i].hand.length > 0;
  // куди можна перевести: наступний після того, хто відбивається; карт у нього має вистачити на весь стіл + 1
  function transferTarget(st) {
    const b = st.bout;
    if (st.opts.mode !== 'transfer' || !b.table.length || b.taking || b.table.some(p => p.d)) return -1;
    const r = b.table[0].a.r;
    if (b.table.some(p => p.a.r !== r)) return -1;
    const nd = defenderFor(st, b.def);
    if (nd < 0 || nd === b.def) return -1;
    return nd;
  }
  function transferIds(st, i, show) {
    const b = st.bout;
    if (!b || b.def !== i || st.phase !== 'play') return [];
    const nd = transferTarget(st);
    if (nd < 0) return [];
    const r = b.table[0].a.r, n = b.table.length + (show ? 0 : 1);
    if (n > b.limit || n > st.players[nd].hand.length) return [];
    if (show && b.shown) return [];
    return st.players[i].hand.filter(c => c.r === r && (!show || c.s === st.trump)).map(c => c.id);
  }
  function beatMap(st, i) {
    const b = st.bout, m = {};
    if (!b || b.def !== i || b.taking || st.phase !== 'play') return m;
    st.players[i].hand.forEach(c => {
      const t = [];
      b.table.forEach((p, k) => { if (!p.d && beats(st, c, p.a)) t.push(k); });
      if (t.length) m[c.id] = t;
    });
    return m;
  }
  // на кого чекаємо: відкрити відбій / відбитися / підкинути або сказати «бито»
  function waiting(st) {
    const b = st.bout;
    if (st.phase !== 'play' || !b) return null;
    if (b.closing) return { kind: 'resolve', seats: [], took: b.closing === 'take' };
    if (!b.table.length) return { kind: 'open', seats: [b.att] };
    if (!b.taking && unbeaten(b)) return { kind: 'defend', seats: [b.def], throwers: pendingThrowers(st) };
    return { kind: 'throw', seats: pendingThrowers(st) };
  }
  const pendingThrowers = st => st.players.map((p, i) => i).filter(i => !st.bout.passed.includes(i) && throwIds(st, i).length > 0);

  // ---------- дії ----------
  function take(st, i, id) {
    const h = st.players[i].hand, k = h.findIndex(c => c.id === id);
    if (k < 0) return null;
    const c = h.splice(k, 1)[0];
    st.players[i].lastCard = c;
    return c;
  }
  function act(st, seat, a) {
    const p = st.players[seat];
    if (!p) return 'Нема такого гравця';
    if (!a || typeof a !== 'object') return 'Невідома дія';
    if (st.phase !== 'play' || !st.bout) return 'Зараз не можна ходити';
    if (p.out) return p.left ? 'Ви вийшли з гри' : 'Ви вже вийшли — дивіться партію';
    const b = st.bout, id = String(a.card || '');
    if (b.closing) return b.closing === 'take' ? 'Карти вже забирають' : 'Уже бито';
    if (a.type === 'attack') {
      if (!b.table.length) {
        if (b.att !== seat) return 'Зараз ходить ' + st.players[b.att].name;
      } else if (!throwIds(st, seat).includes(id)) {
        if (seat === b.def) return 'Ви відбиваєтесь';
        if (mates(st, seat, b.def)) return 'Під напарника не підкидають';
        if (room(st) <= 0) return 'Більше підкидати не можна';
        return 'Підкидати можна лише номінали, що вже є на столі';
      }
      const c = take(st, seat, id);
      if (!c) return 'Цієї карти у вас нема';
      b.table.push({ a: c, d: null, by: seat });
      b.passed = [];
      st.turnNo++;
      ev(st, { kind: b.table.length === 1 ? 'open' : 'throw', seat, card: c, def: b.def },
        b.table.length === 1 ? `${p.name} ходить ${cardStr(c)} під ${st.players[b.def].name}.` : `${p.name} підкидає ${cardStr(c)}.`);
      outIfEmpty(st, seat);
      settle(st);
      return null;
    }
    if (a.type === 'beat') {
      if (b.def !== seat) return 'Відбивається ' + st.players[b.def].name;
      if (b.taking) return 'Ви вже берете';
      const k = +a.idx, pr = b.table[k];
      if (!pr || pr.d) return 'Цю карту вже побито';
      const c = st.players[seat].hand.find(x => x.id === id);
      if (!c) return 'Цієї карти у вас нема';
      if (!beats(st, c, pr.a)) return `${cardStr(c)} не б'є ${cardStr(pr.a)}`;
      take(st, seat, id);
      pr.d = c; pr.dBy = seat;
      b.passed = [];
      st.turnNo++;
      ev(st, { kind: 'beat', seat, card: c, over: pr.a }, `${p.name} б'є ${cardStr(pr.a)} — ${cardStr(c)}.`);
      outIfEmpty(st, seat);
      settle(st);
      return null;
    }
    if (a.type === 'transfer' || a.type === 'show') {
      const show = a.type === 'show';
      if (st.opts.mode !== 'transfer') return 'Це простий дурень — переводити не можна';
      if (b.def !== seat) return 'Перевести може лише той, хто відбивається';
      if (!transferIds(st, seat, show).includes(id)) {
        if (show && b.shown) return 'Козир уже показували в цьому відбої — тепер карту треба класти';
        const nd = transferTarget(st);
        if (nd < 0) return 'Перевести вже не можна';
        return `Не вийде: у ${st.players[nd].name} не вистачить карт або на столі вже забагато`;
      }
      const nd = transferTarget(st), c = st.players[seat].hand.find(x => x.id === id);
      if (show) b.shown = true;
      else { take(st, seat, id); b.table.push({ a: c, d: null, by: seat }); }
      b.def = nd;
      b.passed = [];
      st.turnNo++;
      ev(st, { kind: show ? 'show' : 'transfer', seat, card: c, def: nd },
        show ? `${p.name} показує козир ${cardStr(c)} і переводить на ${st.players[nd].name}.` : `${p.name} переводить ${cardStr(c)} на ${st.players[nd].name}.`);
      if (!show) outIfEmpty(st, seat);
      settle(st);
      return null;
    }
    if (a.type === 'take') {
      if (b.def !== seat) return 'Брати може лише той, хто відбивається';
      if (b.taking) return 'Ви вже берете';
      if (!unbeaten(b)) return 'Усе побито — брати нічого';
      b.taking = true;
      b.passed = [];
      st.turnNo++;
      ev(st, { kind: 'taking', seat }, `${p.name}: «Беру». Можна ще підкинути.`);
      settle(st);
      return null;
    }
    if (a.type === 'pass') {
      if (!isThrower(st, seat)) return 'Вам зараз нічого пасувати';
      if (!b.table.length) return 'Спершу треба походити';
      if (!b.taking && unbeaten(b)) return 'Ще відбиваються — зачекайте';
      if (!b.passed.includes(seat)) { b.passed.push(seat); ev(st, { kind: 'pass', seat, taking: b.taking }); }
      st.turnNo++;
      settle(st);
      return null;
    }
    return 'Невідома дія';
  }

  // карти скінчились, прикуп порожній — вийшов
  function outIfEmpty(st, i) {
    const p = st.players[i];
    if (p.out || p.hand.length || st.talon.length) return;
    p.out = true; p.outAt = st.boutNo; p.outSeq = ++st.outSeq;
    st.lastOut = { seat: i, card: p.lastCard };
    ev(st, { kind: 'out', seat: i }, `${p.name} виходить — карт більше нема.`);
  }

  // чи відбій закінчився (усі, хто міг підкинути, сказали «бито» або не мають чого)
  function settle(st) {
    const b = st.bout;
    if (st.phase !== 'play' || !b) return;
    if (!b.table.length) {
      if (!active(st, b.att)) { if (!partyEnd(st)) startBout(st, nextActive(st, b.att)); }
      return;
    }
    if (b.closing) return;
    if (!active(st, b.def) && unbeaten(b)) { endBout(st, false); return; }   // той, хто відбивався, пішов з гри
    if (!b.taking && unbeaten(b)) return;
    if (pendingThrowers(st).length) return;
    // усі сказали «бито»/«пас» — коротка пауза, щоб усі побачили стіл; далі хост викликає closeBout
    b.closing = b.taking ? 'take' : 'bito';
    st.turnNo++;
  }
  function closeBout(st) {
    const b = st.bout;
    if (st.phase !== 'play' || !b || !b.closing) return 'Нема чого закривати';
    endBout(st, b.closing === 'take');
    return null;
  }

  function endBout(st, took) {
    const b = st.bout, cards = [];
    b.table.forEach(p => { cards.push(p.a); if (p.d) cards.push(p.d); });
    const D = st.players[b.def];
    if (took && active(st, b.def)) {
      D.hand.push(...cards);
      ev(st, { kind: 'took', seat: b.def, n: cards.length, cards: cards.slice() }, `${D.name} бере ${cards.length} ${cardsWord(cards.length)}.`);
    } else {
      st.discard += cards.length;
      ev(st, { kind: 'bito', seat: b.def, n: cards.length, cards: cards.slice() }, `Бито (${cards.length} ${cardsWordN(cards.length)}).`);
    }
    st.firstBout = false;
    // добір: спершу той, хто почав, далі по колу, той, хто відбивався, — останнім
    const n = st.players.length, order = [];
    for (let k = 0; k < n; k++) { const j = (b.first + k) % n; if (j !== b.def) order.push(j); }
    order.push(b.def);
    const got = [];
    order.forEach(i => {
      const p = st.players[i];
      if (p.out) return;
      let k = 0;
      while (p.hand.length < HAND && st.talon.length) { p.hand.push(st.talon.shift()); k++; }
      if (k) got.push({ seat: i, n: k });
    });
    if (got.length) ev(st, { kind: 'deal', got, talon: st.talon.length });
    st.players.forEach((p, i) => outIfEmpty(st, i));
    st.bout = null;
    if (partyEnd(st)) return;
    // запобіжник: нескінченна партія (карти ходять по колу) — нічия
    if (st.boutNo >= MAX_BOUTS) { ev(st, { kind: 'stuck' }, 'Партія затяглася — нічия.'); st.players.forEach((p, i) => { if (!p.out) { p.out = true; p.outAt = st.boutNo; p.outSeq = ++st.outSeq; } }); finishParty(st, [], -1, false); return; }
    // далі: відбився — ходить він; узяв — наступний після нього
    let att = !took && active(st, b.def) ? b.def : nextActive(st, b.def);
    if (att < 0) att = nextActive(st, b.first);
    startBout(st, att);
  }

  function partyEnd(st, left) {
    const live = st.players.map((p, i) => i).filter(i => active(st, i));
    let over = live.length <= 1, foolTeam = -1;
    if (st.teams) {
      const ts = new Set(live.map(i => team(st, i)));
      over = ts.size <= 1;
      if (over && ts.size === 1) foolTeam = [...ts][0];
    }
    if (!over) return false;
    finishParty(st, live, foolTeam, left);
    return true;
  }

  function finishParty(st, live, foolTeam, left) {
    st.bout = null;
    // партія скінчилась через те, що хтось пішов з гри, — дурня нема, хто лишився, отримує як ті, хто вийшов
    const fools = left ? [] : st.teams ? live.filter(i => team(st, i) === foolTeam) : live.slice(0, 1);
    const draw = !fools.length && !left;
    const res = { party: st.party, fools: fools.slice(), draw, abandoned: !!left, teams: st.teams, foolTeam: left ? -1 : foolTeam, rows: [], pogony: null };
    if (left) live.forEach(i => { const p = st.players[i]; if (!p.out) { p.out = true; p.outAt = st.boutNo + 1; p.outSeq = ++st.outSeq; } });
    // місця: за порядком виходу; хто вийшов в одному відбої — однакове місце
    const outs = st.players.map((p, i) => i).filter(i => st.players[i].out && !st.players[i].left).sort((a, b) => st.players[a].outSeq - st.players[b].outSeq);
    let place = 0, prevAt = -1, groupPlace = 0;
    outs.forEach(i => {
      place++;
      if (st.players[i].outAt !== prevAt) { groupPlace = place; prevAt = st.players[i].outAt; }
      const pts = left ? 1 : st.teams ? (draw ? 1 : team(st, i) === foolTeam ? 0 : 2) : (PTS[groupPlace - 1] != null ? PTS[groupPlace - 1] : 1);
      res.rows.push({ seat: i, place: groupPlace, pts });
    });
    fools.forEach(i => res.rows.push({ seat: i, place: 0, pts: st.teams && draw ? 1 : 0, fool: true }));
    // погони: останній, хто вийшов, скинув наймолодшу карту
    const lo = st.lastOut;
    if (!draw && !left && lo && lo.card && lo.card.r === st.minRank) {
      res.pogony = { by: lo.seat, card: lo.card, fools: fools.slice() };
      fools.forEach(i => { st.players[i].pog++; st.players[i].pogony = true; });
      const r = res.rows.find(x => x.seat === lo.seat);
      if (r) { r.pts += 1; r.bonus = 1; }
    }
    res.rows.forEach(r => { const p = st.players[r.seat]; p.pts += r.pts; p.place = r.place; });
    fools.forEach(i => { st.players[i].fools = (st.players[i].fools || 0) + 1; });
    st.players.forEach((p, i) => p.hist.push(p.left ? null : (res.rows.find(r => r.seat === i) || { pts: 0 }).pts));
    st.lastFool = draw ? -1 : fools[0];
    st.partyRes = res;
    const fn = fools.map(i => st.players[i].name).join(', ');
    ev(st, { kind: 'partyEnd', fools: fools.slice(), draw, abandoned: !!left, pogony: res.pogony ? { by: res.pogony.by, card: res.pogony.card } : null },
      left ? `Партія ${st.party} закінчилась: грати нікому.` : draw ? `Партія ${st.party}: нічия — дурня нема.` : `Партія ${st.party}: ${st.teams ? 'дурні — ' : 'дурень — '}${fn}.${res.pogony ? ` Погони! ${st.players[res.pogony.by].name} вийшов з ${cardStr(res.pogony.card)}.` : ''}`);
    const N = END_PARTIES[st.opts.end];
    if (N && st.party >= N) finishMatch(st); else st.phase = 'partyOver';
    st.turnNo++;
  }

  function finishMatch(st) {
    st.phase = 'matchOver';
    const ids = st.players.map((p, i) => i);
    const rank = ids.slice().sort((a, b) => st.players[b].pts - st.players[a].pts || st.players[a].pog - st.players[b].pog || a - b);
    const top = st.players[rank[0]] ? st.players[rank[0]].pts : 0;
    // дурень матчу — хто найчастіше лишався дурнем у зіграних партіях (а не в кого менше очок); порівну — той, хто був ним пізніше
    const fc = i => st.players[i].fools || 0, maxF = Math.max(0, ...ids.map(fc));
    const lastF = i => { let k = -1; st.players[i].hist.forEach((x, j) => { if (x === 0) k = j; }); return k; };
    const fool = maxF ? ids.filter(i => fc(i) === maxF).sort((a, b) => lastF(b) - lastF(a))[0] : -1;
    st.result = { rank, winners: rank.filter(i => st.players[i].pts === top && !st.players[i].left), fool, foolTimes: maxF };
    ev(st, { kind: 'end', winners: st.result.winners.slice() }, `Матч завершено. Переміг: ${st.result.winners.map(i => st.players[i].name).join(', ')} (${top} очок).`);
  }
  // хост завершує матч «без кінця» (або раніше)
  function endMatch(st) {
    if (st.phase === 'matchOver') return null;
    if (st.phase === 'play') return 'Дочекайтеся кінця партії';
    finishMatch(st);
    st.turnNo++;
    return null;
  }

  // після підсумків партії — наступна
  function proceed(st) {
    if (st.phase !== 'partyOver') return 'Зараз нічого продовжувати';
    if (st.players.filter(p => !p.left).length < MIN_PLAYERS) { finishMatch(st); return null; }
    startParty(st);
    return null;
  }

  // новий гравець між партіями (без команд)
  function addPlayer(st, name, isBot) {
    if (st.phase !== 'partyOver' || st.teams || st.players.length >= MAX_PLAYERS) return false;
    st.players.push({ name, isBot: !!isBot, pts: 0, hist: st.players[0] ? st.players[0].hist.map(() => null) : [], pog: 0, hand: [], out: true, left: false, outAt: 0 });
    ev(st, { kind: 'joined', seat: st.players.length - 1 }, `${name} сідає за стіл — зіграє з наступної партії.`);
    return true;
  }

  // час вийшов: відкрити — найменшою; відбиватися — бере; підкидати — пас
  function timeout(st) {
    const w = waiting(st);
    if (!w) return null;
    if (w.kind === 'resolve') return closeBout(st);
    if (w.kind === 'open') {
      const i = w.seats[0], h = st.players[i].hand.slice().sort((a, b) => cost(st, a) - cost(st, b));
      ev(st, { kind: 'timeout', seat: i }, `${st.players[i].name} не встиг — хід зроблено за нього.`);
      return act(st, i, { type: 'attack', card: h[0].id });
    }
    if (w.kind === 'defend') {
      const i = w.seats[0];
      ev(st, { kind: 'timeout', seat: i, take: true }, `${st.players[i].name} не встиг відбитися — бере.`);
      return act(st, i, { type: 'take' });
    }
    w.seats.forEach(i => { if (!st.bout.passed.includes(i)) st.bout.passed.push(i); });
    st.turnNo++;
    settle(st);
    return null;
  }
  const cost = (st, c) => RV[c.r] + (c.s === st.trump ? 20 : 0);

  // кік / вихід посеред гри: карти гравця — у «бито»
  function removePlayer(st, idx) {
    const p = st.players[idx];
    if (!p || p.left) return;
    const wasIn = !p.out;
    p.left = true; p.out = true;
    st.discard += p.hand.length; p.hand = [];
    ev(st, { kind: 'left', seat: idx }, `${p.name} виходить з гри.`);
    if (st.phase !== 'play' || !wasIn) return;
    const b = st.bout;
    if (b && b.closing) { endBout(st, b.closing === 'take' && idx !== b.def); return; }
    if (b && (idx === b.def || (idx === b.att && !b.table.length))) {
      b.table.forEach(x => { st.discard += 1 + (x.d ? 1 : 0); });
      st.bout = null;
      if (partyEnd(st, true)) return;
      startBout(st, nextActive(st, idx));
      return;
    }
    if (partyEnd(st, true)) return;
    if (b) { b.passed = b.passed.filter(i => i !== idx); settle(st); }
  }

  function view(st, seat) {
    const me = st.players[seat], b = st.bout, mine = !!me && st.phase === 'play' && !me.out;
    const can = mine && b && !b.closing ? {
      open: canOpen(st, seat),
      throwIds: throwIds(st, seat),
      beat: beatMap(st, seat),
      transferIds: transferIds(st, seat, false),
      showIds: transferIds(st, seat, true),
      take: b.def === seat && !b.taking && unbeaten(b) > 0,
      pass: isThrower(st, seat) && b.table.length > 0 && (b.taking || !unbeaten(b)) && !b.passed.includes(seat),
    } : null;
    if (can && b.def === seat) can.throwIds = [];
    return {
      seat, party: st.party, phase: st.phase, opts: { ...st.opts }, teams: st.teams, turnNo: st.turnNo,
      trump: st.trump, trumpCard: st.trumpCard, talon: st.talon.length, discard: st.discard, minRank: st.minRank,
      players: st.players.map((p, i) => ({ name: p.name, count: p.hand.length, out: p.out, left: p.left, isBot: p.isBot, pts: p.pts, pog: p.pog, fools: p.fools || 0, pogony: !!p.pogony, hist: p.hist.slice(), team: team(st, i), place: p.place || 0 })),
      hand: me ? me.hand.slice() : [],
      bout: b ? { att: b.att, first: b.first, def: b.def, taking: b.taking, shown: b.shown, limit: b.limit, room: b.table.length ? room(st) : 0, passed: b.passed.slice(), closing: b.closing || null, table: b.table.map(x => ({ a: x.a, d: x.d, by: x.by })) } : null,
      can, wait: waiting(st),
      partyRes: st.partyRes, result: st.result, feed: st.feed.slice(-120), seq: st.seq,
    };
  }

  const DurakEngine = {
    RANKS36, RANKS52, RV, SUITS, SUIT_SYM, SUIT_NAME, RANK_SHORT, RANK_NAME, HAND, MIN_PLAYERS, MAX_PLAYERS, MAX_DECKS, END_PARTIES,
    rs, cardStr, cardsWord, cardsWordN, minDecks, recDecks, teamsFit, normOpts, beats,
    newMatch, startParty, act, closeBout, proceed, endMatch, addPlayer, timeout, removePlayer, waiting, view,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = DurakEngine;
  else root.DurakEngine = DurakEngine;
})(typeof window !== 'undefined' ? window : globalThis);

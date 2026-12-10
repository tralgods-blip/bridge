/* «Брехун» — правила гри (без інтерфейсу й мережі).
 * Колода щораунду рівно під живих гравців: по 5 карт на кожного, усі карти роздаються.
 * Джокерів — приблизно кожна десята карта, решта порівну королі/дами/тузи. Раунд: випадкова «карта столу» (К, Д або Т). По черзі кладеш 1–3 карти сорочкою
 * й кажеш, що це карти столу (можна брехати). Наступний або кладе свої, або каже «Брехун!».
 * Відкривають останні покладені: є хоч одна не та (джокер — завжди «та») — стріляє той, хто клав;
 * усе чесно — стріляє той, хто звинуватив. Револьвер: 6 гнізд; на k-му пострілі в нього заряджають k набоїв (шанс k/6). Влучило — гравець вибуває.
 * Після кожної перевірки — нова роздача. Перемагає останній живий. */
(function (root) {
  'use strict';

  const TABLE_RANKS = ['K', 'Q', 'A'];
  const RANK_NAME = { K: 'король', Q: 'дама', A: 'туз', X: 'джокер' };
  const RANK_PLURAL = { K: 'королі', Q: 'дами', A: 'тузи', X: 'джокери' };
  const RANK_SHORT = { K: 'К', Q: 'Д', A: 'Т', X: '★' };
  const SUITS = ['H', 'D', 'S', 'C'];
  const SUIT_SYM = { H: '♥', D: '♦', S: '♠', C: '♣' };
  const MIN_PLAYERS = 2, MAX_PLAYERS = 12, HAND = 5, CHAMBERS = 6;
  const TURN_MS = 60000;   // хвилина на хід

  // склад колоди на n гравців: 5n карт; джокери ≈ 10 %, решта порівну К/Д/Т (зайві 1–2 карти — випадковим номіналам)
  function deckFor(n, rnd) {
    const total = n * HAND, X = Math.max(1, Math.round(total / 10)), rest = total - X;
    const c = { K: Math.floor(rest / 3), Q: Math.floor(rest / 3), A: Math.floor(rest / 3), X };
    const extra = shuffle(TABLE_RANKS.slice(), rnd).slice(0, rest % 3);
    extra.forEach(r => c[r]++);
    return c;
  }
  const deckSizeFor = n => n * HAND;
  const isTrue = (c, table) => c.r === 'X' || c.r === table;
  const cardsWord = n => (n % 10 === 1 && n % 100 !== 11) ? 'карту' : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'карти' : 'карт';
  const cardsWordN = n => (n % 10 === 1 && n % 100 !== 11) ? 'карта' : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'карти' : 'карт';

  function shuffle(a, rnd) {
    const R = rnd || Math.random;
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  function newMatch(players) {
    const st = {
      players: players.map(p => ({ name: p.name, isBot: !!p.isBot, hand: [], alive: true, shots: 0, bullet: 1 + Math.floor(Math.random() * CHAMBERS) })),
      round: 0, turn: Math.floor(Math.random() * players.length), phase: 'play',
      table: 'K', pile: [], last: null, reveal: null, result: null,
      feed: [], log: [], seq: 0, turnNo: 0, comp: null,
    };
    startRound(st, st.turn);
    return st;
  }

  function ev(st, e, text) {
    st.seq++;
    st.feed.push({ ...e, seq: st.seq, round: st.round, turnNo: st.turnNo });
    if (st.feed.length > 160) st.feed.splice(0, st.feed.length - 160);
    if (text) { st.log.push(text); if (st.log.length > 400) st.log.splice(0, st.log.length - 400); }
  }

  const alive = st => st.players.map((p, i) => i).filter(i => st.players[i].alive);

  function startRound(st, starter) {
    st.round++;
    st.turnNo++;
    const n = st.players.length;
    const live = st.players.filter(p => p.alive).length;
    const comp = deckFor(live);
    const deck = [];
    let id = 0;
    for (const r of ['K', 'Q', 'A', 'X']) for (let k = 0; k < comp[r]; k++) deck.push({ r, s: r === 'X' ? (k % 2 ? 'S' : 'H') : SUITS[k % 4], id: 'c' + (id++) });
    st.comp = comp;
    shuffle(deck);
    st.players.forEach(p => { p.hand = p.alive ? deck.splice(0, HAND) : []; });
    st.table = TABLE_RANKS[Math.floor(Math.random() * TABLE_RANKS.length)];
    st.pile = []; st.last = null; st.reveal = null;
    st.phase = 'play';
    // починає вказаний, якщо живий, інакше наступний живий
    let t = starter;
    for (let k = 0; k < n && !st.players[t].alive; k++) t = (t + 1) % n;
    st.turn = t;
    ev(st, { kind: 'start', seat: t, table: st.table, comp: { ...comp } },
      `— Раунд ${st.round}. Колода ${comp.K + comp.Q + comp.A + comp.X} карт (К ${comp.K}, Д ${comp.Q}, Т ${comp.A}, джокерів ${comp.X}). Карта столу — ${RANK_NAME[st.table]}. Починає ${st.players[t].name}.`);
  }

  // хто ходить після seat: наступний живий з картами; якщо таких нема — наступний живий (лише перевіряє)
  function nextTurn(st, seat) {
    const n = st.players.length;
    for (let k = 1; k < n; k++) { const j = (seat + k) % n; if (st.players[j].alive && st.players[j].hand.length) return j; }
    for (let k = 1; k < n; k++) { const j = (seat + k) % n; if (st.players[j].alive) return j; }
    return seat;
  }

  const canCall = (st, seat) => st.phase === 'play' && st.turn === seat && !!st.last && st.last.seat !== seat;
  // нема карт або всі інші вже без карт — лишається тільки перевірити
  const mustCall = (st, seat) => canCall(st, seat) && (!st.players[seat].hand.length || !st.players.some((p, j) => j !== seat && p.alive && p.hand.length));

  function act(st, seat, a) {
    const p = st.players[seat];
    if (!p) return 'Нема такого гравця';
    if (!a || typeof a !== 'object') return 'Невідома дія';
    if (st.phase !== 'play') return 'Зараз не можна ходити';
    if (st.turn !== seat) return 'Зараз не ваш хід';
    if (!p.alive) return 'Ви вибули';
    if (a.type === 'play') {
      if (mustCall(st, seat)) return 'Ходити нікому — лишається сказати «Брехун!»';
      const ids = Array.isArray(a.cards) ? a.cards.map(String) : [];
      if (ids.length < 1 || ids.length > 3) return 'Покладіть від 1 до 3 карт';
      if (new Set(ids).size !== ids.length) return 'Карти повторюються';
      const cards = ids.map(id => p.hand.find(c => c.id === id));
      if (cards.some(c => !c)) return 'Цих карт у вас нема';
      p.hand = p.hand.filter(c => !ids.includes(c.id));
      st.pile.push(...cards);
      st.last = { seat, cards, n: cards.length };
      ev(st, { kind: 'play', seat, n: cards.length, table: st.table },
        `${p.name} кладе ${cards.length} ${cardsWord(cards.length)}: «${cards.length === 1 ? RANK_NAME[st.table] : cards.length + ' × ' + RANK_NAME[st.table]}».`);
      st.turn = nextTurn(st, seat);
      st.turnNo++;
      return null;
    }
    if (a.type === 'call') {
      if (!canCall(st, seat)) return 'Нема кого перевіряти';
      const L = st.last, liar = L.cards.some(c => !isTrue(c, st.table));
      const loser = liar ? L.seat : seat;
      ev(st, { kind: 'call', seat, target: L.seat }, `${p.name}: «Брехун!» — перевіряє ${st.players[L.seat].name}.`);
      ev(st, { kind: 'reveal', seat: L.seat, cards: L.cards, liar, table: st.table },
        liar ? `${st.players[L.seat].name} збрехав: ${L.cards.map(c => RANK_SHORT[c.r]).join(' ')}.`
          : `${st.players[L.seat].name} сказав правду: ${L.cards.map(c => RANK_SHORT[c.r]).join(' ')}.`);
      const { hit, shots } = shoot(st, loser);
      st.reveal = { caller: seat, target: L.seat, cards: L.cards, liar, loser, hit, shots };
      st.phase = 'reveal';
      st.turnNo++;
      return null;
    }
    return 'Невідома дія';
  }

  // постріл: k-й — у барабані k набоїв, крутять: шанс k/6 (6-й — напевно). force — лише для тестів
  function shoot(st, i) {
    const lp = st.players[i];
    lp.shots++;
    const hit = lp.force ? lp.force === 'hit' : Math.random() * CHAMBERS < lp.shots;
    delete lp.force;
    if (hit) { lp.alive = false; lp.hand = []; }
    ev(st, { kind: 'shot', seat: i, hit, shots: lp.shots },
      hit ? `${lp.name} натискає на курок… БАХ! ${lp.name} вибуває.` : `${lp.name} натискає на курок… клац — порожньо (набоїв було ${lp.shots} з ${CHAMBERS}).`);
    return { hit, shots: lp.shots };
  }
  // не встиг походити за хвилину — стріляє сам; далі нова роздача
  function timeoutShot(st) {
    if (st.phase !== 'play') return 'Зараз не можна';
    const i = st.turn, p = st.players[i];
    ev(st, { kind: 'timeout', seat: i, shoot: true }, `${p.name} не встиг за хвилину — стріляє.`);
    const { hit, shots } = shoot(st, i);
    st.reveal = { caller: -1, target: -1, cards: [], liar: false, loser: i, hit, shots, timeout: true };
    st.phase = 'reveal';
    st.turnNo++;
    return null;
  }

  // після анімації пострілу хост продовжує: нова роздача або кінець гри
  function proceed(st) {
    if (st.phase !== 'reveal') return 'Зараз нічого продовжувати';
    const live = alive(st);
    if (live.length <= 1) {
      st.phase = 'matchOver';
      st.result = { winners: live };
      ev(st, { kind: 'end', seat: live[0] ?? -1 }, live.length ? `Гру завершено. Переможець: ${st.players[live[0]].name}.` : 'Гру завершено.');
      return null;
    }
    // нову роздачу починає випадковий живий гравець
    startRound(st, live[Math.floor(Math.random() * live.length)]);
    return null;
  }

  // час вийшов — за гравця ходить бот (рішення передає хост), тут — запасний варіант
  function timeoutTurn(st) {
    if (st.phase !== 'play') return null;
    const i = st.turn, p = st.players[i];
    ev(st, { kind: 'timeout', seat: i }, `${p.name} не встиг за хвилину — хід зроблено за нього.`);
    if (mustCall(st, i) || !p.hand.length) return act(st, i, { type: 'call' });
    return act(st, i, { type: 'play', cards: [p.hand[Math.floor(Math.random() * p.hand.length)].id] });
  }

  // кік посеред гри: гравець вибуває, гра йде далі
  function removePlayer(st, idx) {
    const p = st.players[idx];
    if (!p || !p.alive) return;
    p.alive = false; p.hand = []; p.left = true;
    ev(st, { kind: 'left', seat: idx }, `${p.name} виходить з гри.`);
    const live = alive(st);
    if (live.length <= 1) { st.phase = 'reveal'; st.reveal = { loser: idx, hit: true, caller: -1, target: -1, cards: [], liar: false, shots: p.shots }; return proceed(st); }
    if (st.phase === 'play') {
      if (st.last && st.last.seat === idx) st.last = null;
      if (st.turn === idx) { st.turn = nextTurn(st, idx); st.turnNo++; }
      // ніхто, крім одного, не має карт і нема що перевіряти — нова роздача
      if (!st.last && !st.players[st.turn].hand.length) startRound(st, st.turn);
    }
  }

  function view(st, seat) {
    const me = st.players[seat];
    const r = st.reveal;
    return {
      seat, round: st.round, phase: st.phase, turn: st.turn, turnNo: st.turnNo, table: st.table,
      players: st.players.map((p, i) => ({ name: p.name, count: p.hand.length, alive: p.alive, shots: p.shots, isBot: p.isBot, left: !!p.left })),
      hand: me ? me.hand.slice() : [],
      pileCount: st.pile.length,
      last: st.last ? { seat: st.last.seat, n: st.last.n } : null,
      reveal: st.phase === 'reveal' && r ? { ...r, cards: r.cards.slice() } : null,
      canPlay: !!me && me.alive && st.phase === 'play' && st.turn === seat && me.hand.length > 0 && !mustCall(st, seat),
      canCall: !!me && canCall(st, seat),
      mustCall: !!me && mustCall(st, seat),
      result: st.result, feed: st.feed.slice(-120), seq: st.seq, comp: { ...st.comp }, deckSize: st.comp.K + st.comp.Q + st.comp.A + st.comp.X,
    };
  }

  const LiarEngine = {
    TABLE_RANKS, RANK_NAME, RANK_PLURAL, RANK_SHORT, SUIT_SYM, MIN_PLAYERS, MAX_PLAYERS, HAND, CHAMBERS, TURN_MS,
    deckFor, deckSizeFor, isTrue, cardsWord, cardsWordN, newMatch, startRound, act, proceed, timeoutTurn, timeoutShot, removePlayer, view,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = LiarEngine;
  else root.LiarEngine = LiarEngine;
})(typeof window !== 'undefined' ? window : globalThis);

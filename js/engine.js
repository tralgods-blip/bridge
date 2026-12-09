/* Рушій гри «Брідж»: лише правила, без мережі й DOM.
 * Працює і в браузері (window.Engine), і в Node (require) — для тестів.
 * Стан гри зберігається у звичайному об'єкті, тож його можна класти в localStorage. */
(function (root) {
  'use strict';

  const SUITS = ['S', 'C', 'D', 'H'];
  const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const SUIT_SYM = { S: '♠', C: '♣', D: '♦', H: '♥' };
  const SUIT_NAME = { S: 'піки', C: 'хрести', D: 'бубни', H: 'черви' };
  const RANK_SHORT = { 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', J: 'В', Q: 'Д', K: 'К', A: 'Т' };
  const MIN_PLAYERS = 2, MAX_PLAYERS = 12;

  function decksFor(n) { return n <= 3 ? 1 : n <= 6 ? 2 : n <= 9 ? 3 : 4; }
  // скільки однакових карт підряд потрібно для «Брідж»: 1–2 колоди — 4, 3 колоди — 6, 4 колоди — 8
  // ---------- штрафи й очки карт (хост може змінити; це — стандарт) ----------
  // Для кожного номіналу — групи за мастями: [{ suits: 'SCDH', take, skip, cover, suit, multi, pts }].
  // take — скільки карт бере наступний (за кожну карту), skip — пропускає хід, cover — сам накриваєш,
  // suit — замовляєш масть, multi — кілька разом: 'one' одному за всі, 'spread' по черзі, 'choose' на вибір,
  // pts — очки за карту в руці наприкінці роздачі.
  const FX_KEYS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const ALL_SUITS = 'HDSC';
  const NO_FX = { take: 0, skip: false, cover: false, suit: false, rev: false, multi: 'one', pts: 0 };
  const DEFAULT_FX = {
    '6': [{ suits: ALL_SUITS, ...NO_FX, cover: true }],
    '7': [{ suits: ALL_SUITS, ...NO_FX, take: 1 }],
    '8': [{ suits: ALL_SUITS, ...NO_FX, take: 2, skip: true, multi: 'choose' }],
    '9': [{ suits: 'SH', ...NO_FX, rev: true }, { suits: 'DC', ...NO_FX }],   // 9♠ і 9♥ — хід у інший бік
    '10': [{ suits: ALL_SUITS, ...NO_FX }],
    'J': [{ suits: ALL_SUITS, ...NO_FX, suit: true, pts: 20 }],
    'Q': [{ suits: ALL_SUITS, ...NO_FX, pts: 20 }],
    'K': [{ suits: 'S', ...NO_FX, take: 4, skip: true, pts: 40 }, { suits: 'HDC', ...NO_FX, pts: 20 }],
    'A': [{ suits: ALL_SUITS, ...NO_FX, skip: true, multi: 'spread', pts: 15 }],
  };
  function normGroup(x, d) {
    const g = {
      suits: '',
      take: Math.max(0, Math.min(8, Math.round(+(x.take ?? d.take)) || 0)),
      skip: !!(x.skip ?? d.skip), cover: !!(x.cover ?? d.cover), suit: !!(x.suit ?? d.suit), rev: !!(x.rev ?? d.rev),
      multi: ['one', 'spread', 'choose'].includes(x.multi) ? x.multi : d.multi,
      pts: Math.max(0, Math.min(200, Math.round(+(x.pts ?? d.pts)) || 0)),
    };
    if (g.cover) g.suit = false;   // або накриваєш сам, або замовляєш масть
    return g;
  }
  // приводить будь-що (зокрема старий формат з окремим KS) до груп, де кожна масть — рівно в одній групі
  function normFx(fx) {
    const out = {};
    for (const k of FX_KEYS) {
      let src = fx && fx[k];
      if (src && !Array.isArray(src)) {
        src = k === 'K' && fx.KS ? [{ ...fx.KS, suits: 'S' }, { ...src, suits: 'HDC' }] : [{ ...src, suits: ALL_SUITS }];
      }
      if (!Array.isArray(src) || !src.length) src = DEFAULT_FX[k];
      // старі налаштування без розвороту — дев'ятки за новим стандартом
      if (k === '9' && src.every(x => x.rev === undefined)) src = DEFAULT_FX[k];
      const used = new Set(), groups = [];
      for (const x of src) {
        const d = DEFAULT_FX[k].find(g => g.suits.includes(String(x.suits || ALL_SUITS)[0])) || DEFAULT_FX[k][0];
        const g = normGroup(x, d);
        g.suits = ALL_SUITS.split('').filter(c => String(x.suits || '').includes(c) && !used.has(c)).join('');
        if (!g.suits) continue;
        g.suits.split('').forEach(c => used.add(c));
        groups.push(g);
      }
      const rest = ALL_SUITS.split('').filter(c => !used.has(c)).join('');
      if (rest) {
        if (groups.length) groups[groups.length - 1].suits += rest;
        else groups.push({ ...normGroup({}, DEFAULT_FX[k][0]), suits: rest });
        groups.forEach(g => { g.suits = ALL_SUITS.split('').filter(c => g.suits.includes(c)).join(''); });
      }
      out[k] = groups;
    }
    return out;
  }
  const fxGroupIdx = (fx, r, s) => Math.max(0, (fx[r] || []).findIndex(g => g.suits.includes(s)));
  const fxGroup = (fx, r, s) => ((fx[r] || [])[fxGroupIdx(fx, r, s)]) || NO_FX;
  // штраф кинутого: діє група верхньої карти, а рахуються лише карти цієї групи, що лежать зверху підряд
  function pdFx(st, pd) {
    const fx = st.fx || DEFAULT_FX;
    return { f: (fx[pd.r] || [])[pd.g] || NO_FX, n: pd.gn };
  }
  const needsChoice = (f, n) => n > 1 && f.multi === 'choose' && (f.take > 0 || f.skip);

  const TURN_MS = 120000;   // 2 хвилини на хід
  function bridgeNeedFor(decks) { return decks >= 4 ? 8 : decks === 3 ? 6 : 4; }

  function cardPoints(c, fx) { return fxGroup(fx || DEFAULT_FX, c.r, c.s).pts || 0; }
  function handPoints(h, fx) { return h.reduce((a, c) => a + cardPoints(c, fx), 0); }
  function cardName(c) { return RANK_SHORT[c.r] + SUIT_SYM[c.s]; }
  function cardsWord(n) {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return 'карту';
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'карти';
    return 'карт';
  }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function log(st, msg) {
    st.log.push(msg);
    if (st.log.length > 200) st.log.splice(0, st.log.length - 200);
  }

  // подія для інтерфейсу: хто що зробив (кинув, взяв, пропустив…)
  function ev(st, e, text) {
    if (!st.feed) st.feed = [];
    e.seq = st.seq = (st.seq || 0) + 1;
    e.round = st.round;
    e.turnNo = st.turnNo || 0;
    if (e.seat >= 0 && st.players[e.seat]) e.name = st.players[e.seat].name;
    st.feed.push(e);
    if (st.feed.length > 80) st.feed.splice(0, st.feed.length - 80);
    if (text) log(st, text);
  }

  // добір з колоди: усе, що гравець узяв за один хід, — одним повідомленням
  function drawEv(st, p, ids) {
    const f = st.feed || [], last = f[f.length - 1];
    if (last && last.kind === 'draw' && last.seat === st.turn && last.round === st.round && last.turnNo === (st.turnNo || 0)) {
      last.ids = last.ids.concat(ids);
      last.n = last.ids.length;
      last.seq = st.seq = (st.seq || 0) + 1;   // щоб у всіх оновилось як нове
      const text = `${p.name} бере з колоди ${last.n} ${cardsWord(last.n)}.`;
      const k = st.log.length - 1;
      if (k >= 0 && st.log[k].startsWith(`${p.name} бере з колоди`)) st.log[k] = text; else log(st, text);
      return;
    }
    ev(st, { seat: st.turn, kind: 'draw', n: ids.length, ids }, `${p.name} бере з колоди ${ids.length} ${cardsWord(ids.length)}.`);
  }

  // ---------- створення гри / роздачі ----------

  function newMatch(players, opts) {
    const st = {
      players: players.map(p => ({ name: p.name, isBot: !!p.isBot, online: true, hand: [], skip: 0, total: 0 })),
      limit: Math.max(10, Math.round(+((opts && opts.limit) || 200))),
      round: 0, log: [], feed: [], seq: 0, deck: [], discard: [], phase: 'idle', turn: 0, starter: 0,
      demand: null, run: null, pending: null, result: null, stuck: 0, dir: 1, turnCards: [],
      fx: normFx(opts && opts.fx),
    };
    startRound(st);
    return st;
  }

  function startRound(st) {
    st.round++;
    const n = st.players.length, nd = decksFor(n);
    st.decks = nd;
    st.turnNo = (st.turnNo || 0) + 1;
    const deck = [];
    for (let d = 0; d < nd; d++) for (const s of SUITS) for (const r of RANKS) deck.push({ s, r, id: d + s + r });
    shuffle(deck);
    const starter = Math.floor(Math.random() * n);
    st.players.forEach((p, i) => { p.hand = deck.splice(0, i === starter ? 4 : 5); p.skip = 0; });
    const first = deck.pop();
    Object.assign(st, {
      deck, discard: [first], turn: starter, starter, phase: 'play', demand: null,
      run: { r: first.r, n: 1 }, pending: null, result: null, stuck: 0, firstMove: true, dir: 1, turnCards: [], bridgeEnd: false,
    });
    ev(st, { seat: starter, kind: 'start', cards: [first] },
      `— Роздача ${st.round}. Починає ${st.players[starter].name}, на столі ${cardName(first)}.`);
    // на столі валет — той, хто починає, одразу замовляє масть (валет вважається його)
    if (first.r === 'J') { st.phase = 'suit'; st.firstMove = false; }
    // на столі шістка (карта «накриваєш сам») — той, хто починає, мусить її накрити
    else if (fxGroup(st.fx || DEFAULT_FX, first.r, first.s).cover) {
      st.phase = 'cover'; st.firstMove = false;
      log(st, `${st.players[starter].name} має накрити ${RANK_SHORT[first.r]} (${SUIT_NAME[first.s]}).`);
    }
  }

  // пересадка між роздачами: новий порядок місць perm (newIdx → oldIdx); у стрічці номери місць переписуються
  function reseat(st, perm) {
    const inv = []; perm.forEach((o, k) => { inv[o] = k; });
    st.players = perm.map(o => st.players[o]);
    (st.feed || []).forEach(e => { if (e.seat >= 0 && inv[e.seat] !== undefined) e.seat = inv[e.seat]; });
    if (st.turn >= 0 && inv[st.turn] !== undefined) st.turn = inv[st.turn];
    if (st.starter >= 0 && inv[st.starter] !== undefined) st.starter = inv[st.starter];
    if (st.result) st.result = null;
    return inv;
  }
  // випадкова перестановка, що справді щось міняє (для 3+ гравців — хоч хтось на новому місці)
  function seatShuffle(n) {
    const p = [...Array(n).keys()];
    if (n < 3) return p;
    do { shuffle(p); } while (p.every((x, i) => x === i));
    return p;
  }

  function nextRound(st) {
    if (st.phase !== 'roundOver') return 'Роздачу ще не завершено';
    startRound(st);
    return null;
  }

  // ---------- допоміжне ----------

  function top(st) { return st.discard[st.discard.length - 1]; }
  function available(st) { return st.deck.length + Math.max(0, st.discard.length - 1); }

  function canStart(st, c) {
    const t = top(st);
    if (st.phase === 'cover') return c.s === t.s || c.r === t.r || c.r === 'J';
    // перший хід роздачі: відкриту карту можна накрити лише картою того ж номіналу
    if (st.firstMove && st.phase === 'play') return c.r === t.r;
    if (st.demand) return c.s === st.demand || c.r === 'J';
    return c.r === 'J' || c.s === t.s || c.r === t.r;
  }

  // чи є в руці чим ходити
  function hasPlay(st) { return st.players[st.turn].hand.some(c => canStart(st, c)); }
  // брати з колоди можна завжди у свій хід: нема чим ходити — до першої підходящої, є — по одній
  function canDraw(st) {
    if (st.phase !== 'play' && st.phase !== 'cover') return false;
    if (st.firstMove) return false;   // на першому ході не беруть — або накрити, або пропустити
    return !hasPlay(st) || available(st) > 0;
  }

  function playableIds(st, seat) {
    if (seat !== st.turn || (st.phase !== 'play' && st.phase !== 'cover')) return [];
    return st.players[seat].hand.filter(c => canStart(st, c)).map(c => c.id);
  }

  function drawCard(st, seat) {
    if (!st.deck.length) {
      if (st.discard.length <= 1) return null;
      const t = st.discard.pop();
      st.deck = shuffle(st.discard);
      st.discard = [t];
      log(st, 'Відбій перемішано в колоду.');
    }
    const c = st.deck.pop();
    st.players[seat].hand.push(c);
    return c;
  }
  function drawN(st, seat, n) {
    const ids = [];
    for (let i = 0; i < n; i++) { const c = drawCard(st, seat); if (c) ids.push(c.id); }
    return ids;
  }

  // інші гравці по годинниковій стрілці, починаючи з наступного
  function others(st) {
    const n = st.players.length, out = [], d = st.dir === -1 ? -1 : 1;
    for (let k = 1; k < n; k++) out.push(((st.turn + d * k) % n + n) % n);
    return out;
  }

  function advance(st) {
    const n = st.players.length;
    let i = st.turn;
    const d = st.dir === -1 ? -1 : 1;
    for (let guard = 0; guard < 1000; guard++) {
      i = ((i + d) % n + n) % n;
      if (st.players[i].skip > 0) { st.players[i].skip--; continue; }
      break;
    }
    st.turn = i;
    st.phase = 'play';
    st.firstMove = false;
    st.turnCards = [];
    st.turnNo = (st.turnNo || 0) + 1;
  }

  // ---------- ефекти карт ----------

  // mode: 'one' — один наступний отримує за всі карти, 'spread' — по карті наступним гравцям по черзі
  function applyEffects(st, mode, takeOnly) {
    const pd = st.pending;
    st.pending = null;
    if (!pd) return;
    const { f, n } = pdFx(st, pd);
    if (!f.take && (!f.skip || takeOnly)) return;
    if (!mode) mode = f.multi === 'spread' ? 'spread' : 'one';
    const vs = others(st), P = st.players, sk = f.skip && !takeOnly ? 1 : 0;
    const hits = [];
    if (mode === 'spread') for (let k = 0; k < n; k++) hits.push([vs[k % vs.length], f.take, sk]);
    else hits.push([vs[0], f.take * n, sk]);
    // по черзі, як і відбувається: «спершу пропускає Б, потім В, потім ще раз Б»
    const seen = new Set();
    for (const [i, cards, skip] of hits) {
      const ids = cards ? drawN(st, i, cards) : [];
      const got = ids.length;
      P[i].skip += skip;
      const again = seen.has(i);
      seen.add(i);
      const parts = [];
      if (got) parts.push(`бере ${got} ${cardsWord(got)}`);
      else if (cards) parts.push('нема чого брати — колода порожня');
      if (skip) parts.push(again ? 'ще раз пропускає хід' : 'пропускає хід');
      ev(st, { seat: i, kind: 'hit', n: got, skip, again, ids }, `${P[i].name} ${parts.join(' і ')}.`);
    }
  }

  // що відбувається після того, як гравець кинув карти
  function afterPlay(st) {
    const p = st.players[st.turn], pd = st.pending;
    const { f, n } = pdFx(st, pd);
    if (!p.hand.length && !f.cover) {
      if (needsChoice(f, n)) { st.phase = 'eight'; return; }
      applyEffects(st);
      endRound(st, 'out');
      return;
    }
    // «Брідж» пропонується раз на серію: хтось відмовився — далі ці самі карти вже не питають
    if (!st.run.declined && st.run.n >= bridgeNeedFor(st.decks || decksFor(st.players.length))) { st.phase = 'bridge'; return; }
    resolvePending(st);
  }

  function resolvePending(st) {
    const pd = st.pending, p = st.players[st.turn];
    const { f, n } = pdFx(st, pd);
    if (f.cover) {
      st.pending = null;
      st.phase = 'cover';
      log(st, `${p.name} має накрити ${RANK_SHORT[top(st).r]} (${SUIT_NAME[top(st).s]}).`);
      return;
    }
    if (f.suit) { st.phase = 'suit'; return; }   // штраф (якщо є) — після вибору масті
    if (needsChoice(f, n)) { st.phase = 'eight'; return; }
    applyEffects(st);
    advance(st);
  }

  function endRound(st, reason) {
    const P = st.players;
    const hands = P.map(p => ({ cards: p.hand.slice(), pts: handPoints(p.hand, st.fx) }));
    hands.forEach((h, i) => { P[i].total += h.pts; });
    st.pending = null;
    const lastC = st.discard[st.discard.length - 1];
    st.result = { reason, by: st.turn, hands, totals: P.map(p => p.total), last: lastC ? { ...lastC } : null };
    ev(st, { seat: st.turn, kind: 'end', reason }, reason === 'bridge'
      ? `«Брідж!» — ${P[st.turn].name}. Усі відкривають карти.`
      : reason === 'stuck'
        ? 'Ніхто не може походити, а колода порожня — роздачу завершено.'
        : `${P[st.turn].name} — карти закінчились!`);
    if (P.some(p => p.total >= st.limit)) {
      const min = Math.min(...P.map(p => p.total));
      st.result.winners = P.map((p, i) => (p.total === min ? i : -1)).filter(i => i >= 0);
      const max = Math.max(...P.map(p => p.total));
      st.result.losers = P.map((p, i) => (p.total === max ? i : -1)).filter(i => i >= 0);
      st.phase = 'matchOver';
      log(st, `Гру завершено. ${st.result.losers.length > 1 ? 'Програли' : 'Програв'}: ${st.result.losers.map(i => P[i].name).join(', ')}.`);
    } else {
      st.phase = 'roundOver';
    }
  }

  // ---------- дії гравця ----------

  function act(st, seat, a) {
    if (!a || typeof a.type !== 'string') return 'Невідома дія';
    if (st.phase === 'roundOver' || st.phase === 'matchOver' || st.phase === 'idle') return 'Роздачу завершено';
    if (seat !== st.turn) return 'Зараз не ваш хід';
    const p = st.players[seat];
    switch (a.type) {
      case 'play': return doPlay(st, p, a.cards);
      case 'draw': return doDraw(st, p);
      case 'pass':
        // лише на першому ході: не накривати відкриту карту
        if (!st.firstMove || st.phase !== 'play') return 'Невідома дія';
        if (hasPlay(st)) return 'Є чим накрити — ходіть';
        ev(st, { seat: seat, kind: 'firstpass' }, `${p.name} не накриває першу карту — хід далі.`);
        {
          // відкрита карта — того, хто починає: не накрив — вона діє сама (туз — пропуск, 7/8/К♠ — беруть)
          const oc = top(st), fx = st.fx || DEFAULT_FX, f = fxGroup(fx, oc.r, oc.s);
          if (f.take || f.skip) { st.pending = { r: oc.r, n: 1, g: fxGroupIdx(fx, oc.r, oc.s), gn: 1 }; applyEffects(st); }
        }
        advance(st);
        return null;
      case 'suit':
        if (st.phase !== 'suit') return 'Зараз не треба вибирати масть';
        if (!SUITS.includes(a.suit)) return 'Невідома масть';
        st.demand = a.suit;
        ev(st, { seat: seat, kind: 'suit', suit: a.suit }, `${p.name} замовляє ${SUIT_NAME[a.suit]} ${SUIT_SYM[a.suit]}.`);
        if (st.pending) {
          const { f, n } = pdFx(st, st.pending);
          if (needsChoice(f, n)) { st.phase = 'eight'; return null; }
          applyEffects(st);
        }
        advance(st);
        return null;
      case 'eight':
        if (st.phase !== 'eight') return 'Зараз не треба вибирати';
        if (a.mode !== 'one' && a.mode !== 'spread') return 'Невідомий варіант';
        if (st.bridgeEnd) { st.bridgeEnd = false; applyEffects(st, a.mode, true); endRound(st, 'bridge'); return null; }
        applyEffects(st, a.mode);
        if (!p.hand.length) endRound(st, 'out'); else advance(st);
        return null;
      case 'bridge':
        if (st.phase !== 'bridge') return 'Зараз не можна сказати «Брідж»';
        if (a.call) {
          // зверху 7, 8, К♠… — штрафні карти все одно беруть, а вже потім рахують очки
          const pd = st.pending;
          if (pd) {
            const { f, n } = pdFx(st, pd);
            if (f.take) {
              if (n > 1 && f.multi === 'choose') { st.bridgeEnd = true; st.phase = 'eight'; return null; }
              applyEffects(st, null, true);
            }
          }
          st.pending = null;
          endRound(st, 'bridge');
          return null;
        }
        st.run.declined = true;
        ev(st, { seat: seat, kind: 'nobridge' }, `${p.name} не каже «Брідж», гра триває.`);
        resolvePending(st);
        return null;
    }
    return 'Невідома дія';
  }

  function doPlay(st, p, ids) {
    if (st.phase !== 'play' && st.phase !== 'cover') return 'Зараз не можна кидати карти';
    if (!Array.isArray(ids) || !ids.length) return 'Оберіть карти';
    if (new Set(ids).size !== ids.length) return 'Карта повторюється';
    const cards = ids.map(id => p.hand.find(c => c.id === id));
    if (cards.some(c => !c)) return 'Такої карти немає в руці';
    if (!canStart(st, cards[0])) {
      if (st.phase === 'cover') return `Треба накрити шістку: ${SUIT_NAME[top(st).s]} або інша 6`;
      if (st.demand) return `Замовлено ${SUIT_NAME[st.demand]} ${SUIT_SYM[st.demand]}`;
      return 'Ця карта не підходить';
    }
    if (cards.some(c => c.r !== cards[0].r)) return 'Разом можна кидати лише карти одного номіналу';
    // перший хід: відкрита карта на столі — ігрова, вона рахується разом з накритими (8 на 8 → дві вісімки)
    const wasFirst = !!st.firstMove, openCard = top(st);
    p.hand = p.hand.filter(c => !ids.includes(c.id));
    for (const c of cards) {
      st.discard.push(c);
      if (st.run && st.run.r === c.r) st.run.n++;
      else st.run = { r: c.r, n: 1 };
    }
    st.demand = null;
    st.stuck = 0;
    st.firstMove = false;
    st.turnCards = (st.turnCards || []).concat(ids);
    ev(st, { seat: st.turn, kind: 'play', cards }, `${p.name}: ${cards.map(cardName).join(' ')}`);
    // дев'ятки з розворотом: кожна міняє напрямок ходу
    const revN = cards.filter(c => fxGroup(st.fx || DEFAULT_FX, c.r, c.s).rev).length;
    if (revN % 2) {
      st.dir = st.dir === -1 ? 1 : -1;
      ev(st, { seat: st.turn, kind: 'reverse', dir: st.dir }, `Хід розвертається — тепер ${st.dir === 1 ? 'за годинниковою стрілкою' : 'проти годинникової стрілки'}.`);
    }
    // король пік діє, лише коли лежить зверху: рахуємо королів пік підряд від верхньої карти
    const stack = wasFirst ? [openCard, ...cards] : cards;
    const fx = st.fx || DEFAULT_FX, topC = stack[stack.length - 1], g = fxGroupIdx(fx, topC.r, topC.s);
    const suits = (fx[topC.r][g] || {}).suits || ALL_SUITS;
    let gn = 0;
    for (let k = stack.length - 1; k >= 0 && suits.includes(stack[k].s); k--) gn++;
    st.pending = { r: cards[0].r, n: stack.length, g, gn };
    afterPlay(st);
    return null;
  }

  // нема чим ходити — береш з колоди по одній, доки не трапиться підходяща;
  // є чим ходити — можна все одно взяти одну карту (і ще, і ще), а потім походити
  function doDraw(st, p) {
    if (st.phase !== 'play' && st.phase !== 'cover') return 'Зараз не можна брати карту';
    const fits = () => p.hand.some(c => canStart(st, c));
    if (fits()) {
      const c = drawCard(st, st.turn);
      if (!c) return 'Колода порожня — ходіть картою з руки';
      drawEv(st, p, [c.id]);
      return null;
    }
    const ids = [];
    while (!fits()) {
      const c = drawCard(st, st.turn);
      if (!c) break;
      ids.push(c.id);
    }
    if (ids.length) {
      drawEv(st, p, ids);
    }
    if (fits()) return null;
    // колода й відбій вичерпано, а ходити нічим — хід переходить далі
    ev(st, { seat: st.turn, kind: 'pass' }, `${p.name}: нема чим ходити, колода порожня — хід далі.`);
    if (!p.hand.length) { endRound(st, 'out'); return null; }
    st.stuck++;
    if (st.stuck >= st.players.length * 2) { endRound(st, 'stuck'); return null; }
    advance(st);
    return null;
  }

  // ---------- час вийшов: незавершений вибір — за замовчуванням, гравець бере 2 карти, хід далі ----------

  function timeoutTurn(st) {
    const i = st.turn, p = st.players[i];
    if (!p) return 'Нема гравця';
    for (let guard = 0; guard < 4 && st.turn === i; guard++) {
      if (st.phase === 'suit') {
        const cnt = s => p.hand.filter(c => c.s === s).length;
        act(st, i, { type: 'suit', suit: SUITS.slice().sort((a, b) => cnt(b) - cnt(a))[0] });
      } else if (st.phase === 'eight') act(st, i, { type: 'eight', mode: 'one' });
      else if (st.phase === 'bridge') act(st, i, { type: 'bridge', call: false });
      else break;
    }
    if (st.phase === 'roundOver' || st.phase === 'matchOver') return null;
    if (st.phase === 'cover') return coverTimeout(st, i);
    const ids = drawN(st, i, 2);
    ev(st, { seat: i, kind: 'timeout', n: ids.length, ids },
      `${p.name} пропускає хід (не встиг за 2 хвилини)` + (ids.length ? ` і бере ${ids.length} ${cardsWord(ids.length)}.` : ' — колода порожня, брати нічого.'));
    if (st.turn === i) { st.pending = null; advance(st); }
    return null;
  }

  // не встиг накрити шістку: бере з колоди, доки не з'явиться чим накрити, шістка повертається в руку, хід далі
  function coverTimeout(st, i) {
    const p = st.players[i], six = top(st);
    const fits = () => p.hand.some(c => canStart(st, c));
    const ids = [];
    while (!fits()) { const c = drawCard(st, i); if (!c) break; ids.push(c.id); }
    const own = st.turnCards || [], back = [];
    while (st.discard.length > 1 && own.includes(top(st).id)) back.push(st.discard.pop());
    p.hand.push(...back.reverse());
    // скільки однакових зверху тепер
    const d = st.discard, t = d[d.length - 1];
    let k = 0;
    for (let j = d.length - 1; j >= 0 && d[j].r === t.r; j--) k++;
    st.run = { r: t.r, n: k, declined: !!(st.run && st.run.r === t.r && st.run.declined) };
    st.pending = null;
    ev(st, { seat: i, kind: 'timeout', n: ids.length, ids, cover: true, back: back.map(c => c.id), six: { ...six } },
      `${p.name} не встиг накрити ${cardName(six)}` + (ids.length ? ` — бере ${ids.length} ${cardsWord(ids.length)}` : '')
      + (back.length ? `, ${back.length > 1 ? 'карти повертаються' : 'шістка повертається'} в руку` : '') + ', хід далі.');
    advance(st);
    return null;
  }

  // ---------- кік: гравець вибуває, його карти — у колоду у випадкові місця ----------

  function removePlayer(st, idx) {
    const P = st.players;
    if (!(idx >= 0 && idx < P.length)) return 'Нема такого гравця';
    const p = P[idx], n = p.hand.length;
    for (const c of p.hand) st.deck.splice(Math.floor(Math.random() * (st.deck.length + 1)), 0, c);
    p.hand = [];
    P.splice(idx, 1);
    // номери місць у подіях і підсумках зсуваються
    const shift = i => (i === idx ? -1 : i > idx ? i - 1 : i);
    (st.feed || []).forEach(e => { if (typeof e.seat === 'number') e.seat = shift(e.seat); });
    if (st.result) {
      st.result.hands.splice(idx, 1);
      st.result.totals.splice(idx, 1);
      st.result.by = shift(st.result.by);
      if (st.result.winners) st.result.winners = st.result.winners.map(shift).filter(i => i >= 0);
      if (st.result.losers) st.result.losers = st.result.losers.map(shift).filter(i => i >= 0);
    }
    if (st.starter > idx) st.starter--;
    log(st, `${p.name} вибуває з гри${n ? `, ${n} ${cardsWord(n)} повернуто в колоду` : ''}.`);
    if (P.length < 2) {
      st.pending = null;
      st.phase = 'matchOver';
      st.result = { reason: 'kick', by: 0, hands: P.map(x => ({ cards: x.hand.slice(), pts: 0 })), totals: P.map(x => x.total), winners: [0], losers: [] };
      return null;
    }
    const over = st.phase === 'roundOver' || st.phase === 'matchOver';
    if (st.turn === idx && !over) {
      // ходив той, кого прибрали: його незавершений вибір скасовується, хід — наступному
      st.pending = null;
      st.turn = st.dir === -1 ? idx % P.length : (idx - 1 + P.length) % P.length;
      advance(st);
    } else if (st.turn > idx) st.turn--;
    else if (st.turn >= P.length) st.turn = 0;
    return null;
  }

  // ---------- що бачить конкретний гравець ----------

  function view(st, seat) {
    const me = st.players[seat];
    const reveal = st.phase === 'roundOver' || st.phase === 'matchOver';
    return {
      seat, round: st.round, limit: st.limit, phase: st.phase, turn: st.turn,
      demand: st.demand, run: st.run, dir: st.dir === -1 ? -1 : 1, turnNo: st.turnNo || 0, bridgeNeed: bridgeNeedFor(st.decks || decksFor(st.players.length)),
      spectator: seat < 0,
      pending: st.pending ? { r: st.pending.r, n: st.pending.gn, g: st.pending.g } : null,
      fx: st.fx || DEFAULT_FX,
      deckCount: st.deck.length, discardCount: st.discard.length,
      top: st.discard.slice(-4),
      players: st.players.map(p => ({
        name: p.name, isBot: p.isBot, online: p.online !== false, count: p.hand.length, skip: p.skip, total: p.total,
      })),
      hand: me ? me.hand.slice() : [],
      playable: playableIds(st, seat),
      canDraw: seat === st.turn && canDraw(st),
      mustDraw: seat === st.turn && (st.phase === 'play' || st.phase === 'cover') && !st.firstMove && !hasPlay(st),
      canPass: seat === st.turn && st.phase === 'play' && !!st.firstMove && !hasPlay(st),
      firstMove: !!st.firstMove,
      result: reveal ? st.result : null,
      log: st.log.slice(-60),
      // події поточної роздачі; які саме карти взяв інший гравець — не показуємо
      feed: (st.feed || []).filter(e => e.round === st.round).slice(-60)
        .map(e => (e.ids && e.seat !== seat ? { ...e, ids: undefined } : e)),
      seq: st.seq || 0,
    };
  }

  const Engine = {
    SUITS, RANKS, SUIT_SYM, SUIT_NAME, RANK_SHORT, MIN_PLAYERS, MAX_PLAYERS,
    decksFor, bridgeNeedFor, FX_KEYS, DEFAULT_FX, normFx, fxGroup, cardPoints, handPoints, cardName, cardsWord,
    newMatch, startRound, nextRound, reseat, seatShuffle, act, view, removePlayer, timeoutTurn, TURN_MS,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);

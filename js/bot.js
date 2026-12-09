/* «Розумний» бот. Бачить лише те, що й звичайний гравець (view): свою руку,
 * кількість карт у суперників, стіл. Повертає дію для Engine.act або null. */
(function (root) {
  'use strict';
  const E = root.Engine || require('./engine.js');

  const AVG_CARD = 9; // середня кількість очок однієї невідомої карти

  function suitCounts(cards) {
    const m = { S: 0, C: 0, D: 0, H: 0 };
    cards.forEach(c => { if (c.r !== 'J') m[c.s] += 1 + E.cardPoints(c) / 40; });
    return m;
  }

  function bestSuit(hand) {
    const m = suitCounts(hand);
    let best = E.SUITS[Math.floor(Math.random() * 4)];
    for (const s of E.SUITS) if (m[s] > m[best]) best = s;
    return best;
  }

  function wantBridge(v) {
    const my = E.handPoints(v.hand, v.fx);
    if (my === 0) return true;
    const opp = v.players.filter((_, i) => i !== v.seat);
    const minCount = Math.min(...opp.map(p => p.count));
    return my <= minCount * AVG_CARD * 0.8;
  }

  // порядок карт: останньою кладемо ту, на масть якої в руці лишиться найбільше карт
  function orderSet(set, hand) {
    if (set.length < 2) return set;
    const ids = new Set(set.map(c => c.id));
    const m = suitCounts(hand.filter(c => !ids.has(c.id)));
    const rest = set.slice(1);
    let lastIdx = 0;
    rest.forEach((c, i) => { if (m[c.s] > m[rest[lastIdx].s]) lastIdx = i; });
    const last = rest.splice(lastIdx, 1)[0];
    return [set[0], ...rest, last];
  }

  function scoreSet(order, hand, v, threat, hasNonJack) {
    const n = order.length, r = order[0].r, last = order[n - 1];
    const ids = new Set(order.map(c => c.id));
    const rem = hand.filter(c => !ids.has(c.id));
    let s = order.reduce((a, c) => a + E.cardPoints(c, v.fx), 0) + 4 * n;
    s += 2 * rem.filter(c => c.s === last.s || c.r === 'J').length;
    if (!rem.length && r !== '6') s += 1000;
    switch (r) {
      case '6': s += rem.some(c => c.s === last.s || c.r === '6') ? 3 : -80; break;
      case '7': s += 3 * n + (threat ? 12 : 0); break;
      case '8': s += 8 * n + (threat ? 30 : 0); break;
      case 'A': s += 5 * n + (threat ? 20 : 0); break;
      case 'K': s += order.filter(c => c.s === 'S').length * (25 + (threat ? 30 : 0)); break;
      case 'J': if (hasNonJack && rem.length > 2) s -= 30; break;
    }
    // шанс на «Брідж»
    const runN = v.run && v.run.r === r ? v.run.n + n : n;
    if (runN >= (v.bridgeNeed || 4)) s += wantBridge({ ...v, hand: rem }) ? 40 : 4;
    return s;
  }

  function bestPlay(v) {
    const hand = v.hand;
    const playable = hand.filter(c => v.playable.includes(c.id));
    if (!playable.length) return null;
    const next = v.players[((v.seat + (v.dir || 1)) % v.players.length + v.players.length) % v.players.length];
    const threat = next.count <= 2;
    const hasNonJack = playable.some(c => c.r !== 'J');
    let best = null, bestScore = -Infinity;
    for (const f of playable) {
      const same = hand.filter(c => c.r === f.r && c.id !== f.id);
      const variants = [[f]];
      if (same.length) variants.push([f, ...same]);
      for (const set of variants) {
        const order = orderSet(set, hand);
        const sc = scoreSet(order, hand, v, threat, hasNonJack) + Math.random() * 0.5;
        if (sc > bestScore) { bestScore = sc; best = order; }
      }
    }
    return best.map(c => c.id);
  }

  function decide(v) {
    if (v.turn !== v.seat) return null;
    const next = v.players[((v.seat + (v.dir || 1)) % v.players.length + v.players.length) % v.players.length];
    switch (v.phase) {
      case 'suit': return { type: 'suit', suit: bestSuit(v.hand) };
      case 'eight': return { type: 'eight', mode: next.count <= 3 ? 'one' : 'spread' };
      case 'bridge': return { type: 'bridge', call: wantBridge(v) };
      case 'play':
      case 'cover': {
        const ids = bestPlay(v);
        if (ids) return { type: 'play', cards: ids };
        if (v.canPass) return { type: 'pass' };
        return v.canDraw ? { type: 'draw' } : null;
      }
    }
    return null;
  }

  const Bot = { decide };
  if (typeof module !== 'undefined' && module.exports) module.exports = Bot;
  else root.Bot = Bot;
})(typeof window !== 'undefined' ? window : globalThis);

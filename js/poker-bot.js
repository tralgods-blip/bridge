/* Бот для холдему: рахує шанс виграти (Монте-Карло проти суперників, що ще в роздачі), порівнює з ціною колу,
 * ставить на сильній руці, іноді блефує й не завжди однаково — щоб його не було легко прочитати. */
(function (root) {
  'use strict';
  const E = root.PokerEngine;

  function equity(hole, board, opps, sims) {
    if (opps <= 0) return 1;
    const known = new Set(hole.concat(board).map(c => c.r + c.s));
    const rest = [];
    for (const s of E.SUITS) for (const r of E.RANKS) if (!known.has(r + s)) rest.push({ id: r + s, r, s });
    let win = 0;
    for (let t = 0; t < sims; t++) {
      // часткове тасування: беремо стільки карт, скільки треба
      const need = opps * 2 + (5 - board.length);
      for (let k = 0; k < need; k++) { const j = k + Math.floor(Math.random() * (rest.length - k)); const x = rest[k]; rest[k] = rest[j]; rest[j] = x; }
      const full = board.concat(rest.slice(opps * 2, need));
      const mine = E.evaluate(hole.concat(full)).score;
      let best = 0, ties = 0, lose = false;
      for (let o = 0; o < opps; o++) {
        const sc = E.evaluate([rest[o * 2], rest[o * 2 + 1]].concat(full)).score;
        if (sc > mine) { lose = true; break; }
        if (sc === mine) ties++;
        if (sc > best) best = sc;
      }
      if (!lose) win += ties ? 1 / (ties + 1) : 1;
    }
    return win / sims;
  }

  function decide(v) {
    const me = v.players[v.seat], c = v.can || {};
    if (!c.fold) return null;
    const hole = me.hole, board = v.board;
    const opps = v.players.filter((p, i) => i !== v.seat && p.inHand && !p.folded).length;
    const sims = Math.round(Math.max(120, 900 / (opps + 1)) * (root.PokerBot.scale || 1));
    const eq = equity(hole, board, opps, sims);
    const pot = v.pot, owe = c.owe || 0, bb = v.blinds.bb;
    const fair = 1 / (opps + 1);                 // «середній» шанс
    const strong = eq > Math.min(0.85, fair * 1.9 + 0.08);
    const good = eq > fair * 1.25;
    const mood = Math.random();
    const raiseTo = frac => {
      if (!c.raise) return null;
      let to = Math.max(c.minTo, v.curBet + Math.round((pot + owe) * frac / bb) * bb);
      if (to >= c.maxTo * 0.75) return { type: 'allin' };
      return { type: 'raise', to: Math.min(to, c.maxTo) };
    };
    if (owe === 0) {
      if (strong && mood < 0.85) return raiseTo(0.5 + Math.random() * 0.4) || { type: 'check' };
      if (good && mood < 0.35) return raiseTo(0.4 + Math.random() * 0.25) || { type: 'check' };
      if (!board.length && me.bet === v.curBet) return { type: 'check' };    // великий блайнд добирає
      if (mood < 0.07 && opps <= 2) return raiseTo(0.5) || { type: 'check' };   // блеф
      return { type: 'check' };
    }
    const odds = owe / (pot + owe);
    const allinCall = c.call >= me.chips;
    if (strong && mood < 0.6 && !allinCall) return raiseTo(0.6 + Math.random() * 0.5) || { type: 'call' };
    if (eq >= odds * (allinCall ? 1.25 : 1.0) || (owe <= bb && eq > fair * 0.7)) return { type: 'call' };
    if (mood < 0.05 && owe <= pot * 0.3 && !allinCall) return { type: 'call' };   // інколи «подивитися»
    return { type: 'fold' };
  }

  root.PokerBot = { decide, equity };
})(typeof window !== 'undefined' ? window : globalThis);

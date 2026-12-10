/* «Блек Джек» — бот: ставить 3–10 % фішок і грає за базовою стратегією (6 колод, дилер стоїть на м’яких 17,
 * подвоєння після розділення, пізня здача). Так само ходить за гравця, що відключився. */
(function (root) {
  'use strict';
  const E = root.BJEngine;

  function bet(v) {
    const p = v.players[v.seat];
    if (!p || p.chips < E.MIN_BET) return 0;
    const k = 0.03 + Math.random() * 0.07;
    let a = Math.round(p.chips * k / 5) * 5;
    if (Math.random() < 0.15) a *= 2;   // інколи ризикує
    a = Math.max(E.MIN_BET, Math.min(p.chips, a, 1000));
    return a - a % 5 >= E.MIN_BET ? a - a % 5 : Math.min(p.chips, E.MIN_BET);
  }

  // d — вартість відкритої карти дилера (2..11)
  function strategy(cards, d, can) {
    const { total, soft } = E.handValue(cards);
    const two = cards.length === 2;
    const dbl = alt => can.double ? 'double' : alt;
    // пари
    if (two && can.split && E.cardVal(cards[0].r) === E.cardVal(cards[1].r)) {
      const x = E.cardVal(cards[0].r);
      const sp = x === 11 || x === 8
        || (x === 9 && d !== 7 && d < 10)
        || (x === 7 && d <= 7) || (x === 6 && d <= 6) || (x === 4 && (d === 5 || d === 6))
        || ((x === 2 || x === 3) && d <= 7);
      if (sp) return 'split';
    }
    // здатися
    if (two && can.surrender && !soft) {
      if (total === 16 && d >= 9) return 'surrender';
      if (total === 15 && d === 10) return 'surrender';
    }
    if (soft) {
      if (total >= 20) return 'stand';
      if (total === 19) return d === 6 ? dbl('stand') : 'stand';
      if (total === 18) return d <= 6 ? dbl('stand') : d <= 8 ? 'stand' : 'hit';
      if (total === 17) return d >= 3 && d <= 6 ? dbl('hit') : 'hit';
      if (total >= 15) return d >= 4 && d <= 6 ? dbl('hit') : 'hit';
      return d >= 5 && d <= 6 ? dbl('hit') : 'hit';
    }
    if (total >= 17) return 'stand';
    if (total >= 13) return d <= 6 ? 'stand' : 'hit';
    if (total === 12) return d >= 4 && d <= 6 ? 'stand' : 'hit';
    if (total === 11) return d <= 10 ? dbl('hit') : 'hit';
    if (total === 10) return d <= 9 ? dbl('hit') : 'hit';
    if (total === 9) return d >= 3 && d <= 6 ? dbl('hit') : 'hit';
    return 'hit';
  }

  function decide(v) {
    const p = v.players[v.seat];
    if (v.can && v.can.bet) return { type: 'bet', amount: bet(v) };
    if (!p || v.phase !== 'play' || v.turn !== v.seat) return null;
    const h = p.hands[v.hand], up = v.dealer.cards[0];
    if (!h || !up) return { type: 'stand' };
    return { type: strategy(h.cards, E.cardVal(up.r), v.can || {}) };
  }

  root.BJBot = { decide, bet, strategy };
})(typeof window !== 'undefined' ? window : globalThis);

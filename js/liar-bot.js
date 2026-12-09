/* «Брехун» — бот. Бачить лише свій view: свої карти, скільки поклав попередній, скільки в кого пострілів. */
(function (root) {
  'use strict';
  const L = root.LiarEngine || require('./liar-engine.js');

  function decide(v) {
    if (v.phase !== 'play' || v.turn !== v.seat) return null;
    const hand = v.hand, table = v.table;
    const truthy = hand.filter(c => L.isTrue(c, table));
    const real = truthy.filter(c => c.r !== 'X'), jokers = truthy.filter(c => c.r === 'X');
    const fake = hand.filter(c => !L.isTrue(c, table));
    if (v.mustCall || !v.canPlay) return v.canCall ? { type: 'call' } : null;

    // ---- перевіряти попереднього? ----
    if (v.canCall && v.last) {
      const n = v.last.n;
      const totalTrue = v.comp[table] + v.comp.X;   // скільки «чесних» карт у цій роздачі
      const unknownTrue = totalTrue - truthy.length; // скільки «чесних» карт може бути в інших
      if (n > unknownTrue) return { type: 'call' };  // точно бреше
      // шанс брехні: чим більше поклав і чим більше «чесних» у мене — тим підозріліше
      let p = 0.18 + 0.14 * (n - 1) + 0.35 * (truthy.length / Math.max(1, totalTrue));
      if (!truthy.length) p += 0.2;                  // самому доведеться брехати — краще перевірити
      if (v.players[v.last.seat].count === 0) p += 0.12;   // скинув останні карти — підозріло
      const me = v.players[v.seat], him = v.players[v.last.seat];
      p += 0.04 * (him.shots - me.shots);            // хто ближче до смерті, той обережніше
      if (Math.random() < Math.min(0.85, p)) return { type: 'call' };
    }

    // ---- кладемо ----
    let cards;
    if (real.length) {
      const k = Math.min(real.length, 3, Math.random() < 0.55 ? 1 : 2 + (Math.random() < 0.3 ? 1 : 0));
      cards = real.slice(0, k);
      // іноді домішує одну фальшиву (блеф), якщо вона є
      if (cards.length < 3 && fake.length && Math.random() < 0.15) cards.push(fake[0]);
    } else if (jokers.length && (!fake.length || Math.random() < 0.6)) {
      cards = jokers.slice(0, 1);
    } else {
      // нема чесних — блефуємо 1 (рідко 2) картами
      cards = fake.slice(0, fake.length > 1 && Math.random() < 0.2 ? 2 : 1);
    }
    if (!cards.length) cards = [hand[0]];
    return { type: 'play', cards: cards.map(c => c.id) };
  }

  const LiarBot = { decide };
  if (typeof module !== 'undefined' && module.exports) module.exports = LiarBot;
  else root.LiarBot = LiarBot;
})(typeof window !== 'undefined' ? window : globalThis);

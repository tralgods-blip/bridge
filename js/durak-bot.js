/* «Дурень» — бот. Бачить лише свій view: свої карти, стіл, козир, скільки в кого карт і скільки в прикупі. */
(function (root) {
  'use strict';
  const E = root.DurakEngine || require('./durak-engine.js');
  const RV = E.RV;

  function decide(v) {
    const can = v.can;
    if (!can || v.phase !== 'play' || !v.bout) return null;
    const trump = v.trump, b = v.bout;
    const byId = id => v.hand.find(c => c.id === id);
    const cost = c => RV[c.r] + (c.s === trump ? 20 : 0);
    const cheap = ids => ids.map(byId).filter(Boolean).sort((a, c) => cost(a) - cost(c));
    const late = v.talon <= 2;   // прикуп майже скінчився — граємо «на вихід»

    // ---- відкрити відбій: найменша не козирна (у кінці — що завгодно найменше) ----
    if (can.open) {
      const h = v.hand.slice().sort((a, c) => cost(a) - cost(c));
      // пара однакових дрібних — відкриємо однією, другу підкинемо
      return { type: 'attack', card: h[0].id };
    }

    // ---- відбиваємось ----
    if (b.def === v.seat && (can.take || Object.keys(can.beat).length)) {
      // показати козир — безкоштовно
      if (can.showIds.length) return { type: 'show', card: can.showIds[0] };
      const tr = cheap(can.transferIds);
      const beatAll = (() => { const u = new Set(); return b.table.every((p, k) => { if (p.d) return true; const c = v.hand.find(x => !u.has(x.id) && can.beat[x.id] && can.beat[x.id].includes(k)); if (c) u.add(c.id); return !!c; }); })();
      // переводимо дрібною не козирною; коли прикуп порожній — лише якщо відбитися нічим (інакше карти ходять по колу)
      if (tr.length && tr[0].s !== trump && RV[tr[0].r] <= 12 && (v.talon > 0 || !beatAll)) return { type: 'transfer', card: tr[0].id };
      // план: кожну непобиту (найстаршу першою) — найдешевшою картою, що б'є
      const open = b.table.map((p, k) => ({ p, k })).filter(x => !x.p.d).sort((x, y) => cost(y.p.a) - cost(x.p.a));
      const used = new Set(), plan = [];
      for (const { p, k } of open) {
        const opts = v.hand.filter(c => !used.has(c.id) && can.beat[c.id] && can.beat[c.id].includes(k)).sort((a, c) => cost(a) - cost(c));
        if (!opts.length) { plan.length = 0; break; }
        used.add(opts[0].id); plan.push({ k, c: opts[0] });
      }
      if (!plan.length) return can.take ? { type: 'take' } : null;
      // на початку не віддаємо старших козирів за дрібноту — краще взяти
      const pricey = plan.filter(x => x.c.s === trump && RV[x.c.r] >= 13).length;
      const tableCost = open.reduce((s, x) => s + (x.p.a.s === trump ? 0 : 15 - RV[x.p.a.r]), 0);
      if (!late && pricey && v.talon > 8 && tableCost > 6 && can.take && v.hand.length < 9) return { type: 'take' };
      return { type: 'beat', idx: plan[0].k, card: plan[0].c.id };
    }

    // ---- підкидаємо ----
    if (can.throwIds.length) {
      const c = cheap(can.throwIds)[0];
      const taking = b.taking;
      const okRank = taking ? RV[c.r] <= 10 : RV[c.r] <= 11;
      if (c.s !== trump && (okRank || late)) return { type: 'attack', card: c.id };
      if (c.s === trump && late && v.talon === 0 && v.hand.length <= 2) return { type: 'attack', card: c.id };
    }
    if (can.pass) return { type: 'pass' };
    return null;
  }

  const DurakBot = { decide };
  if (typeof module !== 'undefined' && module.exports) module.exports = DurakBot;
  else root.DurakBot = DurakBot;
})(typeof window !== 'undefined' ? window : globalThis);

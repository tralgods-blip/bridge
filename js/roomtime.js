/* Коли кімнату створено і коли в ній востаннє грали — для списку кімнат на головному екрані кожної гри.
   Зберігається окремо від стану гри: localStorage 'roomtimes.v1' = { "<гра>:<код>": { c: створено, p: востаннє зіграно } }. */
(function () {
  const LS = 'roomtimes.v1', MAX = 60;
  const load = () => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } };
  const fmt = t => {
    const d = new Date(t), p = n => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  window.RoomTime = {
    // викликати при створенні/вході (played = false) і під час гри (played = true)
    touch(game, code, played) {
      if (!code) return;
      const all = load(), k = game + ':' + code, now = Date.now(), r = all[k] || {};
      if (r.c && (!played || now - (r.p || 0) < 20000)) return;   // «зіграно» оновлюємо не частіше, ніж раз на 20 с
      if (!r.c) r.c = now;
      if (played) r.p = now;
      all[k] = r;
      const keys = Object.keys(all);
      if (keys.length > MAX) keys.sort((a, b) => (all[a].p || all[a].c) - (all[b].p || all[b].c)).slice(0, keys.length - MAX).forEach(x => delete all[x]);
      try { localStorage.setItem(LS, JSON.stringify(all)); } catch (e) { /* */ }
    },
    // два рядки під номером кімнати; fallback — старий час збереження, якщо кімната з'явилась до цього модуля
    html(game, code, fallback) {
      const r = load()[game + ':' + code] || {}, c = r.c || fallback, p = r.p || (r.c ? 0 : fallback);
      return `<span class="rr-times">створення: ${c ? fmt(c) : '—'}<br>востаннє зіграно: ${p ? fmt(p) : 'ще не грали'}</span>`;
    },
  };
})();

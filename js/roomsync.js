/* Список кімнат акаунта — однаковий на всіх пристроях (база акаунтів, POST /rooms).
 * Хост відправляє стан гри (не частіше, ніж раз на 90 с, і при виході), гравець — лише код кімнати.
 * Без входу або без сервера (локальні тести) нічого не робить, і ігри працюють, як раніше, з localStorage. */
(function () {
  'use strict';
  const LS = 'roomsync.v1', GAP = 90000;
  const on = () => window.Account && Account.ok && Account.server;
  const cacheKey = g => Account.login + ':' + g;
  const load = () => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; } };
  const store = (g, rooms) => { const all = load(); all[cacheKey(g)] = rooms; try { localStorage.setItem(LS, JSON.stringify(all)); } catch (e) { /* */ } };
  const last = {}, pend = {};
  let broken = false;   // сервер ще не знає /rooms — мовчки вимикаємось

  // запити однієї гри — по черзі: сервер читає список і записує його назад, два одночасні затерли б один одного
  const queue = {};
  function call(g, extra, keepalive) {
    if (keepalive) return call1(g, extra, true);
    const p = (queue[g] || Promise.resolve()).then(() => call1(g, extra));
    queue[g] = p.catch(() => null);
    return p;
  }
  function call1(g, extra, keepalive) {
    if (!on() || broken) return Promise.resolve(null);
    const body = { login: Account.login, key: Account.key, game: g, ...extra };
    const done = r => {
      if (r && r.ok && Array.isArray(r.rooms)) { store(g, r.rooms); return r.rooms; }
      if (r && (r.err === 'bad' || r.err === 'config')) broken = true;
      return null;
    };
    const json = JSON.stringify(body);
    // сторінку закривають — keepalive (до 64 КБ), інакше запит обірветься
    if (keepalive && json.length < 60000) {
      try { return fetch(Account.apiUrl + '/rooms', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: json }).then(x => x.json()).then(done, () => null); } catch (e) { /* */ }
    }
    return Account.api('/rooms', body).then(done);
  }
  function send(k, keepalive) {
    const p = pend[k]; if (!p) return;
    delete pend[k]; clearTimeout(p.t);
    last[k] = Date.now();
    call(p.g, { put: { code: p.code, role: p.role, ts: (p.role === 'host' && p.data.ts) || Date.now(), data: p.data }, demote: p.demote }, keepalive);
  }

  window.RoomSync = {
    // кімнати з сервера (з кешу; pull оновлює)
    list(g) { return on() ? (load()[cacheKey(g)] || []) : []; },
    pull(g, cb) { call(g, {}).then(r => { if (r && cb) cb(r); }); },
    // звірити кімнати цього пристрою з сервером: locals = [{code, role, data}].
    // Була на сервері, а тепер нема — видалили на іншому пристрої → onRemove(code). Ще не бувала — відправити (старі кімнати до синхронізації).
    reconcile(g, locals, onRemove) {
      if (!on() || broken) return;
      const all = load(), sk = 'seen:' + cacheKey(g), seen = new Set(all[sk] || []), remote = new Set(RoomSync.list(g).map(x => x.code));
      locals.filter(Boolean).forEach(l => {
        if (remote.has(l.code)) seen.add(l.code);
        else if (seen.has(l.code)) { seen.delete(l.code); onRemove(l.code); }
        else { seen.add(l.code); RoomSync.push(g, l.code, l.role, l.data, { now: true }); }
      });
      remote.forEach(c => seen.add(c));
      const a2 = load(); a2[sk] = [...seen].slice(-60);
      try { localStorage.setItem(LS, JSON.stringify(a2)); } catch (e) { /* */ }
    },
    // запам'ятати кімнату: role 'host' + data = стан гри, або 'client' + {name}
    push(g, code, role, data, opts) {
      if (!on() || !code) return;
      const k = g + ':' + code, o = opts || {};
      pend[k] = { g, code, role, data: data || {}, demote: !!o.demote, t: pend[k] && pend[k].t };
      const wait = o.now ? 0 : Math.max(0, (last[k] || 0) + GAP - Date.now());
      clearTimeout(pend[k].t);
      if (!wait) send(k); else pend[k].t = setTimeout(() => send(k), wait);
    },
    flush(keepalive) { Object.keys(pend).forEach(k => send(k, keepalive)); },
    drop(g, code) {
      if (!on() || !code) return;
      delete pend[g + ':' + code];
      store(g, RoomSync.list(g).filter(x => x.code !== code));
      { const all = load(), sk = 'seen:' + cacheKey(g); if (all[sk]) { all[sk] = all[sk].filter(x => x !== code); try { localStorage.setItem(LS, JSON.stringify(all)); } catch (e) { /* */ } } }
      call(g, { del: code });
    },
    // рядки для списку «Продовжити» з кімнат інших пристроїв; skip — коди, що вже є в списку цього пристрою
    rows(g, skip, act) {
      return RoomSync.list(g).filter(r => !skip.includes(r.code) && (r.role === 'client' || (r.data && r.data.code))).map(r => ({
        code: r.code, ts: r.ts, remote: true,
        text: (r.role === 'host' ? `<b>Відкрити кімнату</b> ${r.code}${r.data.game && r.data.game.phase !== 'matchOver' ? ' <span class="muted">(є незакінчена гра)</span>' : ''}`
          : `<b>Повернутися</b> в кімнату ${r.code}`) + ' <span class="rr-dev" title="Ця кімната з іншого вашого пристрою">📱💻</span>' + RoomTime.html(g, r.code, r.ts),
        go: () => r.role === 'host' ? act.host(r.data) : act.client(r.code, r.data && r.data.name),
        del: () => RoomSync.drop(g, r.code),
      }));
    },
    // кімната-хост з іншого пристрою свіжіша за локальну копію — повернути її
    fresher(g, code, localTs) {
      const r = RoomSync.list(g).find(x => x.code === code && x.role === 'host' && x.data && x.data.code);
      return r && (r.data.ts || r.ts) > (localTs || 0) + 1000 ? r.data : null;
    },
    hasHost(g, code) { return RoomSync.list(g).some(x => x.code === code && x.role === 'host' && x.data && x.data.code); },
  };
  addEventListener('pagehide', () => RoomSync.flush(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') RoomSync.flush(true); });
})();

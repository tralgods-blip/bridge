/* Інтерфейс + логіка хоста/гравця.
 * Хост тримає справжній стан гри (Engine) у своєму браузері, керує ботами
 * і кожному гравцю надсилає лише його «вигляд» (Engine.view). */
(function () {
  'use strict';
  const E = window.Engine, Bot = window.Bot, Net = window.Net;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'bridge.host.v1', LS_CLIENT = 'bridge.client.v1', LS_NAME = 'bridge.name', LS_ROOMS = 'bridge.rooms.v1';
  const BOT_NAMES = ['Остап', 'Марта', 'Тарас', 'Ліна', 'Богдан', 'Ярина', 'Назар', 'Олеся', 'Степан', 'Зоряна', 'Данило', 'Соломія', 'Мирон'];

  // спільний стан сторінки
  const App = { role: null, code: null, lobby: null, view: null, sel: [], client: null, netState: '', phaseKey: '' };
  // стан хоста
  const H = { net: null, seats: [], game: null, limit: 200, botTimer: null, reopenTimer: null, tries: 0, fresh: false };

  // ---------- дрібниці ----------
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const isRed = s => s === 'D' || s === 'H';
  function loadJSON(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 2800);
  }

  function show(id) { ['start', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id)); document.body.classList.toggle('in-game', id === 'game'); }

  // В, Д, К, Т — зображення стандартної колоди (English pattern, Dmitry Fomin, CC0, Wikimedia Commons).
  // Поверх латинських індексів у кутках кладемо українські (В, Д, К, Т), щоб усі карти читались однаково.
  const FACE = { J: 1, Q: 1, K: 1, A: 1 };
  // ніки: свій — червоний у рамці, інші — кожен свого кольору (однаково в усіх гравців: за номером місця)
  const NICK_COLORS = ['#7fd3ff', '#ffd166', '#c39bff', '#7ef29d', '#ff9ff3', '#ffb86b',
    '#6ee7e7', '#d4f07a', '#a0c4ff', '#f7a6c8', '#9be7c4', '#e6c07b'];
  function nickSpan(v, i, nameHtml) {
    if (i == null || i < 0) return `<b>${nameHtml}</b>`;
    if (v.seat >= 0 && i === v.seat) return `<b class="me-nick">${nameHtml}</b>`;
    return `<b class="nick" style="color:${NICK_COLORS[i % NICK_COLORS.length]}">${nameHtml}</b>`;
  }

  const FX_LABEL = { 6: '6', 7: '7', 8: '8', 9: '9', 10: '10', J: 'В', Q: 'Д', K: 'К', A: 'Т' };
  const SUIT_ORDER_UI = ['H', 'D', 'S', 'C'];
  const suitsLabel = suits => suits.length === 4 ? '' : suits.split('').map(c => `<span class="fx-s${isRed(c) ? ' red' : ''}">${E.SUIT_SYM[c]}</span>`).join('');
  const fxCard = (k, suits, extra) => cardHTML({ r: k, s: suits[0] || 'H', id: 'fx-' + k + suits }, 'rcard' + (extra ? ' ' + extra : ''));
  const fxName = (k, g) => FX_LABEL[k] + (g.suits.length === 4 ? '' : ' ' + suitsLabel(g.suits));
  function fxText(k, f, split) {
    const parts = [];
    if (k === 'J') parts.push('кладеться на будь-яку карту');
    if (f.cover) parts.push('мусиш сам її накрити — тією ж мастю, таким самим номіналом або валетом; нема — береш з колоди, доки не накриєш');
    if (f.suit) parts.push('замовляєш масть — наступний мусить кинути її (або валета)');
    if (f.rev) parts.push('хід розвертається в інший бік (дві разом — напрямок не змінюється)');
    if (f.take || f.skip) {
      parts.push('наступний ' + [f.take ? `бере ${f.take} ${E.cardsWord(f.take)}` : '', f.skip ? 'пропускає хід' : ''].filter(Boolean).join(' і '));
      parts.push(f.multi === 'spread' ? 'кілька таких — по одній наступним гравцям по черзі'
        : f.multi === 'choose' ? 'кілька таких — на вибір: одному за всі або по черзі кільком'
        : f.take ? 'кілька таких — один гравець бере за кожну' : 'кілька таких — один пропуск');
      if (split) parts.push('діє, лише коли ця карта лежить зверху');
    }
    if (!parts.length) return 'Без ефекту.';
    const t = parts.join('; ');
    return t[0].toUpperCase() + t.slice(1) + '.';
  }
  const fxRows = fx => E.FX_KEYS.flatMap(k => fx[k].map(g =>
    `<tr><td class="rk">${fxCard(k, g.suits)}<div class="fx-suits">${suitsLabel(g.suits)}</div></td><td>${fxText(k, g, fx[k].length > 1)}</td></tr>`)).join('');
  const ptsRows = fx => E.FX_KEYS.flatMap(k => fx[k].map(g =>
    `<tr><td>${fxCard(k, g.suits)} ${fxName(k, g)}</td><td>${g.pts}</td></tr>`)).join('');
  // що робить карта — коротко, значками-чипами
  const MULTI_TXT = { one: 'кілька — одному за всі', spread: 'кілька — по черзі', choose: 'кілька — на вибір' };
  function fxChips(g) {
    const c = [];
    if (g.take) c.push(`<span class="fxc take">+${g.take} ${E.cardsWord(g.take)}</span>`);
    if (g.skip) c.push('<span class="fxc skip">⏭ пропуск ходу</span>');
    if (g.rev) c.push('<span class="fxc rev">⇄ розворот</span>');
    if (g.cover) c.push('<span class="fxc cover">накриваєш сам</span>');
    if (g.suit) c.push('<span class="fxc suit">замовляєш масть</span>');
    if (g.skip) c.push(`<span class="fxc multi">${MULTI_TXT[g.multi] || ''}</span>`);
    return c.join('') || '<span class="fxc none">без ефекту</span>';
  }
  function fxModalHTML(fx, editable) {
    const dis = editable ? '' : ' disabled';
    const items = E.FX_KEYS.flatMap(k => fx[k].map((g, gi) => `
      <div class="fx-item${editable ? ' edit' : ''}"${editable ? ` data-fxedit="${k}" data-gi="${gi}" role="button" tabindex="0"` : ''}>
        <div class="fx-c">${fxCard(k, g.suits)}<div class="fx-suits">${suitsLabel(g.suits)}</div></div>
        <div class="fx-chips">${fxChips(g)}</div>
        <label class="fx-ptsbox" title="Очки за карту в руці наприкінці роздачі"><input class="fx-pts" type="text" inputmode="numeric" maxlength="3" value="${g.pts}" data-k="${k}" data-gi="${gi}" data-f="pts"${dis}><span>оч</span></label>
        ${editable ? '<span class="fx-go">›</span>' : ''}
      </div>`)).join('');
    return `<h2>Штрафи карт</h2>
      <p class="muted small">${editable ? 'Натисніть на карту, щоб змінити, що вона робить і для яких мастей. Праворуч — очки за карту в руці наприкінці роздачі. Змінювати можна до початку гри.' : H.game || App.view ? 'Діють у цій грі.' : 'Змінює хост у лобі.'}</p>
      <div class="fx-list">${items}</div>
      <p class="muted small">Валет завжди кладеться на будь-яку карту. Якщо номінал розділено за мастями, штраф дає верхня карта.</p>
      ${editable ? '<div class="row"><button class="btn" data-fx-reset>Стандарт</button></div>' : ''}`;
  }
  // вікно однієї карти — окремим шаром поверх усього (у .modal є backdrop-filter, fixed усередині не працює)
  function renderFxSheet() {
    let root = document.getElementById('fx-sheet-root');
    const e = App.fxEdit;
    if (!e || App.role !== 'host' || H.game || $('#modal-info').classList.contains('hidden')) { App.fxEdit = null; if (root) root.remove(); return; }
    if (!root) { root = document.createElement('div'); root.id = 'fx-sheet-root'; document.body.appendChild(root); root.addEventListener('click', fxSheetClick); }
    root.innerHTML = fxSheetHTML(e);
  }
  function fxSheetClick(ev) {
    const fe = App.fxEdit;
    if (!fe) return;
    if (ev.target.classList.contains('fx-sheet-bg') || ev.target.closest('button[data-fe-cancel]')) { App.fxEdit = null; renderFxSheet(); return; }
    const t = ev.target.closest('[data-fe],[data-fe-n],[data-fe-multi],[data-fe-s],[data-fe-ok]');
    if (!t) return;
    const g = fe.g;
    if (t.hasAttribute('data-fe')) {
      const f = t.dataset.fe;
      if (f === 'take') { if (g.take) { fe.lastTake = g.take; g.take = 0; } else g.take = fe.lastTake || 1; }
      else { g[f] = !g[f]; if (f === 'cover' && g.cover) g.suit = false; if (f === 'suit' && g.suit) g.cover = false; }
    }
    if (t.dataset.feN) g.take = Math.max(1, Math.min(8, g.take + +t.dataset.feN));
    if (t.dataset.feMulti) g.multi = t.dataset.feMulti;
    if (t.dataset.feS) { const c = t.dataset.feS; fe.sel = fe.sel.includes(c) ? (fe.sel.length > 1 ? fe.sel.filter(x => x !== c) : fe.sel) : fe.sel.concat(c); }
    if (t.hasAttribute('data-fe-ok')) {
      App.fxEdit = null;
      const cur = H.fx[fe.k][fe.gi].suits;
      // спершу масті (невибрані лишаються окремим рядком зі старими налаштуваннями), потім дія — лише для вибраних
      if (fe.sel.length !== cur.length || fe.sel.some(c => !cur.includes(c))) hostSetSuits(fe.k, fe.gi, fe.sel);
      hostSetFx(fe.k, fe.gi, { ...g, multi: g.skip ? g.multi : 'one' });   // без пропуску кілька карт — завжди одному за всі
      openInfo('fx');
    }
    renderFxSheet();
  }
  // вікно однієї карти: масті + що робить
  function fxSheetHTML(e) {
    const g = e.g;
    const tog = (f, title, sub) => `<button class="fe-tog${g[f] ? ' on' : ''}" data-fe="${f}"><span class="fe-box"></span><span class="fe-t"><b>${title}</b><small>${sub}</small></span></button>`;
    return `<div class="fx-sheet-bg" data-fe-cancel><div class="fx-sheet" role="dialog">
        <div class="fe-head">${fxCard(e.k, e.sel.join('') || 'H')}<div><div class="fe-title">Карта ${FX_LABEL[e.k]}</div><div class="muted small">Що вона робить, коли її кидають</div></div>
          <button class="btn small close" data-fe-cancel>✕</button></div>
        <div class="fe-sec">Масті</div>
        <div class="sp-suits">${SUIT_ORDER_UI.map(c => `<button class="sp-s${e.sel.includes(c) ? ' on' : ''}${isRed(c) ? ' red' : ''}" data-fe-s="${c}">${E.SUIT_SYM[c]}</button>`).join('')}</div>
        <div class="muted small">${e.sel.length < 4 ? 'Невибрані масті стануть окремим рядком зі своїми налаштуваннями.' : 'Діє для всіх мастей.'}</div>
        <div class="fe-sec">Дія</div>
        ${tog('skip', 'Пропуск ходу', 'наступний гравець пропускає хід')}
        ${g.skip ? `<div class="fe-sub col"><span>Якщо кинули кілька таких</span>
          <div class="fe-seg">${[['one', 'Одному за всі'], ['spread', 'По черзі'], ['choose', 'На вибір']].map(([v, t]) =>
            `<button class="${g.multi === v ? 'on' : ''}" data-fe-multi="${v}">${t}</button>`).join('')}</div>
          <small class="muted">${g.multi === 'spread' ? 'кожна карта б’є наступного гравця по черзі' : g.multi === 'choose' ? 'вирішує той, хто кинув' : 'наступний отримує за кожну карту'}</small></div>` : ''}
        ${tog('rev', 'Розворот', 'хід іде в інший бік')}
        ${tog('cover', 'Накриваєш сам', 'після неї треба ще раз походити на неї')}
        ${tog('suit', 'Замовляєш масть', 'наступний кидає замовлену масть або валета')}
        ${tog('take', 'Береш карти', 'наступний бере карти з колоди')}
        ${g.take ? `<div class="fe-sub"><span>Скільки карт</span>
          <div class="fe-step"><button class="btn small" data-fe-n="-1">−</button><b>${g.take}</b><button class="btn small" data-fe-n="1">+</button></div></div>` : ''}
        <div class="row fe-btns"><button class="btn" data-fe-cancel>Скасувати</button><button class="btn primary" data-fe-ok>Готово</button></div>
      </div></div>`;
  }
  // хост: змінити одне поле групи / масті групи
  function hostSetFx(k, gi, patch) {
    const groups = H.fx[k].map(g => ({ ...g }));
    Object.assign(groups[gi], patch);
    H.fx = E.normFx({ ...H.fx, [k]: groups });
    hostChanged();
  }
  function hostSetSuits(k, gi, sel) {
    const want = SUIT_ORDER_UI.filter(c => sel.includes(c)).join('');
    if (!want) return;
    const groups = H.fx[k].map(g => ({ ...g }));
    const cur = groups[gi], removed = cur.suits.split('').filter(c => !want.includes(c)).join('');
    groups.forEach((g, ix) => { if (ix !== gi) g.suits = g.suits.split('').filter(c => !want.includes(c)).join(''); });
    cur.suits = want;
    if (removed) groups.splice(gi + 1, 0, { ...cur, suits: removed });   // невибрані — окремим рядком
    H.fx = E.normFx({ ...H.fx, [k]: groups.filter(g => g.suits) });
    hostChanged();
  }

  function cardEl(c, extra) {
    const d = document.createElement('div');
    const face = !!FACE[c.r];
    d.className = 'card' + (isRed(c.s) ? ' red' : '') + (face ? ' pic' : '') + (extra ? ' ' + extra : '');
    const r = E.RANK_SHORT[c.r], s = E.SUIT_SYM[c.s];
    const own = !face || c.r === 'A';   // власні кутові підписи: для цифр і туза
    d.innerHTML = (face ? `<img class="c-img" src="img/cards/${c.r}${c.s}.png" alt="" draggable="false">` : `<span class="c-mid">${s}</span>`)
      + (own ? `<span class="c-tl">${r}<br>${s}</span><span class="c-br">${r}<br>${s}</span>` : '');
    d.dataset.id = c.id;
    return d;
  }
  const cardHTML = (c, extra) => cardEl(c, extra).outerHTML;
  const suitHTML = s => `<span style="color:${isRed(s) ? '#e53935' : 'inherit'}">${E.SUIT_SYM[s]}</span>`;

  // ---------- старт ----------
  function initStart() {
    $('#in-name').value = localStorage.getItem(LS_NAME) || '';
    const room = Net.normCode(new URLSearchParams(location.search).get('room'));
    if (room) $('#in-code').value = room;
    renderResume();

    $('#btn-create').onclick = () => { const n = needName(() => $('#btn-create').click()); if (n) hostCreate(n); };
    $('#btn-join').onclick = () => {
      const n = needName(() => $('#btn-join').click());
      if (!n) return;
      const code = Net.normCode($('#in-code').value);
      if (code.length < 4) { toast('Введіть код кімнати'); $('#in-code').focus(); return; }
      clientJoin(code, n);
    };
    $('#in-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });
  }

  // без входу — спершу вікно входу, після нього дія продовжиться сама
  function needLogin(after) {
    if (Account.ok) return true;
    Account.open(after);
    return false;
  }
  function needName(after) {
    if (!needLogin(after)) return null;
    const n = cleanName($('#in-name').value) || cleanName(Account.name);
    if (!n) { toast("Вкажіть ім'я в грі у вікні акаунта"); Account.open(after); return null; }
    localStorage.setItem(LS_NAME, n);
    return n;
  }

  // ---------- акаунт (js/account.js): кнопка вгорі праворуч і вікно — спільні для всіх ігор ----------
  Account.isBusy = () => !!App.role;
  Account.onChange.push(() => { if (!$('#in-name').value.trim() && Account.ok) $('#in-name').value = cleanName(Account.login); });

  // ---------- останні кімнати (кілька, щоб тест чи нова гра не стирали попередню) ----------
  const ROOMS_MAX = 6;
  function loadRooms() {
    let rooms = loadJSON(LS_ROOMS);
    if (!Array.isArray(rooms)) {   // перехід зі старого формату (одна кімната хоста + одна гравця)
      rooms = [];
      const h = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT);
      if (h && h.code) rooms.push({ code: h.code, role: 'host', ts: h.ts || 0, state: h, round: h.game ? h.game.round : 0, players: (h.seats || []).map(x => ({ name: x.name, kind: x.kind })) });
      if (c && c.code && !rooms.some(r => r.code === c.code)) rooms.push({ code: c.code, role: 'client', name: c.name, token: c.token, ts: 1 });
    }
    return rooms;
  }
  function saveRooms(rooms) {
    rooms.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    // збережені (💾) лишаються завжди, решта — останні ROOMS_MAX
    let free = ROOMS_MAX;
    rooms = rooms.filter(r => r.saved || free-- > 0);
    try { localStorage.setItem(LS_ROOMS, JSON.stringify(rooms)); }
    catch (e) {   // переповнене сховище — лишаємо менше збережених ігор
      try { localStorage.setItem(LS_ROOMS, JSON.stringify(rooms.slice(0, 2))); } catch (e2) { /* ignore */ }
    }
  }
  function upsertRoom(code, patch) {
    if (!code) return;
    const rooms = loadRooms();
    const k = rooms.findIndex(r => r.code === code);
    const cur = k >= 0 ? rooms[k] : { code };
    let next = { ...cur, ...patch, code, ts: Date.now() };
    if (next.role === 'client') delete next.state;   // гравцем — гри хоста в нас більше нема
    if (k >= 0) rooms[k] = next; else rooms.push(next);
    saveRooms(rooms);
  }
  function removeRoom(code) {
    saveRooms(loadRooms().filter(r => r.code !== code));
    const h = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT);
    if (h && h.code === code) localStorage.removeItem(LS_HOST);
    if (c && c.code === code) localStorage.removeItem(LS_CLIENT);
  }
  const roomPlayers = list => (list || []).map(x => ({ name: x.name, kind: x.kind }));

  function showRoomPop(row, r) {
    hideRoomPop();
    const myName = r.role === 'host' ? ((r.players || []).find(x => x.kind === 'host') || {}).name : r.name;
    const list = (r.players || []).map(x =>
      `<li>${x.kind === 'bot' ? '🤖' : x.kind === 'host' ? '👑' : '👤'} ${esc(x.name)}${x.name === myName ? ' <span class="muted">(ви)</span>' : ''}</li>`).join('');
    const p = document.createElement('div');
    p.className = 'room-pop';
    p.innerHTML = `<div class="rp-h">Кімната ${esc(r.code)}${r.round ? ` · роздача ${r.round}` : ''}</div>`
      + (list ? `<ul>${list}</ul>` : '<div class="muted small">Хто в кімнаті — ще невідомо (з’явиться після підключення).</div>')
      + `<div class="muted small">${new Date(r.ts || 0).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>`;
    row.appendChild(p);
  }
  function hideRoomPop() { document.querySelectorAll('.room-pop').forEach(x => x.remove()); }

  // кімнати з інших пристроїв акаунта (js/roomsync.js) → у локальний список; свіжіша гра хоста замінює локальну копію
  function mergeRemote() {
    const remote = RoomSync.list('bridge');
    if (!remote.length) return;
    const rooms = loadRooms();
    let ch = false;
    remote.forEach(r => {
      const k = rooms.findIndex(x => x.code === r.code), loc = k >= 0 ? rooms[k] : null;
      if (r.role === 'host' && r.data && r.data.code) {
        const st = r.data;
        if (loc && loc.role === 'host' && ((loc.state && loc.state.ts) || 0) + 1000 >= (st.ts || r.ts)) return;
        const next = { ...(loc || {}), code: r.code, role: 'host', state: st, ts: Math.max(r.ts, (loc && loc.ts) || 0), round: st.game ? st.game.round : 0,
          players: roomPlayers(st.seats), saved: !!st.savedAt, savedAt: st.savedAt || 0 };
        if (k >= 0) rooms[k] = next; else rooms.push(next);
        ch = true;
      } else if (r.role === 'client' && !loc) { rooms.push({ code: r.code, role: 'client', name: r.data && r.data.name, ts: r.ts }); ch = true; }
    });
    if (ch) saveRooms(rooms);
  }
  function renderResume() {
    const box = $('#resume');
    box.innerHTML = '';
    mergeRemote();
    if (!App.syncAt || Date.now() - App.syncAt > 15000) {
      App.syncAt = Date.now();
      RoomSync.pull('bridge', () => {
        RoomSync.reconcile('bridge', loadRooms().map(r => ({ code: r.code, role: r.role, data: r.role === 'host' ? r.state : { name: r.name } })), code => removeRoom(code));
        if (!App.role) renderResume();
      });
    }
    const rooms = loadRooms().filter(r => r.role === 'client' || (r.state && r.state.code));
    for (const r of rooms) {
      const row = document.createElement('div');
      row.className = 'resume-row' + (r.saved ? ' saved' : '');
      const b = document.createElement('button');
      b.className = 'btn rr-main';
      b.innerHTML = (r.role === 'host' ? `<b>Продовжити як хост</b> — кімната ${esc(r.code)}` : `<b>Повернутися</b> в кімнату ${esc(r.code)}`)
        + (r.round ? ` <span class="muted">(роздача ${r.round})</span>` : '')
        + RoomTime.html('bridge', r.code, r.ts > 1 ? r.ts : 0)
        + (r.saved ? `<span class="rr-saved">💾 збережено ${new Date(r.savedAt || r.ts || 0).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>` : '');
      const x = document.createElement('button');
      x.className = 'btn rr-x';
      x.textContent = '✕';
      x.title = 'Видалити кімнату зі списку';
      x.onclick = () => { removeRoom(r.code); RoomSync.drop('bridge', r.code); renderResume(); };
      // хто в кімнаті: ПК — наведення, телефон — затиснути
      let pressT = 0, longShown = false;
      b.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') showRoomPop(row, r); });
      b.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideRoomPop(); });
      b.addEventListener('pointerdown', e => {
        if (e.pointerType === 'mouse') return;
        longShown = false;
        pressT = setTimeout(() => { longShown = true; showRoomPop(row, r); if (navigator.vibrate) navigator.vibrate(15); }, 450);
      });
      ['pointerup', 'pointercancel'].forEach(t => b.addEventListener(t, () => clearTimeout(pressT)));
      b.addEventListener('contextmenu', e => e.preventDefault());
      b.onclick = e => {
        if (longShown) { e.preventDefault(); longShown = false; return; }   // затиснули — лише показали, хто там
        hideRoomPop();
        if (!needLogin(() => b.click())) return;
        if (r.role === 'host') hostResume(r.state);
        else {
          localStorage.setItem(LS_CLIENT, JSON.stringify({ code: r.code, name: r.name, token: r.token }));
          clientJoin(r.code, cleanName($('#in-name').value) || r.name);
        }
      };
      row.append(b, x);
      box.append(row);
    }
    box.classList.toggle('hidden', !box.children.length);
  }
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.resume-row')) hideRoomPop(); });

  // =====================================================================
  //                               ХОСТ
  // =====================================================================
  const isBotSeat = s => s.kind === 'bot' || !!s.auto;
  // моє місце як хоста (після передачі хоста це вже не обов'язково 0)
  const meIdx = () => H.seats.findIndex(s => s.kind === 'host');

  H.specs = [];   // глядачі: прийшли під час гри, заходять замість бота після роздачі

  function hostCreate(name) {
    const prev = loadJSON(LS_HOST);
    App.code = Net.makeCode();
    H.seats = [{ token: Account.roomToken(App.code), name, kind: 'host', online: true, login: Account.login }];
    H.origHost = H.seats[0].token;
    H.game = null;
    H.paused = false; H.pausedLeft = null; H.savedAt = 0;
    H.limit = (prev && prev.limit) || 200;
    H.fx = E.normFx(prev && prev.fx);
    H.failover = false;
    hostOpen(true);
  }

  function hostResume(saved) {
    App.code = saved.code;
    H.limit = saved.limit || 200;
    H.fx = E.normFx(saved.fx);
    H.seats = saved.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    if (!saved.game) H.seats = H.seats.filter(s => s.kind !== 'human');
    const hs = H.seats[meIdx()];
    if (hs) { hs.name = cleanName($('#in-name').value) || hs.name; if (Account.ok) { hs.token = Account.roomToken(App.code); hs.login = Account.login; } }
    H.origHost = saved.origHost || (hs && hs.token);
    H.game = saved.game || null;
    H.savedAt = saved.savedAt || 0;
    // збережену гру відкриваємо на паузі — поки всі не повернуться
    H.paused = !!H.game;
    H.pausedLeft = saved.pausedLeft != null ? saved.pausedLeft : null;
    H.turnKey = H.paused && H.game ? H.game.round + ':' + (H.game.turnNo || 0) : null;
    H.cdUntil = 0;
    H.failover = false;
    hostOpen(false);
    // повернулись до гри — 5 секунд, щоб роздивитися стіл і свої карти, далі гра йде сама
    if (H.game && LIVE.includes(H.game.phase)) hostCountdown(5000);
    else H.paused = false;
  }

  function hostOpen(fresh) {
    App.role = 'host';
    App.backup = null;
    document.body.classList.add('is-host');
    H.fresh = fresh;
    H.tries = 0;
    App.netState = 'Підключення до сервера…';
    startHostPeer();
    hostChanged();
  }

  function startHostPeer() {
    clearTimeout(H.reopenTimer);
    H.reopenTimer = null;
    if (H.net) H.net.close();
    const reopen = (ms) => {
      if (H.reopenTimer || App.role !== 'host') return;
      H.reopenTimer = setTimeout(() => { H.reopenTimer = null; if (App.role === 'host') startHostPeer(); }, ms);
    };
    H.net = Net.host(App.code, {
      onOpen() { H.tries = 0; App.netState = 'Кімната відкрита — друзі можуть підключатися'; renderAll(); },
      onData: hostOnData,
      onClose: hostOnClose,
      onError(e) {
        if (e.type === 'unavailable-id') {
          if (H.fresh && !H.seats.some(s => s.kind === 'human')) {
            App.code = Net.makeCode();
            const hs = H.seats[meIdx()];
            if (hs) { hs.token = Account.roomToken(App.code); H.origHost = hs.token; }
            hostChanged();
            reopen(100);
            return;
          }
          H.tries++;
          // код довго зайнятий — схоже, гру вже веде інший гравець (тимчасовий хост): підключаємось до нього
          if (H.tries >= (H.failover ? 7 : 3)) { hostYield(); return; }
          App.netState = 'Код кімнати ще зайнятий попереднім підключенням — повторюю…';
          renderAll();
          reopen(Math.min(15000, 2500 * H.tries));
          return;
        }
        if (e.type === 'peer-unavailable') return;
        App.netState = 'Проблема з мережею (' + e.type + '), повторюю…';
        renderAll();
        reopen(4000);
      },
    });
  }

  function uniqName(name, exceptIdx) {
    let n = name, k = 2;
    while (H.seats.some((s, i) => i !== exceptIdx && s.name === n)) n = name.slice(0, 13) + ' ' + k++;
    return n;
  }

  function hostOnData(conn, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hello') {
      const token = String(d.token || '').slice(0, 64);
      const name = cleanName(d.name) || 'Гравець';
      const login = Account.normLogin(d.login);
      if (!token) return;
      // один логін — одна людина: інший акаунт з таким самим логіном у кімнату не пускаємо
      if (login && (H.seats.some(s => s.login === login && s.token !== token) || H.specs.some(x => x.login === login && x.token !== token))) {
        send(conn, { t: 'err', msg: `Логін «${login}» у цій кімнаті вже зайнятий іншим гравцем. Увійдіть під своїм логіном.`, fatal: true });
        setTimeout(() => conn.close(), 800);
        return;
      }
      // той самий акаунт з іншого пристрою (комп'ютер + телефон) — дзеркало свого місця, нікого не вибиваємо
      if (M().hello(conn, token, d.dev)) { hostChanged(); return; }
      const i = H.seats.findIndex(s => s.kind === 'human' && s.token === token);
      if (i >= 0) {
        const s = H.seats[i];
        if (s.conn && s.conn !== conn) try { s.conn.close(); } catch (e) { /* ignore */ }
        s.conn = conn;
        s.online = true;
        if (login) s.login = login;
        if (s.auto) toast(`${s.name} повернувся — місце знову за ним`);
        s.auto = false;
        if (!H.game) s.name = uniqName(name, i);
        hostChanged();
        // повернувся той, чия це гра (хост, що вилетів) — тимчасовий хост віддає йому гру назад
        if (token === H.origHost && meTok() !== H.origHost) {
          toast(`${s.name} повернувся — віддаю йому хост назад`, 4000);
          setTimeout(() => {
            const k = H.seats.findIndex(x => x.token === token);
            if (k >= 0 && App.role === 'host' && !H.moving) hostTransfer(k);
          }, 1500);
        }
        return;
      }
      if (H.game) {
        // гра вже йде — спершу дивиться, після роздачі заходить замість бота
        const sp = H.specs.find(x => x.token === token);
        if (sp) { if (sp.conn && sp.conn !== conn) try { sp.conn.close(); } catch (e) { /* ignore */ } sp.conn = conn; }
        else {
          if (H.specs.length >= 12) { send(conn, { t: 'err', msg: 'Забагато глядачів.', fatal: true }); setTimeout(() => conn.close(), 800); return; }
          H.specs.push({ token, name, conn, login });
          toast(`${name} дивиться гру — зайде замість бота після роздачі`, 4000);
        }
        hostChanged();
        return;
      }
      if (H.seats.length >= E.MAX_PLAYERS) {
        send(conn, { t: 'err', msg: 'Кімната заповнена (максимум 12).', fatal: true });
        setTimeout(() => conn.close(), 800);
        return;
      }
      const s = { token, name: uniqName(name), kind: 'human', conn, online: true, login, dev: d.dev };
      H.seats.push(s);
      toast(`${s.name} приєднується`);
      hostChanged();
      return;
    }
    let i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) i = M().seatOf(conn);
    if (i < 0) return;
    if (d.t === 'act') hostAct(i, d.a);
  }

  function hostOnClose(conn) {
    if (M().drop(conn)) return;
    const si = H.specs.findIndex(x => x.conn === conn);
    if (si >= 0) { H.specs.splice(si, 1); hostChanged(); return; }
    const i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) return;
    if (M().promote(i)) { hostChanged(); return; }   // лишився інший пристрій цього гравця
    const s = H.seats[i];
    s.conn = null;
    s.online = false;
    if (!H.game) { H.seats.splice(i, 1); toast(`${s.name} вийшов`); }
    else toast(`${s.name} відключився. Місце можна віддати боту — кнопка «Гравці».`, 4000);
    hostChanged();
  }

  function send(conn, d) { try { if (conn && conn.open) conn.send(d); } catch (e) { /* ignore */ } }
  const M = () => H.mirror || (H.mirror = Mirror(H, send));   // js/mirror.js: один акаунт на кількох пристроях

  function hostAct(i, a) {
    if (!H.game || H.moving) return;
    if (H.paused) {
      const msg = 'Гра на паузі — чекаємо, поки хост продовжить';
      if (H.seats[i].kind === 'host') toast(msg); else send(H.seats[i].conn, { t: 'err', msg });
      return;
    }
    const err = E.act(H.game, i, a);
    if (err) {
      if (H.seats[i].kind === 'host') toast(err);
      else send(H.seats[i].conn, { t: 'err', msg: err });
      return;
    }
    hostChanged();
  }

  // 2 хвилини на хід: новий хід — новий відлік; не встиг — Engine.timeoutTurn
  const LIVE = ['play', 'cover', 'suit', 'eight', 'bridge'];
  function syncTurnTimer() {
    const g = H.game;
    if (!g || H.moving || !LIVE.includes(g.phase)) { clearTimeout(H.turnTimer); H.turnKey = null; H.deadline = 0; return; }
    const key = g.round + ':' + (g.turnNo || 0);
    if (H.paused) {   // пауза: час ходу замерзає
      if (key !== H.turnKey) { H.turnKey = key; H.pausedLeft = E.TURN_MS; }
      else if (H.deadline) H.pausedLeft = Math.max(0, H.deadline - Date.now());
      if (H.pausedLeft == null) H.pausedLeft = E.TURN_MS;
      H.deadline = 0;
      clearTimeout(H.turnTimer);
      return;
    }
    let ms = E.TURN_MS;
    if (key === H.turnKey) {
      if (H.pausedLeft == null) return;
      ms = Math.max(3000, H.pausedLeft);   // зняли паузу — дограємо залишок часу
    }
    H.pausedLeft = null;
    H.turnKey = key;
    H.deadline = Date.now() + ms;
    clearTimeout(H.turnTimer);
    H.turnTimer = setTimeout(() => {
      if (!H.game || H.turnKey !== key || H.moving || H.paused) return;
      E.timeoutTurn(H.game);
      hostChanged();
    }, ms);
  }
  function hostCountdown(ms) {
    clearTimeout(H.cdTimer);
    H.paused = true;
    H.cdUntil = Date.now() + ms;
    hostChanged();
    H.cdTimer = setTimeout(() => {
      if (!H.cdUntil) return;
      H.cdUntil = 0;
      H.paused = false;
      hostChanged();
      if (App.infoKind === 'players' && !$('#modal-info').classList.contains('hidden')) openInfo('players');
    }, ms);
  }
  function hostTogglePause() {
    if (!H.game) return;
    if (H.cdUntil) { clearTimeout(H.cdTimer); H.cdUntil = 0; hostChanged(); }   // під час відліку — лишаємо паузу
    else if (H.paused) { $('#modal-info').classList.add('hidden'); hostCountdown(3000); return; }
    else { H.paused = true; toast('⏸ Гру поставлено на паузу'); hostChanged(); }
    if (App.infoKind === 'players') openInfo('players');
  }
  function hostSaveGame() {
    H.savedAt = Date.now();
    hostSave();
    hostChanged();
    toast('💾 Гру збережено — її видно синім на головному екрані', 3500);
    if (App.infoKind === 'players') openInfo('players');
  }

  // перший хід: накрити нічим — через 3 секунди хід переходить сам
  function syncAutoPass() {
    const g = H.game;
    const key = g && g.firstMove && g.phase === 'play' && !H.moving && !H.paused ? g.round + ':' + (g.turnNo || 0) : null;
    if (key === H.passKey) return;
    clearTimeout(H.passTimer);
    H.passKey = key;
    if (!key || !E.view(g, g.turn).canPass) return;
    H.passTimer = setTimeout(() => {
      if (!H.game || H.passKey !== key) return;
      if (!E.act(H.game, H.game.turn, { type: 'pass' })) hostChanged();
    }, 3000);
  }

  function hostChanged() {
    syncTurnTimer();
    syncAutoPass();
    if (H.game) {
      H.game.players.forEach((p, i) => {
        const s = H.seats[i];
        p.isBot = isBotSeat(s);
        p.online = s.kind !== 'human' || !!s.online;
      });
    }
    hostSave();
    hostBroadcast();
    scheduleBot();
    if ((App.infoKind === 'players' || App.infoKind === 'fx') && !$('#modal-info').classList.contains('hidden')) openInfo(App.infoKind);
  }

  function hostSave() {
    RoomTime.touch('bridge', App.code, !!H.game);
    const state = {
      code: App.code, limit: H.limit, fx: H.fx, game: H.game, ts: Date.now(),
      seats: H.seats.map(({ conn, ...s }) => s),
      paused: !!H.paused, pausedLeft: H.paused ? H.pausedLeft : null, savedAt: H.savedAt || 0, origHost: H.origHost || '',
    };
    try { localStorage.setItem(LS_HOST, JSON.stringify(state)); } catch (e) { /* переповнене сховище — не критично */ }
    upsertRoom(App.code, { role: 'host', state, round: H.game ? H.game.round : 0, players: roomPlayers(H.seats), saved: !!H.savedAt, savedAt: H.savedAt || 0 });
    RoomSync.push('bridge', App.code, 'host', state);
  }

  function lobbyPayload() {
    return { code: App.code, limit: H.limit, fx: H.fx, saved: !!H.savedAt, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })) };
  }

  function gameView(i) {
    const v = E.view(H.game, i);
    v.turnLeft = H.paused ? H.pausedLeft : H.deadline ? Math.max(0, H.deadline - Date.now()) : null;
    v.paused = !!H.paused;
    v.countdown = H.cdUntil ? Math.max(0, H.cdUntil - Date.now()) : 0;
    v.saved = !!H.savedAt;
    v.specs = H.specs.map(x => x.name);
    v.seats = H.seats.map(s => ({ kind: s.kind, auto: !!s.auto }));
    return v;
  }

  function hostBroadcast() {
    if (!H.game) {
      const L = lobbyPayload();
      H.seats.forEach((s, i) => { if (s.conn) send(s.conn, { t: 'lobby', lobby: { ...L, me: i } }); M().each(i, c => send(c, { t: 'lobby', lobby: { ...L, me: i } })); });
      App.lobby = { ...L, me: meIdx() };
      App.view = null;
    } else {
      H.seats.forEach((s, i) => { if (s.kind === 'human' && s.conn) send(s.conn, { t: 'view', v: gameView(i) }); M().each(i, c => send(c, { t: 'view', v: gameView(i) })); });
      if (H.specs.length) { const sv = gameView(-1); H.specs.forEach(x => send(x.conn, { t: 'view', v: sv })); }
      setView(gameView(meIdx()));
    }
    sendBackup();
    renderAll();
  }

  // ---------- запасна копія гри: якщо хост вилетить, гру підхопить наступний гравець ----------
  const meTok = () => { const s = H.seats[meIdx()]; return s ? s.token : ''; };
  function hostState() {
    return {
      code: App.code, limit: H.limit, fx: H.fx, game: H.game, ts: Date.now(),
      seats: H.seats.map(({ conn, ...s }) => s), origHost: H.origHost || '', savedAt: H.savedAt || 0,
    };
  }
  // наступник — перша людина на зв'язку після хоста
  function successorIdx() {
    const n = H.seats.length, mi = meIdx();
    for (let k = 1; k < n; k++) {
      const i = (mi + k) % n, s = H.seats[i];
      if (s.kind === 'human' && s.conn && s.online) return i;
    }
    return -1;
  }
  function sendBackup() {
    if (H.backupT) return;
    H.backupT = setTimeout(() => {
      H.backupT = null;
      if (App.role !== 'host' || H.moving) return;
      const i = successorIdx(), s = i >= 0 ? H.seats[i] : null;
      if (H.succConn && (!s || H.succConn !== s.conn)) send(H.succConn, { t: 'backup', state: null });   // наступник змінився
      H.succConn = s ? s.conn : null;
      if (s) send(s.conn, { t: 'backup', state: hostState() });
    }, 400);
  }
  // код кімнати зайнятий іншим хостом — стаємо гравцем і підключаємось до нього
  function hostYield() {
    const st = hostState(), me = H.seats[meIdx()], name = me ? me.name : (cleanName($('#in-name').value) || 'Гравець');
    stopHost();
    H.seats = [];
    App.hostFallback = st;   // якщо там нікого — повернемось хостом
    toast('Гру вже веде інший гравець — підключаюсь до нього…', 4000);
    clientJoin(st.code, name, true);
  }

  function scheduleBot() {
    clearTimeout(H.botTimer);
    H.botTimer = null;
    const g = H.game;
    if (!g || H.moving || H.paused || g.phase === 'roundOver' || g.phase === 'matchOver') return;
    if (!isBotSeat(H.seats[g.turn])) return;
    // повільно, щоб люди встигали побачити, хто що кинув
    const delay = (g.phase === 'play' || g.phase === 'cover') ? 1700 + Math.random() * 700 : 1100;
    H.botTimer = setTimeout(botStep, Math.max(delay, (App.animEnd || 0) - Date.now() + 500));
  }

  function botStep() {
    const g = H.game;
    if (!g || H.moving || H.paused) return;
    const i = g.turn;
    if (!isBotSeat(H.seats[i])) return;
    const a = Bot.decide(E.view(g, i));
    let err = a ? E.act(g, i, a) : 'бот не знайшов ходу';
    if (err) {
      console.warn('Бот:', err, a);
      const fallbacks = [{ type: 'draw' }, { type: 'bridge', call: false }, { type: 'suit', suit: 'S' }, { type: 'eight', mode: 'one' }];
      for (const f of fallbacks) if (!E.act(g, i, f)) { err = null; break; }
    }
    hostChanged();
  }

  // дії хоста в лобі / між роздачами
  function hostAddBot() {
    if (H.game || H.seats.length >= E.MAX_PLAYERS) return;
    const used = new Set(H.seats.map(s => s.name));
    const free = BOT_NAMES.filter(n => !used.has('🤖 ' + n) && !used.has(n));
    const name = free.length ? free[Math.floor(Math.random() * free.length)] : 'Бот';
    H.seats.push({ token: 'bot-' + rid(), name: uniqName(name), kind: 'bot', online: true });
    hostChanged();
  }
  function hostRemoveSeat(i) {
    if (H.game || i < 0 || i >= H.seats.length || H.seats[i].kind === 'host') return;
    const s = H.seats[i];
    M().kick(i);
    if (s.conn) { send(s.conn, { t: 'kicked' }); const c = s.conn; setTimeout(() => c.close(), 500); }
    H.seats.splice(i, 1);
    hostChanged();
  }
  function hostStart() {
    if (H.seats.length < E.MIN_PLAYERS) { toast('Потрібно щонайменше 2 гравці — додайте бота'); return; }
    { const perm = E.seatShuffle(H.seats.length); H.seats = perm.map(k => H.seats[k]); }   // нова гра — люди пересідають
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: isBotSeat(s) })), { limit: H.limit, fx: H.fx });
    App.sel = [];
    hostChanged();
  }
  function hostNextRound() {
    if (!H.game) return;
    seatSpectators();
    if (H.game.phase === 'roundOver') hostReseat();
    if (!E.nextRound(H.game)) hostChanged();
  }
  // нова роздача — гравці пересідають за столом (разом з рахунком)
  function hostReseat() {
    const perm = E.seatShuffle(H.seats.length);
    if (perm.every((x, i) => x === i)) return;
    H.seats = perm.map(k => H.seats[k]);
    E.reseat(H.game, perm);
    H.game.log.push('Гравці пересідають: ' + H.game.players.map(p => p.name).join(' → ') + '.');
    toast('🔀 Гравці пересіли за столом', 3000);
  }
  // глядачі займають місця ботів (з їхнім рахунком)
  function seatSpectators() {
    const g = H.game;
    while (g && H.specs.length) {
      const i = H.seats.findIndex(s => s.kind === 'bot');
      if (i < 0) break;
      const sp = H.specs.shift(), bot = H.seats[i];
      const name = uniqName(sp.name, i);
      H.seats[i] = { token: sp.token, name, kind: 'human', conn: sp.conn, online: true, login: sp.login };
      g.players[i].name = name;
      g.log.push(`${name} заходить у гру замість бота ${bot.name}.`);
      toast(`${name} заходить у гру замість бота ${bot.name}`, 4000);
    }
  }
  function hostToLobby() {
    H.game = null;
    H.seats = H.seats.filter(s => s.kind !== 'human' || s.online);
    H.seats.forEach(s => { s.auto = false; });
    // глядачі — у лобі звичайними гравцями
    for (const sp of H.specs.splice(0)) {
      if (H.seats.length >= E.MAX_PLAYERS) { send(sp.conn, { t: 'err', msg: 'Кімната заповнена (максимум 12).', fatal: true }); continue; }
      H.seats.push({ token: sp.token, name: uniqName(sp.name), kind: 'human', conn: sp.conn, online: true, login: sp.login });
    }
    hostChanged();
  }
  // кік: у лобі — просто прибрати місце; у грі — гравець вибуває, його карти йдуть у колоду у випадкові місця
  function hostKick(i) {
    const s = H.seats[i];
    if (!s || s.kind === 'host') return;
    if (!H.game) { hostRemoveSeat(i); return; }
    M().kick(i);
    if (s.conn) { send(s.conn, { t: 'kicked' }); const c = s.conn; setTimeout(() => { try { c.close(); } catch (e) { /* ignore */ } }, 500); }
    E.removePlayer(H.game, i);
    H.seats.splice(i, 1);
    toast(`${s.name} вибуває з гри`);
    hostChanged();
  }
  // віддати місце боту — лише тому, хто вийшов з гри; коли повернеться, місце знову його
  function hostGiveBot(i) {
    const s = H.seats[i];
    if (!H.game || !s || s.kind !== 'human' || s.online) return;
    s.auto = true;
    toast(`За ${s.name} грає бот, поки не повернеться`);
    hostChanged();
  }
  // передати хост: віддаємо стан гри вибраному гравцю, самі стаємо звичайним гравцем
  function hostTransfer(i) {
    const t = H.seats[i];
    if (H.moving) return;
    if (!t || t.kind !== 'human' || !t.conn || !t.online) { toast('Передати хост можна лише гравцю, який зараз на зв’язку'); return; }
    const mi = meIdx(), me = H.seats[mi];
    const myToken = Account.roomToken(App.code) || rid();
    const seats = H.seats.map((x, k) => {
      const { conn, ...y } = x;
      if (k === mi) return { ...y, kind: 'human', token: myToken, auto: false };
      if (k === i) return { ...y, kind: 'host', auto: false };
      return y;
    });
    H.moving = true;
    clearTimeout(H.botTimer);
    send(t.conn, { t: 'take-host', state: { code: App.code, limit: H.limit, fx: H.fx, game: H.game, seats, origHost: t.token } });
    H.seats.forEach((x, k) => { if (x.conn && k !== i) send(x.conn, { t: 'host-moving', name: t.name }); });
    H.specs.forEach(x => send(x.conn, { t: 'host-moving', name: t.name }));
    M().all(c => send(c, { t: 'host-moving', name: t.name }));
    const code = App.code, name = me.name;
    localStorage.removeItem(LS_HOST);
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token: myToken }));
    RoomSync.push('bridge', code, 'client', { name }, { now: true, demote: true });
    $('#modal-info').classList.add('hidden');
    toast(`Хост тепер — ${t.name}. Перепідключаюсь як гравець…`, 4000);
    // трохи чекаємо, щоб повідомлення дійшло, потім звільняємо код кімнати
    setTimeout(() => { stopHost(); H.seats = []; H.moving = false; clientJoin(code, name, true); }, 900);
  }
  // мене зробили хостом
  function hostTakeover(st, failover) {
    if (App.client) App.client.close();
    App.client = null;
    App.code = st.code;
    H.limit = st.limit || 200;
    H.fx = E.normFx(st.fx);
    H.game = st.game || null;
    H.paused = false; H.pausedLeft = null; H.savedAt = 0;
    H.seats = st.seats.map(x => ({ ...x, conn: null, online: x.kind !== 'human' }));
    H.origHost = st.origHost || meTok();
    H.failover = !!failover;
    H.moving = false;
    App.backup = null;
    if (!failover) toast('Тепер ви хост — кнопка «Гравці» вгорі', 4000);
    hostOpen(false);
  }
  // хост пропав: я наступник — веду гру сам, поки він не повернеться
  function clientFailover() {
    const st = App.backup && App.backup.state, myTok = App.token;
    if (!st || !st.seats || !st.seats.some(x => x.token === myTok)) { App.backup = null; return; }
    const old = st.seats.find(x => x.kind === 'host');
    const seats = st.seats.map(x => x.kind === 'host' ? { ...x, kind: 'human', auto: !!st.game }
      : x.token === myTok ? { ...x, kind: 'host', auto: false } : x);
    App.backup = null;
    hostTakeover({ ...st, seats }, true);
    toast(`${old ? old.name : 'Хост'} відключився — гру тепер ведете ви. Коли повернеться, хост перейде до нього.`, 6000);
  }
  function stopHost() {
    clearTimeout(H.botTimer);
    clearTimeout(H.turnTimer);
    H.turnKey = null;
    H.deadline = 0;
    clearTimeout(H.reopenTimer);
    H.reopenTimer = null;
    H.seats.forEach(s => { if (s.conn) try { s.conn.close(); } catch (e) { /* ignore */ } });
    H.specs.forEach(x => { try { x.conn.close(); } catch (e) { /* ignore */ } });
    H.specs = [];
    M().clear();
    if (H.net) H.net.close();
    H.net = null;
    H.game = null;
  }

  // =====================================================================
  //                              ГРАВЕЦЬ
  // =====================================================================
  function clientJoin(code, name, keepView) {
    App.role = 'client';
    App.code = code;
    App.lobby = null;
    if (!keepView) App.view = null;
    document.body.classList.remove('is-host');
    const saved = loadJSON(LS_CLIENT), known = loadRooms().find(r => r.code === code && r.token);
    const token = Account.roomToken(code) || (saved && saved.code === code && saved.token ? saved.token : known ? known.token : rid());
    App.token = token;
    App.hostLostAt = 0;
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token }));
    upsertRoom(code, { role: 'client', name, token });
    RoomSync.push('bridge', code, 'client', { name }, { now: true });
    App.netState = 'Підключення…';
    if (App.client) App.client.close();
    App.client = Net.join(code, {
      onOpen() { App.hostLostAt = 0; App.hostFallback = null; App.netState = 'Підключено до хоста'; App.client.send({ t: 'hello', name, token, login: Account.login, dev: devId() }); renderAll(); },
      onData: clientOnData,
      onLost() { App.hostLostAt = Date.now(); App.netState = 'Зв’язок з хостом втрачено — перепідключаюсь…'; toast(App.netState); renderAll(); },
      onError(e) {
        // ми щойно були хостом, а кімнати вже нема — знову відкриваємо її самі
        if (e.type === 'peer-unavailable' && App.hostFallback) {
          const st = App.hostFallback;
          App.hostFallback = null;
          if (App.client) App.client.close();
          App.client = null;
          hostResume(st);
          return;
        }
        if (e.type === 'ice-timeout') { App.netState = 'Кімнату знайдено, але з’єднатися з хостом напряму не вдається — схоже, мережа блокує прямі з’єднання (мобільний інтернет, роутер провайдера). Повторюю… Спробуйте іншу мережу (Wi-Fi ↔ мобільний).'; renderAll(); return; }
        App.netState = e.type === 'peer-unavailable'
          ? `Кімнату ${code} не знайдено. Перевірте код або чи відкрита гра в хоста. Повторюю…`
          : 'Проблема з мережею (' + e.type + '), повторюю…';
        renderAll();
      },
    });
    history.replaceState(null, '', location.pathname + '?room=' + code);
    renderAll();
  }

  // гравець запам'ятовує, хто в кімнаті (для підказки на головному екрані), не частіше ніж раз на 5 с
  function noteClientRoom(list, round, saved) {
    const key = (list || []).map(x => x.name + '/' + x.kind).join('|') + '#' + round + (saved ? 's' : '');
    if (key === App.roomNoteKey && Date.now() - (App.roomNoteTs || 0) < 5000) return;
    App.roomNoteKey = key; App.roomNoteTs = Date.now();
    upsertRoom(App.code, { role: 'client', players: roomPlayers(list), round, ...(saved ? { saved: true, savedAt: Date.now() } : {}) });
  }
  function clientOnData(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'lobby') { App.lobby = d.lobby; App.view = null; renderPause(null); noteClientRoom(d.lobby.seats, 0, d.lobby.saved); renderAll(); }
    else if (d.t === 'view') { RoomTime.touch('bridge', App.code, true); setView(d.v); noteClientRoom(d.v.players, d.v.round, d.v.saved); renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); if (d.fatal) leave(); }
    else if (d.t === 'kicked') { toast('Хост прибрав вас з гри', 4000); removeRoom(App.code); leave(); }
    else if (d.t === 'take-host' && d.state) hostTakeover(d.state);
    else if (d.t === 'host-moving') toast(`Хоста передано: ${d.name}. Перепідключення…`, 4000);
    else if (d.t === 'backup') App.backup = d.state ? { state: d.state, ts: Date.now() } : null;
  }

  // =====================================================================
  //                       спільне: дії й вихід
  // =====================================================================
  function act(a) {
    if (App.role === 'host') hostAct(meIdx(), a);
    else if (App.client && !App.client.send({ t: 'act', a })) toast('Немає зв’язку з хостом');
  }

  function leave() {
    if (App.role === 'host') { hostSave(); RoomSync.flush(); stopHost(); }
    if (App.client) App.client.close();
    App.client = null;
    App.backup = null; App.hostFallback = null; App.hostLostAt = 0;
    App.role = null;
    App.view = null;
    App.lobby = null;
    App.phaseKey = '';
    $('#modal-phase').classList.add('hidden');
    $('#modal-info').classList.add('hidden');
    document.body.classList.remove('is-host');
    renderPause(null);
    renderWinner(null);
    history.replaceState(null, '', location.pathname + '?bridge');   // лишаємось у «Бріджі» (без ?bridge відкриється меню ігор)
    renderResume();
    renderAll();
  }

  // =====================================================================
  //                             МАЛЮВАННЯ
  // =====================================================================
  function renderAll() {
    Account.live('bridge', App.role && App.code ? { role: App.role, code: App.code } : null);
    keepAwake(!!(App.role && App.view));
    if (!App.view) renderWinner(null);
    if (!App.role) { show('start'); return; }
    if (App.view) { show('game'); renderGame(App.view); }
    else { show('lobby'); renderLobby(App.lobby); $('#modal-phase').classList.add('hidden'); App.phaseKey = ''; }
  }

  function renderLobby(L) {
    const host = App.role === 'host';
    $('#l-code').textContent = App.code || '·····';
    $('#l-net').textContent = App.netState;
    const seats = L ? L.seats : [];
    $('#l-count').textContent = seats.length ? `(${seats.length}/${E.MAX_PLAYERS})` : '';
    $('#l-seats').innerHTML = seats.length ? seats.map((s, i) => [s, i]).sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]).map(([s, i]) => `
      <li class="${s.online ? '' : 'off'}">
        <span class="ico">${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : '👤'}</span>
        <span class="nm">${esc(s.name)}${L.me === i ? ' <span class="muted">(ви)</span>' : ''}${s.kind === 'bot' ? ' <span class="muted small">бот</span>' : ''}</span>
        ${host && s.kind === 'human' && s.online ? `<button class="btn small x" data-tohost="${i}" title="Передати хост">👑</button>` : ''}
        ${host && s.kind !== 'host' ? `<button class="btn small x" data-rm="${i}" title="Прибрати">✕</button>` : ''}
      </li>`).join('') : '<li class="muted">Чекаємо на зв’язок з хостом…</li>';
    $('#btn-addbot').disabled = seats.length >= E.MAX_PLAYERS;
    const lim = $('#in-limit');
    lim.readOnly = !host;
    if (L && document.activeElement !== lim) lim.value = L.limit;
    document.querySelectorAll('.presets [data-limit]').forEach(b => b.classList.toggle('on', !!L && +b.dataset.limit === L.limit));
    const d = E.decksFor(Math.max(2, seats.length));
    $('#l-decks').textContent = seats.length >= 2 ? `Колод: ${d} (${36 * d} карт)` : 'Потрібно щонайменше 2 гравці';
    $('#btn-start').disabled = seats.length < E.MIN_PLAYERS;
  }

  const MYTURN = '<span class="myturn">Ваш хід</span>';
  function statusText(v) {
    const cur = v.players[v.turn], mine = v.turn === v.seat;
    const topCard = v.top[v.top.length - 1];
    switch (v.phase) {
      case 'play':
        if (!mine) return `Ходить ${nickSpan(v, v.turn, esc(cur.name))}…`;
        if (v.firstMove && v.canPass) return `${MYTURN} <span class="st-sub">нема чим накрити ${E.RANK_SHORT[topCard.r]} — хід перейде далі за 3 с</span>`;
        if (v.firstMove) return `${MYTURN} <span class="st-sub">перший хід: накрити можна лише ${E.RANK_SHORT[topCard.r]} (той самий номінал)</span>`;
        if (v.mustDraw) return `${MYTURN} <span class="st-sub">нема чим ходити — беріть з колоди</span>`;
        if (v.demand) return `${MYTURN} <span class="st-sub">потрібна масть ${suitHTML(v.demand)} (або валет)</span>`;
        return MYTURN;
      case 'cover':
        return mine
          ? `${MYTURN} <span class="st-sub">накрийте ${E.RANK_SHORT[topCard.r]}: ${E.SUIT_NAME[topCard.s]} ${suitHTML(topCard.s)}, інша ${E.RANK_SHORT[topCard.r]} або валет</span>`
          : `${nickSpan(v, v.turn, esc(cur.name))} накриває ${E.RANK_SHORT[topCard.r]}…`;
      case 'suit': return mine ? `${MYTURN} <span class="st-sub">оберіть масть</span>` : `${nickSpan(v, v.turn, esc(cur.name))} замовляє масть…`;
      case 'eight': return mine ? 'Оберіть, кому брати карти' : `${nickSpan(v, v.turn, esc(cur.name))} вирішує, кому брати карти…`;
      case 'bridge': return mine ? 'На столі 4 однакові — казати «Брідж»?' : `${nickSpan(v, v.turn, esc(cur.name))} вирішує: «Брідж» чи ні…`;
      case 'roundOver': return 'Роздачу завершено';
      case 'matchOver': return 'Гру завершено';
    }
    return '';
  }

  // ---------- хто що зробив ----------
  // ---------- звук «ваш хід» і екран, що не гасне ----------
  App.sound = localStorage.getItem('bridge.sound') !== '0';
  let actx = null;
  // вигляд столу — спільний модуль js/look.js
  const { LS_LOOK, LS_LOOK_TABLE, LS_LOOK_BACK, loadLook, applyLook, readImage, lookHTML, paintLookTiles } = window.Look;
  function setLook(patch) {
    try { localStorage.setItem(LS_LOOK, JSON.stringify({ ...loadLook(), ...patch })); } catch (e) { /* ignore */ }
    applyLook();
    if (App.infoKind === 'look') openInfo('look');
  }
  async function uploadLook(which, file) {
    if (!file || !/^image\//.test(file.type)) { toast('Це не картинка'); return; }
    try {
      const data = which === 'table' ? await readImage(file, 1920, 1200, false) : await readImage(file, 300, 426, true);
      localStorage.setItem(which === 'table' ? LS_LOOK_TABLE : LS_LOOK_BACK, data);
      setLook({ [which]: 'custom' });
    } catch (e) {
      toast('Не вдалося зберегти картинку — спробуйте меншу', 4000);
    }
  }

  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!actx) actx = new AC();
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  // браузери дозволяють звук лише після першого натиску — «розблоковуємо» на будь-якому дотику
  ['pointerdown', 'keydown', 'touchstart'].forEach(t => document.addEventListener(t, () => audio(), { passive: true }));
  function ding() {
    if (navigator.vibrate) try { navigator.vibrate(120); } catch (e) { /* ignore */ }
    if (!App.sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    [[880, 0], [1318.5, 0.13]].forEach(([f, d]) => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.4, t + d + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.7);
      o.connect(g).connect(a.destination);
      o.start(t + d);
      o.stop(t + d + 0.75);
    });
  }
  // «час спливає»: 20 с — два короткі «тік», 10 с — три тривожніші
  function warnSound(sec) {
    if (navigator.vibrate) try { navigator.vibrate(sec <= 10 ? [80, 60, 80, 60, 80] : [60, 80, 60]); } catch (e) { /* ignore */ }
    if (!App.sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    const beeps = sec <= 10 ? [[740, 0], [740, 0.18], [988, 0.36]] : [[523, 0], [523, 0.22]];
    beeps.forEach(([f, d]) => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'square';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(sec <= 10 ? 0.18 : 0.12, t + d + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.12);
      o.connect(g).connect(a.destination);
      o.start(t + d);
      o.stop(t + d + 0.14);
    });
  }
  const ICON_SOUND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>';
  const ICON_MUTE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/></svg>';
  function renderSoundBtn() {
    const b = document.getElementById('btn-sound');
    if (!b) return;
    b.innerHTML = App.sound ? ICON_SOUND : ICON_MUTE;
    b.title = App.sound ? 'Звук увімкнено — вимкнути' : 'Звук вимкнено — увімкнути';
    b.classList.toggle('off', !App.sound);
  }
  // екран не гасне, поки відкрито стіл
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { /* не підтримується або заборонено */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && App.view) keepAwake(true); });

  const MOVE_KINDS = ['play', 'draw', 'hit', 'suit', 'pass', 'skipped', 'start', 'timeout', 'firstpass', 'reverse'];

  // вигляд від хоста: залишок часу ходу перераховуємо у свій годинник
  function setView(v) {
    App.view = v;
    App.deadline = v && v.turnLeft != null && !v.paused ? Date.now() + v.turnLeft : 0;
    App.cdUntil = v && v.countdown ? Date.now() + v.countdown : 0;
    // дзинь — коли настав мій хід (один раз на хід)
    if (v && v.seat >= 0 && v.turn === v.seat && LIVE.includes(v.phase)) {
      const key = v.round + ':' + v.turnNo;
      if (App.dingKey !== key) { App.dingKey = key; ding(); }
    }
    tickTimer();
  }
  function tickTimer() {
    const v = App.view, el = document.getElementById('g-timer');
    if (!el) return;
    const frozen = v && v.paused && v.turnLeft != null;
    const live = v && (App.deadline || frozen) && LIVE.includes(v.phase);
    const left = !live ? 0 : frozen ? v.turnLeft : Math.max(0, App.deadline - Date.now());
    if (live && !frozen && v.turn === v.seat && v.seat >= 0) {
      const k = v.round + ':' + v.turnNo;
      if (left <= 10000 && left > 0 && App.warnKey !== k + ':10') { App.warnKey = k + ':10'; warnSound(10); }
      else if (left <= 20000 && left > 10000 && App.warnKey !== k + ':20' && App.warnKey !== k + ':10') { App.warnKey = k + ':20'; warnSound(20); }
    }
    const txt = live ? `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}` : '';
    const mine = live && v.turn === v.seat;
    el.className = !live ? 'hidden' : (mine ? 'mine' : '') + (left < 30000 ? ' warn' : '');
    el.innerHTML = live ? `⏱ ${mine ? 'Ваш час' : esc(v.players[v.turn].name)}: <b>${txt}</b>` : '';
    document.querySelectorAll('.opp .o-tm').forEach(x => { x.textContent = '⏱ ' + txt; x.classList.toggle('warn', left < 30000); });
  }
  setInterval(tickTimer, 500);

  // рядок у стрічці подій над рукою
  function feedHTML(e, v) {
    const pl = v.players[e.seat];
    const mine = v.seat >= 0 && e.seat === v.seat;
    const who = nickSpan(v, pl ? e.seat : -1, esc(pl ? pl.name : e.name || '?'));
    switch (e.kind) {
      case 'start': return `Роздача ${v.round}: починає ${who}, на столі ${e.cards.map(c => cardHTML(c, 'mini')).join('')}`;
      case 'play': return `${who} кидає ${e.cards.map(c => cardHTML(c, 'mini')).join('')}`;
      case 'draw': return `${who} бере з колоди ${e.n} ${E.cardsWord(e.n)}`;
      case 'hit': {
        const sk = !e.skip ? '' : e.again ? 'ще раз пропускає хід' : e.skip > 1 ? `пропускає ${e.skip} ходи` : 'пропускає хід';
        return `${who} ${e.n ? `бере ${e.n} ${E.cardsWord(e.n)}` : ''}${e.n && sk ? ' і ' : ''}${sk}`;
      }
      case 'suit': return `${who} замовляє ${suitHTML(e.suit)} ${E.SUIT_NAME[e.suit]}`;
      case 'pass': return `${who}: нема чим ходити, колода порожня`;
      case 'firstpass': return `${who} не накриває першу карту — хід далі`;
      case 'timeout':
        if (e.cover) return `${who} не встиг накрити ${e.six ? cardHTML(e.six, 'mini') : 'шістку'}` + (e.n ? ` — бере ${e.n} ${E.cardsWord(e.n)}` : '') + (e.back && e.back.length ? ', шістка повертається в руку' : '') + ', хід далі';
        return `${who} пропускає хід (не встиг за 2 хв)` + (e.n ? ` і бере ${e.n} ${E.cardsWord(e.n)}` : ' — колода порожня');
      case 'reverse': return `⇄ хід розвертається — тепер ${e.dir === 1 ? 'за годинниковою ↻' : 'проти годинникової ↺'}`;
      case 'skipped': return `${who} пропускає хід`;
      case 'nobridge': return `${who} не каже «Брідж»`;
      case 'end': return e.reason === 'bridge' ? `${who} каже «Брідж!»` : e.reason === 'stuck' ? 'Ніхто не може ходити — кінець роздачі' : `${who}: карти закінчились!`;
    }
    return '';
  }

  function renderCountdown() {
    let o = document.getElementById('countdown');
    const left = App.cdUntil && App.view ? App.cdUntil - Date.now() : 0;
    if (left <= 0) { if (o) o.remove(); return; }
    const n = Math.ceil(left / 1000);
    if (!o) {
      o = document.createElement('div');
      o.id = 'countdown';
      o.innerHTML = '<div class="cd-box"><div class="cd-t">Гра продовжується через</div><div class="cd-n"></div><div class="cd-s">роздивіться стіл і свої карти</div></div>';
      document.body.appendChild(o);
    }
    const el = o.querySelector('.cd-n');
    if (el.textContent !== String(n)) {
      el.textContent = n;
      el.animate([{ transform: 'scale(1.6)' }, { transform: 'scale(1)' }], { duration: 350, easing: 'cubic-bezier(.2,.8,.3,1.2)' });
    }
  }
  setInterval(renderCountdown, 150);
  function renderPause(v) {
    renderCountdown();
    let b = document.getElementById('pause-banner');
    const on = !!(v && v.paused && App.role && !(App.cdUntil > Date.now()));
    document.body.classList.toggle('paused', on);
    if (!on) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'pause-banner'; document.body.appendChild(b); }
    b.innerHTML = App.role === 'host'
      ? '<b>⏸ Пауза</b><span>Гра стоїть, час ходу не йде</span><button class="btn small primary" data-pause>▶ Продовжити</button>'
      : '<b>⏸ Пауза</b><span>Хост зупинив гру — зачекайте</span>';
  }
  // ---------- кінець гри: фанфари, конфеті, великий напис ----------
  function fanfare() {
    if (navigator.vibrate) try { navigator.vibrate([100, 60, 100, 60, 250]); } catch (e) { /* ignore */ }
    if (!App.sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    const notes = [[523.3, 0, .14], [659.3, .14, .14], [784, .28, .14], [1046.5, .42, .32], [784, .78, .12], [1046.5, .92, .9]];
    notes.forEach(([f, d, len]) => {
      [['triangle', .32], ['square', .05]].forEach(([type, vol]) => {
        const o = a.createOscillator(), g = a.createGain();
        o.type = type;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(vol, t + d + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + d + len + 0.25);
        o.connect(g).connect(a.destination);
        o.start(t + d);
        o.stop(t + d + len + 0.3);
      });
    });
    // фінальний акорд
    [523.3, 659.3, 784].forEach(f => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + .92);
      g.gain.exponentialRampToValueAtTime(0.12, t + .95);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
      o.connect(g).connect(a.destination);
      o.start(t + .92); o.stop(t + 2.3);
    });
  }
  function confetti(ms) {
    const cv = document.createElement('canvas');
    cv.id = 'confetti';
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'), dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
    size();
    const COLORS = ['#f2c14e', '#e74c3c', '#3ddc84', '#4aa3ff', '#ff7ad9', '#ffffff', '#ff9f43'];
    const parts = [];
    const burst = (x, y, n, dir) => {
      for (let k = 0; k < n; k++) {
        const ang = dir + (Math.random() - .5) * 1.3, sp = 6 + Math.random() * 11;
        parts.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, w: 6 + Math.random() * 7, h: 9 + Math.random() * 9,
          r: Math.random() * 6, vr: (Math.random() - .5) * .35, c: COLORS[k % COLORS.length], round: Math.random() < .25 });
      }
    };
    const W = () => cv.width / dpr, Hh = () => cv.height / dpr;
    burst(0, Hh() * .8, 120, -Math.PI / 3);
    burst(W(), Hh() * .8, 120, -Math.PI * 2 / 3);
    const t0 = performance.now();
    let rain = 0;
    const step = now => {
      const el = now - t0;
      if (el < ms - 1500 && now - rain > 60) {   // дощ зверху по всьому екрану
        rain = now;
        for (let k = 0; k < 6; k++) parts.push({ x: Math.random() * W(), y: -20, vx: (Math.random() - .5) * 2, vy: 2 + Math.random() * 3,
          w: 6 + Math.random() * 7, h: 9 + Math.random() * 9, r: Math.random() * 6, vr: (Math.random() - .5) * .3,
          c: COLORS[Math.floor(Math.random() * COLORS.length)], round: Math.random() < .25 });
      }
      if (Math.abs(el - 1200) < 20 || Math.abs(el - 2600) < 20) burst(W() / 2, Hh() * .35, 90, -Math.PI / 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W(), Hh());
      const fade = el > ms - 1200 ? Math.max(0, (ms - el) / 1200) : 1;
      for (let k = parts.length - 1; k >= 0; k--) {
        const p = parts[k];
        p.vx *= .985; p.vy = p.vy * .985 + .22; p.x += p.vx + Math.sin((el + k * 50) / 300) * .6; p.y += p.vy; p.r += p.vr;
        if (p.y > Hh() + 30) { parts.splice(k, 1); continue; }
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-p.w / 2, -p.h / 2 * Math.abs(Math.cos(p.r * 2)), p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      }
      if (el < ms) requestAnimationFrame(step); else cv.remove();
    };
    requestAnimationFrame(step);
  }
  // кінець гри: «Програв» — сумна музика, без конфеті
  function sadTrombone() {
    if (navigator.vibrate) try { navigator.vibrate([300, 120, 300, 120, 700]); } catch (e) { /* ignore */ }
    if (!App.sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    // «уа-уа-уа-уааа»: чотири ноти вниз, остання довга з вібрато
    [[392, 0, .42], [370, .48, .42], [349.2, .96, .42], [329.6, 1.44, 1.5]].forEach(([f, d, len], k) => {
      const o = a.createOscillator(), g = a.createGain(), lp = a.createBiquadFilter();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 1.03, t + d);
      o.frequency.exponentialRampToValueAtTime(f, t + d + .12);
      if (k === 3) {
        const lfo = a.createOscillator(), lg = a.createGain();
        lfo.frequency.value = 5.5; lg.gain.value = 7;
        lfo.connect(lg).connect(o.frequency);
        lfo.start(t + d + .3); lfo.stop(t + d + len);
        o.frequency.exponentialRampToValueAtTime(f * .9, t + d + len);
      }
      lp.type = 'lowpass'; lp.frequency.value = 1100;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(.22, t + d + .06);
      g.gain.setValueAtTime(.2, t + d + len * .7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + len);
      o.connect(lp).connect(g).connect(a.destination);
      o.start(t + d); o.stop(t + d + len + .05);
    });
  }
  // рамка напрямку ходу: на ПК — панель навколо колоди й відбою, на телефоні — по краю прямокутника столу.
  // По рамці в бік ходу біжать два вогники, на кожній стороні пульсують стрілки ››
  // розміри, що лише ростуть (до зміни вікна/кількості гравців): верхній ряд суперників і вміст центру,
  // щоб стіл і рамка не смикались, коли в когось з'являється позначка чи другий рядок статусу
  const STAB = { key: '', top: 0, ch: 0, cw: 0 };
  function stabilize() {
    const arena = $('#arena'), row = $('.opp-row'), center = $('#center'), phone = innerWidth <= 600;
    const key = innerWidth + 'x' + innerHeight + ':' + document.querySelectorAll('.opp').length;
    if (STAB.key !== key) {
      Object.assign(STAB, { key, top: 0, ch: 0, cw: 0 });
      arena.style.gridTemplateRows = ''; center.style.justifyContent = ''; center.style.paddingTop = '';
    }
    const th = row ? row.offsetHeight : 0;
    if (th && th > STAB.top) { STAB.top = th; arena.style.gridTemplateRows = STAB.top + 'px minmax(0, 1fr)'; }
    if (phone) return;
    const t = $('#table').getBoundingClientRect(), tm = $('#g-timer').getBoundingClientRect();
    STAB.ch = Math.max(STAB.ch, Math.round(tm.bottom - t.top), Math.round(t.height + 150));
    STAB.cw = Math.max(STAB.cw, Math.round(t.width), 300);
    center.style.justifyContent = 'flex-start';
    center.style.paddingTop = Math.max(26, Math.round((center.clientHeight - STAB.ch) / 2)) + 'px';
  }
  function drawRing(ring) {
    const center = $('#center'), phone = innerWidth <= 600;
    let x = 0, y = 0, W = center.clientWidth, Hh = center.clientHeight;
    if (!phone) {
      // від колоди до таймера включно; розміри — найбільші за гру (STAB), тож рамка стоїть на місці
      const c = center.getBoundingClientRect(), t = $('#table').getBoundingClientRect();
      const px = 34, py = 18, w0 = STAB.cw || 300;
      x = Math.round(c.width / 2 - w0 / 2 - px); y = Math.round(t.top - c.top - py);
      W = Math.round(w0 + px * 2); Hh = Math.round(STAB.ch + py + 14);
    }
    if (!W || !Hh) return;
    const key = [x, y, W, Hh, phone].join(',');
    if (ring.dataset.size === key) return;
    ring.dataset.size = key;
    Object.assign(ring.style, { left: x + 'px', top: y + 'px', width: W + 'px', height: Hh + 'px' });
    const o = 2, r = phone ? 19 : 22, w = W - o * 2, h = Hh - o * 2, cx = W / 2, cy = Hh / 2;
    // заокруглений прямокутник за годинниковою, від середини верху
    const d = `M${cx},${o} H${W - o - r} A${r},${r} 0 0 1 ${W - o},${o + r} V${Hh - o - r} A${r},${r} 0 0 1 ${W - o - r},${Hh - o}`
      + ` H${o + r} A${r},${r} 0 0 1 ${o},${Hh - o - r} V${o + r} A${r},${r} 0 0 1 ${o + r},${o} Z`;
    const L = Math.round(2 * (w + h) - (8 - 2 * Math.PI) * r), seg = Math.round(L * 0.11);
    const a = phone ? 5 : 6;
    // подвійна стрілка ›› у бік (dx, dy)
    const chev = (px, py, dx, dy) => [-1, 1].map(k => {
      const bx = px + dx * k * a * .9, by = py + dy * k * a * .9;
      return `<polyline points="${bx - dx * a - dy * a},${by - dy * a + dx * a} ${bx},${by} ${bx - dx * a + dy * a},${by - dy * a - dx * a}"/>`;
    }).join('');
    ring.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}">
      <defs>
        <radialGradient id="drBg" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="rgba(255,255,255,.07)"/><stop offset="1" stop-color="rgba(0,0,0,.22)"/></radialGradient>
        <linearGradient id="drGold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff2b8"/><stop offset=".5" stop-color="#f2c14e"/><stop offset="1" stop-color="#c98a16"/></linearGradient>
        <filter id="drGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      </defs>
      ${phone ? '' : `<path class="dr-bg" d="${d}" fill="url(#drBg)"/>`}
      <path class="dr-base" d="${d}"/>
      <rect class="dr-inner" x="${o + 5}" y="${o + 5}" width="${w - 10}" height="${h - 10}" rx="${r - 4}"/>
      <path class="dr-comet" d="${d}" filter="url(#drGlow)" style="--L:${L}px; stroke-dasharray:${seg}px ${Math.round(L / 2 - seg)}px"/>
      <g class="dr-chev">
        <g style="--i:0">${chev(cx, o, 1, 0)}</g><g style="--i:1">${chev(W - o, cy, 0, 1)}</g>
        <g style="--i:2">${chev(cx, Hh - o, -1, 0)}</g><g style="--i:3">${chev(o, cy, 0, -1)}</g>
      </g></svg>`;
  }
  // розворот: кільце перевертається, у центрі — напис
  function showReverse(v) {
    const ring = $('#dir-ring');
    ring.classList.remove('flip'); void ring.offsetWidth; ring.classList.add('flip');
    setTimeout(() => ring.classList.remove('flip'), 1400);
    const r = $('#table').getBoundingClientRect(), b = document.createElement('div');
    b.className = 'rev-bubble';
    b.innerHTML = `⇄ Розворот! <span>${v.dir === -1 ? '↺ проти годинникової' : '↻ за годинниковою'}</span>`;
    b.style.left = (r.left + r.width / 2) + 'px'; b.style.top = (r.top + r.height / 2) + 'px';
    document.body.appendChild(b);
    b.animate([{ transform: 'translate(-50%,-50%) scale(.4)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.15)', opacity: 1, offset: .2 },
      { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: .8 }, { transform: 'translate(-50%,-70%) scale(.95)', opacity: 0 }], { duration: 2000, fill: 'both' })
      .finished.then(() => b.remove(), () => b.remove());
    if (App.sound) { const a = audio(); if (a) { const t = a.currentTime; [[660, 0], [880, .09], [660, .18]].forEach(([f, d]) => { const o = a.createOscillator(), g = a.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.0001, t + d); g.gain.exponentialRampToValueAtTime(.18, t + d + .01); g.gain.exponentialRampToValueAtTime(.0001, t + d + .14); o.connect(g).connect(a.destination); o.start(t + d); o.stop(t + d + .16); }); } }
  }
  function renderWinner(v) {
    let o = document.getElementById('winner-banner');
    const r = v && v.phase === 'matchOver' && v.result;
    const L = r && (r.losers || []);
    document.body.classList.toggle('has-winner', !!(L && L.length));
    if (!L || !L.length) { if (o) o.remove(); return; }
    const key = App.code + ':' + v.round;
    if (!o) {
      o = document.createElement('div');
      o.id = 'winner-banner';
      document.body.appendChild(o);
    }
    o.className = 'loser';
    const names = L.map(i => nickSpan(v, i, esc(v.players[i].name))).join(', ');
    const me = L.includes(v.seat);
    o.innerHTML = `<div class="wb-t">${L.length > 1 ? 'Програли' : 'Програв'}</div><div class="wb-n">😢 ${names}</div>${me ? '<div class="wb-me">Це ви… 😭</div>' : ''}`;
    document.documentElement.style.setProperty('--wb-h', (o.offsetTop + o.offsetHeight * 1.1 + 10) + 'px');
    if (App.winKey !== key) {
      App.winKey = key; sadTrombone();
      // банер — лише на кілька секунд, далі лишається таблиця результатів
      clearTimeout(App.winHideT);
      App.winHideT = setTimeout(() => { App.winGone = key; const b = document.getElementById('winner-banner'); if (b) b.classList.add('gone'); document.body.classList.remove('has-winner'); }, 7000);
    }
    if (App.winGone === key) { o.classList.add('gone'); document.body.classList.remove('has-winner'); }
  }
  function renderGame(v) {
    renderPause(v);
    renderWinner(v);
    // де були мої карти до перемальовки — звідти вони полетять на стіл
    const prevRects = new Map();
    document.querySelectorAll('#hand .card').forEach(el => prevRects.set(el.dataset.id, el.getBoundingClientRect()));
    const me = v.seat, N = v.players.length, mine = v.turn === me;
    const active = mine && (v.phase === 'play' || v.phase === 'cover');
    const over = v.phase === 'roundOver' || v.phase === 'matchOver';
    const feed = v.feed || [];
    // що з'явилось після попереднього малювання — це анімуємо
    const prevSeq = App.seenRound === v.round ? (App.seenSeq || 0) : 0;
    const fresh = feed.filter(e => e.seq > prevSeq);
    const newCardIds = new Set(fresh.filter(e => e.kind === 'play').flatMap(e => e.cards.map(c => c.id)));
    const actedSeats = new Set(fresh.filter(e => MOVE_KINDS.includes(e.kind)).map(e => e.seat));
    App.seenSeq = v.seq;
    App.seenRound = v.round;
    const lastMove = i => { for (let k = feed.length - 1; k >= 0; k--) if (feed[k].seat === i && MOVE_KINDS.includes(feed[k].kind)) return feed[k]; return null; };
    $('#g-code').textContent = App.code;
    $('#g-round').textContent = `Роздача ${v.round} · гра до ${v.limit} · хід ${v.dir === -1 ? '↺' : '↻'}`;
    const ring = $('#dir-ring');
    requestAnimationFrame(() => { stabilize(); drawRing(ring); });   // після того, як статус і таймер уже намальовані
    ring.classList.toggle('ccw', v.dir === -1);
    ring.title = v.dir === -1 ? 'Хід іде проти годинникової стрілки' : 'Хід іде за годинниковою стрілкою';

    // суперники сидять навколо столу за годинниковою стрілкою від мене (я — внизу):
    // ліва сторона (знизу вгору) → верх (зліва направо) → права сторона (згори вниз)
    const spect = me < 0, order = [];
    if (spect) for (let k = 0; k < N; k++) order.push(k);
    else for (let k = 1; k < N; k++) order.push((me + k) % N);
    const n = order.length, side = n <= 2 ? 0 : (n >= 11 && innerWidth <= 600) ? 4 : Math.floor(n / 3);
    const leftSeats = order.slice(0, side).reverse();
    const topSeats = order.slice(side, n - side);
    const rightSeats = order.slice(n - side);
    const tile = i => {
      const p = v.players[i];
      const backs = '<div class="mini-back"></div>'.repeat(Math.min(p.count, 8));
      return `<div data-seat="${i}" class="opp${v.turn === i && !over ? ' turn' : ''}${p.online ? '' : ' off'}${actedSeats.has(i) ? ' acted' : ''}">
        <div class="o-name">${p.isBot ? '<span class="o-bot">🤖</span>' : ''}<span class="n" style="color:${NICK_COLORS[i % NICK_COLORS.length]}">${esc(p.name)}</span></div>
        <div class="o-cards">${backs}</div>
        ${v.turn === i && !over ? '<div class="o-tm"></div>' : ''}
        <div class="o-meta"><b>${p.count}</b> ${E.cardsWord(p.count)} · ${p.total} оч</div>
        ${p.skip || p.count === 1 || !p.online ? `<div class="o-badges">
          ${p.skip ? '<span class="badge skip">пропуск</span>' : ''}
          ${p.count === 1 ? '<span class="badge few">остання!</span>' : ''}
          ${!p.online ? '<span class="badge">офлайн</span>' : ''}</div>` : ''}
      </div>`;
    };
    $('#opp-left').innerHTML = leftSeats.map(tile).join('');
    $('#opp-top').innerHTML = topSeats.map(tile).join('');
    $('#opp-right').innerHTML = rightSeats.map(tile).join('');

    // колода
    const deck = $('#deck');
    deck.className = 'pile' + (v.deckCount ? '' : ' empty') + (v.canDraw ? ' can' : '');
    deck.innerHTML = v.deckCount ? '<div class="back"></div>'.repeat(Math.min(3, Math.ceil(v.deckCount / 8))) : '';
    $('#deck-n').textContent = `Колода: ${v.deckCount}`;

    // відбій: 4 останні карти віялом внахлест — у кожної видно куток з номіналом і мастю
    const disc = $('#discard');
    disc.innerHTML = '';
    const base = v.discardCount - v.top.length, nTop = v.top.length;
    v.top.forEach((c, k) => {
      const el = cardEl(c, newCardIds.has(c.id) ? 'landed' : '');
      const h = hash(c.id + ':' + (base + k));
      const rot = (h % 7) - 3, dy = ((h >> 9) % 5) - 2;
      const fx = ((k - (nTop - 1) / 2) * 0.36).toFixed(3);
      el.style.setProperty('--pos', `translate(calc(-50% + var(--cw) * ${fx}), calc(-50% + ${dy}px)) rotate(${rot}deg)`);
      if (el.classList.contains('landed')) el.style.animationDelay = Math.max(0, k - (v.top.length - newCardIds.size)) * 0.12 + 's';
      disc.appendChild(el);
    });

    // ходи — як чат: нові знизу, прокручуємо донизу
    const box = $('#feed');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40, keep = box.scrollTop;
    if (App.feedRound !== v.round) { App.feedRound = v.round; App.unread = 0; }
    box.innerHTML = feed.map((e, k) =>
      `<div class="fd${e.seq > prevSeq ? ' new' : ''}${e.kind === 'start' ? ' sep' : ''}${v.seat >= 0 && e.seat === v.seat && e.kind !== 'start' ? ' mine' : ''}${peekCards(e, v).length ? ' has-cards' : ''}" data-k="${k}">${feedHTML(e, v)}</div>`).join('');
    // унизу — прокручуємо за новими; прокрутили вгору — не чіпаємо, лише рахуємо нові
    if (atBottom) { box.scrollTop = box.scrollHeight; App.unread = 0; }
    else { box.scrollTop = keep; App.unread = (App.unread || 0) + fresh.length; }
    updateUnread();
    if (fresh.length && !App.movesOpen) $('#moves-tab').classList.add('ping');

    let info = '';
    if (v.demand) info += `<div class="chip demand">Замовлено: <span class="s">${suitHTML(v.demand)}</span> ${E.SUIT_NAME[v.demand]}</div>`;
    if (v.run && v.run.n >= 2) {
      const need = v.bridgeNeed || 4, hot = v.run.n >= need;
      info += `<div class="chip run${hot ? ' hot' : ''}">${E.RANK_SHORT[v.run.r]} × ${v.run.n} підряд${hot ? ' — брідж!' : need > 4 ? ` (брідж — ${need})` : ''}</div>`;
    }
    $('#t-info').innerHTML = info;

    $('#status').innerHTML = statusText(v);

    // я (або глядач)
    const meP = v.players[me];
    $('#me').classList.toggle('turn', mine && !over);
    $('#actions').classList.toggle('hidden', spect);
    if (spect) $('#me-line').innerHTML = '<span class="spect">👁 Ви дивитесь гру. Після роздачі зайдете замість бота (якщо він є), інакше — з наступної гри.</span>';
    else $('#me-line').innerHTML = `<b class="me-nick">${esc(meP.name)}</b><span>${v.hand.length} ${E.cardsWord(v.hand.length)}</span>`
      + `<span>у руці: ${E.handPoints(v.hand, v.fx)} оч.</span><span>всього: ${meP.total}</span>`
      + (meP.skip ? '<span class="badge skip">пропускаєте хід</span>' : '');

    // рука
    const SUIT_ORDER = ['H', 'D', 'S', 'C'];
    const hand = v.hand.slice().sort((a, b) =>
      E.RANKS.indexOf(b.r) - E.RANKS.indexOf(a.r) || SUIT_ORDER.indexOf(a.s) - SUIT_ORDER.indexOf(b.s));
    App.sel = App.sel.filter(id => v.hand.some(c => c.id === id));
    if (!active || (App.sel.length && !v.playable.includes(App.sel[0]))) App.sel = [];
    const first = App.sel.length ? v.hand.find(c => c.id === App.sel[0]) : null;
    const selectable = c => active && (first ? (App.sel.includes(c.id) || c.r === first.r || v.playable.includes(c.id)) : v.playable.includes(c.id));
    const handEl = $('#hand');
    handEl.className = (active ? 'active ' : '') + (hand.length > 9 ? 'many' : '');
    handEl.innerHTML = '';
    // щойно взяті з колоди карти підсвічуємо, доки не походите
    const myLast = lastMove(me);
    const drawn = new Set(myLast && (myLast.kind === 'draw' || myLast.kind === 'hit') && myLast.ids ? myLast.ids : []);
    // «накрий сам» (6): якщо її можна кинути зараз і в руці є чим накрити — шістку яскраво, чим накрити — тьмяніше
    const coverMe = new Set(), coverBy = new Set();
    if (active && v.phase === 'play' && !first) {
      const fx = E.normFx(v.fx);
      v.hand.filter(c => v.playable.includes(c.id) && E.fxGroup(fx, c.r, c.s).cover).forEach(six => {
        const by = v.hand.filter(o => o.id !== six.id && (o.s === six.s || o.r === six.r || o.r === 'J'));
        if (!by.length) return;
        coverMe.add(six.id);
        by.forEach(o => coverBy.add(o.id));
      });
      coverMe.forEach(id => coverBy.delete(id));
    }
    hand.forEach(c => {
      const si = App.sel.indexOf(c.id);
      // вибрали першу карту — ті, що можна докинути разом з нею (той самий номінал), обводимо зеленим
      const combo = active && first && si < 0 && c.r === first.r;
      const el = cardEl(c, (selectable(c) ? 'ok' : '') + (si >= 0 ? ' sel' : '') + (combo ? ' combo' : '') + (drawn.has(c.id) ? ' drawn' : '') + (coverMe.has(c.id) ? ' cover-me' : coverBy.has(c.id) ? ' cover-by' : ''));
      if (si >= 0 && App.sel.length > 1) el.insertAdjacentHTML('beforeend', `<span class="ord">${si + 1}</span>`);
      const cp = E.cardPoints(c, v.fx);
      el.insertAdjacentHTML('beforeend', `<span class="pts-tag ${cp >= 40 ? 'p-max' : cp >= 20 ? 'p-hi' : cp > 0 ? 'p-mid' : 'p-zero'}">${cp}</span>`);
      el.onclick = () => {
        // запам'ятовуємо вибір до першого клацання — подвійний клік не має його збивати
        const now = Date.now();
        if (c.id !== App.lastClickId || now - (App.lastClickT || 0) > 450) App.selBefore = App.sel.slice();
        App.lastClickT = now; App.lastClickId = c.id;
        toggleSel(c);
      };
      el.ondblclick = () => {
        if (!active) return;
        const sel = (App.selBefore || []).filter(id => v.hand.some(h => h.id === id));
        const first = sel.length ? v.hand.find(h => h.id === sel[0]) : null;
        if (!sel.includes(c.id)) {
          if (first && c.r === first.r) sel.push(c.id);
          else if (v.playable.includes(c.id)) sel.splice(0, sel.length, c.id);
        }
        App.sel = sel;
        playSel();
      };
      handEl.appendChild(el);
    });

    const pb = $('#btn-play');
    pb.disabled = !App.sel.length;
    pb.textContent = App.sel.length > 1 ? `Кинути (${App.sel.length})` : 'Кинути';
    // зелена — є чим ходити, але можна взяти; червона — нема чим ходити, треба брати
    const db = $('#btn-draw');
    // перший хід роздачі: замість добору — «Пропустити» (не накривати відкриту карту)
    db.disabled = !v.canDraw;
    db.classList.toggle('go', !!v.canDraw && !v.mustDraw);
    db.classList.toggle('must', !!v.mustDraw);

    renderPhaseModal(v);
    // анімуємо лише те, що з'явилось зараз (не при першому відкритті столу)
    if (App.animReady && fresh.length && fresh.length <= 20 && !document.hidden) App.animEnd = Date.now() + animateEvents(fresh, v, prevRects);
    App.animReady = true;
  }

  // ---------- анімації: карти літають з колоди в руку, з руки на стіл ----------
  function fly(el, from, to, delay, dur, fade) {
    el.classList.add('flyer');
    Object.assign(el.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px' });
    el.style.setProperty('--cw', from.width + 'px');
    document.body.appendChild(el);
    const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
    const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
    const sc = to.width / from.width, rot = dx >= 0 ? 14 : -14;
    const a = el.animate([
      { transform: 'translate(0, 0) rotate(0deg) scale(1)', opacity: 0 },
      { transform: 'translate(0, 0) rotate(0deg) scale(1.05)', opacity: 1, offset: 0.06 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 60}px) rotate(${rot}deg) scale(${(1 + sc) / 2 * 1.15})`, opacity: 1, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(${sc})`, opacity: fade ? 0.15 : 1 },
    ], { duration: dur, delay, easing: 'cubic-bezier(.35, .6, .3, 1)', fill: 'both' });
    const done = () => el.remove();
    return a.finished.then(done, done);
  }
  function bubble(r, text, delay, cls) {
    const b = document.createElement('div');
    b.className = 'fly-bubble ' + (cls || '');
    b.textContent = text;
    b.style.left = (r.left + r.width / 2) + 'px';
    b.style.top = (r.top + r.height / 2) + 'px';
    document.body.appendChild(b);
    const a = b.animate([
      { transform: 'translate(-50%, -50%) scale(.4)', opacity: 0 },
      { transform: 'translate(-50%, -80%) scale(1.25)', opacity: 1, offset: 0.25 },
      { transform: 'translate(-50%, -110%) scale(1)', opacity: 1, offset: 0.7 },
      { transform: 'translate(-50%, -160%) scale(.9)', opacity: 0 },
    ], { duration: 2600, delay, easing: 'ease-out', fill: 'both' });
    a.finished.then(() => b.remove(), () => b.remove());
  }
  function animateEvents(fresh, v, prevRects) {
    if (fresh.some(e => e.kind === 'reverse')) showReverse(v);
    const deckR = $('#deck').getBoundingClientRect();
    if (!deckR.width) return;
    const handR = $('#hand').getBoundingClientRect();
    const seatRect = i => {
      if (i === v.seat) return handR;
      const el = document.querySelector(`.opp[data-seat="${i}"]`);
      return el ? el.getBoundingClientRect() : null;
    };
    const box = (r, w) => ({ left: r.left + r.width / 2 - w / 2, top: r.top + r.height / 2 - w * 0.71, width: w, height: w * 1.42 });
    const deckBox = { left: deckR.left, top: deckR.top, width: deckR.width, height: deckR.width * 1.42 };
    const handCard = id => id && document.querySelector(`#hand .card[data-id="${CSS.escape(id)}"]`);
    const reveal = el => { el.style.visibility = ''; el.animate([{ transform: 'translateY(-18px) scale(1.12)' }, { transform: 'none' }], { duration: 600, easing: 'ease-out' }); };
    let t = 0;
    if (App.drawAnimRound !== v.round) { App.drawAnim = new Map(); App.drawAnimRound = v.round; }
    // з колоди до гравця: n сорочок по черзі (мої — одразу на свої місця в руці)
    const toSeat = (seat, ids, n, step) => {
      const sr = seatRect(seat);
      if (!sr) return;
      const cnt = Math.min(n, 12);
      for (let k = 0; k < cnt; k++) {
        const target = seat === v.seat ? handCard(ids && ids[k]) : null;
        if (target) target.style.visibility = 'hidden';
        const to = target ? target.getBoundingClientRect() : box(sr, Math.min(44, deckR.width * 0.6));
        const back = document.createElement('div');
        back.className = 'back';
        fly(back, deckBox, to, t + k * step, 1040, !target).then(() => { if (target) reveal(target); });
      }
      return cnt;
    };
    for (const e of fresh) {
      if (e.kind === 'start') {
        // роздача: по колу, по одній карті кожному
        const P = v.players, order = [];
        const dealStep = Math.min(90, 3500 / (P.length * 5));
        for (let r = 0; r < 5; r++) for (let i = 0; i < P.length; i++) if (!(i === e.seat && r === 4)) order.push(i);
        const myCards = [...document.querySelectorAll('#hand .card')];
        let mk = 0;
        order.forEach((i, k) => {
          const sr = seatRect(i);
          if (!sr) return;
          const target = i === v.seat ? myCards[mk++] : null;
          if (target) target.style.visibility = 'hidden';
          const to = target ? target.getBoundingClientRect() : box(sr, Math.min(44, deckR.width * 0.6));
          const back = document.createElement('div');
          back.className = 'back';
          fly(back, deckBox, to, t + k * dealStep, 960, !target).then(() => { if (target) reveal(target); });
        });
        t += order.length * dealStep + 600;
      } else if (e.kind === 'play' && e.cards) {
        e.cards.forEach((c, k) => {
          const target = document.querySelector(`#discard .card[data-id="${CSS.escape(c.id)}"]`);
          if (!target) return;
          const tr = target.getBoundingClientRect();
          let from = prevRects.get(c.id);
          if (!from) { const sr = seatRect(e.seat); if (!sr) return; from = box(sr, tr.width * 0.7); }
          target.classList.remove('landed');
          target.style.visibility = 'hidden';
          fly(cardEl(c), from, tr, t + k * 360, 1120).then(() => {
            target.style.visibility = '';
            target.animate([{ filter: 'brightness(1.4)' }, { filter: 'none' }], { duration: 700 });
          });
        });
        t += e.cards.length * 360 + 760;
      } else if ((e.kind === 'draw' || e.kind === 'hit' || e.kind === 'timeout') && (e.n > 0 || e.skip)) {
        const sr = seatRect(e.seat);
        // добір по одній за хід зливається в одне повідомлення — анімуємо лише щойно взяті
        const dk = v.round + ':' + e.seat + ':' + e.turnNo + ':' + e.kind;
        const done = e.kind === 'draw' ? (App.drawAnim.get(dk) || 0) : 0;
        if (e.kind === 'draw') App.drawAnim.set(dk, e.n);
        const add = e.n - done;
        if (add > 0) {
          const cnt = toSeat(e.seat, e.ids ? e.ids.slice(done) : null, add, 300) || 0;
          if (sr) bubble(sr, '+' + add, t + 300, 'take');
          t += cnt * 300 + 700;
        }
        if (e.skip && sr) { bubble(sr, '⏭ пропуск', t, 'skip'); t += 1000; }
      }
    }
    return t + 1200;
  }

  function updateUnread() {
    const b = $('#feed-new'), n = App.unread || 0;
    b.classList.toggle('hidden', !n);
    b.innerHTML = `<span class="n">${n}</span> ${n === 1 ? 'новий хід' : n < 5 ? 'нові ходи' : 'нових ходів'} ↓`;
  }

  // карти, які показуємо збільшеними при наведенні / натиску на хід
  function peekCards(e, v) {
    if (e.cards && e.cards.length) return e.cards;
    if (e.ids && e.seat === v.seat) return e.ids.map(id => v.hand.find(c => c.id === id)).filter(Boolean);
    return [];
  }
  // карти в кінці роздачі: від найдорожчих (К♠, королі, дами, валети, тузи) до шісток
  const SUIT_RANK = { H: 0, D: 1, S: 2, C: 3 };
  const sortByPoints = (cards, fx) => cards.slice().sort((a, b) =>
    E.cardPoints(b, fx) - E.cardPoints(a, fx) || E.RANKS.indexOf(b.r) - E.RANKS.indexOf(a.r) || SUIT_RANK[a.s] - SUIT_RANK[b.s]);
  function showPeek(row) {
    const v = App.view;
    const pk = $('#peek');
    if (row.dataset.res != null) {   // рядок результатів: збільшені карти гравця
      const i = +row.dataset.res, h = v && v.result && v.result.hands[i];
      if (!h || !h.cards.length) { hidePeek(); return; }
      pk.innerHTML = `<div class="pk-title">${nickSpan(v, i, esc(v.players[i].name))} — ${h.pts} оч.</div><div class="pk-cards"></div>`;
      const wrap = pk.querySelector('.pk-cards');
      sortByPoints(h.cards, v.fx).forEach(c => wrap.appendChild(cardEl(c)));
      pk.classList.remove('hidden');
      const r = row.getBoundingClientRect(), pw = pk.offsetWidth, ph = pk.offsetHeight;
      let y = r.top - ph - 8;
      if (y < 8) y = r.bottom + 8;
      pk.style.left = Math.max(8, Math.min(innerWidth - pw - 8, r.left + r.width / 2 - pw / 2)) + 'px';
      pk.style.top = Math.max(8, Math.min(innerHeight - ph - 8, y)) + 'px';
      App.peekRow = row;
      return;
    }
    const e = v && v.feed && v.feed[+row.dataset.k];
    const cards = e ? peekCards(e, v) : [];
    if (!cards.length) { hidePeek(); return; }
    pk.innerHTML = `<div class="pk-title">${feedHTML(e, v)}</div><div class="pk-cards"></div>`;
    pk.querySelector('.pk-title').querySelectorAll('.card').forEach(x => x.remove());
    const wrap = pk.querySelector('.pk-cards');
    cards.forEach(c => wrap.appendChild(cardEl(c)));
    pk.classList.remove('hidden');
    const r = row.getBoundingClientRect(), pw = pk.offsetWidth, ph = pk.offsetHeight;
    const phone = !matchMedia('(hover: hover)').matches || innerWidth <= 600;
    let x, y;
    if (phone) { x = (innerWidth - pw) / 2; y = r.top - ph - 8; if (y < 8) y = r.bottom + 8; }
    else { x = r.left - pw - 10; y = r.top + r.height / 2 - ph / 2; }
    pk.style.left = Math.max(8, Math.min(innerWidth - pw - 8, x)) + 'px';
    pk.style.top = Math.max(8, Math.min(innerHeight - ph - 8, y)) + 'px';
    App.peekRow = row;
  }
  function hidePeek() { $('#peek').classList.add('hidden'); App.peekRow = null; }

  function toggleSel(c) {
    const v = App.view;
    if (!v || v.turn !== v.seat || (v.phase !== 'play' && v.phase !== 'cover')) return;
    const idx = App.sel.indexOf(c.id);
    if (idx === 0) App.sel = [];
    else if (idx > 0) App.sel.splice(idx, 1);
    else if (!App.sel.length) {
      if (!v.playable.includes(c.id)) { toast(v.phase === 'cover' ? 'Треба накрити шістку цієї ж масті' : v.demand ? `Замовлено ${E.SUIT_NAME[v.demand]}` : 'Ця карта не підходить'); return; }
      App.sel = [c.id];
    } else {
      const first = v.hand.find(x => x.id === App.sel[0]);
      if (c.r === first.r) App.sel.push(c.id);
      else if (v.playable.includes(c.id)) App.sel = [c.id];
      else return;
    }
    renderGame(v);
  }

  function playSel() {
    if (!App.sel.length) return;
    const ids = App.sel.slice();
    App.sel = [];
    act({ type: 'play', cards: ids });
  }

  // ---------- вікна, яких вимагає гра ----------
  function renderPhaseModal(v) {
    const mine = v.turn === v.seat;
    const key = [v.round, v.phase, v.turn, v.seat, v.log.length].join('|');
    if (key === App.phaseKey) return;
    App.phaseKey = key;
    const box = $('#modal-phase'), m = box.querySelector('.modal');
    let html = '';

    if (mine && v.phase === 'suit') {
      // показуємо, які саме карти кожної масті в руці (найдорожчі — першими), щоб скинути більші очки
      const byS = s => v.hand.filter(c => c.s === s && c.r !== 'J')
        .sort((a, b) => E.cardPoints(b, v.fx) - E.cardPoints(a, v.fx) || E.RANKS.indexOf(b.r) - E.RANKS.indexOf(a.r));
      const pts = s => byS(s).reduce((a, c) => a + E.cardPoints(c, v.fx), 0);
      const best = Math.max(...E.SUITS.map(pts));
      const jacks = v.hand.filter(c => c.r === 'J');
      html = `<h2>Яку масть замовити?</h2><div class="suit-pick">` + ['H', 'D', 'S', 'C'].map(s => {
        const cs = byS(s), p = pts(s);
        return `<button data-suit="${s}" class="sp-row-btn${isRed(s) ? ' red' : ''}${p && p === best ? ' best' : ''}">
          <span class="sp-sym">${E.SUIT_SYM[s]}</span>
          <span class="sp-info"><b>${E.SUIT_NAME[s]}</b><small>${cs.length ? (cs.length === 1 ? '1 карта' : cs.length + ' ' + E.cardsWord(cs.length)) + (p ? ' · ' + p + ' оч.' : '') : 'немає'}</small></span>
          <span class="sp-cards">${cs.map(c => cardHTML(c, 'mini')).join('')}</span>
          ${p && p === best ? '<span class="sp-best">найбільше очок</span>' : ''}</button>`;
      }).join('') + '</div>'
        + (jacks.length ? `<p class="muted small">Ще ${jacks.length} ${jacks.length === 1 ? 'валет' : 'валети'} у руці — кладеться на будь-яку масть.</p>` : '');
    } else if (mine && v.phase === 'eight') {
      const pd = v.pending || { r: '8', n: 2, g: 0 };
      const fx = E.normFx(v.fx), g = fx[pd.r][pd.g] || fx[pd.r][0], f = g, n = pd.n;
      const P = v.players, N = P.length;
      const next = P[(v.seat + 1) % N].name;
      const many = []; for (let k = 1; k <= n; k++) many.push(P[(v.seat + 1 + (k - 1) % (N - 1)) % N].name);
      const what = cnt => [f.take ? `бере ${cnt} ${E.cardsWord(cnt)}` : '', f.skip ? 'пропускає хід' : ''].filter(Boolean).join(' і ');
      html = `<h2>Ви кинули ${n} × ${fxName(pd.r, g)}</h2><div class="choice">
        <button class="btn" data-eight="one"><b>Одному: ${esc(next)} ${what(f.take * n)}</b>за всі ${n} карти разом</button>
        <button class="btn" data-eight="spread"><b>По черзі ${n} гравцям</b>${esc(many.join(' → '))} — кожен ${what(f.take)}</button>
      </div>`;
    } else if (mine && v.phase === 'bridge') {
      html = `<h2>«Брідж»?</h2>
        <p>На столі ${v.run.n} × ${E.RANK_SHORT[v.run.r]} підряд. Якщо скажете «Брідж», усі відкривають карти й рахують очки.</p>
        <p>У вас у руці: <b>${E.handPoints(v.hand, v.fx)}</b> оч. (${v.hand.length} ${E.cardsWord(v.hand.length)}).</p>
        <div class="row"><button class="btn" data-bridge="0">Грати далі</button><button class="btn primary" data-bridge="1">Брідж!</button></div>`;
    } else if ((v.phase === 'roundOver' || v.phase === 'matchOver') && v.result) {
      html = resultHTML(v);
    }

    if (!html) { box.classList.add('hidden'); m.innerHTML = ''; return; }
    m.innerHTML = html;
    m.classList.toggle('wide', v.phase === 'roundOver' || v.phase === 'matchOver');
    box.classList.remove('hidden');
  }

  function resultHTML(v) {
    const r = v.result, P = v.players, match = v.phase === 'matchOver';
    let title;
    // як саме закінчилось: у кого закінчились карти / хто кинув що й сказав «Брідж» / ніхто не може ходити
    const who = P[r.by] ? nickSpan(v, r.by, esc(P[r.by].name)) : '';
    const how = !P[r.by] || r.reason === 'stuck' ? 'ніхто не може походити, а колода порожня'
      : r.reason === 'bridge' ? `${who} кинув${r.last ? ` <span class="res-card">${cardHTML(r.last, 'mini')}</span>` : ''} і сказав «Брідж!»`
      : `у ${who} закінчились карти`;
    title = `<span class="res-head">${match ? 'Гра закінчилась' : `Роздача ${v.round} закінчилась`}:</span> ${how}`;
    const rows = P.map((p, i) => i).sort((a, b) => P[b].total - P[a].total).map(i => {
      const p = P[i], h = r.hands[i];
      const cls = (match && (r.losers || []).includes(i) ? 'lose' : '') + (p.total >= v.limit ? ' over' : '');
      return `<tr class="${cls}"><td>${esc(p.name)}${i === v.seat ? ' <span class="muted">(ви)</span>' : ''}</td>
        <td><div class="cards${h.cards.length ? ' res-cards' : ''}" data-res="${i}">${sortByPoints(h.cards, v.fx).map(c => cardHTML(c, 'mini')).join('') || '<span class="muted">—</span>'}</div></td>
        <td class="num">+${h.pts}</td><td class="num">${p.total}</td></tr>`;
    }).join('');
    const host = App.role === 'host';
    const btns = host
      ? (match ? '<button class="btn primary" data-host="lobby">Нова гра</button>' : '<button class="btn primary" data-host="next">Наступна роздача</button>')
      : '<span class="muted">Чекаємо на хоста…</span>';
    return `<div class="big-msg">${title}</div>
      <table class="res-table res-main"><tr><th>Гравець</th><th>Карти в руці</th><th class="num">За роздачу</th><th class="num">Всього</th></tr>${rows}</table>
      <p class="muted small">Гра до ${v.limit} очок — програє той, у кого найбільше.</p>
      <div class="row">${btns}</div>`;
  }

  // ---------- вікна, які відкриває гравець ----------
  function openInfo(kind) {
    const box = $('#modal-info'), m = box.querySelector('.modal');
    let html = '<button class="btn small close" data-close>✕</button>';
    const v = App.view;
    if (kind === 'rules') html += rulesHTML();
    else if (kind === 'score' && v) {
      const order = v.players.map((p, i) => ({ p, i })).sort((a, b) => b.p.total - a.p.total);
      html += `<h2>Рахунок</h2><table class="res-table"><tr><th>#</th><th>Гравець</th><th class="num">Карт</th><th class="num">Очки</th></tr>`
        + order.map((o, k) => `<tr><td>${k + 1}</td><td>${o.p.isBot ? '🤖 ' : ''}${esc(o.p.name)}${o.i === v.seat ? ' <span class="muted">(ви)</span>' : ''}</td>
          <td class="num">${o.p.count}</td><td class="num">${o.p.total}</td></tr>`).join('')
        + `</table><p class="muted small">Гра до ${v.limit} очок. Роздача ${v.round}.</p>`;
    } else if (kind === 'look') {
      html += lookHTML();
    } else if (kind === 'fx') {
      const host = App.role === 'host', editable = host && !H.game;
      const fx = (App.view && App.view.fx) || (host ? H.fx : App.lobby && App.lobby.fx) || E.DEFAULT_FX;
      html += fxModalHTML(E.normFx(fx), editable);
    } else if (kind === 'players') {
      if (App.role !== 'host') { box.classList.add('hidden'); return; }
      const inGame = !!H.game;
      // спершу люди (хост першим), під ними боти; номери місць лишаються справжні
      const rows = H.seats.map((s, i) => [s, i]).sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]);
      html += `<div class="pl-tools">
          ${inGame ? `<button class="btn small icon-btn${H.paused ? ' on' : ''}" data-pause title="${H.paused ? 'Продовжити гру' : 'Пауза — якщо хтось відійшов'}">${H.paused ? '▶' : '⏸'}</button>` : ''}
          <button class="btn small icon-btn${H.savedAt ? ' saved' : ''}" data-savegame title="Зберегти гру, щоб повернутися пізніше">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3"/><rect x="8" y="13" width="8" height="6" rx="1"/></svg></button>
        </div>`;
      html += '<h2>Гравці</h2>' + (H.paused ? '<p class="pl-paused">⏸ Гра на паузі</p>' : '')
        + (H.savedAt ? `<p class="muted small">💾 Збережено ${new Date(H.savedAt).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>` : '')
        + '<div class="plist">' + rows.map(([s, i]) => {
        const p = inGame && H.game.players[i];
        const state = s.kind === 'host' ? 'хост (ви)' : s.kind === 'bot' ? 'бот'
          : s.online ? 'у грі' : s.auto ? 'вийшов — грає бот' : 'вийшов з гри';
        const btns = s.kind === 'host' ? '' : `
          <button class="btn small danger" data-kick="${i}">Кікнути</button>
          ${s.kind === 'human' ? `
          <button class="btn small" data-tobot="${i}" ${inGame && !s.online && !s.auto ? '' : 'disabled'}
            title="Можна, коли гравець вийшов з гри">Передати боту</button>
          <button class="btn small" data-tohost="${i}" ${s.online ? '' : 'disabled'}>Передати хост</button>` : ''}`;
        return `<div class="pl-row${s.kind === 'human' && !s.online ? ' off' : ''}">
          <div class="pl-who"><span class="ico">${s.kind === 'host' ? '👑' : s.kind === 'bot' || s.auto ? '🤖' : '👤'}</span>
            <b>${esc(s.name)}</b><span class="muted small">${state}${p ? ` · ${p.hand.length} ${E.cardsWord(p.hand.length)}` : ''}</span></div>
          <div class="pl-btns">${btns}</div></div>`;
      }).join('') + H.specs.map(x => `<div class="pl-row"><div class="pl-who"><span class="ico">👁</span><b>${esc(x.name)}</b>
          <span class="muted small">глядач — зайде замість бота після роздачі</span></div>
          <div class="pl-btns"><button class="btn small danger" data-kickspec="${esc(x.token)}">Кікнути</button></div></div>`).join('')
        + `</div><p class="muted small">«Кікнути» — гравець вибуває, його карти замішуються в колоду.
        «Передати боту» — лише за того, хто вийшов з гри; коли він повернеться, місце знову його.</p>`;
    } else if (kind === 'log' && v) {
      // усі ніки кольорові (свій — червоний у рамці); довші імена шукаємо першими
      const names = v.players.map((p, i) => ({ name: esc(p.name), i })).sort((a, b) => b.name.length - a.name.length);
      const byName = new Map(names.map(x => [x.name, x.i]));
      const alt = names.map(x => x.name.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')).join('|');
      const re = alt ? new RegExp('(?<![\\p{L}\\d])(?:' + alt + ')(?![\\p{L}\\d])', 'gu') : null;
      html += '<h2>Журнал</h2><div class="logview">' + v.log.map(l =>
        `<div class="${l.startsWith('—') ? 'sep' : ''}">${re ? esc(l).replace(re, m => nickSpan(v, byName.get(m), m)) : esc(l)}</div>`).join('') + '</div>';
    } else if (kind === 'menu') {
      const host = App.role === 'host';
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-acct><b>👤 Акаунт: ${esc(Account.login || '—')}</b>Логін і PIN — один на всі ігри.</button>
        <button class="btn" data-open="rules"><b>Правила гри</b>Як ходити, спецкарти, очки.</button>
        <button class="btn" data-open="look"><b>Вигляд столу</b>Фон столу й сорочка карт — лише для вас.</button>
        <button class="btn" data-open="fx"><b>Штрафи карт</b>Що робить кожна карта в цій грі.</button>
        <button class="btn" data-menu="leave"><b>Вийти на головний екран</b>${host ? 'Гра збережеться — продовжити можна кнопкою «Продовжити як хост».' : 'Повернутися можна з головного екрана.'}</button>
        ${host && H.game ? '<button class="btn" data-menu="lobby"><b>Завершити гру → у лобі</b>Рахунок обнулиться, гравці залишаться в кімнаті.</button>' : ''}
      </div>`;
    } else return;
    App.infoKind = kind;
    m.innerHTML = html;
    m.classList.toggle('wide', kind === 'rules' || kind === 'players' || kind === 'fx' || kind === 'look');
    if (kind === 'look') paintLookTiles(m);
    box.classList.remove('hidden');
    const lv = m.querySelector('.logview');
    if (lv) lv.scrollTop = lv.scrollHeight;
  }

  // правила: <span class="rc" data-c="KS"></span> → справжня карта
  function rulesHTML() {
    const t = document.createElement('div');
    t.innerHTML = $('#rules-tpl').innerHTML;
    const fxT = t.querySelector('#rules-fx');
    const curFx = E.normFx((App.view && App.view.fx) || (App.role === 'host' ? H.fx : App.lobby && App.lobby.fx));
    if (fxT) fxT.innerHTML = fxRows(curFx);
    const ptsT = t.querySelector('#rules-pts');
    if (ptsT) ptsT.innerHTML = ptsRows(curFx);
    t.querySelectorAll('.rc').forEach(x => {
      const code = x.dataset.c, s = code.slice(-1), r = code.slice(0, -1);
      x.outerHTML = cardHTML({ r, s, id: 'rule-' + code }, 'rcard');
    });
    return t.innerHTML;
  }

  function copyLink() {
    const code = App.code;
    const isFile = location.protocol === 'file:';
    const text = isFile ? code : location.origin + location.pathname + '?room=' + code;
    const done = () => toast(isFile ? `Код ${code} скопійовано. Посилання з'явиться, коли гра буде на сайті.` : 'Посилання скопійовано — надішліть його друзям');
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast(text, 6000); }
    ta.remove();
  }

  // ---------- події ----------
  function bindEvents() {
    $('#btn-copy').onclick = copyLink;
    $('#btn-addbot').onclick = hostAddBot;
    $('#btn-start').onclick = hostStart;
    $('#btn-leave').onclick = leave;
    $('#btn-home').onclick = () => { leave(); if (window.showGames) window.showGames(); };
    const setLimit = val => {
      if (App.role !== 'host') return;
      H.limit = Math.max(10, Math.min(99999, Math.round(+val || 200)));
      $('#in-limit').value = H.limit;
      hostChanged();
    };
    // лише цифри, без стрілочок
    $('#in-limit').addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, ''); });
    $('#in-limit').addEventListener('change', e => setLimit(e.target.value));
    $('#in-limit').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
    document.querySelector('.presets').addEventListener('click', e => {
      const b = e.target.closest('[data-limit]');
      if (b) setLimit(b.dataset.limit);
    });
    $('#l-seats').addEventListener('click', e => {
      const b = e.target.closest('[data-rm]');
      if (b) hostRemoveSeat(+b.dataset.rm);
      const t = e.target.closest('[data-tohost]');
      if (t) hostTransfer(+t.dataset.tohost);
    });
    $('#btn-play').onclick = playSel;
    $('#btn-draw').onclick = () => act({ type: 'draw' });
    renderSoundBtn();
    $('#btn-sound').onclick = () => {
      App.sound = !App.sound;
      localStorage.setItem('bridge.sound', App.sound ? '1' : '0');
      renderSoundBtn();
      if (App.sound) ding();
    };
    $('#deck').onclick = () => { if (App.view && App.view.canDraw) act({ type: 'draw' }); };
    $('#btn-menu').onclick = () => openInfo('menu');
    $('#btn-games').onclick = () => { if (window.showGames) window.showGames(); };
    // «Ходи» на телефоні — шторка справа
    const setMoves = open => {
      App.movesOpen = open;
      document.body.classList.toggle('moves-open', open);
      $('#moves-tab').classList.remove('ping');
      if (open) { const f = $('#feed'); f.scrollTop = f.scrollHeight; }
    };
    $('#moves-tab').onclick = () => setMoves(!App.movesOpen);
    // на телефоні розкладка гравців залежить від ширини
    addEventListener('resize', () => { if (App.view && !$('#game').classList.contains('hidden')) renderGame(App.view); });
    const feedBox = $('#feed');
    feedBox.addEventListener('scroll', () => {
      if (App.unread && feedBox.scrollHeight - feedBox.scrollTop - feedBox.clientHeight < 40) { App.unread = 0; updateUnread(); }
    });
    $('#feed-new').onclick = () => { feedBox.scrollTop = feedBox.scrollHeight; App.unread = 0; updateUnread(); };
    // збільшені карти ходу: на ПК — при наведенні, на телефоні — натиском (будь-де ще — закрити)
    const canHover = () => matchMedia('(hover: hover)').matches && innerWidth > 600;
    feedBox.addEventListener('mouseover', e => {
      if (!canHover()) return;
      const row = e.target.closest('.fd.has-cards');
      if (row && row !== App.peekRow) showPeek(row);
      else if (!row && App.peekRow) hidePeek();
    });
    feedBox.addEventListener('mouseleave', () => { if (canHover()) hidePeek(); });
    // вікно результатів: наведення на карти гравця — збільшені
    $('#modal-phase').addEventListener('mouseover', e => {
      if (!canHover()) return;
      const row = e.target.closest('.res-cards');
      if (row && row !== App.peekRow) showPeek(row);
      else if (!row && App.peekRow && App.peekRow.dataset.res != null) hidePeek();
    });
    $('#modal-phase').addEventListener('mouseleave', () => { if (canHover() && App.peekRow && App.peekRow.dataset.res != null) hidePeek(); });
    document.addEventListener('click', e => {
      if (canHover()) return;
      const row = e.target.closest('#feed .fd.has-cards, #modal-phase .res-cards');
      if (App.peekRow) {
        const same = row === App.peekRow;
        hidePeek();
        // перший натиск лише закриває перегляд (шторку не чіпаємо)
        if (!row || same) { e.stopPropagation(); e.preventDefault(); return; }
      }
      if (row) showPeek(row);
    }, true);
    // натиск будь-де поза шторкою — ховає її (і не натискає те, що під ним)
    $('#moves-backdrop').onclick = () => setMoves(false);
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]');
      if (o) openInfo(o.dataset.open);
    });
    $('#modal-info').addEventListener('click', e => {
      if (e.target.id === 'modal-info' || e.target.closest('[data-close]')) { $('#modal-info').classList.add('hidden'); App.fxEdit = null; renderFxSheet(); return; }
      if (e.target.closest('[data-acct]')) { $('#modal-info').classList.add('hidden'); Account.open(); return; }
      const kb = e.target.closest('[data-kick]');
      if (kb) {
        // два натиски — щоб не кікнути випадково
        if (!kb.dataset.armed) { kb.dataset.armed = '1'; kb.textContent = 'Точно кікнути?'; return; }
        hostKick(+kb.dataset.kick); return;
      }
      const ks = e.target.closest('[data-kickspec]');
      if (ks) {
        const k = H.specs.findIndex(x => x.token === ks.dataset.kickspec);
        if (k >= 0) { const sp = H.specs.splice(k, 1)[0]; send(sp.conn, { t: 'kicked' }); setTimeout(() => { try { sp.conn.close(); } catch (e) { /* ignore */ } }, 500); hostChanged(); }
        return;
      }
      if (e.target.closest('[data-fx-reset]') && App.role === 'host' && !H.game) { App.fxEdit = null; H.fx = E.normFx(); hostChanged(); openInfo('fx'); return; }
      // редактор карти: натиск на рядок
      const it = e.target.closest('[data-fxedit]');
      if (it && !e.target.closest('.fx-ptsbox') && App.role === 'host' && !H.game) {
        const k = it.dataset.fxedit, gi = +it.dataset.gi, g0 = H.fx[k][gi];
        App.fxEdit = { k, gi, sel: g0.suits.split(''), g: { take: g0.take, skip: g0.skip, rev: g0.rev, cover: g0.cover, suit: g0.suit, multi: g0.multi } };
        renderFxSheet(); return;
      }
      const lk = e.target.closest('[data-look]');
      if (lk) { setLook({ [lk.dataset.look]: lk.dataset.key }); return; }
      const ld = e.target.closest('[data-look-del]');
      if (ld) {
        const w = ld.dataset.lookDel;
        localStorage.removeItem(w === 'table' ? LS_LOOK_TABLE : LS_LOOK_BACK);
        setLook({ [w]: w === 'table' ? 'green' : 'red' });
        return;
      }
      if (e.target.closest('[data-pause]') && App.role === 'host') { hostTogglePause(); return; }
      if (e.target.closest('[data-savegame]') && App.role === 'host') { hostSaveGame(); return; }
      const bb = e.target.closest('[data-tobot]');
      if (bb) { hostGiveBot(+bb.dataset.tobot); return; }
      const hb = e.target.closest('[data-tohost]');
      if (hb) { hostTransfer(+hb.dataset.tohost); return; }
      const mb = e.target.closest('[data-menu]');
      if (!mb) return;
      $('#modal-info').classList.add('hidden');
      if (mb.dataset.menu === 'leave') leave();
      if (mb.dataset.menu === 'lobby') hostToLobby();
    });
    // штрафи карт: хост змінює в лобі
    document.addEventListener('click', e => {
      if (e.target.closest('#pause-banner [data-pause]') && App.role === 'host') hostTogglePause();
    });
    $('#modal-info').addEventListener('change', e => {
      const up = e.target.closest('[data-upload]');
      if (up) { uploadLook(up.dataset.upload, up.files && up.files[0]); return; }
      const x = e.target.closest('[data-k][data-f]');
      if (!x || App.role !== 'host' || H.game) return;
      const k = x.dataset.k, gi = +x.dataset.gi, f = x.dataset.f;
      if (f === 'take') hostSetFx(k, gi, { take: +x.value });
      if (f === 'skip') hostSetFx(k, gi, { skip: x.checked });
      if (f === 'rev') hostSetFx(k, gi, { rev: x.checked });
      if (f === 'multi') hostSetFx(k, gi, { multi: x.value });
      if (f === 'special') hostSetFx(k, gi, { cover: x.value === 'cover', suit: x.value === 'suit' });
      if (f === 'pts') hostSetFx(k, gi, { pts: +String(x.value).replace(/\D/g, '') || 0 });
    });
    $('#modal-phase').addEventListener('click', e => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.suit) act({ type: 'suit', suit: t.dataset.suit });
      else if (t.dataset.eight) act({ type: 'eight', mode: t.dataset.eight });
      else if (t.dataset.bridge) act({ type: 'bridge', call: t.dataset.bridge === '1' });
      else if (t.dataset.host === 'next') hostNextRound();
      else if (t.dataset.host === 'lobby') hostToLobby();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (App.fxEdit) { App.fxEdit = null; renderFxSheet(); return; }
        const mi = $('#modal-info');
        if (!mi.classList.contains('hidden')) mi.classList.add('hidden');
        else if (App.role) openInfo('menu');
        return;
      }
      if (!App.view || e.target.tagName === 'INPUT') return;
      if (e.key === 'Enter' && App.sel.length) playSel();
    });
  }

  // наступник: хост мовчить 20 с (вилетів, а не просто перезавантажив сторінку) — підхоплюємо гру
  setInterval(() => {
    if (App.role === 'client' && App.backup && App.hostLostAt && Date.now() - App.hostLostAt > 20000) clientFailover();
  }, 1000);

  // ---------- запуск ----------
  if (typeof Peer === 'undefined') {
    document.addEventListener('DOMContentLoaded', () => toast('Не вдалося завантажити PeerJS — перевірте інтернет', 8000));
  }
  const live = Account.live('bridge');   // до першого renderAll — він перезапише
  initStart();
  bindEvents();
  renderAll();
  // оновили сторінку посеред гри — одразу назад у кімнату
  if (live && live.code && Account.ok) {
    const r = loadRooms().find(x => x.code === live.code);
    if (live.role === 'host' && r && r.state) hostResume(r.state);
    else if (live.role === 'client') clientJoin(live.code, cleanName($('#in-name').value) || cleanName(Account.name) || (r && r.name) || 'Гравець');
  }
  // для тестів (tests/e2e.html) і налагодження з консолі
  window.BridgeDebug = { App, H, act, hostAddBot, hostStart, hostNextRound, hostChanged, hostKick, hostTransfer, openInfo, showPeek, leave, upsertRoom, hostTogglePause, hostSaveGame, hostResume, hostCountdown, renderWinner, confetti };
})();

/* Інтерфейс + логіка хоста/гравця.
 * Хост тримає справжній стан гри (Engine) у своєму браузері, керує ботами
 * і кожному гравцю надсилає лише його «вигляд» (Engine.view). */
(function () {
  'use strict';
  const E = window.Engine, Bot = window.Bot, Net = window.Net;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'bridge.host.v1', LS_CLIENT = 'bridge.client.v1', LS_NAME = 'bridge.name';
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

  const phoneMQ = window.matchMedia('(max-width: 600px)');
  const isPhone = () => phoneMQ.matches;
  phoneMQ.addEventListener('change', () => { if (App.view) renderGame(App.view); });

  function show(id) { ['start', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id)); }

  // ---------- малюнки для В, Д, К, Т (власні SVG) ----------
  const ROBE = { S: '#24407a', C: '#1f6b3c', H: '#b3261e', D: '#c25a12' };
  const GOLD = '#e8b440', GOLD_D = '#a87a12', SKIN = '#f3cfae', INK = '#3a2a1c';
  const artCache = {};
  function faceArt(r, s) {
    const key = r + s;
    if (artCache[key]) return artCache[key];
    const robe = ROBE[s], sym = E.SUIT_SYM[s], sc = isRed(s) ? '#c62828' : '#1b1b1b';
    const frame = `<rect x="1.5" y="1.5" width="57" height="77" rx="6" fill="#fff8e6" stroke="${GOLD}" stroke-width="2.5"/>`;
    const eyes = (y) => `<circle cx="26.5" cy="${y}" r="1.3" fill="${INK}"/><circle cx="33.5" cy="${y}" r="1.3" fill="${INK}"/>`;
    const chest = `<text x="30" y="73" font-size="13" text-anchor="middle" fill="${GOLD}" font-family="Georgia,serif">${sym}</text>`;
    let body = '';
    if (r === 'K') {
      body = `<path d="M6 79 Q8 52 30 49 Q52 52 54 79 Z" fill="${robe}"/>
        <path d="M30 49 L30 79" stroke="${GOLD}" stroke-width="3"/>
        <path d="M14 58 Q30 64 46 58" stroke="#fff" stroke-width="3" fill="none" opacity=".8"/>
        <circle cx="30" cy="34" r="10.5" fill="${SKIN}"/>${eyes(32)}
        <path d="M20 36 Q22 54 30 55 Q38 54 40 36 Q35 41 30 40 Q25 41 20 36 Z" fill="#7a4a24"/>
        <path d="M19 26 L18 12 L24 19 L30 9 L36 19 L42 12 L41 26 Z" fill="${GOLD}" stroke="${GOLD_D}" stroke-width="1"/>
        <circle cx="30" cy="20" r="2" fill="${robe}"/>${chest}`;
    } else if (r === 'Q') {
      body = `<path d="M17 42 Q15 20 30 19 Q45 20 43 42 L46 60 L14 60 Z" fill="#5a3218"/>
        <path d="M7 79 Q9 54 30 51 Q51 54 53 79 Z" fill="${robe}"/>
        <path d="M22 52 Q30 62 38 52" stroke="${GOLD}" stroke-width="2.5" fill="none"/>
        <circle cx="30" cy="35" r="9.5" fill="${SKIN}"/>${eyes(34)}
        <path d="M27 40 Q30 42 33 40" stroke="#b3261e" stroke-width="1.4" fill="none"/>
        <path d="M21 25 L24 17 L27 22 L30 13 L33 22 L36 17 L39 25 Z" fill="${GOLD}" stroke="${GOLD_D}" stroke-width="1"/>
        <circle cx="30" cy="17" r="1.8" fill="${robe}"/>${chest}`;
    } else if (r === 'J') {
      body = `<path d="M8 79 Q10 54 30 51 Q50 54 52 79 Z" fill="${robe}"/>
        <path d="M18 54 L30 62 L42 54" stroke="#fff" stroke-width="3" fill="none" opacity=".85"/>
        <circle cx="30" cy="37" r="9.5" fill="${SKIN}"/>${eyes(36)}
        <path d="M26 41 Q30 43.5 34 41" stroke="${INK}" stroke-width="1.6" fill="none"/>
        <path d="M17 32 Q17 19 31 19 Q44 20 43 31 Q30 27 17 32 Z" fill="${robe}" stroke="${GOLD}" stroke-width="1.5"/>
        <path d="M40 23 Q54 10 50 30" stroke="${GOLD}" stroke-width="2.5" fill="none" stroke-linecap="round"/>${chest}`;
    } else {
      body = `<circle cx="30" cy="40" r="23" fill="none" stroke="${GOLD}" stroke-width="2"/>
        <circle cx="30" cy="40" r="19" fill="none" stroke="${GOLD}" stroke-width="1" stroke-dasharray="2 2.5"/>
        <text x="30" y="55" font-size="40" text-anchor="middle" fill="${sc}" font-family="Georgia,serif">${sym}</text>`;
    }
    return (artCache[key] = `<svg viewBox="0 0 60 80" aria-hidden="true">${frame}${body}</svg>`);
  }

  function cardEl(c, extra) {
    const d = document.createElement('div');
    d.className = 'card' + (isRed(c.s) ? ' red' : '') + (extra ? ' ' + extra : '');
    const r = E.RANK_SHORT[c.r], s = E.SUIT_SYM[c.s];
    const face = c.r === 'J' || c.r === 'Q' || c.r === 'K' || c.r === 'A';
    d.innerHTML = `<span class="c-tl">${r}<br>${s}</span>`
      + (face ? `<span class="c-mid art">${faceArt(c.r, c.s)}</span>` : `<span class="c-mid">${s}</span>`)
      + `<span class="c-br">${r}<br>${s}</span>`;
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

    $('#btn-create').onclick = () => { const n = needName(); if (n) hostCreate(n); };
    $('#btn-join').onclick = () => {
      const n = needName();
      if (!n) return;
      const code = Net.normCode($('#in-code').value);
      if (code.length < 4) { toast('Введіть код кімнати'); $('#in-code').focus(); return; }
      clientJoin(code, n);
    };
    $('#in-code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });
  }

  function needName() {
    const n = cleanName($('#in-name').value);
    if (!n) { toast("Введіть своє ім'я"); $('#in-name').focus(); return null; }
    localStorage.setItem(LS_NAME, n);
    return n;
  }

  function renderResume() {
    const box = $('#resume');
    box.innerHTML = '';
    const h = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT);
    if (h && h.code) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = `Продовжити як хост — кімната ${h.code}` + (h.game ? ` (роздача ${h.game.round})` : '');
      b.onclick = () => hostResume(h);
      const f = document.createElement('button');
      f.className = 'btn link small';
      f.textContent = 'забути цю гру';
      f.onclick = () => { localStorage.removeItem(LS_HOST); renderResume(); };
      box.append(b, f);
    }
    if (c && c.code && (!h || h.code !== c.code)) {
      const b = document.createElement('button');
      b.className = 'btn';
      b.textContent = `Повернутися в кімнату ${c.code}`;
      b.onclick = () => clientJoin(c.code, cleanName($('#in-name').value) || c.name);
      box.append(b);
    }
    box.classList.toggle('hidden', !box.children.length);
  }

  // =====================================================================
  //                               ХОСТ
  // =====================================================================
  const isBotSeat = s => s.kind === 'bot' || !!s.auto;

  function hostCreate(name) {
    const prev = loadJSON(LS_HOST);
    App.code = Net.makeCode();
    H.seats = [{ token: 'host', name, kind: 'host', online: true }];
    H.game = null;
    H.limit = (prev && prev.limit) || 200;
    hostOpen(true);
  }

  function hostResume(saved) {
    App.code = saved.code;
    H.limit = saved.limit || 200;
    H.seats = saved.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    if (!saved.game) H.seats = H.seats.filter(s => s.kind !== 'human');
    H.seats[0].name = cleanName($('#in-name').value) || H.seats[0].name;
    H.game = saved.game || null;
    hostOpen(false);
  }

  function hostOpen(fresh) {
    App.role = 'host';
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
            hostChanged();
            reopen(100);
            return;
          }
          H.tries++;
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
      if (!token) return;
      const i = H.seats.findIndex(s => s.kind === 'human' && s.token === token);
      if (i >= 0) {
        const s = H.seats[i];
        if (s.conn && s.conn !== conn) try { s.conn.close(); } catch (e) { /* ignore */ }
        s.conn = conn;
        s.online = true;
        if (s.auto) toast(`${s.name} повернувся — місце знову за ним`);
        s.auto = false;
        if (!H.game) s.name = uniqName(name, i);
        hostChanged();
        return;
      }
      if (H.game) {
        send(conn, { t: 'err', msg: 'Гра вже йде. Попросіть хоста почати нову.', fatal: true });
        setTimeout(() => conn.close(), 800);
        return;
      }
      if (H.seats.length >= E.MAX_PLAYERS) {
        send(conn, { t: 'err', msg: 'Кімната заповнена (максимум 12).', fatal: true });
        setTimeout(() => conn.close(), 800);
        return;
      }
      const s = { token, name: uniqName(name), kind: 'human', conn, online: true };
      H.seats.push(s);
      toast(`${s.name} приєднується`);
      hostChanged();
      return;
    }
    const i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) return;
    if (d.t === 'act') hostAct(i, d.a);
  }

  function hostOnClose(conn) {
    const i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) return;
    const s = H.seats[i];
    s.conn = null;
    s.online = false;
    if (!H.game) { H.seats.splice(i, 1); toast(`${s.name} вийшов`); }
    else toast(`${s.name} відключився. Його місце можна віддати боту.`, 4000);
    hostChanged();
  }

  function send(conn, d) { try { if (conn && conn.open) conn.send(d); } catch (e) { /* ignore */ } }

  function hostAct(i, a) {
    if (!H.game) return;
    const err = E.act(H.game, i, a);
    if (err) {
      if (i === 0) toast(err);
      else send(H.seats[i].conn, { t: 'err', msg: err });
      return;
    }
    hostChanged();
  }

  function hostChanged() {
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
  }

  function hostSave() {
    try {
      localStorage.setItem(LS_HOST, JSON.stringify({
        code: App.code, limit: H.limit, game: H.game, ts: Date.now(),
        seats: H.seats.map(({ conn, ...s }) => s),
      }));
    } catch (e) { /* переповнене сховище — не критично */ }
  }

  function lobbyPayload() {
    return { code: App.code, limit: H.limit, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })) };
  }

  function gameView(i) {
    const v = E.view(H.game, i);
    v.seats = H.seats.map(s => ({ kind: s.kind, auto: !!s.auto }));
    return v;
  }

  function hostBroadcast() {
    if (!H.game) {
      const L = lobbyPayload();
      H.seats.forEach((s, i) => { if (s.conn) send(s.conn, { t: 'lobby', lobby: { ...L, me: i } }); });
      App.lobby = { ...L, me: 0 };
      App.view = null;
    } else {
      H.seats.forEach((s, i) => { if (s.kind === 'human' && s.conn) send(s.conn, { t: 'view', v: gameView(i) }); });
      App.view = gameView(0);
    }
    renderAll();
  }

  function scheduleBot() {
    clearTimeout(H.botTimer);
    H.botTimer = null;
    const g = H.game;
    if (!g || g.phase === 'roundOver' || g.phase === 'matchOver') return;
    if (!isBotSeat(H.seats[g.turn])) return;
    // повільно, щоб люди встигали побачити, хто що кинув
    const delay = (g.phase === 'play' || g.phase === 'cover') ? 1700 + Math.random() * 700 : 1100;
    H.botTimer = setTimeout(botStep, delay);
  }

  function botStep() {
    const g = H.game;
    if (!g) return;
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
    if (H.game || i <= 0 || i >= H.seats.length) return;
    const s = H.seats[i];
    if (s.conn) { send(s.conn, { t: 'kicked' }); const c = s.conn; setTimeout(() => c.close(), 500); }
    H.seats.splice(i, 1);
    hostChanged();
  }
  function hostStart() {
    if (H.seats.length < E.MIN_PLAYERS) { toast('Потрібно щонайменше 2 гравці — додайте бота'); return; }
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: isBotSeat(s) })), { limit: H.limit });
    App.sel = [];
    hostChanged();
  }
  function hostNextRound() { if (H.game && !E.nextRound(H.game)) hostChanged(); }
  function hostToLobby() {
    H.game = null;
    H.seats = H.seats.filter(s => s.kind !== 'human' || s.online);
    H.seats.forEach(s => { s.auto = false; });
    hostChanged();
  }
  function hostToggleAuto(i) {
    const s = H.seats[i];
    if (!H.game || !s || s.kind !== 'human') return;
    s.auto = !s.auto;
    toast(s.auto ? `За ${s.name} тепер грає бот` : `${s.name} знову грає сам`);
    hostChanged();
  }

  // =====================================================================
  //                              ГРАВЕЦЬ
  // =====================================================================
  function clientJoin(code, name) {
    App.role = 'client';
    App.code = code;
    App.lobby = null;
    App.view = null;
    document.body.classList.remove('is-host');
    const saved = loadJSON(LS_CLIENT);
    const token = saved && saved.code === code && saved.token ? saved.token : rid();
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token }));
    App.netState = 'Підключення…';
    if (App.client) App.client.close();
    App.client = Net.join(code, {
      onOpen() { App.netState = 'Підключено до хоста'; App.client.send({ t: 'hello', name, token }); renderAll(); },
      onData: clientOnData,
      onLost() { App.netState = 'Зв’язок з хостом втрачено — перепідключаюсь…'; toast(App.netState); renderAll(); },
      onError(e) {
        App.netState = e.type === 'peer-unavailable'
          ? `Кімнату ${code} не знайдено. Перевірте код або чи відкрита гра в хоста. Повторюю…`
          : 'Проблема з мережею (' + e.type + '), повторюю…';
        renderAll();
      },
    });
    history.replaceState(null, '', location.pathname + '?room=' + code);
    renderAll();
  }

  function clientOnData(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'lobby') { App.lobby = d.lobby; App.view = null; renderAll(); }
    else if (d.t === 'view') { App.view = d.v; renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); if (d.fatal) leave(); }
    else if (d.t === 'kicked') { toast('Хост прибрав вас з кімнати', 4000); leave(); }
  }

  // =====================================================================
  //                       спільне: дії й вихід
  // =====================================================================
  function act(a) {
    if (App.role === 'host') hostAct(0, a);
    else if (App.client && !App.client.send({ t: 'act', a })) toast('Немає зв’язку з хостом');
  }

  function leave() {
    if (App.role === 'host') {
      clearTimeout(H.botTimer);
      clearTimeout(H.reopenTimer);
      H.reopenTimer = null;
      hostSave();
      H.seats.forEach(s => { if (s.conn) try { s.conn.close(); } catch (e) { /* ignore */ } });
      if (H.net) H.net.close();
      H.net = null;
      H.game = null;
    }
    if (App.client) App.client.close();
    App.client = null;
    App.role = null;
    App.view = null;
    App.lobby = null;
    App.phaseKey = '';
    $('#modal-phase').classList.add('hidden');
    $('#modal-info').classList.add('hidden');
    document.body.classList.remove('is-host');
    history.replaceState(null, '', location.pathname);
    renderResume();
    renderAll();
  }

  // =====================================================================
  //                             МАЛЮВАННЯ
  // =====================================================================
  function renderAll() {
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
    $('#l-seats').innerHTML = seats.length ? seats.map((s, i) => `
      <li class="${s.online ? '' : 'off'}">
        <span class="ico">${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : '👤'}</span>
        <span class="nm">${esc(s.name)}${L.me === i ? ' <span class="muted">(ви)</span>' : ''}${s.kind === 'bot' ? ' <span class="muted small">бот</span>' : ''}</span>
        ${host && i > 0 ? `<button class="btn small x" data-rm="${i}" title="Прибрати">✕</button>` : ''}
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

  function statusText(v) {
    const cur = v.players[v.turn], mine = v.turn === v.seat;
    const topCard = v.top[v.top.length - 1];
    switch (v.phase) {
      case 'play':
        if (!mine) return `Ходить <b>${esc(cur.name)}</b>…`;
        if (v.canDraw) return '<b>Ваш хід</b> — нема чим ходити, беріть з колоди';
        if (v.demand) return `Ваш хід — потрібна масть ${suitHTML(v.demand)} (або валет)`;
        return '<b>Ваш хід</b>';
      case 'cover':
        return mine ? `Накрийте шістку: ${E.SUIT_NAME[topCard.s]} ${suitHTML(topCard.s)} або інша 6` : `<b>${esc(cur.name)}</b> накриває шістку…`;
      case 'suit': return mine ? 'Оберіть масть' : `<b>${esc(cur.name)}</b> замовляє масть…`;
      case 'eight': return mine ? 'Оберіть, кому брати карти' : `<b>${esc(cur.name)}</b> вирішує, кому брати карти…`;
      case 'bridge': return mine ? 'На столі 4 однакові — казати «Брідж»?' : `<b>${esc(cur.name)}</b> вирішує: «Брідж» чи ні…`;
      case 'roundOver': return 'Роздачу завершено';
      case 'matchOver': return 'Гру завершено';
    }
    return '';
  }

  // ---------- хто що зробив ----------
  const MOVE_KINDS = ['play', 'draw', 'hit', 'suit', 'pass', 'skipped', 'start'];

  // рядок у стрічці подій над рукою
  function feedHTML(e, v) {
    const who = `<b>${esc(v.players[e.seat].name)}</b>${e.seat === v.seat ? ' <span class="muted">(ви)</span>' : ''}`;
    switch (e.kind) {
      case 'start': return `Роздача ${v.round}: починає ${who}, на столі ${e.cards.map(c => cardHTML(c, 'mini')).join('')}`;
      case 'play': return `${who} кидає ${e.cards.map(c => cardHTML(c, 'mini')).join('')}`;
      case 'draw': return `${who} бере з колоди ${e.n} ${E.cardsWord(e.n)}`;
      case 'hit': return `${who} ${e.n ? `бере ${e.n} ${E.cardsWord(e.n)}` : ''}${e.n && e.skip ? ' і ' : ''}${e.skip ? 'пропускає хід' : ''}`;
      case 'suit': return `${who} замовляє ${suitHTML(e.suit)} ${E.SUIT_NAME[e.suit]}`;
      case 'pass': return `${who}: нема чим ходити, колода порожня`;
      case 'skipped': return `${who} пропускає хід`;
      case 'nobridge': return `${who} не каже «Брідж»`;
      case 'end': return e.reason === 'bridge' ? `${who} каже «Брідж!»` : e.reason === 'stuck' ? 'Ніхто не може ходити — кінець роздачі' : `${who}: карти закінчились!`;
    }
    return '';
  }

  function renderGame(v) {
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
    $('#g-round').textContent = `Роздача ${v.round} · гра до ${v.limit}`;

    // суперники — по колу, починаючи з наступного після мене.
    // На телефоні — лише 3 плитки: хто ходив, хто ходить, хто буде ходити; решта — коротким рядком.
    const order = [];
    for (let k = 1; k < N; k++) order.push((me + k) % N);
    const tags = {};
    let focus = new Set(order);
    if (isPhone() && order.length > 3) {
      let prev = -1;
      for (let k = feed.length - 1; k >= 0; k--) {
        const e = feed[k];
        if (e.seat !== v.turn && (e.kind === 'play' || e.kind === 'draw' || e.kind === 'pass')) { prev = e.seat; break; }
      }
      if (prev < 0) prev = (v.turn - 1 + N) % N;
      const next = (v.turn + 1) % N;
      tags[prev] = 'ходив'; tags[v.turn] = 'ходить'; tags[next] = tags[next] || 'наступний';
      focus = new Set([prev, v.turn, next].filter(i => i !== me));
      for (let k = 2; focus.size < 3 && k < N; k++) {
        const i = (v.turn + k) % N;
        if (i !== me && !focus.has(i)) { focus.add(i); tags[i] = tags[i] || 'далі'; }
      }
      // плитки — по ходу гри: хто ходив → хто ходить → хто далі; решта рядком — по колу
      const dist = i => (i === prev ? -1 : (i - v.turn + N) % N);
      const tiles = [...focus].sort((a, b) => dist(a) - dist(b));
      order.splice(0, order.length, ...tiles, ...order.filter(i => !focus.has(i)));
    }
    let html = '', rest = '';
    for (const i of order) {
      const p = v.players[i], seat = v.seats && v.seats[i];
      if (!focus.has(i)) {
        rest += `<span class="pr${p.skip ? ' skip' : ''}${p.count === 1 ? ' few' : ''}${p.online ? '' : ' off'}">`
          + `${p.isBot ? '🤖' : ''}<b>${esc(p.name)}</b> ${p.count} к · ${p.total} оч</span>`;
        continue;
      }
      const backs = '<div class="mini-back"></div>'.repeat(Math.min(p.count, 12));
      html += `<div class="opp${v.turn === i && !over ? ' turn' : ''}${p.online ? '' : ' off'}${actedSeats.has(i) ? ' acted' : ''}">
        <div class="o-name">${p.isBot ? '🤖' : ''}<span class="n">${esc(p.name)}</span></div>
        ${tags[i] && !over ? `<div class="o-tag">${tags[i]}</div>` : ''}
        <div class="o-cards">${backs}</div>
        <div class="o-meta"><span>${p.count} ${E.cardsWord(p.count)}</span><span>· ${p.total} оч.</span>
          ${p.skip ? '<span class="badge skip">пропускає</span>' : ''}
          ${p.count === 1 ? '<span class="badge few">остання!</span>' : ''}
          ${!p.online ? '<span class="badge">офлайн</span>' : ''}</div>
        ${App.role === 'host' && seat && seat.kind === 'human' && !over
          ? `<button class="btn small auto" data-auto="${i}">${seat.auto ? 'Повернути гравцю' : 'Віддати боту'}</button>` : ''}
      </div>`;
    }
    if (rest) html += `<div class="opp-rest">${rest}</div>`;
    $('#opps').innerHTML = html;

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

    // ходи праворуч — коротко, 4 останні, найновіший зверху
    const shown = feed.filter(e => e.kind !== 'start' || feed.length === 1).slice(-4).reverse();
    $('#feed').innerHTML = shown.map((e, k) =>
      `<div class="fd${k === 0 ? ' last' : ''}${e.seq > prevSeq ? ' new' : ''}">${feedHTML(e, v)}</div>`).join('');

    let info = '';
    if (v.demand) info += `<div class="chip demand">Замовлено: <span class="s">${suitHTML(v.demand)}</span> ${E.SUIT_NAME[v.demand]}</div>`;
    if (v.run && v.run.n >= 2) {
      info += `<div class="chip run${v.run.n >= 4 ? ' hot' : ''}">${E.RANK_SHORT[v.run.r]} × ${v.run.n} підряд${v.run.n >= 4 ? ' — брідж!' : ''}</div>`;
    }
    $('#t-info').innerHTML = info;

    $('#status').innerHTML = statusText(v);

    // я
    const meP = v.players[me];
    $('#me').classList.toggle('turn', mine && !over);
    $('#me-line').innerHTML = `<b>${esc(meP.name)}</b><span>${v.hand.length} ${E.cardsWord(v.hand.length)}</span>`
      + `<span>у руці: ${E.handPoints(v.hand)} оч.</span><span>всього: ${meP.total}</span>`
      + (meP.skip ? '<span class="badge skip">пропускаєте хід</span>' : '');

    // рука
    const hand = v.hand.slice().sort((a, b) =>
      E.SUITS.indexOf(a.s) - E.SUITS.indexOf(b.s) || E.RANKS.indexOf(a.r) - E.RANKS.indexOf(b.r));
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
    hand.forEach(c => {
      const si = App.sel.indexOf(c.id);
      const el = cardEl(c, (selectable(c) ? 'ok' : '') + (si >= 0 ? ' sel' : '') + (drawn.has(c.id) ? ' drawn' : ''));
      if (si >= 0 && App.sel.length > 1) el.insertAdjacentHTML('beforeend', `<span class="ord">${si + 1}</span>`);
      el.onclick = () => toggleSel(c);
      el.ondblclick = () => {
        if (!active) return;
        if (!App.sel.length && v.playable.includes(c.id)) App.sel = [c.id];
        playSel();
      };
      handEl.appendChild(el);
    });

    const pb = $('#btn-play');
    pb.disabled = !App.sel.length;
    pb.textContent = App.sel.length > 1 ? `Кинути (${App.sel.length})` : 'Кинути';
    $('#btn-draw').disabled = !v.canDraw;
    $('#btn-draw').classList.toggle('primary', !!v.canDraw);

    // журнал
    const log = $('#log');
    log.innerHTML = v.log.map(l => `<div class="${l.startsWith('—') ? 'sep' : ''}">${esc(l)}</div>`).join('');
    log.scrollTop = log.scrollHeight;

    renderPhaseModal(v);
  }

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
      html = `<h2>Яку масть замовити?</h2><div class="suits">` + E.SUITS.map(s =>
        `<button data-suit="${s}" class="${isRed(s) ? 'red' : ''}">${E.SUIT_SYM[s]}<small>${E.SUIT_NAME[s]} · у вас ${v.hand.filter(c => c.s === s).length}</small></button>`).join('') + '</div>';
    } else if (mine && v.phase === 'eight') {
      const n = v.pending ? v.pending.n : 2, P = v.players, N = P.length;
      const next = P[(v.seat + 1) % N].name;
      const many = []; for (let k = 1; k <= n; k++) many.push(P[(v.seat + 1 + (k - 1) % (N - 1)) % N].name);
      html = `<h2>Ви кинули ${n} вісімки</h2><div class="choice">
        <button class="btn" data-eight="one"><b>Одному: ${esc(next)} бере ${2 * n} карт</b>і пропускає хід</button>
        <button class="btn" data-eight="spread"><b>По 2 карти ${n} гравцям</b>${esc(many.join(', '))} — кожен бере 2 і пропускає хід</button>
      </div>`;
    } else if (mine && v.phase === 'bridge') {
      html = `<h2>«Брідж»?</h2>
        <p>На столі ${v.run.n} × ${E.RANK_SHORT[v.run.r]} підряд. Якщо скажете «Брідж», усі відкривають карти й рахують очки.</p>
        <p>У вас у руці: <b>${E.handPoints(v.hand)}</b> оч. (${v.hand.length} ${E.cardsWord(v.hand.length)}).</p>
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
    if (match) title = `🏆 Переміг ${r.winners.map(i => esc(P[i].name)).join(', ')}!`;
    else if (r.reason === 'bridge') title = `«Брідж!» — сказав ${esc(P[r.by].name)}`;
    else title = `${esc(P[r.by].name)} — карти закінчились!`;
    const rows = P.map((p, i) => {
      const h = r.hands[i];
      const cls = (match && r.winners.includes(i) ? 'win' : '') + (p.total >= v.limit ? ' over' : '');
      return `<tr class="${cls}"><td>${esc(p.name)}${i === v.seat ? ' <span class="muted">(ви)</span>' : ''}</td>
        <td><div class="cards">${h.cards.map(c => cardHTML(c, 'mini')).join('') || '<span class="muted">—</span>'}</div></td>
        <td class="num">+${h.pts}</td><td class="num">${p.total}</td></tr>`;
    }).join('');
    const host = App.role === 'host';
    const btns = host
      ? (match ? '<button class="btn primary" data-host="lobby">Нова гра</button>' : '<button class="btn primary" data-host="next">Наступна роздача</button>')
      : '<span class="muted">Чекаємо на хоста…</span>';
    return `<div class="big-msg">${title}</div>
      <table class="res-table"><tr><th>Гравець</th><th>Карти в руці</th><th class="num">За роздачу</th><th class="num">Всього</th></tr>${rows}</table>
      <p class="muted small">Гра до ${v.limit} очок — перемагає той, у кого найменше.</p>
      <div class="row">${btns}</div>`;
  }

  // ---------- вікна, які відкриває гравець ----------
  function openInfo(kind) {
    const box = $('#modal-info'), m = box.querySelector('.modal');
    let html = '<button class="btn small close" data-close>✕</button>';
    const v = App.view;
    if (kind === 'rules') html += $('#rules-tpl').innerHTML;
    else if (kind === 'score' && v) {
      const order = v.players.map((p, i) => ({ p, i })).sort((a, b) => a.p.total - b.p.total);
      html += `<h2>Рахунок</h2><table class="res-table"><tr><th>#</th><th>Гравець</th><th class="num">Карт</th><th class="num">Очки</th></tr>`
        + order.map((o, k) => `<tr><td>${k + 1}</td><td>${o.p.isBot ? '🤖 ' : ''}${esc(o.p.name)}${o.i === v.seat ? ' <span class="muted">(ви)</span>' : ''}</td>
          <td class="num">${o.p.count}</td><td class="num">${o.p.total}</td></tr>`).join('')
        + `</table><p class="muted small">Гра до ${v.limit} очок. Роздача ${v.round}.</p>`;
    } else if (kind === 'players' && v) {
      const N = v.players.length;
      html += `<h2>Гравці</h2><table class="res-table"><tr><th></th><th>Гравець</th><th class="num">Карт</th><th class="num">Очки</th></tr>`
        + v.players.map((p, i) => ({ p, i })).sort((a, b) => ((a.i - v.turn + N) % N) - ((b.i - v.turn + N) % N))
          .map(({ p, i }) => `<tr${i === v.turn ? ' class="win"' : ''}>
            <td>${i === v.turn ? '▶' : ''}</td>
            <td>${p.isBot ? '🤖 ' : ''}${esc(p.name)}${i === v.seat ? ' <span class="muted">(ви)</span>' : ''}
              ${p.skip ? ' <span class="badge skip">пропускає</span>' : ''}${!p.online ? ' <span class="badge">офлайн</span>' : ''}</td>
            <td class="num">${p.count}</td><td class="num">${p.total}</td></tr>`).join('')
        + `</table><p class="muted small">По колу, починаючи з того, хто зараз ходить (▶).</p>`;
    } else if (kind === 'log' && v) {
      html += '<h2>Журнал</h2>' + v.log.slice().reverse().map(l => `<div class="small" style="padding:3px 0;border-bottom:1px solid rgba(255,255,255,.06)">${esc(l)}</div>`).join('');
    } else if (kind === 'menu') {
      const host = App.role === 'host';
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-open="rules"><b>Правила гри</b>Як ходити, спецкарти, очки.</button>
        <button class="btn" data-menu="leave"><b>Вийти на головний екран</b>${host ? 'Гра збережеться — продовжити можна кнопкою «Продовжити як хост».' : 'Повернутися можна з головного екрана.'}</button>
        ${host && H.game ? '<button class="btn" data-menu="lobby"><b>Завершити гру → у лобі</b>Рахунок обнулиться, гравці залишаться в кімнаті.</button>' : ''}
      </div>`;
    } else return;
    m.innerHTML = html;
    m.classList.toggle('wide', kind === 'rules');
    box.classList.remove('hidden');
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
    });
    $('#btn-play').onclick = playSel;
    $('#btn-draw').onclick = () => act({ type: 'draw' });
    $('#deck').onclick = () => { if (App.view && App.view.canDraw) act({ type: 'draw' }); };
    $('#btn-menu').onclick = () => openInfo('menu');
    $('#opps').addEventListener('click', e => {
      const b = e.target.closest('[data-auto]');
      if (b) hostToggleAuto(+b.dataset.auto);
    });
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]');
      if (o) openInfo(o.dataset.open);
    });
    $('#modal-info').addEventListener('click', e => {
      if (e.target.id === 'modal-info' || e.target.closest('[data-close]')) { $('#modal-info').classList.add('hidden'); return; }
      const mb = e.target.closest('[data-menu]');
      if (!mb) return;
      $('#modal-info').classList.add('hidden');
      if (mb.dataset.menu === 'leave') leave();
      if (mb.dataset.menu === 'lobby') hostToLobby();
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
      if (e.key === 'Escape') $('#modal-info').classList.add('hidden');
      if (!App.view || e.target.tagName === 'INPUT') return;
      if (e.key === 'Enter' && App.sel.length) playSel();
    });
  }

  // ---------- запуск ----------
  if (typeof Peer === 'undefined') {
    document.addEventListener('DOMContentLoaded', () => toast('Не вдалося завантажити PeerJS — перевірте інтернет', 8000));
  }
  initStart();
  bindEvents();
  renderAll();
  // для тестів (tests/e2e.html) і налагодження з консолі
  window.BridgeDebug = { App, H, act, hostAddBot, hostStart, hostNextRound };
})();

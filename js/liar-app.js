/* «Брехун» — інтерфейс + хост/гравець. Як і в «Бріджі»: хост тримає справжню гру (LiarEngine) у своєму браузері,
 * керує ботами й кожному надсилає лише його view. Мережа — js/net.js (свій префікс кімнат), вигляд — js/look.js. */
(function () {
  'use strict';
  const E = window.LiarEngine, Bot = window.LiarBot, Net = window.Net, Look = window.Look;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'liar.host.v1', LS_CLIENT = 'liar.client.v1', LS_NAME = 'bridge.name';
  const BOT_NAMES = ['Остап', 'Марта', 'Тарас', 'Ліна', 'Богдан', 'Ярина', 'Назар', 'Олеся', 'Степан', 'Зоряна', 'Данило', 'Соломія', 'Мирон'];
  const NICK_COLORS = ['#7fd3ff', '#ffd166', '#c39bff', '#7ef29d', '#ff9ff3', '#ffb86b', '#6ee7e7', '#d4f07a', '#a0c4ff', '#f7a6c8', '#9be7c4', '#e6c07b'];
  const REVEAL_MS = 7600;   // показ карт + револьвер, потім нова роздача

  const App = { role: null, code: null, lobby: null, view: null, sel: [], client: null, netState: '' };
  const H = { net: null, seats: [], specs: [], game: null, botTimer: null, turnTimer: null, revealTimer: null, reopenTimer: null, tries: 0, fresh: false };

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const isRed = s => s === 'D' || s === 'H';
  function loadJSON(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  let toastTimer = null;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 2800);
  }
  function show(id) { ['start', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id)); }
  function nickSpan(v, i, nameHtml) {
    if (i == null || i < 0) return `<b>${nameHtml}</b>`;
    if (v && v.seat >= 0 && i === v.seat) return `<b class="me-nick">${nameHtml}</b>`;
    return `<b class="nick" style="color:${NICK_COLORS[i % NICK_COLORS.length]}">${nameHtml}</b>`;
  }
  const nameOf = (v, i) => nickSpan(v, i, esc(v.players[i] ? v.players[i].name : '?'));

  // ---------- карти ----------
  function cardEl(c, extra) {
    const d = document.createElement('div');
    if (c.r === 'X') {
      d.className = 'card joker' + (extra ? ' ' + extra : '');
      d.innerHTML = '<span class="j-star">★</span><span class="j-name">ДЖОКЕР</span><span class="c-tl">★</span><span class="c-br">★</span>';
    } else {
      d.className = 'card pic' + (isRed(c.s) ? ' red' : '') + (extra ? ' ' + extra : '');
      d.innerHTML = `<img class="c-img" src="img/cards/${c.r}${c.s}.png" alt="" draggable="false">`
        + (c.r === 'A' ? `<span class="c-tl">Т<br>${E.SUIT_SYM[c.s]}</span><span class="c-br">Т<br>${E.SUIT_SYM[c.s]}</span>` : '');
    }
    d.dataset.id = c.id;
    return d;
  }
  const cardHTML = (c, extra) => cardEl(c, extra).outerHTML;
  const TABLE_SHOW = { K: { r: 'K', s: 'H' }, Q: { r: 'Q', s: 'S' }, A: { r: 'A', s: 'D' } };

  // ---------- звук ----------
  App.sound = localStorage.getItem('bridge.sound') !== '0';
  let actx = null;
  function audio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!actx) actx = new AC();
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  addEventListener('pointerdown', () => { if (App.sound) audio(); }, { once: true });
  function tone(f, d, len, type, vol) {
    const a = audio(); if (!a) return;
    const t = a.currentTime, o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(vol || 0.3, t + d + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + len);
    o.connect(g).connect(a.destination);
    o.start(t + d); o.stop(t + d + len + 0.05);
  }
  function noise(d, len, vol, freq, q) {
    const a = audio(); if (!a) return;
    const n = Math.floor(a.sampleRate * len), buf = a.createBuffer(1, n, a.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.2);
    const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    src.buffer = buf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q || 0.8; g.gain.value = vol;
    src.connect(f).connect(g).connect(a.destination);
    src.start(a.currentTime + d);
  }
  const sfx = {
    ding() { if (navigator.vibrate) try { navigator.vibrate(120); } catch (e) { /* */ } if (!App.sound) return; tone(880, 0, .6); tone(1318.5, .13, .6); },
    warn(sec) { if (!App.sound) return; (sec <= 10 ? [0, .18, .36] : [0, .22]).forEach(d => tone(sec <= 10 ? 740 : 523, d, .12, 'square', .14)); },
    spin() { if (!App.sound) return; for (let k = 0; k < 9; k++) noise(k * 0.11, 0.04, 0.5, 3200, 2); },
    click() { if (navigator.vibrate) try { navigator.vibrate(40); } catch (e) { /* */ } if (!App.sound) return; noise(0, 0.05, 1.2, 2500, 3); tone(1900, 0, .05, 'square', .08); },
    bang() {
      if (navigator.vibrate) try { navigator.vibrate([200, 50, 120]); } catch (e) { /* */ }
      if (!App.sound) return;
      noise(0, 0.9, 3.5, 700, 0.4); noise(0, 0.25, 2.5, 2400, 0.5); tone(70, 0, .5, 'sine', .7);
    },
    call() { if (!App.sound) return; tone(330, 0, .18, 'sawtooth', .12); tone(247, .16, .3, 'sawtooth', .12); },
    fanfare() {
      if (!App.sound) return;
      [[523.3, 0, .14], [659.3, .14, .14], [784, .28, .14], [1046.5, .42, .32], [784, .78, .12], [1046.5, .92, .9]]
        .forEach(([f, d, l]) => { tone(f, d, l + .25, 'triangle', .3); tone(f, d, l + .25, 'square', .04); });
    },
  };
  function renderSoundBtn() {
    const b = $('#btn-sound');
    b.innerHTML = App.sound
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/></svg>'
      : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/></svg>';
    b.classList.toggle('off', !App.sound);
  }
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { /* не підтримується */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && App.view) keepAwake(true); });

  // =====================================================================
  //                               ХОСТ
  // =====================================================================
  const meIdx = () => H.seats.findIndex(s => s.kind === 'host');
  const isBotSeat = s => s.kind === 'bot';

  function hostCreate(name) {
    App.code = Net.makeCode();
    H.seats = [{ token: 'host', name, kind: 'host', online: true }];
    H.game = null;
    hostOpen(true);
  }
  function hostResume(saved) {
    App.code = saved.code;
    H.seats = saved.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    if (!saved.game) H.seats = H.seats.filter(s => s.kind !== 'human');
    H.game = saved.game || null;
    hostOpen(false);
    if (H.game && H.game.phase === 'reveal') H.revealTimer = setTimeout(hostProceed, 2500);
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
    const reopen = ms => {
      if (H.reopenTimer || App.role !== 'host') return;
      H.reopenTimer = setTimeout(() => { H.reopenTimer = null; if (App.role === 'host') startHostPeer(); }, ms);
    };
    H.net = Net.host(App.code, {
      onOpen() { H.tries = 0; App.netState = 'Кімната відкрита — друзі можуть підключатися'; renderAll(); },
      onData: hostOnData,
      onClose: hostOnClose,
      onError(e) {
        if (e.type === 'unavailable-id') {
          if (H.fresh && !H.seats.some(s => s.kind === 'human')) { App.code = Net.makeCode(); hostChanged(); reopen(100); return; }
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
  function send(conn, d) { try { if (conn && conn.open) conn.send(d); } catch (e) { /* ignore */ } }

  function hostOnData(conn, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hello') {
      const token = String(d.token || '').slice(0, 64), name = cleanName(d.name) || 'Гравець';
      if (!token) return;
      const i = H.seats.findIndex(s => s.kind === 'human' && s.token === token);
      if (i >= 0) {
        const s = H.seats[i];
        if (s.conn && s.conn !== conn) try { s.conn.close(); } catch (e) { /* */ }
        s.conn = conn; s.online = true;
        if (!H.game) s.name = uniqName(name, i);
        hostChanged();
        return;
      }
      if (H.game) {   // гра вже йде — дивиться
        const sp = H.specs.find(x => x.token === token);
        if (sp) sp.conn = conn;
        else {
          if (H.specs.length >= 12) { send(conn, { t: 'err', msg: 'Забагато глядачів.', fatal: true }); setTimeout(() => conn.close(), 800); return; }
          H.specs.push({ token, name, conn });
          toast(`${name} дивиться гру — зіграє з наступної`, 4000);
        }
        hostChanged();
        return;
      }
      if (H.seats.length >= E.MAX_PLAYERS) { send(conn, { t: 'err', msg: 'Кімната заповнена (максимум 12).', fatal: true }); setTimeout(() => conn.close(), 800); return; }
      H.seats.push({ token, name: uniqName(name), kind: 'human', conn, online: true });
      toast(`${name} приєднується`);
      hostChanged();
      return;
    }
    const i = H.seats.findIndex(s => s.conn === conn);
    if (i >= 0 && d.t === 'act') hostAct(i, d.a);
  }
  function hostOnClose(conn) {
    const si = H.specs.findIndex(x => x.conn === conn);
    if (si >= 0) { H.specs.splice(si, 1); hostChanged(); return; }
    const i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) return;
    const s = H.seats[i];
    s.conn = null; s.online = false;
    if (!H.game) { H.seats.splice(i, 1); toast(`${s.name} вийшов`); }
    else toast(`${s.name} відключився — поки його нема, за нього ходить бот`, 4000);
    hostChanged();
  }

  function hostAct(i, a) {
    if (!H.game) return;
    const err = E.act(H.game, i, a);
    if (err) {
      if (H.seats[i] && H.seats[i].kind === 'host') toast(err); else send(H.seats[i] && H.seats[i].conn, { t: 'err', msg: err });
      return;
    }
    hostChanged();
  }
  function hostProceed() {
    H.revealTimer = null;
    if (!H.game || H.game.phase !== 'reveal') return;
    E.proceed(H.game);
    hostChanged();
  }

  // за кого ходить бот: боти, а також люди офлайн (щоб гра не стояла)
  const autoSeat = i => { const s = H.seats[i]; return s && (isBotSeat(s) || (s.kind === 'human' && !s.online)); };
  function scheduleBot() {
    clearTimeout(H.botTimer);
    H.botTimer = null;
    const g = H.game;
    if (!g || g.phase !== 'play' || !autoSeat(g.turn)) return;
    const delay = 1500 + Math.random() * 1200 + (H.seats[g.turn].kind === 'human' ? 2500 : 0);
    H.botTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || g2.phase !== 'play' || !autoSeat(g2.turn)) return;
      const a = Bot.decide(E.view(g2, g2.turn));
      if (!a || E.act(g2, g2.turn, a)) E.timeoutTurn(g2);
      hostChanged();
    }, delay);
  }
  // хвилина на хід; не встиг — за тебе ходить бот
  function syncTurnTimer() {
    const g = H.game;
    if (!g || g.phase !== 'play') { clearTimeout(H.turnTimer); H.turnKey = null; H.deadline = 0; return; }
    const key = g.round + ':' + g.turnNo;
    if (key === H.turnKey) return;
    H.turnKey = key;
    H.deadline = Date.now() + E.TURN_MS;
    clearTimeout(H.turnTimer);
    H.turnTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || H.turnKey !== key || g2.phase !== 'play') return;
      const i = g2.turn;
      g2.log.push(`${g2.players[i].name} не встиг за хвилину — хід зроблено за нього.`);
      const a = Bot.decide(E.view(g2, i));
      if (!a || E.act(g2, i, a)) E.timeoutTurn(g2);
      hostChanged();
    }, E.TURN_MS);
  }

  function hostSave() {
    try {
      localStorage.setItem(LS_HOST, JSON.stringify({ code: App.code, game: H.game, ts: Date.now(), seats: H.seats.map(({ conn, ...s }) => s) }));
    } catch (e) { /* */ }
  }
  function lobbyPayload() {
    return { code: App.code, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })) };
  }
  function gameView(i) {
    const v = E.view(H.game, i);
    v.turnLeft = H.deadline ? Math.max(0, H.deadline - Date.now()) : null;
    v.seats = H.seats.map(s => ({ kind: s.kind, online: s.kind !== 'human' || !!s.online }));
    v.specs = H.specs.map(x => x.name);
    return v;
  }
  function hostChanged() {
    syncTurnTimer();
    if (H.game && H.game.phase === 'reveal' && !H.revealTimer) H.revealTimer = setTimeout(hostProceed, REVEAL_MS);
    hostSave();
    if (H.game) {
      H.seats.forEach((s, i) => { if (s.kind === 'human' && s.conn) send(s.conn, { t: 'view', v: gameView(i) }); });
      H.specs.forEach(x => send(x.conn, { t: 'view', v: gameView(-1) }));
      setView(gameView(meIdx()));
    } else {
      const L = lobbyPayload();
      H.seats.forEach((s, i) => { if (s.kind === 'human' && s.conn) send(s.conn, { t: 'lobby', lobby: { ...L, me: i } }); });
      App.lobby = { ...L, me: meIdx() };
      App.view = null;
    }
    scheduleBot();
    renderAll();
  }
  function hostAddBot() {
    if (H.game || H.seats.length >= E.MAX_PLAYERS) return;
    const used = new Set(H.seats.map(s => s.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || uniqName('Бот');
    H.seats.push({ token: 'bot-' + rid(), name, kind: 'bot', online: true });
    hostChanged();
  }
  function hostStart() {
    if (H.seats.length < E.MIN_PLAYERS) { toast('Потрібно щонайменше 2 гравці'); return; }
    H.specs.forEach(x => { if (H.seats.length < E.MAX_PLAYERS) H.seats.push({ token: x.token, name: uniqName(x.name), kind: 'human', conn: x.conn, online: true }); });
    H.specs = [];
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: s.kind === 'bot' })));
    hostChanged();
  }
  function hostToLobby() {
    clearTimeout(H.revealTimer); H.revealTimer = null;
    H.game = null;
    H.seats = H.seats.filter(s => s.kind !== 'gone' && (s.kind !== 'human' || s.online));
    hostChanged();
  }
  function hostKick(i) {
    const s = H.seats[i];
    if (!s || s.kind === 'host') return;
    if (s.conn) { send(s.conn, { t: 'kicked' }); setTimeout(() => { try { s.conn.close(); } catch (e) { /* */ } }, 300); }
    if (H.game) {
      E.removePlayer(H.game, i);
      s.kind = 'gone'; s.conn = null; s.online = false;
    } else H.seats.splice(i, 1);
    hostChanged();
  }
  function stopHost() {
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.revealTimer); clearTimeout(H.reopenTimer);
    H.revealTimer = null; H.turnKey = null; H.deadline = 0;
    H.seats.forEach(s => { if (s.conn) try { s.conn.close(); } catch (e) { /* */ } });
    H.specs.forEach(x => { try { x.conn.close(); } catch (e) { /* */ } });
    H.specs = [];
    if (H.net) H.net.close();
    H.net = null;
    H.game = null;
  }

  // =====================================================================
  //                              ГРАВЕЦЬ
  // =====================================================================
  function clientJoin(code, name) {
    App.role = 'client'; App.code = code; App.lobby = null; App.view = null;
    document.body.classList.remove('is-host');
    const saved = loadJSON(LS_CLIENT);
    const token = saved && saved.code === code && saved.token ? saved.token : rid();
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token, ts: Date.now() }));
    App.netState = 'Підключення…';
    if (App.client) App.client.close();
    App.client = Net.join(code, {
      onOpen() { App.netState = 'Підключено до хоста'; App.client.send({ t: 'hello', name, token }); renderAll(); },
      onData: clientOnData,
      onLost() { App.netState = 'Зв’язок з хостом втрачено — перепідключаюсь…'; toast(App.netState); renderAll(); },
      onError(e) {
        App.netState = e.type === 'peer-unavailable' ? `Кімнату ${code} не знайдено. Перевірте код або чи відкрита гра в хоста. Повторюю…` : 'Проблема з мережею (' + e.type + '), повторюю…';
        renderAll();
      },
    });
    history.replaceState(null, '', location.pathname + '?room=' + code);
    renderAll();
  }
  function clientOnData(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'lobby') { App.lobby = d.lobby; App.view = null; renderAll(); }
    else if (d.t === 'view') { setView(d.v); renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); if (d.fatal) leave(); }
    else if (d.t === 'kicked') { toast('Хост прибрав вас з гри', 4000); localStorage.removeItem(LS_CLIENT); leave(); }
  }

  function act(a) {
    if (App.role === 'host') hostAct(meIdx(), a);
    else if (App.client && !App.client.send({ t: 'act', a })) toast('Немає зв’язку з хостом');
  }
  function leave() {
    if (App.role === 'host') { hostSave(); stopHost(); }
    if (App.client) App.client.close();
    App.client = null; App.role = null; App.view = null; App.lobby = null;
    $('#modal-phase').classList.add('hidden');
    $('#modal-info').classList.add('hidden');
    document.body.classList.remove('is-host');
    renderWinner(null);
    history.replaceState(null, '', location.pathname);
    keepAwake(false);
    renderAll();
  }

  function setView(v) {
    App.view = v;
    App.deadline = v && v.turnLeft != null ? Date.now() + v.turnLeft : 0;
    if (v && v.seat >= 0 && v.turn === v.seat && v.phase === 'play') {
      const key = v.round + ':' + v.turnNo;
      if (App.dingKey !== key) { App.dingKey = key; sfx.ding(); }
    }
    keepAwake(true);
  }

  // =====================================================================
  //                              МАЛЮВАННЯ
  // =====================================================================
  function renderAll() {
    renderSoundBtn();
    if (!App.role) { show('start'); renderResume(); return; }
    if (App.view) { show('game'); renderGame(App.view); return; }
    show('lobby');
    renderLobby(App.lobby);
  }
  function renderResume() {
    const box = $('#resume');
    box.innerHTML = '';
    const h = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT);
    const rows = [];
    if (h && h.code) rows.push({ code: h.code, ts: h.ts || 0, text: `<b>Продовжити як хост</b> — кімната ${esc(h.code)}${h.game ? ` <span class="muted">(раунд ${h.game.round})</span>` : ''}`, go: () => hostResume(h), del: () => localStorage.removeItem(LS_HOST) });
    if (c && c.code && (!h || h.code !== c.code)) rows.push({ code: c.code, ts: c.ts || 0, text: `<b>Повернутися</b> в кімнату ${esc(c.code)}`, go: () => clientJoin(c.code, cleanName($('#in-name').value) || c.name), del: () => localStorage.removeItem(LS_CLIENT) });
    rows.sort((a, b) => b.ts - a.ts).forEach(r => {
      const row = document.createElement('div');
      row.className = 'resume-row';
      const b = document.createElement('button'); b.className = 'btn rr-main'; b.innerHTML = r.text; b.onclick = r.go;
      const x = document.createElement('button'); x.className = 'btn rr-x'; x.textContent = '✕'; x.title = 'Видалити кімнату'; x.onclick = () => { r.del(); renderResume(); };
      row.append(b, x);
      box.append(row);
    });
    box.classList.toggle('hidden', !rows.length);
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
        ${host && s.kind !== 'host' ? `<button class="btn small x" data-rm="${i}" title="Прибрати">✕</button>` : ''}
      </li>`).join('') : '<li class="muted">Чекаємо на зв’язок з хостом…</li>';
    $('#btn-addbot').disabled = seats.length >= E.MAX_PLAYERS;
    const n = Math.max(2, seats.length), sets = E.setsFor(n);
    $('#l-deck').textContent = seats.length >= 2
      ? `Колода: ${sets * 20} карт — по ${sets * 6} королів, дам і тузів + ${sets * 2} джокери. Кожному по 5.`
      : 'Потрібно щонайменше 2 гравці';
    $('#btn-start').disabled = seats.length < E.MIN_PLAYERS;
  }

  const MYTURN = '<span class="myturn">Ваш хід</span>';
  function statusText(v) {
    const me = v.players[v.seat];
    if (v.phase === 'matchOver') return 'Гру завершено';
    if (v.phase === 'reveal' && v.reveal) {
      const r = v.reveal;
      return r.liar ? `${nameOf(v, r.target)} <span class="st-bad">збрехав!</span> Стріляє ${nameOf(v, r.loser)}`
        : `${nameOf(v, r.target)} <span class="st-good">сказав правду!</span> Стріляє ${nameOf(v, r.loser)}`;
    }
    if (me && !me.alive) return `Ви вибули — дивіться гру. Ходить ${nameOf(v, v.turn)}…`;
    if (v.turn !== v.seat) return `Ходить ${nameOf(v, v.turn)}…`;
    if (v.mustCall) return `${MYTURN} <span class="st-sub">ходити більше нікому — перевірте ${nameOf(v, v.last.seat)}: «Брехун!»</span>`;
    if (v.canCall) return `${MYTURN} <span class="st-sub">покладіть 1–3 карти або скажіть «Брехун!» ${nameOf(v, v.last.seat)}</span>`;
    return `${MYTURN} <span class="st-sub">покладіть 1–3 карти — «це ${E.RANK_PLURAL[v.table]}»</span>`;
  }
  function chambers(shots, cls) {
    let s = '';
    for (let k = 0; k < E.CHAMBERS; k++) s += `<i class="${k < shots ? 'used' : ''}"></i>`;
    return `<span class="chambers ${cls || ''}" title="Клацало ${shots} з ${E.CHAMBERS}">${s}</span>`;
  }

  function renderGame(v) {
    renderWinner(v);
    const prevRects = new Map();
    document.querySelectorAll('#hand .card').forEach(el => prevRects.set(el.dataset.id, el.getBoundingClientRect()));
    const me = v.seat, N = v.players.length;
    const feed = v.feed || [];
    const prevSeq = App.seenSeq || 0;
    const fresh = App.animReady ? feed.filter(e => e.seq > prevSeq) : [];
    App.seenSeq = v.seq;
    $('#g-code').textContent = App.code;
    $('#g-round').textContent = `Раунд ${v.round} · живих ${v.players.filter(p => p.alive).length} з ${N}`;

    // суперники навколо столу, як у «Бріджі»
    const order = [];
    if (me < 0) for (let k = 0; k < N; k++) order.push(k); else for (let k = 1; k < N; k++) order.push((me + k) % N);
    const n = order.length, side = n <= 2 ? 0 : (n >= 11 && innerWidth <= 600) ? 4 : Math.floor(n / 3);
    const over = v.phase === 'matchOver';
    const tile = i => {
      const p = v.players[i], seat = v.seats && v.seats[i];
      const off = seat && !seat.online;
      const lastHere = v.last && v.last.seat === i && v.phase === 'play';
      return `<div data-seat="${i}" class="opp${v.turn === i && !over && v.phase === 'play' ? ' turn' : ''}${p.alive ? '' : ' dead'}${off ? ' off' : ''}">
        <div class="o-name">${p.isBot ? '<span class="o-bot">🤖</span>' : ''}${p.alive ? '' : '💀'}<span class="n" style="color:${NICK_COLORS[i % NICK_COLORS.length]}">${esc(p.name)}</span></div>
        <div class="o-cards">${p.alive ? '<div class="mini-back"></div>'.repeat(Math.min(p.count, 5)) : '<span class="o-out">вибув</span>'}</div>
        ${v.turn === i && !over && v.phase === 'play' ? '<div class="o-tm"></div>' : ''}
        ${p.alive ? `<div class="o-meta"><b>${p.count}</b> ${E.cardsWordN(p.count)}</div>` : ''}<div class="o-gun">${chambers(p.shots)}</div>
        ${lastHere ? `<div class="o-badges"><span class="badge laid">поклав ${v.last.n}</span></div>` : off && p.alive ? '<div class="o-badges"><span class="badge">офлайн · бот</span></div>' : ''}
      </div>`;
    };
    $('#opp-left').innerHTML = order.slice(0, side).reverse().map(tile).join('');
    $('#opp-top').innerHTML = order.slice(side, n - side).map(tile).join('');
    $('#opp-right').innerHTML = order.slice(n - side).map(tile).join('');

    // карта столу
    const tc = TABLE_SHOW[v.table];
    $('#table-card').innerHTML = `<div class="tc-label">Карта столу</div>${cardHTML({ ...tc, id: 'table' }, 'tc-card')}
      <div class="tc-name">${E.RANK_PLURAL[v.table]}</div><div class="tc-sub muted small">+ джокери</div>`;

    // стос: усе покладене за раунд — сорочкою; останній хід зверху віялом; при перевірці — відкритий
    const pile = $('#pile');
    const r = v.phase === 'reveal' ? v.reveal : null;
    const under = Math.max(0, v.pileCount - (r ? r.cards.length : v.last ? v.last.n : 0));
    let html = `<div class="pile-under">${'<div class="back"></div>'.repeat(Math.min(5, Math.ceil(under / 2)))}</div>`;
    if (r) {
      html += `<div class="pile-top reveal">${r.cards.map((c, k) => cardHTML(c, (E.isTrue(c, v.table) ? 'ok-card' : 'bad-card') + ' flip')).join('')}</div>`;
    } else if (v.last) {
      html += `<div class="pile-top">${'<div class="back"></div>'.repeat(v.last.n)}</div>`;
    }
    html += `<div class="pile-n muted small">${v.pileCount ? `На столі: ${v.pileCount} ${E.cardsWordN(v.pileCount)}` : 'Стіл порожній'}${v.last && !r ? ` · останній: ${nameOf(v, v.last.seat)} — ${v.last.n}` : ''}</div>`;
    pile.innerHTML = html;
    pile.querySelectorAll('.pile-top .card.flip, .pile-top .back').forEach((el, k) => el.style.setProperty('--k', k - ((r ? r.cards.length : v.last ? v.last.n : 1) - 1) / 2));

    $('#status').innerHTML = statusText(v);

    // рука
    const myP = v.players[me];
    const active = !!v.canPlay;
    App.sel = App.sel.filter(id => v.hand.some(c => c.id === id));
    if (!active) App.sel = [];
    const handEl = $('#hand');
    handEl.className = active ? 'active' : '';
    handEl.innerHTML = '';
    const sorted = v.hand.slice().sort((a, b) => 'KQAX'.indexOf(a.r) - 'KQAX'.indexOf(b.r));
    sorted.forEach(c => {
      const si = App.sel.indexOf(c.id);
      const el = cardEl(c, (active ? 'ok' : '') + (si >= 0 ? ' sel' : '') + (E.isTrue(c, v.table) ? ' truthy' : ''));
      if (si >= 0) el.insertAdjacentHTML('beforeend', `<span class="ord">${si + 1}</span>`);
      el.onclick = () => {
        if (!active) return;
        const k = App.sel.indexOf(c.id);
        if (k >= 0) App.sel.splice(k, 1); else if (App.sel.length < 3) App.sel.push(c.id); else toast('Не більше 3 карт');
        renderGame(App.view);
      };
      handEl.appendChild(el);
    });
    $('#me').classList.toggle('turn', v.turn === me && v.phase === 'play');
    $('#me-line').innerHTML = me < 0 ? '<span>👁 Ви дивитесь гру</span>'
      : myP && !myP.alive ? '<span>💀 Ви вибули — дивіться, хто переможе</span>'
      : `<span class="me-nick">${esc(myP.name)}</span><span><b>${v.hand.length}</b> ${E.cardsWordN(v.hand.length)}</span><span>револьвер ${chambers(myP.shots, 'big')}</span>`;
    $('#actions').classList.toggle('hidden', me < 0 || !myP || !myP.alive);
    const bp = $('#btn-play'), bc = $('#btn-call');
    bp.disabled = !active || !App.sel.length;
    bp.textContent = App.sel.length ? `Покласти ${App.sel.length} — «${App.sel.length === 1 ? E.RANK_NAME[v.table] : E.RANK_PLURAL[v.table]}»` : 'Покласти';
    bc.disabled = !v.canCall;
    bc.classList.toggle('must', !!v.mustCall);

    renderFeed(v, feed, prevSeq);
    tickTimer();
    renderEnd(v);
    if (fresh.length && fresh.length < 25 && !document.hidden) animateEvents(fresh, v, prevRects);
    App.animReady = true;
  }

  function feedHTML(e, v) {
    const who = nameOf(v, e.seat);
    switch (e.kind) {
      case 'start': return `Раунд ${e.round}: карта столу — <b class="tc-inline">${E.RANK_PLURAL[e.table]}</b>. Починає ${who}`;
      case 'play': return `${who} кладе ${e.n} ${E.cardsWord(e.n)}: «${e.n === 1 ? E.RANK_NAME[e.table] : e.n + ' × ' + E.RANK_NAME[e.table]}»`;
      case 'call': return `${who}: <b class="call-word">«Брехун!»</b> → ${nameOf(v, e.target)}`;
      case 'reveal': return `${who} ${e.liar ? '<span class="st-bad">збрехав</span>' : '<span class="st-good">сказав правду</span>'}: ${e.cards.map(c => cardHTML(c, 'mini')).join('')}`;
      case 'shot': return e.hit ? `💥 ${who} — <b class="st-bad">БАХ!</b> вибуває` : `🔫 ${who} — клац, порожньо (${e.shots}/${E.CHAMBERS})`;
      case 'timeout': return `${who} не встиг — за нього походив бот`;
      case 'left': return `${who} виходить з гри`;
      case 'end': return e.seat >= 0 ? `🏆 Переможець — ${who}!` : 'Гру завершено';
      default: return '';
    }
  }
  function renderFeed(v, feed, prevSeq) {
    const box = $('#feed');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = feed.map(e => `<div class="fd${e.seq > prevSeq ? ' new' : ''}${e.kind === 'start' ? ' sep' : ''}${v.seat >= 0 && e.seat === v.seat && e.kind !== 'start' ? ' mine' : ''}${e.kind === 'shot' ? (e.hit ? ' hit' : ' miss') : ''}">${feedHTML(e, v)}</div>`).join('');
    if (atBottom || !App.feedInit) box.scrollTop = box.scrollHeight;
    App.feedInit = true;
    if (feed.some(e => e.seq > prevSeq) && !App.movesOpen && App.animReady) $('#moves-tab').classList.add('ping');
  }

  function tickTimer() {
    const v = App.view, el = $('#g-timer');
    if (!el) return;
    const live = v && App.deadline && v.phase === 'play';
    const left = live ? Math.max(0, App.deadline - Date.now()) : 0;
    const mine = live && v.turn === v.seat;
    if (mine) {
      const k = v.round + ':' + v.turnNo;
      if (left <= 10000 && left > 0 && App.warnKey !== k + ':10') { App.warnKey = k + ':10'; sfx.warn(10); }
      else if (left <= 20000 && left > 10000 && App.warnKey !== k + ':20' && App.warnKey !== k + ':10') { App.warnKey = k + ':20'; sfx.warn(20); }
    }
    const txt = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
    el.className = !live ? 'hidden' : (mine ? 'mine' : '') + (left < 15000 ? ' warn' : '');
    el.innerHTML = live ? `⏱ ${mine ? 'Ваш час' : esc(v.players[v.turn].name)}: <b>${txt}</b>` : '';
    document.querySelectorAll('.opp .o-tm').forEach(x => { x.textContent = '⏱ ' + txt; x.classList.toggle('warn', left < 15000); });
  }
  setInterval(tickTimer, 500);

  // ---------- анімації: карти летять на стіл; револьвер ----------
  function fly(el, from, to, delay, dur) {
    el.classList.add('flyer');
    Object.assign(el.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px' });
    el.style.setProperty('--cw', from.width + 'px');
    document.body.appendChild(el);
    const dx = (to.left + to.width / 2) - (from.left + from.width / 2), dy = (to.top + to.height / 2) - (from.top + from.height / 2);
    const sc = to.width / from.width;
    const a = el.animate([
      { transform: 'translate(0,0) rotate(0deg) scale(1)', opacity: 0 },
      { transform: 'translate(0,0) rotate(0deg) scale(1.05)', opacity: 1, offset: .08 },
      { transform: `translate(${dx * .5}px, ${dy * .5 - 50}px) rotate(${dx >= 0 ? 12 : -12}deg) scale(${(1 + sc) / 2 * 1.1})`, opacity: 1, offset: .55 },
      { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(${sc})`, opacity: 1 },
    ], { duration: dur, delay, easing: 'cubic-bezier(.35,.6,.3,1)', fill: 'both' });
    const done = () => el.remove();
    a.finished.then(done, done);
  }
  function animateEvents(fresh, v, prevRects) {
    for (const e of fresh) {
      if (e.kind === 'play') {
        const tops = [...document.querySelectorAll('#pile .pile-top .back')];
        const src = e.seat === v.seat ? null : document.querySelector(`.opp[data-seat="${e.seat}"]`);
        const sr = src ? src.getBoundingClientRect() : $('#hand').getBoundingClientRect();
        const ids = [...prevRects.keys()].filter(id => !v.hand.some(c => c.id === id));
        tops.forEach((t, k) => {
          const tr = t.getBoundingClientRect();
          const from = (e.seat === v.seat && ids[k] && prevRects.get(ids[k])) || { left: sr.left + sr.width / 2 - tr.width * .35, top: sr.top + sr.height / 2 - tr.height * .35, width: tr.width * .7, height: tr.height * .7 };
          t.style.visibility = 'hidden';
          const b = document.createElement('div'); b.className = 'back';
          fly(b, from, tr, k * 160, 650);
          setTimeout(() => { t.style.visibility = ''; }, k * 160 + 650);
        });
      } else if (e.kind === 'call') {
        sfx.call();
        const t = e.seat === v.seat ? $('#hand') : document.querySelector(`.opp[data-seat="${e.seat}"]`);
        if (t) {
          const r = t.getBoundingClientRect(), b = document.createElement('div');
          b.className = 'call-bubble'; b.textContent = 'Брехун!';
          b.style.left = (r.left + r.width / 2) + 'px'; b.style.top = (r.top + (e.seat === v.seat ? 0 : r.height / 2)) + 'px';
          document.body.appendChild(b);
          b.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-90%) scale(1.25)', opacity: 1, offset: .2 },
            { transform: 'translate(-50%,-100%) scale(1)', opacity: 1, offset: .75 }, { transform: 'translate(-50%,-130%) scale(.9)', opacity: 0 }], { duration: 1800, fill: 'both' })
            .finished.then(() => b.remove(), () => b.remove());
        }
      } else if (e.kind === 'shot') {
        showGun(v, e);
      }
    }
  }
  // револьвер на весь екран: барабан крутиться → клац або БАХ
  const GUN_SVG = `<svg class="gun" viewBox="0 0 320 170" aria-hidden="true">
    <defs><linearGradient id="gm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9ced6"/><stop offset=".5" stop-color="#7d8591"/><stop offset="1" stop-color="#3e444d"/></linearGradient>
    <linearGradient id="gw" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a5a32"/><stop offset="1" stop-color="#4e2f17"/></linearGradient></defs>
    <rect x="150" y="38" width="160" height="22" rx="5" fill="url(#gm)"/>
    <rect x="296" y="30" width="10" height="10" rx="2" fill="#5b626c"/>
    <path d="M70 34 h95 v44 h-60 l-12 18 h-23 z" fill="url(#gm)"/>
    <path d="M78 78 l-34 72 q-4 10 6 12 l34 4 q10 1 12-8 l16-62 z" fill="url(#gw)"/>
    <path d="M104 92 q8 22 28 14" fill="none" stroke="#3e444d" stroke-width="6" stroke-linecap="round"/>
    <path d="M60 38 l-14 -10 q-6 -2 -6 4 l10 14 z" fill="#5b626c"/>
    <g class="cyl"><circle cx="128" cy="56" r="27" fill="url(#gm)" stroke="#2c3138" stroke-width="2"/>
      <circle cx="128" cy="40" r="6" fill="#1b1e22"/><circle cx="142" cy="48" r="6" fill="#1b1e22"/><circle cx="142" cy="64" r="6" fill="#1b1e22"/>
      <circle cx="128" cy="72" r="6" fill="#1b1e22"/><circle cx="114" cy="64" r="6" fill="#1b1e22"/><circle cx="114" cy="48" r="6" fill="#1b1e22"/>
      <circle cx="128" cy="56" r="4" fill="#9aa1ab"/></g>
    <g class="flash"><path d="M308 49 l40 -22 l-12 18 l34 4 l-34 6 l14 20 l-42 -18 z" fill="#ffd54a"/><circle cx="312" cy="49" r="9" fill="#fff6c2"/></g>
  </svg>`;
  function showGun(v, e) {
    clearTimeout(App.gunTimer);
    const old = document.getElementById('gun-overlay');
    if (old) old.remove();
    const o = document.createElement('div');
    o.id = 'gun-overlay';
    const p = v.players[e.seat];
    const mine = e.seat === v.seat;
    o.innerHTML = `<div class="gun-box">
      <div class="gun-who">${mine ? '<span class="me-nick">Ви</span> натискаєте на курок…' : `${nameOf(v, e.seat)} натискає на курок…`}</div>
      ${GUN_SVG}
      <div class="gun-res"></div>
      <div class="gun-ch">${chambers(Math.max(0, e.shots - 1), 'big')}</div></div>`;
    document.body.appendChild(o);
    o.classList.add('spin');
    // після показу карт — барабан, потім результат
    const t0 = 1400;
    setTimeout(() => sfx.spin(), t0);
    App.gunTimer = setTimeout(() => {
      o.classList.remove('spin');
      const res = o.querySelector('.gun-res');
      o.querySelector('.gun-ch').innerHTML = chambers(e.shots, 'big');
      if (e.hit) {
        o.classList.add('bang');
        res.innerHTML = `<div class="bang-word">БАХ!</div><div>${mine ? 'Ви вибуваєте' : `${esc(p.name)} вибуває`}</div>`;
        sfx.bang();
        document.body.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-9px,5px)' }, { transform: 'translate(8px,-6px)' },
          { transform: 'translate(-6px,-3px)' }, { transform: 'translate(4px,4px)' }, { transform: 'translate(0,0)' }], { duration: 450 });
      } else {
        o.classList.add('click');
        res.innerHTML = `<div class="click-word">клац…</div><div>порожньо — ${esc(p.name)} живий (${e.shots}/${E.CHAMBERS})</div>`;
        sfx.click();
      }
      App.gunTimer = setTimeout(() => { o.classList.add('out'); setTimeout(() => o.remove(), 500); }, 3000);
    }, t0 + 1300);
    o.style.animationDelay = '0s';
  }

  // ---------- кінець гри ----------
  function confetti(ms) {
    const cv = document.createElement('canvas');
    cv.id = 'confetti';
    document.body.appendChild(cv);
    const ctx = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    const W = innerWidth, Hh = innerHeight, COLORS = ['#f2c14e', '#e74c3c', '#3ddc84', '#4aa3ff', '#ff7ad9', '#fff', '#ff9f43'];
    const parts = [];
    const add = (x, y, vx, vy) => parts.push({ x, y, vx, vy, w: 6 + Math.random() * 7, h: 9 + Math.random() * 9, r: Math.random() * 6, vr: (Math.random() - .5) * .35, c: COLORS[parts.length % COLORS.length] });
    for (let k = 0; k < 200; k++) { const left = k % 2; add(left ? 0 : W, Hh * .8, (left ? 1 : -1) * (4 + Math.random() * 9), -6 - Math.random() * 11); }
    const t0 = performance.now();
    let rain = 0;
    const step = now => {
      const el = now - t0;
      if (el < ms - 1500 && now - rain > 60) { rain = now; for (let k = 0; k < 6; k++) add(Math.random() * W, -20, (Math.random() - .5) * 2, 2 + Math.random() * 3); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, Hh);
      ctx.globalAlpha = el > ms - 1200 ? Math.max(0, (ms - el) / 1200) : 1;
      for (let k = parts.length - 1; k >= 0; k--) {
        const p = parts[k];
        p.vx *= .985; p.vy = p.vy * .985 + .22; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        if (p.y > Hh + 30) { parts.splice(k, 1); continue; }
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2 * Math.abs(Math.cos(p.r * 2)), p.w, p.h * Math.abs(Math.cos(p.r * 2)) + 1);
        ctx.restore();
      }
      if (el < ms) requestAnimationFrame(step); else cv.remove();
    };
    requestAnimationFrame(step);
  }
  function renderWinner(v) {
    let o = document.getElementById('winner-banner');
    const r = v && v.phase === 'matchOver' && v.result;
    document.body.classList.toggle('has-winner', !!(r && r.winners && r.winners.length));
    if (!r || !r.winners || !r.winners.length) { if (o) o.remove(); return; }
    if (!o) { o = document.createElement('div'); o.id = 'winner-banner'; document.body.appendChild(o); }
    const w = r.winners[0];
    o.innerHTML = `<div class="wb-t">🏆 Переможець</div><div class="wb-n">${nameOf(v, w)}</div>${w === v.seat ? '<div class="wb-me">Це ви! 🎉</div>' : ''}`;
    document.documentElement.style.setProperty('--wb-h', (o.offsetTop + o.offsetHeight * 1.1 + 10) + 'px');
    const key = App.code + ':' + v.round + ':' + w;
    if (App.winKey !== key) { App.winKey = key; setTimeout(() => { sfx.fanfare(); confetti(9000); }, 300); }
  }
  function renderEnd(v) {
    const m = $('#modal-phase');
    if (v.phase !== 'matchOver') { m.classList.add('hidden'); return; }
    const P = v.players, w = v.result && v.result.winners ? v.result.winners[0] : -1;
    const order = P.map((p, i) => i).sort((a, b) => (b === w) - (a === w) || P[a].shots - P[b].shots);
    const host = App.role === 'host';
    m.querySelector('.modal').innerHTML = `<div class="big-msg"><span class="res-head">Гра закінчилась:</span> ${w >= 0 ? `живим лишився ${nameOf(v, w)}` : 'переможця нема'}</div>
      <table class="res-table"><tr><th>Гравець</th><th>Револьвер</th><th class="num"></th></tr>
      ${order.map(i => `<tr class="${i === w ? 'win' : ''}"><td>${nameOf(v, i)}</td><td>${chambers(P[i].shots)}</td><td class="num">${i === w ? '🏆' : P[i].left ? 'вийшов' : '💀'}</td></tr>`).join('')}</table>
      <div class="row end-row">${host ? '<button class="btn primary" data-host="lobby">Нова гра</button>' : '<span class="muted">Чекаємо на хоста…</span>'}</div>`;
    m.classList.remove('hidden');
  }

  // ---------- вікна ----------
  function openInfo(kind) {
    App.infoKind = kind;
    const box = $('#modal-info'), m = box.querySelector('.modal');
    let html = '<button class="btn small close" data-close>✕</button>';
    const v = App.view;
    if (kind === 'rules') html += $('#rules-tpl').innerHTML;
    else if (kind === 'look') html += Look.lookHTML();
    else if (kind === 'log' && v) {
      html += '<h2>Журнал</h2><div class="log">' + (v.feed || []).map(e => `<div>${feedHTML(e, v)}</div>`).join('') + '</div>';
    } else if (kind === 'menu') {
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-open="rules"><b>Правила гри</b>Як ходити, коли казати «Брехун!».</button>
        <button class="btn" data-open="look"><b>Вигляд столу</b>Фон столу й сорочка карт — лише для вас.</button>
        ${App.role === 'host' && H.game ? '<button class="btn" data-host="lobby"><b>Завершити гру</b>Повернутися в лобі.</button>' : ''}
        <button class="btn" data-leave><b>Вийти з кімнати</b>${App.role === 'host' ? 'Гра збережеться — можна продовжити.' : 'Можна повернутися з головного екрана.'}</button>
        <a class="btn" href="index.html?menu"><b>Інші ігри</b>«Брідж» і меню ігор.</a></div>`;
    } else if (kind === 'players' && App.role === 'host') {
      html += '<h2>Гравці</h2><div class="plist">' + H.seats.map((s, i) => {
        const p = H.game && H.game.players[i];
        return `<div class="pl-row"><span>${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : s.kind === 'gone' ? '🚪' : '👤'} <b>${esc(s.name)}</b>
          <span class="muted small">${s.kind === 'human' ? (s.online ? 'онлайн' : 'офлайн — ходить бот') : s.kind === 'bot' ? 'бот' : s.kind === 'gone' ? 'вийшов' : 'хост (ви)'}${p ? (p.alive ? ` · ${p.hand.length} ${E.cardsWordN(p.hand.length)}` : ' · вибув') : ''}</span></span>
          ${s.kind !== 'host' && s.kind !== 'gone' ? `<button class="btn small danger" data-kick="${i}">Кікнути</button>` : ''}</div>`;
      }).join('') + '</div>' + (H.specs.length ? `<p class="muted small">Дивляться: ${H.specs.map(x => esc(x.name)).join(', ')}</p>` : '');
    } else return;
    m.innerHTML = html;
    m.classList.toggle('wide', kind === 'rules' || kind === 'look' || kind === 'log');
    if (kind === 'look') Look.paintLookTiles(m);
    box.classList.remove('hidden');
  }
  function setLook(patch) {
    try { localStorage.setItem(Look.LS_LOOK, JSON.stringify({ ...Look.loadLook(), ...patch })); } catch (e) { /* */ }
    Look.applyLook();
    if (App.infoKind === 'look') openInfo('look');
  }

  // =====================================================================
  //                                 ПОДІЇ
  // =====================================================================
  function init() {
    const inName = $('#in-name');
    inName.value = localStorage.getItem(LS_NAME) || '';
    const q = new URLSearchParams(location.search);
    const room = Net.normCode(q.get('room'));
    if (room) $('#in-code').value = room;
    const needName = () => {
      const n = cleanName(inName.value);
      if (!n) { toast('Введіть своє ім’я'); inName.focus(); return null; }
      localStorage.setItem(LS_NAME, n);
      return n;
    };
    $('#btn-create').onclick = () => { const n = needName(); if (n) hostCreate(n); };
    $('#btn-join').onclick = () => {
      const n = needName(), c = Net.normCode($('#in-code').value);
      if (!n) return;
      if (c.length < 4) { toast('Введіть код кімнати'); return; }
      clientJoin(c, n);
    };
    $('#btn-addbot').onclick = hostAddBot;
    $('#btn-start').onclick = hostStart;
    $('#btn-leave').onclick = leave;
    $('#btn-home').onclick = () => { leave(); location.href = 'index.html?menu'; };
    $('#btn-copy').onclick = () => {
      const url = location.origin + location.pathname + '?room=' + App.code;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Посилання скопійовано'), () => toast(url, 6000));
    };
    $('#l-seats').onclick = e => { const b = e.target.closest('[data-rm]'); if (b && App.role === 'host') hostKick(+b.dataset.rm); };
    $('#btn-menu').onclick = () => openInfo('menu');
    $('#btn-sound').onclick = () => { App.sound = !App.sound; localStorage.setItem('bridge.sound', App.sound ? '1' : '0'); if (App.sound) sfx.ding(); renderSoundBtn(); };
    $('#btn-play').onclick = () => { if (App.sel.length) { act({ type: 'play', cards: App.sel.slice() }); App.sel = []; } };
    $('#btn-call').onclick = () => act({ type: 'call' });
    const setMoves = open => { App.movesOpen = open; document.body.classList.toggle('moves-open', open); $('#moves-tab').classList.remove('ping'); };
    $('#moves-tab').onclick = () => setMoves(!App.movesOpen);
    $('#moves-backdrop').onclick = () => setMoves(false);
    addEventListener('resize', () => { if (App.view) renderGame(App.view); });
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]');
      if (o) { openInfo(o.dataset.open); return; }
      const h = e.target.closest('[data-host]');
      if (h && App.role === 'host' && h.dataset.host === 'lobby') { $('#modal-info').classList.add('hidden'); hostToLobby(); return; }
      if (e.target.closest('[data-leave]')) { $('#modal-info').classList.add('hidden'); leave(); }
    });
    $('#modal-info').addEventListener('click', e => {
      if (e.target.id === 'modal-info' || e.target.closest('[data-close]')) { $('#modal-info').classList.add('hidden'); return; }
      const k = e.target.closest('[data-kick]');
      if (k && App.role === 'host') {
        if (k.dataset.sure) { hostKick(+k.dataset.kick); openInfo('players'); } else { k.dataset.sure = '1'; k.textContent = 'Точно?'; }
        return;
      }
      const lk = e.target.closest('[data-look]');
      if (lk) { setLook({ [lk.dataset.look]: lk.dataset.key }); return; }
      const ld = e.target.closest('[data-look-del]');
      if (ld) { localStorage.removeItem(ld.dataset.lookDel === 'table' ? Look.LS_LOOK_TABLE : Look.LS_LOOK_BACK); setLook({ [ld.dataset.lookDel]: ld.dataset.lookDel === 'table' ? 'green' : 'red' }); }
    });
    $('#modal-info').addEventListener('change', async e => {
      const up = e.target.closest('[data-upload]');
      if (!up || !up.files || !up.files[0]) return;
      const file = up.files[0], which = up.dataset.upload;
      if (!/^image\//.test(file.type)) { toast('Це не картинка'); return; }
      try {
        const data = which === 'table' ? await Look.readImage(file, 1920, 1200, false) : await Look.readImage(file, 300, 426, true);
        localStorage.setItem(which === 'table' ? Look.LS_LOOK_TABLE : Look.LS_LOOK_BACK, data);
        setLook({ [which]: 'custom' });
      } catch (x) { toast('Не вдалося зберегти картинку — спробуйте меншу', 4000); }
    });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const mi = $('#modal-info');
      if (!mi.classList.contains('hidden')) mi.classList.add('hidden'); else if (App.role) openInfo('menu');
    });
    renderAll();
    if (room && cleanName(inName.value)) {
      const h = loadJSON(LS_HOST);
      if (h && h.code === room) hostResume(h); else clientJoin(room, cleanName(inName.value));
    }
  }

  window.LiarDebug = { App, H, E, act, hostCreate, hostAddBot, hostStart, hostChanged, hostKick, hostProceed, hostToLobby, openInfo, leave, showGun };
  init();
})();

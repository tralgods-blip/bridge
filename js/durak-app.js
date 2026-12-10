/* «Дурень» — інтерфейс + хост/гравець. Як і в інших іграх: хост тримає справжню гру (DurakEngine) у своєму браузері,
 * керує ботами й кожному надсилає лише його view. Мережа — js/net.js (свій префікс кімнат), вигляд — js/look.js,
 * один акаунт на кількох пристроях — js/mirror.js. */
(function () {
  'use strict';
  const E = window.DurakEngine, Bot = window.DurakBot, Net = window.Net, Look = window.Look;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'durak.host.v1', LS_CLIENT = 'durak.client.v1', LS_NAME = 'bridge.name', LS_OPTS = 'durak.opts.v1';
  const BOT_NAMES = ['Остап', 'Марта', 'Тарас', 'Ліна', 'Богдан', 'Ярина', 'Назар', 'Олеся', 'Степан', 'Зоряна', 'Данило', 'Соломія', 'Мирон'];
  const NICK_COLORS = ['#7fd3ff', '#ffd166', '#c39bff', '#7ef29d', '#ff9ff3', '#ffb86b', '#6ee7e7', '#d4f07a', '#a0c4ff', '#f7a6c8', '#9be7c4', '#e6c07b'];
  const TEAM = [{ n: 'Команда A', c: '#4aa3ff' }, { n: 'Команда Б', c: '#ff7a59' }];
  const OPEN_MS = 70000, DEF_MS = 75000, THROW_MS = 45000, PARTY_MS = 45000;

  const App = { role: null, code: null, lobby: null, view: null, sel: null, client: null, netState: '' };
  const H = { net: null, seats: [], specs: [], game: null, opts: loadOpts(), parked: null, botTimer: null, turnTimer: null, partyTimer: null, reopenTimer: null, tries: 0, fresh: false, sugNo: {} };

  function loadOpts() { try { return E.normOpts(JSON.parse(localStorage.getItem(LS_OPTS) || 'null')); } catch (e) { return E.normOpts(); } }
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
  function show(id) { ['start', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id)); document.body.classList.toggle('in-game', id === 'game'); }
  Account.isBusy = () => !!App.role;
  function nickSpan(v, i, nameHtml) {
    if (i == null || i < 0) return `<b>${nameHtml}</b>`;
    if (v && v.seat >= 0 && i === v.seat) return `<b class="me-nick">${nameHtml}</b>`;
    return `<b class="nick" style="color:${NICK_COLORS[i % NICK_COLORS.length]}">${nameHtml}</b>`;
  }
  const nameOf = (v, i) => nickSpan(v, i, esc(v.players[i] ? v.players[i].name : '?'));
  const ptsWord = n => (n % 10 === 1 && n % 100 !== 11) ? 'очко' : ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) ? 'очки' : 'очок';

  // ---------- карти ----------
  const FACE = { J: 1, Q: 1, K: 1, A: 1 };
  function cardEl(c, extra) {
    const d = document.createElement('div');
    const face = !!FACE[c.r];
    d.className = 'card' + (isRed(c.s) ? ' red' : '') + (face ? ' pic' : '') + (extra ? ' ' + extra : '');
    const r = E.rs(c.r), s = E.SUIT_SYM[c.s];
    const own = !face || c.r === 'A';
    d.innerHTML = (face ? `<img class="c-img" src="img/cards/${c.r}${c.s}.png" alt="" draggable="false">` : `<span class="c-mid">${s}</span>`)
      + (own ? `<span class="c-tl">${r}<br>${s}</span><span class="c-br">${r}<br>${s}</span>` : '');
    d.dataset.id = c.id;
    return d;
  }
  const cardHTML = (c, extra) => cardEl(c, extra).outerHTML;
  const suitHTML = s => `<span class="${isRed(s) ? 'suit-red' : ''}">${E.SUIT_SYM[s]}</span>`;
  const cardTxt = c => `<b class="ctxt${isRed(c.s) ? ' suit-red' : ''}">${E.rs(c.r)}${E.SUIT_SYM[c.s]}</b>`;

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
  const vib = p => { if (navigator.vibrate) try { navigator.vibrate(p); } catch (e) { /* */ } };
  const sfx = {
    ding() { vib(120); if (!App.sound) return; tone(880, 0, .6); tone(1318.5, .13, .6); },
    warn(sec) { if (!App.sound) return; (sec <= 10 ? [0, .18, .36] : [0, .22]).forEach(d => tone(sec <= 10 ? 740 : 523, d, .12, 'square', .14)); },
    card() { if (!App.sound) return; noise(0, .07, .9, 2600, 1.6); },
    beat() { if (!App.sound) return; noise(0, .05, 1.2, 3200, 2); tone(660, 0, .08, 'triangle', .08); },
    take() { if (!App.sound) return; noise(0, .4, .6, 900, .6); tone(220, .05, .25, 'sawtooth', .07); },
    bito() { if (!App.sound) return; noise(0, .32, .5, 1800, .7); },
    deal() { if (!App.sound) return; for (let k = 0; k < 4; k++) noise(k * .07, .05, .5, 2400, 2); },
    shuffle() { if (!App.sound) return; for (let k = 0; k < 14; k++) noise(k * .045, .04, .45, 2000 + (k % 3) * 600, 2); },
    out() { if (!App.sound) return; [784, 988, 1175].forEach((f, k) => tone(f, k * .1, .3, 'triangle', .22)); },
    fool() { if (!App.sound) return; [392, 370, 349, 311].forEach((f, k) => tone(f, k * .22, .3, 'sawtooth', .1)); },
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
    H.seats = [{ token: Account.roomToken(App.code), name, kind: 'host', online: true, login: Account.login }];
    H.origHost = H.seats[0].token;
    H.game = null; H.parked = null;
    H.failover = false;
    hostOpen(true);
  }
  // keep — F5 посеред гри: одразу за стіл. Без keep (вийшли й знову відкрили кімнату) — у лобі, незакінчена гра відкладається
  function hostResume(saved, keep) {
    App.code = saved.code;
    const live = saved.game && saved.game.phase !== 'matchOver' ? saved.game : null;
    if (!keep) { H.parked = live ? { game: live, seats: saved.seats } : saved.parked || null; saved = { ...saved, game: null }; }
    else H.parked = saved.parked || null;
    H.seats = saved.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    H.game = saved.game && saved.game.phase !== 'matchOver' ? saved.game : null;
    if (!H.game) H.seats = H.seats.filter(s => s.kind !== 'human' && s.kind !== 'gone');
    const hs = H.seats.find(s => s.kind === 'host');
    if (hs && Account.ok) { hs.token = Account.roomToken(App.code); hs.login = Account.login; }
    H.origHost = saved.origHost || (hs && hs.token);
    if (saved.opts) H.opts = E.normOpts(saved.opts);
    H.failover = false;
    hostOpen(false);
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
          if (H.fresh && !H.seats.some(s => s.kind === 'human')) {
            App.code = Net.makeCode();
            const hs = H.seats[meIdx()];
            if (hs && Account.ok) { hs.token = Account.roomToken(App.code); H.origHost = hs.token; }
            hostChanged(); reopen(100); return;
          }
          H.tries++;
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
  const M = () => H.mirror || (H.mirror = Mirror(H, send));   // js/mirror.js: один акаунт на кількох пристроях
  function send(conn, d) { try { if (conn && conn.open) conn.send(d); } catch (e) { /* ignore */ } }

  function hostOnData(conn, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hello') {
      const token = String(d.token || '').slice(0, 64), name = cleanName(d.name) || 'Гравець', login = Account.normLogin(d.login);
      if (!token) return;
      if (login && (H.seats.some(s => s.login === login && s.token !== token) || H.specs.some(x => x.login === login && x.token !== token))) {
        send(conn, { t: 'err', msg: `Логін «${login}» у цій кімнаті вже зайнятий іншим гравцем. Увійдіть під своїм логіном.`, fatal: true });
        setTimeout(() => conn.close(), 800);
        return;
      }
      if (M().hello(conn, token, d.dev)) { hostChanged(); return; }
      const i = H.seats.findIndex(s => s.kind === 'human' && s.token === token);
      if (i >= 0) {
        const s = H.seats[i];
        if (s.conn && s.conn !== conn) try { s.conn.close(); } catch (e) { /* */ }
        s.conn = conn; s.online = true;
        if (!H.game) s.name = uniqName(name, i);
        hostChanged();
        if (token === H.origHost && meTok() !== H.origHost) {
          toast(`${s.name} повернувся — віддаю йому хост назад`, 4000);
          setTimeout(() => { const k = H.seats.findIndex(x => x.token === token); if (k >= 0 && App.role === 'host' && !H.moving) hostTransfer(k); }, 1500);
        }
        return;
      }
      if (H.game) {   // гра вже йде — дивиться, сяде з наступної партії
        const sp = H.specs.find(x => x.token === token);
        if (sp) sp.conn = conn;
        else {
          if (H.specs.length >= 12) { send(conn, { t: 'err', msg: 'Забагато глядачів.', fatal: true }); setTimeout(() => conn.close(), 800); return; }
          H.specs.push({ token, name, conn, login });
          toast(H.game.teams ? `${name} дивиться гру — у командній грі сяде з нового матчу` : `${name} дивиться гру — зіграє з наступної партії`, 4000);
        }
        hostChanged();
        return;
      }
      if (H.seats.length >= E.MAX_PLAYERS) { send(conn, { t: 'err', msg: 'Кімната заповнена (максимум 12).', fatal: true }); setTimeout(() => conn.close(), 800); return; }
      H.seats.push({ token, name: uniqName(name), kind: 'human', conn, online: true, login, dev: d.dev });
      toast(`${name} приєднується`);
      hostChanged();
      return;
    }
    let i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) i = M().seatOf(conn);
    if (i >= 0 && d.t === 'act') hostAct(i, d.a);
  }
  function hostOnClose(conn) {
    if (M().drop(conn)) return;
    const si = H.specs.findIndex(x => x.conn === conn);
    if (si >= 0) { H.specs.splice(si, 1); hostChanged(); return; }
    const i = H.seats.findIndex(s => s.conn === conn);
    if (i < 0) return;
    if (M().promote(i)) { hostChanged(); return; }
    const s = H.seats[i];
    s.conn = null; s.online = false;
    if (!H.game) { H.seats.splice(i, 1); toast(`${s.name} вийшов`); }
    else toast(`${s.name} відключився — поки його нема, за нього ходить бот`, 4000);
    hostChanged();
  }

  function hostAct(i, a) {
    if (!H.game || H.moving) return;
    const tell = m => { if (H.seats[i] && H.seats[i].kind === 'host') toast(m); else { send(H.seats[i] && H.seats[i].conn, { t: 'err', msg: m }); M().each(i, c => send(c, { t: 'err', msg: m })); } };
    if (H.paused) { tell('Гра на паузі'); return; }
    const err = E.act(H.game, i, a);
    if (err) { tell(err); return; }
    hostChanged();
  }
  // наступна партія: глядачі сідають за стіл
  function hostProceed() {
    clearTimeout(H.partyTimer); H.partyTimer = null;
    const g = H.game;
    if (!g || g.phase !== 'partyOver' || H.moving) return;
    if (H.paused) { H.proceedPending = true; return; }
    if (!g.teams) H.specs.slice().forEach(x => {
      if (H.seats.length >= E.MAX_PLAYERS) return;
      const nm = uniqName(x.name);
      if (E.addPlayer(g, nm, false)) { H.seats.push({ token: x.token, name: nm, kind: 'human', conn: x.conn, online: true, login: x.login }); H.specs.splice(H.specs.indexOf(x), 1); }
    });
    E.proceed(g);
    hostChanged();
  }

  // за кого ходить бот: боти, а також люди офлайн (щоб гра не стояла)
  const autoSeat = i => { const s = H.seats[i]; return s && (isBotSeat(s) || (s.kind === 'human' && !s.online)); };
  function botCandidates(g) {
    const w = E.waiting(g);
    if (!w) return [];
    const list = w.seats.slice();
    if (w.kind === 'defend' && w.throwers) list.push(...w.throwers);
    return list.filter(autoSeat);
  }
  function scheduleBot() {
    clearTimeout(H.botTimer);
    H.botTimer = null;
    const g = H.game;
    if (!g || g.phase !== 'play' || H.paused || H.moving) return;
    const c = botCandidates(g);
    if (!c.length) return;
    const human = c.every(i => H.seats[i].kind === 'human');
    const delay = 900 + Math.random() * 900 + (human ? 2500 : 0);
    H.botTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || g2.phase !== 'play' || H.paused || H.moving) return;
      for (const i of botCandidates(g2)) {
        const a = Bot.decide(E.view(g2, i));
        if (a && !E.act(g2, i, a)) { hostChanged(); return; }
      }
    }, delay);
  }
  // час: відкрити відбій / відбитися / підкинути
  function syncTurnTimer() {
    const g = H.game;
    const w = g && g.phase === 'play' ? E.waiting(g) : null;
    if (!w || !w.seats.length) { clearTimeout(H.turnTimer); H.turnKey = null; H.deadline = 0; H.waitKind = null; return; }
    if (H.paused) return;
    const key = g.party + ':' + g.turnNo + ':' + w.kind;
    if (key === H.turnKey) return;
    H.turnKey = key;
    const ms = H.resumeLeft || (w.kind === 'open' ? OPEN_MS : w.kind === 'defend' ? DEF_MS : THROW_MS);
    H.resumeLeft = null;
    H.deadline = Date.now() + ms;
    H.waitKind = w.kind;
    clearTimeout(H.turnTimer);
    H.turnTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || H.turnKey !== key || g2.phase !== 'play' || H.moving || H.paused) return;
      E.timeout(g2);   // відкрити — найменшою, відбиватися — бере, підкидати — пас
      hostChanged();
    }, ms);
  }
  // запобіжник: дедлайн давно минув, а таймер не спрацював (сон вкладки тощо)
  setInterval(() => {
    if (App.role !== 'host' || !H.game || H.paused || H.moving || !H.deadline) return;
    if (Date.now() - H.deadline > 2500 && H.game.phase === 'play') { H.turnKey = null; E.timeout(H.game); hostChanged(); }
  }, 1000);

  function hostSave() { RoomTime.touch('durak', App.code, !!H.game); try { const st = hostState(); localStorage.setItem(LS_HOST, JSON.stringify(st)); RoomSync.push('durak', App.code, 'host', st); } catch (e) { /* */ } }
  function lobbyPayload() {
    const pk = H.parked && H.parked.game;
    return { code: App.code, opts: H.opts, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })),
      parked: pk ? { party: pk.party, names: pk.players.filter(p => !p.left).map(p => p.name) } : null };
  }
  function gameView(i) {
    const v = E.view(H.game, i);
    v.turnLeft = H.deadline ? Math.max(0, H.deadline - Date.now()) : null;
    if (H.paused) { v.paused = true; v.turnLeft = H.pausedLeft; v.can = null; }
    v.partyLeft = H.partyAt ? Math.max(0, H.partyAt - Date.now()) : null;
    v.seats = H.seats.map(s => ({ kind: s.kind, online: s.kind !== 'human' || !!s.online }));
    v.specs = H.specs.map(x => x.name);
    return v;
  }
  // відбій закінчився — 1.5–2 с усі бачать стіл, потім «бито» або карти летять тому, хто бере
  function syncClose() {
    const g = H.game, w = g && g.phase === 'play' ? E.waiting(g) : null;
    if (!w || w.kind !== 'resolve' || H.closeTimer || H.paused || H.moving) return;
    H.closeTimer = setTimeout(() => {
      H.closeTimer = null;
      const g2 = H.game, w2 = g2 && g2.phase === 'play' ? E.waiting(g2) : null;
      if (!w2 || w2.kind !== 'resolve' || H.paused || H.moving) return;
      E.closeBout(g2);
      hostChanged();
    }, w.took ? 2000 : 1600);
  }
  function hostChanged() {
    syncTurnTimer();
    syncClose();
    const g = H.game;
    if (g && g.phase === 'partyOver' && !H.partyTimer && !H.paused) { H.partyAt = Date.now() + PARTY_MS; H.partyTimer = setTimeout(hostProceed, PARTY_MS); }
    if (!g || g.phase !== 'partyOver') { clearTimeout(H.partyTimer); H.partyTimer = null; H.partyAt = 0; }
    hostSave();
    if (g) {
      H.seats.forEach((s, i) => { if (s.kind === 'human' && s.conn) send(s.conn, { t: 'view', v: gameView(i) }); M().each(i, c => send(c, { t: 'view', v: gameView(i) })); });
      H.specs.forEach(x => send(x.conn, { t: 'view', v: gameView(-1) }));
      setView(gameView(meIdx()));
    } else {
      const L = lobbyPayload();
      H.seats.forEach((s, i) => { if (s.kind === 'human' && s.conn) send(s.conn, { t: 'lobby', lobby: { ...L, me: i } }); M().each(i, c => send(c, { t: 'lobby', lobby: { ...L, me: i } })); });
      App.lobby = { ...L, me: meIdx() };
      App.view = null;
    }
    scheduleBot();
    sendBackup();
    renderAll();
  }

  // ---------- запасна копія гри: якщо хост вилетить, гру підхопить наступний гравець ----------
  const meTok = () => { const x = H.seats[meIdx()]; return x ? x.token : ''; };
  function hostState() {
    return { code: App.code, game: H.game, opts: H.opts, ts: Date.now(), seats: H.seats.map(({ conn, ...x }) => x), origHost: H.origHost || '', parked: H.game ? null : H.parked || null };
  }
  function successorIdx() {
    const n = H.seats.length, mi = meIdx();
    for (let k = 1; k < n; k++) { const i = (mi + k) % n, x = H.seats[i]; if (x.kind === 'human' && x.conn && x.online) return i; }
    return -1;
  }
  function sendBackup() {
    if (H.backupT) return;
    H.backupT = setTimeout(() => {
      H.backupT = null;
      if (App.role !== 'host' || H.moving) return;
      const i = successorIdx(), x = i >= 0 ? H.seats[i] : null;
      if (H.succConn && (!x || H.succConn !== x.conn)) send(H.succConn, { t: 'backup', state: null });
      H.succConn = x ? x.conn : null;
      if (x) send(x.conn, { t: 'backup', state: hostState() });
    }, 400);
  }
  function hostYield() {
    const st = hostState(), me = H.seats[meIdx()], name = me ? me.name : (cleanName(Account.name) || 'Гравець');
    stopHost();
    H.seats = [];
    App.hostFallback = st;
    toast('Гру вже веде інший гравець — підключаюсь до нього…', 4000);
    clientJoin(st.code, name, true);
  }
  function hostTransfer(i) {
    const t = H.seats[i];
    if (H.moving) return;
    if (!t || t.kind !== 'human' || !t.conn || !t.online) { toast('Передати хост можна лише гравцю, який зараз на зв’язку'); return; }
    const mi = meIdx(), me = H.seats[mi];
    const myToken = Account.roomToken(App.code) || rid();
    const seats = H.seats.map((x, k) => {
      const { conn, ...y } = x;
      if (k === mi) return { ...y, kind: 'human', token: myToken };
      if (k === i) return { ...y, kind: 'host' };
      return y;
    });
    H.moving = true;
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.partyTimer); H.partyTimer = null; clearTimeout(H.closeTimer); H.closeTimer = null;
    send(t.conn, { t: 'take-host', state: { code: App.code, game: H.game, opts: H.opts, seats, origHost: t.token } });
    H.seats.forEach((x, k) => { if (x.conn && k !== i) send(x.conn, { t: 'host-moving', name: t.name }); });
    H.specs.forEach(x => send(x.conn, { t: 'host-moving', name: t.name }));
    M().all(c => send(c, { t: 'host-moving', name: t.name }));
    const code = App.code, name = me.name;
    localStorage.removeItem(LS_HOST);
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token: myToken, ts: Date.now() }));
    RoomSync.push('durak', code, 'client', { name }, { now: true, demote: true });
    $('#modal-info').classList.add('hidden');
    toast(`Хост тепер — ${t.name}. Перепідключаюсь як гравець…`, 4000);
    setTimeout(() => { stopHost(); H.seats = []; H.moving = false; clientJoin(code, name, true); }, 900);
  }
  function hostTakeover(st, failover) {
    if (App.client) App.client.close();
    App.client = null;
    App.code = st.code;
    H.game = st.game || null;
    if (st.opts) H.opts = E.normOpts(st.opts);
    H.parked = st.parked || null;
    H.paused = false; H.pausedLeft = H.resumeLeft = null; H.proceedPending = false;
    H.seats = st.seats.map(x => ({ ...x, conn: null, online: x.kind !== 'human' }));
    H.origHost = st.origHost || meTok();
    H.failover = !!failover;
    H.moving = false;
    H.specs = [];
    App.backup = null;
    localStorage.removeItem(LS_CLIENT);
    if (!failover) toast('Тепер ви хост — кнопка «Гравці» вгорі', 4000);
    hostOpen(false);
  }
  function clientFailover() {
    const st = App.backup && App.backup.state, myTok = App.token;
    if (!st || !st.seats || !st.seats.some(x => x.token === myTok)) { App.backup = null; return; }
    const old = st.seats.find(x => x.kind === 'host');
    const seats = st.seats.map(x => x.kind === 'host' ? { ...x, kind: 'human' } : x.token === myTok ? { ...x, kind: 'host' } : x);
    App.backup = null;
    hostTakeover({ ...st, seats }, true);
    toast(`${old ? old.name : 'Хост'} відключився — гру тепер ведете ви. Коли повернеться, хост перейде до нього.`, 6000);
  }
  function hostAddBot() {
    if (H.game || H.seats.length >= E.MAX_PLAYERS) return;
    const used = new Set(H.seats.map(s => s.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || uniqName('Бот');
    H.seats.push({ token: 'bot-' + rid(), name, kind: 'bot', online: true });
    hostChanged();
  }
  function hostSetOpt(k, val) {
    if (H.game || App.role !== 'host') return;
    H.opts = E.normOpts({ ...H.opts, [k]: val });
    try { localStorage.setItem(LS_OPTS, JSON.stringify(H.opts)); } catch (e) { /* */ }
    hostChanged();
  }
  // команди: напарники — через одного; перемішати — випадково переставити всіх, крім хоста
  function hostShuffle() {
    if (H.game) return;
    const hi = meIdx(), host = H.seats[hi], rest = H.seats.filter((s, i) => i !== hi);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    rest.splice(hi, 0, host);
    H.seats = rest;
    hostChanged();
  }
  function hostStart() {
    if (H.seats.length < E.MIN_PLAYERS) { toast('Потрібно щонайменше 2 гравці'); return; }
    H.specs.forEach(x => { if (H.seats.length < E.MAX_PLAYERS) H.seats.push({ token: x.token, name: uniqName(x.name), kind: 'human', conn: x.conn, online: true, login: x.login }); });
    H.specs = [];
    H.parked = null;
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: s.kind === 'bot' })), H.opts);
    hostChanged();
  }
  function hostParkedResume() {
    const pk = H.parked;
    if (!pk || !pk.game || H.game) return;
    const lobby = H.seats;
    H.seats = pk.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    const hs = H.seats.find(s => s.kind === 'host');
    if (hs && Account.ok) { hs.token = Account.roomToken(App.code); hs.login = Account.login; }
    H.game = pk.game; H.parked = null;
    H.paused = false; H.pausedLeft = H.resumeLeft = null; H.turnKey = null;
    lobby.filter(s => s.kind === 'human' && s.conn).forEach(s => {
      const k = H.seats.findIndex(x => x.kind === 'human' && x.token === s.token);
      if (k >= 0) { H.seats[k].conn = s.conn; H.seats[k].online = true; }
      else H.specs.push({ token: s.token, name: s.name, conn: s.conn, login: s.login });
    });
    hostChanged();
  }
  function hostTogglePause() {
    if (!H.game) return;
    if (!H.paused) {
      H.paused = true;
      H.pausedLeft = H.deadline ? Math.max(5000, H.deadline - Date.now()) : null;
      clearTimeout(H.turnTimer); clearTimeout(H.botTimer); clearTimeout(H.partyTimer); H.partyTimer = null; H.deadline = 0;
      if (H.game.phase === 'partyOver') H.proceedPending = true;
      toast('⏸ Гру поставлено на паузу');
    } else {
      H.paused = false;
      H.resumeLeft = H.pausedLeft; H.pausedLeft = null; H.turnKey = null;
      H.proceedPending = false;
      toast('▶ Гру продовжено');
    }
    hostChanged();
  }
  function hostToLobby() {
    H.paused = false; H.pausedLeft = H.resumeLeft = null; H.proceedPending = false;
    clearTimeout(H.partyTimer); H.partyTimer = null;
    H.game = null;
    H.seats = H.seats.filter(s => s.kind !== 'gone' && (s.kind !== 'human' || s.online));
    hostChanged();
  }
  // завершити матч «без кінця» — після партії
  function hostEndMatch() {
    if (!H.game) return;
    const e = E.endMatch(H.game);
    if (e) { toast(e); return; }
    hostChanged();
  }
  function hostKick(i) {
    const s = H.seats[i];
    if (!s || s.kind === 'host') return;
    M().kick(i);
    if (s.conn) { send(s.conn, { t: 'kicked' }); setTimeout(() => { try { s.conn.close(); } catch (e) { /* */ } }, 300); }
    if (H.game) {
      E.removePlayer(H.game, i);
      s.kind = 'gone'; s.conn = null; s.online = false;
    } else H.seats.splice(i, 1);
    hostChanged();
  }
  function stopHost() {
    clearTimeout(H.backupT); H.backupT = null; H.succConn = null;
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.partyTimer); clearTimeout(H.reopenTimer); clearTimeout(H.closeTimer); H.closeTimer = null;
    H.partyTimer = null; H.turnKey = null; H.deadline = 0;
    H.paused = false; H.pausedLeft = H.resumeLeft = null; H.proceedPending = false;
    H.seats.forEach(s => { if (s.conn) try { s.conn.close(); } catch (e) { /* */ } });
    H.specs.forEach(x => { try { x.conn.close(); } catch (e) { /* */ } });
    M().clear();
    H.specs = [];
    if (H.net) H.net.close();
    H.net = null;
    H.game = null;
  }

  // =====================================================================
  //                              ГРАВЕЦЬ
  // =====================================================================
  function clientJoin(code, name, keepView) {
    App.role = 'client'; App.code = code; App.lobby = null; if (!keepView) App.view = null;
    document.body.classList.remove('is-host');
    const saved = loadJSON(LS_CLIENT);
    const token = Account.roomToken(code) || (saved && saved.code === code && saved.token ? saved.token : rid());
    App.token = token;
    App.hostLostAt = 0;
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token, ts: Date.now() }));
    RoomSync.push('durak', code, 'client', { name }, { now: true });
    App.netState = 'Підключення…';
    if (App.client) App.client.close();
    App.client = Net.join(code, {
      onOpen() { App.hostLostAt = 0; App.hostFallback = null; App.netState = 'Підключено до хоста'; App.client.send({ t: 'hello', name, token, login: Account.login, dev: devId() }); renderAll(); },
      onData: clientOnData,
      onLost() { App.hostLostAt = Date.now(); App.netState = 'Зв’язок з хостом втрачено — перепідключаюсь…'; toast(App.netState); renderAll(); },
      onError(e) {
        if (e.type === 'peer-unavailable' && App.hostFallback) {
          const st = App.hostFallback;
          App.hostFallback = null;
          if (App.client) App.client.close();
          App.client = null;
          hostResume(st, true);
          return;
        }
        if (e.type === 'ice-timeout') { App.netState = 'Кімнату знайдено, але з’єднатися з хостом напряму не вдається — схоже, мережа блокує прямі з’єднання (мобільний інтернет, роутер провайдера). Повторюю… Спробуйте іншу мережу (Wi-Fi ↔ мобільний).'; renderAll(); return; }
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
    else if (d.t === 'view') { RoomTime.touch('durak', App.code, true); setView(d.v); renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); if (d.fatal) leave(); }
    else if (d.t === 'kicked') { toast('Хост прибрав вас з гри', 4000); localStorage.removeItem(LS_CLIENT); leave(); }
    else if (d.t === 'take-host' && d.state) hostTakeover(d.state);
    else if (d.t === 'host-moving') toast(`Хоста передано: ${d.name}. Перепідключення…`, 4000);
    else if (d.t === 'backup') App.backup = d.state ? { state: d.state, ts: Date.now() } : null;
  }

  function act(a) {
    App.sel = null;
    if (App.role === 'host') hostAct(meIdx(), a);
    else if (App.client && !App.client.send({ t: 'act', a })) toast('Немає зв’язку з хостом');
  }
  function leave() {
    if (App.role === 'host') { hostSave(); RoomSync.flush(); stopHost(); }
    if (App.client) App.client.close();
    App.client = null; App.role = null; App.view = null; App.lobby = null;
    App.backup = null; App.hostFallback = null; App.hostLostAt = 0;
    $('#modal-phase').classList.add('hidden');
    $('#modal-info').classList.add('hidden');
    document.body.classList.remove('is-host');
    renderWinner(null);
    history.replaceState(null, '', location.pathname);
    keepAwake(false);
    renderAll();
  }

  // мій хід: треба відкрити відбій чи відбиватися
  function myTurnKey(v) {
    if (!v || v.seat < 0 || !v.wait || v.phase !== 'play') return null;
    const w = v.wait;
    if ((w.kind === 'open' || w.kind === 'defend') && w.seats.includes(v.seat)) return v.party + ':' + (v.bout ? v.bout.att + '>' + v.bout.def : '') + ':' + w.kind + ':' + (v.bout && v.bout.table.length);
    return null;
  }
  function setView(v) {
    const prev = App.view;
    App.view = v;
    App.deadline = v && v.turnLeft != null && !v.paused ? Date.now() + v.turnLeft : 0;
    App.partyDeadline = v && v.partyLeft != null ? Date.now() + v.partyLeft : 0;
    const k = myTurnKey(v);
    if (k && App.dingKey !== k && !(prev && myTurnKey(prev) && v.wait.kind === 'defend')) sfx.ding();   // відбиваюсь далі — не дзвонимо на кожну підкинуту
    if (k) App.dingKey = k;
    keepAwake(true);
  }

  // =====================================================================
  //                              МАЛЮВАННЯ
  // =====================================================================
  function renderAll() {
    Account.live('durak', App.role && App.code ? { role: App.role, code: App.code } : null);
    renderSoundBtn();
    if (!App.view) {
      document.body.classList.remove('dk-out');
      $('#modal-phase').classList.add('hidden');
      renderWinner(null);
      document.querySelectorAll('.flyer, #confetti').forEach(x => x.remove());
      App.winKey = null; App.seenSeq = 0; App.animReady = false; App.endKey = null;
      unhold();
    }
    if (!App.role) { show('start'); renderResume(); return; }
    if (App.view) { show('game'); renderGame(App.view); return; }
    show('lobby');
    renderLobby(App.lobby);
  }
  function renderResume() {
    const box = $('#resume');
    box.innerHTML = '';
    // кімнати однакові на всіх пристроях акаунта (js/roomsync.js): свіжіша копія з іншого пристрою замінює локальну
    const h0 = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT), h = (h0 && RoomSync.fresher('durak', h0.code, h0.ts)) || h0;
    const showC = c && c.code && (!h || h.code !== c.code) && !RoomSync.hasHost('durak', c.code);
    const rows = [];
    if (h && h.code) rows.push({ ts: h.ts || 0, text: `<b>Відкрити кімнату</b> ${esc(h.code)}${(h.game && h.game.phase !== 'matchOver') || h.parked ? ' <span class="muted">(є незакінчена гра)</span>' : ''}` + RoomTime.html('durak', h.code, h.ts || 0), go: () => { if (!Account.ok) return Account.open(() => hostResume(h)); hostResume(h); }, del: () => { localStorage.removeItem(LS_HOST); RoomSync.drop('durak', h.code); } });
    if (showC) rows.push({ ts: c.ts || 0, text: `<b>Повернутися</b> в кімнату ${esc(c.code)}` + RoomTime.html('durak', c.code, c.ts || 0), go: () => { const j = () => clientJoin(c.code, cleanName($('#in-name').value) || c.name); if (!Account.ok) return Account.open(j); j(); }, del: () => { localStorage.removeItem(LS_CLIENT); RoomSync.drop('durak', c.code); } });
    rows.push(...RoomSync.rows('durak', [h && h.code, showC && c.code].filter(Boolean), {
      host: st => { if (!Account.ok) return Account.open(() => hostResume(st)); hostResume(st); },
      client: (code, nm) => { const j = () => clientJoin(code, cleanName($('#in-name').value) || nm || cleanName(Account.name) || 'Гравець'); if (!Account.ok) return Account.open(j); j(); },
    }));
    if (!App.syncAt || Date.now() - App.syncAt > 15000) { App.syncAt = Date.now(); RoomSync.pull('durak', () => {
      RoomSync.reconcile('durak', [h0 && h0.code && { code: h0.code, role: 'host', data: h0 }, c && c.code && { code: c.code, role: 'client', data: { name: c.name } }], code => {
        if (h0 && h0.code === code) localStorage.removeItem(LS_HOST);
        if (c && c.code === code) localStorage.removeItem(LS_CLIENT);
      });
      if (!App.role) renderResume();
    }); }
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
    const seats = L ? L.seats : [], n = seats.length, o = E.normOpts(L && L.opts), eff = E.normOpts(o, Math.max(2, n));
    const teams = !!o.teams && E.teamsFit(n);
    $('#l-count').textContent = n ? `(${n}/${E.MAX_PLAYERS})` : '';
    const order = seats.map((s, i) => [s, i]);
    if (!teams) order.sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]);
    $('#l-seats').innerHTML = n ? order.map(([s, i]) => `
      <li class="${s.online ? '' : 'off'}">
        <span class="ico">${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : '👤'}</span>
        <span class="nm">${esc(s.name)}${L.me === i ? ' <span class="muted">(ви)</span>' : ''}${s.kind === 'bot' ? ' <span class="muted small">бот</span>' : ''}</span>
        ${teams ? `<span class="team-tag" style="--tc:${TEAM[i % 2].c}">${TEAM[i % 2].n}</span>` : ''}
        ${host && s.kind === 'human' && s.online ? `<button class="btn small x" data-tohost="${i}" title="Передати хост">👑</button>` : ''}
        ${host && s.kind !== 'host' ? `<button class="btn small x" data-rm="${i}" title="Прибрати">✕</button>` : ''}
      </li>`).join('') : '<li class="muted">Чекаємо на зв’язок з хостом…</li>';
    $('#btn-addbot').disabled = n >= E.MAX_PLAYERS;
    $('#btn-shuffle').classList.toggle('hidden', !teams);
    const minD = E.minDecks(Math.max(2, n), o.deck);
    document.querySelectorAll('#l-opts .seg').forEach(seg => {
      const k = seg.dataset.opt;
      seg.querySelectorAll('button').forEach(b => {
        b.classList.toggle('on', String(k === 'decks' ? eff.decks : o[k]) === b.dataset.v);
        b.disabled = !host || (k === 'decks' && +b.dataset.v < minD);
        b.classList.toggle('rec', k === 'decks' && n >= 2 && +b.dataset.v === E.recDecks(n, o.deck));
      });
    });
    // підказка: гравців багато для однієї колоди — запропонувати більше
    const rec = E.recDecks(Math.max(2, n), o.deck), sk = n + ':' + o.deck + ':' + rec, sug = $('#l-suggest');
    const showSug = n >= 2 && eff.decks < rec && !H.sugNo[sk];
    sug.classList.toggle('hidden', !showSug);
    if (showSug) {
      const total = eff.decks * o.deck, dealt = n * E.HAND;
      sug.innerHTML = `<div>🃏 За столом ${n} гравців: з ${eff.decks === 1 ? 'однієї колоди' : eff.decks + ' колод'} (${total} карт) на руки піде ${dealt}, у прикупі лишиться лише ${total - dealt}.
        <b>Зробити ${rec} ${rec < 5 ? 'колоди' : 'колод'} (${rec * o.deck} карт)?</b></div>`
        + (host ? `<div class="row"><button class="btn primary small" data-sug="yes">Так, ${rec} ${rec < 5 ? 'колоди' : 'колод'}</button><button class="btn small" data-sug="no" data-key="${sk}">Ні, лишити</button></div>` : '<div class="muted small">Вирішує хост.</div>');
    }
    const endTxt = E.END_PARTIES[o.end] ? `матч на ${E.END_PARTIES[o.end]} партій` : 'матч без кінця — хост завершує через меню ☰';
    const deckTxt = `${eff.decks > 1 ? eff.decks + ' колоди по ' : 'колода '}${o.deck} карт${eff.decks > 1 ? ' (' + eff.decks * o.deck + ')' : ''}`;
    $('#l-note').innerHTML = `${o.mode === 'transfer' ? 'Перевідний' : 'Простий'} дурень · ${deckTxt} · ${endTxt}.`
      + (o.teams && !teams ? ` <b class="warn-t">Команди — лише на 4 або 6 гравців (зараз ${n}), тож кожен грає сам за себе.</b>` : teams ? ` Команди: напарники через одного (${n === 4 ? '2×2' : '3×3'}).` : '')
      + (n < E.MIN_PLAYERS ? ' <b class="warn-t">Потрібно щонайменше 2 гравці.</b>' : '');
    $('#btn-start').disabled = n < E.MIN_PLAYERS;
    const pk = L && L.parked, pb = $('#l-parked');
    pb.classList.toggle('hidden', !pk);
    if (pk) pb.innerHTML = `<div><b>Незакінчена гра</b> — партія ${pk.party}, за столом: ${pk.names.map(esc).join(', ')}</div>`
      + (host ? `<div class="row"><button class="btn primary" data-parked="go">▶ Повернутися до гри</button><button class="btn small" data-parked="drop" title="Забути цю гру">✕ Забути</button></div>
        <div class="muted small">Або налаштуйте нову гру нижче й натисніть «Почати гру» — незакінчена тоді зникне.</div>`
        : '<div class="muted small">Хост може повернутися до неї або почати нову.</div>');
  }

  const MYTURN = '<span class="myturn">Ваш хід</span>';
  function statusText(v) {
    const me = v.seat >= 0 ? v.players[v.seat] : null, b = v.bout, w = v.wait;
    if (v.phase === 'matchOver') return 'Матч завершено';
    if (v.phase === 'partyOver') return v.partyRes && v.partyRes.draw ? 'Нічия — дурня нема' : `Партію завершено`;
    if (v.paused) return '⏸ <b>Гра на паузі</b> <span class="st-sub">' + (App.role === 'host' ? '— продовжити: «Гравці» → ▶ Продовжити гру' : '— чекаємо, поки хост продовжить') + '</span>';
    if (!b || !w) return '';
    const A = nameOf(v, b.att), D = nameOf(v, b.def);
    if (me && me.out) return `Ви вийшли${me.place ? '' : ''} — дивіться партію. ${w.kind === 'open' ? `Ходить ${A} під ${D}` : `Відбивається ${D}`}`;
    const ranks = [...new Set(b.table.flatMap(p => p.d ? [p.a.r, p.d.r] : [p.a.r]))].map(E.rs).join(', ');
    if (w.kind === 'resolve') return w.took ? `${b.def === v.seat ? 'Ви берете' : D + ' бере'} ${b.table.length * 2 - b.table.filter(p => !p.d).length} ${E.cardsWord(b.table.length * 2 - b.table.filter(p => !p.d).length)}` : `Бито! ${b.def === v.seat ? 'Ви відбились' : D + ' відбився'}`;
    if (w.kind === 'open') {
      if (b.att === v.seat) return `${MYTURN} <span class="st-sub">походьте будь-якою картою під ${D}</span>`;
      return `Ходить ${A} під ${b.def === v.seat ? '<b class="me-nick">вас</b>' : D}…`;
    }
    if (w.kind === 'defend') {
      if (b.def === v.seat) {
        const tr = v.can && (v.can.transferIds.length || v.can.showIds.length);
        return `<span class="myturn">Відбивайтесь!</span> <span class="st-sub">виберіть карту, потім ту, яку б'єте${tr ? ' · можна перевести' : ''} — або «Беру»</span>`;
      }
      if (v.can && v.can.throwIds.length) return `${D} відбивається <span class="st-sub">можна підкинути: ${ranks}</span>`;
      return `${D} відбивається…`;
    }
    // підкидання після відбою / коли бере
    if (b.taking) {
      if (b.def === v.seat) return `Ви берете <span class="st-sub">чекаємо, чи ще підкинуть…</span>`;
      if (v.can && v.can.throwIds.length) return `${D} бере <span class="st-sub">можна ще підкинути (${ranks}) або «Пас»</span>`;
      return `${D} бере…`;
    }
    if (b.def === v.seat) return `Ви відбились! <span class="st-sub">чекаємо, чи ще підкинуть…</span>`;
    if (v.can && v.can.throwIds.length) return `${D} відбився <span class="st-sub">підкиньте (${ranks}) або «Бито»</span>`;
    return `${D} відбився…`;
  }


  // місце під статус і кнопки лише росте (не зменшується) — стіл не стрибає, коли з'являються/зникають кнопки чи рядок підказки
  const held = {};
  function hold(sel) {
    const el = document.querySelector(sel);
    if (!el || !el.offsetParent) return;
    const h = el.offsetHeight;
    if (h > (held[sel] || 0)) { held[sel] = h; el.style.minHeight = h + 'px'; }
  }
  function unhold() { Object.keys(held).forEach(k => { delete held[k]; const el = document.querySelector(k); if (el) el.style.minHeight = ''; }); }
  addEventListener('resize', unhold);

  // ---------- стіл ----------
  function renderGame(v) {
    renderWinner(v);
    const prevHand = new Map(), prevTable = new Map();
    document.querySelectorAll('#hand .card').forEach(el => prevHand.set(el.dataset.id, el.getBoundingClientRect()));
    document.querySelectorAll('#field .card').forEach(el => prevTable.set(el.dataset.id, { r: el.getBoundingClientRect(), html: el.outerHTML }));
    const feed = v.feed || [];
    const fresh = App.animReady ? feed.filter(e => e.seq > (App.seenSeq || 0)) : [];
    App.seenSeq = v.seq;
    const me = v.seat, N = v.players.length, b = v.bout, playing = v.phase === 'play';
    $('#g-code').textContent = App.code;
    const NP = E.END_PARTIES[v.opts.end];
    $('#g-round').innerHTML = `Партія ${v.party}${NP ? ' з ' + NP : ''} · козир ${suitHTML(v.trump)}${v.opts.mode === 'transfer' ? ' · перевідний' : ''}`;

    // суперники навколо столу (як у «Брехуні»): одразу після мене — ліворуч, далі вгорі, потім праворуч
    const order = [];
    if (me < 0) for (let k = 0; k < N; k++) order.push(k); else for (let k = 1; k < N; k++) order.push((me + k) % N);
    const phone = innerWidth <= 600, n = order.length, grid = phone && n >= 4;
    const short = !phone && innerHeight < 780 && n >= 3;
    const sL = n <= 2 || grid ? 0 : short ? Math.min(3, Math.ceil(n / 2)) : Math.floor(n / 3);
    const sR = n <= 2 || grid ? 0 : short ? Math.min(3, Math.floor(n / 2)) : sL;
    const top = $('#opp-top');
    top.classList.toggle('grid', grid);
    if (grid) order.sort((a, c) => v.players[a].out - v.players[c].out);
    const waitSeats = v.wait && playing ? v.wait.seats : [];
    const tile = i => {
      const p = v.players[i], seat = v.seats && v.seats[i], off = seat && !seat.online;
      const isAtt = b && b.att === i && playing, isDef = b && b.def === i && playing;
      // хто що робить — лише рамкою (без написів): ходить — золота, відбивається — червона, бере — червона пунктирна, пас — зелена
      const passed = b && b.passed.includes(i) && playing && !isDef;
      const att = isAtt && !isDef && !b.table.length;
      const tip = isDef ? (b.taking ? 'бере' : 'відбивається') : att ? 'ходить' : passed ? 'пас' : p.left ? 'пішов' : p.out ? 'вийшов' : off ? 'офлайн — грає бот' : '';
      const wait = waitSeats.includes(i) && v.wait.kind !== 'throw';
      return `<div data-seat="${i}" title="${tip}" class="opp${wait ? ' turn' : ''}${isDef ? ' def' : ''}${isDef && b.taking ? ' taking' : ''}${att ? ' att' : ''}${passed ? ' passed' : ''}${p.out ? ' done' : ''}${off ? ' off' : ''}"${v.teams ? ` style="--tc:${TEAM[p.team].c}"` : ''}>
        <div class="o-name">${v.teams ? '<i class="tdot"></i>' : ''}${p.isBot ? '<span class="o-bot">🤖</span>' : ''}<span class="n" style="color:${NICK_COLORS[i % NICK_COLORS.length]}">${esc(p.name)}</span>${p.pog ? `<span class="o-pog" title="Погони: ${p.pog}">🎖${p.pog > 1 ? p.pog : ''}</span>` : ''}</div>
        <div class="o-cards">${p.count ? '<div class="mini-back"></div>'.repeat(Math.min(p.count, 6)) : '<span class="o-out">' + (p.left ? '' : '🏁') + '</span>'}</div>
        <div class="o-meta"><b>${p.count}</b> ${E.cardsWordN(p.count)} · <span class="o-pts">★ ${p.pts}</span></div>
      </div>`;
    };
    $('#opp-left').innerHTML = order.slice(0, sL).reverse().map(tile).join('');
    top.innerHTML = order.slice(sL, n - sR).map(tile).join('');
    $('#opp-right').innerHTML = order.slice(n - sR).map(tile).join('');
    if (grid && b) {
      const t = top.querySelector('.opp.def') || top.querySelector('.opp.turn'), key = v.party + ':' + b.def;
      if (t && App.oppScroll !== key) {
        App.oppScroll = key;
        const tr = t.getBoundingClientRect(), br = top.getBoundingClientRect();
        if (tr.left < br.left || tr.right > br.right) top.scrollBy({ left: tr.left - br.left - (br.width - tr.width) / 2, behavior: 'smooth' });
      }
    }

    // козир — помітно: на ПК угорі ліворуч, на телефоні в куті столу
    const tb = `<span class="tb-l">Козир</span><span class="tb-s ${isRed(v.trump) ? 'suit-red' : ''}">${E.SUIT_SYM[v.trump]}</span><span class="tb-n">${E.SUIT_NAME[v.trump]}</span>`;
    $('#trump-badge').innerHTML = tb; $('#trump-mini').innerHTML = tb;
    // прикуп + козир
    const tc = v.trumpCard;
    $('#talon').innerHTML = v.talon
      ? `<div class="tl-stack">${tc ? cardHTML(tc, 'tl-trump') : ''}${'<div class="back"></div>'.repeat(Math.min(4, Math.ceil((v.talon - 1) / 6) + (v.talon > 1 ? 1 : 0)))}</div><div class="tl-n">прикуп <b>${v.talon}</b></div>`
      : `<div class="tl-empty" title="Козир">${suitHTML(v.trump)}</div><div class="tl-n">козир · прикуп порожній</div>`;
    // бито
    $('#bito').innerHTML = `<div class="bt-stack">${'<div class="back"></div>'.repeat(Math.min(5, Math.ceil(v.discard / 6)))}</div><div class="tl-n">${v.discard ? `бито <b>${v.discard}</b>` : 'бито'}</div>`;

    // поле бою
    const can = v.can || null, sel = App.sel && v.hand.some(c => c.id === App.sel) ? App.sel : null;
    App.sel = sel;
    const targets = sel && can && can.beat[sel] ? can.beat[sel] : [];
    const field = $('#field');
    field.innerHTML = b && b.table.length ? b.table.map((p, k) => `<div class="pair${p.d ? ' beaten' : ''}${targets.includes(k) ? ' target' : ''}" data-k="${k}">
        ${cardHTML(p.a, 'pa')}${p.d ? cardHTML(p.d, 'pd') : ''}</div>`).join('')
      : `<div class="field-empty">${playing && b ? (b.att === me ? 'Ваш хід — клацніть карту' : 'Чекаємо на хід…') : ''}</div>`;
    field.classList.toggle('many', !!b && b.table.length > 4);
    field.querySelectorAll('.pair.target').forEach(el => { el.onclick = () => { act({ type: 'beat', idx: +el.dataset.k, card: sel }); }; });

    $('#status').innerHTML = statusText(v);
    const mp = me >= 0 ? v.players[me] : null;
    document.body.classList.toggle('dk-out', !!mp && mp.out && v.phase === 'play');

    // рука
    const handEl = $('#hand');
    const usable = c => !!can && (can.open || can.throwIds.includes(c.id) || !!can.beat[c.id] || can.transferIds.includes(c.id) || can.showIds.includes(c.id));
    const sorted = sortHand(v.hand, v.trump);
    handEl.className = can && sorted.some(usable) ? 'active' : '';
    handEl.innerHTML = '';
    sorted.forEach(c => {
      const ok = usable(c);
      // як у Бріджі: що можна — яскраве й трохи підняте (зелене — походити/підкинути, жовте — побити, синє — перевести), решта — темна
      const kind = !ok ? '' : can.beat[c.id] ? ' k-beat' : (can.transferIds.includes(c.id) || can.showIds.includes(c.id)) ? ' k-tr' : ' k-throw';
      const el = cardEl(c, (ok ? 'ok' + kind : '') + (c.id === sel ? ' sel' : '') + (c.s === v.trump ? ' trumpy' : ''));
      el.onclick = () => clickCard(c);
      handEl.appendChild(el);
    });
    fitHand(handEl, sorted.length);
    $('#me').classList.toggle('turn', !!myTurnKey(v));
    $('#me-line').innerHTML = me < 0 ? '<span>👁 Ви дивитесь гру</span>'
      : mp.out ? `<span>🏁 Ви вийшли — дивіться, хто буде дурнем</span><span class="o-pts">★ ${mp.pts}</span>`
      : `<span class="me-nick">${esc(mp.name)}</span>${v.teams ? `<span class="team-tag" style="--tc:${TEAM[mp.team].c}">${TEAM[mp.team].n}</span>` : ''}<span><b>${v.hand.length}</b> ${E.cardsWordN(v.hand.length)}</span><span class="o-pts">★ ${mp.pts} ${ptsWord(mp.pts)}</span>${mp.pog ? `<span>🎖 погони ×${mp.pog}</span>` : ''}`;
    // кнопки
    const bTake = $('#btn-take'), bPass = $('#btn-pass'), bTr = $('#btn-transfer'), bSh = $('#btn-show');
    bTake.classList.toggle('hidden', !(can && can.take));
    bPass.classList.toggle('hidden', !(can && can.pass));
    bPass.textContent = b && b.taking ? 'Пас — хай бере' : 'Бито';
    bTr.classList.toggle('hidden', !(can && sel && can.transferIds.includes(sel)));
    const showId = can && (sel && can.showIds.includes(sel) ? sel : !sel && can.showIds.length ? can.showIds[0] : null);
    bSh.classList.toggle('hidden', !showId);
    bSh.dataset.card = showId || '';
    bSh.innerHTML = showId ? `👁 Показати козир ${cardTxt(v.hand.find(c => c.id === showId))}` : '';
    $('#actions').classList.toggle('hidden', me < 0 || !mp || mp.out);

    tickTimer();
    hold('#status'); hold('#actions');
    renderEnd(v);
    if (fresh.length && fresh.length < 30 && !document.hidden) animate(fresh, v, prevHand, prevTable);
    App.animReady = true;
  }
  // рука: спершу не козирні по мастях (чергуючи колір), козирі — праворуч; у масті — за старшинством
  function sortHand(h, trump) {
    const so = ['S', 'D', 'C', 'H'].filter(s => s !== trump).concat([trump]);
    return h.slice().sort((a, c) => so.indexOf(a.s) - so.indexOf(c.s) || E.RV[a.r] - E.RV[c.r]);
  }
  // багато карт — тісніше, щоб рука влазила в ширину
  function fitHand(el, n) {
    if (!n) return;
    const cw = parseFloat(getComputedStyle(el).getPropertyValue('--cw')) || 76;
    const W = el.clientWidth - 24;
    const step = n > 1 ? Math.min(cw * 1.04, (W - cw) / (n - 1)) : cw;
    el.style.setProperty('--ov', Math.min(0, step - cw).toFixed(1) + 'px');
  }
  function clickCard(c) {
    const v = App.view, can = v && v.can;
    if (!can) return;
    if (can.open || can.throwIds.includes(c.id)) { act({ type: 'attack', card: c.id }); return; }
    const t = can.beat[c.id] || [], tr = can.transferIds.includes(c.id), sh = can.showIds.includes(c.id);
    if (!t.length && !tr && !sh) { toast(v.bout && v.bout.def === v.seat ? 'Ця карта не б’є жодної на столі' : 'Цю карту зараз покласти не можна'); return; }
    if (App.sel === c.id) { App.sel = null; renderGame(v); return; }
    // одна карта на столі, яку вона б'є, і нема перекладу — б'ємо одразу
    if (t.length === 1 && !tr && !sh) { act({ type: 'beat', idx: t[0], card: c.id }); return; }
    App.sel = c.id;
    renderGame(v);
  }

  function feedHTML(e, v) {
    const who = nameOf(v, e.seat);
    switch (e.kind) {
      case 'party': return `<span class="sep">— Партія ${e.party}: козир ${cardHTML(e.trump, 'mini')}${e.decks > 1 ? ` · ${e.decks} колоди (${e.total} карт)` : ''}. Починає ${who} —</span>`;
      case 'open': return `${who} ходить ${cardHTML(e.card, 'mini')} під ${nameOf(v, e.def)}`;
      case 'throw': return `${who} підкидає ${cardHTML(e.card, 'mini')}`;
      case 'beat': return `${who} б'є ${cardHTML(e.over, 'mini')} — ${cardHTML(e.card, 'mini')}`;
      case 'transfer': return `${who} переводить ${cardHTML(e.card, 'mini')} на ${nameOf(v, e.def)}`;
      case 'show': return `${who} показує козир ${cardHTML(e.card, 'mini')} і переводить на ${nameOf(v, e.def)}`;
      case 'taking': return `${who}: «Беру»`;
      case 'took': return `${who} бере ${e.n} ${E.cardsWord(e.n)}`;
      case 'bito': return `<span class="muted">Бито (${e.n} ${E.cardsWordN(e.n)})</span>`;
      case 'deal': return '';
      case 'out': return `🏁 ${who} виходить`;
      case 'timeout': return e.take ? `⏱ ${who} не встиг відбитися — бере` : `⏱ ${who} не встиг — походив бот`;
      case 'left': return `🚪 ${who} виходить з гри`;
      case 'joined': return `${who} сідає за стіл`;
      case 'stuck': return 'Партія затяглася — нічия';
      case 'partyEnd': return e.abandoned ? 'Партію перервано — грати нікому' : e.draw ? '🤝 Нічия — дурня нема' : `🃏 Дурень — ${e.fools.map(i => nameOf(v, i)).join(', ')}${e.pogony ? ` · 🎖 погони (${nameOf(v, e.pogony.by)} вийшов з ${cardHTML(e.pogony.card, 'mini')})` : ''}`;
      case 'end': return `🏆 Матч виграв ${e.winners.map(i => nameOf(v, i)).join(', ')}`;
      default: return '';
    }
  }
  function tickTimer() {
    const v = App.view, el = $('#g-timer');
    if (!el) return;
    const w = v && v.wait;
    const live = v && App.deadline && v.phase === 'play' && w && w.seats.length && !v.paused;
    const left = live ? Math.max(0, App.deadline - Date.now()) : 0;
    const mine = live && w.seats.includes(v.seat);
    if (live && mine && w.kind !== 'throw') {
      const k = App.dingKey;
      if (left <= 10000 && left > 0 && App.warnKey !== k + ':10') { App.warnKey = k + ':10'; sfx.warn(10); }
    }
    const txt = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
    const show = live && left > 0;
    el.className = !show ? 'hidden' : (mine ? 'mine' : '') + (left < 10000 ? ' warn' : '');
    const who = w && w.kind === 'throw' ? (mine ? 'Підкинути ще' : 'Підкидають') : mine ? 'Ваш час' : w && v.players[w.seats[0]] ? esc(v.players[w.seats[0]].name) : '';
    el.innerHTML = show ? `⏱ ${who}: <b>${txt}</b>` : '';
    document.querySelectorAll('.opp .o-tm').forEach(x => { x.textContent = show ? '⏱ ' + txt : ''; x.classList.toggle('warn', left < 10000); });
    const pc = document.getElementById('party-cd');
    if (pc) { const l = App.partyDeadline ? Math.max(0, Math.ceil((App.partyDeadline - Date.now()) / 1000)) : 0; pc.textContent = l ? `через ${l} с` : ''; }
  }
  setInterval(tickTimer, 500);

  // ---------- анімації ----------
  function fly(el, from, to, delay, dur, rot) {
    el.classList.add('flyer');
    Object.assign(el.style, { left: from.left + 'px', top: from.top + 'px', width: to.width + 'px', height: to.height + 'px' });
    el.style.setProperty('--cw', to.width + 'px');
    document.body.appendChild(el);
    const dx = (to.left + to.width / 2) - (from.left + to.width / 2), dy = (to.top + to.height / 2) - (from.top + to.height / 2);
    const s0 = Math.max(.3, from.width / to.width);
    const a = el.animate([
      { transform: `translate(${(from.width - to.width) / 2}px, ${(from.height - to.height) / 2}px) scale(${s0})`, opacity: .2 },
      { transform: `translate(${dx * .5}px, ${dy * .5 - 30}px) rotate(${rot || (dx >= 0 ? 10 : -10)}deg) scale(1.05)`, opacity: 1, offset: .55 },
      { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(1)`, opacity: 1 },
    ], { duration: dur, delay, easing: 'cubic-bezier(.35,.6,.3,1)', fill: 'both' });
    const done = () => el.remove();
    a.finished.then(done, done);
    return a;
  }
  const seatRect = (v, i) => {
    if (i === v.seat) return $('#hand').getBoundingClientRect();
    const t = document.querySelector(`.opp[data-seat="${i}"]`);
    return t ? t.getBoundingClientRect() : null;
  };
  const shrink = (r, f) => ({ left: r.left + r.width * (1 - f) / 2, top: r.top + r.height * (1 - f) / 2, width: r.width * f, height: r.height * f });
  // «озвучка»: що сказав гравець — хмаринка над його плиткою (або над моєю рукою), що зникає
  const SAY = { taking: ['Беру!', 'take'], transfer: ['Переводжу!', 'go'], out: ['Вийшов! 🏁', 'go'], timeout: ['⏱ Не встиг', ''] };
  function say(v, seat, text, cls) {
    const r = seatRect(v, seat);
    if (!r) return;
    const b = document.createElement('div');
    b.className = 'say ' + (cls || '');
    b.textContent = text;
    b.style.left = (r.left + r.width / 2) + 'px';
    b.style.top = Math.max(30, r.top + (seat === v.seat ? 6 : 2)) + 'px';
    document.body.appendChild(b);
    b.animate([{ transform: 'translate(-50%,-60%) scale(.4)', opacity: 0 }, { transform: 'translate(-50%,-100%) scale(1.08)', opacity: 1, offset: .12 },
      { transform: 'translate(-50%,-100%) scale(1)', opacity: 1, offset: .75 }, { transform: 'translate(-50%,-130%) scale(.95)', opacity: 0 }],
      { duration: 1700, easing: 'ease-out' }).finished.then(() => b.remove(), () => b.remove());
  }
  function animate(fresh, v, prevHand, prevTable) {
    let sound = null;
    for (const e of fresh) {
      if (SAY[e.kind] && e.seat >= 0) say(v, e.seat, SAY[e.kind][0], SAY[e.kind][1]);
      if (e.kind === 'pass') say(v, e.seat, e.taking ? 'Пас' : 'Бито', 'ok');
      if (e.kind === 'open' || e.kind === 'throw' || e.kind === 'beat' || e.kind === 'transfer') {
        sound = sound || (e.kind === 'beat' ? 'beat' : 'card');
        const el = document.querySelector(`#field .card[data-id="${CSS.escape(e.card.id)}"]`);
        if (!el || prevTable.has(e.card.id)) continue;
        const tr = el.getBoundingClientRect();
        const src = prevHand.get(e.card.id) || (seatRect(v, e.seat) && shrink(seatRect(v, e.seat), .4));
        if (!src) continue;
        el.style.visibility = 'hidden';
        const f = el.cloneNode(true); f.style.visibility = '';
        fly(f, { left: src.left, top: src.top, width: src.width || tr.width * .5, height: src.height || tr.height * .5 }, tr, 0, 420).finished.then(() => { el.style.visibility = ''; }, () => { el.style.visibility = ''; });
        setTimeout(() => { el.style.visibility = ''; }, 500);
      } else if (e.kind === 'show') {
        const r = seatRect(v, e.seat);
        if (!r) continue;
        const b = document.createElement('div');
        b.className = 'show-pop';
        b.innerHTML = `${cardHTML(e.card)}<span>👁 козир</span>`;
        b.style.left = (r.left + r.width / 2) + 'px'; b.style.top = (r.top + (e.seat === v.seat ? -20 : r.height / 2)) + 'px';
        document.body.appendChild(b);
        b.animate([{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-80%) scale(1.1)', opacity: 1, offset: .15 }, { transform: 'translate(-50%,-80%) scale(1)', opacity: 1, offset: .8 }, { transform: 'translate(-50%,-90%) scale(.9)', opacity: 0 }], { duration: 1900, easing: 'ease-out' }).finished.then(() => b.remove(), () => b.remove());
        sound = 'card';
      } else if (e.kind === 'took' || e.kind === 'bito') {
        const to = e.kind === 'took' ? seatRect(v, e.seat) : $('#bito .bt-stack').getBoundingClientRect();
        if (!to) continue;
        let k = 0;
        e.cards.forEach(c => {
          const p = prevTable.get(c.id);
          if (!p) return;
          const holder = document.createElement('div'); holder.innerHTML = p.html;
          const f = holder.firstElementChild;
          const tgt = e.kind === 'took' ? shrink(to, .5) : to;
          const dst = { left: tgt.left + tgt.width / 2 - p.r.width / 2, top: tgt.top + tgt.height / 2 - p.r.height / 2, width: p.r.width, height: p.r.height };
          const a = fly(f, p.r, dst, k++ * 40, 480, e.kind === 'bito' ? 25 : -8);
          a.effect.setKeyframes([{ transform: 'none', opacity: 1 }, { transform: `translate(${dst.left - p.r.left}px, ${dst.top - p.r.top}px) rotate(${e.kind === 'bito' ? 30 : 0}deg) scale(${e.kind === 'took' ? .45 : .8})`, opacity: e.kind === 'took' ? .3 : .6 }]);
        });
        sound = e.kind === 'took' ? 'take' : 'bito';
      } else if (e.kind === 'deal') {
        const tl = document.querySelector('#talon .tl-stack') || $('#talon');
        const from = tl.getBoundingClientRect();
        let k = 0;
        e.got.forEach(g => {
          const to = seatRect(v, g.seat);
          if (!to) return;
          for (let j = 0; j < Math.min(g.n, 3); j++) {
            const bk = document.createElement('div'); bk.className = 'back';
            const cw = Math.min(56, from.width || 56);
            fly(bk, { left: from.left, top: from.top, width: cw, height: cw * 1.42 }, { ...shrink(to, .3), width: cw * .6, height: cw * .85 }, 380 + k++ * 70, 420);
          }
        });
        if (k) setTimeout(() => sfx.deal(), 380);
      } else if (e.kind === 'out' && e.seat === v.seat) sfx.out();
      else if (e.kind === 'party') sfx.shuffle();
    }
    if (sound) sfx[sound]();
  }

  // ---------- кінець партії / матчу ----------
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
    o.innerHTML = `<div class="wb-t">🏆 ${r.winners.length > 1 ? 'Переможці' : 'Переможець'}</div><div class="wb-n">${r.winners.map(i => nameOf(v, i)).join(', ')}</div>${r.winners.includes(v.seat) ? '<div class="wb-me">Це ви! 🎉</div>' : ''}`;
    document.documentElement.style.setProperty('--wb-h', (o.offsetTop + o.offsetHeight * 1.1 + 10) + 'px');
    const key = App.code + ':' + v.party + ':' + r.winners.join(',');
    if (App.winKey !== key) { App.winKey = key; setTimeout(() => { sfx.fanfare(); confetti(9000); }, 300); }
  }
  function partyTable(v, res) {
    const P = v.players;
    const rows = res.rows.slice().sort((a, b) => (a.fool ? 1 : 0) - (b.fool ? 1 : 0) || (res.teams ? b.pts - a.pts : 0) || a.place - b.place);
    const ico = r => res.teams ? (r.pts > 1 ? '🏆' : res.draw ? '🤝' : '🃏') : r.fool ? '🃏' : ['🥇', '🥈', '🥉'][r.place - 1] || r.place + '.';
    return `<table class="res-table"><tr><th></th><th>Гравець</th><th class="num">За партію</th><th class="num">Усього</th></tr>
      ${rows.map(r => `<tr class="${r.fool || (res.teams && !r.pts) ? 'fool' : (res.teams ? r.pts > 1 : r.place === 1) ? 'win' : ''}"><td>${ico(r)}</td>
        <td>${nameOf(v, r.seat)}${v.teams ? ` <span class="team-tag sm" style="--tc:${TEAM[P[r.seat].team].c}">${TEAM[P[r.seat].team].n}</span>` : ''}${r.fool ? ' <b class="st-bad">дурень</b>' : ''}${r.fool && res.pogony ? ' 🎖' : ''}</td>
        <td class="num">+${r.pts}${r.bonus ? ' <span class="muted small">(з погонами)</span>' : ''}</td><td class="num"><b>${P[r.seat].pts}</b></td></tr>`).join('')}</table>`;
  }
  function renderEnd(v) {
    const m = $('#modal-phase');
    if (v.phase !== 'partyOver' && v.phase !== 'matchOver') { m.classList.add('hidden'); App.endKey = null; return; }
    const host = App.role === 'host', res = v.partyRes, P = v.players;
    const key = v.phase + ':' + v.party;
    if (App.endKey !== key && res) {
      App.endKey = key;
      if (v.phase === 'partyOver') { if (res.fools.includes(v.seat)) sfx.fool(); else if (!res.draw) sfx.out(); }
    }
    let head = '';
    if (res) {
      head = res.abandoned ? 'Партію перервано — грати нікому'
        : res.draw ? '🤝 Нічия — останні вийшли разом, дурня нема'
        : res.teams ? `🃏 Програла ${TEAM[res.foolTeam].n}${res.fools.length ? ` — з картами ${res.fools.map(i => nameOf(v, i)).join(', ')}` : ''}${P[v.seat] && P[v.seat].team === res.foolTeam ? ' <span class="muted">(ваша)</span>' : ''}`
        : `🃏 Дурень: ${res.fools.map(i => nameOf(v, i)).join(', ')}${res.fools.includes(v.seat) ? ' <span class="muted">(це ви)</span>' : ''}`;
    }
    const pog = res && res.pogony ? `<div class="pogony">🎖 <b>Погони!</b> ${nameOf(v, res.pogony.by)} вийшов з ${cardHTML(res.pogony.card, 'rcard')} — ${res.fools.length > 1 ? 'дурням' : 'дурневі'} на плечі ${E.RANK_NAME[res.pogony.card.r] === 'шістка' ? 'шістки' : 'двійки'}. +1 очко.</div>` : '';
    if (v.phase === 'partyOver') {
      m.querySelector('.modal').innerHTML = `<div class="big-msg"><span class="res-head">Партія ${v.party}${E.END_PARTIES[v.opts.end] ? ' з ' + E.END_PARTIES[v.opts.end] : ''}:</span> ${head}</div>${pog}
        ${res ? partyTable(v, res) : ''}
        <div class="row end-row">${host ? `<button class="btn" data-host="endmatch">Завершити матч</button><button class="btn primary" data-host="next">Наступна партія ▶ <span id="party-cd" class="small"></span></button>` : '<span class="muted">Наступна партія <span id="party-cd"></span>…</span>'}</div>`;
    } else {
      const r = v.result, ids = r ? r.rank : P.map((p, i) => i);
      m.querySelector('.modal').innerHTML = `<div class="big-msg"><span class="res-head">Матч завершено.</span> ${r && r.winners.length ? `Переміг ${r.winners.map(i => nameOf(v, i)).join(', ')}` : ''}</div>
        ${res && res.fools.length ? `<div class="match-fool">🃏 Дурень — ${res.fools.map(i => nameOf(v, i)).join(', ')} (програв останню партію)${res.fools.includes(v.seat) ? ' <span class="muted">— це ви</span>' : ''}</div>` : ''}
        ${res ? `${res.fools.length ? '' : `<div class="muted small">Остання партія: ${head}</div>`}${pog}` : ''}
        <table class="res-table"><tr><th></th><th>Гравець</th><th class="num">Очки</th><th class="num">Погони</th></tr>
        ${ids.map((i, k) => `<tr class="${r && r.winners.includes(i) ? 'win' : ''}"><td>${['🥇', '🥈', '🥉'][k] || k + 1 + '.'}</td><td>${nameOf(v, i)}${P[i].left ? ' 🚪' : ''}${res && res.fools.includes(i) ? ' <b class="st-bad">🃏 дурень</b>' : ''}</td><td class="num"><b>${P[i].pts}</b></td><td class="num">${P[i].pog ? '🎖'.repeat(Math.min(3, P[i].pog)) + (P[i].pog > 3 ? '×' + P[i].pog : '') : ''}</td></tr>`).join('')}</table>
        <div class="row end-row">${host ? '<button class="btn primary" data-host="lobby">Нова гра</button>' : '<span class="muted">Чекаємо на хоста…</span>'}</div>`;
    }
    m.classList.remove('hidden');
    tickTimer();
  }

  // ---------- вікна ----------
  function scoreHTML(v) {
    const P = v.players, n = Math.max(0, ...P.map(p => p.hist.length));
    const ids = P.map((p, i) => i).sort((a, b) => P[b].pts - P[a].pts);
    return `<h2>Рахунок</h2><div class="score-wrap"><table class="res-table score"><tr><th>Гравець</th>${Array.from({ length: n }, (_, k) => `<th class="num">${k + 1}</th>`).join('')}<th class="num">Разом</th></tr>
      ${ids.map(i => `<tr><td>${nameOf(v, i)}${P[i].pog ? ' 🎖' + (P[i].pog > 1 ? P[i].pog : '') : ''}</td>${Array.from({ length: n }, (_, k) => { const x = P[i].hist[k]; return `<td class="num${x === 0 ? ' st-bad' : ''}">${x == null ? '—' : x === 0 ? '🃏' : '+' + x}</td>`; }).join('')}<td class="num"><b>${P[i].pts}</b></td></tr>`).join('')}</table></div>
      <p class="muted small">За партію: перший вийшов +3, другий +2, інші +1, дурень 🃏 0; погони — +1 тому, хто вийшов з ${v.minRank === '2' ? 'двійки' : 'шістки'}.</p>`;
  }
  // правила: <span class="rc" data-c="10H"> → справжня карта
  function rulesHTML() {
    const t = document.createElement('div');
    t.innerHTML = $('#rules-tpl').innerHTML;
    t.querySelectorAll('.rc').forEach((x, k) => {
      const code = x.dataset.c, s = code.slice(-1), r0 = code.slice(0, -1);
      x.outerHTML = cardHTML({ r: r0, s: s === 'X' ? 'S' : s, id: 'rule-' + k + code }, 'rcard');
    });
    return t.innerHTML;
  }
  function openInfo(kind) {
    App.infoKind = kind;
    const box = $('#modal-info'), m = box.querySelector('.modal');
    let html = '<button class="btn small close" data-close>✕</button>';
    const v = App.view;
    if (kind === 'rules') html += rulesHTML();
    else if (kind === 'look') html += Look.lookHTML();
    else if (kind === 'score') html += v ? scoreHTML(v) : '<p class="muted">Гра ще не почалась.</p>';
    else if (kind === 'log' && v) {
      html += '<h2>Журнал</h2><div class="log">' + (v.feed || []).map(e => feedHTML(e, v)).filter(Boolean).map(x => `<div>${x}</div>`).join('') + '</div>';
    } else if (kind === 'menu') {
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-acct><b>👤 Акаунт: ${esc(Account.login || '—')}</b>Логін і PIN — один на всі ігри.</button>
        <button class="btn" data-open="score"><b>Рахунок</b>Очки за кожну партію.</button>
        <button class="btn" data-open="rules"><b>Правила гри</b>Як ходити, підкидати й переводити.</button>
        <button class="btn" data-open="look"><b>Вигляд столу</b>Фон столу й сорочка карт — лише для вас.</button>
        ${App.role === 'host' && H.game && H.game.phase === 'partyOver' ? '<button class="btn" data-host="endmatch"><b>Завершити матч</b>Підбити підсумки за зіграні партії.</button>' : ''}
        ${App.role === 'host' && H.game ? '<button class="btn" data-host="lobby"><b>Завершити гру</b>Повернутися в лобі.</button>' : ''}
        <button class="btn" data-leave><b>Вийти з кімнати</b>${App.role === 'host' ? 'Гра збережеться — можна продовжити.' : 'Можна повернутися з головного екрана.'}</button>
        <button class="btn" data-home><b>Інші ігри</b>Меню ігор.</button></div>`;
    } else if (kind === 'players' && App.role === 'host') {
      html += '<h2>Гравці</h2><div class="plist">' + H.seats.map((s, i) => [s, i]).sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]).map(([s, i]) => {
        const p = H.game && H.game.players[i];
        return `<div class="pl-row"><span>${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : s.kind === 'gone' ? '🚪' : '👤'} <b>${esc(s.name)}</b>
          <span class="muted small">${s.kind === 'human' ? (s.online ? 'онлайн' : 'офлайн — ходить бот') : s.kind === 'bot' ? 'бот' : s.kind === 'gone' ? 'вийшов' : 'хост (ви)'}${p ? ` · ★ ${p.pts}${p.out ? '' : ` · ${p.hand.length} ${E.cardsWordN(p.hand.length)}`}` : ''}</span></span>
          <span class="pl-btns">${s.kind !== 'host' && s.kind !== 'gone' ? `<button class="btn small danger" data-kick="${i}">Кікнути</button>` : ''}
          ${s.kind === 'human' ? `<button class="btn small" data-tohost="${i}" ${s.online ? '' : 'disabled'}>Передати хост</button>` : ''}</span></div>`;
      }).join('') + '</div>' + (H.specs.length ? `<p class="muted small">Дивляться: ${H.specs.map(x => esc(x.name)).join(', ')}</p>` : '')
        + (H.game && H.game.phase !== 'matchOver' ? `<div class="row"><button class="btn ${H.paused ? 'primary' : ''}" data-host="pause">${H.paused ? '▶ Продовжити гру' : '⏸ Пауза'}</button></div>` : '');
    } else return;
    m.innerHTML = html;
    m.classList.toggle('wide', kind === 'rules' || kind === 'look' || kind === 'log' || kind === 'score');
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
    const live = Account.live('durak');
    const inName = $('#in-name');
    inName.value = localStorage.getItem(LS_NAME) || '';
    const q = new URLSearchParams(location.search);
    const room = Net.normCode(q.get('room'));
    if (room) $('#in-code').value = room;
    const needName = (after) => {
      if (!Account.ok) { Account.open(after); return null; }
      const n = cleanName(inName.value) || cleanName(Account.name);
      if (!n) { toast('Вкажіть ім’я в грі у вікні акаунта'); Account.open(after); return null; }
      localStorage.setItem(LS_NAME, n);
      return n;
    };
    $('#btn-create').onclick = () => { const n = needName(() => $('#btn-create').click()); if (n) hostCreate(n); };
    $('#btn-join').onclick = () => {
      const n = needName(() => $('#btn-join').click()), c = Net.normCode($('#in-code').value);
      if (!n) return;
      if (c.length < 4) { toast('Введіть код кімнати'); return; }
      clientJoin(c, n);
    };
    $('#btn-addbot').onclick = hostAddBot;
    $('#btn-shuffle').onclick = hostShuffle;
    $('#btn-start').onclick = hostStart;
    $('#btn-leave').onclick = leave;
    $('#btn-home').onclick = () => { leave(); location.href = 'index.html?menu'; };
    $('#btn-copy').onclick = () => {
      const url = location.origin + location.pathname + '?room=' + App.code;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => toast('Посилання скопійовано'), () => toast(url, 6000));
    };
    $('#l-seats').onclick = e => {
      if (App.role !== 'host') return;
      const t = e.target.closest('[data-tohost]');
      if (t) { hostTransfer(+t.dataset.tohost); return; }
      const b = e.target.closest('[data-rm]'); if (b) hostKick(+b.dataset.rm);
    };
    $('#l-opts').onclick = e => {
      const b = e.target.closest('.seg button'); if (!b || App.role !== 'host' || b.disabled) return;
      hostSetOpt(b.closest('.seg').dataset.opt, b.dataset.v);
    };
    $('#l-suggest').onclick = e => {
      const b = e.target.closest('[data-sug]'); if (!b || App.role !== 'host') return;
      if (b.dataset.sug === 'yes') hostSetOpt('decks', E.recDecks(H.seats.length, H.opts.deck));
      else { H.sugNo[b.dataset.key] = 1; renderAll(); }
    };
    $('#l-parked').onclick = e => {
      const b = e.target.closest('[data-parked]');
      if (!b || App.role !== 'host') return;
      if (b.dataset.parked === 'go') hostParkedResume(); else { H.parked = null; hostChanged(); }
    };
    setInterval(() => { if (App.role === 'client' && App.backup && App.hostLostAt && Date.now() - App.hostLostAt > 20000) clientFailover(); }, 2000);
    $('#btn-menu').onclick = () => openInfo('menu');
    $('#btn-sound').onclick = () => { App.sound = !App.sound; localStorage.setItem('bridge.sound', App.sound ? '1' : '0'); if (App.sound) sfx.ding(); renderSoundBtn(); };
    $('#btn-take').onclick = () => act({ type: 'take' });
    $('#btn-pass').onclick = () => act({ type: 'pass' });
    $('#btn-transfer').onclick = () => { if (App.sel) act({ type: 'transfer', card: App.sel }); };
    $('#btn-show').onclick = () => { const c = $('#btn-show').dataset.card; if (c) act({ type: 'show', card: c }); };
    addEventListener('resize', () => { if (App.view) renderGame(App.view); });
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]');
      if (o) { openInfo(o.dataset.open); return; }
      const h = e.target.closest('[data-host]');
      if (e.target.closest('[data-home]')) { leave(); location.href = 'index.html?menu'; return; }
      if (h && App.role === 'host') {
        const k = h.dataset.host;
        if (k === 'lobby') { $('#modal-info').classList.add('hidden'); hostToLobby(); return; }
        if (k === 'next') { hostProceed(); return; }
        if (k === 'endmatch') { $('#modal-info').classList.add('hidden'); hostEndMatch(); return; }
        if (k === 'pause') { hostTogglePause(); if (H.paused) openInfo('players'); else $('#modal-info').classList.add('hidden'); return; }
      }
      if (e.target.closest('[data-leave]')) { $('#modal-info').classList.add('hidden'); leave(); }
      if (e.target.closest('[data-acct]')) { $('#modal-info').classList.add('hidden'); Account.open(); }
      // клік повз руку і стіл — зняти вибір карти
      if (App.sel && App.view && e.target.isConnected && !e.target.closest('#hand, #field, #actions')) { App.sel = null; renderGame(App.view); }
    });
    $('#modal-info').addEventListener('click', e => {
      if (e.target.id === 'modal-info' || e.target.closest('[data-close]')) { $('#modal-info').classList.add('hidden'); return; }
      const k = e.target.closest('[data-kick]');
      if (k && App.role === 'host') {
        if (k.dataset.sure) { hostKick(+k.dataset.kick); openInfo('players'); } else { k.dataset.sure = '1'; k.textContent = 'Точно?'; }
        return;
      }
      const th = e.target.closest('[data-tohost]');
      if (th && App.role === 'host') { hostTransfer(+th.dataset.tohost); return; }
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
      if (!mi.classList.contains('hidden')) mi.classList.add('hidden');
      else if (App.sel && App.view) { App.sel = null; renderGame(App.view); }
      else if (App.role) openInfo('menu');
    });
    renderAll();
    const nm = cleanName(inName.value) || cleanName(Account.name);
    // F5 посеред гри — одразу назад за стіл
    if (live && live.code && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (live.role === 'host' && h && h.code === live.code) hostResume(h, true);
      else if (live.role === 'client') clientJoin(live.code, nm || 'Гравець');
    } else if (room && nm && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (h && h.code === room) hostResume(h, true); else clientJoin(room, nm);
    }
  }

  window.DurakDebug = { App, H, E, act, hostTransfer, clientFailover, hostResume, clientJoin, hostCreate, hostAddBot, hostStart, hostChanged, hostKick, hostProceed, hostToLobby, hostTogglePause, hostSetOpt, hostParkedResume, hostEndMatch, openInfo, leave };
  init();
})();

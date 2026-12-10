/* «Брехун» — інтерфейс + хост/гравець. Як і в «Бріджі»: хост тримає справжню гру (LiarEngine) у своєму браузері,
 * керує ботами й кожному надсилає лише його view. Мережа — js/net.js (свій префікс кімнат), вигляд — js/look.js. */
(function () {
  'use strict';
  const E = window.LiarEngine, Bot = window.LiarBot, Net = window.Net, Look = window.Look;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'liar.host.v1', LS_CLIENT = 'liar.client.v1', LS_NAME = 'bridge.name';
  const BOT_NAMES = ['Остап', 'Марта', 'Тарас', 'Ліна', 'Богдан', 'Ярина', 'Назар', 'Олеся', 'Степан', 'Зоряна', 'Данило', 'Соломія', 'Мирон'];
  const NICK_COLORS = ['#7fd3ff', '#ffd166', '#c39bff', '#7ef29d', '#ff9ff3', '#ffb86b', '#6ee7e7', '#d4f07a', '#a0c4ff', '#f7a6c8', '#9be7c4', '#e6c07b'];
  const REVEAL_MS = 12000;  // пауза на відкриті карти + револьвер, потім нова роздача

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
  function show(id) { ['start', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id)); document.body.classList.toggle('in-game', id === 'game'); }
  // акаунт (js/account.js) — спільний з «Бріджем»
  Account.isBusy = () => !!App.role;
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
      // джокер — малюнок у тому ж стилі, що й В/Д/К (img/cards/XX.png, з tests/joker-src.html)
      d.className = 'card pic joker' + (extra ? ' ' + extra : '');
      d.innerHTML = '<img class="c-img" src="img/cards/XX.png" alt="Джокер" draggable="false">';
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
    spin() { if (!App.sound) return; let t = 0; for (let k = 0; k < 16; k++) { noise(t, 0.03, 0.55, 3200, 2); t += 0.045 + k * k * 0.0016; } },
    draw() { if (!App.sound) return; noise(0, .35, .5, 900, .6); },
    open() { if (!App.sound) return; noise(0, .05, 1, 3500, 3); noise(.07, .06, .8, 2200, 3); },
    insert() { if (!App.sound) return; noise(0, .04, 1, 1800, 4); tone(1400, 0, .06, 'triangle', .1); },
    snap() { if (!App.sound) return; noise(0, .06, 1.4, 2600, 2.5); tone(900, 0, .05, 'square', .08); },
    cock() { if (!App.sound) return; noise(0, .04, 1, 3000, 4); noise(.12, .05, 1.2, 2400, 4); },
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
    H.seats = [{ token: Account.roomToken(App.code), name, kind: 'host', online: true, login: Account.login }];
    H.origHost = H.seats[0].token;
    H.game = null;
    H.failover = false;
    hostOpen(true);
  }
  function hostResume(saved) {
    App.code = saved.code;
    H.seats = saved.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    const game = saved.game && saved.game.phase !== 'matchOver' ? saved.game : null;   // закінчена гра — у лобі
    if (!game) H.seats = H.seats.filter(s => s.kind !== 'human' && s.kind !== 'gone');
    const hs = H.seats.find(s => s.kind === 'host');
    if (hs && Account.ok) { hs.token = Account.roomToken(App.code); hs.login = Account.login; }
    H.origHost = saved.origHost || (hs && hs.token);
    H.game = game;
    H.failover = false;
    hostOpen(false);
    if (H.game && H.game.phase === 'reveal') H.revealTimer = setTimeout(hostProceed, 2500);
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
  const M = () => H.mirror || (H.mirror = Mirror(H, send));   // js/mirror.js: один акаунт на кількох пристроях
  function send(conn, d) { try { if (conn && conn.open) conn.send(d); } catch (e) { /* ignore */ } }

  function hostOnData(conn, d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'hello') {
      const token = String(d.token || '').slice(0, 64), name = cleanName(d.name) || 'Гравець', login = Account.normLogin(d.login);
      if (!token) return;
      // один логін — одна людина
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
        if (s.conn && s.conn !== conn) try { s.conn.close(); } catch (e) { /* */ }
        s.conn = conn; s.online = true;
        if (!H.game) s.name = uniqName(name, i);
        hostChanged();
        // повернувся той, чия це гра (хост, що вилетів) — тимчасовий хост віддає йому гру назад
        if (token === H.origHost && meTok() !== H.origHost) {
          toast(`${s.name} повернувся — віддаю йому хост назад`, 4000);
          setTimeout(() => { const k = H.seats.findIndex(x => x.token === token); if (k >= 0 && App.role === 'host' && !H.moving) hostTransfer(k); }, 1500);
        }
        return;
      }
      if (H.game) {   // гра вже йде — дивиться
        const sp = H.specs.find(x => x.token === token);
        if (sp) sp.conn = conn;
        else {
          if (H.specs.length >= 12) { send(conn, { t: 'err', msg: 'Забагато глядачів.', fatal: true }); setTimeout(() => conn.close(), 800); return; }
          H.specs.push({ token, name, conn, login });
          toast(`${name} дивиться гру — зіграє з наступної`, 4000);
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
    if (M().promote(i)) { hostChanged(); return; }   // лишився інший пристрій цього гравця
    const s = H.seats[i];
    s.conn = null; s.online = false;
    if (!H.game) { H.seats.splice(i, 1); toast(`${s.name} вийшов`); }
    else toast(`${s.name} відключився — поки його нема, за нього ходить бот`, 4000);
    hostChanged();
  }

  function hostAct(i, a) {
    if (!H.game || H.moving) return;
    if (H.paused) { const m = 'Гра на паузі'; if (H.seats[i] && H.seats[i].kind === 'host') toast(m); else send(H.seats[i] && H.seats[i].conn, { t: 'err', msg: m }); return; }
    const err = E.act(H.game, i, a);
    if (err) {
      if (H.seats[i] && H.seats[i].kind === 'host') toast(err); else send(H.seats[i] && H.seats[i].conn, { t: 'err', msg: err });
      return;
    }
    hostChanged();
  }
  function hostProceed() {
    if (H.paused) { H.proceedPending = true; return; }   // нова роздача — після паузи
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
    if (!g || g.phase !== 'play' || !autoSeat(g.turn) || H.paused || H.moving) return;
    const delay = 1500 + Math.random() * 1200 + (H.seats[g.turn].kind === 'human' ? 2500 : 0);
    H.botTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || g2.phase !== 'play' || !autoSeat(g2.turn) || H.paused) return;
      const a = Bot.decide(E.view(g2, g2.turn));
      if (!a || E.act(g2, g2.turn, a)) E.timeoutTurn(g2);
      hostChanged();
    }, delay);
  }
  // хвилина на хід; не встиг — стріляєш
  function syncTurnTimer() {
    const g = H.game;
    if (!g || g.phase !== 'play') { clearTimeout(H.turnTimer); H.turnKey = null; H.deadline = 0; return; }
    if (H.paused) return;   // пауза: час стоїть
    const key = g.round + ':' + g.turnNo;
    if (key === H.turnKey) return;
    H.turnKey = key;
    const ms = H.resumeLeft || E.TURN_MS;   // після паузи — залишок часу
    H.resumeLeft = null;
    H.deadline = Date.now() + ms;
    clearTimeout(H.turnTimer);
    H.turnTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || H.turnKey !== key || g2.phase !== 'play' || H.moving) return;
      E.timeoutShot(g2);   // не встиг — стріляє
      hostChanged();
    }, ms);
  }

  function hostSave() {
    RoomTime.touch('liar', App.code, !!H.game);
    try {
      const st = hostState();
      localStorage.setItem(LS_HOST, JSON.stringify(st));
      RoomSync.push('liar', App.code, 'host', st);
    } catch (e) { /* */ }
  }
  function lobbyPayload() {
    return { code: App.code, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })) };
  }
  function gameView(i) {
    const v = E.view(H.game, i);
    v.turnLeft = H.deadline ? Math.max(0, H.deadline - Date.now()) : null;
    if (H.paused) { v.paused = true; v.turnLeft = H.pausedLeft; v.canPlay = v.canCall = v.mustCall = false; }
    v.seats = H.seats.map(s => ({ kind: s.kind, online: s.kind !== 'human' || !!s.online }));
    v.specs = H.specs.map(x => x.name);
    return v;
  }
  function hostChanged() {
    syncTurnTimer();
    if (H.game && H.game.phase === 'reveal' && !H.revealTimer) H.revealTimer = setTimeout(hostProceed, REVEAL_MS + Math.max(0, ((H.game.reveal && H.game.reveal.shots) || 1) - 1) * 520);   // більше набоїв — довше заряджає
    hostSave();
    if (H.game) {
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

  // ---------- запасна копія гри: якщо хост вилетить, гру підхопить наступний гравець (як у «Бріджі») ----------
  const meTok = () => { const x = H.seats[meIdx()]; return x ? x.token : ''; };
  function hostState() {
    return { code: App.code, game: H.game, ts: Date.now(), seats: H.seats.map(({ conn, ...x }) => x), origHost: H.origHost || '' };
  }
  // наступник — перша людина на зв'язку після хоста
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
      if (H.succConn && (!x || H.succConn !== x.conn)) send(H.succConn, { t: 'backup', state: null });   // наступник змінився
      H.succConn = x ? x.conn : null;
      if (x) send(x.conn, { t: 'backup', state: hostState() });
    }, 400);
  }
  // код кімнати зайнятий іншим хостом — стаємо гравцем і підключаємось до нього
  function hostYield() {
    const st = hostState(), me = H.seats[meIdx()], name = me ? me.name : (cleanName(Account.name) || 'Гравець');
    stopHost();
    H.seats = [];
    App.hostFallback = st;   // якщо там нікого — повернемось хостом
    toast('Гру вже веде інший гравець — підключаюсь до нього…', 4000);
    clientJoin(st.code, name, true);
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
      if (k === mi) return { ...y, kind: 'human', token: myToken };
      if (k === i) return { ...y, kind: 'host' };
      return y;
    });
    H.moving = true;
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.revealTimer); H.revealTimer = null;
    send(t.conn, { t: 'take-host', state: { code: App.code, game: H.game, seats, origHost: t.token } });
    H.seats.forEach((x, k) => { if (x.conn && k !== i) send(x.conn, { t: 'host-moving', name: t.name }); });
    H.specs.forEach(x => send(x.conn, { t: 'host-moving', name: t.name }));
    M().all(c => send(c, { t: 'host-moving', name: t.name }));
    const code = App.code, name = me.name;
    localStorage.removeItem(LS_HOST);
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token: myToken, ts: Date.now() }));
    RoomSync.push('liar', code, 'client', { name }, { now: true, demote: true });
    $('#modal-info').classList.add('hidden');
    toast(`Хост тепер — ${t.name}. Перепідключаюсь як гравець…`, 4000);
    setTimeout(() => { stopHost(); H.seats = []; H.moving = false; clientJoin(code, name, true); }, 900);
  }
  // мене зробили хостом
  function hostTakeover(st, failover) {
    if (App.client) App.client.close();
    App.client = null;
    App.code = st.code;
    H.game = st.game || null;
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
    // перевірка, що почалась до передачі, — доводимо до кінця
    if (H.game && H.game.phase === 'reveal') { clearTimeout(H.revealTimer); H.revealTimer = setTimeout(hostProceed, 4000); }
  }
  // хост пропав: я наступник — веду гру сам, поки він не повернеться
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
  function hostStart() {
    if (H.seats.length < E.MIN_PLAYERS) { toast('Потрібно щонайменше 2 гравці'); return; }
    H.specs.forEach(x => { if (H.seats.length < E.MAX_PLAYERS) H.seats.push({ token: x.token, name: uniqName(x.name), kind: 'human', conn: x.conn, online: true, login: x.login }); });
    H.specs = [];
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: s.kind === 'bot' })));
    hostChanged();
  }
  // пауза (кнопка в «Гравці»): час ходу стоїть, боти не ходять, нова роздача чекає
  function hostTogglePause() {
    if (!H.game) return;
    if (!H.paused) {
      H.paused = true;
      H.pausedLeft = H.deadline ? Math.max(5000, H.deadline - Date.now()) : null;
      clearTimeout(H.turnTimer); clearTimeout(H.botTimer); H.deadline = 0;
      toast('⏸ Гру поставлено на паузу');
    } else {
      H.paused = false;
      H.resumeLeft = H.pausedLeft; H.pausedLeft = null; H.turnKey = null;
      if (H.proceedPending) { H.proceedPending = false; clearTimeout(H.revealTimer); H.revealTimer = setTimeout(hostProceed, 1200); }
      toast('▶ Гру продовжено');
    }
    hostChanged();
  }
  function hostToLobby() {
    H.paused = false; H.pausedLeft = H.resumeLeft = null; H.proceedPending = false;
    clearTimeout(H.revealTimer); H.revealTimer = null;
    H.game = null;
    H.seats = H.seats.filter(s => s.kind !== 'gone' && (s.kind !== 'human' || s.online));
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
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.revealTimer); clearTimeout(H.reopenTimer);
    H.revealTimer = null; H.turnKey = null; H.deadline = 0;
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
    RoomSync.push('liar', code, 'client', { name }, { now: true });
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
    else if (d.t === 'view') { RoomTime.touch('liar', App.code, true); setView(d.v); renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); if (d.fatal) leave(); }
    else if (d.t === 'kicked') { toast('Хост прибрав вас з гри', 4000); localStorage.removeItem(LS_CLIENT); leave(); }
    else if (d.t === 'take-host' && d.state) hostTakeover(d.state);
    else if (d.t === 'host-moving') toast(`Хоста передано: ${d.name}. Перепідключення…`, 4000);
    else if (d.t === 'backup') App.backup = d.state ? { state: d.state, ts: Date.now() } : null;
  }

  function act(a) {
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

  function setView(v) {
    App.view = v;
    App.deadline = v && v.turnLeft != null && !v.paused ? Date.now() + v.turnLeft : 0;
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
    Account.live('liar', App.role && App.code ? { role: App.role, code: App.code } : null);
    renderSoundBtn();
    if (!App.view) {
      document.body.classList.remove('liar-out');
      $('#modal-phase').classList.add('hidden');
      renderWinner(null);
      App.gunId = (App.gunId || 0) + 1;
      document.querySelectorAll('#gun-overlay, .cart-fly, #confetti').forEach(x => x.remove());
      App.winKey = null; App.seenSeq = 0; App.animReady = false; App.feedInit = false;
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
    const h0 = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT), h = (h0 && RoomSync.fresher('liar', h0.code, h0.ts)) || h0;
    const showC = c && c.code && (!h || h.code !== c.code) && !RoomSync.hasHost('liar', c.code);
    const rows = [];
    if (h && h.code) rows.push({ code: h.code, ts: h.ts || 0, text: `<b>Продовжити як хост</b> — кімната ${esc(h.code)}${h.game ? ` <span class="muted">(раунд ${h.game.round})</span>` : ''}` + RoomTime.html('liar', h.code, h.ts || 0), go: () => { if (!Account.ok) return Account.open(() => hostResume(h)); hostResume(h); }, del: () => { localStorage.removeItem(LS_HOST); RoomSync.drop('liar', h.code); } });
    if (showC) rows.push({ code: c.code, ts: c.ts || 0, text: `<b>Повернутися</b> в кімнату ${esc(c.code)}` + RoomTime.html('liar', c.code, c.ts || 0), go: () => { const j = () => clientJoin(c.code, cleanName($('#in-name').value) || c.name); if (!Account.ok) return Account.open(j); j(); }, del: () => { localStorage.removeItem(LS_CLIENT); RoomSync.drop('liar', c.code); } });
    rows.push(...RoomSync.rows('liar', [h && h.code, showC && c.code].filter(Boolean), {
      host: st => { if (!Account.ok) return Account.open(() => hostResume(st)); hostResume(st); },
      client: (code, nm) => { const j = () => clientJoin(code, cleanName($('#in-name').value) || nm || cleanName(Account.name) || 'Гравець'); if (!Account.ok) return Account.open(j); j(); },
    }));
    if (!App.syncAt || Date.now() - App.syncAt > 15000) { App.syncAt = Date.now(); RoomSync.pull('liar', () => {
      RoomSync.reconcile('liar', [h0 && h0.code && { code: h0.code, role: 'host', data: h0 }, c && c.code && { code: c.code, role: 'client', data: { name: c.name } }], code => {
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
    const c = E.deckFor(Math.max(2, seats.length), () => 0);
    $('#l-deck').textContent = seats.length >= 2
      ? `Колода під ${seats.length} гравців: ${seats.length * E.HAND} карт — по 5 кожному (≈ К ${c.K}, Д ${c.Q}, Т ${c.A}, джокерів ${c.X}). Хтось вибуває — наступна колода менша.`
      : 'Потрібно щонайменше 2 гравці';
    $('#btn-start').disabled = seats.length < E.MIN_PLAYERS;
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

  const MYTURN = '<span class="myturn">Ваш хід</span>';
  function statusText(v) {
    const me = v.players[v.seat];
    if (v.phase === 'matchOver') return 'Гру завершено';
    if (v.paused) return '⏸ <b>Гра на паузі</b> <span class="st-sub">' + (App.role === 'host' ? '— продовжити: «Гравці» → ▶ Продовжити гру' : '— чекаємо, поки хост продовжить') + '</span>';
    if (v.phase === 'reveal' && v.reveal) {
      const r = v.reveal;
      if (r.timeout) return `${nameOf(v, r.loser)} <span class="st-bad">не встиг походити</span> — стріляє`;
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

  function renderGame(v0) {
    renderWinner(v0);
    const prevRects = new Map();
    document.querySelectorAll('#hand .card').forEach(el => prevRects.set(el.dataset.id, el.getBoundingClientRect()));
    const feed = v0.feed || [];
    const prevSeq = App.seenSeq || 0;
    const fresh = App.animReady ? feed.filter(e => e.seq > prevSeq) : [];
    App.seenSeq = v0.seq;
    // постріл: на столі гравець «вибуває» (і крапка барабана зафарбовується) лише після «БАХ!»/«клац» у револьвері
    const shotNow = fresh.length && fresh.length < 25 && !document.hidden ? fresh.find(e => e.kind === 'shot') : null;
    if (shotNow) App.gunPend = { seat: shotNow.seat, id: (App.gunId || 0) + 1 };
    const pend = App.gunPend && v0.phase === 'reveal' ? App.gunPend.seat : -1;
    if (v0.phase !== 'reveal') App.gunPend = null;
    App.counts = App.counts || {};
    v0.players.forEach((p, i) => { if (p.alive) App.counts[i] = p.count; });
    if (v0.seat >= 0 && v0.players[v0.seat] && v0.players[v0.seat].alive) App.lastHand = v0.hand;
    const v = pend < 0 || !v0.players[pend] ? v0
      : { ...v0, players: v0.players.map((p, i) => i === pend ? { ...p, alive: true, count: p.alive ? p.count : App.counts[i] || 0, shots: Math.max(0, p.shots - 1) } : p),
          hand: pend === v0.seat && !v0.players[pend].alive ? App.lastHand || [] : v0.hand };
    const me = v.seat, N = v.players.length;
    $('#g-code').textContent = App.code;
    $('#g-round').textContent = `Раунд ${v.round} · живих ${v.players.filter(p => p.alive).length} з ${N}`;

    // суперники навколо столу, як у «Бріджі»
    const order = [];
    if (me < 0) for (let k = 0; k < N; k++) order.push(k); else for (let k = 1; k < N; k++) order.push((me + k) % N);
    // телефон і 4+ суперники — усі рядком угорі компактною сіткою (по боках стіл не влазить)
    const phone = innerWidth <= 600, n = order.length, grid = phone && n >= 4;
    // невисокий екран (ноутбук) — суперники по боках, до 3 з кожного боку, щоб верхній ряд не з'їдав висоту
    const short = !phone && innerHeight < 780 && n >= 3;
    const sL = n <= 2 || grid ? 0 : short ? Math.min(3, Math.ceil(n / 2)) : Math.floor(n / 3);
    const sR = n <= 2 || grid ? 0 : short ? Math.min(3, Math.floor(n / 2)) : sL;
    const top = $('#opp-top');
    top.classList.toggle('grid', grid);
    // телефон: живі по черзі ходу, вибулі — у кінець рядка
    if (grid) order.sort((a, b) => !v.players[a].alive - !v.players[b].alive);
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
    $('#opp-left').innerHTML = order.slice(0, sL).reverse().map(tile).join('');
    $('#opp-top').innerHTML = order.slice(sL, n - sR).map(tile).join('');
    $('#opp-right').innerHTML = order.slice(n - sR).map(tile).join('');
    // рядок на телефоні прокручується — той, хто ходить, завжди на виду
    if (grid) {
      const t = top.querySelector('.opp.turn'), key = v.round + ':' + v.turn;
      if (t && App.oppScroll !== key) {
        App.oppScroll = key;
        const tr = t.getBoundingClientRect(), br = top.getBoundingClientRect();
        if (tr.left < br.left || tr.right > br.right) top.scrollBy({ left: tr.left - br.left - (br.width - tr.width) / 2, behavior: 'smooth' });
      }
    }

    // карта столу
    const tc = TABLE_SHOW[v.table];
    $('#table-card').innerHTML = `<div class="tc-label">Карта столу</div>${cardHTML({ ...tc, id: 'table' }, 'tc-card')}
      <div class="tc-name">${E.RANK_PLURAL[v.table]}</div><div class="tc-sub muted small">+ джокери</div>
      ${v.comp ? `<div class="tc-deck" title="Склад колоди цієї роздачі">у колоді ${v.deckSize}: К ${v.comp.K} · Д ${v.comp.Q} · Т ${v.comp.A} · ★ ${v.comp.X}</div>` : ''}`;

    // стос: усе покладене за раунд — сорочкою; останній хід зверху віялом; при перевірці — відкритий
    const pile = $('#pile');
    const r = v.phase === 'reveal' ? v.reveal : null;
    const under = Math.max(0, v.pileCount - (r ? r.cards.length : v.last ? v.last.n : 0));
    let html = `<div class="pile-under">${'<div class="back"></div>'.repeat(Math.min(5, Math.ceil(under / 2)))}</div>`;
    if (r) {
      html += `<div class="pile-top reveal">${r.cards.map((c, k) => cardHTML(c, (E.isTrue(c, v.table) ? 'ok-card' : 'bad-card') + ' flip')).join('')}</div>`;
      if (!r.timeout) html += `<div class="verdict ${r.liar ? 'bad' : 'good'}">${r.liar ? 'БРЕХНЯ!' : 'ПРАВДА'}</div>`;
      else html += `<div class="verdict bad">ЧАС ВИЙШОВ</div>`;
    } else if (v.last) {
      html += `<div class="pile-top">${'<div class="back"></div>'.repeat(v.last.n)}</div>`;
    }
    html += `<div class="pile-n muted small">${v.pileCount ? `На столі: ${v.pileCount} ${E.cardsWordN(v.pileCount)}` : 'Стіл порожній'}${v.last && !r ? ` · останній: ${nameOf(v, v.last.seat)} — ${v.last.n}` : ''}</div>`;
    pile.innerHTML = html;
    pile.querySelectorAll('.pile-top .card.flip, .pile-top .back').forEach((el, k) => el.style.setProperty('--k', k - ((r ? r.cards.length : v.last ? v.last.n : 1) - 1) / 2));

    $('#status').innerHTML = statusText(v);
    hold('#status');
    // я вибув — темна віньєтка по краях (після анімації пострілу, не під час неї)
    { const mp = v.seat >= 0 ? v.players[v.seat] : null, dying = v.phase === 'reveal' && v.reveal && v.reveal.loser === v.seat && v.reveal.hit;
      document.body.classList.toggle('liar-out', !!mp && !mp.alive && !dying && v.phase !== 'matchOver'); }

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

    tickTimer();
    renderEnd(v);
    if (fresh.length && fresh.length < 25 && !document.hidden) animateEvents(fresh, v0, prevRects);
    App.animReady = true;
  }

  function feedHTML(e, v) {
    const who = nameOf(v, e.seat);
    switch (e.kind) {
      case 'start': return `Раунд ${e.round}: карта столу — <b class="tc-inline">${E.RANK_PLURAL[e.table]}</b>${e.comp ? ` (у колоді К ${e.comp.K}, Д ${e.comp.Q}, Т ${e.comp.A}, ★ ${e.comp.X})` : ''}. Починає ${who}`;
      case 'play': return `${who} кладе ${e.n} ${E.cardsWord(e.n)}: «${e.n === 1 ? E.RANK_NAME[e.table] : e.n + ' × ' + E.RANK_NAME[e.table]}»`;
      case 'call': return `${who}: <b class="call-word">«Брехун!»</b> → ${nameOf(v, e.target)}`;
      case 'reveal': return `${who} ${e.liar ? '<span class="st-bad">збрехав</span>' : '<span class="st-good">сказав правду</span>'}: ${e.cards.map(c => cardHTML(c, 'mini')).join('')}`;
      case 'shot': return e.hit ? `💥 ${who} — <b class="st-bad">БАХ!</b> вибуває` : `🔫 ${who} — клац, порожньо (${e.shots}/${E.CHAMBERS})`;
      case 'timeout': return e.shoot ? `⏱ ${who} не встиг за хвилину — стріляє` : `${who} не встиг — за нього походив бот`;
      case 'left': return `${who} виходить з гри`;
      case 'end': return e.seat >= 0 ? `🏆 Переможець — ${who}!` : 'Гру завершено';
      default: return '';
    }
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
  // ---------- револьвер: дістає → відкриває барабан → патрон → крутить → закриває → курок → клац / БАХ ----------
  const GUN_SVG = `<svg class="gun" viewBox="0 0 480 260" aria-hidden="true">
    <defs>
      <linearGradient id="gSteel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f6f9"/><stop offset=".18" stop-color="#b9c1cc"/><stop offset=".55" stop-color="#5f6874"/><stop offset=".8" stop-color="#3a4049"/><stop offset="1" stop-color="#1f2329"/></linearGradient>
      <linearGradient id="gDark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8f99a6"/><stop offset=".5" stop-color="#3d434c"/><stop offset="1" stop-color="#16191d"/></linearGradient>
      <linearGradient id="gCyl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dfe4ea"/><stop offset=".12" stop-color="#fafbfc"/><stop offset=".3" stop-color="#9aa3ae"/><stop offset=".65" stop-color="#4a515b"/><stop offset="1" stop-color="#1b1e23"/></linearGradient>
      <linearGradient id="gWood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c07a43"/><stop offset=".45" stop-color="#7b4220"/><stop offset="1" stop-color="#3a1c0b"/></linearGradient>
      <radialGradient id="gFlash"><stop offset="0" stop-color="#fffbe0"/><stop offset=".35" stop-color="#ffd54a"/><stop offset=".7" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ff3d00" stop-opacity="0"/></radialGradient>
    </defs>
    <ellipse cx="250" cy="250" rx="190" ry="9" fill="rgba(0,0,0,.35)"/>
    <!-- ствол -->
    <rect x="228" y="60" width="230" height="11" rx="4" fill="url(#gDark)"/>
    <rect x="228" y="69" width="230" height="32" rx="7" fill="url(#gSteel)"/>
    <rect x="236" y="74" width="214" height="4" rx="2" fill="#fff" opacity=".45"/>
    <path d="M436 60 l4 -13 h9 l2 13 z" fill="url(#gDark)"/>
    <ellipse cx="458" cy="85" rx="5" ry="15" fill="#2a2f36"/><ellipse cx="459" cy="85" rx="3" ry="8" fill="#050607"/>
    <rect x="228" y="100" width="160" height="13" rx="6.5" fill="url(#gDark)"/>
    <rect x="236" y="103" width="140" height="2.5" rx="1" fill="#fff" opacity=".25"/>
    <!-- рамка -->
    <path d="M104 56 L244 56 Q250 56 250 62 L250 122 Q250 128 244 128 L206 128 L190 152 L148 152 L136 138 L104 138 Z" fill="url(#gSteel)"/>
    <path d="M108 60 L240 60" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>
    <!-- курок -->
    <g class="hammer"><path d="M114 60 L92 34 Q86 26 95 24 L104 26 L128 52 L128 60 Z" fill="url(#gDark)"/><path d="M93 27 l8 1" stroke="#fff" stroke-opacity=".5" stroke-width="2"/></g>
    <!-- спусковий гачок і скоба -->
    <path d="M148 138 Q144 190 196 184 Q222 180 212 140" fill="none" stroke="url(#gSteel)" stroke-width="8" stroke-linecap="round"/>
    <!-- руків'я -->
    <path d="M106 132 L150 142 Q142 196 130 236 Q125 252 106 250 L70 246 Q52 243 58 226 Q80 178 96 134 Z" fill="url(#gWood)"/>
    <path d="M96 134 Q80 180 58 226" fill="none" stroke="url(#gDark)" stroke-width="6" stroke-linecap="round"/>
    <g stroke="#2a1205" stroke-opacity=".35" stroke-width="1.5" fill="none">
      <path d="M118 150 Q108 190 92 236"/><path d="M130 152 Q122 192 108 240"/><path d="M106 146 Q96 186 80 234"/><path d="M140 160 Q134 196 122 238"/></g>
    <path d="M110 140 Q98 182 78 232" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="4" stroke-linecap="round"/>
    <circle cx="108" cy="192" r="6" fill="url(#gSteel)" stroke="#222" stroke-width="1"/><path d="M104 192 h8" stroke="#222" stroke-width="1.5"/>
    <!-- барабан (збоку) -->
    <g class="cyl-side">
      <rect x="146" y="50" width="88" height="84" rx="12" fill="url(#gCyl)" stroke="#16191d" stroke-width="1.5"/>
      <rect x="156" y="60" width="68" height="11" rx="5.5" fill="#20242a" opacity=".75"/>
      <rect x="156" y="86" width="68" height="11" rx="5.5" fill="#20242a" opacity=".75"/>
      <rect x="156" y="112" width="68" height="11" rx="5.5" fill="#20242a" opacity=".75"/>
      <rect x="158" y="72" width="64" height="2" rx="1" fill="#fff" opacity=".5"/>
      <rect x="158" y="98" width="64" height="2" rx="1" fill="#fff" opacity=".35"/>
    </g>
    <!-- спалах і дим -->
    <!-- рука: середній і безіменний пальці обхоплюють руків'я під скобою; вказівний — на гачку -->
    <defs>
      <linearGradient id="fSkin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6cfb0"/><stop offset=".45" stop-color="#e3a985"/><stop offset="1" stop-color="#b9785a"/></linearGradient>
      <linearGradient id="fSkinD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e8b593"/><stop offset=".5" stop-color="#cf9170"/><stop offset="1" stop-color="#a26449"/></linearGradient>
      <radialGradient id="fNail" cx=".4" cy=".35" r=".8"><stop offset="0" stop-color="#fff3ec"/><stop offset=".6" stop-color="#f2cdbd"/><stop offset="1" stop-color="#d59d88"/></radialGradient>
    </defs>
    <g class="hand" opacity="0">
      <!-- мізинець -->
      <path d="M96 236 C110 232 124 233 133 238 C140 242 139 251 132 253 C120 255 108 253 94 254 Z" fill="url(#fSkinD)" stroke="#7d4a32" stroke-width="1.3"/>
      <path d="M124 234 q4 9 0 18" fill="none" stroke="#9b5f45" stroke-opacity=".6" stroke-width="1.2"/>
      <!-- безіменний -->
      <path d="M100 214 C118 209 140 210 152 216 C160 220 160 232 151 234 C138 236 118 234 98 236 Z" fill="url(#fSkinD)" stroke="#7d4a32" stroke-width="1.3"/>
      <path d="M140 213 q4 10 0 21" fill="none" stroke="#9b5f45" stroke-opacity=".6" stroke-width="1.2"/>
      <!-- середній -->
      <path d="M104 192 C124 186 148 187 162 194 C171 199 170 212 160 214 C146 216 124 213 102 215 Z" fill="url(#fSkin)" stroke="#7d4a32" stroke-width="1.3"/>
      <path d="M148 190 q5 12 0 24" fill="none" stroke="#9b5f45" stroke-opacity=".6" stroke-width="1.2"/>
      <path d="M112 193 C128 190 146 190 158 196" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="2.5" stroke-linecap="round"/>
    </g>
    <!-- гачок — під пальцем: вказівний лежить на ньому спереду -->
    <path class="trigger" d="M170 138 Q164 160 176 174 Q186 158 184 138 Z" fill="url(#gDark)"/>
    <g class="finger" opacity="0">
      <!-- вказівний: від руків'я вздовж рамки, на суглобі згинається й обхоплює гачок -->
      <path d="M116 141 C134 138 148 138 156 140 C162 139 170 141 176 144 C186 148 192 155 192 164 C192 172 188 177 182 177 C178 177 176 174 177 170 C178 166 178 162 174 160 C166 158 158 159 150 158 C138 159 126 160 116 162 Z"
        fill="url(#fSkin)" stroke="#7d4a32" stroke-width="1.4" stroke-linejoin="round"/>
      <!-- ніготь -->
      <path d="M187 160 C191 163 191 171 187 175 C185 172 184 165 187 160 Z" fill="url(#fNail)" stroke="#b07a66" stroke-width="1"/>
      <!-- складки на суглобах -->
      <path d="M152 141 q3 9 0 18" fill="none" stroke="#9b5f45" stroke-opacity=".7" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M156 142 q2 8 0 16" fill="none" stroke="#9b5f45" stroke-opacity=".4" stroke-width="1" stroke-linecap="round"/>
      <path d="M179 147 q-4 7 -2 14" fill="none" stroke="#9b5f45" stroke-opacity=".7" stroke-width="1.3" stroke-linecap="round"/>
      <!-- блік зверху -->
      <path d="M124 145 C142 142 160 142 172 146 C180 148 186 152 189 157" fill="none" stroke="#fff" stroke-opacity=".38" stroke-width="2.6" stroke-linecap="round"/>
      <!-- тінь під пальцем на рамці -->
      <path d="M120 163 C140 160 160 159 172 162" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="2"/>
    </g>
    <g class="hand palm" opacity="0">
      <!-- тильний бік долоні з кісточками: пальці виходять з неї -->
      <path d="M62 156 C66 140 92 134 118 139 C128 141 131 149 126 156 C131 162 131 180 128 190 C135 196 134 210 127 214 C134 220 132 234 121 238 C128 242 127 252 117 256 C100 262 80 258 68 248 C57 238 54 206 57 186 Z"
        fill="url(#fSkinD)" stroke="#7d4a32" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M70 150 C86 142 104 140 118 143" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="3" stroke-linecap="round"/>
      <path d="M118 150 q5 4 3 9 M121 196 q5 4 2 9 M119 219 q5 4 2 9 M116 241 q5 4 2 9" fill="none" stroke="#9b5f45" stroke-opacity=".55" stroke-width="1.3" stroke-linecap="round"/>
      <path d="M78 200 q14 -6 26 -2 M76 220 q14 -5 24 -1" fill="none" stroke="#9b5f45" stroke-opacity=".35" stroke-width="1.2" stroke-linecap="round"/>
    </g>
    <g class="flash"><circle cx="478" cy="85" r="42" fill="url(#gFlash)"/>
      <path d="M462 85 l52 -30 l-16 24 l44 6 l-44 8 l18 26 l-54 -26 z" fill="#ffd54a"/><circle cx="466" cy="85" r="11" fill="#fffbe0"/></g>
    <g class="smoke"><circle cx="470" cy="80" r="10"/><circle cx="482" cy="72" r="14"/><circle cx="496" cy="62" r="18"/></g>
  </svg>`;
  // барабан спереду (відкритий) — 6 гнізд; набої rd0…rd5 — по гніздах за годинниковою стрілкою від верхнього
  const CYL_SVG = (() => {
    let ch = '', fl = '', rd = '';
    for (let k = 0; k < 6; k++) {
      const a = (k * 60 - 90) * Math.PI / 180, b = (k * 60 - 60) * Math.PI / 180;
      const x = (100 + 52 * Math.cos(a)).toFixed(1), y = (100 + 52 * Math.sin(a)).toFixed(1);
      rd += `<g class="round rd${k}" opacity="0"><circle cx="${x}" cy="${y}" r="17" fill="url(#cBrass)" stroke="#5a3c08" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="6.5" fill="#c9a050" stroke="#6b4a10" stroke-width="1.5"/><circle cx="${(+x - 2).toFixed(1)}" cy="${(+y - 2).toFixed(1)}" r="2" fill="#fff8d8"/></g>`;
      ch += `<circle class="ch ch${k}" cx="${(100 + 52 * Math.cos(a)).toFixed(1)}" cy="${(100 + 52 * Math.sin(a)).toFixed(1)}" r="19" fill="url(#cHole)" stroke="#0d0f12" stroke-width="2"/>`;
      fl += `<ellipse cx="${(100 + 88 * Math.cos(b)).toFixed(1)}" cy="${(100 + 88 * Math.sin(b)).toFixed(1)}" rx="9" ry="14" transform="rotate(${k * 60 + 30} ${(100 + 88 * Math.cos(b)).toFixed(1)} ${(100 + 88 * Math.sin(b)).toFixed(1)})" fill="#1c2026"/>`;
    }
    return `<svg viewBox="0 0 200 200" aria-hidden="true"><defs>
      <radialGradient id="cFace" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".25" stop-color="#c3cad3"/><stop offset=".7" stop-color="#5b636e"/><stop offset="1" stop-color="#23272d"/></radialGradient>
      <radialGradient id="cHole" cx=".6" cy=".65" r=".7"><stop offset="0" stop-color="#2b3038"/><stop offset=".6" stop-color="#0b0c0e"/><stop offset="1" stop-color="#000"/></radialGradient>
      <radialGradient id="cBrass" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff4c4"/><stop offset=".4" stop-color="#e2b24a"/><stop offset="1" stop-color="#7d5510"/></radialGradient></defs>
      <g class="cyl-rot"><circle cx="100" cy="100" r="94" fill="url(#cFace)" stroke="#15181c" stroke-width="3"/>${fl}${ch}
${rd}
        <circle cx="100" cy="100" r="16" fill="url(#cFace)" stroke="#15181c" stroke-width="2"/><circle cx="100" cy="100" r="5" fill="#1c2026"/></g></svg>`;
  })();
  const CART_SVG = `<svg viewBox="0 0 132 40" aria-hidden="true"><defs>
    <linearGradient id="kBrass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1b8"/><stop offset=".35" stop-color="#e5b44c"/><stop offset="1" stop-color="#7a520e"/></linearGradient>
    <linearGradient id="kCopper" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd2b0"/><stop offset=".4" stop-color="#c8703c"/><stop offset="1" stop-color="#6e3010"/></linearGradient></defs>
    <rect x="0" y="1" width="8" height="38" rx="2" fill="url(#kBrass)"/><rect x="6" y="5" width="80" height="30" rx="2" fill="url(#kBrass)"/>
    <path d="M84 6 L98 6 Q130 12 130 20 Q130 28 98 34 L84 34 Z" fill="url(#kCopper)"/><rect x="10" y="9" width="72" height="3" rx="1.5" fill="#fff" opacity=".55"/></svg>`;

  const REVEAL_PAUSE = 3200;   // спершу всі дивляться на відкриті карти
  // анімація + кінцевий стан одразу в style (щоб нічого не «застрягало», навіть якщо кадр пропущено)
  function anim(el, kf, opt) {
    const last = kf[kf.length - 1], keep = opt && opt.fill === 'forwards';
    if (keep) {
      el.getAnimations().forEach(a => a.cancel());
      if (last.transform) el.style.transform = last.transform;
      if (last.opacity != null) el.style.opacity = last.opacity;
    }
    return el.animate(kf, { ...opt, fill: keep ? 'backwards' : (opt && opt.fill) || 'none' });
  }
  function showGun(v, e) {
    const id = (App.gunId || 0) + 1;
    App.gunId = id;
    (App.gunTimers || []).forEach(clearTimeout);
    App.gunTimers = [];
    const at = (ms, fn) => App.gunTimers.push(setTimeout(() => { if (App.gunId === id) fn(); }, ms));
    document.querySelectorAll('#gun-overlay, .cart-fly').forEach(x => x.remove());
    const p = v.players[e.seat], mine = e.seat === v.seat;
    at(REVEAL_PAUSE, () => {
      const o = document.createElement('div');
      o.id = 'gun-overlay';
      o.innerHTML = `<div class="gun-box">
        <div class="gun-who">${mine ? '<span class="me-nick">Ви</span> берете револьвер…' : `${nameOf(v, e.seat)} бере револьвер…`}</div>
        <div class="gun-stage"><div class="gun-3d">${GUN_SVG}</div><div class="cyl-face">${CYL_SVG}</div></div>
        <div class="gun-res"></div>
        <div class="gun-ch">${chambers(Math.max(0, e.shots - 1), 'big')}</div></div>`;
      document.body.appendChild(o);
      const g3 = o.querySelector('.gun-3d'), face = o.querySelector('.cyl-face'), who = o.querySelector('.gun-who');
      const hammer = o.querySelector('.hammer'), rot = o.querySelector('.cyl-rot');
      const trigger = o.querySelector('.trigger'), finger = o.querySelector('.finger'), hands = o.querySelectorAll('.hand');
      const nb = Math.max(1, Math.min(E.CHAMBERS, e.shots || 1)), LOAD = 520, X = (nb - 1) * LOAD;   // скільки набоїв і на скільки довше заряджати
      const REST = 'rotateY(-22deg) rotateX(8deg) rotateZ(-2deg)';
      const FACE0 = 'translate(-50%,-50%) scale(.22) rotate(-90deg)', FACE1 = 'translate(-50%,-50%) translate(62%, 52%) scale(1) rotate(0deg)';
      // 1) дістає
      sfx.draw();
      anim(g3, [{ transform: 'translate(-30%, 90%) rotateZ(-50deg) rotateY(-80deg)', opacity: 0 },
        { transform: 'translate(2%, -4%) rotateZ(4deg) rotateY(-15deg)', opacity: 1, offset: .75 }, { transform: REST, opacity: 1 }],
        { duration: 750, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' });
      // 2) відкриває барабан
      at(850, () => {
        sfx.open();
        anim(g3, [{ transform: REST }, { transform: 'rotateY(-30deg) rotateX(14deg) rotateZ(-8deg)' }], { duration: 350, fill: 'forwards' });
        anim(face, [{ transform: FACE0, opacity: 0 }, { transform: FACE1, opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.9,.3,1.25)', fill: 'forwards' });
      });
      // 3) вставляє nb набоїв — по одному в гнізда підряд
      const word = n => n === 1 ? 'набій' : n < 5 ? 'набої' : 'набоїв';
      who.dataset.n = nb;
      for (let j = 0; j < nb; j++) at(1350 + j * LOAD, () => {
        who.innerHTML = (mine ? '<span class="me-nick">Ви</span> заряджаєте ' : `${nameOf(v, e.seat)} заряджає `) + `<b>${nb}</b> ${word(nb)}` + (nb > 1 ? ` <span class="muted">(${j + 1}/${nb})</span>` : '') + '…';
        const hole = o.querySelector('.ch' + j).getBoundingClientRect();
        const c = document.createElement('div');
        c.className = 'cart-fly';
        c.innerHTML = CART_SVG;
        const w = Math.max(90, hole.width * 3.4);
        Object.assign(c.style, { width: w + 'px', left: (hole.left + hole.width / 2 - w / 2) + 'px', top: (hole.top + hole.height / 2 - w * 40 / 132 / 2) + 'px' });
        document.body.appendChild(c);
        anim(c, [{ transform: 'translate(70vw, -40vh) rotate(-35deg) scale(1.3)', opacity: 0 },
          { transform: 'translate(25%, -120%) rotate(-70deg) scale(1)', opacity: 1, offset: .55 },
          { transform: 'translate(0, -30%) rotate(-90deg) scale(.55)', opacity: 1, offset: .85 },
          { transform: 'translate(0, 0) rotate(-90deg) scale(.32)', opacity: 0 }],
          { duration: 800, easing: 'cubic-bezier(.3,.7,.4,1)', fill: 'forwards' }).finished.then(() => c.remove(), () => c.remove());
        at(780, () => { o.querySelector('.rd' + j).setAttribute('opacity', '1'); sfx.insert(); anim(face, [{ transform: FACE1 }, { transform: FACE1 + ' scale(1.05)' }, { transform: FACE1 }], { duration: 220 }); });
      });
      // 4) крутить барабан
      at(2350 + X, () => {
        who.innerHTML = mine ? '<span class="me-nick">Ви</span> крутите барабан…' : `${nameOf(v, e.seat)} крутить барабан…`;
        sfx.spin();
        const turns = 720 + 60 * Math.floor(Math.random() * 6) + 360;
        anim(rot, [{ transform: 'rotate(0deg)' }, { transform: `rotate(${turns}deg)` }], { duration: 1350, easing: 'cubic-bezier(.15,.6,.25,1)', fill: 'forwards' });
      });
      // 5) закриває
      at(3800 + X, () => {
        sfx.snap();
        anim(face, [{ transform: FACE1, opacity: 1 }, { transform: FACE0, opacity: 0 }], { duration: 300, easing: 'ease-in', fill: 'forwards' });
        anim(g3, [{ transform: 'rotateY(-30deg) rotateX(14deg) rotateZ(-8deg)' }, { transform: 'rotateY(-22deg) rotateX(8deg) rotateZ(6deg)', offset: .5 }, { transform: REST }], { duration: 380, fill: 'forwards' });
      });
      // 6) зводить курок, тиша
      at(4350 + X, () => {
        who.innerHTML = mine ? '<span class="me-nick">Ви</span> натискаєте на курок…' : `${nameOf(v, e.seat)} натискає на курок…`;
        sfx.cock();
        anim(hammer, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(-28deg)' }], { duration: 220, fill: 'forwards' });
        // палець лягає на гачок
        finger.setAttribute('opacity', '1');
        hands.forEach(hand => { hand.setAttribute('opacity', '1'); anim(hand, [{ transform: 'translate(-12px, 3px)', opacity: 0 }, { transform: 'translate(0, 0)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' }); });
        anim(finger, [{ transform: 'translate(-16px, 4px)', opacity: 0 }, { transform: 'translate(0, 0)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' });
        o.classList.add('tense');
      });
      // 6½) тисне на гачок: гачок і палець — назад, до руків'я
      at(5120 + X, () => {
        anim(trigger, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(24deg)' }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
        anim(finger, [{ transform: 'translate(0, 0)', opacity: 1 }, { transform: 'translate(-7px, 1px) rotate(-3deg)', opacity: 1 }], { duration: 180, easing: 'ease-in', fill: 'forwards' });
      });
      // 7) результат
      at(5300 + X, () => {
        o.classList.remove('tense');
        anim(hammer, [{ transform: 'rotate(-28deg)' }, { transform: 'rotate(4deg)' }, { transform: 'rotate(0deg)' }], { duration: 120, fill: 'forwards' });
        const res = o.querySelector('.gun-res');
        o.querySelector('.gun-ch').innerHTML = chambers(e.shots, 'big');
        if (App.gunPend && App.gunPend.id === id) { App.gunPend = null; if (App.view) renderGame(App.view); }
        if (e.hit) {
          o.classList.add('bang');
          res.innerHTML = `<div class="bang-word">БАХ!</div><div>${mine ? 'Ви вибуваєте' : `${esc(p.name)} вибуває`}</div>`;
          sfx.bang();
          anim(g3, [{ transform: REST }, { transform: 'rotateY(-22deg) rotateX(8deg) rotateZ(-16deg) translate(-7%, -3%)', offset: .18 }, { transform: REST }], { duration: 650, easing: 'ease-out', fill: 'forwards' });
          document.body.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(-10px,6px)' }, { transform: 'translate(9px,-7px)' },
            { transform: 'translate(-6px,-3px)' }, { transform: 'translate(4px,4px)' }, { transform: 'translate(0,0)' }], { duration: 480 });
        } else {
          o.classList.add('click');
          res.innerHTML = `<div class="click-word">клац…</div><div>порожньо — ${mine ? 'ви живі' : `${esc(p.name)} живий`} (${e.shots}/${E.CHAMBERS})</div>`;
          sfx.click();
        }
      });
      at(8000 + X, () => { o.classList.add('out'); setTimeout(() => o.remove(), 500); });
    });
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
  // правила: <span class="rc" data-c="10H"> → справжня карта
  function rulesHTML() {
    const t = document.createElement('div');
    t.innerHTML = $('#rules-tpl').innerHTML;
    t.querySelectorAll('.rc').forEach((x, k) => {
      const code = x.dataset.c, s = code.slice(-1), r0 = code.slice(0, -1);
      x.outerHTML = cardHTML({ r: r0 === 'X' ? 'X' : r0, s: s === 'X' ? 'S' : s, id: 'rule-' + k + code }, 'rcard');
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
    else if (kind === 'log' && v) {
      html += '<h2>Журнал</h2><div class="log">' + (v.feed || []).map(e => `<div>${feedHTML(e, v)}</div>`).join('') + '</div>';
    } else if (kind === 'menu') {
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-acct><b>👤 Акаунт: ${esc(Account.login || '—')}</b>Логін і PIN — один на всі ігри.</button>
        <button class="btn" data-open="rules"><b>Правила гри</b>Як ходити, коли казати «Брехун!».</button>
        <button class="btn" data-open="look"><b>Вигляд столу</b>Фон столу й сорочка карт — лише для вас.</button>
        ${App.role === 'host' && H.game ? '<button class="btn" data-host="lobby"><b>Завершити гру</b>Повернутися в лобі.</button>' : ''}
        <button class="btn" data-leave><b>Вийти з кімнати</b>${App.role === 'host' ? 'Гра збережеться — можна продовжити.' : 'Можна повернутися з головного екрана.'}</button>
        <button class="btn" data-home><b>Інші ігри</b>«Брідж» і меню ігор.</button></div>`;
    } else if (kind === 'players' && App.role === 'host') {
      // спершу люди (хост першим), під ними боти; номери місць лишаються справжні
      html += '<h2>Гравці</h2><div class="plist">' + H.seats.map((s, i) => [s, i]).sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]).map(([s, i]) => {
        const p = H.game && H.game.players[i];
        return `<div class="pl-row"><span>${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : s.kind === 'gone' ? '🚪' : '👤'} <b>${esc(s.name)}</b>
          <span class="muted small">${s.kind === 'human' ? (s.online ? 'онлайн' : 'офлайн — ходить бот') : s.kind === 'bot' ? 'бот' : s.kind === 'gone' ? 'вийшов' : 'хост (ви)'}${p ? (p.alive ? ` · ${p.hand.length} ${E.cardsWordN(p.hand.length)}` : ' · вибув') : ''}</span></span>
          <span class="pl-btns">${s.kind !== 'host' && s.kind !== 'gone' ? `<button class="btn small danger" data-kick="${i}">Кікнути</button>` : ''}
          ${s.kind === 'human' ? `<button class="btn small" data-tohost="${i}" ${s.online ? '' : 'disabled'}>Передати хост</button>` : ''}</span></div>`;
      }).join('') + '</div>' + (H.specs.length ? `<p class="muted small">Дивляться: ${H.specs.map(x => esc(x.name)).join(', ')}</p>` : '')
        + (H.game && H.game.phase !== 'matchOver' ? `<div class="row"><button class="btn ${H.paused ? 'primary' : ''}" data-host="pause">${H.paused ? '▶ Продовжити гру' : '⏸ Пауза'}</button></div>` : '');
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
    const live = Account.live('liar');   // до першого renderAll — він перезапише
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
    // хост пропав понад 20 с, а в мене його копія гри — підхоплюю гру
    setInterval(() => { if (App.role === 'client' && App.backup && App.hostLostAt && Date.now() - App.hostLostAt > 20000) clientFailover(); }, 2000);
    $('#btn-menu').onclick = () => openInfo('menu');
    $('#btn-sound').onclick = () => { App.sound = !App.sound; localStorage.setItem('bridge.sound', App.sound ? '1' : '0'); if (App.sound) sfx.ding(); renderSoundBtn(); };
    $('#btn-play').onclick = () => { if (App.sel.length) { act({ type: 'play', cards: App.sel.slice() }); App.sel = []; } };
    $('#btn-call').onclick = () => act({ type: 'call' });
    addEventListener('resize', () => { if (App.view) renderGame(App.view); });
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]');
      if (o) { openInfo(o.dataset.open); return; }
      const h = e.target.closest('[data-host]');
      if (e.target.closest('[data-home]')) { leave(); location.href = 'index.html?menu'; return; }
      if (h && App.role === 'host' && h.dataset.host === 'lobby') { $('#modal-info').classList.add('hidden'); hostToLobby(); return; }
      if (h && App.role === 'host' && h.dataset.host === 'pause') { hostTogglePause(); if (H.paused) openInfo('players'); else $('#modal-info').classList.add('hidden'); return; }
      if (e.target.closest('[data-leave]')) { $('#modal-info').classList.add('hidden'); leave(); }
      if (e.target.closest('[data-acct]')) { $('#modal-info').classList.add('hidden'); Account.open(); }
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
      if (!mi.classList.contains('hidden')) mi.classList.add('hidden'); else if (App.role) openInfo('menu');
    });
    renderAll();
    const nm = cleanName(inName.value) || cleanName(Account.name);
    // оновили сторінку посеред гри — одразу назад у кімнату
    if (live && live.code && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (live.role === 'host' && h && h.code === live.code) hostResume(h);
      else if (live.role === 'client') clientJoin(live.code, nm || 'Гравець');
    } else if (room && nm && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (h && h.code === room) hostResume(h); else clientJoin(room, nm);
    }
  }

  window.LiarDebug = { App, H, E, act, hostTransfer, clientFailover, hostResume, clientJoin, hostCreate, hostAddBot, hostStart, hostChanged, hostKick, hostProceed, hostToLobby, hostTogglePause, openInfo, leave, showGun };
  init();
})();

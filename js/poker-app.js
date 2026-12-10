/* «Техаський холдем» — інтерфейс + хост/гравець. Як і в інших іграх: хост тримає справжню гру (PokerEngine) у своєму браузері,
 * веде ботів і таймери, кожному надсилає лише його view. Мережа — js/net.js (свій префікс кімнат), вигляд столу — js/look.js. */
(function () {
  'use strict';
  const E = window.PokerEngine, Bot = window.PokerBot, Net = window.Net, Look = window.Look;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'pk.host.v1', LS_CLIENT = 'pk.client.v1', LS_NAME = 'bridge.name', LS_OPTS = 'pk.opts.v1';
  const BOT_NAMES = ['Остап', 'Марта', 'Тарас', 'Ліна', 'Богдан', 'Ярина', 'Назар', 'Олеся', 'Степан', 'Зоряна'];
  const NICK_COLORS = ['#7fd3ff', '#ffd166', '#c39bff', '#7ef29d', '#ff9ff3', '#ffb86b', '#6ee7e7', '#d4f07a', '#a0c4ff', '#f7a6c8'];
  const TURN_MS = 45000, STREET_MS = 1100, RUNOUT_MS = 1800, SHOW_MS = 7500, FOLD_MS = 5000, STAGGER = 130, FLY_MS = 420;

  const App = { role: null, code: null, lobby: null, view: null, client: null, netState: '', raiseTo: 0, raiseKey: null,
    cardAnim: new Map(), hidden: new Set(), flipAt: new Map(), queueEnd: 0 };
  const H = { net: null, seats: [], specs: [], game: null, opts: loadOpts(), botTimer: null, turnTimer: null, stepTimer: null, reopenTimer: null, tries: 0, fresh: false };

  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 16);
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const fmt = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const sgn = n => n > 0 ? '+' + fmt(n) : n < 0 ? '−' + fmt(-n) : '0';
  function loadJSON(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function loadOpts() { return E.normOpts(loadJSON(LS_OPTS)); }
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

  // ---------- карти й фішки ----------
  function cardEl(c, extra) {
    const d = document.createElement('div');
    if (c.hidden) { d.className = 'back' + (extra ? ' ' + extra : ''); d.dataset.cid = c.id; return d; }
    const face = 'JQKA'.includes(c.r), red = c.s === 'H' || c.s === 'D', lbl = E.RANK_LABEL[c.r] || c.r, sym = E.SUIT_SYM[c.s];
    d.className = 'card' + (red ? ' red' : '') + (face ? ' pic' : '') + (extra ? ' ' + extra : '');
    d.innerHTML = (face ? `<img class="c-img" src="img/cards/${c.r}${c.s}.png" alt="" draggable="false">` : `<span class="c-mid">${sym}</span>`)
      + (!face || c.r === 'A' ? `<span class="c-tl">${lbl}<br>${sym}</span><span class="c-br">${lbl}<br>${sym}</span>` : '');
    if (c.id) d.dataset.cid = c.id;
    return d;
  }
  const cardHTML = (c, extra, style) => { const el = cardEl(c, extra); if (style) el.setAttribute('style', style); return el.outerHTML; };
  const CHIP_CLS = { 1: 'c1', 5: 'c5', 10: 'c10', 25: 'c25', 100: 'c100', 500: 'c500', 1000: 'c1k' };
  const chipHTML = (d, attrs) => `<i class="cchip ${CHIP_CLS[d]}" data-v="${d >= 1000 ? d / 1000 + 'K' : d}" ${attrs || ''}></i>`;
  function stackHTML(amount, cls, style) {
    const st = E.chipStack(amount, 8);
    return `<span class="stack ${cls || ''}" style="--h:${Math.max(0, st.length - 1)};${style || ''}">${st.map((d, k) => chipHTML(d, `style="--k:${k}"`)).join('')}</span>`;
  }
  // карта з коду «AS», «10H», «TD» — для правил і таблиці комбінацій
  const codeCard = (code, k) => { const s = code.slice(-1), r0 = code.slice(0, -1); return { r: r0 === '10' ? 'T' : r0, s, id: 'r' + k + code }; };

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
    card() { if (!App.sound) return; noise(0, .12, .7, 2600, .9); },
    flip() { if (!App.sound) return; noise(0, .05, .9, 3200, 2); noise(.06, .07, .6, 1800, 2); },
    chip() { if (!App.sound) return; [0, .045, .08].forEach((d, k) => { noise(d, .03, 1.1 - k * .25, 4200 - k * 500, 6); tone(2600 - k * 300, d, .04, 'triangle', .06); }); },
    knock() { if (!App.sound) return; noise(0, .04, 1.4, 600, 3); noise(.11, .04, 1.2, 560, 3); },
    fold() { if (!App.sound) return; noise(0, .14, .5, 1400, 1.2); },
    win() { if (!App.sound) return; [[659.3, 0], [880, .1], [1046.5, .2]].forEach(([f, d]) => tone(f, d, .35, 'triangle', .25)); },
    lose() { if (!App.sound) return; tone(311, 0, .25, 'sawtooth', .08); tone(233, .2, .45, 'sawtooth', .08); },
    allin() { if (!App.sound) return; [[392, 0], [523.3, .1], [659.3, .2]].forEach(([f, d]) => { tone(f, d, .3, 'square', .06); tone(f, d, .3, 'triangle', .2); }); },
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

  function hostCreate(name) {
    App.code = Net.makeCode();
    H.seats = [{ token: Account.roomToken(App.code), name, kind: 'host', online: true, login: Account.login }];
    H.origHost = H.seats[0].token;
    H.game = null;
    H.failover = false;
    hostOpen(true);
  }
  // вийшли й знову відкрили кімнату — у лобі; незакінчена гра відкладається (H.parked). keep — F5 або підхоплення гри: одразу туди, де були
  function hostResume(saved, keep) {
    App.code = saved.code;
    if (!keep) {
      const g = saved.game && saved.game.phase !== 'matchOver' ? saved.game : null;
      const parked = g ? { game: g, seats: saved.seats } : saved.parked || null;
      saved = { ...saved, game: null };
      H.parked = parked;
    }
    H.seats = saved.seats.map(s => ({ ...s, conn: null, online: s.kind !== 'human' }));
    if (!saved.game) H.seats = H.seats.filter(s => s.kind !== 'human');
    const hs = H.seats.find(s => s.kind === 'host');
    if (hs && Account.ok) { hs.token = Account.roomToken(App.code); hs.login = Account.login; }
    H.origHost = saved.origHost || (hs && hs.token);
    H.game = saved.game && saved.game.phase !== 'matchOver' ? saved.game : null;
    if (!H.game) H.seats = H.seats.filter(s => s.kind !== 'human' && s.kind !== 'gone');
    if (saved.opts) H.opts = E.normOpts(saved.opts);
    H.dealSeq = H.game ? H.game.seq : 0;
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
  function send(conn, d) { try { if (conn && conn.open) conn.send(d); } catch (e) { /* ignore */ } }

  const M = () => H.mirror || (H.mirror = Mirror(H, send));   // js/mirror.js: один акаунт на кількох пристроях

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
      if (H.game) {
        // кеш-гра: сісти можна й посеред гри — з наступної роздачі; турнір — лише дивитися
        if (H.game.opts.mode === 'cash' && H.game.phase !== 'matchOver' && H.seats.length < E.MAX_PLAYERS && !H.specs.some(x => x.token === token)) {
          const nm = uniqName(name);
          H.seats.push({ token, name: nm, kind: 'human', conn, online: true, login, dev: d.dev });
          E.addPlayer(H.game, nm);
          toast(`${nm} сідає за стіл`, 4000);
          hostChanged();
          return;
        }
        const sp = H.specs.find(x => x.token === token);
        if (sp) sp.conn = conn;
        else {
          if (H.specs.length >= 12) { send(conn, { t: 'err', msg: 'Забагато глядачів.', fatal: true }); setTimeout(() => conn.close(), 800); return; }
          H.specs.push({ token, name, conn, login });
          toast(`${name} дивиться гру`, 4000);
        }
        hostChanged();
        return;
      }
      if (H.seats.length >= E.MAX_PLAYERS) { send(conn, { t: 'err', msg: `Стіл повний (максимум ${E.MAX_PLAYERS}).`, fatal: true }); setTimeout(() => conn.close(), 800); return; }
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
    else toast(`${s.name} відключився — поки його нема, за нього грає бот`, 4500);
    hostChanged();
  }

  function hostAct(i, a) {
    if (!H.game || H.moving) return;
    const tell = m => { if (H.seats[i] && H.seats[i].kind === 'host') toast(m); else send(H.seats[i] && H.seats[i].conn, { t: 'err', msg: m }); };
    if (H.paused) { tell('Гра на паузі'); return; }
    const err = E.act(H.game, i, a);
    if (err) { tell(err); return; }
    // показав карти — даємо всім роздивитися, перш ніж почнеться наступна роздача
    if (a.type === 'show' && H.game.phase === 'handOver') { clearTimeout(H.stepTimer); H.stepTimer = setTimeout(hostStep, 4500); }
    hostChanged();
  }

  // за кого ходить бот: боти; люди офлайн — теж бот, але після паузи (раптом повернуться)
  const autoSeat = i => { const s = H.seats[i]; return s && (s.kind === 'bot' || (s.kind === 'human' && !s.online)); };
  const dealWait = () => Math.max(0, (H.dealEnd || 0) - Date.now());
  function scheduleBot() {
    clearTimeout(H.botTimer);
    H.botTimer = null;
    const g = H.game;
    if (!g || H.paused || H.moving || g.phase !== 'play' || !autoSeat(g.turn)) return;
    const i = g.turn, key = g.hand + ':' + g.turnNo;
    const delay = 900 + Math.random() * 1300 + (H.seats[i].kind === 'human' ? 3000 : 0) + dealWait();
    H.botTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || H.paused || H.moving || g2.phase !== 'play' || g2.turn !== i || g2.hand + ':' + g2.turnNo !== key || !autoSeat(i)) return;
      let a = null;
      try { a = Bot.decide(E.view(g2, i)); } catch (e) { a = null; }
      if (!a || E.act(g2, i, a)) E.timeout(g2);
      hostChanged();
    }, delay);
  }
  // коли закінчиться анімація роздачі / нової вулиці — щоб боти й таймер не поспішали поперед карт
  function trackDeal() {
    const g = H.game;
    if (!g) return;
    for (let k = g.feed.length - 1; k >= 0; k--) {
      const e = g.feed[k];
      if (e.seq <= (H.dealSeq || 0)) break;
      if (e.kind === 'deal') { H.dealEnd = Date.now() + e.n * STAGGER + FLY_MS + 300; break; }
      if (e.kind === 'street') { H.dealEnd = Math.max(H.dealEnd || 0, Date.now() + e.cards.length * STAGGER + FLY_MS + 200); }
    }
    H.dealSeq = g.seq;
  }
  function syncTimers() {
    const g = H.game;
    if (!g) { clearTimeout(H.turnTimer); clearTimeout(H.stepTimer); H.stepTimer = null; H.turnKey = null; H.deadline = 0; return; }
    const key = g.phase === 'play' ? 'p' + g.hand + ':' + g.turnNo : null;
    if (!key) { clearTimeout(H.turnTimer); H.turnKey = null; H.deadline = 0; }
    else if (!H.paused && key !== H.turnKey) {
      H.turnKey = key;
      const ms = H.resumeLeft || (TURN_MS + dealWait());
      H.resumeLeft = null;
      H.deadline = Date.now() + ms;
      clearTimeout(H.turnTimer);
      H.turnTimer = setTimeout(() => {
        const g2 = H.game;
        if (!g2 || H.turnKey !== key || H.moving || H.paused) return;
        E.timeout(g2);
        hostChanged();
      }, ms);
    }
    if ((g.phase === 'street' || g.phase === 'handOver') && !H.stepTimer && !H.paused && !H.moving) {
      const ms = g.phase === 'street' ? (g.runout ? RUNOUT_MS : STREET_MS) : (g.win && g.win.showdown ? SHOW_MS : FOLD_MS);
      H.stepTimer = setTimeout(hostStep, ms + dealWait());
    }
  }
  function hostStep() {
    H.stepTimer = null;
    const g = H.game;
    if (!g || H.paused || H.moving) return;
    if (g.phase === 'street') E.step(g);
    else if (g.phase === 'handOver') E.proceed(g);
    else return;
    hostChanged();
  }

  function hostSave() { RoomTime.touch('holdem', App.code, !!H.game); try { const st = hostState(); localStorage.setItem(LS_HOST, JSON.stringify(st)); RoomSync.push('holdem', App.code, 'host', st); } catch (e) { /* */ } }
  function lobbyPayload() {
    const pk = H.parked && H.parked.game;
    return { code: App.code, opts: H.opts, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })),
      parked: pk ? { hand: pk.hand, names: pk.players.filter(p => !p.out && !p.left).map(p => p.name) } : null };
  }
  function gameView(i) {
    const v = E.view(H.game, i);
    v.turnLeft = H.deadline ? Math.max(0, H.deadline - Date.now()) : null;
    if (H.paused) { v.paused = true; v.turnLeft = H.pausedLeft; v.can = {}; }
    v.seats = H.seats.map(s => ({ kind: s.kind, online: s.kind !== 'human' || !!s.online }));
    v.specs = H.specs.map(x => x.name);
    return v;
  }
  function hostChanged() {
    trackDeal();
    syncTimers();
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

  // ---------- запасна копія гри й передача хоста ----------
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
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.stepTimer); H.stepTimer = null;
    send(t.conn, { t: 'take-host', state: { code: App.code, game: H.game, opts: H.opts, seats, origHost: t.token } });
    H.seats.forEach((x, k) => { if (x.conn && k !== i) send(x.conn, { t: 'host-moving', name: t.name }); });
    H.specs.forEach(x => send(x.conn, { t: 'host-moving', name: t.name }));
    M().all(c => send(c, { t: 'host-moving', name: t.name }));
    const code = App.code, name = me.name;
    localStorage.removeItem(LS_HOST);
    localStorage.setItem(LS_CLIENT, JSON.stringify({ code, name, token: myToken, ts: Date.now() }));
    RoomSync.push('holdem', code, 'client', { name }, { now: true, demote: true });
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
    H.paused = false; H.pausedLeft = H.resumeLeft = null;
    H.seats = st.seats.map(x => ({ ...x, conn: null, online: x.kind !== 'human' }));
    H.origHost = st.origHost || meTok();
    H.failover = !!failover;
    H.moving = false;
    H.specs = [];
    H.dealSeq = H.game ? H.game.seq : 0;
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
  function hostStart() {
    if (H.seats.length + H.specs.length < E.MIN_PLAYERS) { toast('Потрібно щонайменше 2 гравці — додайте бота'); return; }
    H.specs.forEach(x => { if (H.seats.length < E.MAX_PLAYERS) H.seats.push({ token: x.token, name: uniqName(x.name), kind: 'human', conn: x.conn, online: true, login: x.login }); });
    H.specs = [];
    H.parked = null;
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: s.kind === 'bot' })), H.opts);
    H.dealSeq = 0;
    hostChanged();
  }
  function hostTogglePause() {
    if (!H.game) return;
    if (!H.paused) {
      H.paused = true;
      H.pausedLeft = H.deadline ? Math.max(5000, H.deadline - Date.now()) : null;
      clearTimeout(H.turnTimer); clearTimeout(H.botTimer); clearTimeout(H.stepTimer); H.stepTimer = null; H.deadline = 0;
      toast('⏸ Гру поставлено на паузу');
    } else {
      H.paused = false;
      H.resumeLeft = H.pausedLeft; H.pausedLeft = null; H.turnKey = null;
      toast('▶ Гру продовжено');
    }
    hostChanged();
  }
  function hostFinish() {
    if (!H.game || H.game.phase === 'matchOver') return;
    H.paused = false; H.pausedLeft = H.resumeLeft = null;
    clearTimeout(H.stepTimer); H.stepTimer = null;
    E.finish(H.game);
    hostChanged();
  }
  function hostToLobby() {
    H.paused = false; H.pausedLeft = H.resumeLeft = null;
    clearTimeout(H.stepTimer); H.stepTimer = null;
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
    clearTimeout(H.botTimer); clearTimeout(H.turnTimer); clearTimeout(H.stepTimer); clearTimeout(H.reopenTimer);
    H.stepTimer = null; H.turnKey = null; H.deadline = 0;
    H.paused = false; H.pausedLeft = H.resumeLeft = null;
    H.seats.forEach(s => { if (s.conn) try { s.conn.close(); } catch (e) { /* */ } });
    H.specs.forEach(x => { try { x.conn.close(); } catch (e) { /* */ } });
    M().clear();
    H.specs = [];
    if (H.net) H.net.close();
    H.net = null;
    H.game = null;
  }
  // повернутися до відкладеної гри: місця з тієї гри; хто зараз у лобі — займає своє місце або дивиться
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
      else if (H.game.opts.mode === 'cash' && H.seats.length < E.MAX_PLAYERS) { const nm = uniqName(s.name); H.seats.push({ ...s, name: nm }); E.addPlayer(H.game, nm); }
      else H.specs.push({ token: s.token, name: s.name, conn: s.conn, login: s.login });
    });
    H.dealSeq = H.game.seq;
    hostChanged();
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
    RoomSync.push('holdem', code, 'client', { name }, { now: true });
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
        if (e.type === 'ice-timeout') { App.netState = 'Кімнату знайдено, але з’єднатися з хостом напряму не вдається — схоже, мережа блокує прямі з’єднання. Повторюю… Спробуйте іншу мережу (Wi-Fi ↔ мобільний).'; renderAll(); return; }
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
    else if (d.t === 'view') { RoomTime.touch('holdem', App.code, true); setView(d.v); renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); if (d.fatal) leave(); else if (App.view) renderGame(App.view); }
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
    if (v && v.seat >= 0 && v.phase === 'play' && v.turn === v.seat) {
      const key = v.hand + ':' + v.turnNo;
      if (App.dingKey !== key) { App.dingKey = key; sfx.ding(); }
    }
    keepAwake(true);
  }

  // =====================================================================
  //                              МАЛЮВАННЯ
  // =====================================================================
  function renderAll() {
    Account.live('holdem', App.role && App.code ? { role: App.role, code: App.code } : null);
    renderSoundBtn();
    if (!App.view) {
      $('#modal-phase').classList.add('hidden');
      renderWinner(null);
      document.querySelectorAll('.chip-fly, .say, #confetti').forEach(x => x.remove());
      App.winKey = null; App.seenSeq = 0; App.animReady = false; App.endKey = null;
      unhold();
      App.cardAnim.clear(); App.hidden.clear(); App.flipAt.clear(); App.queueEnd = 0;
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
    const h0 = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT), h = (h0 && RoomSync.fresher('holdem', h0.code, h0.ts)) || h0;
    const showC = c && c.code && (!h || h.code !== c.code) && !RoomSync.hasHost('holdem', c.code);
    const rows = [];
    if (h && h.code) rows.push({ ts: h.ts || 0, text: `<b>Відкрити кімнату</b> ${esc(h.code)}${(h.game && h.game.phase !== 'matchOver') || h.parked ? ' <span class="muted">(є незакінчена гра)</span>' : ''}` + RoomTime.html('holdem', h.code, h.ts || 0), go: () => { if (!Account.ok) return Account.open(() => hostResume(h)); hostResume(h); }, del: () => { localStorage.removeItem(LS_HOST); RoomSync.drop('holdem', h.code); } });
    if (showC) rows.push({ ts: c.ts || 0, text: `<b>Повернутися</b> в кімнату ${esc(c.code)}` + RoomTime.html('holdem', c.code, c.ts || 0), go: () => { const j = () => clientJoin(c.code, cleanName($('#in-name').value) || c.name); if (!Account.ok) return Account.open(j); j(); }, del: () => { localStorage.removeItem(LS_CLIENT); RoomSync.drop('holdem', c.code); } });
    rows.push(...RoomSync.rows('holdem', [h && h.code, showC && c.code].filter(Boolean), {
      host: st => { if (!Account.ok) return Account.open(() => hostResume(st)); hostResume(st); },
      client: (code, nm) => { const j = () => clientJoin(code, cleanName($('#in-name').value) || nm || cleanName(Account.name) || 'Гравець'); if (!Account.ok) return Account.open(j); j(); },
    }));
    if (!App.syncAt || Date.now() - App.syncAt > 15000) { App.syncAt = Date.now(); RoomSync.pull('holdem', () => {
      RoomSync.reconcile('holdem', [h0 && h0.code && { code: h0.code, role: 'host', data: h0 }, c && c.code && { code: c.code, role: 'client', data: { name: c.name } }], code => {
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
    const seats = L ? L.seats : [], o = E.normOpts(L && L.opts);
    $('#l-count').textContent = seats.length ? `(${seats.length}/${E.MAX_PLAYERS})` : '';
    $('#l-seats').innerHTML = seats.length ? seats.map((s, i) => [s, i]).sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]).map(([s, i]) => `
      <li class="${s.online ? '' : 'off'}">
        <span class="ico">${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : '👤'}</span>
        <span class="nm">${esc(s.name)}${L.me === i ? ' <span class="muted">(ви)</span>' : ''}${s.kind === 'bot' ? ' <span class="muted small">бот</span>' : ''}</span>
        ${host && s.kind === 'human' && s.online ? `<button class="btn small x" data-tohost="${i}" title="Передати хост">👑</button>` : ''}
        ${host && s.kind !== 'host' ? `<button class="btn small x" data-rm="${i}" title="Прибрати">✕</button>` : ''}
      </li>`).join('') : '<li class="muted">Чекаємо на зв’язок з хостом…</li>';
    $('#btn-addbot').disabled = seats.length >= E.MAX_PLAYERS;
    document.querySelectorAll('#l-opts .seg').forEach(seg => {
      seg.querySelectorAll('button').forEach(b => { b.classList.toggle('on', String(o[seg.dataset.opt]) === b.dataset.v); b.disabled = !host; });
    });
    document.querySelectorAll('#l-opts [data-for]').forEach(r => r.classList.toggle('hidden', r.dataset.for !== o.mode));
    const bl = E.blindsAt(o, 0);
    const txt = o.mode === 'tour'
      ? `Турнір: у кожного ${fmt(o.chips)} фішок, блайнди ${bl.sb}/${bl.bb} і ростуть кожні ${E.SPEED[o.speed]} роздач. Без фішок — вибув, перемагає останній.`
      : `Кеш-гра: у кожного ${fmt(o.chips)} фішок, блайнди ${bl.sb}/${bl.bb} не змінюються, програв усе — можна докупити. ${E.END_HANDS[o.end] ? E.END_HANDS[o.end] + ' роздач' : 'Без кінця — хост завершує гру через меню ☰'}; перемагає той, хто найбільше виграв.`;
    $('#l-note').innerHTML = txt + (seats.length < E.MIN_PLAYERS ? ' <b class="red">Потрібно щонайменше 2 гравці — додайте бота.</b>' : '');
    $('#btn-start').disabled = seats.length < E.MIN_PLAYERS;
    const pk = L && L.parked, pb = $('#l-parked');
    pb.classList.toggle('hidden', !pk);
    if (pk) pb.innerHTML = `<div><b>Незакінчена гра</b> — роздача ${pk.hand}, за столом: ${pk.names.map(esc).join(', ')}</div>`
      + (host ? `<div class="row"><button class="btn primary" data-parked="go">▶ Повернутися до гри</button><button class="btn small" data-parked="drop" title="Забути цю гру">✕ Забути</button></div>
        <div class="muted small">Або налаштуйте нову гру нижче й натисніть «Почати гру» — незакінчена тоді зникне.</div>`
        : '<div class="muted small">Хост може повернутися до неї або почати нову.</div>');
  }

  const MYTURN = '<span class="myturn">Ваш хід</span>';
  function roundText(v) {
    let t = `Роздача ${v.hand}${v.opts.mode === 'cash' && E.END_HANDS[v.opts.end] ? ' з ' + E.END_HANDS[v.opts.end] : ''} · блайнди ${fmt(v.blinds.sb)}/${fmt(v.blinds.bb)}`;
    if (v.opts.mode === 'tour' && v.nextBlinds && v.phase !== 'matchOver') t += ` <span class="pk-lvl">→ ${fmt(v.nextBlinds.sb)}/${fmt(v.nextBlinds.bb)} через ${v.toNext}</span>`;
    return t;
  }
  function statusText(v) {
    const can = v.can || {};
    if (v.phase === 'matchOver') return 'Гру завершено';
    if (v.paused) return '⏸ <b>Гра на паузі</b>';
    if (v.phase === 'wait') return 'Чекаємо, поки хтось докупить фішки…';
    if (v.phase === 'play') {
      if (v.turn === v.seat) return can.owe ? `${MYTURN} · колл ${fmt(can.call)}` : MYTURN;
      return `Хід: ${nameOf(v, v.turn)}`;
    }
    if (v.phase === 'street') return v.runout ? '<b class="st-gold">Ва-банк!</b> Відкриваємо карти' : E.STREETS[Math.min(3, v.street + 1)] && v.street < 3 ? `${E.STREETS[v.street + 1][0].toUpperCase() + E.STREETS[v.street + 1].slice(1)}…` : 'Вскриття…';
    if (v.phase === 'handOver' && v.win) {
      const w = v.win.pots[0];
      if (!v.win.showdown) return `${nameOf(v, w.winners[0])} забирає <b class="st-gold">${fmt(w.amount)}</b>`;
      const all = [...new Set(v.win.pots.flatMap(p => p.winners))];
      return all.length === 1 ? `${nameOf(v, all[0])} виграє — <b class="st-gold">${esc(w.name)}</b>` : `Банк ділять: ${all.map(i => nameOf(v, i)).join(', ')}`;
    }
    return '';
  }

  // ---------- стіл ----------
  // місця по еліпсу: я — внизу посередині, далі за годинниковою стрілкою
  function seatOrder(v) {
    const n = v.players.length, st = v.seat >= 0 ? v.seat : 0, r = [];
    for (let k = 0; k < n; k++) r.push((st + k) % n);
    return r;
  }
  const meCW = phone => phone ? 54 : 74;   // мої карти — більші
  function geometry(v) {
    const box = $('#pk-table'), W = box.clientWidth || innerWidth, Hh = box.clientHeight || innerHeight * 0.6;
    const phone = W < 600, n = v.players.length;
    const sw = phone ? (n > 6 ? 70 : 84) : 128, sh = phone ? 80 : 120;
    // я внизу — карти більші, тож знизу місця треба більше
    const meH = v.seat >= 0 ? meCW(phone) * 1.42 + (phone ? 44 : 58) : sh;
    const top = sh / 2 + 2, bottom = Hh - meH / 2 - (phone ? 6 : 10);
    const rx = Math.max(60, W / 2 - sw / 2 - 4), ry = Math.max(50, (bottom - top) / 2);
    return { W, Hh, phone, cx: W / 2, cy: (top + bottom) / 2, rx, ry, sw, sh };
  }
  function renderTable(v) {
    const G = geometry(v), order = seatOrder(v), n = order.length;
    const felt = $('#pk-felt');
    // стіл менший за коло місць — гравці сидять навколо нього
    const FX = G.phone ? 0.74 : 0.7, FY = G.phone ? 0.7 : 0.62;
    felt.style.cssText = `left:${G.cx - G.rx * FX}px; top:${G.cy - G.ry * FY}px; width:${G.rx * FX * 2}px; height:${G.ry * FY * 2}px`;
    $('#pk-center').style.top = G.cy + 'px';
    const win = v.phase === 'handOver' && v.win, show = win && win.showdown;
    const winners = win ? new Set(win.pots.flatMap(p => p.winners)) : new Set();
    const bestIds = new Set();
    if (show) winners.forEach(i => (win.hands[i] ? win.hands[i].best : []).forEach(id => bestIds.add(id)));
    // спільні карти
    const bc = $('#pk-board-cards');
    bc.innerHTML = Array.from({ length: 5 }, (_, k) => {
      const c = v.board[k];
      return c ? cardHTML(c, (show ? (bestIds.has(c.id) ? 'best' : 'dim') : '')) : '<div class="pk-slot"></div>';
    }).join('');
    // банк
    const potNow = v.phase === 'handOver' ? 0 : v.pot - v.players.reduce((s, p) => s + p.bet, 0);
    const side = v.pots && v.pots.length > 1 ? `<span class="pk-side">${v.pots.map((x, k) => k ? 'побічний ' + fmt(x) : 'основний ' + fmt(x)).join(' · ')}</span>` : '';
    $('#pk-pot').innerHTML = potNow > 0 ? `${stackHTML(potNow, '', '--chw:22px')}<span class="pk-pot-t">Банк <b>${fmt(potNow)}</b></span>${side}`
      : v.phase === 'handOver' && win ? `<span class="pk-pot-t">Банк <b>${fmt(win.pots.reduce((s, p) => s + p.amount, 0))}</b></span>` : '';
    // місця
    const html = [];
    order.forEach((i, k) => {
      const a = Math.PI / 2 + k * 2 * Math.PI / n, cos = Math.cos(a), sin = Math.sin(a);
      const x = G.cx + G.rx * cos, y = G.cy + G.ry * sin;
      html.push(seatHTML(v, i, x, y, G, { show, winners, bestIds }));
      const p = v.players[i];
      if (p.bet > 0) html.push(`<div class="pk-bet" data-bet="${i}" style="left:${G.cx + G.rx * (FX - 0.13) * cos}px; top:${G.cy + G.ry * (FY - 0.13) * sin}px">${stackHTML(p.bet, '', '--chw:' + (G.phone ? 16 : 20) + 'px')}<span class="amt">${fmt(p.bet)}</span></div>`);
      if (i === v.button && v.phase !== 'matchOver') {
        const b = a - (G.phone ? 0.32 : 0.2);
        html.push(`<div class="pk-dbtn" style="left:${G.cx + G.rx * (FX - 0.04) * Math.cos(b)}px; top:${G.cy + G.ry * (FY - 0.05) * Math.sin(b)}px">D</div>`);
      }
    });
    $('#pk-seats').innerHTML = html.join('');
  }
  function seatHTML(v, i, x, y, G, W) {
    const p = v.players[i], me = i === v.seat, turn = v.phase === 'play' && v.turn === i;
    const seat = v.seats && v.seats[i], off = seat && !seat.online && seat.kind !== 'bot';
    const gone = p.out || p.left || p.broke;
    const cw = me ? meCW(G.phone) : (G.phone ? 32 : 50);
    const holeCls = c => W.show && !p.folded && v.win.hands[i] ? (W.bestIds.has(c.id) && W.winners.has(i) ? 'best' : 'dim') : '';
    const hole = p.hole.length && !gone ? `<div class="pk-hole${p.folded && !p.shown ? ' folded' : ''}" style="--cw:${cw}px">${p.hole.map((c, n) => cardHTML(c, holeCls(c), `--n:${n}`)).join('')}</div>` : '<div class="pk-hole empty"></div>';
    const tag = W.show && v.win.hands[i] && !p.folded ? `<span class="pk-hand ${W.winners.has(i) ? 'win' : ''}">${esc(shortName(v.win.hands[i].name))}</span>`
      : v.phase === 'handOver' && p.shown && p.hole.length && !p.hole[0].hidden ? `<span class="pk-hand ${W.winners.has(i) ? 'win' : 'shown'}">${esc(shortName((E.describe(p.hole, v.board) || { name: 'показав' }).name))}</span>`
      : v.phase === 'handOver' && W.winners.has(i) ? '<span class="pk-hand win">виграш</span>'
      : p.allin && !p.folded && p.inHand ? '<span class="pk-hand allin">ВА-БАНК</span>' : '';
    const pos = v.phase !== 'matchOver' && p.inHand ? (i === v.sbSeat ? '<i class="pk-pos">МБ</i>' : i === v.bbSeat ? '<i class="pk-pos">ВБ</i>' : '') : '';
    const net = v.phase === 'handOver' && p.inHand && p.net ? `<span class="sp-net ${p.net > 0 ? 'up' : 'down'}" style="--d:${p.net > 0 ? 900 : 300}ms">${sgn(p.net)}</span>` : '';
    const cls = ['pk-seat', me ? 'me' : '', turn ? 'turn' : '', p.folded && p.inHand ? 'folded' : '', gone ? 'out' : '', off ? 'off' : '', W.winners.has(i) ? 'won' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-seat="${i}" style="left:${x}px; top:${y}px; --sw:${G.sw}px">
      ${hole}${tag}
      <div class="sp-plate">${turn ? '<span class="o-tm"></span>' : ''}${pos}<span class="nm" ${me ? '' : `style="color:${NICK_COLORS[i % NICK_COLORS.length]}"`}>${p.isBot ? '🤖 ' : ''}${p.out ? '💀 ' : p.left ? '🚪 ' : ''}${esc(p.name)}</span>
        <span class="ch">${p.out ? (p.place ? p.place + '-е місце' : 'вибув') : p.broke ? 'без фішок' : `${chipHTML(100, 'style="--chw:13px"')} ${fmt(p.chips)}`}</span>${net}</div>
    </div>`;
  }
  const shortName = s => s.replace(/^Старша карта — /, 'Старша: ');

  function renderGame(v) {
    renderWinner(v);
    const feed = v.feed || [], prevSeq = App.seenSeq || 0;
    const fresh = App.animReady ? feed.filter(e => e.seq > prevSeq) : [];
    App.seenSeq = v.seq;
    // ставки, що летять у банк: запам'ятати, де вони лежали до перемальовки
    const betRects = fresh.some(e => e.kind === 'collect' || e.kind === 'win') ? [...document.querySelectorAll('.pk-bet')].map(el => ({ r: el.getBoundingClientRect(), amt: +(el.querySelector('.amt') || {}).textContent?.replace(/\s/g, '') || 0 })) : [];
    $('#g-code').textContent = App.code;
    $('#g-round').innerHTML = roundText(v);
    renderMe(v);   // спершу кнопки — від них залежить, скільки місця лишається столу
    hold('#pk-ctl');
    renderTable(v);
    $('#status').innerHTML = statusText(v);
    $('#bj-board').innerHTML = boardHTML(v);
    tickTimer();
    renderEnd(v);
    animateCards();
    if (fresh.length && fresh.length < 80 && !document.hidden) effects(fresh, v, betRects);
    { const mp = v.seat >= 0 ? v.players[v.seat] : null; document.body.classList.toggle('bj-out', !!mp && mp.out && v.phase !== 'matchOver'); }
    App.animReady = true;
  }

  function boardHTML(v, big) {
    const P = v.players, tour = v.opts.mode === 'tour';
    const order = P.map((p, i) => i).sort((a, b) => tour
      ? ((P[a].out ? 1 : 0) - (P[b].out ? 1 : 0) || (P[a].out ? P[a].place - P[b].place : P[b].chips - P[a].chips) || a - b)
      : (P[b].profit - P[a].profit || a - b));
    const medal = k => ['🥇', '🥈', '🥉'][k] || (k + 1) + '.';
    return `<div class="lb-h">🏆 ${tour ? 'Турнір' : 'Кеш-гра'} <span class="muted small">${v.phase === 'matchOver' ? 'підсумок' : 'роздача ' + v.hand}</span></div>
      <table class="lb">${order.map((i, k) => {
        const p = P[i];
        const right = tour ? (p.out ? `<td class="lb-c muted">${p.place}-е</td>` : `<td class="lb-c">${fmt(p.chips)}</td>`)
          : `<td class="lb-c">${fmt(p.chips)}</td><td class="lb-d ${p.profit > 0 ? 'up' : p.profit < 0 ? 'down' : ''}">${sgn(p.profit)}</td>`;
        return `<tr class="${i === v.seat ? 'me' : ''}${p.out || p.left ? ' gone' : ''}"><td class="lb-m">${medal(k)}</td>
          <td class="lb-n">${p.out ? '💀 ' : p.left ? '🚪 ' : ''}${nameOf(v, i)}${!tour && p.rebuys ? ` <span class="muted small">+${p.rebuys}</span>` : ''}</td>${right}${big && tour ? '' : ''}</tr>`;
      }).join('')}</table>`;
  }

  // місце під кнопки лише росте — стіл не стрибає
  const held = {};
  function hold(sel) {
    const el = document.querySelector(sel);
    if (!el || !el.offsetParent) return;
    const h = el.offsetHeight;
    if (h > (held[sel] || 0)) { held[sel] = h; el.style.minHeight = h + 'px'; }
  }
  function unhold() { Object.keys(held).forEach(k => { delete held[k]; const el = document.querySelector(k); if (el) el.style.minHeight = ''; }); }
  addEventListener('resize', unhold);

  // ставка «до X»: пресети від банку
  function presetTo(v, f) {
    const c = v.can, pot = v.pot, owe = c.owe || 0, bb = v.blinds.bb;
    const to = v.curBet + Math.round((pot + owe) * f / bb) * bb;
    return Math.max(c.minTo, Math.min(c.maxTo, to));
  }
  function renderMe(v) {
    const p = v.seat >= 0 ? v.players[v.seat] : null, can = v.can || {}, box = $('#pk-ctl');
    $('#me').classList.toggle('turn', !!can.fold);
    if (!p) { $('#me-line').innerHTML = '<span>👁 Ви дивитесь гру</span>'; box.innerHTML = ''; return; }
    const h = v.hint && p.inHand && !p.folded && v.phase !== 'matchOver' ? `<span class="pk-hint">У вас: <b>${esc(v.hint.name)}</b>${v.hint.extra ? ' · ' + v.hint.extra : ''}</span>` : '';
    $('#me-line').innerHTML = `<span class="me-nick">${esc(p.name)}</span><span class="me-chips">${chipHTML(100, 'style="--chw:16px"')} <b>${fmt(p.chips)}</b></span>${h}`;
    if (v.phase === 'matchOver') { box.innerHTML = ''; return; }
    if (p.out) { box.innerHTML = `<div class="spect">💀 Фішки скінчились — ${p.place}-е місце. Дивіться, хто переможе</div>`; return; }
    const extra = [];
    if (can.show) extra.push('<button class="btn" data-pk="show">👁 Показати карти</button>');
    if (can.rebuy) extra.push(`<button class="btn primary" data-pk="rebuy">💵 Докупити ${fmt(v.opts.chips)}</button>`);
    if (!can.fold) { box.innerHTML = extra.length ? `<div class="play-btns">${extra.join('')}</div>` : ''; return; }
    const key = v.hand + ':' + v.turnNo;
    if (App.raiseKey !== key) { App.raiseKey = key; App.raiseTo = can.raise ? can.minTo : 0; }
    if (can.raise) App.raiseTo = Math.max(can.minTo, Math.min(can.maxTo, App.raiseTo));
    const isBet = v.curBet === 0 || (v.street === 0 && v.curBet === v.blinds.bb && !v.players.some(q => q.bet > v.blinds.bb));
    const verb = v.curBet === 0 ? 'Бет' : 'Рейз до';
    const b = (k, t, cls, key2, on) => `<button class="btn ${cls}" data-pk="${k}" ${on ? '' : 'disabled'}>${t}<kbd>${key2}</kbd></button>`;
    const raise = can.raise ? `<div class="pk-raise">
        <div class="pk-presets">${[['мін', 0], ['½ банку', .5], ['¾', .75], ['банк', 1]].map(([t, f]) => `<button class="btn small" data-preset="${f}">${t}</button>`).join('')}</div>
        <div class="pk-slide"><button class="btn small" data-step="-1">−</button>
          <input type="range" id="pk-range" min="${can.minTo}" max="${can.maxTo}" step="${Math.max(1, Math.round(v.blinds.bb / 2))}" value="${App.raiseTo}">
          <button class="btn small" data-step="1">+</button></div></div>` : '';
    box.innerHTML = `${raise}<div class="play-btns">
      ${b('fold', 'Пас', 'stand', 'F', true)}
      ${can.check ? b('check', 'Чек', 'go', 'C', true) : b('call', `Колл ${fmt(can.call)}${can.call >= p.chips ? ' (ва-банк)' : ''}`, 'go', 'C', true)}
      ${can.raise ? `<button class="btn dbl" data-pk="raise"><span id="pk-raise-t">${App.raiseTo >= can.maxTo ? 'Ва-банк' : `${verb} ${fmt(App.raiseTo)}`}</span><kbd>R</kbd></button>` : ''}
      ${can.allin && (!can.raise || can.maxTo > App.raiseTo) ? b('allin', `Ва-банк ${fmt(can.allin)}`, 'spl', 'A', true) : ''}
      ${extra.join('')}</div>`;
    void isBet;
  }
  function setRaise(to) {
    const v = App.view, can = v && v.can;
    if (!can || !can.raise) return;
    App.raiseTo = Math.max(can.minTo, Math.min(can.maxTo, Math.round(to)));
    const r = $('#pk-range'), t = $('#pk-raise-t');
    if (r) r.value = App.raiseTo;
    if (t) t.textContent = App.raiseTo >= can.maxTo ? 'Ва-банк' : `${v.curBet === 0 ? 'Бет' : 'Рейз до'} ${fmt(App.raiseTo)}`;
  }

  function feedHTML(e, v) {
    const who = nameOf(v, e.seat), cm = c => c ? cardHTML(c, 'mini') : '', cards = l => (l || []).map(cm).join('');
    switch (e.kind) {
      case 'start': return `<span class="sep">— Роздача ${e.hand} · блайнди ${fmt(e.sb)}/${fmt(e.bb)} · кнопка — ${nameOf(v, e.button)} —</span>`;
      case 'level': return `📈 Блайнди ростуть: <b>${fmt(e.sb)}/${fmt(e.bb)}</b> (рівень ${e.level})`;
      case 'blind': return `${who} ставить ${e.blind === 'sb' ? 'малий' : 'великий'} блайнд ${fmt(e.amount)}`;
      case 'deal': return 'Роздаємо по дві карти';
      case 'fold': return `${who}: пас`;
      case 'check': return `${who}: чек`;
      case 'call': return `${who}: колл ${fmt(e.amount)}${e.allin ? ' — <b class="st-gold">ва-банк</b>' : ''}`;
      case 'bet': return `${who}: бет ${fmt(e.to)}${e.allin ? ' — <b class="st-gold">ва-банк</b>' : ''}`;
      case 'raise': return `${who}: рейз до ${fmt(e.to)}${e.allin ? ' — <b class="st-gold">ва-банк</b>' : ''}`;
      case 'return': return `${who} забирає невикликані ${fmt(e.amount)}`;
      case 'collect': return `Банк: ${fmt(e.pot)}`;
      case 'street': return `<b>${E.STREETS[e.street][0].toUpperCase() + E.STREETS[e.street].slice(1)}</b>: ${cards(e.cards)}`;
      case 'show': return `${who} показує ${cards(e.cards)}${e.name ? ' — ' + esc(e.name) : ''}`;
      case 'win': return e.fold ? `🏆 ${who} забирає ${fmt(e.amount)} — усі скинули` : `🏆 ${(e.seats || [e.seat]).map(i => nameOf(v, i)).join(', ')} ${e.split ? 'ділять' : 'виграє'} ${e.side ? 'побічний банк' : 'банк'} ${fmt(e.amount)} — ${esc(e.name)}`;
      case 'timeout': return `⏱ ${who} не встиг`;
      case 'out': return `💀 ${who} вибуває — ${e.place}-е місце`;
      case 'broke': return `💸 ${who} без фішок — може докупити`;
      case 'rebuy': return `💵 ${who} докуповує ${fmt(e.amount)}`;
      case 'join': return `${who} сідає за стіл`;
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
      const k = v.hand + ':' + v.turnNo;
      if (left <= 10000 && left > 0 && App.warnKey !== k) { App.warnKey = k; sfx.warn(10); }
    }
    const txt = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
    el.className = !live || left <= 0 ? 'hidden' : (mine ? 'mine' : '') + (left < 10000 ? ' warn' : '');
    el.innerHTML = live ? `⏱ ${mine ? 'Ваш час' : esc(v.players[v.turn].name)}: <b>${txt}</b>` : '';
    document.querySelectorAll('.pk-seat .o-tm').forEach(x => { x.textContent = '⏱ ' + txt; x.classList.toggle('warn', left < 10000); x.style.display = live && left > 0 ? '' : 'none'; });
  }
  setInterval(tickTimer, 500);

  // ---------- анімації ----------
  function animateCards() {
    const deck = $('#pk-deck');
    const sr = deck.getBoundingClientRect(), sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
    const now = performance.now();
    const els = [...document.querySelectorAll('#pk-arena [data-cid]')];
    const fresh = [];
    const fly = (el, rec) => {
      const r = el.getBoundingClientRect();
      const T0 = `translate(${sx - (r.left + r.width / 2)}px, ${sy - (r.top + r.height / 2)}px) rotate(-60deg) scale(.5)`;
      el.animate([{ transform: T0, opacity: 0, offset: 0 }, { transform: T0, opacity: 1, offset: .02 }, { transform: 'none', opacity: 1 }],
        { duration: FLY_MS, delay: rec.t0 + rec.delay - now, easing: 'cubic-bezier(.25,.8,.35,1)', fill: 'backwards' });
    };
    els.forEach(el => {
      const id = el.dataset.cid, rec = App.cardAnim.get(id), back = el.classList.contains('back');
      if (!App.animReady || document.hidden) { if (!rec) App.cardAnim.set(id, { t0: 0, delay: 0 }); }
      else if (!rec) fresh.push(el);
      else if (now < rec.t0 + rec.delay + FLY_MS) fly(el, rec);
      // карту суперника відкрили — перевертаємо
      if (back) App.hidden.add(id);
      else if (App.hidden.has(id)) { App.hidden.delete(id); if (App.animReady) { App.flipAt.set(id, now + Math.max(0, App.queueEnd - now)); sfxAt(sfx.flip, App.flipAt.get(id) - now); } }
      const fa = App.flipAt.get(id);
      if (fa != null && !back && now < fa + 420) el.animate([{ transform: 'rotateY(90deg) scale(1.08)' }, { transform: 'none' }], { duration: 420, delay: fa - now, easing: 'cubic-bezier(.3,.8,.3,1.2)', fill: 'backwards' });
    });
    fresh.sort((a, b) => (+cardO(a) || 0) - (+cardO(b) || 0));
    const base = Math.max(0, (App.queueEnd || 0) - now);
    fresh.forEach((el, k) => {
      const rec = { t0: now, delay: base + k * STAGGER };
      App.cardAnim.set(el.dataset.cid, rec);
      fly(el, rec);
      sfxAt(sfx.card, rec.delay);
    });
    if (fresh.length) App.queueEnd = now + base + (fresh.length - 1) * STAGGER + FLY_MS;
    if (App.cardAnim.size > 500) App.cardAnim.clear();
  }
  function cardO(el) {
    const v = App.view, id = el.dataset.cid;
    if (!v) return 0;
    for (const c of v.board) if (c.id === id) return c.o;
    for (const p of v.players) for (const c of p.hole) if (c.id === id) return c.o;
    return 0;
  }
  function sfxAt(f, ms) { if (ms <= 20) f(); else setTimeout(f, ms); }
  // «озвучка» дії — хмаринка над гравцем
  function say(seat, text, cls, ms) {
    setTimeout(() => {
      const el = document.querySelector(`.pk-seat[data-seat="${seat}"] .sp-plate`);
      if (!el) return;
      const r = el.getBoundingClientRect(), b = document.createElement('div');
      b.className = 'say ' + (cls || '');
      b.textContent = text;
      b.style.left = (r.left + r.width / 2) + 'px';
      b.style.top = Math.max(30, r.top - 4) + 'px';
      document.body.appendChild(b);
      b.animate([{ transform: 'translate(-50%,-60%) scale(.4)', opacity: 0 }, { transform: 'translate(-50%,-100%) scale(1.08)', opacity: 1, offset: .12 },
        { transform: 'translate(-50%,-100%) scale(1)', opacity: 1, offset: .75 }, { transform: 'translate(-50%,-130%) scale(.95)', opacity: 0 }],
        { duration: 1700, easing: 'ease-out' }).finished.then(() => b.remove(), () => b.remove());
    }, Math.max(0, ms || 0));
  }
  function flyChips(amount, from, toEl, ms, chw) {
    setTimeout(() => {
      const b = typeof toEl === 'string' ? document.querySelector(toEl) : toEl;
      if (!b || !amount || !from) return;
      const rb = b.getBoundingClientRect();
      const el = document.createElement('div');
      el.className = 'chip-fly';
      el.style.setProperty('--chw', (chw || 20) + 'px');
      el.innerHTML = stackHTML(amount);
      el.style.left = (from.left + from.width / 2) + 'px'; el.style.top = (from.top + from.height / 2) + 'px';
      document.body.appendChild(el);
      const dx = (rb.left + rb.width / 2) - (from.left + from.width / 2), dy = (rb.top + rb.height / 2) - (from.top + from.height / 2);
      const an = el.animate([{ transform: 'translate(-50%,-50%)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`, opacity: .9 }],
        { duration: 600, easing: 'cubic-bezier(.4,.1,.3,1)', fill: 'forwards' });
      const done = () => el.remove();
      an.finished.then(done, done);
    }, Math.max(0, ms));
  }
  function effects(fresh, v, betRects) {
    const now = performance.now();
    let collected = false, wonAt = Math.max(0, (App.queueEnd || 0) - now) + 500;
    for (const e of fresh) {
      if (e.kind === 'fold') { say(e.seat, 'Пас', 'gray'); sfx.fold(); }
      else if (e.kind === 'check') { say(e.seat, 'Чек', 'ok'); sfx.knock(); }
      else if (e.kind === 'call') { say(e.seat, e.allin ? 'Ва-банк!' : 'Колл', e.allin ? 'take' : 'ok'); if (e.allin) sfx.allin(); else sfx.chip(); }
      else if (e.kind === 'bet' || e.kind === 'raise') { say(e.seat, e.allin ? 'Ва-банк!' : (e.kind === 'bet' ? 'Бет ' : 'Рейз ') + fmt(e.to), e.allin ? 'take' : 'go'); if (e.allin) sfx.allin(); else sfx.chip(); }
      else if (e.kind === 'blind') sfx.chip();
      else if (e.kind === 'timeout') say(e.seat, '⏱ Не встиг', '');
      else if (e.kind === 'collect' && !collected) {
        collected = true;
        betRects.forEach(b => flyChips(b.amt, b.r, '#pk-pot', 0, 18));
        sfxAt(sfx.chip, 350);
      } else if (e.kind === 'win') {
        const from = ($('#pk-pot').getBoundingClientRect().width ? $('#pk-pot') : $('#pk-board-cards')).getBoundingClientRect();
        (e.seats || [e.seat]).forEach(i => flyChips(Math.round(e.amount / (e.seats || [e.seat]).length), from, `.pk-seat[data-seat="${i}"] .sp-plate`, wonAt, 22));
        if (!collected && betRects.length) betRects.forEach(b => flyChips(b.amt, b.r, `.pk-seat[data-seat="${e.seat}"] .sp-plate`, 0, 18));
        const mine = (e.seats || [e.seat]).includes(v.seat);
        sfxAt(mine ? sfx.win : sfx.chip, wonAt + 300);
        if (!e.side) say(e.seat, e.fold ? 'Мій банк!' : (e.split ? 'Ділимо!' : 'Виграш!'), 'go', wonAt);
      }
      else if (e.kind === 'level') toast(`📈 Блайнди ростуть: ${fmt(e.sb)}/${fmt(e.bb)}`, 3500);
      else if (e.kind === 'out') toast(`💀 ${v.players[e.seat].name} вибуває — ${e.place}-е місце`, 3500);
      else if (e.kind === 'rebuy' && e.seat !== v.seat) toast(`💵 ${v.players[e.seat].name} докуповує фішки`);
      else if (e.kind === 'show' && e.vol) { say(e.seat, 'Дивіться!', 'ok'); sfx.flip(); if (e.seat === v.seat) toast('Ви показали карти всім' + (e.name ? ' — ' + e.name : '')); }
    }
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
    o.innerHTML = `<div class="wb-t">🏆 Переможець</div><div class="wb-n">${r.winners.map(i => nameOf(v, i)).join(', ')}</div>${r.winners.includes(v.seat) ? '<div class="wb-me">Це ви! 🎉</div>' : ''}`;
    document.documentElement.style.setProperty('--wb-h', (o.offsetTop + o.offsetHeight * 1.1 + 10) + 'px');
    const key = App.code + ':' + v.hand + ':' + w;
    if (App.winKey !== key) { App.winKey = key; setTimeout(() => { sfx.fanfare(); confetti(9000); }, 300); }
  }
  function renderEnd(v) {
    const m = $('#modal-phase');
    if (v.phase !== 'matchOver') { m.classList.add('hidden'); return; }
    const host = App.role === 'host', r = v.result || { rank: [], winners: [] }, tour = v.opts.mode === 'tour';
    m.querySelector('.modal').innerHTML = `<div class="big-msg"><span class="res-head">Гру завершено</span> · ${v.hand} ${E.plural(v.hand, 'роздача', 'роздачі', 'роздач')}</div>
      <table class="res-table"><tr><th></th><th>Гравець</th><th class="num">Фішки</th>${tour ? '' : '<th class="num">Докупки</th><th class="num">Виграш</th>'}<th class="num">Виграно роздач</th></tr>
      ${r.rank.map((i, k) => { const p = v.players[i]; return `<tr class="${r.winners.includes(i) ? 'win' : ''}"><td>${['🥇', '🥈', '🥉'][k] || k + 1 + '.'}</td><td>${nameOf(v, i)}${p.out ? ' 💀' : p.left ? ' 🚪' : ''}</td>
        <td class="num">${fmt(p.chips)}</td>${tour ? '' : `<td class="num">${p.rebuys || ''}</td><td class="num ${p.profit > 0 ? 'up' : p.profit < 0 ? 'down' : ''}">${sgn(p.profit)}</td>`}<td class="num">${p.stats.won}</td></tr>`; }).join('')}</table>
      <div class="row end-row"><button class="btn" data-open="score">Статистика</button>${host ? '<button class="btn primary" data-host="lobby">Нова гра</button>' : '<span class="muted">Чекаємо на хоста…</span>'}</div>`;
    m.classList.remove('hidden');
  }

  // ---------- вікна ----------
  const COMBOS = [
    [9, 'AS KS QS JS 10S', 'п’ять карт підряд однієї масті від десятки до туза'],
    [8, '9H 8H 7H 6H 5H', 'п’ять карт підряд однієї масті'],
    [7, 'QC QD QH QS 4D', 'чотири карти одного номіналу'],
    [6, 'KH KD KC 7S 7H', 'трійка + пара'],
    [5, '2D 6D 9D JD KD', 'п’ять карт однієї масті, не підряд'],
    [4, '9C 8D 7S 6H 5C', 'п’ять карт підряд, масті різні (туз може бути й найменшою: Т-2-3-4-5)'],
    [3, '8S 8H 8D KC 3S', 'три карти одного номіналу'],
    [2, 'JS JD 4C 4H AS', 'дві різні пари'],
    [1, '10H 10C AD 7S 3C', 'дві карти одного номіналу'],
    [0, 'AH JD 8S 6C 2H', 'нічого з переліченого — рахується найстарша карта'],
  ];
  function combosHTML(v) {
    const cur = v && v.hint && v.board && v.board.length >= 3 ? v.hint.cat : v && v.hint ? v.hint.cat : -1;
    return '<h2>Комбінації</h2><p class="muted small">Від найсильнішої до найслабшої. Рахуються п’ять найкращих карт із семи (дві ваші + п’ять на столі).</p>'
      + '<table class="rules-table pk-combos">' + COMBOS.map(([cat, cards, txt], k) => `<tr class="${cat === cur ? 'cur' : ''}"><td class="rk">${10 - k}</td>
        <td><b>${E.CAT[cat]}</b>${cat === cur ? ' <span class="st-gold">← у вас</span>' : ''}<div class="muted small">${txt}</div></td>
        <td class="pk-cc">${cards.split(' ').map((x, n) => cardHTML(codeCard(x, k * 10 + n), 'rcard')).join('')}</td></tr>`).join('') + '</table>';
  }
  function scoreHTML(v) {
    const P = v.players, tour = v.opts.mode === 'tour';
    const order = P.map((p, i) => i).sort((a, b) => tour ? ((P[a].out ? 1 : 0) - (P[b].out ? 1 : 0) || (P[a].out ? P[a].place - P[b].place : P[b].chips - P[a].chips)) : P[b].profit - P[a].profit);
    return `<h2>Рахунок · роздача ${v.hand}</h2><div class="pk-score-wrap"><table class="res-table pk-score"><tr><th>Гравець</th><th class="num">Фішки</th>${tour ? '<th class="num">Місце</th>' : '<th class="num">Виграш</th>'}
      <th class="num">Роздач</th><th class="num">Виграно</th><th class="num">Вскриттів</th><th class="num">Ва-банків</th><th class="num">Найбільший банк</th><th>Найкраща рука</th></tr>
      ${order.map(i => { const p = P[i], s = p.stats; return `<tr class="${i === v.seat ? 'me' : ''}"><td>${nameOf(v, i)}${p.out ? ' 💀' : p.left ? ' 🚪' : ''}</td><td class="num">${fmt(p.chips)}</td>
        ${tour ? `<td class="num">${p.out ? p.place + '-е' : '—'}</td>` : `<td class="num ${p.profit > 0 ? 'up' : p.profit < 0 ? 'down' : ''}">${sgn(p.profit)}${p.rebuys ? ` <span class="muted small">(${p.rebuys}× докуп)</span>` : ''}</td>`}
        <td class="num">${s.hands}</td><td class="num">${s.won}${s.hands ? ` <span class="muted small">${Math.round(s.won / s.hands * 100)}%</span>` : ''}</td><td class="num">${s.showdowns}</td><td class="num">${s.allins}</td>
        <td class="num">${s.biggest ? fmt(s.biggest) : ''}</td><td class="pk-best">${s.best ? `${esc(s.best.name)}<span>${s.best.cards.map(c => cardHTML(c, 'mini')).join('')}</span>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</table></div>
      <p class="muted small">Найкраща рука — з тих, що дійшли до вскриття.</p>`;
  }
  function rulesHTML() {
    const t = document.createElement('div');
    t.innerHTML = $('#rules-tpl').innerHTML;
    t.querySelectorAll('.rc').forEach((x, k) => { x.outerHTML = cardHTML(codeCard(x.dataset.c, k), 'rcard'); });
    return t.innerHTML;
  }
  function openInfo(kind) {
    App.infoKind = kind;
    const box = $('#modal-info'), m = box.querySelector('.modal');
    let html = '<button class="btn small close" data-close>✕</button>';
    const v = App.view;
    if (kind === 'rules') html += rulesHTML();
    else if (kind === 'combos') html += combosHTML(v);
    else if (kind === 'look') html += Look.lookHTML();
    else if (kind === 'leaders') html += v ? boardHTML(v, true) : '<p class="muted">Гра ще не почалась.</p>';
    else if (kind === 'score') html += v ? scoreHTML(v) : '<p class="muted">Гра ще не почалась.</p>';
    else if (kind === 'log' && v) {
      html += '<h2>Журнал</h2><div class="log">' + (v.feed || []).map(e => `<div>${feedHTML(e, v)}</div>`).join('') + '</div>';
    } else if (kind === 'menu') {
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-acct><b>👤 Акаунт: ${esc(Account.login || '—')}</b>Логін і PIN — один на всі ігри.</button>
        <button class="btn" data-open="score"><b>📊 Рахунок</b>Фішки, виграні роздачі, найкраща рука.</button>
        <button class="btn" data-open="combos"><b>🃏 Комбінації</b>Що старше: від роял-флешу до старшої карти.</button>
        <button class="btn" data-open="log"><b>📜 Журнал</b>Хто що ставив.</button>
        <button class="btn" data-open="rules"><b>Правила гри</b>Блайнди, ставки, ва-банк, вскриття.</button>
        <button class="btn" data-open="look"><b>Вигляд столу</b>Фон столу й сорочка карт — лише для вас.</button>
        ${App.role === 'host' && H.game && H.game.phase !== 'matchOver' ? '<button class="btn" data-host="finish"><b>Завершити гру</b>Підбити підсумки зараз.</button>' : ''}
        <button class="btn" data-leave><b>Вийти з кімнати</b>${App.role === 'host' ? 'Гра збережеться — можна продовжити.' : 'Можна повернутися з головного екрана.'}</button>
        <button class="btn" data-home><b>Інші ігри</b>Меню ігор.</button></div>`;
    } else if (kind === 'players' && App.role === 'host') {
      html += '<h2>Гравці</h2><div class="plist">' + H.seats.map((s, i) => [s, i]).sort((a, b) => (a[0].kind === 'bot') - (b[0].kind === 'bot') || (b[0].kind === 'host') - (a[0].kind === 'host') || a[1] - b[1]).map(([s, i]) => {
        const p = H.game && H.game.players[i];
        return `<div class="pl-row"><span>${s.kind === 'host' ? '👑' : s.kind === 'bot' ? '🤖' : s.kind === 'gone' ? '🚪' : '👤'} <b>${esc(s.name)}</b>
          <span class="muted small">${s.kind === 'human' ? (s.online ? 'онлайн' : 'офлайн') : s.kind === 'bot' ? 'бот' : s.kind === 'gone' ? 'вийшов' : 'хост (ви)'}${p ? ` · ${fmt(p.chips)} фішок${p.out ? ' · вибув' : ''}` : ''}</span></span>
          <span class="pl-btns">${s.kind !== 'host' && s.kind !== 'gone' ? `<button class="btn small danger" data-kick="${i}">Кікнути</button>` : ''}
          ${s.kind === 'human' ? `<button class="btn small" data-tohost="${i}" ${s.online ? '' : 'disabled'}>Передати хост</button>` : ''}</span></div>`;
      }).join('') + '</div>' + (H.specs.length ? `<p class="muted small">Дивляться: ${H.specs.map(x => esc(x.name)).join(', ')}</p>` : '')
        + (H.game && H.game.phase !== 'matchOver' ? `<div class="row"><button class="btn ${H.paused ? 'primary' : ''}" data-host="pause">${H.paused ? '▶ Продовжити гру' : '⏸ Пауза'}</button></div>` : '');
    } else return;
    m.innerHTML = html;
    m.classList.toggle('wide', ['rules', 'look', 'log', 'combos', 'score'].includes(kind));
    if (kind === 'look') Look.paintLookTiles(m);
    box.classList.remove('hidden');
  }
  function setLook(patch) {
    try { localStorage.setItem(Look.LS_LOOK, JSON.stringify({ ...Look.loadLook(), ...patch })); } catch (e) { /* */ }
    Look.applyLook();
    if (App.infoKind === 'look') openInfo('look');
  }

  function pkCmd(k, btn) {
    const v = App.view, can = v && v.can;
    if (!can) return;
    if (k === 'fold' && can.check && btn && !btn.dataset.sure) { btn.dataset.sure = '1'; btn.firstChild.textContent = 'Точно пас?'; toast('Можна безкоштовно сказати «Чек»'); return; }
    if (k === 'raise') { if (can.raise) act({ type: App.raiseTo >= can.maxTo ? 'allin' : 'raise', to: App.raiseTo }); return; }
    act({ type: k });
  }

  // =====================================================================
  //                                 ПОДІЇ
  // =====================================================================
  function init() {
    const live = Account.live('holdem');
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
    $('#l-parked').onclick = e => {
      const b = e.target.closest('[data-parked]');
      if (!b || App.role !== 'host') return;
      if (b.dataset.parked === 'go') hostParkedResume(); else { H.parked = null; hostChanged(); }
    };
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
      const b = e.target.closest('.seg button'); if (!b || App.role !== 'host') return;
      hostSetOpt(b.closest('.seg').dataset.opt, b.dataset.v);
    };
    setInterval(() => { if (App.role === 'client' && App.backup && App.hostLostAt && Date.now() - App.hostLostAt > 20000) clientFailover(); }, 2000);
    setInterval(() => {
      const g = H.game;
      if (App.role !== 'host' || !g || H.paused || H.moving) return;
      if (H.deadline && Date.now() > H.deadline + 2500 && g.phase === 'play') {
        H.turnKey = null; H.deadline = 0; clearTimeout(H.turnTimer);
        E.timeout(g);
        hostChanged();
      } else if ((g.phase === 'street' || g.phase === 'handOver') && !H.stepTimer) syncTimers();
    }, 1000);
    $('#btn-menu').onclick = () => openInfo('menu');
    // телефон: одна кнопка «Ще» замість ряду кнопок — вспливає список
    $('#btn-more').onclick = e => { e.stopPropagation(); $('#bar-pop').classList.toggle('hidden'); };
    document.addEventListener('click', e => { if (!e.target.closest('#btn-more')) $('#bar-pop').classList.add('hidden'); }, true);
    $('#btn-sound').onclick = () => { App.sound = !App.sound; localStorage.setItem('bridge.sound', App.sound ? '1' : '0'); if (App.sound) sfx.ding(); renderSoundBtn(); };
    $('#pk-ctl').onclick = e => {
      const p = e.target.closest('[data-pk]'); if (p && !p.disabled) { pkCmd(p.dataset.pk, p); return; }
      const pr = e.target.closest('[data-preset]'); if (pr && App.view) { const f = +pr.dataset.preset; setRaise(f ? presetTo(App.view, f) : App.view.can.minTo); return; }
      const st = e.target.closest('[data-step]'); if (st && App.view) { const bb = App.view.blinds.bb; setRaise(App.raiseTo + (+st.dataset.step) * bb); }
    };
    $('#pk-ctl').addEventListener('input', e => { if (e.target.id === 'pk-range') setRaise(+e.target.value); });
    let rz = 0;
    addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { if (App.view) renderGame(App.view); }); });
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]');
      if (o) { openInfo(o.dataset.open); return; }
      const h = e.target.closest('[data-host]');
      if (e.target.closest('[data-home]')) { leave(); location.href = 'index.html?menu'; return; }
      if (h && App.role === 'host' && h.dataset.host === 'lobby') { $('#modal-info').classList.add('hidden'); hostToLobby(); return; }
      if (h && App.role === 'host' && h.dataset.host === 'finish') { $('#modal-info').classList.add('hidden'); hostFinish(); return; }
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
      if (e.key === 'Escape') {
        const mi = $('#modal-info');
        if (!mi.classList.contains('hidden')) mi.classList.add('hidden'); else if (App.role) openInfo('menu');
        return;
      }
      const v = App.view;
      if (!v || e.ctrlKey || e.metaKey || e.altKey || /INPUT|TEXTAREA/.test((e.target && e.target.tagName) || '') || !$('#modal-info').classList.contains('hidden')) return;
      const can = v.can || {};
      if (!can.fold) return;
      if (e.code === 'KeyF') { e.preventDefault(); pkCmd('fold', document.querySelector('[data-pk="fold"]')); }
      else if (e.code === 'KeyC') { e.preventDefault(); pkCmd(can.check ? 'check' : 'call'); }
      else if (e.code === 'KeyR' && can.raise) { e.preventDefault(); pkCmd('raise'); }
      else if (e.code === 'KeyA' && can.allin) { e.preventDefault(); pkCmd('allin'); }
    });
    renderAll();
    const nm = cleanName(inName.value) || cleanName(Account.name);
    if (live && live.code && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (live.role === 'host' && h && h.code === live.code) hostResume(h, true);
      else if (live.role === 'client') clientJoin(live.code, nm || 'Гравець');
    } else if (room && nm && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (h && h.code === room) hostResume(h, true); else clientJoin(room, nm);
    }
  }

  window.PokerDebug = { App, H, E, act, hostTransfer, clientFailover, hostResume, clientJoin, hostCreate, hostAddBot, hostStart, hostChanged, hostKick, hostStep, hostToLobby, hostFinish, hostTogglePause, hostSetOpt, openInfo, leave, renderGame };
  init();
})();

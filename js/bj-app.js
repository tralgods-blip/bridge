/* «Блек Джек» — інтерфейс + хост/гравець. Як і в «Бріджі» та «Брехуні»: хост тримає справжню гру (BJEngine) у своєму браузері,
 * веде ботів і таймери, кожному надсилає лише його view. Мережа — js/net.js (свій префікс кімнат), вигляд столу — js/look.js. */
(function () {
  'use strict';
  const E = window.BJEngine, Bot = window.BJBot, Net = window.Net, Look = window.Look;
  const $ = s => document.querySelector(s);

  const LS_HOST = 'bj.host.v1', LS_CLIENT = 'bj.client.v1', LS_NAME = 'bridge.name', LS_OPTS = 'bj.opts.v1';
  const BOT_NAMES = ['Остап', 'Марта', 'Тарас', 'Ліна', 'Богдан', 'Ярина', 'Назар', 'Олеся', 'Степан', 'Зоряна'];
  const NICK_COLORS = ['#7fd3ff', '#ffd166', '#c39bff', '#7ef29d', '#ff9ff3', '#ffb86b', '#6ee7e7', '#d4f07a', '#a0c4ff', '#f7a6c8'];
  const DEALER_STEP_MS = 950, SETTLE_MS = 5200, STAGGER = 190, FLY_MS = 430;
  const BET_CHIPS = [10, 25, 100, 500, 1000];

  const App = { role: null, code: null, lobby: null, view: null, client: null, netState: '', draft: 0, pendingBet: 0, lastBet: 0,
    cardAnim: new Map(), hidden: new Set(), flipAt: new Map(), queueEnd: 0, settleAt: 0 };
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
  const nameOf = (v, i) => i < 0 ? '<b>Дилер</b>' : nickSpan(v, i, esc(v.players[i] ? v.players[i].name : '?'));

  // ---------- карти й фішки ----------
  function cardEl(c, extra) {
    const d = document.createElement('div');
    if (c.hidden) { d.className = 'back' + (extra ? ' ' + extra : ''); d.dataset.cid = c.id; return d; }
    const face = 'JQKA'.includes(c.r), red = c.s === 'H' || c.s === 'D', lbl = E.RANK_LABEL[c.r] || c.r, sym = E.SUIT_SYM[c.s];
    d.className = 'card' + (red ? ' red' : '') + (face ? ' pic' : '') + (extra ? ' ' + extra : '');
    d.innerHTML = (face ? `<img class="c-img" src="img/cards/${c.r}${c.s}.png" alt="" draggable="false">` : `<span class="c-mid">${sym}</span>`)
      + (!face || c.r === 'A' ? `<span class="c-tl">${lbl}<br>${sym}</span><span class="c-br">${lbl}<br>${sym}</span>` : '');
    d.dataset.cid = c.id;
    return d;
  }
  const cardHTML = (c, extra, style) => { const el = cardEl(c, extra); if (style) el.setAttribute('style', style); return el.outerHTML; };
  const CHIP_CLS = { 1: 'c1', 5: 'c5', 10: 'c10', 25: 'c25', 100: 'c100', 500: 'c500', 1000: 'c1k' };
  const chipHTML = (d, attrs) => `<i class="cchip ${CHIP_CLS[d]}" data-v="${d >= 1000 ? d / 1000 + 'K' : d}" ${attrs || ''}></i>`;
  function stackHTML(amount, cls, style) {
    const st = E.chipStack(amount, 10);
    return `<span class="stack ${cls || ''}" style="--h:${Math.max(0, st.length - 1)};${style || ''}">${st.map((d, k) => chipHTML(d, `style="--k:${k}"`)).join('')}</span>`;
  }
  const valText = cards => { const v = E.handValue(cards); return v.soft && v.total < 21 ? `${v.total - 10}/${v.total}` : String(v.total); };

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
    win() { if (!App.sound) return; [[659.3, 0], [880, .1], [1046.5, .2]].forEach(([f, d]) => tone(f, d, .35, 'triangle', .25)); },
    bj() { if (!App.sound) return; [[523.3, 0], [659.3, .1], [784, .2], [1046.5, .3], [1318.5, .42]].forEach(([f, d]) => { tone(f, d, .4, 'triangle', .28); tone(f, d, .4, 'square', .03); }); },
    lose() { if (!App.sound) return; tone(311, 0, .25, 'sawtooth', .08); tone(233, .2, .45, 'sawtooth', .08); },
    bust() { if (!App.sound) return; noise(0, .35, 1.6, 300, .6); tone(110, 0, .35, 'sine', .4); },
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
  // вийшли й знову відкрили кімнату («Відкрити кімнату» на головному екрані) — у лобі; незакінчена гра відкладається (H.parked):
  // з лобі можна «Повернутися до гри» або почати нову (наприклад, з друзями замість ботів).
  // keep — F5 посеред гри або підхоплення гри після відключення хоста: одразу туди, де були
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
    H.game = saved.game && saved.game.phase !== 'matchOver' ? saved.game : null;   // закінчена гра — у лобі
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
      // той самий акаунт з іншого пристрою (комп'ютер + телефон) — дзеркало свого місця, нікого не вибиваємо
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
        // за стіл можна сісти й посеред гри — з наступної роздачі, з повним стартовим запасом фішок
        if (H.game.phase !== 'matchOver' && H.seats.length < E.MAX_PLAYERS && !H.specs.some(x => x.token === token)) {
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
          toast(`${name} дивиться гру — стіл повний`, 4000);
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
    if (M().promote(i)) { hostChanged(); return; }   // лишився інший пристрій цього гравця
    const s = H.seats[i];
    s.conn = null; s.online = false;
    if (!H.game) { H.seats.splice(i, 1); toast(`${s.name} вийшов`); }
    else toast(`${s.name} відключився — поки його нема, пропускає ставки, а руку за нього дограє бот`, 4500);
    hostChanged();
  }

  function hostAct(i, a) {
    if (!H.game || H.moving) return;
    const tell = m => { if (H.seats[i] && H.seats[i].kind === 'host') toast(m); else send(H.seats[i] && H.seats[i].conn, { t: 'err', msg: m }); };
    if (H.paused) { tell('Гра на паузі'); return; }
    const err = E.act(H.game, i, a);
    if (err) { tell(err); return; }
    hostChanged();
  }

  // за кого ходить бот: боти; люди офлайн — пропускають ставки, а почату руку за них дограє бот
  const autoSeat = i => { const s = H.seats[i]; return s && (s.kind === 'bot' || (s.kind === 'human' && !s.online)); };
  const dealWait = () => Math.max(0, (H.dealEnd || 0) - Date.now());
  function scheduleBot() {
    clearTimeout(H.botTimer);
    H.botTimer = null;
    const g = H.game;
    if (!g || H.paused || H.moving) return;
    let i = -1, delay = 0;
    if (g.phase === 'bet') {
      const k = E.bettors(g).find(x => g.players[x].bet == null && autoSeat(x));
      if (k == null) return;
      i = k;
      delay = H.seats[i].kind === 'human' ? 6000 : 450 + Math.random() * 700;
    } else if (g.phase === 'play' && autoSeat(g.turn)) {
      i = g.turn;
      delay = 800 + Math.random() * 900 + (H.seats[i].kind === 'human' ? 3000 : 0) + dealWait();
    } else return;
    H.botTimer = setTimeout(() => {
      const g2 = H.game;
      if (!g2 || H.paused || H.moving || !autoSeat(i)) return;
      if (g2.phase === 'bet') {
        if (g2.players[i].bet != null) return;
        E.act(g2, i, { type: 'bet', amount: H.seats[i].kind === 'human' ? 0 : Bot.bet(E.view(g2, i)) });
      } else if (g2.phase === 'play' && g2.turn === i) {
        const a = Bot.decide(E.view(g2, i));
        if (!a || E.act(g2, i, a)) E.timeoutTurn(g2);
      } else return;
      hostChanged();
    }, delay);
  }
  // запам'ятати, коли закінчиться анімація роздачі — щоб боти й дилер не поспішали поперед карт
  function trackDeal() {
    const g = H.game;
    if (!g) return;
    for (let k = g.feed.length - 1; k >= 0; k--) {
      const e = g.feed[k];
      if (e.seq <= (H.dealSeq || 0)) break;
      if (e.kind === 'deal') { H.dealEnd = Date.now() + e.n * STAGGER + FLY_MS + 300; break; }
    }
    H.dealSeq = g.seq;
  }
  // таймери: 30 с на ставки й на кожне рішення; дилер бере по карті; пауза на підсумок
  function syncTimers() {
    const g = H.game;
    if (!g) { clearTimeout(H.turnTimer); clearTimeout(H.stepTimer); H.stepTimer = null; H.turnKey = null; H.deadline = 0; return; }
    const key = g.phase === 'bet' ? 'b' + g.round + ':' + g.betNo : g.phase === 'play' ? 'p' + g.round + ':' + g.turnNo : null;
    if (!key) { clearTimeout(H.turnTimer); H.turnKey = null; H.deadline = 0; }
    else if (!H.paused && key !== H.turnKey) {
      H.turnKey = key;
      const ms = H.resumeLeft || ((g.phase === 'bet' ? E.BET_MS : E.TURN_MS) + dealWait());
      H.resumeLeft = null;
      H.deadline = Date.now() + ms;
      clearTimeout(H.turnTimer);
      H.turnTimer = setTimeout(() => {
        const g2 = H.game;
        if (!g2 || H.turnKey !== key || H.moving || H.paused) return;
        if (g2.phase === 'bet') E.timeoutBets(g2); else if (g2.phase === 'play') E.timeoutTurn(g2);
        hostChanged();
      }, ms);
    }
    if ((g.phase === 'dealer' || g.phase === 'settle') && !H.stepTimer && !H.paused && !H.moving) {
      H.stepTimer = setTimeout(hostStep, (g.phase === 'dealer' ? DEALER_STEP_MS : SETTLE_MS) + dealWait());
    }
  }
  function hostStep() {
    H.stepTimer = null;
    const g = H.game;
    if (!g || H.paused || H.moving) return;
    if (g.phase === 'dealer') E.dealerStep(g);
    else if (g.phase === 'settle') E.proceed(g);
    else return;
    hostChanged();
  }

  function hostSave() { RoomTime.touch('bj', App.code, !!H.game); try { const st = hostState(); localStorage.setItem(LS_HOST, JSON.stringify(st)); RoomSync.push('bj', App.code, 'host', st); } catch (e) { /* */ } }
  function lobbyPayload() {
    const pk = H.parked && H.parked.game;
    return { code: App.code, opts: H.opts, seats: H.seats.map(s => ({ name: s.name, kind: s.kind, online: s.kind !== 'human' || !!s.online })),
      parked: pk ? { round: pk.round, names: pk.players.filter(p => !p.out && !p.left).map(p => p.name) } : null };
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

  // ---------- запасна копія гри й передача хоста (як у «Бріджі» й «Брехуні») ----------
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
    RoomSync.push('bj', code, 'client', { name }, { now: true, demote: true });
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
    const need = E.minPlayers(H.opts);
    if (H.seats.length < need) { toast(need > 1 ? 'Дилер «по черзі» — потрібно щонайменше 2 гравці' : 'Потрібен хоча б один гравець'); return; }
    H.specs.forEach(x => { if (H.seats.length < E.MAX_PLAYERS) H.seats.push({ token: x.token, name: uniqName(x.name), kind: 'human', conn: x.conn, online: true, login: x.login }); });
    H.specs = [];
    H.parked = null;
    H.game = E.newMatch(H.seats.map(s => ({ name: s.name, isBot: s.kind === 'bot' })), H.opts);
    H.dealSeq = H.game.seq;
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
    RoomSync.push('bj', code, 'client', { name }, { now: true });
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
    else if (d.t === 'view') { RoomTime.touch('bj', App.code, true); setView(d.v); renderAll(); }
    else if (d.t === 'err') { toast(d.msg, 4000); App.pendingBet = 0; if (d.fatal) leave(); else if (App.view) renderGame(App.view); }
    else if (d.t === 'kicked') { toast('Хост прибрав вас з гри', 4000); localStorage.removeItem(LS_CLIENT); leave(); }
    else if (d.t === 'take-host' && d.state) hostTakeover(d.state);
    else if (d.t === 'host-moving') toast(`Хоста передано: ${d.name}. Перепідключення…`, 4000);
    else if (d.t === 'backup') App.backup = d.state ? { state: d.state, ts: Date.now() } : null;
  }

  function act(a) {
    if (App.role === 'host') hostAct(meIdx(), a);
    else if (App.client && !App.client.send({ t: 'act', a })) { toast('Немає зв’язку з хостом'); App.pendingBet = 0; }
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
    const prev = App.view;
    App.view = v;
    App.deadline = v && v.turnLeft != null && !v.paused ? Date.now() + v.turnLeft : 0;
    const me = v && v.seat >= 0 ? v.players[v.seat] : null;
    // чернетка ставки живе лише поки можна ставити
    if (!v || !v.can || !v.can.bet || (prev && prev.round !== v.round)) App.draft = 0;
    if (me && me.bet != null) App.pendingBet = 0;
    if (v && v.seat >= 0 && v.phase === 'play' && v.turn === v.seat) {
      const key = v.round + ':' + v.turnNo;
      if (App.dingKey !== key) { App.dingKey = key; sfx.ding(); }
    }
    keepAwake(true);
  }

  // =====================================================================
  //                              МАЛЮВАННЯ
  // =====================================================================
  function renderAll() {
    Account.live('blackjack', App.role && App.code ? { role: App.role, code: App.code } : null);
    renderSoundBtn();
    if (!App.view) {
      $('#modal-phase').classList.add('hidden');
      renderWinner(null);
      document.querySelectorAll('.chip-fly, .bj-bubble, .net-float, #confetti').forEach(x => x.remove());
      App.winKey = null; App.seenSeq = 0; App.animReady = false;
      unhold();
      App.cardAnim.clear(); App.hidden.clear(); App.flipAt.clear(); App.queueEnd = 0; App.settleAt = 0;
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
    const h0 = loadJSON(LS_HOST), c = loadJSON(LS_CLIENT), h = (h0 && RoomSync.fresher('bj', h0.code, h0.ts)) || h0;
    const showC = c && c.code && (!h || h.code !== c.code) && !RoomSync.hasHost('bj', c.code);
    const rows = [];
    if (h && h.code) rows.push({ ts: h.ts || 0, text: `<b>Відкрити кімнату</b> ${esc(h.code)}${(h.game && h.game.phase !== 'matchOver') || h.parked ? ` <span class="muted">(є незакінчена гра)</span>` : ''}` + RoomTime.html('bj', h.code, h.ts || 0), go: () => { if (!Account.ok) return Account.open(() => hostResume(h)); hostResume(h); }, del: () => { localStorage.removeItem(LS_HOST); RoomSync.drop('bj', h.code); } });
    if (showC) rows.push({ ts: c.ts || 0, text: `<b>Повернутися</b> в кімнату ${esc(c.code)}` + RoomTime.html('bj', c.code, c.ts || 0), go: () => { const j = () => clientJoin(c.code, cleanName($('#in-name').value) || c.name); if (!Account.ok) return Account.open(j); j(); }, del: () => { localStorage.removeItem(LS_CLIENT); RoomSync.drop('bj', c.code); } });
    rows.push(...RoomSync.rows('bj', [h && h.code, showC && c.code].filter(Boolean), {
      host: st => { if (!Account.ok) return Account.open(() => hostResume(st)); hostResume(st); },
      client: (code, nm) => { const j = () => clientJoin(code, cleanName($('#in-name').value) || nm || cleanName(Account.name) || 'Гравець'); if (!Account.ok) return Account.open(j); j(); },
    }));
    if (!App.syncAt || Date.now() - App.syncAt > 15000) { App.syncAt = Date.now(); RoomSync.pull('bj', () => {
      RoomSync.reconcile('bj', [h0 && h0.code && { code: h0.code, role: 'host', data: h0 }, c && c.code && { code: c.code, role: 'client', data: { name: c.name } }], code => {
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
    const need = E.minPlayers(o);
    const endTxt = E.END_ROUNDS[o.end] ? `${E.END_ROUNDS[o.end]} роздач — перемагає найбагатший` : o.end === 'bust' ? 'граємо, поки фішки не лишаться в одного' : 'без кінця — хост завершує гру через меню ☰';
    $('#l-note').innerHTML = `Проти бота-дилера · ${endTxt} · у кожного ${fmt(o.chips)} фішок, мінімальна ставка ${E.MIN_BET}.`
      + (seats.length < need ? ` <b class="red">Потрібно щонайменше ${need} гравці.</b>` : '');
    $('#btn-start').disabled = seats.length < need;
    const pk = L && L.parked, pb = $('#l-parked');
    pb.classList.toggle('hidden', !pk);
    if (pk) pb.innerHTML = `<div><b>Незакінчена гра</b> — роздача ${pk.round}, за столом: ${pk.names.map(esc).join(', ')}</div>`
      + (host ? `<div class="row"><button class="btn primary" data-parked="go">▶ Повернутися до гри</button><button class="btn small" data-parked="drop" title="Забути цю гру">✕ Забути</button></div>
        <div class="muted small">Або налаштуйте нову гру нижче й натисніть «Почати гру» — незакінчена тоді зникне.</div>`
        : '<div class="muted small">Хост може повернутися до неї або почати нову.</div>');
  }
  // повернутися до відкладеної гри: місця з тієї гри; хто зараз у лобі — займає своє місце або сідає за стіл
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
      else if (H.seats.length < E.MAX_PLAYERS) { const nm = uniqName(s.name); H.seats.push({ ...s, name: nm }); E.addPlayer(H.game, nm); }
      else H.specs.push({ token: s.token, name: s.name, conn: s.conn, login: s.login });
    });
    H.dealSeq = H.game.seq;
    hostChanged();
  }

  const MYTURN = '<span class="myturn">Ваш хід</span>';
  const roundText = v => `Роздача ${v.round}${E.END_ROUNDS[v.opts.end] ? ' з ' + E.END_ROUNDS[v.opts.end] : ''}`;
  function statusText(v) {
    const me = v.seat >= 0 ? v.players[v.seat] : null, can = v.can || {};
    if (v.phase === 'matchOver') return 'Гру завершено';
    if (v.paused) return '⏸ <b>Гра на паузі</b> <span class="st-sub">' + (App.role === 'host' ? '— продовжити: «Гравці» → ▶ Продовжити гру' : '— чекаємо, поки хост продовжить') + '</span>';
    if (v.phase === 'bet') {
      if (can.bet) return `<b class="st-gold">Ваша ставка</b> <span class="st-sub">виберіть фішки й натисніть «Поставити»</span>`;
      if (me && v.seat === v.dealerSeat) return '🏦 <b>Ви банкуєте цю роздачу</b> <span class="st-sub">інші ставлять проти ваших фішок</span>';
      const wait = v.bettors.filter(i => v.players[i].bet == null);
      return wait.length ? `Ставки… <span class="st-sub">чекаємо: ${wait.map(i => nameOf(v, i)).join(', ')}</span>` : 'Роздаємо карти…';
    }
    if (v.phase === 'play') {
      if (v.turn === v.seat) {
        const p = v.players[v.seat], h = p.hands[v.hand];
        return `${MYTURN} <span class="st-sub">${p.hands.length > 1 ? `рука ${v.hand + 1} з ${p.hands.length} · ` : ''}у вас ${h ? valText(h.cards) : ''} — брати ще?</span>`;
      }
      return `Ходить ${nameOf(v, v.turn)}…`;
    }
    if (v.phase === 'dealer') return 'Дилер добирає карти…';
    if (v.phase === 'settle') {
      if (me && (me.hands.length || v.seat === v.dealerSeat)) {
        const n = me.net;
        return n > 0 ? `<span class="st-good">Виграш ${sgn(n)}</span>` : n < 0 ? `<span class="st-bad">Програш ${sgn(n)}</span>` : 'Нічия — ставка повертається';
      }
      return 'Підсумок роздачі';
    }
    return '';
  }

  // порядок місць: ліворуч від дилера → праворуч; я — посередині
  function spotOrder(v) {
    const base = v.players.map((p, i) => i).filter(i => i !== v.dealerSeat);
    const me = base.indexOf(v.seat), n = base.length;
    if (me < 0) return base;
    const sh = ((me - Math.floor(n / 2)) % n + n) % n;
    return base.slice(sh).concat(base.slice(0, sh));
  }

  function renderGame(v) {
    renderWinner(v);
    const feed = v.feed || [], prevSeq = App.seenSeq || 0;
    const fresh = App.animReady ? feed.filter(e => e.seq > prevSeq) : [];
    App.seenSeq = v.seq;
    // коли що закінчиться: карти летять по черзі, підсумок — після останньої
    const now = performance.now();
    let tail = Math.max(now, App.queueEnd || 0);
    fresh.forEach(e => {
      if (e.kind === 'deal') tail += e.n * STAGGER + FLY_MS;
      else if (e.kind === 'hit' || e.kind === 'double' || e.kind === 'dhit') tail += STAGGER;
      else if (e.kind === 'split') tail += 2 * STAGGER;
      e._at = tail;
    });
    if (v.phase === 'bet') App.settleAt = 0;
    if (fresh.some(e => e.kind === 'settle')) App.settleAt = tail + 300;

    $('#g-code').textContent = App.code;
    $('#g-round').textContent = roundText(v) + ` · ${v.players.filter(p => !p.out && !p.left).length} за столом`;
    renderDealer(v);
    renderShoe(v);
    renderSpots(v);
    // я вибув (фішки скінчились) — темна віньєтка по краях, коли відіграє підсумок
    { const mp = v.seat >= 0 ? v.players[v.seat] : null, out = !!mp && mp.out && v.phase !== 'matchOver';
      clearTimeout(App.outT);
      if (!out) document.body.classList.remove('bj-out');
      else if (!document.body.classList.contains('bj-out')) {
        const w = v.phase === 'settle' && App.settleAt ? Math.max(0, App.settleAt - performance.now() + 1400) : 0;
        if (w) App.outT = setTimeout(() => document.body.classList.add('bj-out'), w); else document.body.classList.add('bj-out');
      } }
    $('#status').innerHTML = statusText(v);
    $('#bj-board').innerHTML = boardHTML(v);
    renderMe(v);
    hold('#status'); hold('#bj-ctl');
    tickTimer();
    renderEnd(v);
    animateCards();
    if (fresh.length && fresh.length < 60 && !document.hidden) effects(fresh, v);
    App.animReady = true;
  }

  function renderDealer(v) {
    const d = v.dealer, bank = v.dealerSeat >= 0 ? v.players[v.dealerSeat] : null;
    const name = bank ? `🏦 ${nameOf(v, v.dealerSeat)} <span class="d-bank">банкує · ${fmt(bank.chips)}</span>` : '🎩 Дилер';
    const vis = d.cards.filter(c => !c.hidden);
    const val = !d.cards.length ? '' : d.revealed ? valText(d.cards) : vis.length ? `${valText(vis)} + ?` : '';
    const tot = d.revealed ? E.handValue(d.cards).total : 0;
    $('#bj-dealer').innerHTML = `<div class="d-name">${name}</div>
      <div class="d-cards" style="--N:${Math.max(1, d.cards.length)}">${d.cards.map((c, n) => cardHTML(c, '', `--n:${n}`)).join('')}</div>
      <div class="d-val ${val ? '' : 'hidden'} ${tot > 21 ? 'bust' : ''}">${val}</div>`;
  }
  function renderShoe(v) {
    const left = v.shoeLeft || 0, frac = left / (E.DECKS * 52);
    $('#bj-shoe').innerHTML = `<div class="shoe" title="У шузі ${left} карт (${E.DECKS} колод)">
      <div class="sh-stack" style="--f:${frac.toFixed(2)}">${'<div class="back"></div>'.repeat(3)}</div><div class="sh-body"></div>
      <div class="sh-n">${left}</div></div>`;
  }

  function renderSpots(v) {
    const box = $('#bj-spots'), order = spotOrder(v);
    const W = box.clientWidth || innerWidth;
    const now = performance.now(), d = v.phase === 'settle' && App.settleAt ? Math.max(0, Math.round(App.settleAt - now)) : 0;
    const row = (list, maxW, maxCw, A) => {
      const n = Math.max(1, list.length), spw = Math.min(maxW, Math.floor((W - (n - 1) * 5) / n));
      const cw = Math.max(24, Math.min(maxCw, Math.round(spw * 0.42)));
      return list.map((i, k) => { const x = n > 1 ? (k - (n - 1) / 2) / ((n - 1) / 2) : 0; return spotHTML(v, i, Math.round(-A * x * x), cw, d, spw); }).join('');
    };
    // телефон: я — крупно посередині внизу, суперники маленькі, стовпчиками по краях від мене
    const two = W < 600 && v.seat >= 0 && order.length >= 2 && order.includes(v.seat);
    box.classList.toggle('two', two);
    if (two) {
      const k = order.indexOf(v.seat), others = order.slice(k + 1).concat(order.slice(0, k));   // по колу від мене
      const nr = Math.ceil(others.length / 2), sw = Math.min(92, Math.floor(W * 0.235));
      const col = list => list.map(i => spotHTML(v, i, 0, 26, d, sw)).join('');
      const meW = Math.max(120, W - 2 * sw - 16);
      box.style.setProperty('--sw', sw + 'px');
      box.innerHTML = `<div class="col-o">${col(others.slice(nr).reverse())}</div>`
        + `<div class="row-me">${row([v.seat], Math.min(240, meW), 58, 0)}</div>`
        + `<div class="col-o">${col(others.slice(0, nr))}</div>`;
    }
    else box.innerHTML = row(order, 190, 64, Math.min(70, W * 0.06));
  }
  const RES = { win: ['ВИГРАШ', 'good'], bj: ['БЛЕК ДЖЕК', 'gold'], push: ['НІЧИЯ', 'gray'], lose: ['ПРОГРАШ', 'bad'], bust: ['ПЕРЕБІР', 'bad'], surrender: ['ЗДАВСЯ', 'gray'] };
  function spotHTML(v, i, dy, cw, d, spw) {
    const p = v.players[i], me = i === v.seat, turn = v.phase === 'play' && v.turn === i;
    const seat = v.seats && v.seats[i], off = seat && !seat.online && seat.kind !== 'bot';
    const nh = p.hands.length, hcw = nh >= 3 ? Math.round(cw * 0.6) : nh === 2 ? Math.round(cw * 0.78) : cw;
    let hands;
    if (nh) hands = p.hands.map((h, k) => handHTML(v, i, h, k, d)).join('');
    else {
      let amt = p.bet > 0 ? p.bet : 0, draft = false;
      if (me && !amt && (App.pendingBet || (v.can && v.can.bet && App.draft))) { amt = App.pendingBet || App.draft; draft = !App.pendingBet; }
      const open = me && v.can && v.can.bet;
      const sit = v.phase === 'bet' && p.bet === 0;
      hands = `<div class="sp-hand" data-h="0"><div class="hc-cards" style="--N:1"></div>
        <div class="sp-bet${open ? ' open' : ''}${draft ? ' draft' : ''}">${amt ? stackHTML(amt) + `<span class="amt">${fmt(amt)}</span>` : sit ? '<span class="sit">пропускає</span>' : ''}</div></div>`;
    }
    const net = v.phase === 'settle' && nh ? p.net : null;
    const cls = ['spot', me ? 'me' : '', turn ? 'turn' : '', p.out ? 'out' : '', p.left ? 'left' : '', off ? 'off' : ''].filter(Boolean).join(' ');
    return `<div class="${cls}" data-seat="${i}" style="--dy:${dy}px; --cw:${hcw}px; --spw:${spw}px; --chw:${Math.max(15, Math.min(30, Math.round(cw * 0.48)))}px">
      <div class="sp-hands">${hands}</div>
      <div class="sp-plate">${turn ? '<span class="o-tm"></span>' : ''}<span class="nm" ${me ? '' : `style="color:${NICK_COLORS[i % NICK_COLORS.length]}"`}>${p.isBot ? '🤖 ' : ''}${p.out ? '💀 ' : ''}${esc(p.name)}</span>
        <span class="ch">${chipHTML(100, 'style="--chw:13px"')} ${fmt(p.chips)}</span>
        ${off ? '<span class="badge">офлайн</span>' : ''}${net != null && net !== 0 ? `<span class="sp-net ${net > 0 ? 'up' : 'down'}" style="--d:${d + 700}ms">${sgn(net)}</span>` : ''}</div>
    </div>`;
  }
  function handHTML(v, i, h, k, d) {
    const act = v.phase === 'play' && v.turn === i && v.hand === k && v.players[i].hands.length > 1;
    const tot = E.handValue(h.cards).total, bj = E.isBJ(h), settle = v.phase === 'settle' && h.res;
    const valCls = tot > 21 ? 'bust' : bj ? 'bj' : tot === 21 ? 'n21' : '';
    let bet;
    if (settle) {
      const r = h.res;
      if (r === 'lose' || r === 'bust') bet = stackHTML(h.bet, 'lost', `--d:${d}ms`);
      else if (r === 'surrender') bet = stackHTML(h.bet + h.net);
      else if (r === 'win' || r === 'bj') bet = stackHTML(h.bet) + stackHTML(h.net, 'paid', `--d:${d + 550}ms`);
      else bet = stackHTML(h.bet);
    } else bet = stackHTML(h.bet);
    const tag = settle ? `<span class="sp-res ${RES[h.res][1]}" style="--d:${d}ms">${RES[h.res][0]}${h.net ? ' ' + sgn(h.net) : ''}${h.cut ? '*' : ''}</span>`
      : tot > 21 ? '<span class="sp-res bad">ПЕРЕБІР</span>' : h.res === 'surrender' ? '<span class="sp-res gray">ЗДАВСЯ</span>' : bj ? '<span class="sp-res gold">БЛЕК ДЖЕК</span>' : '';
    return `<div class="sp-hand${act ? ' act' : ''}" data-h="${k}">
      <div class="hc-cards" style="--N:${h.cards.length}">${h.cards.map((c, n) => cardHTML(c, '', `--n:${n}`)).join('')}
        <span class="val ${valCls}">${bj ? 'BJ' : valText(h.cards)}</span>${h.doubled ? '<span class="x2">×2</span>' : ''}</div>
      ${tag}
      <div class="sp-bet">${bet}<span class="amt${settle && (h.res === 'lose' || h.res === 'bust') ? ' lost' : ''}" style="--d:${d}ms">${fmt(settle && h.res === 'surrender' ? h.bet + h.net : h.bet)}</span></div></div>`;
  }

  function boardHTML(v, big) {
    const P = v.players, order = P.map((p, i) => i).sort((a, b) => P[b].chips - P[a].chips || a - b);
    const medal = k => ['🥇', '🥈', '🥉'][k] || (k + 1) + '.';
    return `<div class="lb-h">🏆 Лідери <span class="muted small">${v.phase === 'matchOver' ? 'підсумок' : roundText(v)}</span></div>
      <table class="lb">${order.map((i, k) => {
        const p = P[i], last = (v.phase === 'settle' && (p.hands.length || i === v.dealerSeat)) ? p.net : null;
        const diff = p.chips - v.opts.chips;
        return `<tr class="${i === v.seat ? 'me' : ''}${p.out || p.left ? ' gone' : ''}"><td class="lb-m">${medal(k)}</td>
          <td class="lb-n">${i === v.dealerSeat ? '🏦 ' : ''}${p.out ? '💀 ' : p.left ? '🚪 ' : ''}${nameOf(v, i)}</td>
          <td class="lb-c">${fmt(p.chips)}</td>
          ${big ? `<td class="lb-d ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${sgn(diff)}</td>` : `<td class="lb-d ${last > 0 ? 'up' : last < 0 ? 'down' : ''}">${last ? sgn(last) : ''}</td>`}</tr>`;
      }).join('')}</table>`;
  }


  // місце під статус і кнопки лише росте (не зменшується) — стіл не стрибає, коли змінюються кнопки (ставка ↔ хід ↔ нічого)
  const held = {};
  function hold(sel) {
    const el = document.querySelector(sel);
    if (!el || !el.offsetParent) return;
    const h = el.offsetHeight;
    if (h > (held[sel] || 0)) { held[sel] = h; el.style.minHeight = h + 'px'; }
  }
  function unhold() { Object.keys(held).forEach(k => { delete held[k]; const el = document.querySelector(k); if (el) el.style.minHeight = ''; }); }
  addEventListener('resize', unhold);

  function renderMe(v) {
    const p = v.seat >= 0 ? v.players[v.seat] : null, can = v.can || {}, box = $('#bj-ctl');
    $('#me').classList.toggle('turn', !!(can.hit || can.bet));
    if (!p) { $('#me-line').innerHTML = '<span>👁 Ви дивитесь гру</span>'; box.innerHTML = ''; return; }
    $('#me-line').innerHTML = `<span class="me-nick">${esc(p.name)}</span><span class="me-chips">${chipHTML(100, 'style="--chw:16px"')} <b>${fmt(p.chips)}</b></span>`
      + (v.seat === v.dealerSeat ? '<span>🏦 банкуєте</span>' : '');
    if (p.out) { box.innerHTML = '<div class="spect">💀 Фішки скінчились — дивіться, хто переможе</div>'; return; }
    if (v.phase === 'matchOver') { box.innerHTML = ''; return; }
    if (can.bet) {
      const left = p.chips - App.draft;
      box.innerHTML = `<div class="bet-chips">${BET_CHIPS.filter(c => c <= Math.max(p.chips, 100)).map(c => `<button class="chip-btn" data-chip="${c}" ${c > left ? 'disabled' : ''} title="+${c}">${chipHTML(c)}</button>`).join('')}</div>
        <div class="bet-btns">
          <button class="btn" data-bet="clear" ${App.draft ? '' : 'disabled'}>Скинути</button>
          <button class="btn" data-bet="x2" ${App.draft && App.draft * 2 <= p.chips ? '' : 'disabled'}>×2</button>
          <button class="btn" data-bet="repeat" ${App.lastBet && App.lastBet <= p.chips && App.lastBet !== App.draft ? '' : 'disabled'}>Як минулого разу${App.lastBet ? ' · ' + fmt(App.lastBet) : ''}</button>
          <button class="btn" data-bet="all">Усе</button>
          <button class="btn" data-bet="skip">Пропустити</button>
          <button class="btn primary" data-bet="place" ${App.draft >= E.MIN_BET ? '' : 'disabled'}>Поставити${App.draft ? ' ' + fmt(App.draft) : ''}</button>
        </div>`;
      return;
    }
    if (can.hit) {
      const b = (k, t, cls, key, on) => `<button class="btn ${cls}" data-play="${k}" ${on ? '' : 'disabled'}>${t}<kbd>${key}</kbd></button>`;
      box.innerHTML = `<div class="play-btns">${b('hit', 'Взяти', 'go', 'H', true)}${b('stand', 'Досить', 'stand', 'S', true)}${b('double', 'Подвоїти', 'dbl', 'D', can.double)}${b('split', 'Розділити', 'spl', 'P', can.split)}${b('surrender', 'Здатися', 'sur', 'R', can.surrender)}</div>`;
      return;
    }
    box.innerHTML = '';
  }

  function feedHTML(e, v) {
    const who = nameOf(v, e.seat), cm = c => c ? cardHTML(c, 'mini') : '';
    switch (e.kind) {
      case 'start': return `<span class="sep">— Роздача ${e.round}${e.dealer >= 0 ? ` · банкує ${nameOf(v, e.dealer)}` : ''} —</span>`;
      case 'shuffle': return '🔀 Новий шуз — карти перетасовано';
      case 'join': return `${who} сідає за стіл`;
      case 'bet': return `${who} ставить <b>${fmt(e.amount)}</b>`;
      case 'sit': return `${who} пропускає роздачу${e.timeout ? ' (не встиг поставити)' : ''}`;
      case 'nobet': return 'Ніхто не поставив — чекаємо ставок';
      case 'deal': return 'Дилер роздає карти';
      case 'bj': return `${who} — <b class="st-gold">блек джек!</b>`;
      case 'hit': return `${who} бере ${cm(e.card)} → ${e.total}`;
      case 'stand': return `${who}: досить (${e.total})`;
      case 'double': return `${who} подвоює ставку ${cm(e.card)} → ${e.total}`;
      case 'split': return `${who} розділяє пару`;
      case 'surrender': return `${who} здається — половина ставки повертається`;
      case 'bust': return `${who} — <span class="st-bad">перебір</span> (${e.total})`;
      case 'timeout': return `⏱ ${who} не встиг — «досить»`;
      case 'reveal': return `Дилер відкриває карту: ${e.total}`;
      case 'dhit': return `Дилер бере ${cm(e.card)} → ${e.total}`;
      case 'dbust': return `Дилер <span class="st-good">перебрав</span> (${e.total})`;
      case 'dealerbj': return '<span class="st-bad">У дилера блек джек!</span>';
      case 'settle': return 'Підсумок: ' + (e.nets || []).map((n, i) => n == null ? '' : `${nameOf(v, i)} ${n > 0 ? `<span class="st-good">${sgn(n)}</span>` : n < 0 ? `<span class="st-bad">${sgn(n)}</span>` : '0'}`).filter(Boolean).join(', ');
      case 'broke': return `💀 ${who} — фішки скінчились`;
      case 'left': return `${who} виходить з гри`;
      case 'end': return e.seat >= 0 ? `🏆 Переможець — ${who}!` : 'Гру завершено';
      default: return '';
    }
  }
  function tickTimer() {
    const v = App.view, el = $('#g-timer');
    if (!el) return;
    const live = v && App.deadline && (v.phase === 'play' || v.phase === 'bet');
    const left = live ? Math.max(0, App.deadline - Date.now()) : 0;
    const mine = live && ((v.phase === 'play' && v.turn === v.seat) || (v.phase === 'bet' && v.can && v.can.bet));
    if (mine) {
      const k = v.phase + v.round + ':' + v.turnNo + ':' + v.betNo;
      if (left <= 10000 && left > 0 && App.warnKey !== k + ':10') { App.warnKey = k + ':10'; sfx.warn(10); }
    }
    const txt = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
    el.className = !live || left <= 0 ? 'hidden' : (mine ? 'mine' : '') + (left < 10000 ? ' warn' : '');
    el.innerHTML = live ? `⏱ ${v.phase === 'bet' ? (mine ? 'Ваша ставка' : 'Ставки') : mine ? 'Ваш час' : esc(v.players[v.turn].name)}: <b>${txt}</b>` : '';
    document.querySelectorAll('.spot .o-tm').forEach(x => { x.textContent = '⏱ ' + txt; x.classList.toggle('warn', left < 10000); x.style.display = live && left > 0 ? '' : 'none'; });
  }
  setInterval(tickTimer, 500);

  // ---------- анімації ----------
  // нові карти вилітають із шуза по черзі; якщо стіл перемалювався посеред польоту — політ продовжується з того ж місця
  function animateCards() {
    const shoe = document.querySelector('#bj-shoe .sh-stack') || $('#bj-shoe');
    const sr = shoe.getBoundingClientRect(), sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
    const now = performance.now();
    const els = [...document.querySelectorAll('#bj-arena [data-cid]')];
    const fresh = [];
    const fly = (el, rec) => {
      const r = el.getBoundingClientRect();
      const T0 = `translate(${sx - (r.left + r.width / 2)}px, ${sy - (r.top + r.height / 2)}px) rotate(-75deg) scale(.55)`;
      el.animate([{ transform: T0, opacity: 0, offset: 0 }, { transform: T0, opacity: 1, offset: .02 }, { transform: 'none', opacity: 1 }],
        { duration: FLY_MS, delay: rec.t0 + rec.delay - now, easing: 'cubic-bezier(.25,.8,.35,1)', fill: 'backwards' });
    };
    els.forEach(el => {
      const id = el.dataset.cid, rec = App.cardAnim.get(id), back = el.classList.contains('back');
      if (!App.animReady || document.hidden) { if (!rec) App.cardAnim.set(id, { t0: 0, delay: 0 }); }
      else if (!rec) fresh.push(el);
      else if (now < rec.t0 + rec.delay + FLY_MS) fly(el, rec);
      // закрита карта дилера відкрилась — перевертаємо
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
    if (App.cardAnim.size > 400) App.cardAnim.clear();
  }
  // порядок роздачі карти — з view (o)
  function cardO(el) {
    const v = App.view, id = el.dataset.cid;
    if (!v) return 0;
    for (const c of v.dealer.cards) if (c.id === id) return c.o;
    for (const p of v.players) for (const h of p.hands) for (const c of h.cards) if (c.id === id) return c.o;
    return 0;
  }
  function sfxAt(f, ms) { if (ms <= 20) f(); else setTimeout(f, ms); }
  function bubble(el, text, cls, ms) {
    if (!el) return;
    setTimeout(() => {
      const t = el.dataset && el.dataset.sel ? document.querySelector(el.dataset.sel) : el;
      if (!t || !t.getBoundingClientRect || !document.body.contains(t)) return;
      const r = t.getBoundingClientRect(), b = document.createElement('div');
      b.className = 'bj-bubble ' + (cls || '');
      b.textContent = text;
      b.style.left = (r.left + r.width / 2) + 'px'; b.style.top = (r.top + r.height * .35) + 'px';
      document.body.appendChild(b);
      setTimeout(() => b.remove(), 2000);
    }, Math.max(0, ms));
  }
  const spotSel = (i, h) => `.spot[data-seat="${i}"]` + (h != null ? ` .sp-hand[data-h="${h}"]` : '');
  const ref = sel => ({ dataset: { sel } });
  function flyStack(amount, fromSel, toSel, ms, fade) {
    setTimeout(() => {
      const a = document.querySelector(fromSel), b = document.querySelector(toSel);
      if (!a || !b || !amount) return;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const el = document.createElement('div');
      el.className = 'chip-fly';
      el.style.setProperty('--chw', getComputedStyle($('#bj-spots')).getPropertyValue('--chw') || '24px');
      el.innerHTML = stackHTML(amount);
      el.style.left = (ra.left + ra.width / 2) + 'px'; el.style.top = (ra.top + ra.height / 2) + 'px';
      document.body.appendChild(el);
      const dx = (rb.left + rb.width / 2) - (ra.left + ra.width / 2), dy = (rb.top + rb.height / 2) - (ra.top + ra.height / 2);
      const an = el.animate([{ transform: 'translate(-50%,-50%)', opacity: 1 }, { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${fade ? .7 : 1})`, opacity: fade ? 0 : 1 }],
        { duration: 620, easing: 'cubic-bezier(.4,.1,.3,1)', fill: 'forwards' });
      const done = () => el.remove();
      an.finished.then(done, done);
    }, Math.max(0, ms));
  }
  function effects(fresh, v) {
    const now = performance.now();
    for (const e of fresh) {
      const at = (e._at || now) - now;
      if (e.kind === 'bet' && e.seat !== v.seat) sfx.chip();
      else if (e.kind === 'double' || e.kind === 'split') sfx.chip();
      else if (e.kind === 'bj') { bubble(ref(spotSel(e.seat)), 'БЛЕК ДЖЕК!', 'gold', at + 150); if (e.seat === v.seat) sfxAt(sfx.bj, at + 150); }
      else if (e.kind === 'bust') { bubble(ref(spotSel(e.seat)), 'ПЕРЕБІР', '', at); if (e.seat === v.seat) sfxAt(sfx.bust, at); }
      else if (e.kind === 'surrender') bubble(ref(spotSel(e.seat)), 'ЗДАВСЯ', 'gray', 0);
      else if (e.kind === 'dbust') bubble(ref('#bj-dealer .d-cards'), 'ДИЛЕР ПЕРЕБРАВ', 'good', at);
      else if (e.kind === 'dealerbj') bubble(ref('#bj-dealer .d-cards'), 'БЛЕК ДЖЕК У ДИЛЕРА', '', at + 300);
      else if (e.kind === 'shuffle') toast('🔀 Новий шуз — карти перетасовано');
      else if (e.kind === 'broke') toast(`💀 ${v.players[e.seat].name} — фішки скінчились`, 3500);
      else if (e.kind === 'settle') {
        const d = Math.max(0, App.settleAt - now);
        v.players.forEach((p, i) => p.hands.forEach((h, k) => {
          const bet = spotSel(i, k) + ' .sp-bet';
          if (h.res === 'lose' || h.res === 'bust') flyStack(h.bet, bet, '#bj-dealer .d-cards', d, true);
          else if (h.res === 'surrender') flyStack(-h.net, bet, '#bj-dealer .d-cards', d, true);
          else if ((h.res === 'win' || h.res === 'bj') && h.net > 0) flyStack(h.net, '#bj-dealer .d-cards', bet, d);
        }));
        const me = v.seat >= 0 ? v.players[v.seat] : null;
        if (me && (me.hands.length || v.seat === v.dealerSeat)) sfxAt(me.net > 0 ? sfx.win : me.net < 0 ? sfx.lose : () => {}, d + 500);
        if (v.players.some(p => p.hands.length)) sfxAt(sfx.chip, d + 100);
      }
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
    const key = App.code + ':' + v.round + ':' + w;
    if (App.winKey !== key) { App.winKey = key; setTimeout(() => { sfx.fanfare(); confetti(9000); }, 300); }
  }
  function renderEnd(v) {
    const m = $('#modal-phase');
    if (v.phase !== 'matchOver') { m.classList.add('hidden'); return; }
    const host = App.role === 'host', r = v.result || { rank: [], winners: [] };
    m.querySelector('.modal').innerHTML = `<div class="big-msg"><span class="res-head">Гру завершено</span> · ${v.round} ${E.plural(v.round, 'роздача', 'роздачі', 'роздач')}</div>
      <table class="res-table"><tr><th></th><th>Гравець</th><th class="num">Фішки</th><th class="num">Від старту</th></tr>
      ${r.rank.map((i, k) => { const p = v.players[i], dd = p.chips - v.opts.chips; return `<tr class="${r.winners.includes(i) ? 'win' : ''}"><td>${['🥇', '🥈', '🥉'][k] || k + 1 + '.'}</td><td>${nameOf(v, i)}${p.out ? ' 💀' : p.left ? ' 🚪' : ''}</td><td class="num">${fmt(p.chips)}</td><td class="num ${dd > 0 ? 'up' : dd < 0 ? 'down' : ''}">${sgn(dd)}</td></tr>`; }).join('')}</table>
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
      x.outerHTML = cardHTML({ r: r0 === '10' ? 'T' : r0, s: s === 'X' ? 'S' : s, id: 'rule-' + k + code }, 'rcard');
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
    else if (kind === 'leaders') html += v ? boardHTML(v, true) + `<p class="muted small">Справа — скільки фішок виграно (+) чи програно (−) від старту (${fmt(v.opts.chips)}).</p>` : '<p class="muted">Гра ще не почалась.</p>';
    else if (kind === 'log' && v) {
      html += '<h2>Журнал</h2><div class="log">' + (v.feed || []).map(e => `<div>${feedHTML(e, v)}</div>`).join('') + '</div>';
    } else if (kind === 'menu') {
      html += `<h2>Меню</h2><div class="choice">
        <button class="btn" data-acct><b>👤 Акаунт: ${esc(Account.login || '—')}</b>Логін і PIN — один на всі ігри.</button>
        <button class="btn" data-open="leaders"><b>🏆 Таблиця лідерів</b>У кого скільки фішок.</button>
        <button class="btn" data-open="rules"><b>Правила гри</b>Очки, ставки, подвоєння, розділення.</button>
        <button class="btn" data-open="look"><b>Вигляд столу</b>Фон столу й сорочка карт — лише для вас.</button>
        ${App.role === 'host' && H.game && H.game.phase !== 'matchOver' ? '<button class="btn" data-host="finish"><b>Завершити гру</b>Підбити підсумки — переможе найбагатший.</button>' : ''}
        <button class="btn" data-leave><b>Вийти з кімнати</b>${App.role === 'host' ? 'Гра збережеться — можна продовжити.' : 'Можна повернутися з головного екрана.'}</button>
        <button class="btn" data-home><b>Інші ігри</b>«Брідж», «Брехун» і меню ігор.</button></div>`;
    } else if (kind === 'players' && App.role === 'host') {
      // спершу люди (хост першим), під ними боти; номери місць лишаються справжні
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
    m.classList.toggle('wide', kind === 'rules' || kind === 'look' || kind === 'log');
    if (kind === 'look') Look.paintLookTiles(m);
    box.classList.remove('hidden');
  }
  function setLook(patch) {
    try { localStorage.setItem(Look.LS_LOOK, JSON.stringify({ ...Look.loadLook(), ...patch })); } catch (e) { /* */ }
    Look.applyLook();
    if (App.infoKind === 'look') openInfo('look');
  }

  // ---------- ставка й ходи ----------
  function addChip(c, btn) {
    const v = App.view, p = v && v.seat >= 0 ? v.players[v.seat] : null;
    if (!p || !v.can || !v.can.bet) return;
    if (App.draft + c > p.chips) { toast('Не вистачає фішок'); return; }
    App.draft += c;
    sfx.chip();
    // фішка летить на коло ставки
    if (btn) {
      const r = btn.getBoundingClientRect(), el = document.createElement('div');
      el.className = 'chip-fly';
      el.style.setProperty('--chw', r.width + 'px');
      el.innerHTML = chipHTML(c);
      el.style.left = (r.left + r.width / 2) + 'px'; el.style.top = (r.top + r.height / 2) + 'px';
      document.body.appendChild(el);
      renderGame(App.view);
      const t = document.querySelector(spotSel(v.seat, 0) + ' .sp-bet');
      if (t) {
        const rb = t.getBoundingClientRect();
        const an = el.animate([{ transform: 'translate(-50%,-50%)' }, { transform: `translate(calc(-50% + ${rb.left + rb.width / 2 - r.left - r.width / 2}px), calc(-50% + ${rb.top + rb.height / 2 - r.top - r.height / 2}px)) scale(.55)`, opacity: .6 }],
          { duration: 380, easing: 'cubic-bezier(.4,.1,.3,1)' });
        const done = () => el.remove();
        an.finished.then(done, done);
      } else el.remove();
      return;
    }
    renderGame(App.view);
  }
  function betCmd(k) {
    const v = App.view, p = v && v.seat >= 0 ? v.players[v.seat] : null;
    if (!p || !v.can || !v.can.bet) return;
    if (k === 'clear') App.draft = 0;
    else if (k === 'x2') { if (App.draft * 2 <= p.chips) App.draft *= 2; }
    else if (k === 'repeat') { if (App.lastBet && App.lastBet <= p.chips) App.draft = App.lastBet; }
    else if (k === 'all') App.draft = p.chips;
    else if (k === 'skip') { App.draft = 0; act({ type: 'bet', amount: 0 }); return; }
    else if (k === 'place') {
      if (App.draft < E.MIN_BET) { toast(`Мінімальна ставка — ${E.MIN_BET}`); return; }
      App.lastBet = App.pendingBet = App.draft;
      App.draft = 0;
      sfx.chip();
      act({ type: 'bet', amount: App.lastBet });
    }
    if (k !== 'clear') sfx.chip();
    renderGame(App.view);
  }

  // =====================================================================
  //                                 ПОДІЇ
  // =====================================================================
  function init() {
    const live = Account.live('blackjack');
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
      if (H.deadline && Date.now() > H.deadline + 2500 && (g.phase === 'bet' || g.phase === 'play')) {
        H.turnKey = null; H.deadline = 0; clearTimeout(H.turnTimer);
        if (g.phase === 'bet') E.timeoutBets(g); else E.timeoutTurn(g);
        hostChanged();
      } else if ((g.phase === 'dealer' || g.phase === 'settle') && !H.stepTimer) syncTimers();
    }, 1000);
    $('#btn-menu').onclick = () => openInfo('menu');
    $('#btn-sound').onclick = () => { App.sound = !App.sound; localStorage.setItem('bridge.sound', App.sound ? '1' : '0'); if (App.sound) sfx.ding(); renderSoundBtn(); };
    $('#bj-ctl').onclick = e => {
      const c = e.target.closest('[data-chip]'); if (c && !c.disabled) { addChip(+c.dataset.chip, c); return; }
      const b = e.target.closest('[data-bet]'); if (b && !b.disabled) { betCmd(b.dataset.bet); return; }
      const p = e.target.closest('[data-play]'); if (p && !p.disabled) act({ type: p.dataset.play });
    };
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
      const map = { KeyH: 'hit', KeyS: 'stand', KeyD: 'double', KeyP: 'split', KeyR: 'surrender' };
      if (can.hit && map[e.code] && can[map[e.code]]) { e.preventDefault(); act({ type: map[e.code] }); }
      else if (can.bet && e.key === 'Enter' && App.draft >= E.MIN_BET) { e.preventDefault(); betCmd('place'); }
    });
    renderAll();
    const nm = cleanName(inName.value) || cleanName(Account.name);
    // оновили сторінку (F5) — одразу назад туди, де були (за стіл чи в лобі); у лобі веде лише «Відкрити кімнату» після виходу
    if (live && live.code && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (live.role === 'host' && h && h.code === live.code) hostResume(h, true);
      else if (live.role === 'client') clientJoin(live.code, nm || 'Гравець');
    } else if (room && nm && Account.ok) {
      const h = loadJSON(LS_HOST);
      if (h && h.code === room) hostResume(h, true); else clientJoin(room, nm);
    }
  }

  window.BJDebug = { App, H, E, act, hostTransfer, clientFailover, hostResume, clientJoin, hostCreate, hostAddBot, hostStart, hostChanged, hostKick, hostStep, hostToLobby, hostFinish, hostTogglePause, hostSetOpt, openInfo, leave };
  init();
})();

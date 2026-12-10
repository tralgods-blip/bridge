/* Мережа через PeerJS (WebRTC). Хост — браузер того, хто створив гру;
 * гравці підключаються до нього напряму за кодом кімнати.
 * Сервер PeerJS (безкоштовний 0.peerjs.com) потрібен лише, щоб браузери знайшли одне одного. */
(function (root) {
  'use strict';

  const PREFIX = root.NET_PREFIX || 'bridge-cards-ua-';   // у кожної гри свої кімнати
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  function makeCode() {
    let s = '';
    for (let i = 0; i < 5; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return s;
  }
  function normCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8); }

  // PeerJS у режимі json не пропускає повідомлення від ~16 КБ: кидає на з'єднанні помилку «Message too big»,
  // і гра вважала гравця відключеним (а він «зависав» — пульс же відповідав). Великі повідомлення ріжемо на шматки
  // по 4000 символів (≤ 12 КБ навіть у кирилиці) і збираємо на тому боці. Порядок у надійному каналі зберігається.
  const CHUNK = 4000;
  function chunked(conn) {
    const raw = conn.send.bind(conn);
    conn.send = d => {
      const s = JSON.stringify(d);
      if (s.length <= CHUNK) return raw(d);
      const id = Math.random().toString(36).slice(2, 9), n = Math.ceil(s.length / CHUNK);
      for (let i = 0; i < n; i++) raw({ t: '_ck', id, i, n, s: s.slice(i * CHUNK, (i + 1) * CHUNK) });
    };
    return conn;
  }
  function assembler() {
    const parts = {};
    return d => {
      if (!d || d.t !== '_ck') return d;
      const x = parts[d.id] || (parts[d.id] = { a: [], got: 0 });
      if (x.a[d.i] == null) { x.a[d.i] = String(d.s); x.got++; }
      if (x.got < d.n) return null;
      delete parts[d.id];
      try { return JSON.parse(x.a.join('')); } catch (e) { return null; }
    };
  }

  function peerOpts() {
    return {
      debug: 1,
      config: {
        // для перевірки: localStorage net.relayOnly=1 — лише через TURN, без прямого з'єднання
        iceTransportPolicy: (() => { try { return localStorage.getItem('net.relayOnly') === '1' ? 'relay' : 'all'; } catch (e) { return 'all'; } })(),
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' },
          // TURN-сервери (пересилають дані, коли напряму з'єднатися не можна) — з js/turn.js, якщо є
          ...(Array.isArray(root.TURN_SERVERS) ? root.TURN_SERVERS : []),
        ],
      },
    };
  }

  // Хост: h = { onOpen(), onConn(conn), onData(conn, data), onClose(conn), onError(err) }
  function host(code, h) {
    const peer = new Peer(PREFIX + code, peerOpts());
    peer.on('open', () => h.onOpen && h.onOpen());
    peer.on('connection', conn => {
      chunked(conn);
      const asm = assembler();
      let closed = false;
      const close = () => { if (!closed) { closed = true; h.onClose(conn); } };
      conn.on('open', () => h.onConn && h.onConn(conn));
      // пульс: гравець шле «_hb», хост одразу відповідає (відповідь не гальмується навіть у фоновій вкладці)
      conn.on('data', d => { if (d && d.t === '_hb') { try { if (conn.open) conn.send({ t: '_hb' }); } catch (e) { /* ignore */ } return; } d = asm(d); if (d) h.onData(conn, d); });
      conn.on('close', close);
      conn.on('error', close);
    });
    // destroy() спершу кидає 'disconnected' — тоді не перепідключаємось, інакше код кімнати лишиться зайнятим
    let closing = false;
    peer.on('disconnected', () => { if (!closing && !peer.destroyed) try { peer.reconnect(); } catch (e) { /* ignore */ } });
    peer.on('error', e => { if (!closing && h.onError) h.onError(e); });
    return { close: () => { closing = true; try { peer.destroy(); } catch (e) { /* ignore */ } } };
  }

  // Гравець: h = { onOpen(), onData(d), onLost(), onError(err) }. Сам перепідключається.
  function join(code, h) {
    let peer = null, conn = null, stopped = false, retries = 0, timer = null;

    function retry() {
      if (stopped || timer) return;
      retries++;
      timer = setTimeout(() => {
        timer = null;
        if (stopped) return;
        if (!peer || peer.destroyed || peer.disconnected) start(); else connect();
      }, Math.min(10000, 1000 + 1500 * retries));
    }

    function start() {
      if (peer) try { peer.destroy(); } catch (e) { /* ignore */ }
      peer = new Peer(peerOpts());
      peer.on('open', connect);
      peer.on('error', e => {
        if (h.onError) h.onError(e);
        retry();
      });
    }

    function connect() {
      const c = chunked(peer.connect(PREFIX + code, { reliable: true, serialization: 'json' }));
      const asm = assembler();
      conn = c;
      let lost = false;
      const onLost = () => {
        if (lost || stopped || conn !== c) return;
        lost = true;
        h.onLost && h.onLost();
        retry();
      };
      // напряму не з'єдналось за 15 с (мережа блокує P2P) — кажемо й пробуємо знову
      const slow = setTimeout(() => {
        if (c.open || stopped || conn !== c) return;
        if (h.onError) h.onError({ type: 'ice-timeout' });
        lost = true;
        try { c.close(); } catch (e) { /* ignore */ }
        retry();
      }, 15000);
      c.on('open', () => { clearTimeout(slow); retries = 0; lastRx = Date.now(); hbSeen = false; h.onOpen && h.onOpen(); });
      c.on('data', d => { lastRx = Date.now(); if (d && d.t === '_hb') { hbSeen = true; return; } d = asm(d); if (d) h.onData(d); });
      c.on('close', onLost);
      c.on('error', onLost);
    }
    // пульс: шлемо «_hb» кожні 4 с, хост відповідає. Хост, що вже відповідав, замовк на 15 с — з'єднання мертве
    // (iPhone тихо рве WebRTC, коли гасне екран чи перемикаєш застосунок) — перепідключаємось самі
    let lastRx = Date.now(), hbSeen = false;
    const dead = () => {
      const c = conn;
      if (!c || stopped) return;
      conn = null;   // щоб onLost цього з'єднання не спрацював удруге
      try { c.close(); } catch (e) { /* ignore */ }
      h.onLost && h.onLost();
      retry();
    };
    const ping = () => { try { if (conn && conn.open) conn.send({ t: '_hb' }); } catch (e) { /* ignore */ } };
    const hbTimer = setInterval(() => {
      if (stopped) { clearInterval(hbTimer); return; }
      if (!conn || !conn.open) return;
      if (hbSeen && Date.now() - lastRx > 15000) { dead(); return; }
      ping();
    }, 4000);
    // повернулись у вкладку/застосунок — одразу питаємо хоста; не відповів за 4 с — перепідключаємось
    const onVis = () => {
      if (stopped) { document.removeEventListener('visibilitychange', onVis); return; }
      if (document.visibilityState !== 'visible' || !conn || !conn.open || !hbSeen) return;
      const t0 = Date.now(), c = conn;
      ping();
      setTimeout(() => { if (conn === c && lastRx < t0) dead(); }, 4000);
    };
    document.addEventListener('visibilitychange', onVis);

    start();
    return {
      send(d) { if (conn && conn.open) { conn.send(d); return true; } return false; },
      close() { stopped = true; clearTimeout(timer); try { peer && peer.destroy(); } catch (e) { /* ignore */ } },
    };
  }

  root.Net = { host, join, makeCode, normCode };
})(window);

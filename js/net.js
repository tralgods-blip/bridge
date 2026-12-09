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
      let closed = false;
      const close = () => { if (!closed) { closed = true; h.onClose(conn); } };
      conn.on('open', () => h.onConn && h.onConn(conn));
      conn.on('data', d => h.onData(conn, d));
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
      const c = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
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
      c.on('open', () => { clearTimeout(slow); retries = 0; h.onOpen && h.onOpen(); });
      c.on('data', d => h.onData(d));
      c.on('close', onLost);
      c.on('error', onLost);
    }

    start();
    return {
      send(d) { if (conn && conn.open) { conn.send(d); return true; } return false; },
      close() { stopped = true; clearTimeout(timer); try { peer && peer.destroy(); } catch (e) { /* ignore */ } },
    };
  }

  root.Net = { host, join, makeCode, normCode };
})(window);

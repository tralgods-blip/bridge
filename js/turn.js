/* TURN-сервер — пересилає дані, коли браузери не можуть з'єднатися напряму (мобільний інтернет, CGNAT).
 * Основний: ExpressTURN (безкоштовно 1 ТБ/міс). Metered (безкоштовно лише 500 МБ/міс) — не використовується, лишився про запас.
 * Якщо колись буде Cloudflare: вписати адресу Worker'а (worker/turn-worker.js) у CF_URL — він матиме пріоритет.
 * Ці дані фронтендні: їх і так бачить кожен гравець у браузері. */
(function () {
  // адреса Worker'а Cloudflare; порожньо — ExpressTURN
  const CF_URL = '';
  const U = '05eaa9f69c1b338d4cf521a6', C = 'HZzmyOMfGBAs0lDV';
  const METERED = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'turn:global.relay.metered.ca:80', username: U, credential: C },
    { urls: 'turn:global.relay.metered.ca:80?transport=tcp', username: U, credential: C },
    { urls: 'turn:global.relay.metered.ca:443', username: U, credential: C },
    { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: U, credential: C },
  ];
  const EXPRESS = [
    { urls: 'turn:free.expressturn.com:3478', username: '000000002112279164', credential: 'a3LTxNsPFgm+fRirPiU5qILG7mI=' },
    { urls: 'turn:free.expressturn.com:3478?transport=tcp', username: '000000002112279164', credential: 'a3LTxNsPFgm+fRirPiU5qILG7mI=' },
  ];
  window.TURN_BACKUP = METERED;
  const LS = 'net.turn.cf.v1';
  window.TURN_SERVERS = EXPRESS;
  window.TURN_SOURCE = 'expressturn';
  // для перевірки: localStorage net.turnSrc=metered|none
  try {
    const t = localStorage.getItem('net.turnSrc');
    if (t === 'metered') { window.TURN_SERVERS = METERED; window.TURN_SOURCE = 'metered'; return; }
    if (t === 'none') { window.TURN_SERVERS = []; window.TURN_SOURCE = 'none'; return; }   // без TURN — лише для перевірки
  } catch (e) { /* ignore */ }
  const use = d => { window.TURN_SERVERS = d.iceServers; window.TURN_SOURCE = 'cloudflare'; };
  if (!CF_URL) return;
  // збережені дані ще живі (з запасом 2 год) — беремо одразу, без очікування мережі
  try { const d = JSON.parse(localStorage.getItem(LS) || 'null'); if (d && d.expires - Date.now() > 2 * 3600e3 && Array.isArray(d.iceServers)) use(d); } catch (e) { /* ignore */ }
  function load() {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    fetch(CF_URL, { signal: ctl.signal, cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => { if (!Array.isArray(d.iceServers) || !d.iceServers.length) return; use(d); try { localStorage.setItem(LS, JSON.stringify(d)); } catch (e) { /* ignore */ } })
      .catch(() => { /* лишається ExpressTURN */ })
      .finally(() => clearTimeout(t));
  }
  load();
  setInterval(load, 4 * 3600e3);   // довга гра — оновлюємо дані до того, як спливуть
})();

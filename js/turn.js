/* TURN-сервер — пересилає дані, коли браузери не можуть з'єднатися напряму (мобільний інтернет, CGNAT).
 * Основний: Cloudflare (1000 ГБ/міс безкоштовно) — тимчасові дані беремо з нашого Worker'а (worker/turn-worker.js),
 * секретний ключ лежить лише там. Запасний: Metered (50 ГБ/міс), якщо Worker недоступний.
 * Дані Metered — фронтендні, їх і так бачить кожен гравець у браузері. */
(function () {
  // адреса Worker'а; порожньо — лише Metered
  const CF_URL = '';
  const U = '05eaa9f69c1b338d4cf521a6', C = 'HZzmyOMfGBAs0lDV';
  const METERED = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'turn:global.relay.metered.ca:80', username: U, credential: C },
    { urls: 'turn:global.relay.metered.ca:80?transport=tcp', username: U, credential: C },
    { urls: 'turn:global.relay.metered.ca:443', username: U, credential: C },
    { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: U, credential: C },
  ];
  const LS = 'net.turn.cf.v1';
  window.TURN_SERVERS = METERED;
  window.TURN_SOURCE = 'metered';
  const use = d => { window.TURN_SERVERS = d.iceServers; window.TURN_SOURCE = 'cloudflare'; };
  if (!CF_URL) return;
  // збережені дані ще живі (з запасом 2 год) — беремо одразу, без очікування мережі
  try { const d = JSON.parse(localStorage.getItem(LS) || 'null'); if (d && d.expires - Date.now() > 2 * 3600e3 && Array.isArray(d.iceServers)) use(d); } catch (e) { /* ignore */ }
  function load() {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    fetch(CF_URL, { signal: ctl.signal, cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(d => { if (!Array.isArray(d.iceServers) || !d.iceServers.length) return; use(d); try { localStorage.setItem(LS, JSON.stringify(d)); } catch (e) { /* ignore */ } })
      .catch(() => { /* лишається Metered */ })
      .finally(() => clearTimeout(t));
  }
  load();
  setInterval(load, 4 * 3600e3);   // довга гра — оновлюємо дані до того, як спливуть
})();

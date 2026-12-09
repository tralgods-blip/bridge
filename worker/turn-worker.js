/* Cloudflare Worker: видає грі тимчасові дані TURN (Cloudflare Realtime TURN, 1000 ГБ/міс безкоштовно).
 * Секрети — у налаштуваннях Worker'а (Settings → Variables and Secrets), НЕ в коді:
 *   TURN_KEY_ID        — Turn Token ID
 *   TURN_KEY_API_TOKEN — API Token цього TURN-ключа (тип Secret)
 * Відповідь кешується на 6 год, тож Cloudflare API смикається рідко, а дані живуть 24 год. */
const ALLOWED = [
  'https://tralgods-blip.github.io',
  'http://127.0.0.1:8765',
  'http://localhost:8765',
];
const TTL = 86400, CACHE_SEC = 6 * 3600;

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const ok = ALLOWED.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': ok ? origin : ALLOWED[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!ok) return new Response('forbidden', { status: 403, headers: cors });
    if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return new Response('not configured', { status: 500, headers: cors });

    const cache = caches.default, key = new Request('https://turn-cache.internal/ice');
    let body = null;
    const hit = await cache.match(key);
    if (hit) body = await hit.text();
    else {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TTL }),
      });
      if (!r.ok) return new Response('turn api ' + r.status, { status: 502, headers: cors });
      const j = await r.json();
      let ice = Array.isArray(j.iceServers) ? j.iceServers : [j.iceServers];
      // браузери можуть довго чекати на порт 53 — прибираємо такі адреси, якщо з'являться
      ice = ice.map(s => ({ ...s, urls: [].concat(s.urls).filter(u => !/:53(\?|$)/.test(u)) })).filter(s => s.urls.length);
      body = JSON.stringify({ iceServers: ice, expires: Date.now() + TTL * 1000 });
      ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'Cache-Control': `max-age=${CACHE_SEC}` } })));
    }
    return new Response(body, { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  },
};

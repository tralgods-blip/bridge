/* Cloudflare Worker: спільна база логінів для ігор (Cloudflare Workers Free + KV, без картки).
 * Прив'язка KV (Settings → Bindings → KV namespace): імʼя змінної ACCOUNTS.
 * PIN сюди не приходить: браузер надсилає лише ключ (хеш логіна і PIN), тут він ще раз хешується з сіллю.
 *   POST /login  {login, key}               — вхід; новий логін реєструється одразу
 *   POST /rename {login, key, newLogin, newKey}
 *   POST /repin  {login, key, newKey}
 *   POST /rooms  {login, key, game, put?:{code, role, ts, data}, demote?, del?:code}
 *                — список кімнат акаунта в грі (однаковий на всіх пристроях); без put/del — лише читання.
 *                Хост-запис (зі станом гри) не затирається записом «гравець», якщо не demote.
 * Відповідь: {ok:true, created?} або {err:'pin'|'taken'|'limit'|'bad'} */
const ALLOWED = ['https://tralgods-blip.github.io', 'http://127.0.0.1:8765', 'http://localhost:8765'];
const MAX_FAILS = 8, LOCK_SEC = 900;
const GAMES = ['bridge', 'liar', 'bj', 'durak', 'holdem'], ROOMS_MAX = 8, DATA_MAX = 400000, okCode = c => typeof c === 'string' && /^[A-Z0-9]{3,8}$/.test(c);

const normLogin = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 24);
const okKey = k => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k);
async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const rnd = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('');

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const ok = ALLOWED.includes(origin);
    const cors = { 'Access-Control-Allow-Origin': ok ? origin : ALLOWED[0], 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
    const out = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!ok) return new Response('forbidden', { status: 403, headers: cors });
    if (req.method !== 'POST') return out({ err: 'bad' }, 405);
    if (!env.ACCOUNTS) return out({ err: 'config' }, 500);
    const KV = env.ACCOUNTS, path = new URL(req.url).pathname;
    let d; try { d = await req.json(); } catch (e) { return out({ err: 'bad' }, 400); }
    const login = normLogin(d.login);
    if (!login || !okKey(d.key)) return out({ err: 'bad' }, 400);

    const failKey = 'f:' + login;
    const fails = +(await KV.get(failKey)) || 0;
    if (fails >= MAX_FAILS) return out({ err: 'limit' }, 429);
    const rec = await KV.get('u:' + login, 'json');
    const save = (l, key) => { const salt = rnd(); return sha(salt + '|' + key).then(h => KV.put('u:' + l, JSON.stringify({ salt, h, t: Date.now() }))); };

    if (!rec) {
      if (path !== '/login') return out({ err: 'pin' }, 403);
      await save(login, d.key);
      return out({ ok: true, created: true });
    }
    if (await sha(rec.salt + '|' + d.key) !== rec.h) {
      await KV.put(failKey, String(fails + 1), { expirationTtl: LOCK_SEC });
      return out({ err: 'pin' }, 403);
    }
    if (fails) await KV.delete(failKey);

    if (path === '/login') return out({ ok: true });
    if (path === '/rooms') {
      if (!GAMES.includes(d.game)) return out({ err: 'bad' }, 400);
      const rk = 'r:' + login + ':' + d.game;
      let rooms = (await KV.get(rk, 'json')) || [];
      let dirty = false;
      if (d.del && okCode(d.del)) { const n = rooms.length; rooms = rooms.filter(x => x.code !== d.del); dirty = rooms.length !== n; }
      const p = d.put;
      if (p && okCode(p.code) && (p.role === 'host' || p.role === 'client')) {
        const data = p.data && typeof p.data === 'object' ? p.data : {};
        if (JSON.stringify(data).length > DATA_MAX) return out({ err: 'big' }, 413);
        const ts = Math.min(+p.ts || Date.now(), Date.now() + 60000);
        const k = rooms.findIndex(x => x.code === p.code), old = k >= 0 ? rooms[k] : null;
        let next = { code: p.code, role: p.role, ts, data };
        // з іншого пристрою зайшли гравцем у свою ж кімнату — стан гри хоста лишаємо
        if (old && old.role === 'host' && p.role === 'client' && !d.demote) next = { ...old, ts: Math.max(old.ts, ts) };
        if (old && old.role === 'host' && p.role === 'host' && old.ts > ts) next = old;   // прийшла старша копія
        if (k >= 0) rooms[k] = next; else rooms.push(next);
        rooms.sort((a, b) => b.ts - a.ts);
        rooms = rooms.slice(0, ROOMS_MAX);
        dirty = true;
      }
      if (dirty) await KV.put(rk, JSON.stringify(rooms));
      return out({ ok: true, rooms });
    }
    if (path === '/repin') {
      if (!okKey(d.newKey)) return out({ err: 'bad' }, 400);
      await save(login, d.newKey);
      return out({ ok: true });
    }
    if (path === '/rename') {
      const nl = normLogin(d.newLogin);
      if (!nl || !okKey(d.newKey)) return out({ err: 'bad' }, 400);
      if (nl !== login && await KV.get('u:' + nl)) return out({ err: 'taken' }, 409);
      await save(nl, d.newKey);
      if (nl !== login) {
        await KV.delete('u:' + login);
        for (const g of GAMES) { const v = await KV.get('r:' + login + ':' + g); if (v) { await KV.put('r:' + nl + ':' + g, v); await KV.delete('r:' + login + ':' + g); } }
      }
      return out({ ok: true });
    }
    return out({ err: 'bad' }, 404);
  },
};

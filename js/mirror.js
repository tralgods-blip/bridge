/* Один акаунт на кількох пристроях (комп'ютер + телефон): другий пристрій — «дзеркало» того ж місця.
 * Токен місця виводиться з акаунта (Account.roomToken), тож обидва пристрої приходять з однаковим токеном.
 * Раніше хост вважав це перепідключенням і вибивав перший пристрій, той — другий, і так по колу.
 * Тепер: той самий пристрій (dev збігається) — перепідключення; інший пристрій — дзеркало: бачить те саме
 * лобі/стіл, що й місце, і може ходити за нього. Дзеркало місця хоста — телефон хоста.
 * Використання в грі (host): const M = Mirror(H, send);
 *   hello: if (M.hello(conn, token, d.dev)) { hostChanged(); return; }  — підчепили дзеркало
 *   дія:   const i = seatByConn(conn) ?? M.seatOf(conn)
 *   розсилка: M.each(seat, c => send(c, msg)) поруч із send(s.conn, msg)
 *   закриття: if (M.drop(conn)) return;  і перед «вийшов» — if (M.promote(i)) { hostChanged(); return; } */
(function (root) {
  'use strict';

  // постійний id цього браузера/пристрою
  function devId() {
    try {
      let d = localStorage.getItem('cards.dev');
      if (!d) { d = 'd' + Math.random().toString(36).slice(2, 12); localStorage.setItem('cards.dev', d); }
      return d;
    } catch (e) { return 'd-nostore'; }
  }

  function Mirror(H, send) {
    if (!H.mirrors) H.mirrors = [];
    const L = () => H.mirrors;
    const seatIdx = token => H.seats.findIndex(s => (s.kind === 'human' || s.kind === 'host') && s.token === token);
    return {
      // true — conn підчеплено як дзеркало; false — звичайний шлях (нове місце чи перепідключення)
      hello(conn, token, dev) {
        const i = seatIdx(token);
        if (i < 0) return false;
        const s = H.seats[i];
        const mine = L().find(m => m.conn === conn);
        if (mine) return true;
        const other = s.kind === 'host'                                  // місце хоста — його пристрій сам хост
          || (s.conn && s.conn !== conn && s.conn.open && s.dev && dev && s.dev !== dev);
        if (!other) {
          // той самий пристрій перепідключився — старе дзеркало з цього пристрою (якщо було) прибираємо
          H.mirrors = L().filter(m => !(m.token === token && m.dev === dev));
          s.dev = dev || s.dev;
          return false;
        }
        // одне дзеркало на пристрій
        L().filter(m => m.token === token && m.dev === dev && m.conn !== conn).forEach(m => { try { m.conn.close(); } catch (e) { /* ignore */ } });
        H.mirrors = L().filter(m => !(m.token === token && m.dev === dev));
        L().push({ token, dev, conn });
        return true;
      },
      seatOf(conn) { const m = L().find(x => x.conn === conn); return m ? seatIdx(m.token) : -1; },
      // розіслати дзеркалам місця i
      each(i, fn) { const s = H.seats[i]; if (!s) return; L().forEach(m => { if (m.token === s.token && m.conn && m.conn.open) fn(m.conn); }); },
      // закрилось дзеркало — просто прибираємо
      drop(conn) { const n = L().length; H.mirrors = L().filter(m => m.conn !== conn); return H.mirrors.length !== n; },
      // основний пристрій місця відпав, а дзеркало є — воно стає основним (місце лишається онлайн)
      promote(i) {
        const s = H.seats[i];
        const k = s ? L().findIndex(m => m.token === s.token && m.conn && m.conn.open) : -1;
        if (k < 0) return false;
        const m = L().splice(k, 1)[0];
        s.conn = m.conn; s.dev = m.dev; s.online = true;
        return true;
      },
      // місце прибрали (кік) — дзеркала теж
      kick(i, msg) {
        const s = H.seats[i];
        if (!s) return;
        L().filter(m => m.token === s.token).forEach(m => { send(m.conn, msg || { t: 'kicked' }); setTimeout(() => { try { m.conn.close(); } catch (e) { /* ignore */ } }, 300); });
        H.mirrors = L().filter(m => m.token !== s.token);
      },
      all(fn) { L().forEach(m => fn(m.conn)); },
      clear() { L().forEach(m => { try { m.conn.close(); } catch (e) { /* ignore */ } }); H.mirrors = []; },
    };
  }

  root.Mirror = Mirror;
  root.devId = devId;
})(window);

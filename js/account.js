/* Акаунт гравця без сервера: логін + постійний PIN.
 * З них виводиться ключ гравця — однаковий на будь-якому пристрої, тож з телефона
 * можна повернутися на своє місце в грі, яку почав на ноуті.
 * Хосту надсилається не сам ключ, а ключ для конкретної кімнати (roomToken),
 * тож інші гравці не можуть ним скористатися в інших іграх. */
(function (root) {
  'use strict';
  const LS = 'cards.account.v1';

  // cyrb128 — швидкий 128-бітний хеш (не криптографія, але для гри між друзями досить)
  function cyrb128(str) {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0, k; i < str.length; i++) {
      k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1;
    return [h1, h2, h3, h4].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  const hash = s => cyrb128('cards|' + s) + cyrb128(s + '|ua');

  const normLogin = s => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 24);
  const okPin = s => /^\d{4}$/.test(String(s || ''));

  let cur = null;
  try { const x = JSON.parse(localStorage.getItem(LS)); if (x && x.login && x.key) cur = x; } catch (e) { /* ignore */ }

  const Account = {
    normLogin, okPin,
    get login() { return cur ? cur.login : ''; },
    get key() { return cur ? cur.key : ''; },
    get ok() { return !!cur; },
    // persist=false — лише для цієї сторінки (тести з кількома вкладками в одному браузері)
    set(login, pin, persist = true) {
      const l = normLogin(login);
      if (!l) return 'Введіть логін';
      if (!okPin(pin)) return 'PIN — рівно 4 цифри';
      cur = { login: l, key: hash(l + '|' + pin) };
      if (persist) try { localStorage.setItem(LS, JSON.stringify(cur)); } catch (e) { /* ignore */ }
      return null;
    },
    logout() { cur = null; try { localStorage.removeItem(LS); } catch (e) { /* ignore */ } },
    roomToken(code) { return cur ? 'u' + hash(cur.key + '#' + String(code || '').toUpperCase()).slice(0, 40) : ''; },
  };
  root.Account = Account;
})(window);

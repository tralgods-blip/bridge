/* Акаунт гравця: логін + постійний PIN. Унікальність логінів — через спільну базу (API нижче), якщо вона задана.
 * З них виводиться ключ гравця — однаковий на будь-якому пристрої, тож з телефона
 * можна повернутися на своє місце в грі, яку почав на ноуті.
 * Хосту надсилається не сам ключ, а ключ для конкретної кімнати (roomToken),
 * тож інші гравці не можуть ним скористатися в інших іграх. */
(function (root) {
  'use strict';
  const LS = 'cards.account.v1', LS_NAME = 'bridge.name';
  // сховане поле #in-name на стартовому екрані гри — гра бере ім'я звідти
  const syncName = () => { const i = document.getElementById('in-name'); if (i) i.value = Account.name.slice(0, 16); };
  // спільна база логінів (worker/accounts-worker.js); порожньо — без сервера, унікальність лише в межах кімнати
  // на сайті — спільна база; локально (тести) — лише якщо задано window.ACCOUNTS_API, щоб не засмічувати базу
  // тести на цьому комп'ютері можуть підставити свій сервер: localStorage cards.testApi (лише 127.0.0.1/localhost)
  const testApi = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) ? (() => { try { return localStorage.getItem('cards.testApi'); } catch (e) { return null; } })() : null;
  const API = root.ACCOUNTS_API !== undefined ? root.ACCOUNTS_API : testApi ? testApi
    : /\.github\.io$/.test(location.hostname) ? 'https://cards-accounts.tralgods.workers.dev' : '';
  const API_ERR = {
    pin: 'Невірний PIN — або цей логін уже зайнятий іншим гравцем.',
    taken: 'Такий логін уже зайнятий іншим гравцем.',
    limit: 'Забагато невдалих спроб — спробуйте за 15 хвилин.',
    net: 'Сервер акаунтів недоступний — перевірте інтернет і спробуйте ще раз.',
  };
  function api(path, body) {
    if (!API) return Promise.resolve({ ok: true });
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 9000);
    return fetch(API.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal })
      .then(r => r.json()).catch(() => ({ err: 'net' })).finally(() => clearTimeout(t));
  }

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
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(cur)); } catch (e) { /* ignore */ } };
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
    // перевірка на сервері (вхід / реєстрація); тоді set
    async loginRemote(login, pin) {
      const l = normLogin(login);
      if (!l) return 'Введіть логін';
      if (!okPin(pin)) return 'PIN — рівно 4 цифри';
      const r = await api('/login', { login: l, key: hash(l + '|' + pin) });
      if (!r.ok) return API_ERR[r.err] || API_ERR.net;
      Account.set(l, pin); if (cur) { cur.v = 1; save(); }
      return null;
    },
    async renameRemote(newLogin, pin) {
      const nl = normLogin(newLogin);
      const r = await api('/rename', { login: cur.login, key: cur.key, newLogin: nl, newKey: hash(nl + '|' + pin) });
      if (!r.ok) return API_ERR[r.err] || API_ERR.net;
      Account.set(nl, pin); if (cur) { cur.v = 1; save(); }
      return null;
    },
    async repinRemote(newPin) {
      const l = cur.login;
      const r = await api('/repin', { login: l, key: cur.key, newKey: hash(l + '|' + newPin) });
      if (!r.ok) return API_ERR[r.err] || API_ERR.net;
      Account.set(l, newPin); if (cur) { cur.v = 1; save(); }
      return null;
    },
    get server() { return !!API; },
    api: (path, body) => api(path, body),   // для js/roomsync.js
    apiUrl: API.replace(/\/$/, ''),
    // у якій кімнаті ця вкладка (переживає оновлення сторінки, але не нову вкладку) — щоб після F5 одразу повернутися в гру.
    // Ключ — з window.name: він теж переживає оновлення й різний у кожної вкладки/iframe.
    live(game, val) {
      if (!/^cards-/.test(window.name || '')) window.name = 'cards-' + Math.random().toString(36).slice(2, 10);
      const k = 'cards.live.' + game + '.' + window.name;
      try {
        if (val === undefined) return JSON.parse(sessionStorage.getItem(k) || 'null');
        if (val) sessionStorage.setItem(k, JSON.stringify(val)); else sessionStorage.removeItem(k);
      } catch (e) { /* ignore */ }
      return null;
    },
    // ім'я в грі (бачать інші гравці) — спільне для всіх ігор; порожнє — логін
    get name() { let n = ''; try { n = localStorage.getItem(LS_NAME) || ''; } catch (e) { /* ignore */ } return n || (cur ? cur.login : ''); },
    setName(n) { n = String(n || '').trim().replace(/\s+/g, ' ').slice(0, 16); try { if (n) localStorage.setItem(LS_NAME, n); else localStorage.removeItem(LS_NAME); } catch (e) { /* ignore */ } syncName(); },
    logout() { cur = null; try { localStorage.removeItem(LS); } catch (e) { /* ignore */ } },
    roomToken(code) { return cur ? 'u' + hash(cur.key + '#' + String(code || '').toUpperCase()).slice(0, 40) : ''; },
    // чи цей PIN — справжній для поточного логіна
    checkPin(pin) { return !!cur && okPin(pin) && hash(cur.login + '|' + pin) === cur.key; },
    isBusy: () => false,          // гра ставить своє: у кімнаті змінювати акаунт не можна
    onChange: [],
    open: (after) => ui.open(after),
  };
  const changed = () => { syncName(); ui.paint(); Account.onChange.forEach(f => { try { f(); } catch (e) { /* ignore */ } }); };

  // ---------- інтерфейс: кнопка вгорі праворуч + вікно акаунта (одне на всі ігри) ----------
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ui = {
    view: 'main', after: null,
    mount() {
      if (document.getElementById('acct-fab')) return;
      const b = document.createElement('button');
      b.id = 'acct-fab'; b.className = 'btn acct-fab';
      b.onclick = () => ui.open();
      // кнопка стоїть угорі сторінки й прокручується разом з нею (не висить поверх вмісту);
      // у меню ігор (#games має власну прокрутку) — всередині нього
      const place = () => { const g = document.getElementById('games'); const host = g && !g.classList.contains('hidden') ? g : document.body; if (b.parentNode !== host) host.appendChild(b); };
      place();
      { const g = document.getElementById('games'); if (g) new MutationObserver(place).observe(g, { attributes: true, attributeFilter: ['class'] }); }
      const m = document.createElement('div');
      m.id = 'acct-modal'; m.className = 'acct-modal hidden';
      m.addEventListener('click', ui.click);
      m.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { const n = e.target.closest('label').nextElementSibling; const inp = n && n.querySelector('input'); if (inp) inp.focus(); else { const ok = m.querySelector('[data-a-ok]'); if (ok) ok.click(); } } if (e.key === 'Escape') ui.close(); });
      document.body.appendChild(m);
      ui.paint();
      syncName();
    },
    paint() {
      const b = document.getElementById('acct-fab');
      if (!b) return;
      b.classList.toggle('in', !!cur);
      b.innerHTML = `<span class="acct-ic">👤</span><span class="acct-t">${cur ? esc(cur.login) : 'Увійти'}</span>`;
      b.title = cur ? 'Акаунт: ' + cur.login : 'Увійти';
    },
    open(after) { ui.after = after || null; ui.view = cur ? 'main' : 'login'; ui.render(); document.getElementById('acct-modal').classList.remove('hidden'); ui.focus(); },
    close() { ui.after = null; document.getElementById('acct-modal').classList.add('hidden'); },
    focus() { setTimeout(() => { const i = document.querySelector('#acct-modal input'); if (i) i.focus(); }, 50); },
    field: (id, label, pin, ph) => `<label class="field"><span>${label}</span><input id="${id}" ${pin ? 'maxlength="4" inputmode="numeric" type="password" autocomplete="off" placeholder="••••"' : `maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="${ph || ''}"`}></label>`,
    nameField(busy) {
      let n = ''; try { n = localStorage.getItem(LS_NAME) || ''; } catch (e) { /* ignore */ }
      return `<label class="field"><span>Ім'я в грі <span class="muted">(його бачать інші гравці)</span></span><input id="a-name" maxlength="16" autocomplete="nickname" placeholder="${esc(cur ? cur.login : 'Наприклад, Остап')}" value="${esc(n)}"${busy ? ' disabled' : ''}></label>`;
    },
    render() {
      const m = document.getElementById('acct-modal'), busy = Account.isBusy();
      let h = '<button class="btn small close" data-a-close>✕</button>';
      if (ui.view === 'login') {
        h += `<h2>Вхід</h2><p class="muted small">Один акаунт на всі ігри. Логін і PIN із 4 цифр — постійні: придумайте їх один раз.
          З іншого пристрою (наприклад, з телефона) введіть ті самі — і повернетесь на своє місце в грі.</p>
          ${ui.field('a-login', 'Логін', false, 'Наприклад, ostap')}${ui.field('a-pin', 'PIN', true)}${ui.nameField(busy)}
          <div class="row"><button class="btn" data-a-close>Скасувати</button><button class="btn primary" data-a-ok="login">Увійти</button></div>`;
      } else if (ui.view === 'chlogin') {
        h += `<h2>Змінити логін</h2><p class="muted small">Зараз: <b>${esc(cur.login)}</b>. PIN лишається той самий.</p>
          ${ui.field('a-new', 'Новий логін', false, 'новий логін')}${ui.field('a-pin', 'Ваш PIN (для підтвердження)', true)}
          <div class="row"><button class="btn" data-a-back>Назад</button><button class="btn primary" data-a-ok="chlogin">Змінити</button></div>`;
      } else if (ui.view === 'chpin') {
        h += `<h2>Змінити PIN</h2><p class="muted small">Логін: <b>${esc(cur.login)}</b>.</p>
          ${ui.field('a-pin', 'Поточний PIN', true)}${ui.field('a-new', 'Новий PIN', true)}${ui.field('a-new2', 'Новий PIN ще раз', true)}
          <div class="row"><button class="btn" data-a-back>Назад</button><button class="btn primary" data-a-ok="chpin">Змінити</button></div>`;
      } else {
        h += `<h2>Акаунт</h2><div class="acct-in"><span class="acct-av">👤</span><span>Ви увійшли як <b>${esc(cur.login)}</b></span></div>
          <p class="muted small">Один акаунт на всі ігри. З іншого пристрою введіть той самий логін і PIN — і повернетесь на своє місце в грі (код кімнати — той самий).</p>
          ${ui.nameField(busy)}<button class="btn small acct-save-name" data-a-ok="name"${busy ? ' disabled' : ''}>Зберегти ім'я</button>
          ${busy ? '<p class="acct-busy">Ви зараз у кімнаті — змінити ім’я, логін, PIN чи вийти можна, коли вийдете з неї.</p>' : ''}
          <div class="acct-acts">
            <button class="btn" data-a-go="chlogin"${busy ? ' disabled' : ''}>✏️ Змінити логін</button>
            <button class="btn" data-a-go="chpin"${busy ? ' disabled' : ''}>🔑 Змінити PIN</button>
            <button class="btn" data-a-logout${busy ? ' disabled' : ''}>Вийти з акаунта</button>
          </div>
          <div class="row"><button class="btn primary" data-a-close>Готово</button></div>`;
      }
      m.innerHTML = `<div class="modal acct-box">${h}</div>`;
    },
    err(t) { const m = document.querySelector('#acct-modal .acct-err') || (() => { const d = document.createElement('div'); d.className = 'acct-err'; document.querySelector('#acct-modal .row').before(d); return d; })(); m.textContent = t; },
    async click(e) {
      const m = document.getElementById('acct-modal'), v = id => (document.getElementById(id) || {}).value || '';
      if (e.target === m || e.target.closest('[data-a-close]')) { ui.close(); return; }
      if (e.target.closest('[data-a-back]')) { ui.view = 'main'; ui.render(); return; }
      const go = e.target.closest('[data-a-go]');
      if (go && !go.disabled) { ui.view = go.dataset.aGo; ui.render(); ui.focus(); return; }
      if (e.target.closest('[data-a-logout]') && !Account.isBusy()) { Account.logout(); changed(); ui.view = 'login'; ui.render(); ui.focus(); return; }
      const ok = e.target.closest('[data-a-ok]');
      if (!ok) return;
      const w = ok.dataset.aOk;
      if (ok.disabled) return;
      const wait = async p => { ok.disabled = true; const t = ok.textContent; ok.textContent = 'Перевіряю…'; try { return await p; } finally { ok.disabled = false; ok.textContent = t; } };
      if (w === 'name') {
        if (Account.isBusy()) return ui.err('Спершу вийдіть з кімнати');
        Account.setName(v('a-name')); changed(); ui.render(); ui.err('✓ Ім’я збережено: ' + Account.name); document.querySelector('#acct-modal .acct-err').classList.add('ok');
        return;
      }
      if (w === 'login') {
        const nm = v('a-name');
        const err = await wait(Account.loginRemote(v('a-login'), v('a-pin')));
        if (err) return ui.err(err);
        if (nm.trim()) Account.setName(nm);
        changed();
        const f = ui.after; ui.close();
        if (f) setTimeout(f, 50);
      } else if (w === 'chlogin') {
        if (Account.isBusy()) return ui.err('Спершу вийдіть з кімнати');
        if (!Account.checkPin(v('a-pin'))) return ui.err('Невірний PIN');
        const nl = normLogin(v('a-new'));
        if (!nl) return ui.err('Введіть новий логін');
        if (nl === cur.login) return ui.err('Це той самий логін');
        const err = await wait(Account.renameRemote(nl, v('a-pin')));
        if (err) return ui.err(err);
        changed(); ui.view = 'main'; ui.render();
      } else if (w === 'chpin') {
        if (Account.isBusy()) return ui.err('Спершу вийдіть з кімнати');
        if (!Account.checkPin(v('a-pin'))) return ui.err('Невірний поточний PIN');
        if (!okPin(v('a-new'))) return ui.err('Новий PIN — рівно 4 цифри');
        if (v('a-new') !== v('a-new2')) return ui.err('Нові PIN не збігаються');
        const err = await wait(Account.repinRemote(v('a-new')));
        if (err) return ui.err(err);
        changed(); ui.view = 'main'; ui.render();
      }
    },
  };
  // set/logout з коду (тести) теж оновлюють кнопку
  const _set = Account.set, _out = Account.logout;
  Account.set = function () { const r = _set.apply(Account, arguments); if (!r) ui.paint(); return r; };
  Account.logout = function () { _out(); ui.paint(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ui.mount); else ui.mount();
  // акаунт, створений до появи сервера (або без перевірки), — реєструємо тихо; якщо логін уже чужий — просимо інший
  if (API && cur && !cur.v) {
    const c0 = cur;
    api('/login', { login: c0.login, key: c0.key }).then(r => {
      if (cur !== c0) return;
      if (r.ok) { cur.v = 1; save(); return; }
      if (r.err === 'pin' && !Account.isBusy()) {
        Account.logout(); changed();
        const go = () => { ui.open(); ui.err(`Логін «${c0.login}» уже зайнятий іншим гравцем — оберіть інший.`); };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
      }
    });
  }
  root.Account = Account;

  // GitHub Pages віддає сторінку з кешу до 10 хв — після оновлення гри браузер міг показати стару версію.
  // Перевіряємо свіжу сторінку: версія скриптів інша — перезавантажуємо (лише раз).
  (function freshCheck() {
    if (!/\.github\.io$/.test(location.hostname)) return;
    const me = document.currentScript && document.currentScript.src.match(/account\.js\?v=(\d+)/);
    if (!me) return;
    fetch(location.pathname + '?fresh=' + Date.now(), { cache: 'no-store' }).then(r => r.text()).then(t => {
      const m = t.match(/account\.js\?v=(\d+)/);
      if (!m || m[1] === me[1]) return;
      let done = ''; try { done = sessionStorage.getItem('cards.reloadedFor') || ''; } catch (e) { /* ignore */ }
      // і посеред гри теж: після перезавантаження гра сама поверне в кімнату (Account.live)
      if (done === m[1]) return;
      try { sessionStorage.setItem('cards.reloadedFor', m[1]); } catch (e) { /* ignore */ }
      location.reload();
    }).catch(() => { /* ignore */ });
  })();
})(window);

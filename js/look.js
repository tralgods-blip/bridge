/* Вигляд столу й сорочки карт — спільний для всіх ігор (Брідж, Брехун). Лише локально, у кожного свій. */
(function (root) {
  'use strict';
  function loadJSON(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  // =====================================================================
  //          ВИГЛЯД: фон столу й сорочка карт (у кожного свій, лише локально)
  // =====================================================================
  const LS_LOOK = 'bridge.look', LS_LOOK_TABLE = 'bridge.look.tableImg', LS_LOOK_BACK = 'bridge.look.backImg';
  const vignette = 'radial-gradient(ellipse at 50% 40%, transparent 45%, rgba(0, 0, 0, .55))';
  const TABLES = [
    ['green', 'Зелене сукно', 'radial-gradient(ellipse at 50% 35%, #16683f, #0f5132 55%, #0a3a24)'],
    ['blue', 'Синє сукно', 'radial-gradient(ellipse at 50% 35%, #1f65a3, #134270 55%, #0a2742)'],
    ['wine', 'Бордо', 'radial-gradient(ellipse at 50% 35%, #8e2539, #5e1424 55%, #370a14)'],
    ['purple', 'Фіолетове', 'radial-gradient(ellipse at 50% 35%, #63349a, #3d1e66 55%, #220f3d)'],
    ['graphite', 'Графіт', 'radial-gradient(ellipse at 50% 35%, #50565f, #2e3238 55%, #16181c)'],
    ['wood', 'Дерево', `${vignette}, repeating-linear-gradient(90deg, rgba(255, 255, 255, .035) 0 2px, transparent 2px 11px), repeating-linear-gradient(90deg, #6e4122 0 46px, #7d4a27 46px 84px, #603719 84px 130px)`],
    ['diamond', 'Ромби', `${vignette}, conic-gradient(from 45deg, #0f5132 25%, #13603c 0 50%, #0f5132 0 75%, #13603c 0) 0 0 / 46px 46px`],
    ['night', 'Зоряне небо', 'radial-gradient(1.5px 1.5px at 30px 40px, #fff, transparent) 0 0 / 230px 230px, radial-gradient(1px 1px at 140px 90px, rgba(255, 255, 255, .8), transparent) 0 0 / 230px 230px, radial-gradient(2px 2px at 190px 180px, #ffe9a8, transparent) 0 0 / 230px 230px, radial-gradient(1px 1px at 70px 200px, #fff, transparent) 0 0 / 170px 170px, radial-gradient(ellipse at 50% 30%, #23306b, #101838 60%, #060a1c)'],
    ['sunset', 'Захід сонця', 'linear-gradient(160deg, #ff8a5c 0%, #d9466f 40%, #5b2a86 75%, #261845 100%)'],
    ['ice', 'Крига', `${vignette}, linear-gradient(135deg, #5fa8c9, #2d6f96 50%, #17425f)`],
  ];
  const BACKS = [
    ['red', 'Бордо', 'repeating-linear-gradient(45deg, #7b1e2b 0 6px, #9a2a3a 6px 12px)'],
    ['blue', 'Синя', 'repeating-linear-gradient(45deg, #1e3f7b 0 6px, #2a559a 6px 12px)'],
    ['green', 'Зелена', 'repeating-linear-gradient(45deg, #1d5a34 0 6px, #2a7a48 6px 12px)'],
    ['gold', 'Чорне золото', 'repeating-linear-gradient(45deg, transparent 0 7px, rgba(242, 193, 78, .6) 7px 8px), repeating-linear-gradient(-45deg, transparent 0 7px, rgba(242, 193, 78, .6) 7px 8px), #17171c'],
    ['check', 'Клітинка', 'conic-gradient(#c0392b 25%, #f7efe2 0 50%, #c0392b 0 75%, #f7efe2 0) 0 0 / 12px 12px'],
    ['dots', 'Горошок', 'radial-gradient(circle, #f2c14e 2.2px, transparent 2.8px) 0 0 / 11px 11px, #4a2370'],
    ['rainbow', 'Веселка', 'linear-gradient(135deg, #e74c3c, #f39c12, #f1c40f, #2ecc71, #3498db, #9b59b6)'],
    ['night', 'Нічна', 'radial-gradient(1.5px 1.5px at 6px 8px, #fff, transparent) 0 0 / 17px 17px, radial-gradient(1px 1px at 12px 3px, #ffe9a8, transparent) 0 0 / 13px 13px, linear-gradient(#1b2a66, #0b1233)'],
  ];
  const loadLook = () => ({ table: 'green', back: 'red', ...(loadJSON(LS_LOOK) || {}) });
  function lookTableBg(key) {
    if (key === 'custom') {
      const img = localStorage.getItem(LS_LOOK_TABLE);
      if (img) return `linear-gradient(rgba(0, 0, 0, .28), rgba(0, 0, 0, .38)), url("${img}") center / cover no-repeat`;
    }
    return (TABLES.find(t => t[0] === key) || TABLES[0])[2];
  }
  function lookBackBg(key) {
    if (key === 'custom') {
      const img = localStorage.getItem(LS_LOOK_BACK);
      if (img) return `url("${img}") center / cover no-repeat`;
    }
    return (BACKS.find(t => t[0] === key) || BACKS[0])[2];
  }
  function applyLook() {
    const L = loadLook();
    document.body.style.background = lookTableBg(L.table);
    document.body.style.backgroundAttachment = 'fixed';
    document.documentElement.style.setProperty('--back', lookBackBg(L.back));
  }

  // своя картинка: зменшуємо в браузері, щоб влізла в пам'ять
  function readImage(file, maxW, maxH, crop) {
    return new Promise((ok, bad) => {
      const fr = new FileReader();
      fr.onerror = bad;
      fr.onload = () => {
        const im = new Image();
        im.onerror = bad;
        im.onload = () => {
          const c = document.createElement('canvas');
          let sx = 0, sy = 0, sw = im.width, sh = im.height, w, h;
          if (crop) {   // сорочка: обрізаємо під пропорцію карти
            const r = maxW / maxH;
            if (sw / sh > r) { sw = sh * r; sx = (im.width - sw) / 2; } else { sh = sw / r; sy = (im.height - sh) / 2; }
            w = maxW; h = maxH;
          } else {
            const k = Math.min(1, maxW / sw, maxH / sh);
            w = Math.round(sw * k); h = Math.round(sh * k);
          }
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(im, sx, sy, sw, sh, 0, 0, w, h);
          ok(c.toDataURL('image/jpeg', 0.82));
        };
        im.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  function lookHTML() {
    const L = loadLook();
    const hasT = !!localStorage.getItem(LS_LOOK_TABLE), hasB = !!localStorage.getItem(LS_LOOK_BACK);
    const tile = (which, key, name, on) => `<button class="lk-tile${on ? ' on' : ''}" data-look="${which}" data-key="${key}">
        <span class="${which === 'table' ? 'lk-table' : 'lk-back back'}" data-bg="${which}:${key}"></span><small>${name}</small></button>`;
    const upload = (which, has, on) => `<label class="lk-tile lk-up${on ? ' on' : ''}">
        ${has ? `<span class="${which === 'table' ? 'lk-table' : 'lk-back back'}" data-bg="${which}:custom"></span>` : '<span class="lk-plus">＋</span>'}
        <small>${has ? 'Своя картинка' : 'Завантажити'}</small><input type="file" accept="image/*" data-upload="${which}" hidden></label>`;
    return `<h2>Вигляд столу</h2>
      <p class="muted small">Лише для вас — інші гравці бачать свій вигляд.</p>
      <h3>Фон столу</h3><div class="lk-grid">${TABLES.map(t => tile('table', t[0], t[1], L.table === t[0])).join('')}${upload('table', hasT, L.table === 'custom')}</div>
      ${hasT ? '<button class="btn link small" data-look-del="table">прибрати свою картинку столу</button>' : ''}
      <h3>Сорочка карт</h3><div class="lk-grid backs">${BACKS.map(t => tile('back', t[0], t[1], L.back === t[0])).join('')}${upload('back', hasB, L.back === 'custom')}</div>
      ${hasB ? '<button class="btn link small" data-look-del="back">прибрати свою картинку сорочки</button>' : ''}`;
  }
  function paintLookTiles(root) {
    root.querySelectorAll('[data-bg]').forEach(el => {
      const [which, key] = el.dataset.bg.split(':');
      if (which === 'table') el.style.background = lookTableBg(key);
      else el.style.setProperty('--back', lookBackBg(key));
    });
  }
  root.Look = { LS_LOOK, LS_LOOK_TABLE, LS_LOOK_BACK, TABLES, BACKS, loadLook, lookTableBg, lookBackBg, applyLook, readImage, lookHTML, paintLookTiles };
  applyLook();
})(window);

/* TURN-сервер (Metered, безкоштовний план) — пересилає дані, коли браузери не можуть з'єднатися напряму
 * (мобільний інтернет, CGNAT провайдера). Дані для фронтенду — їх і так видно в браузері кожному гравцю. */
(function () {
  const U = '05eaa9f69c1b338d4cf521a6', C = 'HZzmyOMfGBAs0lDV';
  window.TURN_SERVERS = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'turn:global.relay.metered.ca:80', username: U, credential: C },
    { urls: 'turn:global.relay.metered.ca:80?transport=tcp', username: U, credential: C },
    { urls: 'turn:global.relay.metered.ca:443', username: U, credential: C },
    { urls: 'turns:global.relay.metered.ca:443?transport=tcp', username: U, credential: C },
  ];
})();

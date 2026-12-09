/* TURN-сервери для випадків, коли браузери не можуть з'єднатися напряму (мобільний інтернет, CGNAT провайдера).
 * Безкоштовні публічні TURN (PeerJS, OpenRelay) станом на 2026-12 не працюють — сюди вписати свій, напр.:
 *   window.TURN_SERVERS = [{ urls: 'turn:xxx:3478', username: '…', credential: '…' }];
 * Порожньо — лише прямі з'єднання (STUN). */
window.TURN_SERVERS = window.TURN_SERVERS || [];

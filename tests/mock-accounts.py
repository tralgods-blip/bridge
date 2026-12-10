# Підставний сервер акаунтів для тестів (порт 8766): /login завжди ok, /rooms — як worker/accounts-worker.js (спрощено).
import json, time
from http.server import BaseHTTPRequestHandler, HTTPServer
ROOMS = {}
class H(BaseHTTPRequestHandler):
    def _h(self, code=200):
        self.send_response(code)
        self.send_header('Access-Control-Allow-Origin', self.headers.get('Origin') or '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
    def do_OPTIONS(self): self._h(204)
    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        out = {'ok': True}
        if self.path == '/rooms':
            k = d.get('login', '') + ':' + d.get('game', '')
            rooms = ROOMS.get(k, [])
            if d.get('del'): rooms = [x for x in rooms if x['code'] != d['del']]
            p = d.get('put')
            if p:
                old = next((x for x in rooms if x['code'] == p['code']), None)
                nxt = {'code': p['code'], 'role': p['role'], 'ts': p.get('ts') or int(time.time() * 1000), 'data': p.get('data') or {}}
                if old and old['role'] == 'host' and p['role'] == 'client' and not d.get('demote'): nxt = dict(old, ts=max(old['ts'], nxt['ts']))
                if old and old['role'] == 'host' and p['role'] == 'host' and old['ts'] > nxt['ts']: nxt = old
                rooms = [x for x in rooms if x['code'] != p['code']] + [nxt]
                rooms.sort(key=lambda x: -x['ts']); rooms = rooms[:8]
            ROOMS[k] = rooms
            out['rooms'] = rooms
        self._h(); self.wfile.write(json.dumps(out).encode())
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', 8766), H).serve_forever()

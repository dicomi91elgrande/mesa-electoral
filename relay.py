# -*- coding: utf-8 -*-
"""
MESA ELECTORAL - repetidor local.

Interactive envía los webhooks de uno en uno y espera la respuesta de cada uno. Contra Render eso son unos
0,2 s por evento (unos 5 por segundo): con mucho chat se acumulan y los regalos llegan con minutos de retraso.

Este repetidor corre en tu PC, contesta al instante y reenvía los eventos a Render en bloques. Además descarta
aquí mismo los comentarios que no sirven (los que no son «yo», ni un partido, ni blanco o nulo) y junta las
ráfagas de regalos normales de una misma persona (cien rosas seguidas = un regalo de 100 monedas).

  Interactive --POST--> http://127.0.0.1:3231/webhook --(bloques)--> Render /api {action: lote}

Uso:   python relay.py        (o iniciar-relay.bat)
Estado: http://127.0.0.1:3231/
"""
import http.client
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

from server import parse_body, party_of, wants_in, find_gift, tipo_of, load_gifts     # mismas reglas que el servidor

PORT = int(os.environ.get('RELAY_PORT', 3231))
REMOTO = os.environ.get('RELAY_REMOTO', 'https://mesa-electoral-r0ck.onrender.com')
TOKEN = os.environ.get('HOOK_TOKEN', '')
CADA = 0.04              # segundos que se espera para juntar lo que llega a la vez
MAX_LOTE = 150
MAX_COLA = 20000

cola, lock = [], threading.Lock()
hay = threading.Event()           # avisa al hilo de envío en cuanto entra algo: no se espera a un reloj
st = {'options': 0, 'agrupados': 0, 'recibidos': 0, 'descartados': 0, 'enviados': 0, 'lotes': 0, 'errores': 0, 'ultimo_error': '', 'desde': time.time(), 'ms_lote': 0}


def util(obj):
    """¿Merece la pena reenviarlo? Los regalos siempre; los comentarios solo si dicen algo que el juego usa."""
    event = str(obj.get('event') or '').lower()
    comment = obj.get('comment') or obj.get('message') or obj.get('text')
    if event == 'comment' or (comment is not None and 'coins' not in obj):
        return bool(party_of(comment) or wants_in(comment))
    return True


def numero(v, por_defecto=None):
    try:
        return int(float(str(v)))
    except (TypeError, ValueError):
        return por_defecto


def agrupar(lote):
    """Cien rosas seguidas de la misma persona viajan como un solo regalo de 100 monedas.

    Solo se juntan regalos normales (los que dan votos): un mitin, un atraco, etc. siguen yendo de uno en uno.
    Los comentarios no se tocan y se respeta el orden de llegada.
    """
    out, vistos = [], {}
    for o in lote:
        es_regalo = str(o.get('event') or '').lower() in ('gift', 'coins') or 'coins' in o
        gift = find_gift(o.get('giftid'), o.get('giftname')) if es_regalo else None
        coins = numero(o.get('coins')) if es_regalo else None
        if not es_regalo or coins is None or tipo_of(gift) != 'voto':
            out.append(o)
            continue
        total = coins * min(max(numero(o.get('repeat'), 1), 1), 1000)
        clave = str(o.get('username') or o.get('nickname') or '')
        if clave in vistos:
            vistos[clave]['coins'] = str(numero(vistos[clave]['coins'], 0) + total)
            st['agrupados'] += 1
        else:
            o = dict(o, coins=str(total))
            o.pop('repeat', None)
            vistos[clave] = o
            out.append(o)
    return out


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'          # conexión persistente: Interactive no tiene que reconectar en cada evento

    def log_message(self, *args):
        pass

    def responder(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.cors()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def cuerpo(self):
        if 'chunked' in (self.headers.get('Transfer-Encoding') or '').lower():
            data = b''
            while True:
                size = int((self.rfile.readline().split(b';')[0].strip() or b'0'), 16)
                if size == 0:
                    self.rfile.readline()
                    break
                data += self.rfile.read(size)
                self.rfile.readline()
            return data
        n = int(self.headers.get('Content-Length', '0') or 0)
        return self.rfile.read(n) if n else b''

    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', self.headers.get('Access-Control-Request-Headers') or 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, PUT, OPTIONS')
        self.send_header('Access-Control-Allow-Private-Network', 'true')     # Chromium lo exige para llamar a 127.0.0.1 desde una página
        self.send_header('Access-Control-Max-Age', '86400')

    def do_OPTIONS(self):
        with lock:
            st['options'] += 1
        self.send_response(204)
        self.cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        if urlparse(self.path).path == '/webhook':
            return self.do_POST()
        with lock:
            d = dict(st, en_cola=len(cola), remoto=REMOTO, segundos=round(time.time() - st['desde']))
        self.responder(d)

    def do_PUT(self):
        self.do_POST()

    def do_POST(self):
        parsed = urlparse(self.path)
        raw = self.cuerpo()
        try:
            try:
                text = raw.decode('utf-8')
            except UnicodeDecodeError:
                text = raw.decode('latin-1')
            obj = parse_body(text) if raw else {}
        except Exception:
            obj = {}
        if not isinstance(obj, dict):
            obj = {}
        if not obj:
            form = parse_qs(parsed.query)
            try:
                form.update(parse_qs(raw.decode('utf-8', 'replace')))
            except Exception:
                pass
            obj = {k: v[0] for k, v in form.items() if k != 'token'}
        with lock:
            st['recibidos'] += 1
            if obj and util(obj) and len(cola) < MAX_COLA:
                cola.append(obj)
                hay.set()
            else:
                st['descartados'] += 1
        self.responder({'ok': True})


def enviar():
    """Reenvía a Render en cuanto hay algo, por una conexión que se mantiene abierta (sin renegociar en cada envío)."""
    u = urlparse(REMOTO)
    ruta = '/api' + ('?token=' + TOKEN if TOKEN else '')
    Conn = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
    conn = None
    while True:
        hay.wait(1)
        time.sleep(CADA)                       # un instante para que lo que llega junto viaje junto
        with lock:
            lote = cola[:MAX_LOTE]
            if len(cola) <= MAX_LOTE:
                hay.clear()
        if not lote:
            continue
        try:
            t0 = time.time()
            body = json.dumps({'action': 'lote', 'eventos': agrupar(lote)}, ensure_ascii=False).encode('utf-8')
            for intento in (1, 2):             # si la conexión guardada se cerró, se abre otra y se repite una vez
                try:
                    if conn is None:
                        conn = Conn(u.netloc, timeout=10)
                    conn.request('POST', ruta, body, {'Content-Type': 'application/json', 'User-Agent': 'mesa-relay', 'Connection': 'keep-alive'})
                    resp = conn.getresponse()
                    data = resp.read()
                    break
                except Exception:
                    try:
                        conn.close()
                    except Exception:
                        pass
                    conn = None
                    if intento == 2:
                        raise
            if resp.status != 200 or not json.loads(data.decode('utf-8')).get('ok'):
                raise RuntimeError('el servidor no aceptó el lote (%s)' % resp.status)
            with lock:
                del cola[:len(lote)]
                st['enviados'] += len(lote)
                st['lotes'] += 1
                st['ms_lote'] = round((time.time() - t0) * 1000)
                if cola:
                    hay.set()
        except Exception as exc:               # Render reiniciando o sin red: se reintenta, no se pierde nada
            with lock:
                st['errores'] += 1
                st['ultimo_error'] = repr(exc)[:200]
            hay.set()
            time.sleep(1)


if __name__ == '__main__':
    load_gifts()
    threading.Thread(target=enviar, daemon=True).start()
    print(f' Repetidor de Mesa electoral en http://127.0.0.1:{PORT}/webhook  ->  {REMOTO}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()

# -*- coding: utf-8 -*-
"""
MESA ELECTORAL - simulador de presidente de mesa para TikTok LIVE.

  Interactive/TikFinity (chat/regalo) --POST--> /webhook --SSE--> juego + panel

- Juego (16:9, ventana a capturar): /
- Panel de pruebas y control:       /panel
- Widget de la cola (fuente aparte): /cola
- WebHook de Interactive:           /webhook   (POST JSON)
- Quien comenta «yo» entra a votar gratis con 1 voto (detrás de los regalos).
- Atajos (GET):                     /do/siguiente  /do/conteo  /do/pp  /do/vox  /do/psoe  /do/fa

El servidor solo clasifica y reenvía: la partida (cola, votos, atracos) vive en la página
del juego, que la guarda en localStorage. Así un reinicio del servidor no borra los votos.

Sin dependencias: solo librería estándar.   python server.py
"""
import json
import os
import queue
import random
import re
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote
from urllib.request import Request, urlopen

PORT = int(os.environ.get('PORT', 3230))
HOOK_TOKEN = os.environ.get('HOOK_TOKEN')      # opcional: protege /webhook, /api y /do con ?token=
BASE = os.path.dirname(os.path.abspath(__file__))
BOOT = str(int(time.time()))

# Regalos con efecto especial (nombre del regalo sin espacios ni mayúsculas). Cámbialos aquí.
ESPECIALES = {
    'ciberataque': ['mishkabear', 'mishka', 'ositomishka'],
    'mitin': ['confetti', 'confeti'],
    'pucherazo': ['moneygun', 'pistoladedinero'],
    'atraco': ['galaxy', 'galaxia'],
    'policia': ['giraffe', 'gerrythegiraffe', 'jirafa'],
}

# Qué palabras del chat cuentan como cada partido.
PARTIDOS = [
    ('pp', r'\bpp\b|partido popular|\bpopular\b|(?<!\w)1(?!\w)'),        # también el número: TikTok censura «pp»
    ('vox', r'\bvox\b|(?<!\w)2(?!\w)'),
    ('psoe', r'\bpsoe\b|socialista|(?<!\w)3(?!\w)'),
    ('fa', r'frente\s*amplio|\bfrente\b|\bamplio\b|\bfa\b|(?<!\w)4(?!\w)'),
    ('blanco', r'\bblanco\b'),          # voto en blanco: solo se cuenta en el ordenador
]

FILES = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/panel': ('panel.html', 'text/html; charset=utf-8'),
    '/cola': ('cola.html', 'text/html; charset=utf-8'),
    '/juego.js': ('juego.js', 'text/javascript; charset=utf-8'),
}

lock = threading.RLock()
clients = []
clients_lock = threading.Lock()
events = []              # últimos eventos, para reenviar los perdidos al reconectar
seq = 0
game_state = None        # último resumen que mandó el juego (para el panel)


def ms():
    return int(time.time() * 1000)


def log(*a):
    print(*a, flush=True)


def push(kind, keep=True, **kw):
    """Manda un evento a juego y panel."""
    global seq
    e = {'kind': kind, 't': ms()}
    e.update(kw)
    if keep:
        seq += 1
        e['id'] = seq
        events.append(e)
        del events[:-400]
    data = json.dumps(e, ensure_ascii=False)
    with clients_lock:
        for q in list(clients):
            q.put(data)
    return e


# ---------------------------------------------------------------- texto y usuarios
def plain(text):
    s = unicodedata.normalize('NFD', str(text or '').lower())
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn')


def slug(text):
    return re.sub(r'[^a-z0-9]', '', plain(text))


def norm_uid(username, nickname=''):
    u = re.sub(r'\s+', '', str(username or '').strip().lstrip('@').lower())
    if not u or '{' in u:
        u = slug(nickname)
    return u[:40] or 'anon'


def clean_name(name, uid):
    name = str(name or '').strip()
    return name[:40] if name and '{' not in name else uid


def clean_img(img):
    img = str(img or '').strip()
    if img.lower().startswith(('http%3a', 'https%3a')):     # Interactive lo manda URL-codificado
        img = unquote(img)
    return img if img.startswith('http') and '{' not in img else ''


def party_of(text):
    """Qué vota el comentario: un partido, 'blanco', 'nulo' (lo dice, o nombra dos opciones a la vez) o None."""
    s = plain(text)[:200]
    if re.search(r'\bnulo\b', s):
        return 'nulo'
    found = [pid for pid, pat in PARTIDOS if re.search(pat, s)]
    if len(found) > 1:
        return 'doble'                      # dos papeletas en el mismo sobre
    return found[0] if found else None


def wants_in(text):
    """«yo», «YO!!», «yo porfa», «yooo»… pero no una frase larga que empiece por «yo»."""
    words = re.findall(r'[^\W\d_]+', str(text or '').lower())
    return bool(words) and len(str(text)) <= 24 and re.fullmatch(r'yo+', slug(words[0])) is not None


# ---------------------------------------------------------------- regalos
GIFTS, GIFT_IDS, GIFT_NAMES = [], {}, {}


def load_gifts():
    try:
        with open(os.path.join(BASE, 'regalos.json'), 'r', encoding='utf-8') as f:
            data = json.load(f)
        GIFTS[:] = data['g']
        GIFT_IDS.update(data['ids'])
        for i, g in enumerate(GIFTS):
            GIFT_NAMES.setdefault(slug(g[0]), i)
        log(' Catálogo de regalos: %d' % len(GIFTS))
    except Exception as exc:
        log(' Sin catálogo de regalos (regalos.json):', exc)


def find_gift(gid, gname):
    gid, gname = str(gid or '').strip(), str(gname or '').strip()
    i = GIFT_IDS.get(gid)
    if i is None and gname and '{' not in gname:
        i = GIFT_NAMES.get(slug(gname))
    if i is not None:
        return {'name': GIFTS[i][0], 'img': GIFTS[i][2], 'unit': GIFTS[i][1]}
    if gname and '{' not in gname:
        return {'name': gname[:30], 'img': '', 'unit': 0}
    return None


def tipo_of(gift):
    s = slug(gift['name']) if gift else ''
    for tipo, names in ESPECIALES.items():
        if s in names:
            return tipo
    return 'voto'


def especiales_info():
    """Para la leyenda del juego: icono y precio del regalo de cada efecto."""
    out = {}
    for tipo, names in ESPECIALES.items():
        for n in names:
            i = GIFT_NAMES.get(n)
            if i is not None:
                out[tipo] = {'name': GIFTS[i][0], 'coins': GIFTS[i][1], 'img': GIFTS[i][2]}
                break
    return out


def send_gift(uid, name, img, coins, gift, n=1, tipo=None):
    coins = max(0, int(coins))
    tipo = tipo or tipo_of(gift)
    if coins <= 0 and tipo == 'voto':
        return 'sin monedas'
    push('gift', uid=uid, name=name, img=img, coins=coins, tipo=tipo, n=n,
         gift=gift['name'] if gift else 'Regalo', gimg=gift['img'] if gift else '')
    return '%s %d' % (tipo, coins)


def handle_webhook(obj):
    """Evento de Interactive/TikFinity. Devuelve una etiqueta para el log."""
    uid = norm_uid(obj.get('username') or obj.get('user'), obj.get('nickname') or '')
    if uid.startswith('zzcarga'):              # pruebas de carga: se reenvían para medir, pero el juego las ignora
        push('prueba', keep=False, uid=uid, name=str(obj.get('nickname') or ''))
        return 'prueba'
    name = clean_name(obj.get('nickname') or obj.get('nick') or obj.get('username'), uid)
    img = clean_img(obj.get('imgprofile') or obj.get('img') or obj.get('avatar') or obj.get('profilePictureUrl'))
    event = str(obj.get('event') or '').lower()
    comment = obj.get('comment') or obj.get('message') or obj.get('text')
    if event == 'comment' or (comment is not None and 'coins' not in obj):
        party = party_of(comment)
        if party:
            push('chat', uid=uid, name=name, party=party)
            return 'comment:' + party
        if wants_in(comment):                  # «yo» = entra a votar gratis con 1 voto
            push('join', uid=uid, name=name, img=img)
            return 'comment:yo'
        return 'comment:ignorado'
    if event in ('gift', 'coins') or 'coins' in obj:
        gift = find_gift(obj.get('giftid'), obj.get('giftname'))
        try:
            coins = int(float(str(obj.get('coins'))))
        except (TypeError, ValueError):        # el botón de prueba de Interactive deja {coins} vacío
            coins = (gift and gift['unit']) or 1
        try:                                   # si el webhook llega una vez por combo, trae {repeatcount}
            repeat = int(float(str(obj.get('repeat'))))
        except (TypeError, ValueError):
            repeat = 1
        repeat = min(max(repeat, 1), 1000)
        return 'gift:' + send_gift(uid, name, img, coins * repeat, gift, repeat)
    return 'ignorado'


TEST_NAMES = ['Miso', 'Vera', 'Bruno', 'Lucía', 'Dani RM', 'Nora', 'Keko99', 'Sofi', 'Tomi', 'Aitana',
              'Leo', 'Marta', 'Hugo', 'Carla', 'Pau', 'Irene', 'Nico', 'Alba', 'Izan', 'Noa']
CMDS = ('siguiente', 'conteo', 'reset')


def api_action(a, d):
    """Acciones del panel y del juego. Devuelve un error o None."""
    global game_state
    if a == 'state':
        game_state = d.get('state')
        push('state', keep=False, state=game_state)
    elif a == 'gift':
        name = str(d.get('name') or '').strip()
        if not name:
            return 'Falta el nombre'
        tipo = d.get('tipo') if d.get('tipo') in ESPECIALES else None
        gift = find_gift(None, d.get('giftname'))
        if tipo and not gift:
            info = especiales_info().get(tipo)
            gift = {'name': info['name'], 'img': info['img'], 'unit': info['coins']} if info else None
        n = min(999, max(1, int(d.get('n') or 1)))
        unit = int(d.get('coins') or 0) or (gift and gift['unit']) or 1
        send_gift(norm_uid(name), name, clean_img(d.get('img')), unit * n, gift, n, tipo)
    elif a == 'chat':
        name = str(d.get('name') or '').strip()
        party = party_of(d.get('text'))
        if name and party:
            push('chat', uid=norm_uid(name), name=name, party=party)
        elif name and wants_in(d.get('text')):
            push('join', uid=norm_uid(name), name=name, img=clean_img(d.get('img')))
        else:
            return 'Falta el nombre, o el comentario no es «yo» ni nombra un partido'
    elif a == 'test':
        for _ in range(min(20, max(1, int(d.get('n') or 5)))):
            name = random.choice(TEST_NAMES) + str(random.randint(1, 99))
            coins = random.choice([1, 1, 1, 5, 5, 10, 30, 99, 199, 500])
            send_gift(norm_uid(name), name, '', coins, None, 1, 'voto')
    elif a == 'lote':                           # varios eventos de golpe, desde el repetidor local (relay.py)
        evs = [o for o in (d.get('eventos') or []) if isinstance(o, dict)][:500]
        for o in evs:
            handle_webhook(o)
        if evs:
            recent.append({'t': ms(), 'method': 'LOTE', 'len': len(evs), 'raw': json.dumps(evs[-1], ensure_ascii=False)[:300]})
            del recent[:-10]
    elif a in CMDS:
        push('cmd', cmd=a)
    else:
        return 'Acción desconocida'
    return None


recent = []              # últimas peticiones recibidas en /webhook (diagnóstico en /debug)
bad_bodies = []


def parse_body(text, depth=0):
    """JSON normal; tolera placeholders sin comillas ("coins":{coins}) y el cuerpo enviado como cadena JSON."""
    try:
        obj = json.loads(text)
    except ValueError:
        fixed = re.sub(r':\s*\{(\w+)\}', lambda m: ': "{' + m.group(1) + '}"', text)
        fixed = re.sub(r':\s*(?=[,}])', ': null', fixed)
        obj = json.loads(fixed)
    if isinstance(obj, str) and depth < 2:
        return parse_body(obj, depth + 1)
    return obj


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self._cors()
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def token_ok(self):
        if HOOK_TOKEN and parse_qs(urlparse(self.path).query).get('token', [''])[0] != HOOK_TOKEN:
            self.send_json({'ok': False, 'error': 'token'}, 403)
            return False
        return True

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path in FILES:
            self.serve_file(*FILES[path])
        elif path.startswith('/do/'):
            name = path[4:]
            if not self.token_ok():
                return
            partido = {'pp': 'pp', 'vox': 'vox', 'psoe': 'psoe', 'fa': 'fa', 'frenteamplio': 'fa'}.get(name)
            if partido:                         # el presidente decide a mano por quien está en la mesa
                with lock:
                    push('cmd', cmd='elige', party=partido)
                self.send_json({'ok': True, 'accion': 'elige', 'partido': partido})
                return
            if name not in CMDS:
                self.send_json({'ok': False, 'error': 'Acción desconocida', 'acciones': list(CMDS) + ['pp', 'vox', 'psoe', 'fa']}, 404)
                return
            with lock:
                push('cmd', cmd=name)
            self.send_json({'ok': True, 'accion': name})
        elif path == '/events':
            self.handle_sse()
        elif path == '/config':
            self.send_json({'especiales': especiales_info()})
        elif path == '/webhook':
            self.do_POST()
        elif path == '/health':
            self.send_json({'ok': True, 'clients': len(clients)})
        elif path == '/debug':
            self.send_json({'recent': recent, 'bad_bodies': bad_bodies, 'seq': seq, 'state': game_state})
        elif path == '/avatar':
            self.serve_avatar()
        else:
            self.send_response(404)
            self.end_headers()
            self.wfile.write(b'404')

    def serve_file(self, rel, ctype):
        with open(os.path.join(BASE, rel), 'rb') as f:
            body = f.read()
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def serve_avatar(self):
        """Foto de perfil pedida con Referer de TikTok (por si el navegador no puede cargarla directa)."""
        url = (parse_qs(urlparse(self.path).query).get('u', [''])[0] or '').strip()
        parsed = urlparse(url)
        if parsed.scheme not in ('http', 'https') or not parsed.netloc:
            self.send_response(400)
            self.end_headers()
            return
        try:
            req = Request(url, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'image/*,*/*;q=0.8',
                                        'Referer': 'https://www.tiktok.com/'})
            with urlopen(req, timeout=8) as resp:
                body = resp.read(3 * 1024 * 1024 + 1)
                if len(body) > 3 * 1024 * 1024:
                    raise ValueError('avatar demasiado grande')
                ctype = resp.headers.get('Content-Type', 'image/jpeg').split(';', 1)[0]
                if not ctype.startswith('image/'):
                    ctype = 'image/jpeg'
        except Exception:
            self.send_response(502)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Cache-Control', 'public, max-age=86400')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_sse(self):
        qs = parse_qs(urlparse(self.path).query)
        try:
            since = int(qs.get('since', ['0'])[0])
        except ValueError:
            since = 0
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Connection', 'keep-alive')
        self._cors()
        self.end_headers()
        q = queue.Queue()
        with lock:
            first = [{'kind': 'hello', 'boot': BOOT, 'last': seq, 'state': game_state}]
            if qs.get('boot', [''])[0] == BOOT:       # mismo arranque: reenvía lo que se perdió
                first += [e for e in events if e['id'] > since]
            with clients_lock:
                clients.append(q)
        try:
            for e in first:
                self.wfile.write(('data: ' + json.dumps(e, ensure_ascii=False) + '\n\n').encode('utf-8'))
            self.wfile.flush()
            while True:
                try:
                    data = q.get(timeout=15)
                    self.wfile.write(('data: ' + data + '\n\n').encode('utf-8'))
                except queue.Empty:
                    self.wfile.write(b': ping\n\n')
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with clients_lock:
                if q in clients:
                    clients.remove(q)

    def read_body(self):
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
        length = int(self.headers.get('Content-Length', '0') or 0)
        return self.rfile.read(length) if length else b''

    def do_PUT(self):
        self.do_POST()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path not in ('/webhook', '/api'):
            self.send_response(404)
            self.end_headers()
            return
        if not self.token_ok():
            return
        raw = self.read_body()
        if parsed.path == '/webhook':
            recent.append({'t': ms(), 'method': self.command, 'query': parsed.query[:200],
                           'ctype': self.headers.get('Content-Type'), 'len': len(raw),
                           'raw': raw[:700].decode('latin-1')})
            del recent[:-10]
        try:
            try:
                text = raw.decode('utf-8')
            except UnicodeDecodeError:
                text = raw.decode('latin-1')
            obj = parse_body(text) if raw else {}
        except Exception:
            obj = {}
            bad_bodies.append({'t': ms(), 'path': parsed.path, 'raw': raw[:400].decode('latin-1')})
            del bad_bodies[:-10]
        if not isinstance(obj, dict):
            obj = {}
        if not obj and parsed.path == '/webhook':
            form = parse_qs(parsed.query)
            try:
                form.update(parse_qs(raw.decode('utf-8', 'replace')))
            except Exception:
                pass
            obj = {k: v[0] for k, v in form.items() if k != 'token'}
        try:
            with lock:
                if parsed.path == '/webhook':
                    res = handle_webhook(obj)
                    if res != 'comment:ignorado':
                        log('webhook:', obj.get('username'), res)
                    self.send_json({'ok': True, 'result': res})
                else:
                    err = api_action(str(obj.get('action') or ''), obj)
                    self.send_json({'ok': not err, 'error': err})
        except Exception as exc:
            log('error:', repr(exc))
            self.send_json({'ok': False, 'error': repr(exc)}, 500)


if __name__ == '__main__':
    load_gifts()
    log('=' * 60)
    log(' MESA ELECTORAL')
    log(f' Juego   : http://localhost:{PORT}/')
    log(f' Panel   : http://localhost:{PORT}/panel')
    log(f' WebHook : http://localhost:{PORT}/webhook')
    log('=' * 60)
    class Servidor(ThreadingHTTPServer):
        request_queue_size = 256      # por defecto son 5 conexiones en espera: con ráfagas se rechazaban y el reintento tardaba 4 s
        daemon_threads = True

    Servidor(('0.0.0.0', PORT), Handler).serve_forever()

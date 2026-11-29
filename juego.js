// MESA ELECTORAL - juego (Three.js). La partida vive aquí y se guarda en localStorage.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const Q = new URLSearchParams(location.search);
const PARTIDOS = [
  { id: 'pp', nombre: 'PP', color: '#1d84ce' },
  { id: 'vox', nombre: 'VOX', color: '#4fa81a' },
  { id: 'psoe', nombre: 'PSOE', color: '#e30613' },
  { id: 'fa', nombre: 'FRENTE AMPLIO', color: '#8e2a8b' },
];
const P = Object.fromEntries(PARTIDOS.map(p => [p.id, p]));
const CFG = {
  decidir: +Q.get('t') || 20,     // segundos para contestar
  atraco: +Q.get('atraco') || 60, // segundos para llamar a la policía
  ciber: 50, pucherazo: 500,
  mitin: +Q.get('mitin') || 120,  // segundos que dura un mitin (votos dobles)
  dni: +Q.get('dni') || 5,        // segundos que se ve el DNI en grande
  auto: Q.has('auto'),            // ?auto : al acabar el reloj pasa solo al siguiente
  demo: Q.has('demo') || location.protocol === 'file:',
  mudo: Q.has('mudo'),
};
const CLAVE = 'mesa-electoral-v1';
const $ = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString('es-ES');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const etq = id => `<span class="p" style="background:${P[id].color}">${P[id].nombre}</span>`;

// ------------------------------------------------------------------ reloj del juego, esperas y animaciones
let T = 0;
const timers = [], tweens = [];
const sleep = s => new Promise(r => timers.push({ t: T + s, r }));
const suave = k => k * k * (3 - 2 * k), lin = k => k;
function tween(dur, fn, ease = suave) {
  return new Promise(r => tweens.push({ t0: T, dur: Math.max(dur, 0.001), fn, ease, r }));
}

// ------------------------------------------------------------------ sonido y música (todo sintetizado, sin archivos)
// Teclas: M = música sí/no · 0 = silencio total.   ?mudo arranca en silencio.
const AJ = { musica: true, mudo: false, vMusica: .5, vEfectos: .9 };
try { Object.assign(AJ, JSON.parse(localStorage.getItem('mesa-audio') || '{}')); } catch { /* ajustes ilegibles */ }
if (CFG.mudo) AJ.mudo = true;
let ac = null, master, busM, busS, rev, ruido;
function audio() {
  if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
  try { ac = new AudioContext(); } catch { return; }
  master = ac.createGain();
  const comp = ac.createDynamicsCompressor(); comp.connect(master); master.connect(ac.destination);
  busM = ac.createGain(); busS = ac.createGain(); busM.connect(comp); busS.connect(comp);
  rev = ac.createConvolver();                                   // un poco de eco de sala
  const n = Math.floor(ac.sampleRate * 1.3), imp = ac.createBuffer(2, n, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = imp.getChannelData(c); for (let k = 0; k < n; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / n, 2.8); }
  rev.buffer = imp; const rg = ac.createGain(); rg.gain.value = .2; rev.connect(rg); rg.connect(comp);
  ruido = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  { const d = ruido.getChannelData(0); for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1; }
  const amb = ac.createBufferSource(), af = ac.createBiquadFilter(), ag = ac.createGain();   // rumor de sala
  amb.buffer = ruido; amb.loop = true; af.type = 'lowpass'; af.frequency.value = 320; ag.gain.value = .03;
  amb.connect(af); af.connect(ag); ag.connect(busS); amb.start();
  volumen(); setInterval(planificar, 90);
  ac.onstatechange = avisoSonido; avisoSonido();
}
function avisoSonido() { $('sonido').style.display = ac && ac.state === 'running' ? 'none' : ''; }
function volumen() {
  try { localStorage.setItem('mesa-audio', JSON.stringify(AJ)); } catch { /* sin almacenamiento */ }
  if (!ac) return;
  master.gain.value = AJ.mudo ? 0 : 1; busM.gain.value = AJ.musica ? AJ.vMusica * .55 : 0; busS.gain.value = AJ.vEfectos;
}
addEventListener('pointerdown', audio); addEventListener('keydown', audio);

// tono: una nota.  o = { tipo, vol, t (retardo), en (instante absoluto), f2, filtro, ataque, bus }
function tono(f, d, o = {}) {
  if (!ac || ac.state !== 'running') return;
  const t = o.en ?? ac.currentTime + (o.t || 0), osc = ac.createOscillator(), g = ac.createGain();
  osc.type = o.tipo || 'sine'; osc.frequency.setValueAtTime(f, t);
  if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, t + d);
  g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(o.vol ?? .14, t + (o.ataque ?? .006)); g.gain.exponentialRampToValueAtTime(.0001, t + d);
  osc.connect(g); let sal = g;
  if (o.filtro) { const fl = ac.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = o.filtro; g.connect(fl); sal = fl; }
  sal.connect(o.bus || busS); sal.connect(rev);
  osc.start(t); osc.stop(t + d + .05);
}
// soplo: ruido filtrado (pasos, papel, platos, aplausos).  o = { tipo, f, f2, q, vol, t, en, ataque, bus }
function soplo(d, o = {}) {
  if (!ac || ac.state !== 'running') return;
  const t = o.en ?? ac.currentTime + (o.t || 0), src = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = ruido; src.loop = true;
  fl.type = o.tipo || 'bandpass'; fl.frequency.setValueAtTime(o.f || 1500, t); fl.Q.value = o.q ?? 1;
  if (o.f2) fl.frequency.exponentialRampToValueAtTime(o.f2, t + d);
  g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(o.vol ?? .08, t + (o.ataque ?? .004)); g.gain.exponentialRampToValueAtTime(.0001, t + d);
  src.connect(fl); fl.connect(g); g.connect(o.bus || busS); if (!o.seco) g.connect(rev);
  src.start(t, Math.random() * 1.5); src.stop(t + d + .05);
}
const sfx = {
  voto() { tono(880, .12); tono(1320, .3, { t: .09 }); tono(1760, .45, { t: .18, vol: .07 }); },
  sobre() { soplo(.13, { f: 2600, f2: 900, vol: .07 }); },
  dni() { soplo(.06, { f: 3200, vol: .09 }); tono(700, .08, { tipo: 'triangle', t: .05, vol: .08 }); },
  tic() { tono(1100, .05, { tipo: 'square', vol: .05 }); },
  tictac() { tono(750, .03, { tipo: 'square', vol: .018 }); },
  tiempo() { tono(220, .55, { tipo: 'sawtooth', vol: .1, f2: 185, filtro: 1200 }); tono(233, .55, { tipo: 'sawtooth', vol: .08, filtro: 1200 }); },
  pop() { tono(480, .1, { f2: 920, vol: .07 }); },
  sello() { tono(90, .16, { f2: 45, vol: .3 }); soplo(.07, { tipo: 'lowpass', f: 700, vol: .16 }); },
  moneda() { tono(1568, .08, { tipo: 'square', vol: .045 }); tono(2093, .3, { tipo: 'square', vol: .045, t: .07 }); },
  paso(v = 1) { soplo(.07, { tipo: 'lowpass', f: 240, vol: .1 * v, seco: true }); },
  hack() { for (let i = 0; i < 14; i++) tono(200 + Math.random() * 1800, .07, { tipo: 'sawtooth', vol: .07, t: i * .06 }); soplo(1.1, { f: 200, f2: 4000, vol: .05, q: 4 }); },
  alarma() { for (let i = 0; i < 6; i++) tono(i % 2 ? 660 : 880, .22, { tipo: 'square', vol: .08, t: i * .22, filtro: 2500 }); },
  sirena() { for (let i = 0; i < 4; i++) { tono(650, .32, { tipo: 'sawtooth', vol: .07, t: i * .64, f2: 980, filtro: 1800 }); tono(980, .32, { tipo: 'sawtooth', vol: .07, t: i * .64 + .32, f2: 650, filtro: 1800 }); } },
  dinero() { soplo(.05, { tipo: 'highpass', f: 6000, vol: .07 }); tono(1319, .08, { tipo: 'square', vol: .06, t: .04 }); tono(1760, .1, { tipo: 'square', vol: .06, t: .12 }); tono(2637, .7, { vol: .07, t: .2 }); },
  mal() { tono(300, .35, { tipo: 'sawtooth', vol: .1, f2: 120, filtro: 1400 }); },
  triste() { [392, 370, 349].forEach((f, i) => tono(f, .34, { tipo: 'sawtooth', vol: .09, t: i * .36, filtro: 1100 })); tono(330, 1.1, { tipo: 'sawtooth', vol: .09, t: 1.08, f2: 300, filtro: 1100 }); },
  bien() { [523, 659, 784, 1047].forEach((f, i) => tono(f, .22, { tipo: 'triangle', vol: .11, t: i * .1 })); },
  fanfarria() {
    [523, 523, 523, 698, 880, 784, 880, 1047].forEach((f, i) => {
      tono(f, i === 7 ? 1.1 : .17, { tipo: 'sawtooth', vol: .09, t: i * .16, filtro: 2600 });
      tono(f * 1.26, i === 7 ? 1.1 : .17, { tipo: 'triangle', vol: .06, t: i * .16 });
    });
    soplo(.9, { tipo: 'highpass', f: 5000, vol: .07, t: 1.12 });
  },
  aplauso(d = 5) { for (let i = 0; i < d * 45; i++) { const t = Math.random() * d; soplo(.035, { f: 1400 + Math.random() * 2600, vol: (.015 + Math.random() * .03) * (1 - t / d * .6), t, q: .8 }); } },
  redoble(d = 2) { const n = Math.floor(d * 24); for (let i = 0; i < n; i++) soplo(.045, { f: 950, vol: .025 + i / n * .05, t: i / 24, q: 1.5 }); soplo(.7, { tipo: 'highpass', f: 5200, vol: .08, t: d }); tono(110, .3, { f2: 50, vol: .2, t: d }); },
};

// música de fondo: bossa tranquila, y más tensa mientras hay una urna robada
const MUS = { i: 0, sig: 0, mel: [] };
const HZ = n => 440 * 2 ** ((n - 69) / 12);
const PROG = {
  calma: [[48, [60, 64, 67, 71]], [45, [57, 60, 64, 67]], [50, [57, 60, 65, 69]], [43, [55, 59, 62, 65]]],
  tension: [[45, [57, 60, 64]], [41, [57, 60, 65]], [50, [57, 62, 65]], [40, [56, 59, 64]]],
};
const ESCALA = [67, 69, 72, 74, 76, 79, 81, 84];
function nuevaMelodia() {
  let k = 2 + Math.floor(Math.random() * 3);
  MUS.mel = Array.from({ length: 64 }, (_, i) => {
    const fuerte = i % 4 === 0, r = Math.random();
    if (r > (fuerte ? .6 : i % 2 === 0 ? .28 : .08)) return null;
    k = clamp(k + Math.floor(Math.random() * 5) - 2, 0, ESCALA.length - 1);
    return ESCALA[k];
  });
}
function planificar() {
  if (!ac || ac.state !== 'running' || !AJ.musica || AJ.mudo) { MUS.sig = 0; return; }
  const modo = robos.some(r => !r.resuelto) ? 'tension' : 'calma';
  const s = 60 / (modo === 'tension' ? 132 : 100) / 4;
  if (MUS.sig < ac.currentTime) MUS.sig = ac.currentTime + .06;
  while (MUS.sig < ac.currentTime + .35) { paso16(MUS.i, MUS.sig, modo, s); MUS.i = (MUS.i + 1) % 64; MUS.sig += s; }
}
function paso16(i, t, modo, s) {
  if (i === 0 || !MUS.mel.length) nuevaMelodia();
  const st = i & 15, [bajo, acorde] = PROG[modo][i >> 4], v = fase === 'conteo' ? .45 : 1, M = { bus: busM, en: t };
  if (modo === 'calma') {
    if (st === 0 || st === 8) tono(HZ(bajo), s * 5, { ...M, tipo: 'triangle', vol: .2 * v, filtro: 500 });
    if (st === 6 || st === 14) tono(HZ(bajo + 7), s * 2, { ...M, tipo: 'triangle', vol: .15 * v, filtro: 500 });
    if ([0, 3, 6, 10, 12].includes(st)) for (const n of acorde) tono(HZ(n), s * 3.2, { ...M, tipo: 'triangle', vol: .04 * v, filtro: 1700, ataque: .012 });
    if (st % 2 === 0) soplo(.03, { ...M, tipo: 'highpass', f: 7500, vol: (st % 4 === 2 ? .035 : .018) * v, seco: true });
    if (st === 0 || st === 8 || st === 11) tono(105, .13, { ...M, f2: 46, vol: .2 * v });
    if (st === 4 || st === 12 || st === 15) soplo(.045, { ...M, f: 1900, vol: .045 * v, q: 3 });
    const n = MUS.mel[i]; if (n) tono(HZ(n), s * 2.6, { ...M, vol: .05 * v, ataque: .02 });
  } else {
    if (st % 2 === 0) tono(HZ(bajo), s * 1.6, { ...M, tipo: 'sawtooth', vol: .13 * v, filtro: 320 });
    if (st === 0 || st === 6 || st === 12) for (const n of acorde) tono(HZ(n), s * 2.4, { ...M, tipo: 'sawtooth', vol: .03 * v, filtro: 950 });
    soplo(.025, { ...M, tipo: 'highpass', f: 8000, vol: (st % 2 ? .012 : .03) * v, seco: true });
    if (st % 4 === 0) tono(110, .13, { ...M, f2: 46, vol: .24 * v });
    if (st === 4 || st === 12) soplo(.09, { ...M, f: 1300, vol: .09 * v, q: 1.2 });
    if (st % 4 === 2) tono(HZ(st % 8 === 2 ? 81 : 80), s * 1.5, { ...M, vol: .035 * v });
  }
}

// ------------------------------------------------------------------ escena
const canvas = $('c'), marco = $('marco'), capa = $('capa');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (err) {
  $('error').style.display = 'flex';
  $('error').textContent = 'No se pudo iniciar WebGL en este navegador: ' + err.message;
  throw err;
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = .7;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#5d6470');
{ // luz ambiente con reflejos (da brillo a suelo, cristal y madera)
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  pmrem.dispose();
}
const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 60);
const CAM = new THREE.Vector3(-0.15, 1.74, 0.95);
const MIRA = new THREE.Vector3(-0.15, 1.12, -2.2);
const mira = MIRA.clone();
camera.position.copy(CAM);
let W = 1280, H = 720;
function ajustar() {
  W = marco.clientWidth; H = marco.clientHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(W, H, false);
}
addEventListener('resize', ajustar); ajustar();

const mats = new Map();
function mat(color, extra) {
  if (extra) return new THREE.MeshStandardMaterial({ color, roughness: .85, ...extra });
  if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({ color, roughness: .85 }));
  return mats.get(color);
}
function box(w, h, d, color, extra) {
  const menor = Math.min(w, h, d);
  const geo = menor < .035 ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 3, Math.min(.025, menor * .3));
  const m = new THREE.Mesh(geo, mat(color, extra));
  m.castShadow = m.receiveShadow = true;
  return m;
}
function capsula(r, l, color, extra) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 6, 16), mat(color, extra)); m.castShadow = true; return m;
}
function esfera(r, color, extra) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18), mat(color, extra)); m.castShadow = true; return m;
}
// cilindro o cápsula tendido entre dos puntos
function tubo(a, b, r, color, recto = false) {
  const d = b.clone().sub(a), l = d.length();
  const geo = recto ? new THREE.CylinderGeometry(r, r, l, 20) : new THREE.CapsuleGeometry(r, l, 6, 18);
  const m = new THREE.Mesh(geo, mat(color, { roughness: color === '#e0ac7e' ? .6 : .9 })); m.castShadow = true;
  m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  scene.add(m); return m;
}
// mano apoyada en la mesa: palma abajo, dedos hacia -Z, pulgar hacia dentro (lado = 1 derecha, -1 izquierda)
function manoPlana(piel, lado) {
  const g = new THREE.Group(), M = { roughness: .6 };
  const palma = esfera(.05, piel, M); palma.scale.set(.95, .38, 1.05); en(palma, 0, 0, 0, g);
  [.062, .072, .068, .052].forEach((largo, i) => {
    const x = (-.033 + i * .022) * -lado;                      // índice junto al pulgar
    const dedo = capsula(.0105, largo - .02, piel, M); dedo.rotation.set(Math.PI / 2 - .1, 0, 0); dedo.rotation.y = (i - 1.5) * .07 * lado;
    dedo.rotation.order = 'YXZ'; en(dedo, x, -.002, -.045 - largo / 2, g);
    en(esfera(.0112, piel, M), x, .004, -.04, g);              // nudillo
  });
  const pulgar = capsula(.0125, .04, piel, M); pulgar.rotation.order = 'YXZ'; pulgar.rotation.set(Math.PI / 2, lado * .9, 0);
  en(pulgar, -lado * .058, -.002, -.012, g);
  return g;
}
// Pistola para la mano de un personaje: el cañón apunta hacia -Y (donde apuntan los dedos) y la empuñadura baja hacia -Z.
function pistola() {
  const g = new THREE.Group(), ACERO = { metalness: .85, roughness: .32 }, GOMA = { roughness: .95 };
  const emp = box(.036, .058, .12, '#16161a', GOMA); emp.rotation.x = .22; en(emp, 0, .004, -.035, g);          // empuñadura
  for (const z of [-.005, -.03, -.055, -.08]) en(box(.039, .05, .006, '#2a2a30', GOMA), 0, .004 + z * .22, z, g).rotation.x = .22;   // estrías
  en(box(.03, .035, .012, '#101014', ACERO), 0, .016, -.098, g);                                                // base del cargador
  en(box(.032, .215, .03, '#2b2d33', ACERO), 0, -.085, .036, g);                                                // armazón
  en(box(.036, .225, .034, '#aab0bb', ACERO), 0, -.082, .066, g);                                               // corredera
  for (let k = 0; k < 5; k++) en(box(.038, .005, .03, '#7d838e', ACERO), 0, .008 - k * .011, .066, g);          // estrías de la corredera
  en(box(.037, .03, .012, '#191a1e', ACERO), 0, -.08, .072, g);                                                 // ventana de expulsión
  const boca = new THREE.Mesh(new THREE.CylinderGeometry(.011, .011, .012, 16), mat('#7a7d86', ACERO)); en(boca, 0, -.199, .066, g);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.0065, .0065, .014, 12), mat('#050505')), 0, -.2, .066, g);       // ánima
  const guarda = new THREE.Mesh(new THREE.TorusGeometry(.021, .0045, 8, 20), mat('#2b2d33', ACERO)); guarda.rotation.y = Math.PI / 2; en(guarda, 0, -.05, .004, g);
  const gatillo = box(.008, .008, .026, '#111', ACERO); gatillo.rotation.x = -.35; en(gatillo, 0, -.046, .006, g);
  en(box(.006, .012, .01, '#111'), 0, -.185, .088, g); en(box(.02, .01, .01, '#111'), 0, .02, .088, g);          // punto de mira y alza
  en(box(.012, .02, .02, '#191a1e', ACERO), 0, .034, .058, g);                                                  // martillo
  return g;
}
// megáfono para la mano: la boca ancha mira hacia -Y (hacia donde apuntan los dedos)
function megafono() {
  const g = new THREE.Group();
  const cono = new THREE.Mesh(new THREE.CylinderGeometry(.03, .1, .22, 24, 1, true), mat('#f4f4f4', { roughness: .4, side: THREE.DoubleSide })); en(cono, 0, -.14, 0, g);
  const aro = new THREE.Mesh(new THREE.TorusGeometry(.1, .012, 8, 26), mat('#d11f2e', { roughness: .4 })); aro.rotation.x = Math.PI / 2; en(aro, 0, -.25, 0, g);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.036, .036, .07, 18), mat('#d11f2e', { roughness: .4 })), 0, 0, 0, g);
  en(box(.03, .04, .1, '#2a2a30'), 0, -.03, -.06, g);
  return g;
}
function mano(piel) {
  const g = new THREE.Group(), M = { roughness: .6 };
  en(box(.036, .085, .078, piel, M), 0, -.012, 0, g);
  for (let i = 0; i < 4; i++) {
    const largo = .046 - Math.abs(i - 1.4) * .007;
    const dedo = capsula(.0115, largo, piel, M); dedo.rotation.x = .12 - i * .05;
    en(dedo, 0, -.062 - largo / 2, .03 - i * .02, g);
  }
  const pulgar = capsula(.0135, .034, piel, M); pulgar.rotation.x = -.75; en(pulgar, 0, -.03, .054, g);
  return g;
}
let sombraTex = null;
function sombraBlob(ancho, fondo = ancho, fuerza = .55) {
  sombraTex = sombraTex || lienzo(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(.55, 'rgba(0,0,0,.45)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(ancho, fondo), new THREE.MeshBasicMaterial({ map: sombraTex, transparent: true, opacity: fuerza, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.renderOrder = 1; return m;
}
function en(obj, x, y, z, padre = scene) { obj.position.set(x, y, z); padre.add(obj); return obj; }
function lienzo(w, h, pintar) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  pintar(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function cartel(w, h, tex, basico = false) {
  const M = basico ? THREE.MeshBasicMaterial : THREE.MeshStandardMaterial;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new M({ map: tex }));
}
function textoAjustado(g, txt, x, y, maxW, px, peso = '800') {
  do { g.font = `${peso} ${px}px "Segoe UI", Arial, sans-serif`; px -= 2; } while (g.measureText(txt).width > maxW && px > 10);
  g.fillText(txt, x, y);
}

// madera con veta, pintada a mano
function madera(base, veta, rep = 1) {
  const t = lienzo(512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = veta; g.globalAlpha = .08 + Math.random() * .22; g.lineWidth = 1 + Math.random() * 3;
      const y = Math.random() * h, a = 6 + Math.random() * 10;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x / 70 + i) * a);
      g.stroke();
    }
    g.globalAlpha = 1;
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep); return t;
}
const MADERA = { map: madera('#b9895a', '#6e4a28'), roughness: .55 };
const MADERA_OSC = { map: madera('#8a623c', '#4a2f18'), roughness: .6 };

// luces
scene.add(new THREE.HemisphereLight(0xfff8ee, 0x8f8878, .3));
const sol = new THREE.DirectionalLight(0xffe9c8, 2.6);
sol.position.set(-5, 8, 3); sol.castShadow = true;
sol.shadow.mapSize.set(2048, 2048);
Object.assign(sol.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 26 });
sol.shadow.bias = -0.0004; sol.shadow.normalBias = .02;
scene.add(sol); sol.target.position.set(0, 0, -5); scene.add(sol.target);

const PUERTA = { x: 3.2, z: -9.2 };
const MESA = { x: 0.15, z: -2.5 };
const URNA_Z = -1.45, MESA_Y = 0.785;
const NULOS = { x: 1.3, z: -1.02 };       // papelera de votos nulos

(function sala() {
  // suelo de baldosas
  const suelo = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), new THREE.MeshStandardMaterial({
    roughness: .28, metalness: 0, envMapIntensity: .9,
    map: (() => {
      const t = lienzo(512, 512, (g) => {
        for (let i = 0; i < 4; i++) {
          const x = (i % 2) * 256, y = (i >> 1) * 256;
          g.fillStyle = (i === 0 || i === 3) ? '#cdbb9c' : '#bca988'; g.fillRect(x, y, 256, 256);
          for (let k = 0; k < 260; k++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '60,40,20'},${Math.random() * .07})`; g.fillRect(x + Math.random() * 256, y + Math.random() * 256, 2 + Math.random() * 14, 2 + Math.random() * 14); }
          g.strokeStyle = 'rgba(70,55,40,.55)'; g.lineWidth = 4; g.strokeRect(x, y, 256, 256);
        }
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10); return t;
    })(),
  }));
  suelo.rotation.x = -Math.PI / 2; suelo.position.set(0, 0, -5); suelo.receiveShadow = true; scene.add(suelo);
  const techo = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), mat('#f4f1ea'));
  techo.rotation.x = Math.PI / 2; techo.position.set(0, 3.8, -5); scene.add(techo);
  for (const x of [-3.5, 0, 3.5]) for (const z of [-3, -6.5])
    en(new THREE.Mesh(new THREE.BoxGeometry(1.6, .05, .5), new THREE.MeshBasicMaterial({ color: '#fffbe8' })), x, 3.77, z);

  // pared del fondo, con el hueco de la puerta
  const tramo = (x0, x1, y0, y1) => {
    en(box(x1 - x0, y1 - y0, .2, '#efe6cf'), (x0 + x1) / 2, (y0 + y1) / 2, PUERTA.z - .1);
    if (y0 === 0) en(box(x1 - x0, 1.05, .22, '#6f9b82'), (x0 + x1) / 2, .525, PUERTA.z - .1);
  };
  tramo(-8, PUERTA.x - .7, 0, 3.8); tramo(PUERTA.x + .7, 8, 0, 3.8); tramo(PUERTA.x - .7, PUERTA.x + .7, 2.35, 3.8);
  en(box(.1, 2.4, .26, '#5b4028'), PUERTA.x - .72, 1.2, PUERTA.z - .1);
  en(box(.1, 2.4, .26, '#5b4028'), PUERTA.x + .72, 1.2, PUERTA.z - .1);
  en(box(1.54, .1, .26, '#5b4028'), PUERTA.x, 2.4, PUERTA.z - .1);
  const bisagra = new THREE.Group(); bisagra.rotation.y = 1.83; en(bisagra, PUERTA.x + .66, 0, PUERTA.z + .03);
  en(box(1.32, 2.3, .05, '#ffffff', MADERA_OSC), -.66, 1.16, 0, bisagra);
  for (const y of [.62, 1.7]) for (const z of [-.028, .028]) en(box(1.0, y < 1 ? .8 : .95, .012, '#6f4a2a', { roughness: .7 }), -.66, y, z, bisagra);   // cuarterones
  const LAT = { metalness: .9, roughness: .25 };
  for (const z of [-.06, .06]) {                                            // manilla por las dos caras
    en(box(.05, .16, .012, '#c9a227', LAT), -1.2, 1.05, z * .55, bisagra);
    const pomo = capsula(.014, .1, '#c9a227', LAT); pomo.rotation.z = Math.PI / 2; en(pomo, -1.15, 1.07, z, bisagra);
  }
  for (const y of [.35, 1.16, 1.95]) en(box(.03, .12, .03, '#8d8d8d', { metalness: .8, roughness: .3 }), PUERTA.x + .665, y, PUERTA.z + .035);   // pernios
  en(box(1.4, .02, .26, '#6b6f78', { roughness: .5 }), PUERTA.x, .01, PUERTA.z - .1);                                               // umbral
  en(box(16, 3.8, .2, '#8f97a3'), 0, 1.9, -12.5);            // pasillo tras la puerta
  const salida = cartel(.9, .28, lienzo(256, 80, (g, w, h) => {
    g.fillStyle = '#0a8f3c'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 44px Arial'; g.fillText('ENTRADA', w / 2, h / 2 + 2);
  }), true);
  en(salida, PUERTA.x, 2.72, PUERTA.z + .02);

  en(box(16, 3.8, .2, '#efe6cf'), 0, 1.9, 3.1); en(box(16, 1.05, .22, '#6f9b82'), 0, .525, 3.09);   // pared a la espalda del presidente
  // paredes laterales y ventanas
  for (const s of [-1, 1]) {
    en(box(.2, 3.8, 16, '#efe6cf'), s * 7.1, 1.9, -5);
    en(box(.22, 1.05, 16, '#6f9b82'), s * 7.09, .525, -5);
  }
  for (const z of [-2.5, -5.5]) {
    en(new THREE.Mesh(new THREE.BoxGeometry(.05, 1.4, 2), new THREE.MeshBasicMaterial({ color: '#cfeaff' })), -6.97, 2.2, z);
    en(box(.08, 1.5, .08, '#fff'), -6.95, 2.2, z); en(box(.08, .08, 2.1, '#fff'), -6.95, 2.2, z);
  }

  // cartel, pizarra y decoración
  en(cartel(3.6, 1.15, lienzo(1024, 328, (g, w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#12284a'; g.fillRect(0, 0, w, 64);
    g.fillStyle = '#ffc400'; g.fillRect(0, 64, w, 10);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.font = '700 36px Arial'; g.fillText('ELECCIONES TIKTOK', w / 2, 34);
    g.fillStyle = '#12284a'; textoAjustado(g, 'COLEGIO ELECTORAL', w / 2, 160, w - 90, 104, '900');
    g.font = '700 54px Arial'; g.fillText('MESA 1 · SECCIÓN 001', w / 2, 262);
  })), -1.3, 2.75, PUERTA.z + .01);
  en(box(3, 1.4, .08, '#5a4630'), -5, 1.95, PUERTA.z + .04); en(box(2.8, 1.2, .1, '#23463a'), -5, 1.95, PUERTA.z + .05);
  // cabina de votación
  const cab = new THREE.Group(); en(cab, -5.4, 0, -6.2);
  en(box(1.3, 2.1, .06, '#e8e8e8'), 0, 1.05, -.6, cab); en(box(.06, 2.1, 1.2, '#e8e8e8'), -.65, 1.05, 0, cab); en(box(.06, 2.1, 1.2, '#e8e8e8'), .65, 1.05, 0, cab);
  en(box(1.22, 1.5, .03, '#5f7fa8'), 0, 1.3, .58, cab);
  // mesa de papeletas
  en(box(1.8, .06, .8, '#ffffff', MADERA), 5.6, .78, -5.2); en(box(1.7, .74, .7, '#ffffff', MADERA_OSC), 5.6, .38, -5.2);
  PARTIDOS.forEach((p, i) => en(box(.3, .1 + i * .02, .42, '#fafafa'), 4.95 + i * .43, .86, -5.2));
  PARTIDOS.forEach((p, i) => en(box(.3, .012, .1, p.color), 4.95 + i * .43, .92 + i * .01, -5.05));
  // banco y planta
  en(box(2.2, .08, .45, '#ffffff', MADERA_OSC), -5.6, .45, -2.6); en(box(2.2, .4, .06, '#ffffff', MADERA_OSC), -5.6, .25, -2.6);
  en(box(.45, .5, .45, '#a5552f'), 5.9, .25, -8.3);
  for (const [dx, dy, dz, r] of [[0, 1.0, 0, .42], [.25, 1.25, .1, .3], [-.22, 1.3, -.08, .3], [.02, 1.55, 0, .26]]) en(esfera(r, '#2f7d3b', { roughness: .9 }), 5.9 + dx, dy, -8.3 + dz);

  // manchas de sol de las ventanas en el suelo
  for (const z of [-2.5, -5.5]) {
    const luz = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.9), new THREE.MeshBasicMaterial({ color: '#fff2c4', transparent: true, opacity: .2, blending: THREE.AdditiveBlending, depthWrite: false }));
    luz.rotation.x = -Math.PI / 2; luz.rotation.z = .12; en(luz, -4.3, .012, z + .5);
  }
  // rodapié, reloj y postes
  for (const [x0, x1] of [[-8, PUERTA.x - .77], [PUERTA.x + .77, 8]]) en(box(x1 - x0, .12, .04, '#5a7d69'), (x0 + x1) / 2, 1.09, PUERTA.z + .02);   // moldura, cortada en el hueco de la puerta
  const reloj = new THREE.Mesh(new THREE.CylinderGeometry(.3, .3, .05, 32), mat('#f7f7f2')); reloj.rotation.x = Math.PI / 2; en(reloj, 1.6, 2.85, PUERTA.z + .03);
  en(new THREE.Mesh(new THREE.TorusGeometry(.3, .025, 10, 36), mat('#1d2536', { roughness: .3 })), 1.6, 2.85, PUERTA.z + .055);
  const aguja = box(.02, .2, .01, '#111'); aguja.rotation.z = -.9; en(aguja, 1.67, 2.9, PUERTA.z + .065); en(box(.02, .14, .01, '#111'), 1.6, 2.92, PUERTA.z + .065);
  const LATON = { metalness: .9, roughness: .25 };
  for (const z of [-4.4, -6.4, -8.4]) {
    const poste = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, .95, 14), mat('#c9a227', LATON)); poste.castShadow = true; en(poste, 4.5, .475, z);
    const pie = new THREE.Mesh(new THREE.CylinderGeometry(.17, .19, .04, 20), mat('#c9a227', LATON)); pie.castShadow = true; en(pie, 4.5, .02, z);
    en(esfera(.05, '#c9a227', LATON), 4.5, .97, z);
    if (z > -8) en(box(.04, .06, 2, '#a3182a'), 4.5, .88, z - 1);
  }
  // sobre la mesa: tacos de papeletas, sello y botella
  en(box(.2, .05, .14, '#fbfbf5'), .75, MESA_Y + .025, -1.05).rotation.y = .2; en(box(.2, .04, .14, '#fbfbf5'), 1.0, MESA_Y + .02, -1.02).rotation.y = -.15;
  const sello = new THREE.Mesh(new THREE.CylinderGeometry(.03, .04, .09, 14), mat('#3a2a1c')); sello.castShadow = true; en(sello, -.6, MESA_Y + .045, -1.03);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.035, .035, .2, 16), new THREE.MeshPhysicalMaterial({ color: '#bfe6ff', transparent: true, opacity: .45, roughness: .05, clearcoat: 1, envMapIntensity: 2 })), 1.55, MESA_Y + .1, -1.15);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .03, 12), mat('#2f6fd0')), 1.55, MESA_Y + .215, -1.15);

  // papelera de votos nulos, sobre la mesa
  const cubo = new THREE.Mesh(new THREE.CylinderGeometry(.1, .08, .17, 24, 1, true), mat('#8f1d1d', { roughness: .5, side: THREE.DoubleSide })); cubo.castShadow = true;
  en(cubo, NULOS.x, MESA_Y + .085, NULOS.z);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.08, .08, .01, 24), mat('#5c1010')), NULOS.x, MESA_Y + .006, NULOS.z);
  const rot = cartel(.15, .05, lienzo(256, 86, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#8f1d1d'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 60px Arial'; g.fillText('NULOS', w / 2, h / 2 + 3); }), true);
  en(rot, NULOS.x - .012, MESA_Y + .095, NULOS.z + .1).rotation.y = -.12;

  // mesa del presidente
  en(box(4.0, .06, 1.0, '#ffffff', { ...MADERA, map: madera('#b9895a', '#6e4a28', 2) }), -0.2, MESA_Y - .03, -1.4);
  en(box(4.0, .72, .05, '#ffffff', MADERA_OSC), -0.2, .38, -1.88);
  en(cartel(1.5, .34, lienzo(512, 116, (g, w, h) => {
    g.fillStyle = '#12284a'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffc400'; g.fillRect(0, h - 10, w, 10);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '800 54px Arial'; g.fillText('MESA ELECTORAL', w / 2, h / 2 - 4);
  })), -0.2, .5, -1.91).rotation.y = Math.PI;
  // lo que tiene delante el presidente: censo, boli y sus manos
  const censo = cartel(.5, .34, lienzo(256, 176, (g, w, h) => {
    g.fillStyle = '#fdfdf8'; g.fillRect(0, 0, w, h); g.fillStyle = '#12284a'; g.font = '800 18px Arial'; g.fillText('CENSO ELECTORAL', 12, 24);
    g.fillStyle = '#9aa'; for (let y = 42; y < h - 8; y += 14) g.fillRect(12, y, 160 + (y * 37 % 70), 5);
  }));
  censo.rotation.x = -Math.PI / 2; en(censo, -0.15, MESA_Y + .009, -1.06);
  Object.assign(censo.material, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });   // evita el parpadeo contra la mesa
  const boli = box(.012, .012, .16, '#1b3fa8'); boli.rotation.y = .5; en(boli, .2, MESA_Y + .017, -1.05);
  { const torso = capsula(.2, .35, '#27344f', { roughness: .9 }); torso.scale.set(1.35, 1, .8); en(torso, -0.15, 1.02, 1.02); }
  for (const s of [-1, 1]) {
    // brazo completo: hombro -> codo -> muñeca, para que no se vea cortado al mirar hacia abajo
    const W = new THREE.Vector3(-0.15 + s * .43, .845, -.88), E = new THREE.Vector3(-0.15 + s * .62, .96, -.02), S = new THREE.Vector3(-0.15 + s * .3, 1.4, .95);
    tubo(E, S, .075, '#27344f'); tubo(W, E, .054, '#27344f');
    const dir = E.clone().sub(W).normalize();
    tubo(W.clone().addScaledVector(dir, -.035), W.clone().addScaledVector(dir, .05), .058, '#f4f4f4', true);       // puño de la camisa
    tubo(W.clone().addScaledVector(dir, -.1), W.clone().addScaledVector(dir, -.03), .037, '#e0ac7e', true);        // muñeca
    const m = manoPlana('#e0ac7e', s); m.rotation.y = s * .2; m.scale.setScalar(1.55);
    en(m, W.x - s * .028, MESA_Y + .028, W.z - .15);
  }
})();

// ordenador del presidente
let pantallaTex, pantallaG;
(function ordenador() {
  const g = new THREE.Group(); g.rotation.y = .42; en(g, -1.5, MESA_Y, -1.3);
  en(box(.26, .02, .18, '#2a2d33'), 0, .01, 0, g); en(box(.05, .2, .04, '#2a2d33'), 0, .11, -.03, g);
  en(box(.7, .46, .04, '#1b1d22'), 0, .43, -.02, g);
  const c = document.createElement('canvas'); c.width = 512; c.height = 320; pantallaG = c.getContext('2d');
  pantallaTex = new THREE.CanvasTexture(c); pantallaTex.colorSpace = THREE.SRGBColorSpace;
  en(new THREE.Mesh(new THREE.PlaneGeometry(.64, .4), new THREE.MeshBasicMaterial({ map: pantallaTex })), 0, .43, .002, g);
  en(box(.44, .02, .15, '#32363d'), .02, .01, .26, g);
})();

// ------------------------------------------------------------------ urnas
const urnas = {};
const URNA_X = [-0.78, -0.16, 0.46, 1.08];
PARTIDOS.forEach((pt, i) => {
  const g = new THREE.Group();
  const casa = new THREE.Vector3(URNA_X[i], MESA_Y, URNA_Z);
  g.position.copy(casa); scene.add(g);
  { const sb = sombraBlob(.95, .8, .6); Object.assign(sb.material, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); en(sb, 0, .005, 0, g); }
  en(box(.48, .02, .38, pt.color), 0, .01, 0, g);
  const geo = new THREE.BoxGeometry(.46, .42, .36);
  const cristal = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: '#eaf7ff', transparent: true, opacity: .2, roughness: .04, metalness: 0, clearcoat: 1, clearcoatRoughness: .03, envMapIntensity: 2.2, depthWrite: false }));
  cristal.renderOrder = 2; en(cristal, 0, .22, 0, g);
  en(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: '#9fb4c2' })), 0, .22, 0, g);
  const papel = box(.42, 1, .32, '#fbfbf5'); papel.castShadow = false; en(papel, 0, .02, 0, g);
  const tex = lienzo(512, 150, (c, w, h) => {
    c.fillStyle = pt.color; c.fillRect(0, 0, w, h); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    textoAjustado(c, pt.nombre, w / 2, h / 2 + 4, w - 40, 110, '900');
  });
  en(cartel(.46, .135, tex), 0, .1, .1815, g);
  const tras = cartel(.46, .135, tex); tras.rotation.y = Math.PI; en(tras, 0, .1, -.1815, g);
  const tapa = new THREE.Group(); en(tapa, 0, .43, -.19, g);
  en(box(.5, .03, .4, pt.color), 0, .015, .19, tapa); en(box(.22, .008, .025, '#0c0c0c'), 0, .033, .19, tapa);
  const chip = document.createElement('div'); chip.className = 'chip'; chip.style.setProperty('--c', pt.color);
  chip.innerHTML = `<b>${pt.nombre}</b><span>0</span>`; capa.appendChild(chip);
  urnas[pt.id] = { pt, g, casa, tapa, papel, chip, num: chip.lastChild, x: casa.x, robada: false, visto: -1 };
});
function nivelUrna(u, v) {
  const h = .39 * clamp(Math.log10(v + 1) / 3.4, 0, 1);
  u.papel.visible = v > 0; u.papel.scale.y = Math.max(h, .004); u.papel.position.y = .02 + Math.max(h, .004) / 2;
}

// ------------------------------------------------------------------ personajes
const PIEL = ['#f2c9a0', '#e6b48a', '#cf9668', '#9a6a45', '#f6d9bd', '#7a4e30'];
const ROPA = ['#d9534f', '#3f7fbf', '#e0a030', '#4caf7a', '#8e6bbf', '#e8e4da', '#d46a9c', '#2f3e55', '#5fb0c9', '#f08a3c'];
const PANT = ['#2d3a55', '#3a3a3a', '#5b4a3a', '#274060', '#6b6f78', '#1f2a2a'];
const PELO = ['#2a1a10', '#111', '#6b4423', '#c9a04e', '#8a8a8a', '#a2401f'];
const personas = new Set();
const acreditaciones = {};
function crearPersona(tipo = 'votante', op = {}) {
  const g = new THREE.Group();
  const u = g.userData = {
    piernas: [], rodillas: [], brazos: [], codos: [], codo: [null, null], abre: [null, null], pose: [null, null], ojos: [], cabeza: null,
    fase: Math.random() * 6, fase0: Math.random() * 9, mov: false, vel: 2, rot: 0, alto: 1, cada: 2.5 + Math.random() * 3, salto: 0, destino: null,
  };
  const P1 = { roughness: .62 }, T1 = { roughness: .92 }, voto = tipo === 'votante';
  const piel = pick(PIEL);
  let camisa = op.color || pick(ROPA), pant = pick(PANT);
  // estilo: forma de vestir y de peinarse
  let prenda = op.color ? pick(['chaqueta', 'sudadera', 'camisa', 'camiseta']) : voto ? pick(['camiseta', 'camiseta', 'rayas', 'chaqueta', 'sudadera', 'vestido', 'camisa']) : 'camisa';
  let manga = prenda === 'camiseta' || prenda === 'rayas' || prenda === 'vestido' ? Math.random() < .3 : true;
  if (tipo === 'ladron') camisa = pant = '#17171b';
  if (tipo === 'corrupto') camisa = pant = '#1d2536';
  if (tipo === 'policia') { camisa = '#1c3a7a'; pant = '#142447'; }
  const falda = prenda === 'vestido';
  const ancho = voto ? .88 + Math.random() * .27 : 1.05;
  const hombro = .2 * ancho + .078;
  const pierna = falda ? piel : pant, zapato = voto ? pick(['#1c1c1c', '#f0f0f0', '#5a3a22', '#2a3d66', '#b3262e']) : '#111';

  for (const s of [-1, 1]) {
    // pierna: cadera -> rodilla -> pie
    const cad = new THREE.Group(); en(cad, s * .1, .88, 0, g);
    en(capsula(.088, .26, pierna, falda ? P1 : T1), 0, -.2, 0, cad);
    const rod = new THREE.Group(); en(rod, 0, -.42, 0, cad);
    en(capsula(.072, .27, pierna, falda ? P1 : T1), 0, -.19, 0, rod);
    en(box(.15, .085, .27, zapato, { roughness: .5 }), 0, -.405, .05, rod); en(box(.16, .03, .29, '#e9e6df'), 0, -.445, .05, rod);
    u.piernas.push(cad); u.rodillas.push(rod);
    // brazo: hombro -> codo -> mano
    const br = new THREE.Group(); en(br, s * hombro, 1.44, 0, g);
    en(esfera(.068, camisa, T1), 0, 0, 0, br);
    en(capsula(.06, .16, camisa, T1), 0, -.13, 0, br);
    const codo = new THREE.Group(); en(codo, 0, -.27, 0, br);
    en(capsula(.052, .16, manga ? camisa : piel, manga ? T1 : P1), 0, -.12, 0, codo);
    if (manga && tipo !== 'ladron') en(capsula(.055, .01, prenda === 'chaqueta' || !voto ? '#f1f1f1' : camisa, T1), 0, -.225, 0, codo);
    en(mano(piel), 0, -.285, 0, codo).scale.setScalar(1.15);
    u.brazos.push(br); u.codos.push(codo);
  }

  // tronco
  const torso = capsula(.19, .34, camisa, T1); torso.scale.set(ancho * 1.12, 1, .8); en(torso, 0, 1.17, 0, g);
  const cadera = capsula(.17, .1, falda ? camisa : pant, T1); cadera.scale.set(ancho * 1.1, 1, .82); en(cadera, 0, .9, 0, g);
  const frente = .153;                                           // superficie delantera del pecho
  if (falda) {
    const f = new THREE.Mesh(new THREE.CylinderGeometry(.19 * ancho, .3 * ancho, .42, 24, 1, true), mat(camisa, { ...T1, side: THREE.DoubleSide }));
    f.scale.z = .85; en(f, 0, .78, 0, g);
  } else if (voto) en(box(.4 * ancho, .045, .3, pick(['#2b2118', '#111', '#6b4a2a'])), 0, .955, 0, g);     // cinturón
  if (prenda === 'rayas') {
    const otra = pick(['#ffffff', '#1d2536', '#f2c230']);
    for (const y of [1.02, 1.14, 1.26, 1.38]) { const r = new THREE.Mesh(new THREE.TorusGeometry(.192, .016, 8, 28), mat(otra, T1)); r.rotation.x = Math.PI / 2; r.scale.set(ancho * 1.12, .8, 1); en(r, 0, y, 0, g); }
  }
  if (prenda === 'camiseta') { const d = esfera(.07, pick(['#ffffff', '#f2c230', '#1d2536', '#e8554e']), T1); d.scale.set(1, 1, .12); en(d, 0, 1.27, frente - .012, g); }
  if (prenda === 'chaqueta' || prenda === 'camisa') {
    const interior = prenda === 'chaqueta' ? pick(['#f4f4f4', '#dfe9f5', '#f3d9d0']) : camisa;
    if (prenda === 'chaqueta') en(box(.1, .36, .02, interior), 0, 1.22, frente - .004, g);
    for (const s of [-1, 1]) { const c = box(.075, .05, .02, prenda === 'chaqueta' ? camisa : '#ffffff'); c.rotation.z = s * .5; en(c, s * .052, 1.45, frente - .03, g); }      // cuello
    if (prenda === 'camisa' && voto) for (const y of [1.08, 1.18, 1.28, 1.38]) en(esfera(.009, '#f4f4f4'), 0, y, frente + .002, g);
  }
  if (prenda === 'sudadera') {
    const capucha = esfera(.13, camisa, T1); capucha.scale.set(1.15, .8, .7); en(capucha, 0, 1.5, -.11, g);
    en(box(.2, .1, .02, camisa, { roughness: 1 }), 0, 1.03, frente - .01, g);
    for (const s of [-1, 1]) en(capsula(.006, .12, '#f1f1f1'), s * .04, 1.36, frente, g);
  }

  if (op.acreditacion) {                                         // interventor: cinta al cuello y tarjeta del partido
    const pt = op.acreditacion;
    for (const s of [-1, 1]) { const c = box(.016, .3, .008, '#f4f4f4'); c.rotation.z = s * .2; en(c, s * .038, 1.345, frente + .008, g); }
    acreditaciones[pt.id] = acreditaciones[pt.id] || lienzo(128, 168, (c, w, h) => {
      c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.fillStyle = pt.color; c.fillRect(0, 0, w, 52);
      c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; textoAjustado(c, pt.nombre, w / 2, 28, w - 12, 34, '900');
      c.fillStyle = '#1a1a1a'; c.font = '800 15px Arial'; c.fillText('INTERVENTOR', w / 2, 72);
      c.fillStyle = pt.color; c.beginPath(); c.arc(w / 2, 108, 22, 0, 7); c.fill(); c.fillRect(w / 2 - 30, 132, 60, 26);
    });
    en(box(.115, .15, .008, '#ffffff'), 0, 1.15, frente + .016, g);
    en(cartel(.108, .142, acreditaciones[pt.id]), 0, 1.15, frente + .0215, g);
    en(box(.03, .02, .012, '#9aa3ad', { metalness: .8, roughness: .3 }), 0, 1.235, frente + .018, g);
  }

  // cabeza (grupo aparte para poder girarla)
  const cab = new THREE.Group(); en(cab, 0, 1.55, 0, g); u.cabeza = cab;
  const H = (o, x, y, z) => en(o, x, y - 1.55, z, cab);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.055, .062, .13, 16), mat(piel, P1)), 0, 1.52, 0, g);
  const oscuro = tipo === 'ladron';
  const cabeza = esfera(.17, oscuro ? '#17171b' : piel, oscuro ? T1 : P1); cabeza.scale.set(1, 1.12, 1.03); H(cabeza, 0, 1.69, 0);
  if (oscuro) H(box(.25, .06, .05, piel), 0, 1.71, .135);
  else {
    for (const s of [-1, 1]) {
      H(esfera(.036, piel, P1), s * .168, 1.69, 0);
      const moflete = esfera(.032, '#e98a7f', { roughness: .8, transparent: true, opacity: .32 }); moflete.scale.z = .3; H(moflete, s * .095, 1.652, .135);
    }
    const nariz = esfera(.026, piel, P1); nariz.scale.set(.9, 1.1, 1); H(nariz, 0, 1.668, .172);
    const boca = new THREE.Mesh(new THREE.TorusGeometry(.036, .0075, 6, 14, Math.PI), mat('#7a3b33')); boca.rotation.z = Math.PI; H(boca, 0, 1.628, .158);
  }
  if (tipo !== 'corrupto') for (const s of [-1, 1]) {
    const ojo = esfera(.034, '#ffffff', { roughness: .25 }); ojo.scale.z = .55; H(ojo, s * .063, 1.715, .142);
    const iris = esfera(.021, voto ? pick(['#3a2414', '#3a2414', '#2f5d8a', '#3f6b3a', '#1c1c1c']) : '#1a1a1a', { roughness: .2 }); iris.scale.z = .6; H(iris, s * .063, 1.715, .155);
    const pupila = esfera(.011, '#0a0a0a', { roughness: .1 }); H(pupila, s * .063, 1.715, .166);
    const brillo = esfera(.005, '#ffffff'); H(brillo, s * .063 + .008, 1.722, .174);
    u.ojos.push(ojo, iris, pupila, brillo);
  }

  // pelo, barba, gafas y gorra
  if (voto || tipo === 'corrupto') {
    const mayor = voto && Math.random() < .18;
    const color = tipo === 'corrupto' ? '#15110e' : mayor ? pick(['#b9b9b9', '#e2e2e2', '#8f8f8f']) : pick(PELO), PM = { roughness: .78 };
    const peinado = tipo === 'corrupto' ? 'corto' : pick(['corto', 'corto', 'largo', 'largo', 'mono', 'coleta', 'rizado', 'calvo', 'gorra']);
    const casco = (r = .183, hasta = .52) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 26, 16, 0, Math.PI * 2, 0, Math.PI * hasta), mat(color, PM)); m.scale.set(1, 1.14, 1.04); m.rotation.x = -.32; H(m, 0, 1.7, -.006); return m; };
    if (peinado === 'corto') { casco(); const fl = esfera(.06, color, PM); fl.scale.set(1.9, .5, .6); H(fl, .02, 1.84, .1); }
    if (peinado === 'largo') { casco(); const mel = esfera(.185, color, PM); mel.scale.set(1.04, 1.5, .7); H(mel, 0, 1.57, -.085); for (const s of [-1, 1]) { const l = capsula(.04, .16, color, PM); H(l, s * .15, 1.6, .02); } }
    if (peinado === 'mono') { casco(); H(esfera(.075, color, PM), 0, 1.9, -.07); }
    if (peinado === 'coleta') { casco(); const c = capsula(.045, .2, color, PM); c.rotation.x = .5; H(c, 0, 1.64, -.2); H(esfera(.03, pick(ROPA)), 0, 1.76, -.17); }
    if (peinado === 'rizado') { casco(.186, .5); for (let k = 0; k < 13; k++) { const a = k / 13 * Math.PI * 2, alto = k % 2; H(esfera(.058, color, PM), Math.cos(a) * (alto ? .1 : .15), 1.79 + alto * .07 - (alto ? 0 : .03), Math.sin(a) * (alto ? .1 : .15) - .02); } H(esfera(.07, color, PM), 0, 1.88, -.02); }
    if (peinado === 'calvo') { const lat = new THREE.Mesh(new THREE.TorusGeometry(.165, .028, 8, 24, Math.PI * 1.25), mat(color, PM)); lat.rotation.set(Math.PI / 2, 0, Math.PI * .875 + Math.PI / 2); H(lat, 0, 1.7, -.01); }
    if (peinado === 'gorra') {
      const cg = pick(ROPA); casco(.181, .5);
      const copa = new THREE.Mesh(new THREE.SphereGeometry(.188, 24, 14, 0, Math.PI * 2, 0, Math.PI * .42), mat(cg, T1)); copa.scale.set(1, 1.1, 1.04); copa.rotation.x = -.12; H(copa, 0, 1.74, 0);
      const vis = box(.2, .016, .15, cg, T1); vis.rotation.x = .12; H(vis, 0, 1.79, .2);
    }
    if (voto && (peinado === 'corto' || peinado === 'calvo' || peinado === 'gorra') && Math.random() < .35) {       // barba o bigote
      if (Math.random() < .6) { const b = esfera(.12, color, PM); b.scale.set(1.12, .75, .95); H(b, 0, 1.6, .07); const bo = box(.06, .012, .02, '#7a3b33'); H(bo, 0, 1.628, .172); }
      else H(box(.1, .022, .02, color, PM), 0, 1.648, .165);
    }
    if (voto && Math.random() < .22) {                                                                             // gafas
      const G = { metalness: .6, roughness: .3 }, cgaf = pick(['#1a1a1a', '#7a4a1e', '#b3262e']);
      for (const s of [-1, 1]) { H(new THREE.Mesh(new THREE.TorusGeometry(.043, .006, 8, 22), mat(cgaf, G)), s * .063, 1.715, .168); const pat = box(.006, .006, .16, cgaf, G); H(pat, s * .112, 1.72, .09); }
      H(box(.04, .006, .006, cgaf, G), 0, 1.72, .172);
    }
    if (voto && Math.random() < .2) {                                                                              // bolso en bandolera
      const cb = pick(['#5a3a22', '#1d2536', '#8e2a4a']);
      en(box(.2, .17, .08, cb, { roughness: .6 }), -.26 * ancho - .03, .92, .02, g);
      const tira = box(.03, .7, .012, cb); tira.rotation.z = -.62; en(tira, -.02, 1.25, frente + .004, g);
    }
  }
  if (tipo === 'ladron') {
    const gorro = new THREE.Mesh(new THREE.SphereGeometry(.18, 20, 12, 0, Math.PI * 2, 0, Math.PI * .5), mat('#24242a', T1)); gorro.scale.y = 1.2; H(gorro, 0, 1.73, 0);
    en(pistola(), 0, -.31, 0, u.codos[1]).scale.setScalar(1.3);
    en(box(.3, .34, .12, '#2b2b31', T1), 0, 1.2, -.19, g);                                                         // mochila para el botín
    u.pose[1] = -1.25; u.codo[1] = -.2; u.abre[1] = .3;          // apunta al frente, algo de lado para que se vea el arma
  }
  if (tipo === 'corrupto') {
    H(box(.27, .055, .05, '#050505', { roughness: .1, metalness: .4 }), 0, 1.715, .15);
    en(box(.11, .34, .02, '#f2f2f2'), 0, 1.25, frente - .005, g); en(box(.045, .3, .02, '#b3131b'), 0, 1.24, frente + .007, g);
    for (const s of [-1, 1]) { const sol = box(.09, .3, .02, '#161d2b'); sol.rotation.z = -s * .28; en(sol, s * .085, 1.3, frente - .002, g); }    // solapas
    en(box(.36, .27, .09, '#4a2f1b', { roughness: .45 }), 0, -.5, 0, u.codos[0]); en(box(.08, .03, .03, '#c9a227', { metalness: .9, roughness: .3 }), 0, -.37, 0, u.codos[0]);
    en(box(.09, .045, .18, '#3fae4c'), 0, -.39, .03, u.codos[1]);
    u.codo[0] = -.05;
  }
  if (tipo === 'policia') {
    const gorra = new THREE.Mesh(new THREE.CylinderGeometry(.19, .175, .09, 24), mat('#142447', T1)); H(gorra, 0, 1.86, 0);
    H(box(.24, .02, .13, '#0c1630', { roughness: .2 }), 0, 1.825, .17);
    H(box(.06, .06, .02, '#ffc400', { metalness: .8, roughness: .3 }), 0, 1.87, .185);
    en(box(.06, .07, .02, '#ffc400', { metalness: .8, roughness: .3 }), .1, 1.34, frente, g);
    en(box(.44, .06, .32, '#0c1630'), 0, .93, 0, g); en(box(.07, .12, .05, '#0c1630'), .24, .86, .05, g);
    for (const s of [-1, 1]) en(box(.1, .03, .1, '#0c1630'), s * hombro * .8, 1.5, 0, g);                         // hombreras
    en(box(.3, .05, .012, '#d8e0ea', { metalness: .3 }), 0, 1.12, frente, g);
  }
  u.alto = voto ? .9 + Math.random() * .16 : 1.02;
  g.scale.setScalar(u.alto);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  en(sombraBlob(.85, .85, .5), 0, .012, 0, g);
  personas.add(g);
  return g;
}
function mover(p, x, z, vel = 2.6) {
  const ax = p.position.x, az = p.position.z, d = Math.hypot(x - ax, z - az), u = p.userData;
  if (d < .02) return Promise.resolve();
  u.rot = Math.atan2(x - ax, z - az); u.mov = true; u.vel = vel;
  return tween(d / vel, k => { p.position.x = ax + (x - ax) * k; p.position.z = az + (z - az) * k; }, lin).then(() => { u.mov = false; });
}
function girar(p, ang = 0) { p.userData.rot = ang; return sleep(.3); }
function eliminar(p) {
  scene.remove(p); personas.delete(p);
  for (const e of [...etiquetas]) if (e.obj === p) { e.el.remove(); etiquetas.delete(e); }
}
async function salir(p, vel = 2.8) {
  if (p.position.z > PASO.z + .5 && p.position.x < 3) await mover(p, PASO.x, PASO.z, vel);
  await mover(p, PUERTA.x, PUERTA.z + 1.1, vel);
  await mover(p, PUERTA.x + 1.4, PUERTA.z - 2, vel);
  eliminar(p);
}
function animarPersonas(dt) {
  for (const p of personas) {
    const u = p.userData;
    if (u.paseo && T >= (u.sigPaseo || 0)) {                // interventor: merodea por el lado izquierdo de la sala
      u.sigPaseo = T + 4 + Math.random() * 7;
      u.destino = { x: -4.4 + Math.random() * 3.3, z: -8 + Math.random() * 4.6, rot: .2 + Math.random() * 1.1 };
    }
    if (u.destino) {                                       // quien espera en la fila camina solo hasta su hueco
      const dx = u.destino.x - p.position.x, dz = u.destino.z - p.position.z, d = Math.hypot(dx, dz);
      const vel = u.paseo ? 1.15 : 2.4;
      if (d > .06) { const v = Math.min(d, vel * dt); p.position.x += dx / d * v; p.position.z += dz / d * v; u.rot = Math.atan2(dx, dz); u.mov = true; u.vel = vel; }
      else if (u.mov) { u.mov = false; u.rot = u.destino.rot; }
    }
    const cierra = ((T + u.fase0) % u.cada) < .12 ? .12 : 1;
    for (const o of u.ojos) o.scale.y = cierra;
    if (u.mov) u.fase += dt * u.vel * 3.6;
    const pie = Math.sin(u.fase) > 0;
    if (u.mov && pie !== u.pie && !manual) sfx.paso(clamp(1.35 + p.position.z / 7, .12, 1));
    u.pie = pie;
    const sw = u.mov ? Math.sin(u.fase) * .6 : 0, k = 1 - Math.exp(-dt * 12);
    u.piernas[0].rotation.x += (sw - u.piernas[0].rotation.x) * k;
    u.piernas[1].rotation.x += (-sw - u.piernas[1].rotation.x) * k;
    for (let i = 0; i < 2; i++) {
      const obj = u.pose[i] ?? (i ? sw : -sw) * .7;
      u.brazos[i].rotation.x += (obj - u.brazos[i].rotation.x) * k;
      const dobla = u.mov ? Math.max(0, (i ? 1 : -1) * Math.cos(u.fase)) * 1.0 + .08 : .02;      // la rodilla se dobla al adelantar la pierna
      u.rodillas[i].rotation.x += (dobla - u.rodillas[i].rotation.x) * k;
      const codo = u.codo[i] ?? (u.pose[i] != null ? -.45 : u.mov ? -.55 : -.14);
      u.codos[i].rotation.x += (codo - u.codos[i].rotation.x) * k;
      u.brazos[i].rotation.z = u.abre[i] ?? (i ? 1 : -1) * (u.mov ? .06 : .09);                                  // brazos algo separados del cuerpo
    }
    if (u.cabeza) {                                           // la cabeza mira alrededor mientras espera
      const mira = u.mov ? 0 : Math.sin(T * .45 + u.fase0 * 3) * .38;
      u.cabeza.rotation.y += (mira - u.cabeza.rotation.y) * (1 - Math.exp(-dt * 3));
      u.cabeza.rotation.x = u.mov ? Math.sin(u.fase * 2) * .03 : Math.sin(T * .8 + u.fase0) * .03;
    }
    p.position.y = (u.mov ? Math.abs(Math.sin(u.fase)) * .035 : 0) + u.salto;
    p.rotation.z = u.mov ? 0 : Math.sin(T * 1.1 + u.fase0) * .014;      // balanceo al esperar
    let d = u.rot - p.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    p.rotation.y += d * (1 - Math.exp(-dt * 10));
  }
}

// ------------------------------------------------------------------ etiquetas HTML pegadas al mundo
const etiquetas = new Set();
const v3 = new THREE.Vector3();
function pantalla(x, y, z) {
  v3.set(x, y, z).project(camera);
  return { x: (v3.x + 1) / 2 * W, y: (1 - v3.y) / 2 * H, ok: v3.z < 1 && v3.z > -1 };
}
function poner(el, s) {
  el.style.display = s.ok ? '' : 'none';
  if (s.ok) el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,-100%)`;
}
function etiquetar(p, texto, clase = '') {
  const el = document.createElement('div'); el.className = 'nick ' + clase; el.textContent = texto; capa.appendChild(el);
  const e = { el, obj: p, dy: 2.0 * p.userData.alto }; etiquetas.add(e); return e;
}
function bocadillo(p, html, dur = 2.2) {
  for (const e of [...etiquetas]) if (e.obj === p && e.boc) { e.el.remove(); etiquetas.delete(e); }
  const el = document.createElement('div'); el.className = 'bocadillo'; el.innerHTML = html; capa.appendChild(el);
  const e = { el, obj: p, dy: 2.28 * p.userData.alto, boc: true }; etiquetas.add(e);
  sleep(dur).then(() => { el.remove(); etiquetas.delete(e); });
}
function flota(texto, x, y, z, color = '#fff') {
  const el = document.createElement('div'); el.className = 'flota'; el.textContent = texto; el.style.color = color;
  poner(el, pantalla(x, y, z)); capa.appendChild(el);
  setTimeout(() => el.remove(), 1900);
}
function toast(html, clase = '', seg = 6) {
  const el = document.createElement('div'); el.className = 'toast ' + clase; el.innerHTML = html;
  $('toasts').prepend(el);
  while ($('toasts').children.length > 3) $('toasts').lastChild.remove();
  setTimeout(() => el.remove(), seg * 1000);
}
function destello(clase) {
  const f = $('flash'); f.className = ''; void f.offsetWidth; f.className = clase;
}
let subN = 0;
function decir(html, dur = 4) {
  const n = ++subN, el = $('sub');
  el.innerHTML = '<small>PRESIDENTE DE MESA</small>' + html; el.classList.add('on');
  if (dur) sleep(dur).then(() => { if (n === subN) el.classList.remove('on'); });
}

// fotos de perfil: directa, luego por el servidor, y si no una inicial
const iniciales = new Map();
function inicial(nombre) {
  const letra = (String(nombre || '?').replace(/[^\p{L}\p{N}]/gu, '')[0] || '?').toUpperCase();
  if (!iniciales.has(letra)) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    g.fillStyle = `hsl(${letra.charCodeAt(0) * 47 % 360} 55% 45%)`; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#fff'; g.font = '800 76px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(letra, 64, 70);
    iniciales.set(letra, c.toDataURL());
  }
  return iniciales.get(letra);
}
function foto(img, url, nombre) {
  let paso = 0;
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => {
    paso++;
    if (paso === 1 && url && location.protocol !== 'file:') img.src = '/avatar?u=' + encodeURIComponent(url);
    else { img.onerror = null; img.src = inicial(nombre); }
  };
  img.src = url || inicial(nombre);
}

// ------------------------------------------------------------------ estado de la partida
const votos = { pp: 0, vox: 0, psoe: 0, fa: 0 };
let cola = [];            // [{uid, name, img, coins, tipo: voto|pucherazo|atraco, n}]
let actual = null;        // {e, p, cerrado, saltar, previa, devolver}
let espera = null;        // {uid, fin, responder, saltar}
let robos = [];           // [{party, e, fin, resuelto, salida}]
let fase = 'mesa';        // mesa | conteo | resultados
let pedirConteo = false, cerrarResultados = null, nSeq = 0;
let hackHasta = 0, camFoco = null;
let mitines = [];                 // [{party, name, fin}]  votos dobles para ese partido hasta `fin`
const aportes = { pp: {}, vox: {}, psoe: {}, fa: {} };   // partido -> uid -> {name, img, coins, n}: quién le ha dado más votos
const interv = {};                // partido -> {uid, p}: su interventor, que merodea por la sala
const mitinDe = party => mitines.find(m => m.party === party && T < m.fin);
function apuntar(party, e, n) {
  const a = aportes[party][e.uid] = aportes[party][e.uid] || { name: e.name, img: e.img, coins: 0, n: ++nSeq };
  a.coins += n; a.name = e.name;
  revisarInterventores(true);
}
// El interventor de cada partido es quien más votos le ha dado en estas elecciones.
function revisarInterventores(avisar) {
  for (const pt of PARTIDOS) {
    const top = Object.entries(aportes[pt.id]).sort((a, b) => b[1].coins - a[1].coins || a[1].n - b[1].n)[0];
    const cur = interv[pt.id];
    if (cur && (!top || top[0] !== cur.uid)) { cur.p.userData.paseo = false; cur.p.userData.destino = null; salir(cur.p, 2.2); delete interv[pt.id]; }
    if (top && !interv[pt.id]) {
      const p = crearPersona('votante', { color: pt.color, acreditacion: pt });
      p.position.set(PUERTA.x, 0, PUERTA.z - 1.2 - Math.random()); scene.add(p);
      etiquetar(p, '🎖 ' + top[1].name).el.style.background = pt.color;
      p.userData.paseo = true;
      interv[pt.id] = { uid: top[0], p };
      if (avisar) toast(`🎖 <b>${esc(top[1].name)}</b> es el nuevo interventor de ${etq(pt.id)}`, '', 5);
    }
  }
}
let blancos = 0, nulos = 0;       // votos en blanco y nulos: solo se ven en el ordenador de la mesa
let gratisUsados = new Set();     // quién ha gastado ya su voto gratis en estas elecciones
let especiales = {};
const sse = { boot: '', last: 0 };

// Primero quien regaló (más monedas, antes); después quien entró gratis con «yo», por orden de llegada.
function ordenar() { cola.sort((a, b) => (b.gratis ? 0 : b.coins) - (a.gratis ? 0 : a.coins) || a.n - b.n); }

// Los cuatro primeros votantes de la cola esperan de pie junto a la entrada.
const fila = new Map();        // entrada de la cola -> personaje
const hueco = i => ({ x: 1.9 + i * .62, z: -5.6 - i * .2, rot: -.75 });      // en abanico, para que desde la mesa no se tapen entre sí
const PASO = { x: .9, z: -7.3 };          // por aquí se rodea la fila al entrar y al salir
function ordenarFila() {
  const quiero = cola.filter(e => e.tipo === 'voto').slice(0, 4);
  for (const [e, p] of fila) if (!quiero.includes(e)) { fila.delete(e); p.userData.destino = null; salir(p); }
  quiero.forEach((e, i) => {
    let p = fila.get(e);
    if (!p) {
      p = crearPersona('votante'); p.position.set(PUERTA.x, 0, PUERTA.z - 1.4 - Math.random()); scene.add(p);
      etiquetar(p, e.name); fila.set(e, p);
    }
    p.userData.destino = hueco(i);
  });
}
function sumar(party, delta, color) {
  const antes = votos[party];
  votos[party] = Math.max(0, antes + delta);
  const u = urnas[party], real = votos[party] - antes;
  flota((real >= 0 ? '+' : '−') + fmt(Math.abs(real)), u.x, MESA_Y + .95, URNA_Z, color || (real >= 0 ? '#7dff8a' : '#ff6b6b'));
  u.chip.classList.remove('golpe'); void u.chip.offsetWidth; u.chip.classList.add('golpe');
  if (!u.robada) tween(.35, k => { u.g.scale.setScalar(1 + Math.sin(Math.PI * k) * .07); }, lin);
  guardar();
  return real;
}

let guardarPend = false, estadoPend = false;
function guardar() { guardarPend = estadoPend = true; }
function volcar() {
  if (guardarPend) {
    guardarPend = false;
    const pend = actual && !actual.cerrado ? [actual.e, ...cola] : cola;
    try {
      localStorage.setItem(CLAVE, JSON.stringify({
        votos, blancos, nulos, cola: pend.slice(0, 300), nSeq, boot: sse.boot, last: sse.last, gratis: [...gratisUsados].slice(-3000),
        robos: robos.filter(r => !r.resuelto).map(r => ({ party: r.party, e: r.e, queda: Math.max(1, r.fin - T) })),
        mitines: mitines.filter(m => T < m.fin).map(m => ({ party: m.party, name: m.name, queda: m.fin - T })),
        aportes: Object.fromEntries(PARTIDOS.map(pt => [pt.id, Object.fromEntries(Object.entries(aportes[pt.id]).sort((a, b) => b[1].coins - a[1].coins).slice(0, 15))])),
      }));
    } catch { /* almacenamiento lleno o bloqueado */ }
  }
  if (estadoPend && !CFG.demo) {
    estadoPend = false;
    fetch('/api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'state',
        state: {
          votos, blancos, nulos, fase, enCola: cola.length,
          actual: actual ? { name: actual.e.name, img: actual.e.img, tipo: actual.e.tipo, coins: actual.e.coins, esperando: !!espera } : null,
          cola: cola.slice(0, 15).map(e => ({ name: e.name, img: e.img, coins: e.coins, tipo: e.tipo, gratis: !!e.gratis })),
          robos: robos.filter(r => !r.resuelto).map(r => ({ party: r.party, name: r.e.name, queda: Math.ceil(r.fin - T) })),
        },
      }),
    }).catch(() => {});
  }
}
setInterval(volcar, 1000);

function cargar() {
  try {
    const d = JSON.parse(localStorage.getItem(CLAVE) || 'null');
    if (!d || Q.has('nuevo')) return;
    for (const p of PARTIDOS) votos[p.id] = Math.max(0, +d.votos?.[p.id] || 0);
    blancos = Math.max(0, +d.blancos || 0); nulos = Math.max(0, +d.nulos || 0);
    cola = (d.cola || []).filter(e => e && e.uid && e.tipo); nSeq = +d.nSeq || cola.length;
    sse.boot = d.boot || ''; sse.last = +d.last || 0; gratisUsados = new Set(d.gratis || []);
    for (const m of d.mitines || []) if (P[m.party]) mitines.push({ party: m.party, name: m.name, fin: T + (+m.queda || 10) });
    for (const pt of PARTIDOS) Object.assign(aportes[pt.id], (d.aportes || {})[pt.id] || {});
    for (const r of d.robos || []) {
      if (!urnas[r.party] || urnas[r.party].robada) continue;
      urnas[r.party].robada = true; urnas[r.party].g.visible = false;
      robos.push({ party: r.party, e: r.e, fin: T + (+r.queda || 30), resuelto: false, salida: Promise.resolve() });
    }
  } catch { /* partida guardada ilegible: se empieza de cero */ }
}

// ------------------------------------------------------------------ HUD
const ICONO = { voto: '🗳️', pucherazo: '💰', atraco: '🔫', mitin: '📣' };
function pintarCola() {
  const fila = (e, ahora) => `<div class="q t-${e.tipo}${ahora ? ' ahora' : ''}"><img data-u="${esc(e.img || '')}" data-n="${esc(e.name)}"><b>${esc(e.name)}</b>` +
    `<span>${e.tipo === 'voto' ? (e.gratis ? '«yo» · ' : '') + fmt(e.coins) + ' 🗳️' : ICONO[e.tipo] + ' ' + e.tipo.toUpperCase()}</span></div>`;
  let h = `<h3><span>COLA PARA VOTAR</span><i>${cola.length}</i></h3>`;
  if (actual) h += fila(actual.e, true);
  h += cola.slice(0, actual ? 6 : 7).map(e => fila(e)).join('');
  if (cola.length > (actual ? 6 : 7)) h += `<div class="mas">+ ${cola.length - (actual ? 6 : 7)} más esperando</div>`;
  if (!actual && !cola.length) h += '<div class="vacia">Nadie en la cola.<br>¡Escribe «yo» o envía un regalo!</div>';
  $('cola').innerHTML = h;
  ordenarFila();
  for (const img of $('cola').querySelectorAll('img')) foto(img, img.dataset.u, img.dataset.n);
}
function mostrarFicha(e, modo = 'dni') {
  const f = $('ficha'); f.className = modo;
  $('f-cab').textContent = { dni: 'REINO DE TIKTOK · DOCUMENTO NACIONAL DE IDENTIDAD', pucherazo: '💰 PUCHERAZO · SOBORNO AL PRESIDENTE', atraco: '🔫 ATRACO A MANO ARMADA', mitin: '📣 MITIN ELECTORAL' }[modo];
  let h = 0; for (const c of e.uid) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  $('f-num').textContent = modo === 'dni' ? String(h % 100000000).padStart(8, '0') + 'TRWAGMYFPDXBNJZSQVHLCKE'[h % 23] : '';
  foto($('f-foto'), e.img, e.name);
  $('f-nombre').textContent = e.name; $('f-uid').textContent = '@' + e.uid;
  $('f-l3').textContent = modo === 'dni' ? 'PAPELETAS' : 'OBJETIVO';
  $('f-mrz').textContent = modo === 'dni' ? ('IDTIK' + e.uid.toUpperCase().replace(/[^A-Z0-9]/g, '<') + '<'.repeat(40)).slice(0, 34) : '';
  pintarFicha(e, modo);
  void f.offsetWidth; f.classList.add('on');
}
function pintarFicha(e, modo = 'dni') {
  $('f-votos').textContent = modo === 'dni' ? fmt(e.coins) + (e.coins === 1 ? ' voto' : ' votos')
    : modo === 'pucherazo' ? `Quitar ${CFG.pucherazo} votos` : modo === 'mitin' ? 'Votos dobles 2 min' : 'Llevarse una urna';
}
function ocultarFicha() { $('ficha').classList.remove('on'); }

function pintarLeyenda() {
  const reg = (tipo, emoji, txt) => {
    const i = especiales[tipo];
    return `<div>${i ? `<img src="${esc(i.img)}" referrerpolicy="no-referrer" alt="">` : emoji}<span><b>${esc(i ? i.name : emoji)}</b> ${txt}</span></div>`;
  };
  $('leyenda').innerHTML = `<div>💬<span><b>yo</b> = 1 voto</span></div><div>🎁<span><b>Regalo</b> = 1 voto/moneda</span></div>` +
    reg('ciberataque', '💻', `Ciberataque ±${CFG.ciber}`) + reg('pucherazo', '💰', `Pucherazo −${CFG.pucherazo}`) +
    reg('mitin', '📣', 'Mitin ×2') + reg('atraco', '🔫', 'Atraco') + reg('policia', '🚓', 'Policía');
}

let relojVisto = '';
function pintarHud() {
  // contadores de las urnas
  for (const p of PARTIDOS) {
    const u = urnas[p.id], robo = robos.find(r => r.party === p.id && !r.resuelto);
    const clave = u.robada ? 'R' + (robo ? Math.ceil(robo.fin - T) : '') : votos[p.id];
    if (clave !== u.visto) {
      u.visto = clave;
      u.chip.classList.toggle('robada', u.robada);
      u.num.textContent = u.robada ? '¡ROBADA!' : fmt(votos[p.id]);
      if (!u.robada) nivelUrna(u, votos[p.id]);
    }
    u.chip.classList.toggle('doble', !u.robada && !!mitinDe(p.id));
    poner(u.chip, pantalla(u.casa.x, MESA_Y + .52, URNA_Z));
  }
  for (const e of etiquetas) { e.obj.getWorldPosition(v3); poner(e.el, pantalla(v3.x, v3.y + e.dy, v3.z)); }
  // reloj de decisión
  const r = $('reloj');
  if (espera) {
    const q = espera.fin - T, s = Math.max(0, Math.ceil(q)), txt = q <= 0 ? '¡TIEMPO!' : String(s);
    $('pregunta').classList.add('on'); r.classList.toggle('poco', q <= 5); r.classList.toggle('fin', q <= 0);
    r.style.setProperty('--p', clamp(q / espera.dur * 100, 0, 100) + '%');
    if (txt !== relojVisto) { relojVisto = txt; $('reloj-n').textContent = txt; if (q <= 0) sfx.tiempo(); else if (q <= 5) sfx.tic(); else sfx.tictac(); }
  } else if (relojVisto !== '') { relojVisto = ''; $('pregunta').classList.remove('on'); }
  // avisos de atraco
  const act = robos.filter(x => !x.resuelto), mits = mitines.filter(m => T < m.fin);
  const firma = act.map(x => x.party + Math.ceil(x.fin - T)).join() + '|' + mits.map(m => m.party + Math.ceil(m.fin - T)).join();
  if (firma !== pintarHud.robos) {
    pintarHud.robos = firma;
    const j = especiales.policia;
    $('robos').innerHTML = act.map(x => `<div class="robo">${j ? `<img src="${esc(j.img)}" referrerpolicy="no-referrer" alt="">` : '🚓'}` +
      `<div>🚨 <b>${esc(x.e.name)}</b> se ha llevado la urna de ${etq(x.party)}<br>Envía <b>${esc(j ? j.name : 'una jirafa')}</b> para llamar a la policía</div>` +
      `<div class="seg">${Math.max(0, Math.ceil(x.fin - T))}s</div></div>`).join('') +
      mits.map(m => { const q = Math.max(0, Math.ceil(m.fin - T)), ic = especiales.mitin;
        return `<div class="robo mitin">${ic ? `<img src="${esc(ic.img)}" referrerpolicy="no-referrer" alt="">` : '📣'}` +
          `<div>📣 <b>MITIN</b> de ${esc(m.name)}<br>Los votos de ${etq(m.party)} valen <b>DOBLE</b></div>` +
          `<div class="seg">${Math.floor(q / 60)}:${String(q % 60).padStart(2, '0')}</div></div>`; }).join('');
  }
}

function pintarPantalla() {
  const g = pantallaG, hack = T < hackHasta;
  if (hack) {
    g.fillStyle = '#120000'; g.fillRect(0, 0, 512, 320);
    for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,0,40' : '40,255,90'},${Math.random() * .5})`; g.fillRect(Math.random() * 512, Math.random() * 320, 40 + Math.random() * 300, 3 + Math.random() * 8); }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '150px "Segoe UI Emoji", Arial'; g.fillStyle = '#fff'; g.fillText('☠️', 256 + (Math.random() - .5) * 14, 130);
    g.font = '900 54px Consolas, monospace'; g.fillStyle = '#ff2a3d'; g.fillText('HACKEADO', 256, 262);
  } else {
    g.fillStyle = '#0d2a52'; g.fillRect(0, 0, 512, 320); g.fillStyle = '#ffc400'; g.fillRect(0, 0, 512, 54);
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = '#0d2a52'; g.font = '800 28px Arial'; g.fillText('JUNTA ELECTORAL · SISTEMA OK', 16, 28);
    const max = Math.max(1, ...PARTIDOS.map(p => votos[p.id]));
    PARTIDOS.forEach((p, i) => {
      const y = 86 + i * 44; g.fillStyle = '#fff'; g.font = '700 22px Arial'; g.fillText(p.nombre, 16, y);
      g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(200, y - 13, 296, 26); g.fillStyle = p.color; g.fillRect(200, y - 13, 296 * votos[p.id] / max, 26);
    });
    g.fillStyle = '#cfe0ff';
    textoAjustado(g, `En cola: ${cola.length}  ·  Votos: ${fmt(PARTIDOS.reduce((t, p) => t + votos[p.id], 0))}`, 16, 263, 480, 25, '700');
    textoAjustado(g, `En blanco: ${fmt(blancos)}  ·  Nulos: ${fmt(nulos)}`, 16, 295, 480, 25, '700');
  }
  pantallaTex.needsUpdate = true;
}

// ------------------------------------------------------------------ objetos que vuelan
const papelGeo = new THREE.BoxGeometry(.13, .006, .09);
function volar(desde, hasta, dur, arco, color = '#fffef2') {
  const m = new THREE.Mesh(papelGeo, mat(color)); m.castShadow = true; scene.add(m);
  const rx = Math.random() * 6, rz = Math.random() * 6;
  return tween(dur, k => {
    m.position.lerpVectors(desde, hasta, k); m.position.y += Math.sin(Math.PI * k) * arco;
    m.rotation.set(rx * (1 - k), k * 3, rz * (1 - k));
  }, lin).then(() => scene.remove(m));
}
async function meterSobres(p, u, n) {
  const mano = new THREE.Vector3(p.position.x, 1.3, p.position.z + .45), ranura = new THREE.Vector3(u.x, MESA_Y + .47, URNA_Z);
  const todos = [];
  for (let i = 0; i < n; i++) { todos.push(volar(mano, ranura, .45, .3)); sfx.sobre(); await sleep(.07); }
  await Promise.all(todos);
}
function sacarPapeletas(u, n, lejos = 1.2) {
  const boca = new THREE.Vector3(u.x, MESA_Y + .45, URNA_Z);
  const todos = [];
  for (let i = 0; i < n; i++) {
    const fin = new THREE.Vector3(u.x + (Math.random() - .5) * lejos * 1.6, MESA_Y + .02 + Math.random() * .05, URNA_Z + .35 + Math.random() * .3);
    todos.push(sleep(i * .05).then(() => volar(boca, fin, .7 + Math.random() * .3, .55 + Math.random() * .4)));
  }
  return Promise.all(todos);
}
const abrirTapa = u => tween(.35, k => { u.tapa.rotation.x = -1.25 * k; });
const cerrarTapa = u => tween(.3, k => { u.tapa.rotation.x = -1.25 * (1 - k); });

// ------------------------------------------------------------------ turnos en la mesa
function pintarPregunta() {
  if (!espera || !actual) return;
  const e = actual.e;
  $('p-quien').textContent = e.tipo === 'voto' ? `${e.name} · ${fmt(e.coins)} ${e.coins === 1 ? 'voto' : 'votos'}` : e.name;
  $('p-titulo').textContent = espera.titulo;
  $('p-op').innerHTML = OPCIONES();          // «blanco» y «nulo» siguen valiendo en el chat, pero no se anuncian aquí
}
function esperarRespuesta(e, validar, titulo, rapido = 0) {      // rapido: segundos para contestar; al acabar pasa solo
  return new Promise(res => {
    const fin = v => { espera = null; guardar(); res(v); };
    espera = {
      uid: e.uid, titulo, dur: rapido || CFG.decidir, auto: !!rapido, fin: T + (rapido || CFG.decidir), saltar: () => fin(null),
      responder(party) { const err = validar(party); if (err) { decir(err, 4); sfx.mal(); pintarPregunta(); } else fin(party); },
    };
    pintarPregunta(); guardar();
    if (actual.saltar) return fin(null);
    if (actual.previa) { const p = actual.previa; actual.previa = null; espera.responder(p); }
  });
}
const libre = party => {
  if (party === 'blanco' || party === 'nulo' || party === 'doble') return actual && actual.e.tipo === 'voto' ? null : 'Eso no es una urna. Elige un partido.';
  return urnas[party].robada ? `La urna de ${etq(party)} ha sido robada. Elige otra.` : null;
};
const OPCIONES = () => PARTIDOS.filter(p => !urnas[p.id].robada).map(p => etq(p.id)).join(' ');

async function atender(e) {
  const tipo = e.tipo === 'atraco' ? 'ladron' : e.tipo === 'pucherazo' ? 'corrupto' : 'votante';
  let p = fila.get(e);
  const deFila = !!p;
  if (p) { fila.delete(e); p.userData.destino = null; p.userData.mov = false; }
  else {
    p = crearPersona(tipo);
    p.position.set(PUERTA.x + 1.2, 0, PUERTA.z - 2); p.rotation.y = p.userData.rot = -1; scene.add(p);
    etiquetar(p, e.name, e.tipo === 'voto' || e.tipo === 'mitin' ? '' : 'malo');
    if (e.tipo === 'mitin') { en(megafono(), 0, -.3, .05, p.userData.codos[1]); p.userData.pose[1] = -1.5; p.userData.codo[1] = -1.25; }
  }
  actual = { e, p }; pintarCola(); guardar();
  const vel = e.tipo === 'atraco' ? 3.6 : conPrisa() ? 4.2 : 2.9;
  if (e.tipo === 'atraco') { sfx.alarma(); destello('on'); vista.tiembla = T + .8; }
  if (!deFila) { await mover(p, PUERTA.x, PUERTA.z + 1, vel); await mover(p, PASO.x, PASO.z, vel); }
  await mover(p, MESA.x, MESA.z, vel);
  await girar(p, 0);
  if (e.tipo === 'voto') await turnoVoto(e, p);
  else if (e.tipo === 'pucherazo') await turnoPucherazo(e, p);
  else if (e.tipo === 'mitin') await turnoMitin(e, p);
  else await turnoAtraco(e, p);
  ocultarFicha();
  if (actual.devolver) { cola.push(e); ordenar(); }
  if (!actual.fuera) salir(p);
}

async function turnoVoto(e, p) {
  const prisa = conPrisa(), pre = preferencia.get(e.uid);
  preferencia.delete(e.uid);
  let r;
  if (prisa && pre && !urnas[pre].robada) r = pre;             // voto exprés: ya lo había escrito en el chat
  else {
    decir('Buenos días. Su DNI, por favor.', 0);
    await sleep(prisa ? .5 : 1.2);
    p.userData.pose[1] = -1.35; bocadillo(p, 'Aquí tiene 🪪', 1.6); mostrarFicha(e, 'dni'); sfx.dni();
    await sleep(prisa ? 1.6 : CFG.dni);                         // el DNI se queda en grande unos segundos
    ocultarFicha(); p.userData.pose[1] = null;
    decir('Gracias. ¿A quién quiere votar?', 3);
    await sleep(.35);
    r = await esperarRespuesta(e, libre, 'Pon en el chat para quién va tu voto', prisa && e.gratis ? 10 : 0);   // solo los de «yo» pasan solos; quien regaló conserva sus 20 s
  }
  if (!r) { if (!actual.devolver) { actual.cerrado = true; await votoNulo(e, p, 'tiempo'); } return; }      // no se decide: voto nulo
  actual.cerrado = true;
  if (r === 'blanco') return votoEnBlanco(e, p);
  if (r === 'nulo' || r === 'doble') return votoNulo(e, p, r);
  const u = urnas[r];
  const doble = mitinDe(r) ? 2 : 1;
  bocadillo(p, `¡${P[r].nombre}!`, 2); decir(`<b>${fmt(e.coins * doble)}</b> ${e.coins * doble === 1 ? 'voto' : 'votos'} para ${etq(r)}` + (doble > 1 ? ' <b>(×2 por el mitin)</b>' : ''), 3.5);
  await mover(p, u.x, -2.3, 2.4); await girar(p, 0);
  p.userData.pose[1] = -1.5;
  await meterSobres(p, u, clamp(1 + Math.floor(Math.log2(e.coins + 1)), 1, 12));
  sumar(r, e.coins * doble, P[r].color === '#e30613' ? '#ff8f8f' : '#fff'); sfx.voto();
  apuntar(r, e, e.coins * doble);
  p.userData.pose = [-2.9, -2.9];
  await tween(.5, k => { p.userData.salto = Math.sin(Math.PI * k) * .2; }, lin);
  p.userData.salto = 0; p.userData.pose = [null, null];
  await sleep(.15);
}

// Voto en blanco: mete un papel en blanco en el sobre y lo echa en una urna cualquiera. No suma a ningún partido.
async function votoEnBlanco(e, p) {
  bocadillo(p, 'En blanco 🤍', 2.4); decir(`<b>${fmt(e.coins)}</b> ${e.coins === 1 ? 'voto' : 'votos'} en blanco`, 4);
  p.userData.pose = [-1.75, -1.75]; p.userData.codo = [-.5, -.5];
  await sleep(.45);
  const c = new THREE.Vector3(p.position.x, 1.5 * p.userData.alto, p.position.z + .5);
  const sobre = box(.3, .19, .014, '#e3d3ae', { roughness: .8 }); sobre.position.copy(c); scene.add(sobre);
  const solapa = box(.3, .1, .012, '#d2c198', { roughness: .8 }); solapa.position.set(c.x, c.y + .135, c.z - .02); solapa.rotation.x = -.5; scene.add(solapa);
  const papel = box(.25, .17, .005, '#ffffff', { roughness: .5 }); scene.add(papel);
  sfx.dni();
  await tween(.5, k => { papel.position.set(c.x, c.y + .34, c.z + .03); papel.rotation.z = Math.sin(k * 9) * .06; });      // enseña el papel en blanco
  sfx.sobre();
  await tween(.8, k => { papel.position.set(c.x, c.y + .34 - .33 * k, c.z + .03 - .022 * k); papel.rotation.z = 0; });      // y lo mete en el sobre
  scene.remove(papel);
  await tween(.2, k => { solapa.rotation.x = -.5 + .5 * k; solapa.position.set(c.x, c.y + .135 - .04 * k, c.z - .02 + .03 * k); });
  await sleep(.25);
  scene.remove(sobre, solapa);
  p.userData.pose = [null, null]; p.userData.codo = [null, null];
  const libres = PARTIDOS.filter(x => !urnas[x.id].robada), u = urnas[(pick(libres.length ? libres : PARTIDOS)).id];
  await mover(p, u.x, -2.3, 2.4); await girar(p, 0);
  p.userData.pose[1] = -1.5;
  await meterSobres(p, u, clamp(1 + Math.floor(Math.log2(e.coins + 1)), 1, 12));
  blancos += e.coins; pantallaT = 0; guardar();
  flota(`+${fmt(e.coins)} en blanco`, u.x, MESA_Y + .95, URNA_Z, '#ffffff'); sfx.voto();
  camFoco = { x: -1.5, y: 1.2, z: -1.3, hasta: T + 2 };          // mirada al ordenador, donde se apunta
  p.userData.pose[1] = null;
  await sleep(.4);
}

// Voto nulo: el presidente estampa NULO en la papeleta y la tira a la papelera. Solo se cuenta en el ordenador.
let nuloTex = null;
async function votoNulo(e, p, motivo) {
  const frase = { tiempo: 'No se decide… <b>voto nulo</b>.', doble: '¡Dos papeletas en el mismo sobre! <b>Voto nulo</b>.', nulo: 'Papeleta tachada: <b>voto nulo</b>.' }[motivo];
  decir(frase, 4.5); bocadillo(p, motivo === 'tiempo' ? '🤷' : motivo === 'doble' ? '¿Las dos no valen?' : 'Nulo 😈', 2.4);
  p.userData.pose = [-.5, -.5]; p.userData.abre = [-.7, .7];                    // se encoge de hombros
  const hoja = new THREE.Group(); scene.add(hoja);
  en(box(.21, .004, .15, '#fffef4', { roughness: .6 }), 0, 0, 0, hoja);
  const sitio = new THREE.Vector3(.42, MESA_Y + .012, -1.13), desde = new THREE.Vector3(p.position.x, 1.3, p.position.z + .45);
  camFoco = { x: .6, y: .86, z: -1.1, hasta: T + 3.1 };
  sfx.sobre();
  await tween(.55, k => { hoja.position.lerpVectors(desde, sitio, k); hoja.position.y += Math.sin(Math.PI * k) * .35; hoja.rotation.y = .25 * k; });
  // el sello baja, golpea y deja la marca
  const sello = new THREE.Group(); scene.add(sello);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.045, .055, .05, 18), mat('#3a2a1c')), 0, .025, 0, sello);
  en(new THREE.Mesh(new THREE.CylinderGeometry(.02, .024, .1, 14), mat('#5a3d26')), 0, .1, 0, sello); en(esfera(.032, '#5a3d26'), 0, .16, 0, sello);
  const arriba = sitio.clone(); arriba.y += .32;
  await tween(.28, k => { sello.position.lerpVectors(arriba, sitio, k * k); }, lin);
  sfx.sello();
  nuloTex = nuloTex || lienzo(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = g.fillStyle = '#c1121f'; g.lineWidth = 10; g.strokeRect(10, 10, w - 20, h - 20);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '900 78px Arial'; g.fillText('NULO', w / 2, h / 2 + 4);
  });
  const marca = new THREE.Mesh(new THREE.PlaneGeometry(.16, .08), new THREE.MeshBasicMaterial({ map: nuloTex, transparent: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  marca.rotation.set(-Math.PI / 2, 0, .2); en(marca, 0, .004, 0, hoja);
  await sleep(.12);
  await tween(.3, k => { sello.position.lerpVectors(sitio, arriba, k); });
  scene.remove(sello);
  await sleep(.75);
  // arrugada y a la papelera
  const boca = new THREE.Vector3(NULOS.x, MESA_Y + .1, NULOS.z);
  await tween(.55, k => { hoja.position.lerpVectors(sitio, boca, k); hoja.position.y += Math.sin(Math.PI * k) * .3; hoja.scale.setScalar(1 - .65 * k); hoja.rotation.set(k * 5, k * 4, k * 3); }, lin);
  scene.remove(hoja);
  nulos += e.coins; pantallaT = 0; guardar(); sfx.mal();
  flota(`+${fmt(e.coins)} ${e.coins === 1 ? 'nulo' : 'nulos'}`, NULOS.x, MESA_Y + .5, NULOS.z, '#ff7b7b');
  p.userData.pose = [null, null]; p.userData.abre = [null, null];
  await sleep(.5);
}

// Mitin: quien lo da elige partido y sus votos valen doble durante CFG.mitin segundos.
async function turnoMitin(e, p) {
  mostrarFicha(e, 'mitin'); bocadillo(p, '¡Vengo a dar un mitin! 📣', 2.8); sfx.bien();
  await sleep(3.2);
  ocultarFicha(); decir('¿De qué partido es el mitin?', 3);
  await sleep(.35);
  const r = await esperarRespuesta(e, libre, 'Pon en el chat qué partido tendrá votos dobles');
  if (!r) { if (!actual.devolver) decir('Sin partido no hay mitin. ¡Siguiente!', 3); return; }
  actual.cerrado = true;
  const m = mitines.find(x => x.party === r && T < x.fin);
  if (m) { m.fin += CFG.mitin; m.name = e.name; } else mitines.push({ party: r, name: e.name, fin: T + CFG.mitin });
  mitines = mitines.filter(x => T < x.fin);
  const min = Math.round(CFG.mitin / 60 * 10) / 10;
  bocadillo(p, `¡Vota ${P[r].nombre}! 📣`, 3.2); decir(`¡Mitin de ${etq(r)}! Sus votos valen <b>doble</b> durante ${min} min.`, 5);
  toast(`📣 <b>${esc(e.name)}</b> da un mitin: los votos de ${etq(r)} valen doble`, '', 6);
  confeti(P[r].color); sfx.aplauso(3.5); setTimeout(() => { if (fase === 'mesa') $('confetis').innerHTML = ''; }, 6000);
  camFoco = { x: urnas[r].x, y: 1.3, z: URNA_Z, hasta: T + 2.2 };
  guardar();
  await sleep(2.2);
}

async function turnoPucherazo(e, p) {
  mostrarFicha(e, 'pucherazo'); p.userData.pose[1] = -1.25; sfx.dinero();
  bocadillo(p, 'Presidente… esto es para usted 💶', 2.6);
  await sleep(3.2);
  ocultarFicha(); decir(`Mmm… ¿De qué urna quieres quitar <b>${CFG.pucherazo} votos</b>?`, 3);
  await sleep(.35);
  const r = await esperarRespuesta(e, libre, `Pon en el chat de qué urna quitas ${CFG.pucherazo} votos`);
  p.userData.pose[1] = null;
  if (!r) { if (!actual.devolver) decir('Guárdese su dinero. ¡Fuera de aquí!', 3); return; }
  actual.cerrado = true;
  const u = urnas[r];
  bocadillo(p, `De la de ${P[r].nombre} 😏`, 2.2); decir('Hecho. Aquí no ha pasado nada… 🤫', 4);
  camFoco = { x: u.x, y: 1.1, z: URNA_Z, hasta: T + 2.6 };
  await abrirTapa(u);
  const fuera = sacarPapeletas(u, 14);
  await sleep(.5);
  const real = sumar(r, -CFG.pucherazo); sfx.dinero();
  toast(`💰 <b>PUCHERAZO</b> de ${esc(e.name)}: ${etq(r)} pierde ${fmt(-real)} votos`, 'verde');
  await fuera; await cerrarTapa(u);
  const mano = new THREE.Vector3(p.position.x, 1.3, p.position.z + .4);
  for (let i = 0; i < 5; i++) volar(mano, new THREE.Vector3(-.15 + (i - 2) * .12, MESA_Y + .03, -1.1), .6, .5, '#3fae4c');
  await sleep(.7);
}

async function turnoAtraco(e, p) {
  mostrarFicha(e, 'atraco'); bocadillo(p, '¡¡ESTO ES UN ATRACO!! 🔫', 2.6);
  await sleep(3.2);
  ocultarFicha(); decir('¡Tranquilo, tranquilo! ¿Qué urna te llevas?', 3);
  await sleep(.35);
  const r = await esperarRespuesta(e, libre, 'Pon en el chat qué urna te llevas');
  if (!r) { if (!actual.devolver) { decir('Se ha rajado. ¡Largo de aquí!', 3); bocadillo(p, 'Bah…', 1.5); } return; }
  actual.cerrado = true;
  const u = urnas[r];
  bocadillo(p, `¡La de ${P[r].nombre}!`, 2);
  await mover(p, u.x, -2.25, 3.4); await girar(p, 0);
  const a = u.g.position.clone(), b = new THREE.Vector3(u.x, 1.02, -1.92);
  await tween(.45, k => { u.g.position.lerpVectors(a, b, k); u.g.position.y += Math.sin(Math.PI * k) * .25; });
  p.attach(u.g); p.userData.pose = [-1.1, -1.1]; p.userData.abre = [null, null]; p.userData.codo = [-.4, -.4];
  u.robada = true;
  const robo = { party: r, e, fin: T + CFG.atraco, resuelto: false };
  robos.push(robo); guardar(); sfx.alarma();
  decir(`¡Se lleva la urna de ${etq(r)}! ¡Que alguien llame a la policía!`, 5);
  toast(`🔫 <b>ATRACO</b>: ${esc(e.name)} roba la urna de ${etq(r)}`, 'rojo');
  actual.fuera = true;
  robo.salida = salir(p, 4.2).then(() => { scene.add(u.g); u.g.visible = false; });
  await sleep(.6);
}

function reponerUrna(u, vacia) {
  scene.add(u.g); u.g.rotation.set(0, 0, 0); u.tapa.rotation.x = 0; u.g.visible = true; u.robada = false; u.visto = -1;
  if (vacia) nivelUrna(u, 0);
}
async function atracoFallido(robo, rapido = false) {
  robo.resuelto = true;
  await robo.salida;
  const u = urnas[robo.party];
  votos[robo.party] = 0; reponerUrna(u, true);
  aportes[robo.party] = {}; revisarInterventores(false);              // urna a cero: ese partido se queda sin interventor
  robos = robos.filter(r => r !== robo); guardar();
  toast(`⌛ Nadie llamó a la policía: ${etq(robo.party)} empieza de cero con una urna vacía`, 'rojo'); sfx.triste();
  const arriba = u.casa.clone(); arriba.y += 1.6;
  await tween(rapido ? .3 : .7, k => { u.g.position.lerpVectors(arriba, u.casa, k * k); }, lin);
  u.g.position.copy(u.casa);
}
async function llamarPolicia(robo, g) {
  robo.resuelto = true; guardar();
  const u = urnas[robo.party];
  sfx.sirena(); destello('poli');
  toast(`🚓 <b>${esc(g.name)}</b> ha llamado a la policía. ¡Detenido ${esc(robo.e.name)}!`, 'azul', 8);
  await robo.salida;
  const poli = crearPersona('policia'), ladron = crearPersona('ladron');
  ladron.userData.pose = [.5, .5]; ladron.userData.abre = [null, null]; ladron.userData.codo = [.0, .0];     // detenido: manos a la espalda
  poli.position.set(PUERTA.x + 1.2, 0, PUERTA.z - 2); ladron.position.set(PUERTA.x + 1.6, 0, PUERTA.z - 2.6);
  scene.add(poli, ladron);
  etiquetar(poli, '🚓 POLICÍA', 'poli'); etiquetar(ladron, '⛓️ ' + robo.e.name, 'malo');
  reponerUrna(u, false); u.robada = true;
  poli.add(u.g); u.g.position.set(0, 1.04, .42); poli.userData.pose = [-1.1, -1.1];
  mover(ladron, PUERTA.x, PUERTA.z + .9, 2.4).then(() => mover(ladron, PUERTA.x + 1.5, PUERTA.z + 1.3, 2.4)).then(() => girar(ladron, -.6));
  await mover(poli, PUERTA.x, PUERTA.z + 1, 3);
  await mover(poli, PASO.x, PASO.z, 3);
  await mover(poli, u.x, -2.3, 3); await girar(poli, 0);
  scene.attach(u.g);
  const a = u.g.position.clone(), q = u.g.quaternion.clone(), q0 = new THREE.Quaternion();
  await tween(.5, k => { u.g.position.lerpVectors(a, u.casa, k); u.g.position.y += Math.sin(Math.PI * k) * .2; u.g.quaternion.slerpQuaternions(q, q0, k); });
  reponerUrna(u, false); u.g.position.copy(u.casa);
  robos = robos.filter(r => r !== robo); guardar(); sfx.bien();
  poli.userData.pose = [null, null]; bocadillo(poli, 'Urna recuperada 👮', 2);
  flota('¡RECUPERADA!', u.x, MESA_Y + .95, URNA_Z, '#8fc1ff');
  await sleep(1.2);
  salir(poli); await sleep(.5); salir(ladron);
}

function ciberataque(g) {
  if (fase !== 'mesa') return void sleep(2).then(() => ciberataque(g));     // durante el escrutinio espera
  const libres = PARTIDOS.filter(p => !urnas[p.id].robada);
  if (!libres.length) return;
  const pt = pick(libres), delta = (Math.random() < .5 ? -1 : 1) * CFG.ciber;
  hackHasta = T + 7; vista.tiembla = T + .5; camFoco = { x: -1.5, y: 1.2, z: -1.3, hasta: T + 2.4 };
  sfx.hack(); $('glitch').classList.remove('on'); void $('glitch').offsetWidth; $('glitch').classList.add('on');
  sleep(1.3).then(() => {
    const real = sumar(pt.id, delta, '#37ff5a');
    toast(`☠️ CIBERATAQUE de ${esc(g.name)} &gt; ${etq(pt.id)} ${real >= 0 ? '+' : '−'}${fmt(Math.abs(real))} votos`, 'hack', 7);
  });
}

// ------------------------------------------------------------------ escrutinio
async function conteo() {
  fase = 'conteo'; guardar();
  for (const r of robos.filter(r => !r.resuelto)) await atracoFallido(r, true);
  while (robos.length) await sleep(.3);                    // policía de camino: espera a que deje la urna
  decir('¡Se cierra el colegio electoral! Comienza el escrutinio.', 4); sfx.bien();
  await sleep(1.8);
  gratisUsados.clear();                                     // elecciones nuevas: todos pueden volver a decir «yo»
  const final = { ...votos }, total = PARTIDOS.reduce((s, p) => s + final[p.id], 0), max = Math.max(1, ...Object.values(final));
  $('filas').innerHTML = PARTIDOS.map(p => `<div class="fila" id="fila-${p.id}" style="--c:${p.color}"><div class="n">${p.nombre}</div>` +
    `<div class="barra"><i></i></div><div class="v">0</div><div class="pc"></div></div>`).join('');
  $('ganador').className = ''; $('escrutinio').classList.add('on'); marco.classList.add('contando');
  for (const p of PARTIDOS) {
    const u = urnas[p.id], fila = $('fila-' + p.id), v = final[p.id];
    camFoco = { x: u.x, y: 1.25, z: URNA_Z, hasta: T + 3 };
    await abrirTapa(u);
    if (v > 0) { sacarPapeletas(u, clamp(4 + Math.floor(Math.log2(v + 1)) * 2, 4, 26), 1.6); sfx.redoble(1.9); }
    let ult = -1;
    await tween(v > 0 ? 2 : .4, k => {
      const n = Math.round(v * k);
      if (n !== ult) { ult = n; fila.children[2].textContent = fmt(n); }
      fila.children[1].firstChild.style.width = (v * k / max * 100) + '%';
      votos[p.id] = v - n;
    }, lin);
    fila.children[3].textContent = total ? (v / total * 100).toFixed(1).replace('.', ',') + ' %' : '';
    votos[p.id] = 0; await cerrarTapa(u);
  }
  blancos = 0; nulos = 0; mitines = [];
  for (const pt of PARTIDOS) aportes[pt.id] = {};
  revisarInterventores(false);                                // elecciones nuevas: los interventores se marchan
  guardar();
  const orden = [...PARTIDOS].sort((a, b) => final[b.id] - final[a.id]);
  const g = $('ganador');
  if (!total) g.innerHTML = 'URNAS VACÍAS<small>Nadie ha votado todavía</small>';
  else if (final[orden[0].id] === final[orden[1].id]) g.innerHTML = '🤝 ¡EMPATE!<small>Habrá que repetir las elecciones</small>';
  else {
    $('fila-' + orden[0].id).classList.add('gana');
    g.innerHTML = `🏆 GANA <span style="color:${orden[0].color};-webkit-text-stroke:.12vh #fff">${orden[0].nombre}</span>` +
      `<small>${fmt(final[orden[0].id])} votos · ${fmt(final[orden[0].id] - final[orden[1].id])} de ventaja sobre ${orden[1].nombre}</small>`;
    sfx.fanfarria(); sfx.aplauso(6); confeti(orden[0].color);
  }
  g.classList.add('on');
  decir('Escrutinio terminado. Las urnas quedan vacías.', 5);
  fase = 'resultados'; guardar();
  await new Promise(r => { cerrarResultados = r; });
  cerrarResultados = null;
  $('escrutinio').classList.remove('on'); marco.classList.remove('contando'); $('confetis').innerHTML = '';
  fase = 'mesa'; guardar();
  decir('Se abre de nuevo el colegio electoral. ¡Que pase el siguiente!', 4);
}
function confeti(color) {
  const cols = [color, '#ffc400', '#fff', color];
  $('confetis').innerHTML = Array.from({ length: 90 }, () =>
    `<i class="confeti" style="left:${Math.random() * 100}%;background:${pick(cols)};animation-duration:${2.5 + Math.random() * 3}s;animation-delay:${Math.random() * 2}s"></i>`).join('');
}

// ------------------------------------------------------------------ entradas: regalos, chat y órdenes
function onGift(g) {
  if (!g || !g.uid) return;
  let tipo = g.tipo || 'voto';
  if (tipo === 'ciberataque') return ciberataque(g);
  if (tipo === 'policia') {
    const r = robos.find(r => !r.resuelto);
    if (r) return void llamarPolicia(r, g);
    tipo = 'voto';                                        // sin atraco en marcha, la jirafa vota como cualquier regalo
  }
  const coins = Math.max(0, Math.round(+g.coins || 0));
  if (tipo === 'voto') {
    if (coins <= 0) return;
    if (actual && actual.e.tipo === 'voto' && actual.e.uid === g.uid && !actual.cerrado) {
      actual.e.coins += coins; actual.e.gratis = false; pintarFicha(actual.e); pintarPregunta(); flota('+' + fmt(coins), actual.p.position.x, 2.2, actual.p.position.z, '#ffd75a');
    } else {
      const e = cola.find(e => e.uid === g.uid && e.tipo === 'voto');
      if (e) { e.coins += coins; e.gratis = false; if (g.img) e.img = g.img; }
      else cola.push({ uid: g.uid, name: g.name || g.uid, img: g.img || '', coins, tipo: 'voto', n: ++nSeq });
    }
  } else {
    cola.push({ uid: g.uid, name: g.name || g.uid, img: g.img || '', coins: coins || 500, tipo, n: ++nSeq });
    toast(tipo === 'atraco' ? `🔫 <b>${esc(g.name)}</b> prepara un atraco…` : tipo === 'mitin' ? `📣 <b>${esc(g.name)}</b> viene a dar un mitin…` : `💰 <b>${esc(g.name)}</b> viene con un maletín sospechoso…`, tipo === 'atraco' ? 'rojo' : tipo === 'mitin' ? '' : 'verde', 4);
  }
  if (coins >= 500) sfx.moneda(); else sfx.pop();
  ordenar(); pintarCola(); guardar();
}
// «yo» en el chat: entra a votar gratis con 1 voto, una vez por elecciones y detrás de los regalos.
function onJoin(j) {
  if (!j || !j.uid || gratisUsados.has(j.uid)) return;
  if (cola.some(e => e.uid === j.uid && e.tipo === 'voto') || (actual && actual.e.uid === j.uid && actual.e.tipo === 'voto' && !actual.cerrado)) return;
  if (cola.length >= 400) return;
  gratisUsados.add(j.uid);
  cola.push({ uid: j.uid, name: j.name || j.uid, img: j.img || '', coins: 1, tipo: 'voto', gratis: true, n: ++nSeq });
  sfx.pop(); ordenar(); pintarCola(); guardar();
}
function onChat(c) {
  if (!c || !(P[c.party] || ['blanco', 'nulo', 'doble'].includes(c.party))) return;
  if (P[c.party]) { if (preferencia.size > 6000) preferencia.clear(); preferencia.set(c.uid, c.party); }   // lo que escribe mientras espera
  if (espera && espera.uid === c.uid) espera.responder(c.party);
  else if (actual && actual.e.uid === c.uid && !actual.cerrado) actual.previa = c.party;
}

// ---- cola larga: modo rápido
// Con mucha gente esperando no da tiempo a atender a todos uno a uno. Entonces:
//  · quien ya escribió su partido mientras esperaba vota sin DNI ni pregunta (voto exprés);
//  · al resto se le enseña el DNI un momento y tiene menos tiempo para contestar, y si no contesta pasa solo;
//  · y si la cola sigue siendo enorme, los últimos que ya eligieron partido votan por correo, sin pasar por la mesa.
const preferencia = new Map();            // uid -> partido escrito en el chat
const PRISA = 8, CORREO = 40;             // a partir de cuánta gente en cola se activa cada cosa
const conPrisa = () => cola.length >= PRISA;
let correoT = 0;
function votoPorCorreo() {
  if (fase !== 'mesa' || cola.length <= CORREO) return;
  const suma = {}; let n = 0;
  for (let i = cola.length - 1; i >= 12 && n < 15; i--) {              // de atrás hacia delante: los que más iban a esperar
    const e = cola[i], party = e.tipo === 'voto' ? preferencia.get(e.uid) : null;
    if (!party || urnas[party].robada) continue;
    cola.splice(i, 1); preferencia.delete(e.uid);
    const v = e.coins * (mitinDe(party) ? 2 : 1);
    suma[party] = (suma[party] || 0) + v; apuntar(party, e, v); n++;
  }
  if (!n) return;
  for (const party in suma) sumar(party, suma[party], '#cfe0ff');
  toast(`📮 <b>Voto por correo</b>: ${n} ${n === 1 ? 'persona que ya había elegido' : 'personas que ya habían elegido'} partido`, 'azul', 4);
  sfx.sobre(); pintarCola(); guardar();
}
function onCmd(cmd) {
  if (cmd === 'siguiente') {
    if (cerrarResultados) cerrarResultados();
    else if (espera) espera.saltar();
    else if (actual && !actual.cerrado) actual.saltar = true;
  } else if (cmd === 'conteo') {
    if (cerrarResultados) return cerrarResultados();
    if (fase !== 'mesa' || pedirConteo) return;
    pedirConteo = true;
    if (actual && !actual.cerrado) { actual.devolver = true; actual.saltar = true; }   // quien estaba en la mesa vuelve a la cola
    if (espera) espera.saltar();
  } else if (cmd === 'reset') {
    localStorage.removeItem(CLAVE); location.reload();
  }
}
addEventListener('keydown', ev => {
  if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
  const k = ev.key.toLowerCase();
  if (k === 'n' || k === 'arrowright' || k === ' ') { ev.preventDefault(); onCmd('siguiente'); }
  if (k === 'c') onCmd('conteo');
  if (k === 'm') { AJ.musica = !AJ.musica; volumen(); toast(AJ.musica ? '🎵 Música activada' : '🎵 Música desactivada', '', 2); }
  if (k === '0') { AJ.mudo = !AJ.mudo; volumen(); toast(AJ.mudo ? '🔇 Silencio total' : '🔊 Sonido activado', '', 2); }
});

function conectar() {
  fetch('/config').then(r => r.json()).then(d => { especiales = d.especiales || {}; pintarLeyenda(); pintarHud.robos = null; }).catch(() => {});
  const es = new EventSource(`/events?boot=${encodeURIComponent(sse.boot)}&since=${sse.last}`);
  es.onmessage = m => {
    let e; try { e = JSON.parse(m.data); } catch { return; }
    if (e.kind === 'hello') { if (e.boot !== sse.boot) { sse.boot = e.boot; sse.last = 0; guardar(); } estadoPend = true; return; }   // al (re)conectar reenvía el estado para el panel y el widget de la cola
    if (e.id) { if (e.id <= sse.last) return; sse.last = e.id; guardarPend = true; }
    if (e.kind === 'gift') onGift(e); else if (e.kind === 'chat') onChat(e); else if (e.kind === 'join') onJoin(e); else if (e.kind === 'cmd') onCmd(e.cmd);
  };
}

// modo demostración: público simulado (sin servidor, o con ?demo)
function demo() {
  const nombres = ['Miso', 'Vera', 'Bruno', 'Lucía', 'DaniRM', 'Nora', 'Keko99', 'Sofi', 'Tomi', 'Aitana', 'Leo', 'Marta', 'Hugo', 'Carla', 'Pau', 'Irene'];
  const bucle = async () => {
    for (;;) {
      await sleep(2 + Math.random() * 5);
      if (cola.length > 6) continue;
      const name = pick(nombres) + Math.floor(Math.random() * 90), r = Math.random();
      if (Math.random() < .35) { onJoin({ uid: name.toLowerCase(), name, img: '' }); continue; }
      const tipo = r < .05 ? 'mitin' : r < .1 ? 'ciberataque' : r < .14 ? 'pucherazo' : r < .2 ? 'atraco' : r < .32 ? 'policia' : 'voto';
      onGift({ uid: name.toLowerCase(), name, img: '', coins: tipo === 'voto' ? pick([1, 1, 5, 10, 30, 99, 199, 500, 1000]) : 500, tipo });
    }
  };
  const respuestas = async () => {
    for (;;) {
      await sleep(.5);
      if (!espera || espera.demo) continue;
      espera.demo = true; const uid = espera.uid;
      await sleep(1.5 + Math.random() * 4);
      if (espera && espera.uid === uid && Math.random() < .9) onChat({ uid, party: Math.random() < .12 ? 'blanco' : pick(PARTIDOS).id });
      else if (espera && espera.uid === uid) { await sleep(3); onCmd('siguiente'); }
    }
  };
  bucle(); respuestas();
}

// ------------------------------------------------------------------ bucle principal
async function director() {
  for (;;) {
    if (pedirConteo) { pedirConteo = false; try { await conteo(); } catch (err) { console.error(err); fase = 'mesa'; } continue; }
    const e = cola.shift();
    if (!e) { await sleep(.25); continue; }
    try { await atender(e); } catch (err) { console.error(err); }
    actual = null; pintarCola(); guardar();
    await sleep(.3);
  }
}

// ------------------------------------------------------------------ cámara con el ratón
// Arrastrar = girar la vista · rueda = zoom · doble clic = volver al centro
const EJE_Y = new THREE.Vector3(0, 1, 0);
const vista = { yaw: 0, pitch: 0, oyaw: 0, opitch: 0, fov: 52, arrastre: null, tiembla: 0 };
canvas.style.cursor = 'grab';
canvas.addEventListener('pointerdown', ev => {
  if (ev.button !== 0) return;
  vista.arrastre = { x: ev.clientX, y: ev.clientY, yaw: vista.oyaw, pitch: vista.opitch };
  canvas.setPointerCapture(ev.pointerId); canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', ev => {
  const a = vista.arrastre; if (!a) return;
  const k = THREE.MathUtils.degToRad(camera.fov) / H;          // arrastrar mueve la escena con el cursor
  vista.oyaw = clamp(a.yaw + (ev.clientX - a.x) * k, -1.35, 1.35);
  vista.opitch = clamp(a.pitch + (ev.clientY - a.y) * k, -.75, .6);
});
const soltar = () => { vista.arrastre = null; canvas.style.cursor = 'grab'; };
canvas.addEventListener('pointerup', soltar); canvas.addEventListener('pointercancel', soltar);
canvas.addEventListener('dblclick', () => { vista.oyaw = vista.opitch = 0; vista.fov = 52; });
canvas.addEventListener('wheel', ev => { ev.preventDefault(); vista.fov = clamp(vista.fov + Math.sign(ev.deltaY) * 4, 24, 70); }, { passive: false });

let pantallaT = 0;
function paso(dt) {
  T += dt;
  for (let i = timers.length - 1; i >= 0; i--) if (T >= timers[i].t) timers.splice(i, 1)[0].r();
  for (let i = tweens.length - 1; i >= 0; i--) {
    const w = tweens[i], k = Math.min(1, (T - w.t0) / w.dur);
    w.fn(w.ease(k));
    if (k >= 1) { tweens.splice(tweens.indexOf(w), 1); w.r(); }
  }
  animarPersonas(dt);
  if (espera && (CFG.auto || espera.auto) && T >= espera.fin) espera.saltar();
  if (T >= correoT) { correoT = T + 3; votoPorCorreo(); }
  for (const r of robos) if (!r.resuelto && T >= r.fin && fase === 'mesa') atracoFallido(r);
  for (const m of mitines) if (T >= m.fin && !m.avisado) { m.avisado = true; toast(`📣 Se acabó el mitin de ${etq(m.party)}: sus votos vuelven a valer lo normal`, '', 5); guardar(); }
  // mirada del presidente
  let ox = MIRA.x, oy = MIRA.y, oz = MIRA.z;
  if (camFoco && T < camFoco.hasta) { ox = camFoco.x; oy = camFoco.y; oz = camFoco.z; }
  else if (actual) {
    const q = actual.p.position;
    ox = MIRA.x + (q.x - MIRA.x) * .3; oy = 1.12 + clamp((-q.z - 2.5) / 7, 0, 1) * .3; oz = -2.2 + Math.min(0, q.z + 2.5) * .3;
  }
  const k = 1 - Math.exp(-dt * 3.2);
  mira.x += (ox - mira.x) * k; mira.y += (oy - mira.y) * k; mira.z += (oz - mira.z) * k;
  camera.position.set(CAM.x + Math.sin(T * .7) * .012, CAM.y + Math.sin(T * 1.1) * .008, CAM.z);
  camera.lookAt(mira);
  // vista libre con el ratón, sumada a la mirada automática
  vista.yaw += (vista.oyaw - vista.yaw) * (1 - Math.exp(-dt * 14));
  vista.pitch += (vista.opitch - vista.pitch) * (1 - Math.exp(-dt * 14));
  camera.rotateOnWorldAxis(EJE_Y, vista.yaw); camera.rotateX(vista.pitch);
  if (T < vista.tiembla) { camera.rotateZ((Math.random() - .5) * .025); camera.rotateX((Math.random() - .5) * .018); }
  if (Math.abs(camera.fov - vista.fov) > .01) { camera.fov += (vista.fov - camera.fov) * (1 - Math.exp(-dt * 10)); camera.updateProjectionMatrix(); }
  if (T >= pantallaT) { pantallaT = T + (T < hackHasta ? .09 : .6); pintarPantalla(); }
}
function dibujar() { camera.updateMatrixWorld(); pintarHud(); renderer.render(scene, camera); }

let manual = false, antes = performance.now();
function cuadro(ahora) {
  const dt = Math.min(.05, (ahora - antes) / 1000); antes = ahora;
  if (!manual) paso(dt);
  dibujar();
  requestAnimationFrame(cuadro);
}

// para probar desde la consola: mesa.regalo('Ana', 50), mesa.chat('Ana', 'psoe'), mesa.avanzar(10)…
window.mesa = {
  regalo: (name, coins = 1, tipo = 'voto', img = '') => onGift({ uid: String(name).toLowerCase().replace(/\s+/g, ''), name, img, coins, tipo }),
  yo: (name, img = '') => onJoin({ uid: String(name).toLowerCase().replace(/\s+/g, ''), name, img }),
  // party: 'pp', 'vox', 'psoe', 'fa', 'blanco', 'nulo' o 'doble'
  chat: (name, party) => onChat({ uid: String(name).toLowerCase().replace(/\s+/g, ''), party }),
  cmd: onCmd,
  audio: () => ({ estado: ac && ac.state, ajustes: { ...AJ }, compas: MUS.i }),
  async avanzar(seg = 1) {
    manual = true;
    const mc = new MessageChannel();
    for (let i = 0, n = Math.round(seg * 30); i < n; i++) {
      paso(1 / 30);
      await new Promise(r => { mc.port1.onmessage = r; mc.port2.postMessage(0); });
    }
    dibujar(); manual = false; antes = performance.now();
    return this.estado();
  },
  estado: () => ({
    T: +T.toFixed(1), fase, votos: { ...votos }, blancos, nulos, cola: cola.map(e => `${e.name}:${e.coins}:${e.tipo}`),
    actual: actual && `${actual.e.name}:${actual.e.tipo}`, esperando: espera && +(espera.fin - T).toFixed(1),
    robos: robos.map(r => `${r.party}:${Math.ceil(r.fin - T)}${r.resuelto ? ':resuelto' : ''}`), sub: $('sub').textContent,
    mitines: mitines.filter(m => T < m.fin).map(m => `${m.party}:${Math.ceil(m.fin - T)}`),
    interventores: Object.fromEntries(Object.entries(interv).map(([k, v]) => [k, v.uid])),
  }),
};

cargar(); ordenar(); pintarCola(); pintarLeyenda(); revisarInterventores(false);
if (CFG.demo) demo(); else conectar();
director();
requestAnimationFrame(cuadro);
audio();          // si el navegador lo permite sin clic, el sonido arranca ya

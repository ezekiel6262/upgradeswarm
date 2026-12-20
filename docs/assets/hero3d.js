// Hero scene: one repo fans out into parallel upgrade lanes, cards turn
// blue -> amber (agent fixing) -> green, and converge into one pull request.
import * as THREE from './vendor/three.module.min.js';

const canvas = document.getElementById('swarm3d');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const C = { blue: 0x5b8cff, amber: 0xf5a524, green: 0x3ecf8e, violet: 0xa78bfa, red: 0xf2555a };

let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }); }
catch { canvas.remove(); throw new Error('no webgl'); }
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x0b0d12, 0.045);
const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
camera.position.set(0, 0.4, 17);

const world = new THREE.Group();
world.position.y = -1.6;
scene.add(world);

// ---- repo core
const core = new THREE.Group();
core.position.set(-7.2, 0, 0);
const coreWire = new THREE.Mesh(new THREE.IcosahedronGeometry(1.05, 1), new THREE.MeshBasicMaterial({ color: C.violet, wireframe: true, transparent: true, opacity: .55 }));
const coreIn = new THREE.Mesh(new THREE.IcosahedronGeometry(.62, 2), new THREE.MeshBasicMaterial({ color: 0x7c5cf5, transparent: true, opacity: .9 }));
const coreHalo = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 24), new THREE.MeshBasicMaterial({ color: C.violet, transparent: true, opacity: .07, blending: THREE.AdditiveBlending, depthWrite: false }));
core.add(coreWire, coreIn, coreHalo);
world.add(core);

// ---- PR node
const pr = new THREE.Group();
pr.position.set(7.2, 0, 0);
const ring = new THREE.Mesh(new THREE.TorusGeometry(1.0, .045, 12, 80), new THREE.MeshBasicMaterial({ color: C.green, transparent: true, opacity: .9 }));
const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.35, .015, 8, 80), new THREE.MeshBasicMaterial({ color: C.green, transparent: true, opacity: .35 }));
const prCore = new THREE.Mesh(new THREE.OctahedronGeometry(.42, 0), new THREE.MeshBasicMaterial({ color: C.green, wireframe: true }));
const prHalo = new THREE.Mesh(new THREE.SphereGeometry(1.5, 24, 24), new THREE.MeshBasicMaterial({ color: C.green, transparent: true, opacity: .05, blending: THREE.AdditiveBlending, depthWrite: false }));
pr.add(ring, ring2, prCore, prHalo);
world.add(pr);

// ---- lanes (10 upgrades, the demo run's shape: 5 clean, 4 fixed, 1 escalated)
// kind: 0 clean, 1 fixed, 2 escalated
const KINDS = [0, 1, 0, 1, 0, 1, 0, 2, 0, 1];
const N = KINDS.length;
const lanes = KINDS.map((kind, k) => {
  const y = (k - (N - 1) / 2) * 0.62;
  const z = Math.sin(k * 1.7) * 1.6;
  const curve = new THREE.CubicBezierCurve3(
    new THREE.Vector3(-7.2, 0, 0),
    new THREE.Vector3(-3.2, y * 1.9, z),
    new THREE.Vector3(3.2, y * 1.9, z),
    new THREE.Vector3(7.2, 0, 0));
  const pts = curve.getPoints(80);
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: 0x3a4157, transparent: true, opacity: .55 }));
  world.add(line);

  const card = new THREE.Group();
  const face = new THREE.Mesh(new THREE.BoxGeometry(.46, .28, .03), new THREE.MeshBasicMaterial({ color: C.blue, transparent: true, opacity: .92 }));
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(face.geometry), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .35 }));
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, .8), new THREE.MeshBasicMaterial({ color: C.blue, transparent: true, opacity: .18, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.position.z = -.05;
  card.add(glow, face, edge);
  world.add(card);
  return { kind, curve, line, card, face, glow, start: .02 * k + Math.random() * .04, h: .34 + ((k * 7) % 10) / 10 * .32 };
});

// ---- particles flowing along lanes
const P = 900;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(P * 3), pCol = new Float32Array(P * 3);
const pLane = new Uint8Array(P), pU = new Float32Array(P), pSpd = new Float32Array(P), pJit = new Float32Array(P * 3);
const tmp = new THREE.Vector3(), col = new THREE.Color();
for (let i = 0; i < P; i++) {
  pLane[i] = i % N; pU[i] = Math.random(); pSpd[i] = .04 + Math.random() * .08;
  pJit[i * 3] = (Math.random() - .5) * .25; pJit[i * 3 + 1] = (Math.random() - .5) * .25; pJit[i * 3 + 2] = (Math.random() - .5) * .25;
}
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
const dot = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.3, 'rgba(255,255,255,.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const particles = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: .09, map: dot, vertexColors: true, transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false }));
world.add(particles);

// ---- dust / stars
const S = 700, sPos = new Float32Array(S * 3);
for (let i = 0; i < S; i++) { sPos[i * 3] = (Math.random() - .5) * 60; sPos[i * 3 + 1] = (Math.random() - .5) * 30; sPos[i * 3 + 2] = -Math.random() * 30 - 2; }
const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(sPos, 3)),
  new THREE.PointsMaterial({ size: .07, map: dot, color: 0x8a91a3, transparent: true, opacity: .55, depthWrite: false }));
scene.add(stars);

// ---- timeline
const CYCLE = 10; // seconds
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const BLUE = new THREE.Color(C.blue), GREEN = new THREE.Color(C.green);
const MID = [GREEN, new THREE.Color(C.amber), new THREE.Color(C.violet)];

// Returns {u (0..1 along curve), color, wobble} for a lane at cycle time s (0..1)
function laneState(L, s) {
  const t = clamp((s - L.start) / (.86 - L.start));
  if (L.kind === 0) {
    // clean: out to the middle, quick check, then on to the PR
    const h = L.h, u = t < .45 ? ease(t / .45) * h : h + ease(clamp((t - .55) / .45)) * (1 - h);
    return { u, color: t < .3 ? C.blue : C.green, wobble: 0 };
  }
  if (L.kind === 1) {
    const h = L.h, u = t < .3 ? ease(t / .3) * h : t < .7 ? h : h + ease((t - .7) / .3) * (1 - h);
    return { u, color: t < .22 ? C.blue : t < .66 ? C.amber : C.green, wobble: t > .3 && t < .7 ? 1 : 0 };
  }
  // escalated: amber, then a violet "stronger model" flash, then green
  const h = L.h, u = t < .3 ? ease(t / .3) * h : t < .84 ? h : h + ease((t - .84) / .16) * (1 - h);
  const color = t < .22 ? C.blue : t < .58 ? C.amber : t < .66 ? C.violet : t < .8 ? C.amber : C.green;
  return { u, color, wobble: t > .3 && t < .84 ? 1.6 : 0 };
}

let mx = 0, my = 0, tx = 0, ty = 0, scrollK = 0;
addEventListener('pointermove', e => { tx = e.clientX / innerWidth - .5; ty = e.clientY / innerHeight - .5; }, { passive: true });
addEventListener('scroll', () => { scrollK = Math.min(1, scrollY / innerHeight); }, { passive: true });

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // keep the whole swarm in frame on narrow screens
  camera.position.z = w < 700 ? 26 : w < 1100 ? 20 : 17;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

function render(time) {
  const sec = time / 1000;
  const s = (sec % CYCLE) / CYCLE;

  mx += (tx - mx) * .04; my += (ty - my) * .04;
  world.rotation.y = mx * .35 + Math.sin(sec * .15) * .08;
  world.rotation.x = my * .18 + .08;
  camera.position.y = .4 - scrollK * 2.2;
  world.position.z = -scrollK * 4;
  renderer.domElement.style.opacity = '';

  coreWire.rotation.set(sec * .3, sec * .4, 0);
  coreIn.scale.setScalar(1 + Math.sin(sec * 2.2) * .05 + (s < .1 ? (1 - s / .1) * .25 : 0));

  let arrived = 0;
  for (const L of lanes) {
    const st = laneState(L, s);
    L.curve.getPointAt(clamp(st.u), tmp);
    L.card.position.copy(tmp);
    if (st.wobble) { L.card.position.y += Math.sin(sec * 9 + L.start * 40) * .05 * st.wobble; L.card.rotation.z = Math.sin(sec * 6) * .08 * st.wobble; }
    else L.card.rotation.z *= .9;
    L.card.lookAt(camera.position);
    L.face.material.color.setHex(st.color);
    L.glow.material.color.setHex(st.color);
    L.glow.material.opacity = st.color === C.violet ? .5 : .2;
    const vis = st.u > .985 ? 0 : 1;
    L.card.visible = vis && s > L.start;
    L.line.material.opacity = st.color === C.amber ? .9 : .5;
    L.line.material.color.setHex(st.color === C.amber ? 0x6b5320 : st.color === C.green ? 0x1f5a43 : 0x3a4157);
    if (st.u > .985) arrived++;
  }
  const done = arrived / N;
  ring.scale.setScalar(1 + done * .25 + (done === 1 ? Math.sin(sec * 6) * .04 : 0));
  ring.rotation.z = sec * .5;
  ring2.rotation.x = sec * .6;
  prCore.rotation.y = sec;
  prHalo.material.opacity = .04 + done * .14;

  for (let i = 0; i < P; i++) {
    const L = lanes[pLane[i]];
    pU[i] = (pU[i] + pSpd[i] * .016) % 1;
    L.curve.getPointAt(pU[i], tmp);
    pPos[i * 3] = tmp.x + pJit[i * 3]; pPos[i * 3 + 1] = tmp.y + pJit[i * 3 + 1]; pPos[i * 3 + 2] = tmp.z + pJit[i * 3 + 2];
    const u = pU[i];
    col.copy(u < .4 ? BLUE : u < .62 ? MID[L.kind] : GREEN);
    const f = .35 + .65 * Math.sin(pU[i] * Math.PI);
    pCol[i * 3] = col.r * f; pCol[i * 3 + 1] = col.g * f; pCol[i * 3 + 2] = col.b * f;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
  stars.rotation.y = sec * .01;

  renderer.render(scene, camera);
}

let running = false, raf = 0;
const loop = t => { render(t); raf = requestAnimationFrame(loop); };
function start() { if (!running && !reduce) { running = true; raf = requestAnimationFrame(loop); } }
function stop() { running = false; cancelAnimationFrame(raf); }

if (reduce) { render(CYCLE * 1000 * .55); }
else {
  new IntersectionObserver(([e]) => e.isIntersecting ? start() : stop()).observe(canvas);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
}
requestAnimationFrame(() => canvas.classList.add('on'));

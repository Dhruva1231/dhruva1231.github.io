// FIG. 1: the FTC robot drawn as patent line art, plus the "Drive it" field.
// One renderer, one canvas. The canvas moves into the dialog while driving.
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const INK = 0x141414;
const fig = document.querySelector('#fig1');
const slot = fig.querySelector('.robot');
const dlg = document.querySelector('#drive');
const field = dlg.querySelector('.field');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;

const lineMat = new T.ShaderMaterial({
  side: T.DoubleSide,
  uniforms: { parts: { value: Array.from({ length: 11 }, () => new T.Matrix4()) } },
  vertexShader: 'uniform mat4 parts[11];attribute float part;varying vec3 n;varying float z;void main(){mat4 m=parts[int(part+.5)];n=normalMatrix*(mat3(m)*normal);vec4 p=modelViewMatrix*(m*vec4(position,1.));z=-p.z;gl_Position=projectionMatrix*p;}',
  fragmentShader: 'varying vec3 n;varying float z;void main(){vec3 m=normalize(n);gl_FragColor=vec4(m.z<0.?-m:m,z);}'
});

/* ---------- joints ----------
   The CAD file is one merged mesh. robot-parts.json labels each vertex with the joint it rides on
   (run lengths, in vertex order): 0 chassis, 1 turret, 2 lift, 3 arm, 4 bucket, 5 intake, 6 spinner, 7-10 wheels. */
const HINGE = new T.Vector3(0, 40.8, 0), WRIST = new T.Vector3(32.3, 41.5, 0), ROLLER = new T.Vector3(50.5, 42.8, 0), SPIN = new T.Vector3(-18.9, 0, 0);
const WHEELS = [[-15.7, -19.15], [15.6, -19.15], [15.6, 19.1], [-15.65, 19.1]];
const J = { turret: 0, lift: 0, arm: 0, bucket: 0, intake: 0, spinner: 0, wheels: [0, 0, 0, 0] };
const X = new T.Vector3(1, 0, 0), Y = new T.Vector3(0, 1, 0), Z = new T.Vector3(0, 0, 1);
const PM = lineMat.uniforms.parts.value;
const A = new T.Matrix4(), B = new T.Matrix4();
function about(out, parent, c, axis, a) {
  A.makeTranslation(c.x, c.y, c.z).multiply(B.makeRotationAxis(axis, a)).multiply(new T.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  out.copy(parent).multiply(A);
}
// Keep the arm out of the tower cap, the chassis and the floor.
function limits() {
  const y = HINGE.y + J.lift;
  const up = Math.min(0.87, Math.atan(Math.max(0, 40.8 - y) / 2.3));
  const down = Math.max(0, Math.min(Math.atan((y - 17.8) / 21), Math.asin(Math.min(1, (y - 9) / 50))));
  return [-down, up];
}
function pose() {
  J.lift = Math.max(-20, Math.min(0, J.lift));
  const [lo, hi] = limits();
  J.arm = Math.max(lo, Math.min(hi, J.arm));
  J.bucket = Math.max(-0.9, Math.min(1.1, J.bucket));
  PM[1].makeRotationY(J.turret);
  PM[2].copy(PM[1]).multiply(A.makeTranslation(0, J.lift, 0));
  about(PM[3], PM[2], HINGE, Z, J.arm);
  about(PM[4], PM[3], WRIST, Z, J.bucket);
  about(PM[5], PM[4], ROLLER, Z, J.intake);
  about(PM[6], PM[1], SPIN, Y, J.spinner);
  WHEELS.forEach((w, i) => about(PM[7 + i], PM[0], new T.Vector3(w[0], 4.8, w[1]), Z, J.wheels[i]));
}
// Reference numerals: which joint, and the point on it the leader line touches.
const REFS = [
  { n: 10, key: 'turret', part: 1, at: [-14, 17, 9.8], dir: [-1, -0.25], far: 120 },
  { n: 12, key: 'lift', part: 2, at: [-7, 43, 4.3], dir: [-0.6, -0.8], far: 60 },
  { n: 14, key: 'arm', part: 3, at: [24, 43.5, 2.9], dir: [0.3, -1], far: 76 },
  { n: 16, key: 'bucket', part: 4, at: [42, 36, 5.2], dir: [0.25, 1], far: 72 },
  { n: 18, key: 'intake', part: 5, at: [50.5, 42.8, 8], dir: [0.5, -0.9], far: 56 },
  { n: 20, key: 'spinner', part: 6, at: [-21, 34.5, 4.3], dir: [-1, -0.3], far: 60 }
];

let R, canvas, rt, quad, quadCam, edgeMat;
let robotScene, paperScene, pivot, shadow, ready = null, mode = 'fig';
const cam = new T.PerspectiveCamera(28, 1, 5, 2000);
// Robot units are centimetres. Forward (the arm) is +x; chassis centre is about (0, -16).
const CENTER = new T.Vector3(0, 0, -16.2), FLOOR = -4.1;


function setup() {
  R = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  R.autoClear = false;
  R.setClearColor(0xffffff, 0);
  canvas = R.domElement;
  canvas.setAttribute('aria-label', 'Java The Hutts FTC robot, 3D drawing');
  canvas.setAttribute('role', 'img');
  rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter });
  edgeMat = new T.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { t: { value: rt.texture }, px: { value: new T.Vector2() }, w: { value: 1 } },
    vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `varying vec2 u;uniform sampler2D t;uniform vec2 px;uniform float w;
    void main(){
      vec2 a=vec2(px.x*w,0.),b=vec2(0.,px.y*w);
      vec4 c=texture2D(t,u),l=texture2D(t,u-a),r=texture2D(t,u+a),d=texture2D(t,u-b),e=texture2D(t,u+b);
      float any=max(c.a,max(max(l.a,r.a),max(d.a,e.a)));
      if(any<=0.) discard;
      float ed;
      if(c.a<=0.||l.a<=0.||r.a<=0.||d.a<=0.||e.a<=0.) ed=1.;
      else{
        float nd=max(max(1.-dot(c.xyz,l.xyz),1.-dot(c.xyz,r.xyz)),max(1.-dot(c.xyz,d.xyz),1.-dot(c.xyz,e.xyz)));
        float zd=max(abs(l.a+r.a-2.*c.a),abs(d.a+e.a-2.*c.a));
        ed=max(smoothstep(.22,.5,nd)*.82,smoothstep(.006,.014,zd/c.a));
      }
      gl_FragColor=vec4(mix(vec3(1.),vec3(.08),ed),1.);
      #include <colorspace_fragment>
    }`
  });
  quad = new T.Scene();
  quad.add(new T.Mesh(new T.PlaneGeometry(2, 2), edgeMat));
  quadCam = new T.Camera();
  robotScene = new T.Scene();
  pivot = new T.Group();
  robotScene.add(pivot);
  buildField();
}

function load() {
  if (ready) return ready;
  fig.dataset.state = 'loading';
  ready = new Promise((ok, no) => {
    try { setup(); } catch (e) { return no(e); }
    const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
    const labels = fetch('/home/robot-parts.json').then(r => r.json()).catch(() => null);
    new GLTFLoader().setDRACOLoader(draco).load('/compressed.glb', async g => {
      const map = await labels;
      g.scene.updateMatrixWorld(true);
      g.scene.traverse(o => {
        if (!o.isMesh || o.name === 'Cube') return;
        const geo = o.geometry.applyMatrix4(o.matrixWorld).translate(-CENTER.x, -FLOOR, -CENTER.z);
        const n = geo.attributes.position.count, part = new Uint8Array(n);
        if (map && map.vertices === n) for (let i = 0, at = 0; i < map.runs.length; i += 2) { part.fill(map.runs[i], at, at + map.runs[i + 1]); at += map.runs[i + 1]; }
        geo.setAttribute('part', new T.BufferAttribute(part, 1));
        const m = new T.Mesh(geo, lineMat);
        m.frustumCulled = false;
        pivot.add(m);
      });
      slot.append(canvas);
      fig.dataset.state = 'ready';
      wireOrbit();
      size(); figCam(); draw();
      if (!calm) intro();
      ok();
    }, undefined, no);
  });
  ready.catch(e => { fig.dataset.state = 'failed'; console.warn(e); });
  return ready;
}

function size() {
  const box = canvas.parentElement.getBoundingClientRect();
  if (!box.width) return;
  R.setPixelRatio(Math.min(2, Math.max(devicePixelRatio, touch ? 1.5 : 2)));
  R.setSize(box.width, box.height, false);
  const b = R.getDrawingBufferSize(new T.Vector2());
  rt.setSize(b.x, b.y);
  edgeMat.uniforms.px.value.set(1 / b.x, 1 / b.y);
  cam.aspect = box.width / box.height;
  cam.updateProjectionMatrix();
}
new ResizeObserver(() => { if (canvas && canvas.parentElement === slot) { size(); figCam(); draw(); } }).observe(slot);
addEventListener('resize', () => { if (canvas && mode === 'drive') size(); });

function draw() {
  pose();
  R.setRenderTarget(rt); R.setClearColor(0, 0); R.clear(); R.render(robotScene, cam);
  R.setRenderTarget(null); R.setClearColor(0xffffff, 0); R.clear();
  if (mode === 'drive') R.render(paperScene, cam);
  R.render(quad, quadCam);
  leaders();
}

/* ---------- reference numerals ---------- */
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
svg.setAttribute('class', 'leads'); svg.setAttribute('aria-hidden', 'true');
const NAMES = { turret: 'Turret', lift: 'Lift', arm: 'Arm', bucket: 'Bucket', intake: 'Intake', spinner: 'Spinner' };
for (const r of REFS) {
  r.path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); svg.append(r.path);
  r.tag = document.createElement('button'); r.tag.type = 'button'; r.tag.className = 'numeral';
  r.tag.innerHTML = `${r.n}<span>${NAMES[r.key]}</span>`; r.tag.setAttribute('aria-label', 'Move the ' + NAMES[r.key].toLowerCase());
  r.tag.addEventListener('click', () => demo(r.key));
}
const v3 = new T.Vector3();
function leaders() {
  const box = canvas.parentElement, w = box.clientWidth, h = box.clientHeight;
  if (svg.parentElement !== box) box.append(svg, ...REFS.map(r => r.tag));
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  pivot.updateMatrixWorld(); cam.updateMatrixWorld();
  const proj = (x, y, z, m) => { v3.set(x, y, z).applyMatrix4(m).applyMatrix4(pivot.matrixWorld).project(cam); return [(v3.x + 1) / 2 * w, (1 - v3.y) / 2 * h]; };
  const scale = w < 500 ? 0.5 : 1, placed = [];
  for (const r of REFS) {
    const show = mode === 'fig' || moving.has(r.key);
    r.tag.hidden = !show; r.path.style.display = show ? '' : 'none';
    if (!show) continue;
    const [x, y] = proj(...r.at, PM[r.part]);
    let [dx, dy] = r.dir; const reach = r.far * scale, l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    let tx = Math.max(20, Math.min(w - 20, x + dx * reach)), ty = Math.max(16, Math.min(h - 16, y + dy * reach));
    for (const q of placed) if (Math.hypot(q[0] - tx, q[1] - ty) < 34) ty = Math.max(16, Math.min(h - 16, q[1] + (ty < q[1] ? -34 : 34)));
    placed.push([tx, ty]);
    const bx = (x + tx) / 2 - dy * 12, by = (y + ty) / 2 + dx * 12;
    r.path.setAttribute('d', `M${x.toFixed(1)} ${y.toFixed(1)}Q${bx.toFixed(1)} ${by.toFixed(1)} ${(tx - dx * 14).toFixed(1)} ${(ty - dy * 14).toFixed(1)}`);
    r.tag.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) translate(-50%,-50%)`;
  }
}
// Click a numeral on FIG. 1 and that joint moves once, out and back.
let demoing = false;
function demo(key) {
  if (mode !== 'fig' || demoing) return;
  demoing = true; introOn = false;
  const was = { ...J }, t0 = performance.now(), T1 = 2400;
  (function step(t) {
    const k = Math.min(1, Math.max(0, (t - t0) / T1)), s = Math.sin(k * Math.PI), e = k * k * (3 - 2 * k);
    if (mode !== 'fig') k < 1 && (demoing = false);
    if (!demoing) return;
    if (key === 'turret') J.turret = was.turret + e * Math.PI * 2;
    if (key === 'lift') J.lift = was.lift - 20 * s;
    if (key === 'arm') { J.lift = was.lift - 10 * Math.min(1, s * 1.6); J.arm = was.arm + 0.5 * s; }
    if (key === 'bucket') J.bucket = was.bucket + Math.sin(k * Math.PI * 2) * 0.8;
    if (key === 'intake') J.intake = was.intake - e * 14;
    if (key === 'spinner') J.spinner = was.spinner + e * 14;
    if (k === 1) { Object.assign(J, was); demoing = false; }
    figCam(); draw();
    if (demoing) requestAnimationFrame(step);
  })(t0);
}

/* ---------- FIG. 1 orbit ---------- */
let yaw = 0.72, pitch = 0.36;
function figCam() {
  if (mode !== 'fig') return;
  pivot.position.set(0, 0, 0); pivot.rotation.set(0, 0, 0);
  const fit = Math.max(1, 1.3 / cam.aspect), d = 148 * fit;
  const c = new T.Vector3(14, 21, 0);
  cam.position.set(c.x + d * Math.cos(pitch) * Math.sin(yaw), c.y + d * Math.sin(pitch), c.z + d * Math.cos(pitch) * Math.cos(yaw));
  cam.lookAt(c);
}
let pending = false;
function redraw() { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; if (mode === 'fig') { figCam(); draw(); } }); }
let introOn = false;
function intro() {
  const to = yaw, t0 = performance.now(); introOn = true;
  (function step(t) {
    if (!introOn || mode !== 'fig') return;
    const k = Math.max(0, Math.min(1, (t - t0) / 1600)), e = 1 - Math.pow(1 - k, 4);
    yaw = to - 0.55 * (1 - e); figCam(); draw();
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}
function wireOrbit() {
  let last = null;
  canvas.addEventListener('pointerdown', e => { if (mode !== 'fig') return; introOn = false; last = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (!last || mode !== 'fig') return;
    yaw -= (e.clientX - last[0]) * 0.008;
    pitch = Math.min(1.2, Math.max(-0.05, pitch + (e.clientY - last[1]) * 0.006));
    last = [e.clientX, e.clientY]; redraw();
  });
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { last = null; });
}

/* ---------- the field ---------- */
const HALF = 183, TILE = 61, claims = [...document.querySelectorAll('[data-claim]')];
const pads = claims.map((el, i) => {
  const a = (i - (claims.length - 1) / 2) * (Math.PI * 2 / claims.length) * 0.88, r = 118;
  return { el, n: el.dataset.claim, x: r * Math.cos(a), z: r * Math.sin(a) };
});
function seg(pts, color) {
  const g = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(pts, 3));
  return new T.LineSegments(g, new T.LineBasicMaterial({ color }));
}
function buildField() {
  paperScene = new T.Scene();
  const grid = [], wall = [], pad = [], hatch = [];
  for (let i = 1; i < 6; i++) { const v = -HALF + i * TILE; grid.push(v, 0, -HALF, v, 0, HALF, -HALF, 0, v, HALF, 0, v); }
  for (const y of [0, 30]) wall.push(-HALF, y, -HALF, HALF, y, -HALF, HALF, y, -HALF, HALF, y, HALF, HALF, y, HALF, -HALF, y, HALF, -HALF, y, HALF, -HALF, y, -HALF);
  for (let i = 0; i <= 6; i++) { const v = -HALF + i * TILE; for (const s of [-HALF, HALF]) wall.push(v, 0, s, v, 30, s, s, 0, v, s, 30, v); }
  for (const p of pads) {
    const s = 26;
    pad.push(p.x - s, 0, p.z - s, p.x + s, 0, p.z - s, p.x + s, 0, p.z - s, p.x + s, 0, p.z + s, p.x + s, 0, p.z + s, p.x - s, 0, p.z + s, p.x - s, 0, p.z + s, p.x - s, 0, p.z - s);
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const x = c.getContext('2d');
    x.fillStyle = '#141414'; x.font = '190px "STIX Two Text", Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(p.n, 128, 138);
    const m = new T.Mesh(new T.PlaneGeometry(42, 42).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true }));
    m.position.set(p.x, 0.1, p.z); paperScene.add(m);
  }
  // hatched shadow under the robot
  for (let k = -44; k <= 44; k += 4) { const x0 = Math.max(-25, k - 22), x1 = Math.min(25, k + 22); if (x1 > x0) hatch.push(x0, 0, x0 - k, x1, 0, x1 - k); }
  shadow = seg(hatch, 0x8d8d8d);
  paperScene.add(seg(grid, 0xc9c9c6), seg(wall, INK), seg(pad, INK), shadow);
}

/* ---------- driving ---------- */
const keys = new Set(), st = { x: -60, z: 0, a: 0, v: 0, s: 0, w: 0 };
const pad = { x: 0, y: 0 };
// Joints: [minus key, plus key, top speed per second]. One key means hold to run.
const JOINTS = { turret: ['ArrowRight', 'ArrowLeft', 2], lift: ['ArrowDown', 'ArrowUp', 18], arm: ['KeyF', 'KeyR', 0.9], bucket: ['KeyG', 'KeyT', 1.6], intake: [null, 'Space', -12], spinner: [null, 'KeyC', 12] };
const jv = { turret: 0, lift: 0, arm: 0, bucket: 0, intake: 0, spinner: 0 };
const moving = new Set();
function gamepad() {
  const g = navigator.getGamepads && [...navigator.getGamepads()].find(p => p && p.mapping === 'standard');
  const dz = v => Math.abs(v) < 0.12 ? 0 : v, o = { f: 0, s: 0, t: 0 };
  if (!g) return o;
  const b = i => g.buttons[i] ? g.buttons[i].value : 0;
  o.f = -dz(g.axes[1]); o.s = dz(g.axes[0]); o.t = -dz(g.axes[2]);
  o.turret = b(14) - b(15); o.lift = b(12) - b(13); o.arm = b(7) - b(6); o.bucket = b(5) - b(4); o.intake = b(0); o.spinner = b(1);
  o.read = b(3) > 0.5;
  return o;
}
const eye = new T.Vector3(), look = new T.Vector3();
const card = dlg.querySelector('.hud-card');
let on = null, raf = 0, prev = 0;

function place(dt) {
  const k = (...c) => c.some(x => keys.has(x)) ? 1 : 0;
  const gp = gamepad();
  const f = Math.max(-1, Math.min(1, k('KeyW') - k('KeyS') + pad.y + gp.f));
  const t = Math.max(-1, Math.min(1, k('KeyA') - k('KeyD') - pad.x + gp.t));
  const s = Math.max(-1, Math.min(1, k('KeyE') - k('KeyQ') + gp.s));
  const ease = 1 - Math.exp(-dt * 7);
  st.v += (f * 150 - st.v) * ease; st.s += (s * 120 - st.s) * ease; st.w += (t * 2.4 - st.w) * ease;
  for (const j in JOINTS) {
    const [minus, plus, speed] = JOINTS[j];
    const d = Math.max(-1, Math.min(1, k(plus) - (minus ? k(minus) : 0) + (gp[j] || 0)));
    jv[j] += (d * speed - jv[j]) * (1 - Math.exp(-dt * 9));
    J[j] += jv[j] * dt;
    if (Math.abs(jv[j]) > Math.abs(speed) * 0.04) moving.add(j); else moving.delete(j);
  }
  const rad = 4.8;
  // mecanum mixing; WHEELS order is rear left, front left, front right, rear right
  const fw = st.v, sw = st.s, tw = st.w * 34.6;
  J.wheels[0] -= (fw - sw - tw) / rad * dt; J.wheels[1] -= (fw + sw - tw) / rad * dt;
  J.wheels[2] -= (fw - sw + tw) / rad * dt; J.wheels[3] -= (fw + sw + tw) / rad * dt;
  if (gp.read && on) return read();
  st.a += st.w * dt;
  const c = Math.cos(st.a), n = Math.sin(st.a), lim = HALF - 32;
  st.x = Math.max(-lim, Math.min(lim, st.x + (c * st.v + n * st.s) * dt));
  st.z = Math.max(-lim, Math.min(lim, st.z + (-n * st.v + c * st.s) * dt));
  pivot.position.set(st.x, 0, st.z); pivot.rotation.y = st.a;
  shadow.position.copy(pivot.position); shadow.position.y = 0.05; shadow.rotation.y = st.a;
  const far = cam.aspect < 1 ? 1.35 : 1;
  const want = new T.Vector3(st.x - c * 205 * far, 135 * far, st.z + n * 205 * far);
  const aim = new T.Vector3(st.x + c * 45, far > 1 ? -38 : 12, st.z - n * 45);
  const q = dt ? 1 - Math.exp(-dt * 3.2) : 1;
  eye.lerp(want, q); look.lerp(aim, q);
  cam.position.copy(eye); cam.lookAt(look);
  const hit = pads.find(p => Math.hypot(p.x - st.x, p.z - st.z) < 44) || null;
  if (hit !== on) { on = hit; showCard(); }
}
function home() { Object.assign(J, { turret: 0, lift: 0, arm: 0, bucket: 0, intake: 0, spinner: 0, wheels: [0, 0, 0, 0] }); for (const j in jv) jv[j] = 0; moving.clear(); }
function showCard() {
  card.hidden = !on;
  if (!on) return;
  card.querySelector('.hud-n').textContent = 'Claim ' + on.n;
  card.querySelector('.hud-t').textContent = on.el.querySelector('h3').lastChild.textContent;
  card.querySelector('.hud-d').textContent = on.el.querySelector('.desc').textContent;
}
function loop(t) {
  const dt = Math.min(0.05, (t - prev) / 1000); prev = t;
  place(dt); draw();
  raf = requestAnimationFrame(loop);
}
async function drive() {
  const btns = document.querySelectorAll('[data-drive-open]');
  btns.forEach(b => { b.disabled = true; });
  try { await load(); } catch { return; } finally { btns.forEach(b => { b.disabled = false; }); }
  mode = 'drive'; introOn = demoing = false; keys.clear(); home();
  Object.assign(st, { x: -60, z: 0, a: 0, v: 0, s: 0, w: 0 });
  dlg.showModal(); document.documentElement.style.overflow = 'hidden';
  field.append(canvas); cam.fov = 34; size(); place(0); draw();
  prev = performance.now(); raf = requestAnimationFrame(loop);
}
function stop() {
  cancelAnimationFrame(raf); mode = 'fig'; keys.clear(); home(); pad.x = pad.y = 0; on = null; showCard();
  document.documentElement.style.overflow = '';
  slot.append(canvas); cam.fov = 28; size(); figCam(); draw();
}
function read() { const el = on && on.el; dlg.close(); if (el) el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' }); }
document.querySelectorAll('[data-drive-open]').forEach(b => b.addEventListener('click', drive));
dlg.addEventListener('close', stop);
dlg.querySelector('.hud-close').addEventListener('click', () => dlg.close());
dlg.querySelector('.hud-read').addEventListener('click', read);
const DRIVE = /^(Key[WASDQERFTGC]|Space|Arrow(Up|Down|Left|Right))$/;
// On-screen joint buttons: hold to move, with mouse or finger.
dlg.querySelectorAll('[data-key]').forEach(b => {
  b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); keys.add(b.dataset.key); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, () => keys.delete(b.dataset.key));
  b.addEventListener('contextmenu', e => e.preventDefault());
});
addEventListener('keydown', e => {
  if (mode !== 'drive') return;
  if (DRIVE.test(e.code) && !e.metaKey && !e.ctrlKey && !(e.code === 'Space' && e.target.closest('button'))) { keys.add(e.code); e.preventDefault(); }
  if (e.code === 'Enter' && on) { e.preventDefault(); read(); }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// touch pad
const stick = dlg.querySelector('.stick'), knob = stick.firstElementChild;
function steer(e) {
  const b = stick.getBoundingClientRect();
  let x = (e.clientX - b.left - b.width / 2) / (b.width / 2), y = (e.clientY - b.top - b.height / 2) / (b.height / 2);
  const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
  pad.x = x; pad.y = -y; knob.style.transform = `translate(${x * 36}px, ${y * 36}px)`;
}
stick.addEventListener('pointerdown', e => { stick.setPointerCapture(e.pointerId); steer(e); });
stick.addEventListener('pointermove', e => { if (stick.hasPointerCapture(e.pointerId)) steer(e); });
for (const n of ['pointerup', 'pointercancel']) stick.addEventListener(n, () => { pad.x = pad.y = 0; knob.style.transform = ''; });

// Computers load the 3D drawing right away. Phones keep the still until asked.
if (touch) { fig.addEventListener('click', e => { if (!e.target.closest('button') && !ready) load(); }); }
else (window.requestIdleCallback || setTimeout)(() => load().catch(() => {}));
window.__fig = { load, drive, st, J, demo, redraw: () => { figCam(); draw(); }, get canvas() { return canvas; } };

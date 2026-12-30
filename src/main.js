import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { parseSTL, buildBinarySTL } from './stl.js';
import { layFlat, flip, recenter, repairMesh, archBase, baseFill, SEAT } from './geom.js';
import { textSolid, placeText, wrapText } from './text3d.js';
import { scanToModel, isOpenScan, orientScan } from './scanmodel.js';
import { cutBelow } from './cutmesh.js';
import { plateName } from './naming.js';
import { request, fire } from './client.js';
import { initPrint, invalidate, getLast, getBuildState, setBuildState, updateSummary, resinName, currentResin, runSlice, printerSwitched, dropPrinterResins, resinIndexFor, makeDeadTest } from './print.js';
import * as store from './store.js';
import { askText, askConfirm, showAlert, openFeedback, askChoice, checkForUpdates, offerInstall } from './ask.js';
import { readZip, writeZip } from './zip.js';
import { buildExpoPreview, disposeGroup } from './expoPreview.js';
import { SUPPORT_DEFAULTS, autoSupportPoints, supportGeometry, liftFor, tipBase } from './supports.js';
import { smartSupportPoints } from './smartSupports.js';
import { deadDist, deadLabel } from './deadzones.js';
import { columnMap, hollowInfo, autoHoles, probeHole, fitBaseHole, edgeAlong, holeGeometry } from './holes.js';

// ---------------- settings ----------------
// The two Phrozen printers that were built in up to 1.0.31 (only used to keep them on existing installs).
// A new install has no printers in its list: the user adds the ones they own.
const PRINTER_PRESETS = [
  { name: 'Phrozen Sonic Mighty Revo 16K', w: 211.68, d: 118.37, h: 235, resX: 15120, resY: 6230 },
  { name: 'Phrozen Sonic Mighty Revo 14K', w: 223.78, d: 126.98, h: 235, resX: 13320, resY: 5120 },
];
// first start on this PC (nothing saved yet): ask for the user's printer
const firstRun = !localStorage.getItem('ta.settings');
// the user's printers (+ New printer, or read from imported files)
const userPrinters = JSON.parse(localStorage.getItem('ta.userPrinters') || '{}');
// Up to 1.0.31 the two Phrozen printers were built in. An existing install keeps the ones it still
// showed, now as its own printers (same keys, so their resins, dead zones and builds stay with them).
if (!localStorage.getItem('ta.printersOwn')) {
  if (!firstRun) {
    const hidden = new Set(JSON.parse(localStorage.getItem('ta.hiddenPrinters') || '[]'));
    const kept = {};
    if (!hidden.has('revo16k')) kept.revo16k = { ...PRINTER_PRESETS[0], user: true };
    if (!hidden.has('revo14k')) kept.revo14k = { ...PRINTER_PRESETS[1], user: true };
    const rest = { ...userPrinters };
    for (const k of Object.keys(userPrinters)) delete userPrinters[k];
    Object.assign(userPrinters, kept, rest);
    localStorage.setItem('ta.userPrinters', JSON.stringify(userPrinters));
  }
  localStorage.removeItem('ta.hiddenPrinters');
  localStorage.setItem('ta.printersOwn', '1');
}
const PRINTERS = {};
// list order: the user's printers, then "Custom printer"
function rebuildPrinters() {
  for (const k of Object.keys(PRINTERS)) delete PRINTERS[k];
  Object.assign(PRINTERS, userPrinters);
  PRINTERS.custom = { name: 'Custom printer', w: 200, d: 120, h: 200, resX: 15120, resY: 6230 };
}
rebuildPrinters();
const savePrinters = () => {
  localStorage.setItem('ta.userPrinters', JSON.stringify(userPrinters));
  window.archnest?.flush?.(); // in the app: write it to disk now, so a deleted printer stays deleted
};
const DEFAULTS = { printer: 'revo16k', w: 211.68, d: 118.37, h: 235, resX: 15120, resY: 6230, gap: 2, margin: 3, step: 10, cell: 0.5, autoFlat: true, autoArrange: true, deadR: 3, deadTool: 'spot', deadBrush: 2, deadErase: 3,
  cutH: 1, fillH: 2, modelBaseH: 2, deadTestT: 0.5, textH: 4, textD: 0.8, hollowWall: 2, hollowMode: 'off', holeD: 3, ventD: 3, ventN: 2, ventBase: true,
  supTip: 0.4, supTipLen: 1.2, supSpacing: 2.5, supAngle: 45, supInternal: true,
  supPillar: 1.0, supFoot: 2.0, supLift: 5, supBrace: true, supBraceD: 0.8, supBraceH: 3,
  raftType: 'mini', raftT: 1.0, raftGap: 3, raftR: 3, supStruct: 'classic', treeDist: 4, tiltDeg: 20 };
const S = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('ta.settings') || '{}') };
if (S.printer === 'revo') S.printer = 'revo14k';
if (!PRINTERS[S.printer]) S.printer = Object.keys(PRINTERS)[0];
if (S.printer !== 'custom') Object.assign(S, { w: PRINTERS[S.printer].w, d: PRINTERS[S.printer].d, h: PRINTERS[S.printer].h || 235, resX: PRINTERS[S.printer].resX, resY: PRINTERS[S.printer].resY });
const saveSettings = () => localStorage.setItem('ta.settings', JSON.stringify(S));
const deadKey = () => `ta.dead.${S.printer}`;
let dead = JSON.parse(localStorage.getItem(deadKey()) || '[]');
const saveDead = () => localStorage.setItem(deadKey(), JSON.stringify(dead));
let deadDraft = null; // zone being dragged out (brush / box)
const deadUndo = [];

const $ = (id) => document.getElementById(id);

// ---------------- scene ----------------
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, preserveDrawingBuffer: false });
renderer.localClippingEnabled = true; // models hide what is cut off below the plate
renderer.setPixelRatio(window.devicePixelRatio);
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
// light / dark mode (the 3D view colours follow the page)
const THEMES = {
  dark: { bg: 0x1b1c1f, plate: 0x3a3b40, grid: 0x55575e, border: 0x9a9da5, label: '#9a9da5' },
  light: { bg: 0xe4e6ea, plate: 0xc9ccd2, grid: 0xaeb2ba, border: 0x6b707a, label: '#4d535e' },
};
let theme = localStorage.getItem('ta.theme') === 'light' ? 'light' : 'dark';
const TH = () => THEMES[theme];
document.body.classList.toggle('light', theme === 'light');
scene.background = new THREE.Color(TH().bg);
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const camera = new THREE.PerspectiveCamera(35, 1, 1, 5000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x404048, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-150, -250, 400);
scene.add(sun);
const sun2 = new THREE.DirectionalLight(0xffffff, 0.5);
sun2.position.set(200, 200, 150);
scene.add(sun2);

const plateGroup = new THREE.Group();
scene.add(plateGroup);
const deadGroup = new THREE.Group();
scene.add(deadGroup);
const modelGroup = new THREE.Group();
scene.add(modelGroup);
const expoGroup = new THREE.Group(); // exposure test cells (display only)
scene.add(expoGroup);

function textSprite(text, color) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = color || TH().label; g.font = '600 34px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 32);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false }));
  sp.scale.set(32, 8, 1);
  return sp;
}

// Plates of the current build, like Bambu Studio: the active plate sits at 0,0 and its models are in
// `models`; the other plates are drawn beside it (one plate width + PLATE_GAP apart) with their models.
// Each plate is sliced and sent on its own. plates[i] = { models (null for the active one), print, sent }.
const PLATE_GAP = 30;
const pitch = () => S.w + PLATE_GAP;
let plates = [{ models: null, print: null, sent: null }], curPlate = 0;
const otherGroup = new THREE.Group();
scene.add(otherGroup);
const plateModels = (i) => (i === curPlate ? models : plates[i].models || []);
// what was on a plate when it was sent: moving, adding or removing a model clears the "printed" mark
const plateSig = (list) => JSON.stringify(list.map((m) => [m.uid, +m.mesh.position.x.toFixed(2), +m.mesh.position.y.toFixed(2), +m.mesh.rotation.z.toFixed(3), m.cut || 0, m.pos.length]));
const isFixed = (i) => isSent(i) || !!plates[i]?.locked; // never repacked, takes no models from other plates
function nextFree(i) { let j = i + 1; while (plates[j] && isFixed(j)) j++; return plates[j] ? j : addPlate(); }
// may the active plate be changed? (every edit asks this first)
function unlocked() {
  if (!plates[curPlate].locked) return true;
  note = `Plate ${curPlate + 1} is locked. Click the lock on its button to unlock it.`; updateStatus();
  return false;
}
function toggleLock(i) {
  plates[i].locked = !plates[i].locked;
  if (i === curPlate && plates[i].locked) { setHoleMode(false); setTextMode(false); setPlacement(false); }
  note = plates[i].locked ? `Plate ${i + 1} locked: its models can't be moved, changed or removed.` : `Plate ${i + 1} unlocked.`;
  buildPlate(); updateStatus(); saveBuildSoon();
}
const isSent = (i) => !!(plates[i] && plates[i].sent && plates[i].sent.sig === plateSig(plateModels(i)));

function buildPlate() {
  plateGroup.clear();
  for (const g of [...otherGroup.children]) { for (const c of [...g.children]) if (c.userData.isModel) g.remove(c); otherGroup.remove(g); }
  plates.forEach((p, i) => {
    const g = new THREE.Group();
    g.position.x = (i - curPlate) * pitch();
    plateMeshes(g, i);
    if (i === curPlate) { for (const c of [...g.children]) plateGroup.add(c); return; }
    for (const m of p.models || []) { m.mesh.userData.isModel = true; g.add(m.mesh); }
    otherGroup.add(g);
  });
  renderPlateBar();
}
function plateMeshes(group, i) {
  const W = S.w, D = S.d, on = i === curPlate;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: TH().plate, roughness: 0.9 }));
  plate.position.z = -0.05;
  if (on) plate.name = 'plate';
  else { plate.material.transparent = true; plate.material.opacity = 0.75; }
  group.add(plate);
  const pts = [];
  for (let x = 0; x <= W / 2; x += 10) for (const s of x ? [1, -1] : [1]) pts.push(s * x, -D / 2, 0, s * x, D / 2, 0);
  for (let y = 0; y <= D / 2; y += 10) for (const s of y ? [1, -1] : [1]) pts.push(-W / 2, s * y, 0, W / 2, s * y, 0);
  const grid = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)),
    new THREE.LineBasicMaterial({ color: TH().grid }));
  group.add(grid);
  const b = [-W / 2, -D / 2, 0, W / 2, -D / 2, 0, W / 2, D / 2, 0, -W / 2, D / 2, 0];
  const border = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(b, 3)),
    new THREE.LineBasicMaterial({ color: TH().border }));
  border.position.z = 0.02;
  const sent = isSent(i);
  if (sent) border.material.color.set(0x2ecc71);
  else if (on) border.material.color.set(plates.length > 1 ? 0x7fb0ff : TH().border);
  group.add(border);
  const front = textSprite((plates.length > 1 ? `Plate ${i + 1}` : 'Front') + (sent ? ' ✓' : '') + (plates[i].locked ? ' 🔒' : ''), sent ? '#2e9e5b' : null);
  front.position.set(0, -D / 2 - 9, 0);
  group.add(front);
  if (on) {
    const ax = new THREE.AxesHelper(18);
    ax.position.set(-W / 2 - 4, -D / 2 - 4, 0);
    group.add(ax);
  }
}
// plate buttons under the view: switch plate, add one, remove one; a green ✓ on plates already sent
function renderPlateBar() {
  const el = $('plateBar');
  if (!el) return;
  el.innerHTML = '';
  plates.forEach((p, i) => {
    const b = document.createElement('button');
    const n = plateModels(i).length, sent = isSent(i);
    b.className = 'plateBtn' + (i === curPlate ? ' on' : '') + (sent ? ' sent' : '') + (p.locked ? ' locked' : '');
    b.title = `Plate ${i + 1}: ${n} model(s)${sent ? `\nSent to ${p.sent.printer}${p.sent.start ? ' and printing' : ''} (${new Date(p.sent.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''}${plates.length > 1 ? '\nRight-click to remove this plate' : ''}`;
    b.innerHTML = `${sent ? '<span class="ok">✓</span> ' : ''}Plate ${i + 1} <span class="dim">${n}</span><span class="lock" title="${p.locked ? 'Unlock this plate' : 'Lock this plate: its models stay exactly as they are'}"><svg viewBox="0 0 16 16" width="12" height="12"><rect x="3" y="7" width="10" height="7" rx="1.5" fill="currentColor"/><path d="${p.locked ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V4.5a3 3 0 0 1 5.8-1'}" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></span>`;
    b.onclick = (e) => { if (e.target.closest('.lock')) toggleLock(i); else switchPlate(i); };
    b.oncontextmenu = (e) => { e.preventDefault(); removePlate(i); };
    el.appendChild(b);
  });
  const add = document.createElement('button');
  add.className = 'plateBtn add'; add.textContent = '+ Plate'; add.title = 'Add an empty plate';
  add.onclick = () => { addPlate(); switchPlate(plates.length - 1); };
  el.appendChild(add);
}
function addPlate() { plates.push({ models: [], print: null, sent: null }); buildPlate(); return plates.length - 1; }
// make plate j the active one. stay = keep the view where it is (the plates shift under the camera)
function switchPlate(j, stay = false) {
  if (j === curPlate || !plates[j]) return;
  if (deadMode) toggleDead();
  if (textMode) setTextMode(false);
  const st = getBuildState();
  plates[curPlate].models = models.slice();
  plates[curPlate].print = { last: st.last, info: st.info };
  for (const m of models) modelGroup.remove(m.mesh);
  models.length = 0; selected.clear();
  for (const m of plates[j].models) { m.mesh.removeFromParent(); delete m.mesh.userData.isModel; models.push(m); modelGroup.add(m.mesh); }
  plates[j].models = null;
  const dx = (j - curPlate) * pitch();
  curPlate = j;
  if (stay) { camera.position.x -= dx; controls.target.x -= dx; controls.update(); }
  clearHistory();
  setBuildState({ resinIdx: st.resinIdx, ...(plates[j].print || { last: null, info: '' }) });
  buildPlate(); colorize(); updateExportInfo(); renderTabs();
  Promise.all(models.map((m) => m.whenReady)).then(() => validate(true));
  saveBuildSoon();
}
// move models of the active plate to plate j (not the active one)
function moveToPlate(list, j) {
  for (const m of list) {
    modelGroup.remove(m.mesh); selected.delete(m);
    models.splice(models.indexOf(m), 1);
    m.mesh.position.x = 0; m.mesh.position.y = 0; m.off = false;
    plates[j].models.push(m);
  }
  buildPlate(); colorize(); scheduleValidate();
}
async function removePlate(i) {
  if (plates.length < 2) return;
  if (plates[i].locked) { note = `Plate ${i + 1} is locked. Unlock it first.`; updateStatus(); return; }
  const list = plateModels(i);
  if (list.length && !(await askConfirm(`Its ${list.length} model(s) are removed too. This can't be undone.`, { title: `Remove plate ${i + 1}?`, ok: 'Remove plate', danger: true }))) return;
  if (i === curPlate) switchPlate(i > 0 ? i - 1 : 1);
  for (const m of plates[i].models || []) { m.mesh.removeFromParent(); m.mesh.geometry.dispose(); m.mesh.material.dispose(); if (m.supMesh) m.supMesh.geometry.dispose(); fire({ type: 'remove', id: m.id }); store.delGeom(m.uid); }
  plates.splice(i, 1);
  if (i < curPlate) curPlate--;
  buildPlate(); renderTabs(); saveBuildSoon();
}
// a plate was sent to a printer (only called when the printer confirmed the upload)
function markSent(plate, info) {
  const i = plates.indexOf(plate);
  if (i < 0) return;
  plate.sent = { ...info, sig: plateSig(plateModels(i)) };
  buildPlate(); saveBuildSoon();
}

// flat geometry of a dead zone, grown by `grow` mm (the red outline is the same shape grown a bit, drawn underneath)
function deadGeom(z, grow) {
  if (z.type === 'rect') {
    const g = new THREE.PlaneGeometry(z.x1 - z.x0 + 2 * grow, z.y1 - z.y0 + 2 * grow);
    g.translate((z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2, 0);
    return g;
  }
  if (z.type === 'stroke') {
    const r = z.r + grow, v = [], N = 20;
    for (const [x, y] of z.pts) for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, b = ((i + 1) / N) * Math.PI * 2;
      v.push(x, y, 0, x + Math.cos(a) * r, y + Math.sin(a) * r, 0, x + Math.cos(b) * r, y + Math.sin(b) * r, 0);
    }
    for (let i = 1; i < z.pts.length; i++) {
      const [ax, ay] = z.pts[i - 1], [bx, by] = z.pts[i], L = Math.hypot(bx - ax, by - ay) || 1;
      const nx = (-(by - ay) / L) * r, ny = ((bx - ax) / L) * r;
      v.push(ax + nx, ay + ny, 0, ax - nx, ay - ny, 0, bx - nx, by - ny, 0, ax + nx, ay + ny, 0, bx - nx, by - ny, 0, bx + nx, by + ny, 0);
    }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  }
  const g = new THREE.CircleGeometry(z.r + grow, 40);
  g.translate(z.x, z.y, 0);
  return g;
}
const deadBlack = new THREE.MeshBasicMaterial({ color: 0x050505, side: THREE.DoubleSide });
const deadRed = new THREE.MeshBasicMaterial({ color: 0xe05252, side: THREE.DoubleSide });
function buildDead() {
  deadGroup.traverse((o) => o.geometry && o.geometry.dispose());
  deadGroup.clear();
  const all = deadDraft ? [...dead, deadDraft] : dead;
  for (const z of all) {
    const red = new THREE.Mesh(deadGeom(z, 0.35), deadRed); red.position.z = 0.03; deadGroup.add(red);
    const blk = new THREE.Mesh(deadGeom(z, 0), deadBlack); blk.position.z = 0.04; deadGroup.add(blk);
  }
  if (deadDraft) return; // live preview while dragging: skip the list
  const pn = PRINTERS[S.printer]?.name || 'this printer';
  $('deadFor').textContent = `Saved for ${pn}. They come back every time you pick this printer, also after restarting.`;
  const ul = $('deadList');
  ul.innerHTML = '';
  dead.forEach((z, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="dot" style="background:#000;border:1px solid #e05252"></span><span class="name">${deadLabel(z)}</span><span class="x" title="Remove">✕</span>`;
    li.querySelector('.x').onclick = () => { deadPush(); dead.splice(i, 1); deadCommit(); };
    ul.appendChild(li);
  });
}

// home view: the whole plate from the front, looking down at a slant
function homeView() {
  const t = Math.tan((camera.fov * Math.PI) / 360);
  const dist = Math.max((S.w + 40) / (2 * t * camera.aspect), (S.d + 40) / (2 * t)) * 1.15;
  return new THREE.Vector3(0, -dist * 0.6, dist * 0.8);
}
function resetCamera() {
  camera.position.copy(homeView());
  controls.target.set(0, 0, 0);
  controls.update();
}

function resize() {
  const r = view.getBoundingClientRect();
  renderer.setSize(r.width, r.height);
  camera.aspect = r.width / r.height;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);

// ---------------- models ----------------
let nextId = 1;
const models = []; // {id, name, mesh, pos, ready, bad, off}
const selected = new Set();
const COL = { base: 0xb9bcc3, sel: 0x7fb0ff, bad: 0xe05252, off: 0xc06060 }; // green is kept for "flat on the plate"

function colorize() {
  for (const m of models) {
    const c = selected.has(m) ? COL.sel : m.bad ? COL.bad : COL.base;
    if (m.hitU) m.hitU.value = m.bad ? 1 : 0;
    m.mesh.material.color.setHex(c);
    m.mesh.material.emissive.setHex(selected.has(m) ? 0x0e1a2e : 0);
  }
  renderList();
  $('toolbar').classList.toggle('show', selected.size > 0);
}

function makeGeo(pos) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.setAttribute('aSup', new THREE.BufferAttribute(new Float32Array(pos.length / 3), 1)); // 1 = near a support
  return geo;
}
// shared by all model materials: overhang angle, layer preview
const VIEWU = { overCos: { value: Math.cos(Math.PI / 4) }, showOver: { value: 1 }, sectionOn: { value: 0 } };
const LAYER_CLIP = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e6); // layer slider: hide everything above
// mark the model's vertices that have a support close by (they are no longer shown as overhang)
function markSupported(m) {
  const a = m.mesh.geometry.attributes.aSup; if (!a) return;
  const arr = a.array; arr.fill(0);
  if (m.sup && m.sup.length) {
    const R = Math.max(1.2, S.supSpacing * 0.75), cell = R, grid = new Map();
    const key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (const p of m.sup) { const k = key(p.x, p.y, p.z); (grid.get(k) || grid.set(k, []).get(k)).push(p); }
    const P = m.pos;
    for (let v = 0; v < arr.length; v++) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      const gx = Math.floor(x / cell), gy = Math.floor(y / cell), gz = Math.floor(z / cell);
      search: for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const l = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
        if (l) for (const p of l) if ((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < R * R) { arr[v] = 1; break search; }
      }
    }
  }
  a.needsUpdate = true;
}
// Model material: everything below the plate (cut off) is clipped away, surfaces within 0.08 mm
// of the plate are drawn green (= resting flat on it), and the inside seen through a cut is green
// too, so a cut base shows as a green flat face from below.
function modelMaterial(m) {
  const mat = new THREE.MeshStandardMaterial({ color: COL.base, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide });
  m.clip = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  m.greenZ = { value: 0.08 };
  m.hitU = m.hitU || { value: 0 }; // 1 = touches another model
  mat.clippingPlanes = [m.clip, LAYER_CLIP];
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.greenZ = m.greenZ;
    sh.uniforms.hitU = m.hitU;
    Object.assign(sh.uniforms, VIEWU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWZ;\nvarying vec3 vWN;\nvarying float vSup;\nattribute float aSup;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvWN = normalize(mat3(modelMatrix) * objectNormal);\nvSup = aSup;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWZ = (modelMatrix * vec4(transformed, 1.0)).z;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWZ;\nvarying vec3 vWN;\nvarying float vSup;\nuniform float greenZ, overCos, showOver, sectionOn, hitU;')
      .replace('#include <color_fragment>', `#include <color_fragment>
bool section = !gl_FrontFacing && sectionOn > 0.5;            // inside, seen where the layer slider cuts
bool onPlate = !section && (!gl_FrontFacing || vWZ < greenZ); // resting on the plate / cut face
bool over = gl_FrontFacing && !onPlate && showOver > 0.5 && -vWN.z > overCos && vSup < 0.5; // unsupported overhang
if (section) diffuseColor.rgb = vec3(0.95, 0.72, 0.22);
else if (onPlate) diffuseColor.rgb = vec3(0.22, 0.80, 0.40);
else if (over) diffuseColor.rgb = vec3(0.92, 0.22, 0.22);
if (hitU > 0.5) diffuseColor.rgb = section ? vec3(1.0, 0.45, 0.35) : vec3(0.95, 0.18, 0.18); // collides with another model`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (section) totalEmissiveRadiance += vec3(0.35, 0.25, 0.05);
else if (onPlate) totalEmissiveRadiance += vec3(0.06, 0.32, 0.13);
else if (over) totalEmissiveRadiance += vec3(0.22, 0.03, 0.03);
if (hitU > 0.5) totalEmissiveRadiance += vec3(0.30, 0.02, 0.02);`);
  };
  mat.customProgramCacheKey = () => 'archnest-model';
  return mat;
}
// supports: green where they stand on the build plate (raft / feet), red when the model collides
const SUPU = { plateTop: { value: S.raftType !== 'none' ? S.raftT + 0.02 : 0.35 } }; // supports below this height stand on the plate (raft top)
function supMaterial(m) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x8fb4e8, roughness: 0.6, metalness: 0.0, clippingPlanes: [LAYER_CLIP] });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.hitU = m.hitU;
    sh.uniforms.plateTop = SUPU.plateTop;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWZ = (modelMatrix * vec4(transformed, 1.0)).z;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWZ;\nuniform float hitU, plateTop;')
      .replace('#include <color_fragment>', `#include <color_fragment>
bool plate = vWZ < plateTop;
if (hitU > 0.5) diffuseColor.rgb = vec3(0.95, 0.30, 0.30);
else if (plate) diffuseColor.rgb = vec3(0.22, 0.80, 0.40);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (hitU > 0.5) totalEmissiveRadiance += vec3(0.25, 0.02, 0.02);
else if (plate) totalEmissiveRadiance += vec3(0.06, 0.32, 0.13);`);
  };
  mat.customProgramCacheKey = () => 'archnest-support';
  return mat;
}
const supOpts = () => ({
  ...SUPPORT_DEFAULTS, tipD: S.supTip, tipLen: S.supTipLen, spacing: S.supSpacing, angle: S.supAngle, internal: S.supInternal,
  pillarD: S.supPillar, footD: S.supFoot, lift: S.supLift, brace: S.supBrace, braceD: S.supBraceD, braceH: S.supBraceH,
  raft: S.raftType, raftT: S.raftT, raftGap: S.raftGap, raftR: S.raftR, tree: S.supStruct === 'tree', treeDist: S.treeDist,
});
// supported models sit at the current support height (structure settings apply to all of them)
const liftOf = (m) => (m.sup && m.sup.length ? liftFor(supOpts()) : 0);
const zOff = (m) => liftOf(m) - (m.cut || 0);
// put the model at its height (lift - cut) and update clipping / green band / supports
function place(m) {
  const lift = liftOf(m);
  m.mesh.position.z = lift - (m.cut || 0);
  m.clip.constant = -lift + 0.001; // keep z >= lift
  m.greenZ.value = lift > 0 ? -1e9 : 0.08;
  m.mesh.userData.sliceFrom = lift; // slicer: the model starts here (cut part below is skipped)
  updateCap(m, lift);
}
// Solid green face where a model is cut: stencil-count the part below the cut, then draw a
// green plane at the cut height only where the count says "inside the model".
const noRay = () => {};
let capOrder = 1;
function updateCap(m, lift) {
  if (m.cap) { m.mesh.remove(m.cap); m.cap.traverse((o) => { if (o.material) o.material.dispose(); if (o.userData.ownGeo) o.geometry.dispose(); }); m.cap = null; }
  if (!(m.cut > 0)) return;
  const below = new THREE.Plane(new THREE.Vector3(0, 0, -1), lift); // keep z <= lift
  const st = { colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, clippingPlanes: [below] };
  const order = capOrder++;
  const g = new THREE.Group();
  const back = new THREE.Mesh(m.mesh.geometry, new THREE.MeshBasicMaterial({ ...st, side: THREE.BackSide, stencilZPass: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilFail: THREE.IncrementWrapStencilOp }));
  const front = new THREE.Mesh(m.mesh.geometry, new THREE.MeshBasicMaterial({ ...st, side: THREE.FrontSide, stencilZPass: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilFail: THREE.DecrementWrapStencilOp }));
  back.renderOrder = front.renderOrder = order;
  const bb = m.mesh.geometry.boundingBox || (m.mesh.geometry.computeBoundingBox(), m.mesh.geometry.boundingBox);
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(bb.max.x - bb.min.x + 2, bb.max.y - bb.min.y + 2), new THREE.MeshStandardMaterial({
    color: 0x38cc66, emissive: 0x0f5221, roughness: 0.7, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
    stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
  }));
  plane.position.set((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, m.cut);
  plane.renderOrder = order + 0.5;
  plane.userData.ownGeo = true;
  plane.onAfterRender = (r) => r.clearStencil();
  for (const o of [back, front, plane]) { o.raycast = noRay; o.userData.cap = true; g.add(o); }
  m.cap = g;
  m.mesh.add(g);
}
// Solid face where the layer slider cuts a model (like ChiTuBox): stencil-count the visible part of
// the model, then fill the slider plane where the count is not zero. Without it you would look
// into the model and see its inside walls, which reads as "hollow".
const SECTION_MAT = new THREE.MeshStandardMaterial({
  color: 0xf2c230, emissive: 0x4a3600, roughness: 0.75, side: THREE.DoubleSide,
  stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
  stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
});
function sectionCap(m) {
  let c = m.secCap;
  if (!c) {
    const st = { colorWrite: false, depthWrite: false, depthTest: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, clippingPlanes: [m.clip, LAYER_CLIP] };
    const back = new THREE.Mesh(m.mesh.geometry, new THREE.MeshBasicMaterial({ ...st, side: THREE.BackSide, stencilZPass: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilFail: THREE.IncrementWrapStencilOp }));
    const front = new THREE.Mesh(m.mesh.geometry, new THREE.MeshBasicMaterial({ ...st, side: THREE.FrontSide, stencilZPass: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilFail: THREE.DecrementWrapStencilOp }));
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), SECTION_MAT);
    const order = capOrder++;
    back.renderOrder = front.renderOrder = order; plane.renderOrder = order + 0.5;
    plane.onAfterRender = (r) => r.clearStencil();
    c = m.secCap = new THREE.Group();
    for (const o of [back, front, plane]) { o.raycast = noRay; o.userData.cap = true; c.add(o); }
    c.userData = { back, front, plane };
    m.mesh.add(c);
  }
  return c;
}
function updateSectionCaps(on, zWorld) {
  for (const m of models) {
    if (!on) { if (m.secCap) m.secCap.visible = false; continue; }
    const c = sectionCap(m), { back, front, plane } = c.userData;
    back.geometry = front.geometry = m.mesh.geometry; // the mesh may have been re-made (flip / tilt)
    const g = m.mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox, z = zWorld - m.mesh.position.z;
    c.visible = z > bb.min.z && z < bb.max.z;
    plane.scale.set(bb.max.x - bb.min.x + 2, bb.max.y - bb.min.y + 2, 1);
    plane.position.set((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, z);
  }
}
function rebuildSupports(m) {
  if (m.supMesh) { m.mesh.remove(m.supMesh); m.supMesh.geometry.dispose(); m.supMesh = null; }
  if (m.sup && m.sup.length) {
    const pos = supportGeometry(m.sup, { ...supOpts(), modelPos: m.pos, pillarScale: m.supScale || 1 }, (m.cut || 0) - liftOf(m));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeVertexNormals(); g.computeBoundingSphere();
    m.supMesh = new THREE.Mesh(g, m.supMat || (m.supMat = supMaterial(m)));
    m.supMesh.userData.support = true;
    m.mesh.add(m.supMesh);
  }
  markSupported(m);
  place(m);
}
// vent holes in the 3D view: the model shows a real-looking hole. The tunnel's outer end (just
// outside the wall) marks the screen area of the hole in the stencil; there the tunnel's inside walls
// are drawn over the model, so you look into a dark hole. (The slicer cuts the real holes.)
const holeMaskMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: true, side: THREE.FrontSide,
  stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
const holeInMat = new THREE.MeshStandardMaterial({ color: 0x1d3540, emissive: 0x06151b, roughness: 1, side: THREE.BackSide, depthTest: false, depthWrite: false,
  stencilWrite: true, stencilRef: 1, stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.KeepStencilOp });
const holeLen = (m, h) => (m.hollowIn ? h.len ?? 4 : S.hollowWall + 1.5);
function rebuildHoles(m) {
  if (m.holeMesh) { m.mesh.remove(m.holeMesh); m.holeMesh.userData.geo.dispose(); m.holeMesh = null; }
  if (!m.holes || !m.holes.length) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(holeGeometry(m.holes, (h) => holeLen(m, h), 0.2), 3));
  g.computeVertexNormals(); g.computeBoundingSphere();
  const grp = new THREE.Group();
  const mask = new THREE.Mesh(g, holeMaskMat), inner = new THREE.Mesh(g, holeInMat);
  mask.renderOrder = 1e6 + m.id * 2; inner.renderOrder = 1e6 + m.id * 2 + 1; // after the models and cut faces
  inner.onAfterRender = (r) => r.clearStencil();
  for (const o of [mask, inner]) { o.raycast = () => {}; grp.add(o); } // clicks go to the model
  grp.userData = { hole: true, geo: g };
  m.holeMesh = grp;
  m.mesh.add(grp);
}
function makeModelMesh(m, pos) {
  const mesh = new THREE.Mesh(makeGeo(pos), modelMaterial(m));
  mesh.userData.id = m.id;
  m.mesh = mesh;
  return mesh;
}

// volume (ml) and height (mm) of a closed mesh, for the summary panel
function meshStats(pos) {
  let v = 0, zMin = Infinity, zMax = -Infinity;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    zMin = Math.min(zMin, az, bz, cz); zMax = Math.max(zMax, az, bz, cz);
  }
  return { vol: Math.abs(v) / 6000, h: zMax - zMin };
}
// make a model object (not yet on the plate); footprint is computed in the worker
function createModel(name, pos, at, uid) {
  const id = nextId++;
  const m = { id, uid: uid || crypto.randomUUID(), name, pos, ready: false, bad: false, cut: at?.cut || 0, lift: at?.lift || 0, sup: at?.sup || null, supScale: at?.supScale || 1,
    holes: at?.holes ? at.holes.map((h) => ({ ...h })) : null, hollowIn: !!at?.hollowIn, ...meshStats(pos) };
  const mesh = makeModelMesh(m, pos);
  if (at) { mesh.position.set(at.x, at.y, 0); mesh.rotation.z = at.angle || 0; }
  rebuildSupports(m);
  rebuildHoles(m);
  const copy = pos.slice();
  m.whenReady = request({ type: 'footprint', id, pos: copy }, [copy.buffer]).then(() => { m.ready = true; if (models.includes(m)) renderList(); });
  return m;
}
async function addModel(name, pos, at) {
  const m = createModel(name, pos, at);
  models.push(m);
  modelGroup.add(m.mesh);
  renderList();
  store.putGeom(m.uid, m.name, m.pos);
  await m.whenReady;
  return m;
}

function removeModels(list) {
  for (const m of list) {
    modelGroup.remove(m.mesh);
    m.mesh.geometry.dispose(); m.mesh.material.dispose(); if (m.supMesh) m.supMesh.geometry.dispose(); if (m.holeMesh) m.holeMesh.userData.geo.dispose();
    fire({ type: 'remove', id: m.id });
    store.delGeom(m.uid);
    selected.delete(m);
    models.splice(models.indexOf(m), 1);
  }
  colorize();
  scheduleValidate();
}

async function reshape(m, fn) { // change the mesh itself (flip / lay flat)
  bakeLabels(m);
  m.pos = m.pos.slice(); // new array: the undo history keeps the old one
  fn(m.pos);
  recenter(m.pos);
  m.mesh.geometry.dispose();
  m.mesh.geometry = makeGeo(m.pos);
  Object.assign(m, meshStats(m.pos));
  m.cut = 0; m.sup = null; rebuildSupports(m); // orientation changed: old cut / supports / holes no longer fit
  m.holes = null; rebuildHoles(m);
  store.putGeom(m.uid, m.name, m.pos);
  m.ready = false; renderList();
  const copy = m.pos.slice();
  await request({ type: 'footprint', id: m.id, pos: copy }, [copy.buffer]);
  m.ready = true;
  renderList();
}

async function duplicate(list) {
  const out = [];
  for (const m of list) {
    const pos = m.pos.slice();
    const id = nextId++;
    const n = { id, uid: crypto.randomUUID(), name: m.name, pos, ready: false, bad: false, vol: m.vol, h: m.h, cut: m.cut, lift: m.lift, sup: m.sup ? m.sup.map((p) => ({ ...p })) : null, supScale: m.supScale,
      holes: m.holes ? m.holes.map((h) => ({ ...h })) : null, hollowIn: m.hollowIn,
      labels: m.labels ? m.labels.map((L) => ({ ...L })) : null, basePos: m.labels ? m.basePos : null };
    const mesh = makeModelMesh(n, pos);
    mesh.position.copy(m.mesh.position).add(new THREE.Vector3(8, -8, 0));
    mesh.rotation.z = m.mesh.rotation.z;
    rebuildSupports(n);
    rebuildHoles(n);
    models.push(n); modelGroup.add(mesh);
    store.putGeom(n.uid, n.name, n.pos);
    await request({ type: 'clone', id: m.id, newId: id });
    n.ready = true;
    out.push(n);
  }
  return out;
}

function renderList() {
  const ul = $('modelList');
  ul.innerHTML = '';
  for (const m of models) {
    const li = document.createElement('li');
    li.className = (selected.has(m) ? 'sel ' : '') + (!m.ready ? 'wait' : m.bad ? 'bad' : '');
    li.innerHTML = `<span class="dot"></span><span class="name" title="${m.name}">${m.name}</span><span class="x" title="Remove">✕</span>`;
    li.onclick = (e) => {
      if (e.target.classList.contains('x')) { if (!unlocked()) return; pushUndo(); removeModels([m]); return; }
      if (!e.shiftKey) selected.clear();
      selected.has(m) && e.shiftKey ? selected.delete(m) : selected.add(m);
      colorize();
    };
    ul.appendChild(li);
  }
  renderPlateBar(); // its model counts follow the list
  updateStatus();
}

let busy = '', note = '';
function updateStatus() {
  const on = models.filter((m) => !m.off).length;
  const bad = models.filter((m) => m.bad).length;
  const empty = expoGroup.children.length ? 'Exposure test cells shown on the plate. Click Slice to (re)build the test file.' : 'Drop STL files onto the plate or use "Add STL files…"';
  let s = busy || note || (models.length ? `${on} of ${models.length} on plate` : empty);
  if (!busy && bad) {
    const n = (w) => models.filter((m) => m.bad && m.why === w).length;
    const parts = [[n('overlap'), 'touching another model'], [n('edge'), 'over the plate edge'], [n('dead'), 'on a dead zone']].filter(([k]) => k).map(([k, t]) => `${k} ${t}`);
    s += ` · in red: ${parts.join(', ')}`;
  }
  $('status').textContent = s;
}

// ---------------- import ----------------
// In the desktop app read by path first (works for files dragged straight out of WinRAR / 7-Zip),
// then fall back to the browser's own reader.
function readDropped(f) {
  const viaBrowser = () => f.arrayBuffer().catch((e) => { throw new Error(`could not be read (${e.message}). Extract the zip first or drop the .zip itself.`); });
  if (!window.archnest) return viaBrowser();
  return window.archnest.readDropped(f).then((u) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength), viaBrowser);
}
async function addFiles(files) {
  // Start reading every file right now: files dragged out of a zip in Explorer are temporary
  // copies that Windows deletes moments after the drop.
  const reads = [...files].filter((f) => /\.(stl|zip)$/i.test(f.name))
    .map((f) => ({ name: f.name, data: readDropped(f) }));
  reads.forEach((r) => r.data.catch(() => {}));
  if (!reads.length) return;
  if (builds[active]?.expo && !(reads.length === 1 && /\.zip$/i.test(reads[0].name))) { showAlert('This tab is an exposure test. Click "+ New build" to start a plate with models.'); return; }
  // unpack zips into their STL files
  const list = [];
  for (const r of reads) {
    if (!/\.zip$/i.test(r.name)) { list.push(r); continue; }
    busy = `Opening ${r.name}…`; updateStatus();
    try {
      const entries = await readZip(await r.data, (n) => n === BACKUP_INFO || (/\.stl$/i.test(n) && !/(^|\/)__MACOSX\//.test(n)));
      if (entries.some((e) => e.path === BACKUP_INFO)) { await openBackup(entries); continue; }
      if (!entries.length) showAlert(`${r.name}: no STL files inside.`);
      for (const e of entries) list.push({ name: e.name, data: Promise.resolve(e.data) });
    } catch (e) { showAlert(`${r.name}: ${e.message}`); }
  }
  busy = '';
  if (!list.length) { updateStatus(); return; }
  if (builds[active]?.expo) { showAlert('This tab is an exposure test. Click "+ New build" to start a plate with models.'); return; }
  if (plates[curPlate].locked) switchPlate(nextFree(curPlate)); // a locked plate takes no new models
  const added = [], repaired = [], scans = [];
  let k = 0;
  pushUndo();
  for (const f of list) {
    busy = `Loading ${++k}/${list.length}: ${f.name}`; updateStatus();
    await new Promise((r) => setTimeout(r, 0)); // let the status line paint
    try {
      const name = f.name.replace(/\.stl$/i, '');
      // repair: broken / duplicate triangles, faces pointing the wrong way, holes, inside-out shells
      const rep = repairMesh(parseSTL(await f.data));
      let pos = rep.pos;
      const pl = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
      const fixes = [rep.holes && pl(rep.holes, 'hole') + ' filled', rep.flipped && pl(rep.flipped, 'face') + ' turned',
        rep.shells && pl(rep.shells, 'inside-out part') + ' fixed', rep.removed && pl(rep.removed, 'broken triangle') + ' removed'].filter(Boolean);
      if (fixes.length) repaired.push(`${name}: ${fixes.join(', ')}`);
      // hollow check first, in the file's own orientation: "lay flat" would put an open-base shell
      // on its roof
      // a raw open scan (not a closed model with a hole or cracks): stood teeth up and made into a model right away.
      // The repair's hole patches (the last capTris triangles) are left out: the scan surface is used as it is.
      const capAt = pos.length / 9 - (rep.capTris || 0);
      let scan = false;
      const surf = pos.slice(0, capAt * 9);
      if (isOpenScan(surf)) {
        orientScan(surf);
        try { pos = repairMesh(scanToModel(surf).pos).pos; scan = true; scans.push(name); }
        catch (e) { console.warn('scan to model', name, e); }
      }
      recenter(pos);
      let cmap = columnMap(pos);
      let hollowIn = !scan && hollowInfo(cmap).hollow;
      if (S.autoFlat && !hollowIn && !scan) { layFlat(pos); recenter(pos); cmap = columnMap(pos); hollowIn = hollowInfo(cmap).hollow; }
      // up to SEAT mm of scan noise under a flat base: the model sits that much deeper, so all of the base touches the plate
      const bs = hollowIn || scan ? null : archBase(pos);
      const cut = bs && bs.arch && bs.cutH > 0 && bs.cutH <= SEAT ? bs.cutH : 0;
      added.push(addModel(name, pos, { x: 0, y: 0, hollowIn, cut }).then((m) => { if (bs) { m._base = bs; m._basePosOf = m.pos; } m._cmap = cmap; m._cmapPos = m.pos; m.isScan = scan; return m; }));
    } catch (e) {
      showAlert(`${f.name}: ${e.message}`);
    }
  }
  await Promise.all(added);
  busy = '';
  if (S.autoArrange) await arrange(0);
  else scheduleValidate();
  if (repaired.length) {
    note = `Repaired ${repaired.length} model${repaired.length > 1 ? 's' : ''}: ${repaired.slice(0, 3).join('; ')}${repaired.length > 3 ? '; …' : ''}`;
    updateStatus();
    console.info('Repaired on import:\n' + repaired.join('\n'));
  }
  if (scans.length) {
    note = `${scans.length} raw scan(s) made into model(s): teeth up, teeth kept as scanned, flat base about 3 mm under the scan.`;
    updateStatus();
  }
  updateStatus();
  noticesSoon();
}

// ---- vent holes ----
function modelMap(m) { // column map of the model's mesh, kept until the mesh changes
  if (m._cmapPos !== m.pos) { m._cmap = columnMap(m.pos); m._cmapPos = m.pos; }
  return m._cmap;
}
function addAutoHoles(list) {
  let added = 0;
  const none = [];
  for (const m of list) {
    const res = autoHoles(modelMap(m), { r: S.ventD / 2, count: S.ventN, wall: m.hollowIn ? null : S.hollowWall, base: m.cut || 0, existing: m.holes || [] });
    if (!res.holes.length) { none.push(m.name); continue; }
    m.holes = [...(m.holes || []), ...res.holes];
    rebuildHoles(m);
    added += res.holes.length;
  }
  invalidate(); saveBuildSoon(); updateToolBadges();
  note = `Added ${added} vent hole${added === 1 ? '' : 's'}.${none.length ? ` No safe spot found on ${none.join(', ')}: add holes there by hand (Holes, Click to add).` : ''}${S.hollowMode === 'off' && list.some((m) => !m.hollowIn) ? ' Holes are only cut into hollow models: turn on Hollow.' : ''}`;
  updateStatus();
}

// ---- notices at the top of the view: models whose base is not flat, hollow models without vent holes ----
// Nothing is cut or drilled by itself: each notice opens the tool with these models selected.
function baseInfo(m) { // kept until the mesh changes (text on the model does not count)
  const pos = m.basePos || m.pos;
  if (m._basePosOf !== pos) { m._base = archBase(pos); m._basePosOf = pos; }
  return m._base;
}
const notFlat = (m) => {
  if (m.hollowIn || m.isScan || (m.sup && m.sup.length)) return false; // an open-base shell stands on its rim; supported models hang above the plate
  const f = baseInfo(m);
  if (!f.arch || (f.cutH !== null && f.cutH <= SEAT)) return false;
  return f.cutH === null ? !(m.cut > 0) : m.cut < f.cutH - 0.05;
};
const needsHoles = (m) => (m.hollowIn || S.hollowMode !== 'off') && !(m.holes && m.holes.length);
let noticeTimer = 0;
function noticesSoon() { clearTimeout(noticeTimer); noticeTimer = setTimeout(renderNotices, 60); }
function renderNotices() {
  const box = $('notices');
  box.innerHTML = '';
  if (busy) { noticesSoon(); return; }
  const add = (list, hush, text, btn, tip, go) => {
    list = list.filter((m) => !m[hush]);
    if (!list.length) return;
    const d = document.createElement('div');
    d.className = 'notice';
    d.innerHTML = '<span class="nt"></span><button class="go"></button><button class="nx" title="Hide this for these models">✕</button>';
    d.querySelector('.nt').textContent = `⚠ ${text}: ${list.length === 1 ? list[0].name : `${list.length} models`}`;
    d.querySelector('.nt').title = list.map((m) => m.name).join('\n');
    d.querySelector('.go').textContent = btn; d.querySelector('.go').title = tip;
    d.querySelector('.go').onclick = () => { selected.clear(); list.forEach((m) => selected.add(m)); colorize(); go(list); };
    d.querySelector('.nx').onclick = () => { list.forEach((m) => { m[hush] = true; }); renderNotices(); };
    box.appendChild(d);
  };
  const show = (id) => { if ($(id).hidden) openPanel(id); };
  add(models.filter(notFlat), 'hushBase', 'Base not flat', 'Open Cut', 'Select these models and open the Cut tool', (list) => {
    show('pCut');
    const cuts = list.map((m) => (baseInfo(m).cutH <= Math.max(3, m.h * 0.3) ? baseInfo(m).cutH : null)).filter((h) => h !== null); // more than that: it lies the wrong way
    if (cuts.length) { S.cutH = Math.max(...cuts); $('cutH').value = S.cutH; saveSettings(); }
    note = cuts.length ? `Cutting ${S.cutH} mm puts the whole base on the plate. Click "Cut selected", or fill the gaps instead.` : 'Turn it the right way first: click "Lay flat" (L) or "Flip" (F). Then cut or fill if it still needs it.';
    updateStatus();
  });
  add(models.filter(needsHoles), 'hushHoles', 'Hollow, needs vent holes', 'Open Holes', 'Select these models and open the Vent holes tool', () => {
    show('pHoles');
    note = 'Click "Auto place", or "Click to add" and click the side of the model.'; updateStatus();
  });
}

// ---------------- arrange ----------------
let arranging = false;
async function arrange(timeMs) {
  if (arranging || !models.length || !unlocked()) return;
  arranging = true;
  ['btnArrange', 'btnOptimize'].forEach((b) => ($(b).disabled = true));
  note = '';
  busy = timeMs ? 'Squeezing…' : 'Arranging…'; updateStatus();
  // progress bar for "Squeeze more" (time based: it runs for timeMs)
  let barRaf = 0;
  if (timeMs) {
    const bar = $('squeezeBar'), fill = bar.firstElementChild, t0 = performance.now();
    bar.hidden = false; fill.style.width = '0';
    const tick = () => { fill.style.width = `${Math.min(100, ((performance.now() - t0) / timeMs) * 100)}%`; barRaf = requestAnimationFrame(tick); };
    tick();
  }
  const total = models.length;
  const run = (ids) => request({
    type: 'arrange', ids, plateW: S.w, plateD: S.d, c: S.cell, gap: S.gap,
    margin: S.margin, stepDeg: S.step, dead, timeMs, extra: supClearance(),
  }, [], (p) => { busy = `Squeezing… best so far ${p.placed}/${p.total} placed (${p.tries} layouts tried)`; updateStatus(); });
  let res = await run(models.map((m) => m.id));
  // Plate full: the models left off should be the last ones by name (U1-U9 with room for 8 leaves U9 off).
  // Arrange again with only the first ones by name; keep that if they all fit, else keep the first result.
  if (res.unplaced.length && res.placements.length) {
    const byName = [...models].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    const keep = byName.slice(0, res.placements.length).map((m) => m.id);
    const placed = new Set(res.placements.map((p) => p.id));
    if (!keep.every((id) => placed.has(id))) {
      const res2 = await run(keep);
      if (!res2.unplaced.length) res = { ...res2, unplaced: byName.slice(keep.length).map((m) => m.id) };
    }
    const rank = new Map(byName.map((m, i) => [m.id, i]));
    res.unplaced.sort((a, b) => rank.get(a) - rank.get(b)); // parked in name order
  }
  const byId = new Map(models.map((m) => [m.id, m]));
  for (const p of res.placements) {
    const m = byId.get(p.id); if (!m) continue;
    m.mesh.position.set(p.x, p.y, zOff(m)); m.mesh.rotation.z = p.angle; m.off = false;
  }
  res.unplaced.forEach((id, i) => {
    const m = byId.get(id); if (!m) return;
    const r = m.mesh.geometry.boundingSphere.radius;
    m.mesh.position.set(S.w / 2 + 20 + r + (i % 3) * 2 * r, S.d / 2 - r - Math.floor(i / 3) * 2 * r, zOff(m));
    m.mesh.rotation.z = 0; m.off = true;
  });
  busy = '';
  arranging = false;
  if (barRaf) { cancelAnimationFrame(barRaf); $('squeezeBar').hidden = true; }
  ['btnArrange', 'btnOptimize'].forEach((b) => ($(b).disabled = false));
  // plate full: the rest go to the next plate (a new one if needed) and are arranged there, like Bambu Studio
  if (res.unplaced.length && res.placements.length && S.morePlates !== false) {
    const left = res.unplaced.map((id) => byId.get(id)).filter(Boolean);
    const start = curPlate;
    // next plate that isn't sent or locked, else a new one
    const j = nextFree(curPlate);
    moveToPlate(left, j);
    await validate();
    switchPlate(j);
    await arrange(timeMs);
    const used = plates.length - start;
    switchPlate(start);
    note = `${total} models arranged; the ones that didn't fit went to the next plate${used > 2 ? 's' : ''}. Click a plate (or its button below) to work on it.`;
    updateStatus();
    return;
  }
  await validate();
  note = res.unplaced.length ? `${res.placements.length} of ${total} fit. ${res.unplaced.length} didn't fit (parked right of the plate).` : `All ${total} fit on the plate.`;
  updateStatus();
  updateExportInfo();
}

let vTimer = 0;
function scheduleValidate() { clearTimeout(vTimer); vTimer = setTimeout(validate, 120); }
async function validate(keepSlice = false) {
  const items = models.filter((m) => m.ready).map((m) => ({ id: m.id, x: m.mesh.position.x, y: m.mesh.position.y, angle: m.mesh.rotation.z }));
  const res = await request({ type: 'validate', items, plateW: S.w, plateD: S.d, c: 0.5, dead, extra: supClearance() });
  const bad = new Set(res.bad);
  for (const m of models) {
    m.bad = bad.has(m.id);
    m.why = res.why ? res.why[m.id] : m.bad ? 'overlap' : undefined;
    m.off = m.bad && !onPlateCentre(m);
  }
  // the plate changed since it was sent: drop the "printed" mark
  if (plates[curPlate].sent && !isSent(curPlate)) { plates[curPlate].sent = null; buildPlate(); }
  colorize();
  updateExportInfo();
  refreshExpo();
  if (keepSlice === true) updateSummary(); else invalidate();
  saveBuildSoon();
  updateToolBadges();
  layerSetup();
}
// how far a model's supports reach past its outline on the plate (raft rim / pillar feet), mm
function supClearance() {
  const ex = {};
  for (const m of models) if (m.sup && m.sup.length) ex[m.id] = (S.raftType !== 'none' ? S.raftR : S.supFoot / 2) + 0.5;
  return ex;
}
function onPlateCentre(m) { return Math.abs(m.mesh.position.x) < S.w / 2 && Math.abs(m.mesh.position.y) < S.d / 2; }

// ---------------- export ----------------
function exportable() { return models.filter((m) => onPlateCentre(m)); }
function groupBox(list) {
  const box = new THREE.Box3();
  for (const m of list) { m.mesh.updateMatrixWorld(); box.union(new THREE.Box3().setFromObject(m.mesh, true)); }
  return box;
}
function updateExportInfo() {
  const list = exportable();
  const el = $('exportInfo');
  if (!list.length) { el.textContent = ''; return; }
  const b = groupBox(list);
  const cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2;
  const bad = list.filter((m) => m.bad).length;
  el.innerHTML = `${list.length} model(s) will be exported as one STL.\n` +
    (bad ? `<span style="color:#e05252">${bad} red model(s) still overlap or touch a dead zone.</span>\n` : '') +
    `\nIn ChituBox, if the plate gets re-centred on import, open <b>Move</b> and set:\n<b>X = ${cx.toFixed(2)}  Y = ${cy.toFixed(2)}</b> mm\n` +
    `(group size ${(b.max.x - b.min.x).toFixed(1)} × ${(b.max.y - b.min.y).toFixed(1)} mm)`;
}
async function exportSTL() {
  const list = exportable();
  if (!list.length) { showAlert('Nothing on the plate to export.'); return; }
  if (list.some((m) => m.bad) && !(await askConfirm('Some models are red (overlapping, over the plate edge or on a dead zone).', { title: 'Export anyway?', ok: 'Export' }))) return;
  // Each model is cut where ArchNest cuts it when slicing (the plate, or the support height for a
  // cut model on supports) and the cut is closed with a flat base, so other slicers get the same
  // solid model: no buried part below the plate and no open base.
  const ident = new THREE.Matrix4();
  const parts = list.flatMap((m) => {
    m.mesh.updateMatrixWorld(true);
    const e = m.mesh.matrixWorld.elements, src = m.pos, world = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 3) {
      const x = src[i], y = src[i + 1], z = src[i + 2];
      world[i] = e[0] * x + e[4] * y + e[8] * z + e[12]; world[i + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; world[i + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
    const p = [{ pos: cutBelow(world, liftOf(m)), matrix: ident }];
    if (m.supMesh) { m.supMesh.updateMatrixWorld(true); p.push({ pos: m.supMesh.geometry.attributes.position.array, matrix: m.supMesh.matrixWorld }); }
    return p;
  });
  const buf = buildBinarySTL(parts);
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: 'model/stl' }));
  a.download = `${plateName(list.map((m) => m.name), d)}.stl`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------- mouse ----------------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const ground = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
let deadMode = false, supMode = false, holeMode = false, textMode = false;
let drag = null;

function setRay(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function groundPoint() { const p = new THREE.Vector3(); return ray.ray.intersectPlane(ground, p) ? p : null; }

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  setRay(e);
  const start = { x: e.clientX, y: e.clientY };
  if (deadMode) {
    const p = groundPoint();
    if (!p) return;
    controls.enabled = false;
    renderer.domElement.setPointerCapture(e.pointerId);
    deadPush();
    const inPlate = Math.abs(p.x) <= S.w / 2 && Math.abs(p.y) <= S.d / 2;
    const P = [+p.x.toFixed(2), +p.y.toFixed(2)];
    const tool = S.deadTool;
    if (tool === 'spot') {
      const hit = dead.findIndex((z) => deadDist(z, p.x, p.y) === 0);
      if (hit >= 0) dead.splice(hit, 1);
      else if (inPlate) dead.push({ x: +p.x.toFixed(1), y: +p.y.toFixed(1), r: S.deadR });
      else deadUndo.pop();
      deadCommit();
      drag = { dead: true };
    } else if (tool === 'brush') {
      if (!inPlate) { deadUndo.pop(); drag = { dead: true }; return; }
      deadDraft = { type: 'stroke', r: S.deadBrush / 2, pts: [P] };
      buildDead();
      drag = { dead: 'brush' };
    } else if (tool === 'rect') {
      deadDraft = { type: 'rect', x0: P[0], y0: P[1], x1: P[0], y1: P[1] };
      drag = { dead: 'rect', a: P };
    } else {
      drag = { dead: 'erase', changed: deadErase(p) };
    }
    return;
  }
  if ((holeMode || textMode || supMode) && !unlocked()) return;
  if (holeMode) { holeClick(); return; }
  if (textMode) { textDown(e); return; }
  if (supMode) { supportClick(); return; }
  const hits = ray.intersectObjects(modelGroup.children, true);
  if (!hits.length) {
    // a click on another plate (or one of its models) makes it the active plate
    if (plates.length > 1) {
      const g = groundPoint();
      const j = g ? curPlate + Math.round(g.x / pitch()) : -1;
      if (g && j !== curPlate && plates[j] && Math.abs(g.x - (j - curPlate) * pitch()) <= S.w / 2 + 5 && Math.abs(g.y) <= S.d / 2 + 5) { switchPlate(j, true); return; }
    }
    drag = { empty: true, start }; return;
  }
  const obj = hits[0].object.userData.support ? hits[0].object.parent : hits[0].object;
  const m = models.find((x) => x.mesh === obj);
  if (e.shiftKey) { selected.has(m) ? selected.delete(m) : selected.add(m); }
  else if (!selected.has(m)) { selected.clear(); selected.add(m); }
  colorize();
  if (!unlocked()) return;
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -hits[0].point.z);
  const p0 = new THREE.Vector3(); ray.ray.intersectPlane(plane, p0);
  drag = { plane, p0, orig: [...selected].map((s) => [s, s.mesh.position.clone()]), moved: false, snap: snapshot() };
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (drag && drag.label) { setRay(e); textDrag(); return; }
  if (drag && drag.dead && drag.dead !== true) {
    setRay(e);
    const p = groundPoint();
    if (!p) return;
    const x = Math.max(-S.w / 2, Math.min(S.w / 2, p.x)), y = Math.max(-S.d / 2, Math.min(S.d / 2, p.y));
    if (drag.dead === 'brush') {
      const pts = deadDraft.pts, [lx, ly] = pts[pts.length - 1];
      if (Math.hypot(x - lx, y - ly) >= Math.max(0.2, deadDraft.r * 0.4)) { pts.push([+x.toFixed(2), +y.toFixed(2)]); buildDead(); }
    } else if (drag.dead === 'rect') {
      const [ax, ay] = drag.a;
      deadDraft = { type: 'rect', x0: Math.min(ax, x), y0: Math.min(ay, y), x1: Math.max(ax, x), y1: Math.max(ay, y) };
      buildDead();
    } else if (drag.dead === 'erase') { if (deadErase(p)) { drag.changed = true; } }
    return;
  }
  if (!drag || !drag.plane) return;
  setRay(e);
  const p = new THREE.Vector3();
  if (!ray.ray.intersectPlane(drag.plane, p)) return;
  const dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
  for (const [s, o] of drag.orig) s.mesh.position.set(o.x + dx, o.y + dy, o.z);
  drag.moved = true;
});
window.addEventListener('pointerup', (e) => {
  if (drag && drag.label) { textUp(); drag = null; controls.enabled = true; return; }
  if (drag && drag.dead && drag.dead !== true) {
    const z = deadDraft; deadDraft = null;
    let keep = drag.dead === 'erase' ? drag.changed : false;
    if (z && z.type === 'rect' && z.x1 - z.x0 >= 0.3 && z.y1 - z.y0 >= 0.3) { dead.push({ type: 'rect', x0: +z.x0.toFixed(2), y0: +z.y0.toFixed(2), x1: +z.x1.toFixed(2), y1: +z.y1.toFixed(2) }); keep = true; }
    if (z && z.type === 'stroke') { dead.push(z); keep = true; }
    if (!keep) deadUndo.pop();
    deadCommit();
  }
  if (drag && drag.empty && Math.hypot(e.clientX - drag.start.x, e.clientY - drag.start.y) < 4 && !e.shiftKey) { selected.clear(); colorize(); }
  if (drag && drag.moved) { pushUndo(drag.snap); for (const [s] of drag.orig) s.off = false; scheduleValidate(); }
  drag = null;
  controls.enabled = true;
});

// ---------------- undo / redo and copy / paste (plate changes in the current tab) ----------------
const undoStack = [], redoStack = [];
const snapModel = (m) => ({ m, x: m.mesh.position.x, y: m.mesh.position.y, a: m.mesh.rotation.z, pos: m.pos, cut: m.cut || 0, lift: m.lift || 0,
  sup: m.sup ? m.sup.map((q) => ({ ...q })) : null, supScale: m.supScale || 1, off: !!m.off, holes: m.holes ? m.holes.map((h) => ({ ...h })) : null,
  labels: m.labels ? m.labels.map((L) => ({ ...L })) : null, basePos: m.basePos || null });
const snapshot = () => models.map(snapModel);
function pushUndo(snap) { undoStack.push(snap || snapshot()); if (undoStack.length > 60) undoStack.shift(); redoStack.length = 0; }
function clearHistory() { undoStack.length = 0; redoStack.length = 0; }
async function restoreSnap(snap) {
  const keep = new Set(snap.map((r) => r.m));
  const gone = models.filter((m) => !keep.has(m));
  if (gone.length) removeModels(gone);
  const waits = [];
  for (const r of snap) {
    const m = r.m;
    const back = !models.includes(m);
    if (back || m.pos !== r.pos) {
      m.pos = r.pos;
      Object.assign(m, meshStats(m.pos));
      if (back) { m.supMesh = null; makeModelMesh(m, m.pos); models.push(m); modelGroup.add(m.mesh); }
      else { m.mesh.geometry.dispose(); m.mesh.geometry = makeGeo(m.pos); }
      store.putGeom(m.uid, m.name, m.pos);
      m.ready = false;
      const copy = m.pos.slice();
      m.whenReady = request({ type: 'footprint', id: m.id, pos: copy }, [copy.buffer]).then(() => { m.ready = true; });
      waits.push(m.whenReady);
    }
    m.labels = r.labels ? r.labels.map((L) => ({ ...L })) : null; m.basePos = r.basePos;
    Object.assign(m, { cut: r.cut, lift: r.lift, sup: r.sup ? r.sup.map((q) => ({ ...q })) : null, supScale: r.supScale, off: r.off, holes: r.holes ? r.holes.map((h) => ({ ...h })) : null });
    m.mesh.position.x = r.x; m.mesh.position.y = r.y; m.mesh.rotation.z = r.a;
    rebuildSupports(m);
    rebuildHoles(m);
  }
  selectLabel(null);
  const order = new Map(snap.map((r, i) => [r.m, i]));
  models.sort((a, b) => order.get(a) - order.get(b));
  selected.clear(); colorize(); renderList();
  await Promise.all(waits);
  renderList(); scheduleValidate(); saveBuildSoon(); updateToolBadges(); invalidate();
}
let restoring = false;
async function undo() {
  if (restoring || !unlocked()) return;
  if (!undoStack.length) { note = 'Nothing to undo.'; updateStatus(); return; }
  restoring = true;
  try { redoStack.push(snapshot()); await restoreSnap(undoStack.pop()); note = 'Undone (Ctrl+Y redoes).'; } finally { restoring = false; }
  updateStatus();
}
async function redo() {
  if (restoring || !unlocked()) return;
  if (!redoStack.length) { note = 'Nothing to redo.'; updateStatus(); return; }
  restoring = true;
  try { undoStack.push(snapshot()); await restoreSnap(redoStack.pop()); note = 'Redone.'; } finally { restoring = false; }
  updateStatus();
}
// app clipboard for models (Ctrl+C / Ctrl+X / Ctrl+V)
let clip = [];
function copySel(cutToo) {
  const list = [...selected];
  if (!list.length || (cutToo && !unlocked())) return;
  clip = list.map((m) => ({ name: m.name, pos: m.pos, x: m.mesh.position.x, y: m.mesh.position.y, a: m.mesh.rotation.z, cut: m.cut || 0, lift: m.lift || 0,
    sup: m.sup ? m.sup.map((q) => ({ ...q })) : null, supScale: m.supScale || 1, holes: m.holes, hollowIn: m.hollowIn }));
  if (cutToo) { pushUndo(); removeModels(list); }
  note = `${cutToo ? 'Cut' : 'Copied'} ${list.length} model${list.length > 1 ? 's' : ''}. Ctrl+V pastes.`;
  updateStatus();
}
async function paste() {
  if (!clip.length || !unlocked()) return;
  if (builds[active]?.expo) { showAlert('This tab is an exposure test. Paste into a build tab.'); return; }
  pushUndo();
  selected.clear();
  const out = [];
  for (const c of clip) {
    c.x += 8; c.y -= 8; // each paste lands a bit further along
    const m = createModel(c.name, c.pos.slice(), { x: c.x, y: c.y, angle: c.a, cut: c.cut, lift: c.lift, sup: c.sup ? c.sup.map((q) => ({ ...q })) : null, supScale: c.supScale, holes: c.holes, hollowIn: c.hollowIn });
    models.push(m); modelGroup.add(m.mesh);
    store.putGeom(m.uid, m.name, m.pos);
    selected.add(m); out.push(m);
  }
  renderList(); colorize();
  await Promise.all(out.map((m) => m.whenReady));
  scheduleValidate(); saveBuildSoon();
  note = `Pasted ${out.length} model${out.length > 1 ? 's' : ''}.`; updateStatus();
}

// ---------------- actions ----------------
async function act(a) {
  const list = [...selected];
  if (!list.length || !unlocked()) return;
  pushUndo();
  if (a === 'rotL' || a === 'rotR') { for (const m of list) m.mesh.rotation.z += (a === 'rotR' ? 1 : -1) * Math.PI / 12; scheduleValidate(); }
  if (a === 'flip') { for (const m of list) await reshape(m, flip); scheduleValidate(); }
  if (a === 'flat') { for (const m of list) await reshape(m, layFlat); scheduleValidate(); }
  if (a === 'del') removeModels(list);
  if (a === 'plate') { const j = nextFree(curPlate); clearHistory(); moveToPlate(list, j); note = `Moved ${list.length} model(s) to plate ${j + 1}. Arrange there to place them.`; updateStatus(); return; }
  if (a === 'dup') { const n = await duplicate(list); selected.clear(); n.forEach((m) => selected.add(m)); colorize(); scheduleValidate(); }
}
$('toolbar').addEventListener('click', (e) => { const a = e.target.dataset.act; if (a) act(a); });
window.addEventListener('keydown', (e) => {
  // Ctrl+A outside a text box never selects the page's text (side panels, labels and so on)
  const typing = (e.target.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'file'].includes(e.target.type)) || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !typing) {
    e.preventDefault();
    if (document.querySelector('.modal.show')) return;
    e.target.blur?.();
    models.forEach((m) => selected.add(m)); colorize();
    return;
  }
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return; // normal text editing there
  if (document.querySelector('.modal.show')) return;
  const k = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); if (deadMode) undoDead(); else undo(); return; }
  if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); if (!deadMode) redo(); return; }
  if (mod && k === 'c') { if (selected.size) { e.preventDefault(); copySel(false); } return; }
  if (mod && k === 'x') { if (selected.size) { e.preventDefault(); copySel(true); } return; }
  if (mod && k === 'v') { e.preventDefault(); paste(); return; }
  if (k === 'delete' || k === 'backspace') { if (textMode && selLabel) deleteLabel(); else act('del'); }
  else if (k === 'r') act(e.shiftKey ? 'rotL' : 'rotR');
  else if (k === 'f') act('flip');
  else if (k === 'l') act('flat');
  else if (k === 'd' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); act('dup'); }
  else if (k === 'a' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); models.forEach((m) => selected.add(m)); colorize(); }
  else if (k === 'escape') { selected.clear(); if (deadMode) toggleDead(); if (supMode) setPlacement(false); if (holeMode) setHoleMode(false); if (textMode) setTextMode(false); colorize(); }
});

function toggleDead() {
  deadMode = !deadMode;
  if (deadMode && holeMode) setHoleMode(false);
  $('btnDead').classList.toggle('active', deadMode);
  $('btnDead').textContent = deadMode ? 'Done marking' : 'Mark dead zones';
  view.classList.toggle('deadmode', deadMode);
  if (deadMode) deadStatus();
  else updateStatus();
}

// ---------------- UI wiring ----------------
function bindNum(id, key, after) {
  const el = $(id);
  el.value = S[key];
  el.addEventListener('change', () => { const v = parseFloat(el.value); if (!isNaN(v)) { S[key] = v; saveSettings(); after && after(); } });
}
const pSel = $('printer');
function fillPrinterSelect() {
  pSel.innerHTML = '';
  for (const [k, p] of Object.entries(PRINTERS)) pSel.add(new Option(p.name, k));
  pSel.value = S.printer;
  $('btnPrinterDel').disabled = S.printer === 'custom';
}
fillPrinterSelect();
pSel.onchange = () => {
  S.printer = pSel.value;
  if (S.printer !== 'custom') Object.assign(S, { w: PRINTERS[S.printer].w, d: PRINTERS[S.printer].d, h: PRINTERS[S.printer].h || 235, resX: PRINTERS[S.printer].resX, resY: PRINTERS[S.printer].resY });
  for (const k of ['plateW', 'plateD', 'plateH', 'resX', 'resY']) $(k).value = S[{ plateW: 'w', plateD: 'd', plateH: 'h', resX: 'resX', resY: 'resY' }[k]];
  dead = JSON.parse(localStorage.getItem(deadKey()) || '[]'); deadUndo.length = 0;
  $('btnPrinterDel').disabled = S.printer === 'custom';
  saveSettings(); buildPlate(); buildDead(); resetCamera(); scheduleValidate();
  printerSwitched(); // each printer has its own resin profiles
  renderTabs();
};
// editing the size or resolution: the selected printer keeps the new values
// (on "Custom printer" they are just used for now)
const plateChanged = () => {
  const up = userPrinters[S.printer];
  if (up) { Object.assign(up, { w: S.w, d: S.d, h: S.h, resX: S.resX, resY: S.resY }); savePrinters(); }
  else { S.printer = 'custom'; pSel.value = 'custom'; $('btnPrinterDel').disabled = true; }
  saveSettings(); buildPlate(); buildDead(); scheduleValidate(); renderTabs();
};
// "Add printer" dialog: the user's own printer, by name, resolution and build size. Resolves the values or null.
// (A ChiTuBox profile or sliced file can be imported instead: the printer is read from it.)
function askPrinter(title, intro) {
  return new Promise((resolve) => {
    const d = document.createElement('div');
    d.className = 'modal show';
    const row = (k, label, step) => `<label style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">${label} <input data-k="${k}" type="${k === 'name' ? 'text' : 'number'}"${step ? ` step="${step}" min="0"` : ''} style="width:220px"></label>`;
    d.innerHTML = `<div class="dialog" style="max-width:460px"><header><h3></h3></header>
      <div class="form" style="display:block;line-height:1.5">
        ${intro ? `<p style="margin:0 0 10px">${intro}</p>` : ''}
        ${row('name', 'Name')}${row('resX', 'LCD resolution X (px)', 1)}${row('resY', 'LCD resolution Y (px)', 1)}
        ${row('w', 'Build width (mm)', 0.01)}${row('d', 'Build depth (mm)', 0.01)}${row('h', 'Build height (mm)', 1)}
        <p class="dim" style="margin:8px 0 0;font-size:12px">The values are on the printer's spec sheet, or in its ChiTuBox machine settings.
        Or <a href="#" data-a="imp">import a ChiTuBox profile or sliced .ctb</a>: the printer and the resin settings are read from it.</p>
        <p class="warn" style="margin:6px 0 0;font-size:12px" hidden></p>
      </div>
      <footer><span style="flex:1"></span><button data-a="no">Cancel</button><button data-a="ok" class="primary">Add printer</button></footer></div>`;
    d.querySelector('h3').textContent = title;
    const f = (k) => d.querySelector(`[data-k="${k}"]`), warn = d.querySelector('.warn');
    f('h').value = 200;
    const done = (v) => { d.remove(); resolve(v); };
    const ok = () => {
      const v = { name: f('name').value.trim() };
      for (const k of ['resX', 'resY', 'w', 'd', 'h']) v[k] = parseFloat(f(k).value);
      const bad = !v.name ? 'Give the printer a name.' : ['resX', 'resY', 'w', 'd', 'h'].some((k) => !(v[k] > 0)) ? 'Fill in the resolution and the build size.' : '';
      if (bad) { warn.textContent = bad; warn.hidden = false; return; }
      v.resX = Math.round(v.resX); v.resY = Math.round(v.resY);
      done(v);
    };
    d.onclick = (e) => { const a = e.target.dataset?.a; if (a === 'ok') ok(); else if (a === 'no') done(null); else if (a === 'imp') { e.preventDefault(); done(null); $('resinFile').click(); } };
    d.onkeydown = (e) => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') done(null); };
    document.body.appendChild(d);
    setTimeout(() => f('name').focus(), 0);
  });
}
async function addPrinterDialog(first) {
  const v = await askPrinter(first ? 'Welcome to ArchNest: add your printer' : 'Add a printer',
    first ? 'Add the printer you print on. You can add more later with <b>+ New printer</b>, and delete any you don\'t use.' : '');
  if (!v) return;
  if (Object.values(PRINTERS).some((p) => p.name.toLowerCase() === v.name.toLowerCase())) { await showAlert(`There is already a printer called "${v.name}".`); return addPrinterDialog(first); }
  const key = 'user_' + Date.now().toString(36);
  userPrinters[key] = { name: v.name, w: v.w, d: v.d, h: v.h, resX: v.resX, resY: v.resY, user: true };
  savePrinters(); rebuildPrinters();
  S.printer = key; fillPrinterSelect(); pSel.onchange();
}
$('btnPrinterAdd').onclick = () => addPrinterDialog(false);
if (firstRun && !Object.keys(userPrinters).length) setTimeout(() => addPrinterDialog(true), 600);
$('btnPrinterDel').onclick = async () => {
  const k = S.printer;
  if (k === 'custom') return;
  const name = PRINTERS[k].name;
  if (!(await askConfirm(`Delete "${name}" from the printer list? Its dead zones are deleted too.`, { title: 'Delete printer', ok: 'Delete', danger: true }))) return;
  // the printer goes for good, with its resins
  delete userPrinters[k]; dropPrinterResins(k);
  localStorage.removeItem(`ta.dead.${k}`);
  savePrinters(); rebuildPrinters();
  S.printer = Object.keys(PRINTERS)[0]; fillPrinterSelect(); pSel.onchange();
};
bindNum('plateW', 'w', plateChanged);
bindNum('plateD', 'd', plateChanged);
bindNum('plateH', 'h', plateChanged);
bindNum('resX', 'resX', plateChanged);
bindNum('resY', 'resY', plateChanged);
bindNum('gap', 'gap');
bindNum('margin', 'margin');
// dead-zone tools: spot / brush / box / eraser, with undo
function deadPush() { deadUndo.push(JSON.stringify(dead)); if (deadUndo.length > 100) deadUndo.shift(); }
function deadCommit() { saveDead(); buildDead(); scheduleValidate(); updateToolBadges(); }
function deadErase(p) {
  const rr = S.deadErase / 2, n = dead.length;
  dead = dead.filter((z) => deadDist(z, p.x, p.y) > rr);
  if (dead.length !== n) { buildDead(); return true; }
  return false;
}
function undoDead() { if (!deadUndo.length) return; dead = JSON.parse(deadUndo.pop()); deadCommit(); }
const DEAD_TOOLS = {
  spot: ['Spot radius', 'deadR', 'Click the plate to drop a round dead spot. Click a spot again to remove it.'],
  brush: ['Brush width', 'deadBrush', 'Click and drag to paint over a damaged line or streak.'],
  rect: [null, null, 'Click and drag to mark a rectangle.'],
  erase: ['Eraser size', 'deadErase', 'Click or drag over dead zones to remove them.'],
};
function deadStatus() { $('status').textContent = DEAD_TOOLS[S.deadTool][2] + '  Ctrl+Z undoes. Esc when done.'; }
function setDeadTool(t) {
  if (!DEAD_TOOLS[t]) t = 'spot';
  S.deadTool = t; saveSettings();
  document.querySelectorAll('#deadTools button').forEach((b) => b.classList.toggle('on', b.dataset.dt === t));
  const [label, key] = DEAD_TOOLS[t];
  $('deadRLabel').parentElement.style.display = key ? '' : 'none';
  if (key) { $('deadRLabel').textContent = label; $('deadR').value = S[key]; }
  if (deadMode) deadStatus();
}
document.querySelectorAll('#deadTools button').forEach((b) => (b.onclick = () => { setDeadTool(b.dataset.dt); if (!deadMode) toggleDead(); }));
$('deadR').onchange = () => { const v = parseFloat($('deadR').value), key = DEAD_TOOLS[S.deadTool][1]; if (key && v > 0) { S[key] = v; saveSettings(); } else if (key) $('deadR').value = S[key]; };
$('btnDeadUndo').onclick = undoDead;
setDeadTool(S.deadTool);
for (const [id, key] of [['step', 'step'], ['cell', 'cell']]) {
  $(id).value = String(S[key]);
  $(id).onchange = () => { S[key] = parseFloat($(id).value); saveSettings(); };
}
for (const key of ['autoFlat', 'autoArrange']) {
  $(key).checked = S[key];
  $(key).onchange = () => { S[key] = $(key).checked; saveSettings(); };
}
$('btnAdd').onclick = () => $('fileInput').click();
$('fileInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('btnClear').onclick = async () => { if (models.length && unlocked() && (await askConfirm('Every model on this plate is removed. Ctrl+Z brings them back.', { title: 'Remove all models?', ok: 'Remove all', danger: true }))) { pushUndo(); removeModels([...models]); } };
$('btnArrange').onclick = () => { if (!unlocked()) return; if (!arranging && models.length) pushUndo(); arrange(0); };
$('btnOptimize').onclick = () => squeezeAll(15000);
// Squeeze more works on the whole build: the models of every plate (except plates already sent to a
// printer) are packed again from the first plate on, so they end up on as few plates as possible.
async function squeezeAll(timeMs) {
  if (arranging) return;
  const free = plates.map((_, i) => i).filter((i) => !isFixed(i));
  if (!free.length) { note = 'All plates are locked or already sent to a printer: nothing to squeeze.'; updateStatus(); return; }
  if (free.length === 1 && plates.length === 1) { if (models.length) { pushUndo(); arrange(timeMs); } return; }
  if (!free.some((i) => plateModels(i).length)) return;
  if (curPlate !== free[0]) switchPlate(free[0]);
  const before = plates.filter((_, i) => !isFixed(i)).length;
  // gather the models of the other unsent plates onto this one
  for (const i of free) {
    if (i === curPlate) continue;
    for (const m of plates[i].models) { m.mesh.removeFromParent(); delete m.mesh.userData.isModel; models.push(m); modelGroup.add(m.mesh); }
    plates[i].models = [];
  }
  // drop the plates that are empty now (sent plates stay)
  for (let i = plates.length - 1; i >= 0; i--) {
    if (i !== curPlate && !isFixed(i) && !plates[i].models.length) { plates.splice(i, 1); if (i < curPlate) curPlate--; }
  }
  clearHistory(); // undo can't follow models between plates
  selected.clear();
  buildPlate(); colorize();
  await arrange(timeMs);
  for (let i = plates.length - 1; i > 0; i--) if (i !== curPlate && !isFixed(i) && !plateModels(i).length) { plates.splice(i, 1); if (i < curPlate) curPlate--; }
  buildPlate(); renderTabs(); saveBuildSoon();
  const after = plates.filter((_, i) => !isFixed(i)).length;
  note = `Squeezed ${plates.reduce((s, _, i) => s + (isFixed(i) ? 0 : plateModels(i).length), 0)} models onto ${after} plate${after > 1 ? 's' : ''}` + (after < before ? ` (was ${before}).` : '.') + (plates.some((_, i) => isFixed(i)) ? ' Locked and already sent plates were left as they are.' : '');
  updateStatus();
}
$('btnDead').onclick = toggleDead;
$('btnDeadClear').onclick = async () => { if (dead.length && (await askConfirm('All dead zones saved for this printer are removed. Undo brings them back.', { title: 'Clear all dead zones?', ok: 'Clear all', danger: true }))) { deadPush(); dead = []; deadCommit(); } };
$('btnExport').onclick = exportSTL;

// ---- flatten base (cut) ----
bindNum('cutH', 'cutH');
function setCut(list, h) {
  if (!list.length) { showAlert('No models to cut. Select models, or use "Cut all".'); return; }
  for (const m of list) {
    m.cut = Math.max(0, Math.min(h, m.h - 0.5));
    if (m.sup && m.cut > 0) m.sup = m.sup.filter((p) => p.z >= m.cut + 0.05);
    rebuildSupports(m);
    if (m.holes) { for (const q of m.holes) if (q.half) q.z = m.cut; m.holes = m.holes.filter((q) => q.half || q.z - q.r > m.cut); rebuildHoles(m); }
  }
  scheduleValidate();
  invalidate();
}
$('btnCutSel').onclick = () => { if (!unlocked()) return; if (selected.size) pushUndo(); setCut([...selected], S.cutH); };
$('btnCutAll').onclick = () => { if (!unlocked()) return; pushUndo(); setCut(models.filter((m) => !m.off), S.cutH); };
$('btnCutReset').onclick = () => { if (!unlocked()) return; pushUndo(); setCut(selected.size ? [...selected] : [...models], 0); };
// ---- fill gaps under the base (for models too short to cut) ----
// Adds a solid under the model that fills every gap between the plate and the model's underside up to
// `limit` mm, so the base rests flat without losing height. The fill becomes part of the model (Undo removes it).
bindNum('fillH', 'fillH');
bindNum('deadTestT', 'deadTestT');
$('btnDeadTest').onclick = () => { if (deadMode) toggleDead(); makeDeadTest(Math.max(0.1, Math.min(3, S.deadTestT || 0.5))); };
// add triangles to a model (base fill, text): new geometry, footprint and saved copy
async function addTris(m, tris) {
  bakeLabels(m);
  const pos = new Float32Array(m.pos.length + tris.length);
  pos.set(m.pos); pos.set(tris, m.pos.length);
  m.pos = pos; // new array: the undo history keeps the old one
  m.mesh.geometry.dispose();
  m.mesh.geometry = makeGeo(m.pos);
  Object.assign(m, meshStats(m.pos));
  store.putGeom(m.uid, m.name, m.pos);
  m.ready = false;
  const copy = m.pos.slice();
  m.whenReady = request({ type: 'footprint', id: m.id, pos: copy }, [copy.buffer]).then(() => { m.ready = true; renderList(); });
  await m.whenReady;
}
async function fillBase(list, limit) {
  if (!list.length) { showAlert('No models to fill. Select models, or use "Fill all".'); return; }
  let done = 0, flat = 0;
  for (const m of list) {
    // the bottom layer already sits flat (fully, or as an arc/ring base): leave it as it is
    if (archBase(m.pos).cutH === 0) { flat++; continue; }
    const f = baseFill(m.pos, limit);
    if (!f) continue;
    await addTris(m, f.tris);
    done++;
  }
  const flatNote = flat ? ` ${flat} model${flat === 1 ? '' : 's'} already sit${flat === 1 ? 's' : ''} flat: left as ${flat === 1 ? 'it is' : 'they are'}.` : '';
  note = (done ? `Filled the gaps under ${done} model${done === 1 ? '' : 's'}: the base now sits flat on the plate.` : flat === list.length ? '' : `No gaps up to ${limit} mm under ${list.length - flat === 1 ? 'this model' : 'these models'}. Try a larger height.`) + flatNote;
  note = note.trim();
  updateStatus();
  scheduleValidate();
  invalidate();
}
$('btnFillSel').onclick = () => { if (!unlocked()) return; if (!selected.size) { showAlert('Select the models to fill first, or use "Fill all".'); return; } pushUndo(); fillBase([...selected], S.fillH); };
$('btnFillAll').onclick = () => { if (!unlocked()) return; pushUndo(); fillBase(models.filter((m) => !m.off), S.fillH); };
// ---- supports ----
const rebuildAllSupports = () => {
  SUPU.plateTop.value = S.raftType !== 'none' ? S.raftT + 0.02 : 0.35; for (const m of models) if (m.sup && m.sup.length) rebuildSupports(m); scheduleValidate(); };
// structure settings: rebuild existing supports right away; placement settings: used on Generate
for (const [id, key] of [['supTip', 'supTip'], ['supTipLen', 'supTipLen'], ['supPillar', 'supPillar'], ['supFoot', 'supFoot'], ['supLift', 'supLift'],
  ['supBraceD', 'supBraceD'], ['supBraceH', 'supBraceH'], ['raftT', 'raftT'], ['raftGap', 'raftGap'], ['raftR', 'raftR']]) bindNum(id, key, rebuildAllSupports);
bindNum('supSpacing', 'supSpacing');
bindNum('supAngle', 'supAngle', () => { VIEWU.overCos.value = Math.cos((S.supAngle * Math.PI) / 180); });
VIEWU.overCos.value = Math.cos((S.supAngle * Math.PI) / 180);
for (const [id, key, after] of [['supInternal', 'supInternal'], ['supBrace', 'supBrace', rebuildAllSupports]]) {
  $(id).checked = S[key];
  $(id).onchange = () => { S[key] = $(id).checked; saveSettings(); after && after(); };
}
$('raftType').value = S.raftType;
$('raftType').onchange = () => { S.raftType = $('raftType').value; saveSettings(); rebuildAllSupports(); };
// Generate: the layer-based engine (islands + overhangs found by slicing the model), falling back
// to the surface-based one if the GPU path fails.
let generating = false;
async function autoSupports() {
  if (generating || !unlocked()) return;
  const list = selected.size ? [...selected] : models.filter((m) => !m.off);
  if (!list.length) return;
  pushUndo();
  generating = true;
  $('btnSupAuto').disabled = true;
  let n = 0, islands = 0, k = 0;
  try {
    for (const m of list) {
      k++;
      const o = { ...supOpts(), lifted: true };
      let res = null;
      try {
        res = await smartSupportPoints(renderer, m.pos, o, m.cut || 0, (i, t) => { $('status').textContent = `Supports ${k}/${list.length}: checking layer ${i} / ${t} for islands and overhangs…`; });
      } catch (e) { console.warn('layer-based supports failed, using surface sampling', e); }
      if (res) {
        m.sup = res.points;
        islands += res.stats.islands;
        // big cross-sections pull harder when the layer peels off the screen: thicker pillars when
        // the supports' total cross-section is small compared with the largest layer
        const pr = S.supPillar / 2, need = 0.03 * res.stats.maxArea, have = Math.max(1, m.sup.length) * Math.PI * pr * pr;
        m.supScale = +Math.min(1.6, Math.max(1, Math.sqrt(need / have))).toFixed(2);
      } else { m.sup = autoSupportPoints(m.pos, o, m.cut || 0); m.supScale = 1; }
      n += m.sup.length;
      rebuildSupports(m);
    }
    note = `${n} supports on ${list.length} model(s)${islands ? `, ${islands} island(s) found and supported` : ''}. Switch to Manual placement to add or remove single ones.`;
  } finally {
    generating = false;
    $('btnSupAuto').disabled = false;
    scheduleValidate();
  }
}
$('supStruct').value = S.supStruct;
$('supStruct').onchange = () => { S.supStruct = $('supStruct').value; saveSettings(); rebuildAllSupports(); };
bindNum('treeDist', 'treeDist', rebuildAllSupports);
bindNum('tiltDeg', 'tiltDeg');
// tilt front teeth up (rotation about X); the mesh changes, so cut and supports are reset
$('btnTilt').onclick = async () => {
  if (!unlocked()) return;
  const list = selected.size ? [...selected] : models.filter((m) => !m.off);
  if (!list.length) return;
  if (list.some((m) => m.sup?.length || m.cut > 0) && !(await askConfirm('Tilting removes the cut and supports of these models.', { title: 'Tilt models?', ok: 'Tilt' }))) return;
  pushUndo();
  const a = (-S.tiltDeg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  for (const m of list) await reshape(m, (p) => { for (let i = 0; i < p.length; i += 3) { const y = p[i + 1], z = p[i + 2]; p[i + 1] = y * c - z * sn; p[i + 2] = y * sn + z * c; } });
  scheduleValidate();
};
// dental presets: fill in the settings (Generate supports applies them)
const PRESETS = {
  shell: { supSpacing: 2, supTip: 0.45, supTipLen: 1.2, supAngle: 40, supInternal: true, supPillar: 1.0, supFoot: 2, supStruct: 'tree', treeDist: 4, supBrace: false, raftType: 'mini', raftT: 1, raftGap: 3, raftR: 3, tiltDeg: 20 },
  light: { supSpacing: 3, supTip: 0.35, supTipLen: 1.0, supAngle: 45, supInternal: true, supPillar: 0.8, supFoot: 1.8, supStruct: 'tree', treeDist: 5, supBrace: false, raftType: 'mini', raftT: 0.8, raftGap: 2.5, raftR: 2.5, tiltDeg: 15 },
  heavy: { supSpacing: 2, supTip: 0.5, supTipLen: 1.4, supAngle: 40, supInternal: true, supPillar: 1.3, supFoot: 2.4, supStruct: 'classic', supBrace: true, supBraceD: 1.0, supBraceH: 3, raftType: 'full', raftT: 1.2, raftGap: 4, raftR: 3, tiltDeg: 0 },
  aligner: { supSpacing: 3, supTip: 0.35, supTipLen: 1.0, supAngle: 50, supInternal: false, supPillar: 0.9, supFoot: 2, supStruct: 'tree', treeDist: 5, supBrace: false, raftType: 'mini', raftT: 1, raftGap: 3, raftR: 3, tiltDeg: 30 },
};
$('supPreset').onchange = () => {
  const pr = PRESETS[$('supPreset').value]; if (!pr) return;
  Object.assign(S, pr); saveSettings();
  for (const [k, v] of Object.entries(pr)) {
    const el = $(k === 'raftType' ? 'raftType' : k === 'supStruct' ? 'supStruct' : k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = v; else el.value = String(v);
  }
  VIEWU.overCos.value = Math.cos((S.supAngle * Math.PI) / 180);
  rebuildAllSupports();
  $('status').textContent = `Preset "${$('supPreset').selectedOptions[0].text}" loaded. ${S.tiltDeg ? `Tilt the models (${S.tiltDeg}°) first if they are flat, then ` : ''}click Generate supports.`;
};
function clearSupports() {
  if (!unlocked()) return;
  const list = selected.size ? [...selected] : [...models];
  pushUndo();
  for (const m of list) { m.sup = null; rebuildSupports(m); }
  note = '';
  scheduleValidate();
}
function setPlacement(manual) {
  supMode = manual;
  if (supMode && deadMode) toggleDead();
  if (supMode && holeMode) setHoleMode(false);
  for (const b of $('supPlace').children) b.classList.toggle('on', (b.dataset.v === 'manual') === manual);
  $('supPlaceNote').textContent = manual
    ? 'Click the underside of a model to add a support, click a support to remove it. Turn the view to look from below the plate.'
    : 'Generate places supports under every downward-facing surface flatter than the overhang angle.';
  if (supMode) $('status').textContent = 'Manual supports: click a model\'s underside to add, click a support to remove.';
  else updateStatus();
}
const toggleSupEdit = () => setPlacement(!supMode);
$('supPlace').onclick = (e) => { const v = e.target.dataset.v; if (v) setPlacement(v === 'manual'); };
$('supTabs').onclick = (e) => {
  const t = e.target.dataset.t; if (!t) return;
  for (const b of $('supTabs').children) b.classList.toggle('on', b.dataset.t === t);
  for (const id of ['tTouch', 'tPillar', 'tRaft']) $(id).hidden = id !== t;
};
setPlacement(false);
// click in manual mode: remove the clicked support, or add one under the clicked point.
// Clicks on rafts / feet (not near a pillar) fall through to the model behind them.
function supportClick() {
  const hits = ray.intersectObjects(modelGroup.children, true);
  if (hits.length) pushUndo();
  for (const h of hits) {
    const isSup = !!h.object.userData.support;
    const m = models.find((x) => x.mesh === (isSup ? h.object.parent : h.object));
    if (!m) continue;
    const p = m.mesh.worldToLocal(h.point.clone());
    if (isSup) {
      let best = -1, bd = Infinity;
      const so = supOpts();
      (m.sup || []).forEach((s, i) => { // distance to the support's pillar or tip
        const [tx, ty, tz] = tipBase(s, so);
        const d = p.z > tz ? Math.hypot(s.x - p.x, s.y - p.y) * 0.5 : Math.hypot(tx - p.x, ty - p.y);
        if (d < bd) { bd = d; best = i; }
      });
      const plateZ = (m.cut || 0) - liftOf(m);
      const onRaft = S.raftType !== 'none' && p.z < plateZ + S.raftT + 0.05;
      if (best < 0 || bd > Math.max(S.supPillar, S.supTip) * 0.9 || onRaft) continue; // not on a pillar: look further
      m.sup.splice(best, 1);
    } else {
      if (p.z < (m.cut || 0) + 0.05) continue; // part that is cut away
      const n = h.face ? h.face.normal : new THREE.Vector3(0, 0, -1);
      if (n.z > 0.5) { $('status').textContent = 'That is a top surface. Click the underside or a lower edge of the model (turn the view to look from below).'; return; }
      // the pillar stands where the tip ends (beside the model for side walls); look down from there
      const P = { x: p.x, y: p.y, z: p.z, nx: +n.x.toFixed(3), ny: +n.y.toFixed(3), nz: +n.z.toFixed(3), zb: null };
      const [tx, ty, tz] = tipBase(P, supOpts());
      const down = new THREE.Raycaster(m.mesh.localToWorld(new THREE.Vector3(tx, ty, tz)), new THREE.Vector3(0, 0, -1));
      let zb = null;
      for (const d of down.intersectObject(m.mesh, false)) { const q = m.mesh.worldToLocal(d.point.clone()); if (q.z > (m.cut || 0) + 0.05 && q.z < tz) { zb = q.z; break; } }
      if (zb !== null && tz - zb < 0.8) { $('status').textContent = 'No room for a support there: the model is right below that point.'; return; }
      if (!m.sup) m.sup = [];
      P.zb = zb;
      m.sup.push(P);
    }
    rebuildSupports(m);
    scheduleValidate();
    return;
  }
}
$('btnSupAuto').onclick = autoSupports;
$('btnSupClear').onclick = clearSupports;

// ---- tool panels (top left of the view) ----
function openPanel(id) {
  for (const b of $('tools').children) {
    const on = b.dataset.panel === id && $(id).hidden;
    b.classList.toggle('on', on);
    $(b.dataset.panel).hidden = !on;
  }
  if ($('pSup').hidden && supMode) setPlacement(false); // leaving the supports panel ends manual editing
  if ($('pDead').hidden && deadMode) toggleDead(); // same for dead-zone marking
  if ($('pHoles').hidden && holeMode) setHoleMode(false);
  if ($('pText').hidden && textMode) setTextMode(false);
}
$('tools').onclick = (e) => { const b = e.target.closest('.tool'); if (b) openPanel(b.dataset.panel); };
for (const p of document.querySelectorAll('.panel')) p.querySelector('.close').onclick = () => openPanel(p.id);

// ---- text (names on models) ----
function setTextMode(on) {
  textMode = on;
  if (on) { if (supMode) setPlacement(false); if (deadMode) toggleDead(); if (holeMode) setHoleMode(false); }
  else selectLabel(null);
  $('btnTextClick').classList.toggle('on', on);
  $('btnTextClick').textContent = on ? 'Done' : 'Add text';
  view.classList.toggle('holemode', on);
  if (on) $('status').textContent = 'Click the model where the text should go, or drag a text to move it. Esc when done.';
  else updateStatus();
}
$('btnTextClick').onclick = () => setTextMode(!textMode);

// Text labels stay editable: each is kept as { text, h, d, p, n, u, a } in the model's own space and
// is built into the model's mesh (m.pos = m.basePos + letters), so slicing, cutting, hollowing and
// export see it as part of the model. Flip / lay flat / fill / make model bake them in for good.
let selLabel = null; // { m, i }
let labelBox = null;
function labelTris(L, base) {
  const sol = textSolid(L.text, L.h, L.d, 0.6);
  if (!sol) return null;
  const round = wrapText(sol, base, L.p, L.n, L.u, L.a || 0); // along the surface
  if (round) return round;
  const n = new THREE.Vector3(...L.n).normalize();
  const u = new THREE.Vector3(...L.u).applyAxisAngle(n, ((L.a || 0) * Math.PI) / 180);
  return placeText(sol, L.p, L.n, u.toArray());
}
function applyLabels(m, quick) {
  if (!m.basePos) m.basePos = m.pos;
  const parts = [m.basePos];
  let n = m.basePos.length;
  m.labelStart = [];
  for (const L of m.labels || []) {
    if (!L._t) L._t = labelTris(L, m.basePos) || new Float32Array(0);
    m.labelStart.push(n / 9); parts.push(L._t); n += L._t.length;
  }
  const pos = new Float32Array(n);
  let o = 0;
  for (const p of parts) { pos.set(p, o); o += p.length; }
  m.pos = pos;
  m.mesh.geometry.dispose();
  m.mesh.geometry = makeGeo(m.pos);
  if (quick) return;
  Object.assign(m, meshStats(m.pos));
  store.putGeom(m.uid, m.name, m.pos);
  m.ready = false;
  const copy = m.pos.slice();
  m.whenReady = request({ type: 'footprint', id: m.id, pos: copy }, [copy.buffer]).then(() => { m.ready = true; renderList(); });
  scheduleValidate(); invalidate(); saveBuildSoon();
}
function bakeLabels(m) {
  if (selLabel && selLabel.m === m) selectLabel(null);
  m.labels = null; m.basePos = null;
}
// which label a triangle of the model's mesh belongs to (-1 = the model itself)
function labelAt(m, tri) {
  if (!m.labels || !m.labels.length || !m.labelStart || tri < m.labelStart[0]) return -1;
  let i = 0;
  while (i + 1 < m.labelStart.length && tri >= m.labelStart[i + 1]) i++;
  return i;
}
// the label with letters within 2 mm of a point (-1 = none)
function labelNear(m, point) {
  const p = m.mesh.worldToLocal(point.clone());
  return (m.labels || []).findIndex(({ _t: t }) => {
    for (let k = 0; t && k < t.length; k += 3) if ((t[k] - p.x) ** 2 + (t[k + 1] - p.y) ** 2 + (t[k + 2] - p.z) ** 2 < 4) return true;
    return false;
  });
}
// first hit on the model's own surface (not on its letters)
function surfaceHit(m) {
  const base = m.basePos ? m.basePos.length / 9 : Infinity;
  return ray.intersectObject(m.mesh, false).find((h) => h.face && h.faceIndex < base);
}
// where a label sits, in the model's own space; letters point up, or to the back of the plate on a top face
function labelFrame(m, hit) {
  const p = m.mesh.worldToLocal(hit.point.clone()), n = hit.face.normal.clone().normalize();
  const inv = new THREE.Matrix4().copy(m.mesh.matrixWorld).invert();
  const up = new THREE.Vector3(0, 0, 1).transformDirection(inv), back = new THREE.Vector3(0, 1, 0).transformDirection(inv);
  const u = Math.abs(n.dot(up)) > 0.8 ? back : up;
  return { p: p.toArray(), n: n.toArray(), u: u.toArray() };
}
function selectLabel(s) {
  if (labelBox) { labelBox.removeFromParent(); labelBox.geometry.dispose(); labelBox = null; }
  selLabel = s;
  $('btnTextDel').disabled = $('btnTextRotL').disabled = $('btnTextRotR').disabled = !s;
  if (!s) return;
  const L = s.m.labels[s.i];
  $('textStr').value = L.text; $('textH').value = L.h; $('textD').value = L.d;
  if (!L._t || !L._t.length) return;
  const box = new THREE.Box3().setFromArray(L._t).expandByScalar(0.3);
  labelBox = new THREE.Box3Helper(box, 0x4f8cff);
  labelBox.material.depthTest = false; labelBox.renderOrder = 5;
  s.m.mesh.add(labelBox);
}
function editLabel(fn) {
  if (!selLabel || !unlocked()) return false;
  const { m, i } = selLabel, L = m.labels[i];
  pushUndo();
  m.labels = m.labels.map((x) => ({ ...x }));
  fn(m.labels[i]); delete m.labels[i]._t;
  applyLabels(m);
  selectLabel({ m, i });
  return true;
}
function deleteLabel() {
  if (!selLabel || !unlocked()) return;
  const { m, i } = selLabel;
  pushUndo();
  m.labels = m.labels.filter((_, k) => k !== i);
  selectLabel(null);
  applyLabels(m);
  note = 'Text removed.'; updateStatus();
}
$('btnTextDel').onclick = deleteLabel;
$('btnTextRotL').onclick = () => editLabel((L) => { L.a = ((L.a || 0) + 15) % 360; });
$('btnTextRotR').onclick = () => editLabel((L) => { L.a = ((L.a || 0) - 15) % 360; });
let textTimer = 0;
$('textStr').addEventListener('input', () => {
  clearTimeout(textTimer);
  textTimer = setTimeout(() => editLabel((L) => { L.text = $('textStr').value.trim() || selLabel.m.name; }), 350);
});
bindNum('textH', 'textH', () => editLabel((L) => { L.h = Math.max(1, S.textH); }));
bindNum('textD', 'textD', () => editLabel((L) => { L.d = Math.max(0.2, S.textD); }));
selectLabel(null);
function textDown(e) {
  const hits = ray.intersectObjects(models.map((m) => m.mesh), false).filter((h) => h.face);
  if (!hits.length) { selectLabel(null); return; }
  const m = models.find((x) => x.mesh === hits[0].object);
  if (!m) return;
  const snap = snapshot();
  let i = labelAt(m, hits[0].faceIndex);
  if (i < 0) i = labelNear(m, hits[0].point); // between the letters of a text: that text
  if (i < 0) {
    // a new label at the clicked spot
    const hit = surfaceHit(m);
    if (!hit) return;
    const str = $('textStr').value.trim() || m.name;
    if (!textSolid(str, Math.max(1, S.textH), Math.max(0.2, S.textD), 0.6)) { showAlert('That text could not be made. Try shorter text or a smaller letter height.'); return; }
    pushUndo(snap);
    m.labels = [...(m.labels || []), { text: str, h: Math.max(1, S.textH), d: Math.max(0.2, S.textD), a: 0, ...labelFrame(m, hit) }];
    i = m.labels.length - 1;
    applyLabels(m);
    note = `Added "${str}" to ${m.name}. Drag it to move it.`; updateStatus();
    selectLabel({ m, i });
    return;
  }
  selectLabel({ m, i });
  drag = { label: true, m, i, snap, moved: false };
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
}
let textRaf = 0;
function textDrag() {
  const { m, i } = drag;
  const hit = surfaceHit(m);
  if (!hit) return;
  if (!drag.moved) m.labels = m.labels.map((x) => ({ ...x })); // keep the undo copy as it was
  drag.moved = true;
  const L = m.labels[i];
  Object.assign(L, labelFrame(m, hit)); delete L._t;
  if (textRaf) return;
  textRaf = requestAnimationFrame(() => { textRaf = 0; applyLabels(m, true); if (selLabel) selectLabel({ m, i }); });
}
function textUp() {
  const { m, i, snap, moved } = drag;
  if (!moved) return;
  cancelAnimationFrame(textRaf); textRaf = 0;
  pushUndo(snap);
  applyLabels(m);
  selectLabel({ m, i });
}

// ---- hollow ----
bindNum('hollowWall', 'hollowWall', () => { models.forEach(rebuildHoles); invalidate(); });
bindNum('holeD', 'holeD', () => invalidate());
// hollowing belongs to each build (a new build starts solid), it is not a global setting
S.hollowMode = 'off';
$('hollowMode').value = S.hollowMode;
const setHollow = (v) => { S.hollowMode = v; $('hollowMode').value = v; if (builds[active]) builds[active].hollow = v; saveBuildSoon(); invalidate(); updateToolBadges(); };
$('hollowMode').onchange = () => setHollow($('hollowMode').value);
let showLayerAfterSlice = false;
$('btnHollowApply').onclick = () => {
  if (S.hollowMode === 'off') setHollow('open');
  updateToolBadges();
  showLayerAfterSlice = true; // after the next slice, open the layer view halfway up to show the hollow inside
  $('status').textContent = `Hollow applied (${S.hollowMode === 'open' ? 'open base' : 'drain holes'}, ${S.hollowWall} mm walls). Click Slice to make the print file: the layer slider then shows the walls.`;
};
// ---- vent holes panel ----
bindNum('ventD', 'ventD');
bindNum('ventN', 'ventN');
$('ventBase').checked = S.ventBase !== false;
$('ventBase').onchange = () => { S.ventBase = $('ventBase').checked; saveSettings(); };
function setHoleMode(on) {
  holeMode = on;
  if (on && supMode) setPlacement(false);
  if (on && deadMode) toggleDead();
  $('btnHoleClick').classList.toggle('on', on);
  $('btnHoleClick').textContent = on ? 'Done adding' : 'Click to add';
  view.classList.toggle('holemode', on);
  if (on) $('status').textContent = 'Click the side of a model to put a vent hole there. Click a hole to remove it. Esc when done.';
  else updateStatus();
}
$('btnHoleClick').onclick = () => setHoleMode(!holeMode);
$('btnHoleAuto').onclick = () => {
  if (!unlocked()) return;
  const list = selected.size ? [...selected] : exportable();
  if (!list.length) { showAlert('No models on the plate.'); return; }
  pushUndo();
  addAutoHoles(list);
};
$('btnHoleClear').onclick = async () => {
  if (!unlocked()) return;
  const list = (selected.size ? [...selected] : models).filter((m) => m.holes && m.holes.length);
  if (!list.length) return;
  const n = list.reduce((s, m) => s + m.holes.length, 0);
  if (!(await askConfirm(`${n} vent hole${n > 1 ? 's' : ''} on ${selected.size ? 'the selected models' : 'all models'} ${n > 1 ? 'are' : 'is'} removed. Ctrl+Z brings them back.`, { title: 'Remove vent holes?', ok: 'Remove', danger: true }))) return;
  pushUndo();
  for (const m of list) { m.holes = null; rebuildHoles(m); }
  invalidate(); saveBuildSoon(); updateToolBadges();
};
// click in hole mode: remove the hole under the pointer, or add one where the side wall was clicked
function holeClick() {
  const hit = ray.intersectObjects(models.map((m) => m.mesh), false)[0];
  if (!hit) return;
  const m = models.find((x) => x.mesh === hit.object);
  if (!m) return;
  const p = m.mesh.worldToLocal(hit.point.clone());
  const at = (m.holes || []).findIndex((h) => Math.hypot(h.x - p.x, h.y - p.y) < h.r + 1.5 && p.z > h.z - h.r - 1 && p.z < h.z + (h.lift || 0) + h.r + 1);
  if (at >= 0) {
    pushUndo();
    m.holes.splice(at, 1);
    rebuildHoles(m); invalidate(); saveBuildSoon(); updateToolBadges();
    $('status').textContent = 'Hole removed.';
    return;
  }
  const r = S.ventD / 2, base = m.cut || 0;
  if (p.z < base) return;
  const n = hit.face ? hit.face.normal : null;
  const nl = n ? Math.hypot(n.x, n.y) : 0;
  if (nl < 0.35) { $('status').textContent = 'Click a side wall of the model, not its top or bottom.'; return; }
  const nx = n.x / nl, ny = n.y / nl;
  const M = modelMap(m), wall = m.hollowIn ? null : S.hollowWall;
  let h;
  if (S.ventBase !== false) {
    // half-round on the base, straight below the click (moved to where the wall meets the base)
    const s = edgeAlong(M, p.x, p.y, nx, ny, base + r * 0.5);
    if (s === null) { $('status').textContent = 'No wall at the base below that point. Click closer to the bottom edge.'; return; }
    const x = p.x + nx * s, y = p.y + ny * s;
    const f = fitBaseHole(M, x, y, nx, ny, base, r, wall, 0);
    if (f.why) { $('status').textContent = `Can't put a hole there: ${f.why}.`; return; }
    h = { x: +x.toFixed(3), y: +y.toFixed(3), z: base, nx: +nx.toFixed(4), ny: +ny.toFixed(4), r, len: f.len, half: true, ...(f.lift ? { lift: f.lift } : {}) };
  } else {
    const z = Math.max(base + r + 0.3, p.z);
    const f = probeHole(M, p.x, p.y, nx, ny, z, r, wall, 0);
    if (f.why) { $('status').textContent = `Can't put a hole there: ${f.why}.`; return; }
    h = { x: +p.x.toFixed(3), y: +p.y.toFixed(3), z: +z.toFixed(3), nx: +nx.toFixed(4), ny: +ny.toFixed(4), r, len: f.len, half: false };
  }
  pushUndo();
  m.holes = [...(m.holes || []), h];
  rebuildHoles(m); invalidate(); saveBuildSoon(); updateToolBadges();
  $('status').textContent = `Hole added (${m.holes.length} on ${m.name}).${S.hollowMode === 'off' && !m.hollowIn ? ' It is only cut if the model is hollow: turn on Hollow.' : ''}`;
}
// small dots on the tool buttons when something is applied
function updateToolBadges() {
  noticesSoon();
  const tb = (id, on) => document.querySelector(`.tool[data-panel=${id}]`).classList.toggle('has', !!on);
  tb('pCut', models.some((m) => m.cut > 0));
  tb('pSup', models.some((m) => m.sup && m.sup.length));
  tb('pHollow', S.hollowMode !== 'off');
  tb('pHoles', models.some((m) => m.holes && m.holes.length));
  tb('pDead', dead.length);
  $('hollowState').textContent = S.hollowMode === 'off' ? 'Hollowing is off: models print solid.'
    : `Applied: ${S.hollowMode === 'open' ? 'open base' : 'drain holes'}, ${S.hollowWall} mm walls. The models are hollowed when you click Slice.`;
}
$('showOver').checked = S.showOver !== false;
$('showOver').onchange = () => { S.showOver = $('showOver').checked; VIEWU.showOver.value = S.showOver ? 1 : 0; saveSettings(); };
VIEWU.showOver.value = S.showOver !== false ? 1 : 0;

// ---------------- layer slider ----------------
// Cuts the 3D view at a layer height (the cut shows yellow) and, after slicing, shows that layer's
// actual image as it goes to the printer, so hollowing, holes and supports can be checked.
const LS = { n: 1, lh: 0.05, preview: null };
// ---------------- check the sliced file for islands ----------------
// A part of a layer that touches nothing in the layer below (and isn't on the plate) would print in
// mid-air and fail. Checked on the real sliced layers (0.1 mm grid), so supports are included.
const islandMarks = new THREE.Group();
scene.add(islandMarks);
let islandToken = 0, islandPv = null;
const yieldNow = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
async function checkIslands(pv) {
  const token = ++islandToken;
  for (const c of [...islandMarks.children]) { islandMarks.remove(c); c.geometry.dispose(); }
  if (!pv || !pv.bedX) { islandPv = null; $('islandInfo').innerHTML = ''; return; }
  if (islandPv === pv) return;
  islandPv = pv;
  const { c0, c1, r0, r1 } = pv.win, px = pv.bedX / pv.resX, py = pv.bedY / pv.resY;
  const fx = Math.max(1, Math.round(0.1 / px)), fy = Math.max(1, Math.round(0.1 / py));
  const cw = Math.ceil((c1 - c0) / fx), ch = Math.ceil((r1 - r0) / fy);
  if (cw <= 0 || ch <= 0) return;
  let prev = new Uint8Array(cw * ch), cur = new Uint8Array(cw * ch);
  const lab = new Int32Array(cw * ch), stack = new Int32Array(cw * ch), found = [];
  $('islandInfo').textContent = 'Checking the sliced layers for unsupported islands…';
  for (let i = 0; i < pv.rles.length; i++) {
    cur.fill(0);
    decodeLayer(pv, i, fx, fy, cw, (o) => { cur[o] = 1; });
    if (i > 0) {
      lab.fill(0);
      let nl = 0;
      for (let s0 = 0; s0 < cur.length; s0++) {
        if (!cur[s0] || lab[s0]) continue;
        nl++; let sp = 0, n = 0, touch = false, sx = 0, sy = 0;
        stack[sp++] = s0; lab[s0] = nl;
        while (sp) {
          const q = stack[--sp], x = q % cw, y = (q / cw) | 0; n++; sx += x; sy += y;
          if (!touch) for (let dy = -1; dy <= 1 && !touch; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < cw && Y < ch && prev[Y * cw + X]) { touch = true; break; } }
          if (x > 0 && cur[q - 1] && !lab[q - 1]) { lab[q - 1] = nl; stack[sp++] = q - 1; }
          if (x < cw - 1 && cur[q + 1] && !lab[q + 1]) { lab[q + 1] = nl; stack[sp++] = q + 1; }
          if (y > 0 && cur[q - cw] && !lab[q - cw]) { lab[q - cw] = nl; stack[sp++] = q - cw; }
          if (y < ch - 1 && cur[q + cw] && !lab[q + cw]) { lab[q + cw] = nl; stack[sp++] = q + cw; }
        }
        if (!touch && n >= 2) {
          const wx = -pv.bedX / 2 + (c0 + (sx / n + 0.5) * fx) * px, wy = pv.bedY / 2 - (r0 + (sy / n + 0.5) * fy) * py;
          found.push({ layer: i + 1, x: wx, y: wy, z: (i + 0.5) * pv.layerHeight, area: n * fx * px * fy * py });
        }
      }
    }
    [prev, cur] = [cur, prev];
    if (i % 6 === 5) { await yieldNow(); if (token !== islandToken) return; }
  }
  for (const f of found.slice(0, 200)) {
    const mk = new THREE.Mesh(new THREE.SphereGeometry(0.9, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3b3b, depthTest: false, transparent: true, opacity: 0.85 }));
    mk.position.set(f.x, f.y, f.z); mk.renderOrder = 10; islandMarks.add(mk);
  }
  if (!found.length) { $('islandInfo').innerHTML = '<span class="ok">✔ No unsupported islands in the sliced file.</span>'; return; }
  $('islandInfo').innerHTML = `<span class="warn">⚠ ${found.length} unsupported island(s): they would print in mid-air (red dots on the plate). Add supports there and slice again.</span><br>` +
    found.slice(0, 24).map((f, k) => `<span class="isl" data-k="${k}" title="${f.area.toFixed(2)} mm² at X ${f.x.toFixed(1)}, Y ${f.y.toFixed(1)}">Layer ${f.layer}</span>`).join('') + (found.length > 24 ? ` …and ${found.length - 24} more` : '');
  $('islandInfo').onclick = (e) => {
    const k = e.target.dataset?.k; if (k === undefined) return;
    const f = found[+k];
    $('layerSlider').value = String(f.layer); layerShow();
    controls.target.set(f.x, f.y, f.z); controls.update();
  };
}
function layerSetup() {
  const pv = getLast()?.preview || null;
  LS.preview = pv;
  const lh = pv ? pv.layerHeight : currentResin().layerHeight || 0.05;
  let maxZ = 0;
  for (const m of exportable()) { m.mesh.updateMatrixWorld(true); maxZ = Math.max(maxZ, new THREE.Box3().setFromObject(m.mesh, true).max.z); }
  const n = pv ? pv.rles.length : Math.max(1, Math.ceil(maxZ / lh));
  const atTop = +$('layerSlider').value >= +$('layerSlider').max;
  LS.n = n; LS.lh = lh;
  $('layerSlider').max = String(n);
  if (atTop || +$('layerSlider').value > n) $('layerSlider').value = String(n);
  $('layerBar').hidden = !models.length || !!builds[active]?.expo;
  if (showLayerAfterSlice && pv) { showLayerAfterSlice = false; $('layerSlider').value = String(Math.max(1, Math.round(n / 2))); }
  layerShow();
  checkIslands(pv);
}
function layerShow() {
  const v = +$('layerSlider').value, top = v >= LS.n;
  LAYER_CLIP.constant = top ? 1e6 : v * LS.lh;
  updateSectionCaps(!top, v * LS.lh);
  VIEWU.sectionOn.value = top ? 0 : 1;
  $('layerLabel').textContent = top ? `All ${LS.n} layers` : `Layer ${v} / ${LS.n} · ${(v * LS.lh).toFixed(2)} mm`;
  const pv = LS.preview;
  $('layerPanel').hidden = top || !pv;
  if (!top && pv) drawLayer(pv, v - 1);
}
// decode layer idx of a sliced preview onto a grid of cw x ch cells, each fx x fy LCD pixels
// (a cell is set if any of its pixels is lit). set(cellIndex) is called for lit cells.
function decodeLayer(pv, idx, fx, fy, cw, set) {
  const { c0, c1, r0, r1 } = pv.win, resX = pv.resX, rle = pv.rles[idx];
  let p = 0, i = 0;
  while (i < rle.length) {
    const b = rle[i++], lit = b & 0x7f;
    let n = 1;
    if (b & 0x80) {
      const x = rle[i++];
      if ((x & 0x80) === 0) n = x;
      else if ((x & 0xc0) === 0x80) n = ((x & 0x3f) << 8) | rle[i++];
      else if ((x & 0xe0) === 0xc0) { n = ((x & 0x1f) << 16) | (rle[i++] << 8) | rle[i++]; }
      else { n = ((x & 0x0f) << 24) | (rle[i++] << 16) | (rle[i++] << 8) | rle[i++]; }
    }
    if (lit) {
      let q = p, left = n;
      while (left > 0) {
        const row = Math.floor(q / resX), col = q % resX, k = Math.min(left, resX - col);
        if (row >= r0 && row < r1) {
          const a = Math.max(col, c0), e = Math.min(col + k, c1);
          if (e > a) {
            const o = Math.floor((row - r0) / fy) * cw, x0 = Math.floor((a - c0) / fx), x1 = Math.floor((e - 1 - c0) / fx);
            for (let x = x0; x <= x1; x++) set(o + x);
          }
        }
        q += k; left -= k;
      }
    }
    p += n;
  }
}
function drawLayer(pv, idx) {
  const { c0, c1, r0, r1 } = pv.win, W = c1 - c0, H = r1 - r0;
  if (W <= 0 || H <= 0) return;
  const f = Math.max(1, Math.ceil(Math.max(W / 420, H / 300)));
  const cw = Math.ceil(W / f), ch = Math.ceil(H / f);
  const cv = $('layerCanvas');
  if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
  const g = cv.getContext('2d'), img = g.createImageData(cw, ch), d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = 20; d[i + 1] = 20; d[i + 2] = 24; d[i + 3] = 255; }
  decodeLayer(pv, idx, f, f, cw, (o) => { o *= 4; d[o] = 232; d[o + 1] = 234; d[o + 2] = 242; });
  g.putImageData(img, 0, 0);
  $('layerPanelTitle').textContent = `Layer ${idx + 1} · ${((idx + 1) * pv.layerHeight).toFixed(2)} mm`;
}
$('layerSlider').oninput = layerShow;
const layerStep = (d) => { const el = $('layerSlider'); el.value = String(Math.min(LS.n, Math.max(1, +el.value + d))); layerShow(); };
$('layerUp').onclick = () => layerStep(1);
$('layerDown').onclick = () => layerStep(-1);
$('layerTop').onclick = () => { $('layerSlider').value = String(LS.n); layerShow(); };
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || $('layerBar').hidden) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); layerStep((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)); }
});

// ---------------- view cube (top right): click a face to look from that side ----------------
const cubeScene = new THREE.Scene();
const cubeCam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
cubeCam.up.set(0, 0, 1);
cubeScene.add(new THREE.AmbientLight(0xffffff, 2.2));
const CUBE_SIZE = 96, CUBE_TOP = 66, CUBE_RIGHT = 32;
const faceTex = (txt) => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#3a3d45'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#6b6f7a'; g.lineWidth = 6; g.strokeRect(3, 3, 122, 122);
  g.fillStyle = '#e6e8ec'; g.font = `600 ${txt.length > 5 ? 22 : 26}px Segoe UI, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(txt, 64, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
};
// BoxGeometry is built Y-up; rotating it +90° about X makes it Z-up like the plate.
// material order: +x, -x, +y(top), -y(bottom), +z(front), -z(back)
const CUBE_FACES = [['RIGHT', [1, 0, 0]], ['LEFT', [-1, 0, 0]], ['TOP', [0, 0, 1]], ['BOTTOM', [0, 0, -1]], ['FRONT', [0, -1, 0]], ['BACK', [0, 1, 0]]];
const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), CUBE_FACES.map(([t]) => new THREE.MeshBasicMaterial({ map: faceTex(t) })));
cube.rotation.x = Math.PI / 2;
cubeScene.add(cube);
cube.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)), new THREE.LineBasicMaterial({ color: 0x8b8f99 })));
// X / Y / Z axis lines from the front-left-bottom corner (red, green, blue), like the plate's axes
{
  const o = new THREE.Vector3(-0.5, -0.5, -0.5), L = 1.12;
  const axisLabel = (txt, color) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d'); g.fillStyle = color; g.font = '700 48px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 32, 34);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); sp.scale.setScalar(0.3); return sp;
  };
  for (const [d, col, name] of [[[1, 0, 0], '#e5484d', 'X'], [[0, 1, 0], '#46a758', 'Y'], [[0, 0, 1], '#3b82f6', 'Z']]) {
    const dir = new THREE.Vector3(...d), end = o.clone().addScaledVector(dir, L);
    // a thin rod (WebGL lines are always 1 px)
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, L, 8), new THREE.MeshBasicMaterial({ color: col }));
    rod.position.copy(o).addScaledVector(dir, L / 2);
    rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    cubeScene.add(rod);
    const lab = axisLabel(name, col); lab.position.copy(end).addScaledVector(dir, 0.1); lab.renderOrder = 3; cubeScene.add(lab);
  }
}
function renderCube() {
  const r = view.getBoundingClientRect();
  const dir = camera.position.clone().sub(controls.target).normalize();
  cubeCam.position.copy(dir.multiplyScalar(3.4));
  cubeCam.up.copy(camera.up);
  cubeCam.lookAt(0, 0, 0);
  const x = r.width - CUBE_SIZE - CUBE_RIGHT, y = r.height - CUBE_TOP - CUBE_SIZE;
  renderer.setScissorTest(true);
  renderer.setScissor(x, y, CUBE_SIZE, CUBE_SIZE);
  renderer.setViewport(x, y, CUBE_SIZE, CUBE_SIZE);
  const ac = renderer.autoClear; renderer.autoClear = false;
  renderer.clearDepth();
  const lc = renderer.localClippingEnabled; renderer.localClippingEnabled = false;
  renderer.render(cubeScene, cubeCam);
  renderer.localClippingEnabled = lc; renderer.autoClear = ac;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, r.width, r.height);
}
let camAnim = null;
// capture phase: runs before the orbit controls, so the cube never also rotates the view twice.
// Click a face = jump to that view. Press and drag on the cube = turn the plate (like ChiTuBox).
let cubeDrag = null;
const onCube = (e) => {
  const r = renderer.domElement.getBoundingClientRect();
  const lx = e.clientX - r.left - (r.width - CUBE_SIZE - CUBE_RIGHT), ly = e.clientY - r.top - CUBE_TOP;
  return lx >= 0 && ly >= 0 && lx <= CUBE_SIZE && ly <= CUBE_SIZE ? [lx, ly] : null;
};
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !onCube(e)) return;
  e.stopImmediatePropagation(); e.preventDefault();
  camAnim = null;
  cubeDrag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false, id: e.pointerId };
  renderer.domElement.setPointerCapture(e.pointerId);
}, { capture: true });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!cubeDrag || e.pointerId !== cubeDrag.id) return;
  e.stopImmediatePropagation();
  if (!cubeDrag.moved && Math.hypot(e.clientX - cubeDrag.x0, e.clientY - cubeDrag.y0) < 4) return;
  cubeDrag.moved = true;
  const dx = e.clientX - cubeDrag.x, dy = e.clientY - cubeDrag.y;
  cubeDrag.x = e.clientX; cubeDrag.y = e.clientY;
  // orbit around the target: drag sideways turns about the vertical, up/down tilts
  const off = camera.position.clone().sub(controls.target), R = off.length();
  let az = Math.atan2(off.y, off.x), el = Math.asin(Math.max(-1, Math.min(1, off.z / R)));
  az -= dx * 0.012; el = Math.max(-1.5, Math.min(1.5, el + dy * 0.012));
  off.set(R * Math.cos(el) * Math.cos(az), R * Math.cos(el) * Math.sin(az), R * Math.sin(el));
  camera.position.copy(controls.target).add(off);
  camera.lookAt(controls.target);
}, { capture: true });
const endCubeDrag = (e) => {
  if (!cubeDrag || e.pointerId !== cubeDrag.id) return;
  e.stopImmediatePropagation();
  const d = cubeDrag; cubeDrag = null;
  try { renderer.domElement.releasePointerCapture(e.pointerId); } catch {}
  if (!d.moved && e.type === 'pointerup') cubeClick(e);
};
renderer.domElement.addEventListener('pointerup', endCubeDrag, { capture: true });
renderer.domElement.addEventListener('pointercancel', endCubeDrag, { capture: true });
// click on a cube face: animate to that view
function cubeClick(e) {
  const p = onCube(e);
  if (!p) return false;
  const [lx, ly] = p;
  const rc = new THREE.Raycaster();
  rc.setFromCamera(new THREE.Vector2((lx / CUBE_SIZE) * 2 - 1, -(ly / CUBE_SIZE) * 2 + 1), cubeCam);
  const hit = rc.intersectObject(cube, false)[0];
  if (!hit) return true;
  const d = new THREE.Vector3(...CUBE_FACES[hit.face.materialIndex][1]);
  if (Math.abs(d.z) > 0.5) { // straight up / down: keep a hint of the side we look from, so the plate doesn't spin
    const h = camera.position.clone().sub(controls.target).setZ(0);
    d.addScaledVector(h.lengthSq() > 1e-12 ? AX(h) : new THREE.Vector3(0, -1, 0), 0.002);
  }
  const dist = camera.position.distanceTo(controls.target);
  const from = camera.position.clone(), to = controls.target.clone().add(d.normalize().multiplyScalar(dist));
  camAnim = { from, to, t0: performance.now() };
  return true;
}
// Triangles around the cube: simple 90° steps between the six faces.
// ▲ goes up one level (bottom, side, top) and stops at the top; ▼ goes down and stops at the bottom.
// ◀ ▶ turn round the plate to the next side (front, right, back, left); from the top or bottom they drop to that side.
// The current view is first snapped to the nearest face, so every click lands exactly on a face.
const AX = (v) => { // round to the nearest axis direction
  const a = [Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)], i = a.indexOf(Math.max(...a));
  return new THREE.Vector3(i === 0 ? Math.sign(v.x) : 0, i === 1 ? Math.sign(v.y) : 0, i === 2 ? Math.sign(v.z) : 0);
};
const SIDES = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // camera on the front, right, back, left
function cubeStep(dir) {
  // a click during a turn starts from where that turn is heading, so quick clicks never land between faces
  const off = (camAnim && !camAnim.free ? camAnim.to : camera.position).clone().sub(controls.target), R = off.length();
  const el = Math.asin(Math.max(-1, Math.min(1, off.z / R)));
  let level = el > Math.PI / 3 ? 1 : el < -Math.PI / 3 ? -1 : 0; // top, side, bottom
  // which side the view faces from (for top / bottom: the side whose edge sits at the bottom of the screen)
  let side = 0, best = -Infinity;
  SIDES.forEach(([x, y], i) => { const d = x * off.x + y * off.y; if (d > best) { best = d; side = i; } });
  if (dir === 'up') level = Math.min(1, level + 1);
  else if (dir === 'down') level = Math.max(-1, level - 1);
  else { side = (side + (dir === 'left' ? 3 : 1)) % 4; level = 0; }
  const [sx, sy] = SIDES[side];
  // top / bottom keep a tiny lean towards the side, which sets which way the plate faces on screen
  const to = level === 0 ? new THREE.Vector3(sx, sy, 0) : new THREE.Vector3(sx * 0.002, sy * 0.002, level).normalize();
  camAnim = { from: camera.position.clone(), to: controls.target.clone().add(to.multiplyScalar(R)), t0: performance.now() };
}
document.querySelectorAll('.camArrow').forEach((b) => (b.onclick = () => cubeStep(b.dataset.dir)));
// ⌂ button: glide back to the home view
$('btnHome').onclick = () => {
  const from = camera.position.clone().sub(controls.target);
  controls.target.set(0, 0, 0);
  camAnim = { from: from.add(controls.target), to: homeView(), t0: performance.now(), free: true };
};
function stepCamAnim() {
  if (!camAnim) return;
  const k = Math.min(1, (performance.now() - camAnim.t0) / 280), e = k * (2 - k);
  const dist = camAnim.free ? camAnim.from.distanceTo(controls.target) * (1 - e) + camAnim.to.distanceTo(controls.target) * e : camAnim.to.distanceTo(controls.target);
  const p = camAnim.from.clone().lerp(camAnim.to, e).sub(controls.target).setLength(dist).add(controls.target);
  camera.position.copy(p);
  if (k >= 1) camAnim = null;
}


let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; view.classList.add('drag'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; view.classList.remove('drag'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; view.classList.remove('drag'); addFiles(e.dataTransfer.files); });

buildPlate();
buildDead();
function setTheme(t) {
  theme = t; localStorage.setItem('ta.theme', t);
  document.body.classList.toggle('light', t === 'light');
  scene.background.setHex(TH().bg);
  $('btnTheme').textContent = t === 'light' ? '☾' : '☀';
  $('btnTheme').title = t === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
  buildPlate(); buildDead();
}
$('btnTheme').onclick = () => setTheme(theme === 'light' ? 'dark' : 'light');
$('btnFeedback').onclick = () => openFeedback(__APP_VERSION__); // eslint-disable-line no-undef (set by vite)
// version + updates: checked quietly in the background at start (and every 6 hours), or by hand.
// When a newer version is found, a small green arrow appears next to Feedback; nothing pops up by itself.
$('appVer').textContent = `ArchNest ${__APP_VERSION__}`; // eslint-disable-line no-undef
let updState = null;
const showUpdate = (s) => {
  updState = s;
  const icon = $('btnUpdIcon'), link = $('btnUpdate');
  if (s.mode === 'downloading') { link.textContent = `Downloading ${s.version}…`; return; }
  icon.hidden = false;
  icon.title = s.mode === 'ready' ? `ArchNest ${s.version} is ready: click to restart and update` : `ArchNest ${s.version} is out: click to open the download page`;
  link.textContent = `Update to ${s.version}`; link.classList.add('new');
};
$('btnUpdIcon').onclick = () => { if (!updState) return; if (updState.mode === 'ready') offerInstall(updState.rel, __APP_VERSION__); else checkForUpdates(__APP_VERSION__, false, showUpdate); }; // eslint-disable-line no-undef
$('btnUpdate').onclick = () => checkForUpdates(__APP_VERSION__, false, showUpdate); // eslint-disable-line no-undef
const quietCheck = () => checkForUpdates(__APP_VERSION__, true, showUpdate); // eslint-disable-line no-undef
setTimeout(quietCheck, 4000);
setInterval(quietCheck, 6 * 3600 * 1000);
setTheme(theme);
resize();
resetCamera();
updateStatus();
renderer.setAnimationLoop(() => { stepCamAnim(); controls.update(); renderer.render(scene, camera); renderCube(); });

// Add a printer read from an imported file. Returns its name, or null if it already exists.
function addPrinter(m, fileName) {
  if (!(m.resX > 0 && m.resY > 0 && m.w > 0 && m.d > 0)) return null;
  // a printer with this resolution is already in the list (same build size first): use it
  const same = Object.entries(PRINTERS).filter(([k, p]) => k !== 'custom' && p.resX === m.resX && p.resY === m.resY);
  const hit = same.find(([, p]) => Math.abs(p.w - m.w) < 0.05 && Math.abs(p.d - m.d) < 0.05) || same[0];
  if (hit) return { key: hit[0], name: hit[1].name, added: false };
  let name = (m.name && m.name.trim() && m.name.trim() !== 'default') ? m.name.trim() : `Printer ${m.resX}×${m.resY} (${fileName})`;
  if (Object.values(PRINTERS).some((p) => p.name === name)) name += ` ${m.resX}×${m.resY}`;
  const key = 'user_' + Date.now().toString(36);
  const p = { name, w: m.w, d: m.d, h: m.h || 0, resX: m.resX, resY: m.resY, user: true };
  userPrinters[key] = p;
  savePrinters(); rebuildPrinters(); fillPrinterSelect();
  return { key, name, added: true };
}
// switch to a printer (from print.js, e.g. after importing a resin made for another printer)
function selectPrinter(k) { if (!PRINTERS[k] || S.printer === k) return; pSel.value = k; pSel.onchange(); }

// ---------------- build tabs ----------------
// Each tab is a whole build: its own models, printer, resin profile and sliced file.
// Saved in IndexedDB (models' geometry + positions), so tabs survive a reload.
const builds = []; // { id, name, printer, w, d, resX, resY, models[], print, cam }
let active = 0;
const PRINTER_KEYS = ['printer', 'w', 'd', 'h', 'resX', 'resY'];

function stashActive() {
  const b = builds[active]; if (!b) return;
  for (const k of PRINTER_KEYS) b[k] = S[k];
  plates[curPlate].models = models.slice();
  b.plates = plates.map((p) => ({ ...p, models: p.models.slice() }));
  plates[curPlate].models = null;
  b.plate = curPlate;
  b.models = b.plates.flatMap((p) => p.models);
  b.print = getBuildState();
  b.hollow = S.hollowMode;
  b.cam = { pos: camera.position.toArray(), target: controls.target.toArray() };
}
function applyBuild(i) {
  active = i;
  clearHistory();
  const b = builds[i];
  for (const m of models) modelGroup.remove(m.mesh);
  for (const g of [...otherGroup.children]) { for (const c of [...g.children]) if (c.userData.isModel) g.remove(c); otherGroup.remove(g); }
  models.length = 0; selected.clear(); note = '';
  plates = (b.plates && b.plates.length ? b.plates : [{ models: b.models || [], print: null, sent: null }]).map((p) => ({ ...p, models: p.models.slice() }));
  curPlate = Math.min(b.plate || 0, plates.length - 1);
  for (const m of plates[curPlate].models) { delete m.mesh.userData.isModel; models.push(m); modelGroup.add(m.mesh); }
  plates[curPlate].models = null;
  for (const k of PRINTER_KEYS) if (b[k] != null) S[k] = b[k];
  if (!PRINTERS[S.printer]) S.printer = 'custom';
  pSel.value = S.printer;
  S.hollowMode = b.hollow || 'off'; $('hollowMode').value = S.hollowMode;
  for (const k of ['plateW', 'plateD', 'plateH', 'resX', 'resY']) $(k).value = S[{ plateW: 'w', plateD: 'd', plateH: 'h', resX: 'resX', resY: 'resY' }[k]];
  dead = JSON.parse(localStorage.getItem(deadKey()) || '[]');
  saveSettings(); buildPlate(); buildDead();
  if (b.cam) { camera.position.fromArray(b.cam.pos); controls.target.fromArray(b.cam.target); controls.update(); } else resetCamera();
  setBuildState({ ...(b.print || {}), ...(plates[curPlate].print || {}) });
  refreshExpo();
  colorize(); updateExportInfo(); renderTabs();
  Promise.all(models.map((m) => m.whenReady)).then(() => { if (builds[active] === b) validate(true); });
  localStorage.setItem('ta.activeBuild', b.id);
}
function switchBuild(i) {
  if (i === active || !builds[i]) return;
  if (deadMode) toggleDead();
  stashActive(); saveBuild(builds[active]);
  applyBuild(i);
}
// exposure test tab: shows the test cells on the plate; Slice rebuilds the test file
function refreshExpo() {
  for (const c of [...expoGroup.children]) { expoGroup.remove(c); disposeGroup(c); }
  const ex = builds[active]?.expo;
  if (!ex) return;
  try { expoGroup.add(buildExpoPreview(ex, { w: S.w, d: S.d }, currentResin(), dead)); note = ''; }
  catch (e) { note = e.message; }
  updateStatus();
}
function newExpoBuild(params) {
  stashActive(); saveBuild(builds[active]);
  const ts = [...params.times].sort((a, b) => a - b);
  const b = { id: crypto.randomUUID(), name: `Exposure test ${ts[0]}–${ts[ts.length - 1]} s`, models: [], expo: params, print: { resinIdx: getBuildState().resinIdx } };
  for (const k of PRINTER_KEYS) b[k] = S[k];
  builds.push(b);
  applyBuild(builds.length - 1);
  saveBuild(b); saveOrder();
}
// Calibrate → choose the test
$('btnCalib').onclick = async () => {
  const k = await askChoice('Calibration test', 'Pick a test. It opens in a new build tab, so your current plate stays as it is.', [
    { key: 'resin', title: 'Resin exposure test', text: 'Small cells with different exposure times, to find the right exposure for a resin.' },
    { key: 'accuracy', title: 'Accuracy test', text: 'Five 10 mm cubes, in the four corners and the centre. Measure them to check size and plate-wide precision.' },
  ]);
  if (k === 'resin') $('btnExpo').click();
  else if (k === 'accuracy') accuracyTest();
};
// Accuracy test: five 10 x 10 x 10 mm cubes, four near the corners and one in the centre
function cubePos(s) {
  const v = [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const out = [];
  for (const t of f) for (const i of t) out.push(v[i][0] - s / 2, v[i][1] - s / 2, v[i][2]);
  return new Float32Array(out);
}
async function accuracyTest() {
  newBuild();
  const b = builds[active];
  b.name = 'Accuracy test'; renderTabs(); saveBuildSoon();
  const s = 10, ex = S.w / 2 - 15 - s / 2, ey = S.d / 2 - 15 - s / 2;
  const spots = [['back left', -ex, ey], ['back right', ex, ey], ['centre', 0, 0], ['front left', -ex, -ey], ['front right', ex, -ey]];
  await Promise.all(spots.map(([n, x, y]) => addModel(`Accuracy cube 10 mm – ${n}`, cubePos(s), { x, y })));
  scheduleValidate(); saveBuildSoon(); updateToolBadges();
  note = 'Accuracy test: 5 cubes, 10 x 10 x 10 mm. Slice and print, then measure each cube with calipers (X, Y and height). The corners show if the plate prints true all the way across.';
  updateStatus();
}
function newBuild() {
  stashActive(); saveBuild(builds[active]);
  const n = builds.reduce((mx, b) => Math.max(mx, +(/^Build (\d+)$/.exec(b.name) || [0, 0])[1]), 0) + 1;
  const b = { id: crypto.randomUUID(), name: `Build ${n}`, models: [], print: { resinIdx: getBuildState().resinIdx } };
  for (const k of PRINTER_KEYS) b[k] = S[k];
  builds.push(b);
  applyBuild(builds.length - 1);
  saveBuild(b); saveOrder();
}
async function closeBuild(i) {
  const b = builds[i];
  const list = i === active ? models : b.models;
  if (list.length && !(await askConfirm(`Its ${list.length} model(s) will be removed.`, { title: `Close "${b.name}"?`, ok: 'Close tab', danger: true }))) return;
  if (i === active) stashActive();
  for (const m of b.models) { m.mesh.geometry.dispose(); m.mesh.material.dispose(); if (m.supMesh) m.supMesh.geometry.dispose(); fire({ type: 'remove', id: m.id }); store.delGeom(m.uid); if (i === active) modelGroup.remove(m.mesh); }
  b.models = [];
  store.delBuild(b.id);
  builds.splice(i, 1);
  if (!builds.length) {
    const nb = { id: crypto.randomUUID(), name: 'Build 1', models: [], print: { resinIdx: getBuildState().resinIdx } };
    for (const k of PRINTER_KEYS) nb[k] = S[k];
    builds.push(nb); saveBuild(nb);
  }
  if (i === active) { models.length = 0; applyBuild(Math.min(i, builds.length - 1)); }
  else { if (i < active) active--; renderTabs(); }
  saveOrder();
}
async function renameBuild(i) {
  const b = builds[i];
  const n = ((await askText('Build name', b.name)) || '').trim();
  if (n) { b.name = n; renderTabs(); saveBuild(b); }
}
function renderTabs() {
  const el = $('tabList');
  el.innerHTML = '';
  builds.forEach((b, i) => {
    const on = i === active;
    const cnt = b.expo ? `${b.expo.times.length} cells` : on ? plates.reduce((s, p, k) => s + plateModels(k).length, 0) : b.models.length;
    const pk = on ? S.printer : b.printer;
    const pr = (PRINTERS[pk] || PRINTERS.custom).name.replace(/^Phrozen Sonic /, '');
    const rn = resinName(on ? getBuildState().resinIdx : b.print?.resinIdx ?? 0);
    const t = document.createElement('div');
    t.className = 'tab' + (on ? ' on' : '');
    t.title = `${b.name}\n${pr}\n${rn}\n${cnt} model(s)\nDouble-click to rename`;
    t.innerHTML = `<span class="tn"></span><span class="tsub">${cnt} · ${pr}</span><span class="tx" title="Close build">✕</span>`;
    t.querySelector('.tn').textContent = b.name;
    t.onclick = (e) => { if (e.target.classList.contains('tx')) closeBuild(i); else switchBuild(i); };
    t.ondblclick = (e) => { if (!e.target.classList.contains('tx')) renameBuild(i); };
    el.appendChild(t);
  });
}
// ---- persistence ----
function buildRecord(b) {
  const on = b === builds[active];
  const list = on ? models : b.models;
  const rec = { id: b.id, name: b.name, resinName: resinName(on ? getBuildState().resinIdx : b.print?.resinIdx ?? 0) };
  for (const k of PRINTER_KEYS) rec[k] = on ? S[k] : b[k];
  if (b.expo) rec.expo = b.expo;
  rec.hollow = (on ? S.hollowMode : b.hollow) || 'off';
  const pl = on ? plates : b.plates || [{ models: b.models || [] }];
  rec.plates = pl.map((p) => ({ sent: p.sent || null, locked: !!p.locked }));
  rec.plate = on ? curPlate : b.plate || 0;
  const plateOf = new Map();
  pl.forEach((p, i) => (on && i === curPlate ? models : p.models || []).forEach((m) => plateOf.set(m, i)));
  rec.models = [...plateOf.keys()].map((m) => ({ plate: plateOf.get(m), uid: m.uid, name: m.name, x: m.mesh.position.x, y: m.mesh.position.y, angle: m.mesh.rotation.z, cut: m.cut || 0, lift: m.lift || 0, sup: m.sup || null, supScale: m.supScale || 1, holes: m.holes || null, hollowIn: !!m.hollowIn }));
  return rec;
}
function saveBuild(b) { if (b) store.putBuild(buildRecord(b)).catch((e) => console.warn('save build', e)); }
function saveOrder() { localStorage.setItem('ta.buildOrder', JSON.stringify(builds.map((b) => b.id))); }
let saveTimer = 0;
function saveBuildSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveBuild(builds[active]); renderTabs(); }, 800); }

// Every start is a fresh, empty plate: builds from the last session are thrown away.
// Printer, resin profiles, dead zones and other settings are kept (they live in localStorage).
async function startFresh() {
  await store.clearAll();
  localStorage.removeItem('ta.buildOrder');
  localStorage.removeItem('ta.activeBuild');
  return restoreBuilds();
}
// a build tab (without its models yet) and a model, from their saved records
function buildFrom(r) {
  const b = { id: r.id, name: r.name, hollow: r.hollow || 'off', models: [], expo: r.expo, print: { resinIdx: resinIndexFor(r.resinName, r.printer) } };
  for (const k of PRINTER_KEYS) b[k] = r[k];
  b.plates = (r.plates && r.plates.length ? r.plates : [{}]).map((p) => ({ models: [], print: null, sent: p.sent || null, locked: !!p.locked }));
  b.plate = Math.min(r.plate || 0, b.plates.length - 1);
  return b;
}
const modelFrom = (mr, pos, uid) => createModel(mr.name, pos, { x: mr.x, y: mr.y, angle: mr.angle, cut: mr.cut, lift: mr.lift, sup: mr.sup, supScale: mr.supScale, holes: mr.holes, hollowIn: mr.hollowIn }, uid);
async function restoreBuilds() {
  const order = JSON.parse(localStorage.getItem('ta.buildOrder') || '[]');
  const recs = (await store.getBuilds().catch(() => [])).filter((r) => r && r.id);
  recs.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9));
  for (const r of recs) {
    const b = buildFrom(r);
    for (const mr of r.models || []) {
      const g = await store.getGeom(mr.uid).catch(() => null);
      if (!g) continue;
      (b.plates[mr.plate || 0] || b.plates[0]).models.push(modelFrom(mr, g.pos, mr.uid));
    }
    b.models = b.plates.flatMap((p) => p.models);
    builds.push(b);
  }
  if (!builds.length) {
    const b = { id: crypto.randomUUID(), name: 'Build 1', models: [], print: { resinIdx: getBuildState().resinIdx } };
    for (const k of PRINTER_KEYS) b[k] = S[k];
    builds.push(b);
  }
  const want = builds.findIndex((b) => b.id === localStorage.getItem('ta.activeBuild'));
  applyBuild(want >= 0 ? want : 0);
  saveOrder();
}
// ---- backup: every build in one .zip, the models as STL files under their own names ----
const BACKUP_INFO = 'archnest-backup.json';
async function saveBackup() {
  if (busy) return;
  stashActive();
  const files = [], recs = [], taken = new Set();
  const safe = (t) => t.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().replace(/\.+$/, '') || '_';
  const free = (path, ext) => { let p = path + ext; for (let k = 2; taken.has(p.toLowerCase()); k++) p = `${path} (${k})${ext}`; taken.add(p.toLowerCase()); return p; };
  for (const b of builds) {
    if (!b.models.length) continue;
    const rec = buildRecord(b), byUid = new Map(b.models.map((m) => [m.uid, m])), dir = free(safe(b.name), '');
    for (const mr of rec.models) {
      const m = byUid.get(mr.uid);
      mr.file = free(`${dir}/${rec.plates.length > 1 ? `Plate ${mr.plate + 1}/` : ''}${safe(m.name)}`, '.stl');
      files.push({ name: mr.file, data: () => buildBinarySTL([{ pos: m.pos, matrix: new THREE.Matrix4() }], 'ArchNest') });
    }
    recs.push(rec);
  }
  if (!files.length) { showAlert('No models to back up.'); return; }
  files.unshift({ name: BACKUP_INFO, data: new TextEncoder().encode(JSON.stringify({ archnest: __APP_VERSION__, builds: recs }, null, 1)) }); // eslint-disable-line no-undef
  try {
    let k = 0;
    const blob = await writeZip(files, () => { busy = `Backup: file ${++k} of ${files.length}…`; updateStatus(); });
    const d = new Date(), p2 = (x) => String(x).padStart(2, '0'), a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ArchNest backup ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}${p2(d.getMinutes())}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    note = `Backup made: ${files.length - 1} STL files from ${recs.length} build${recs.length > 1 ? 's' : ''}.`;
  } catch (e) { showAlert(`The backup could not be made: ${e.message}`); }
  finally { busy = ''; updateStatus(); }
}
// open a backup: its builds come back as new tabs, with every model where it was
async function openBackup(entries) {
  const info = JSON.parse(new TextDecoder().decode(entries.find((e) => e.path === BACKUP_INFO).data));
  const byPath = new Map(entries.map((e) => [e.path, e.data]));
  stashActive(); saveBuild(builds[active]);
  const used = new Set(builds.flatMap((b) => b.models.map((m) => m.uid))), empty = !builds[active].models.length && !builds[active].expo ? builds[active] : null;
  let n = 0, missing = 0, first = -1;
  for (const r of info.builds || []) {
    const b = buildFrom({ ...r, id: crypto.randomUUID() });
    for (const mr of r.models || []) {
      const data = byPath.get(mr.file);
      if (!data) { missing++; continue; }
      busy = `Opening backup: ${mr.name}`; updateStatus();
      await new Promise((ok) => setTimeout(ok, 0));
      const m = modelFrom(mr, parseSTL(data), used.has(mr.uid) ? undefined : mr.uid);
      used.add(m.uid); store.putGeom(m.uid, m.name, m.pos);
      (b.plates[mr.plate || 0] || b.plates[0]).models.push(m); n++;
    }
    b.models = b.plates.flatMap((p) => p.models);
    builds.push(b); saveBuild(b);
    if (first < 0) first = builds.length - 1;
  }
  busy = '';
  if (first < 0) { showAlert('This backup is empty.'); return; }
  applyBuild(first);
  if (empty) await closeBuild(builds.indexOf(empty)); // the empty tab it was opened in
  saveOrder();
  note = `Backup opened: ${n} model${n === 1 ? '' : 's'}.${missing ? ` ${missing} STL file(s) are missing from the zip.` : ''}`;
  updateStatus();
}
$('btnBackup').onclick = saveBackup;
$('btnBackupOpen').onclick = () => $('backupFile').click();
$('backupFile').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
$('btnNewTab').onclick = newBuild;

initPrint({
  addPrinter,
  printerKey: () => S.printer,
  printerKeys: () => Object.keys(PRINTERS),
  printerName: (k) => (PRINTERS[k] || {}).name || k,
  printerRes: (k) => { const p = PRINTERS[k]; return p ? `${p.resX}x${p.resY}` : ''; },
  selectPrinter,
  renderer, scene, camera,
  plateRef: () => plates[curPlate],
  markSent,
  machine: () => ({ name: PRINTERS[S.printer].name, w: S.w, d: S.d, h: S.h || 235, resX: Math.round(S.resX), resY: Math.round(S.resY) }),
  meshes: () => exportable().flatMap((m) => (m.supMesh ? [m.mesh, m.supMesh] : [m.mesh])),
  hollow: () => ({ mode: S.hollowMode, wall: S.hollowWall, holeD: S.holeD }),
  holes: () => exportable().flatMap((m) => {
    if (!m.holes || !m.holes.length || (S.hollowMode === 'off' && !m.hollowIn)) return [];
    m.mesh.updateWorldMatrix(true, false);
    const a = m.mesh.rotation.z, c = Math.cos(a), s = Math.sin(a);
    return m.holes.map((h) => {
      const p = m.mesh.localToWorld(new THREE.Vector3(h.x, h.y, h.z));
      return { x: p.x, y: p.y, z: p.z, nx: h.nx * c - h.ny * s, ny: h.nx * s + h.ny * c, r: h.r, lift: h.lift || 0, half: !!h.half, len: holeLen(m, h), out: 1.5 };
    });
  }),
  names: () => exportable().map((m) => m.name),
  hasBad: () => exportable().some((m) => m.bad),
  dead: () => dead,
  changed: () => { refreshExpo(); saveBuildSoon(); },
  expo: () => builds[active]?.expo || null,
  newExpoBuild,
  sliced: () => layerSetup(),
  summary: () => {
    const list = exportable();
    return { count: list.length, bad: list.filter((m) => m.bad).length, volumeMl: list.reduce((s, m) => s + (m.vol || 0), 0), maxH: list.reduce((h, m) => Math.max(h, (m.h || 0) - (m.cut || 0) + liftOf(m)), 0) };
  },
});
startFresh();

// test hook
window.__ta = { saveBackup, toggleLock, baseInfo, squeezeAll, get plates() { return plates; }, get curPlate() { return curPlate; }, markSent, switchPlate, models, addFiles, addAutoHoles, setHoleMode, getHoles: () => models.map((m) => m.holes), arrange, get dead() { return dead; }, S, getLast, builds, switchBuild, newBuild, renderer, camera, controls, selected, colorize, frame: () => { stepCamAnim(); controls.update(); } };

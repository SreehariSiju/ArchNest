// Smart supports: find what needs support by slicing the model into thin layers (on the GPU) and
// comparing each layer with the one below it, the way resin slicers check for islands.
//   island   = a part of a layer that touches nothing below it (would print in mid-air)
//   overhang = the part of a layer that sticks out further than the overhang angle allows
// Each needs supports: islands always (even tiny ones), overhangs with touchpoints spread out by
// the density setting (outline first, then the inside). The first layer of a lifted model (its
// base, or a cut face) is one big overhang, so it gets the same even coverage.
// Points come back in the same format as autoSupportPoints (model coordinates, with normals).
import * as THREE from 'three';
import { tipBase, liftFor } from './supports.js';

const chan = new MessageChannel();
const waiting = [];
chan.port1.onmessage = () => { const r = waiting.shift(); if (r) r(); };
const yieldUI = () => new Promise((r) => { waiting.push(r); chan.port2.postMessage(0); });

// vertical ray queries against the model's triangles (1 mm grid)
function rayGrid(pos) {
  const G = 1.0, tg = new Map();
  for (let t = 0; t < pos.length / 9; t++) {
    const i = t * 9;
    const x0 = Math.floor(Math.min(pos[i], pos[i + 3], pos[i + 6]) / G), x1 = Math.floor(Math.max(pos[i], pos[i + 3], pos[i + 6]) / G);
    const y0 = Math.floor(Math.min(pos[i + 1], pos[i + 4], pos[i + 7]) / G), y1 = Math.floor(Math.max(pos[i + 1], pos[i + 4], pos[i + 7]) / G);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = x * 100003 + y; let l = tg.get(k); if (!l) tg.set(k, (l = [])); l.push(t); }
  }
  // fn(z, tri) for each triangle above or below (x, y)
  const hitsAt = (x, y, fn) => {
    for (const t of tg.get(Math.floor(x / G) * 100003 + Math.floor(y / G)) || []) {
      const i = t * 9, ax = pos[i], ay = pos[i + 1];
      const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, vx = pos[i + 6] - ax, vy = pos[i + 7] - ay;
      const det = ux * vy - uy * vx; if (Math.abs(det) < 1e-12) continue;
      const px = x - ax, py = y - ay, b1 = (px * vy - py * vx) / det, b2 = (ux * py - uy * px) / det;
      if (b1 < -1e-6 || b2 < -1e-6 || b1 + b2 > 1 + 1e-6) continue;
      fn(pos[i + 2] + b1 * (pos[i + 5] - pos[i + 2]) + b2 * (pos[i + 8] - pos[i + 2]), t);
    }
  };
  return hitsAt;
}
function triNormal(pos, t) {
  const i = t * 9;
  const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
  const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

// Render the model's cross-sections from z0 upward, every dz, at `cell` mm per pixel.
// onLayer(i, z, mask, {W, H, cell, x0, yTop}) gets a Uint8Array W*H (row 0 = back / +Y), 1 = solid.
async function forEachLayer(renderer, pos, cell, dz, z0, onLayer, onProgress) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) { minX = Math.min(minX, pos[i]); maxX = Math.max(maxX, pos[i]); minY = Math.min(minY, pos[i + 1]); maxY = Math.max(maxY, pos[i + 1]); maxZ = Math.max(maxZ, pos[i + 2]); }
  const gl = renderer.getContext();
  const maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), 4096);
  cell = Math.max(cell, (maxX - minX + 1) / maxSize, (maxY - minY + 1) / maxSize);
  const W = Math.ceil((maxX - minX) / cell) + 4, H = Math.ceil((maxY - minY) / cell) + 4;
  const x0 = minX - 2 * cell, yTop = maxY + 2 * cell;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const common = { colorWrite: false, depthTest: false, depthWrite: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, clippingPlanes: [clip] };
  const back = new THREE.MeshBasicMaterial({ ...common, side: THREE.BackSide, stencilZPass: THREE.IncrementWrapStencilOp, stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp });
  const front = new THREE.MeshBasicMaterial({ ...common, side: THREE.FrontSide, stencilZPass: THREE.DecrementWrapStencilOp, stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geo, back), new THREE.Mesh(geo, front));
  for (const c of scene.children) c.frustumCulled = false;
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
    color: 0xffffff, depthTest: false, depthWrite: false, stencilWrite: true, stencilWriteMask: 0,
    stencilFunc: THREE.NotEqualStencilFunc, stencilRef: 0, stencilFuncMask: 0xff,
  }));
  fill.frustumCulled = false;
  const fillScene = new THREE.Scene(); fillScene.add(fill);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  const cam = new THREE.OrthographicCamera(x0, x0 + W * cell, yTop, yTop - H * cell, 0.1, 4000);
  cam.position.set(0, 0, 2000); cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0);
  cam.left = x0; cam.right = x0 + W * cell; cam.top = yTop; cam.bottom = yTop - H * cell; cam.updateProjectionMatrix();
  const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: true, stencilBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const buf = new Uint8Array(W * H * 4), mask = new Uint8Array(W * H);
  const info = { W, H, cell, x0, yTop };

  const oldAuto = renderer.autoClear, oldClip = renderer.localClippingEnabled;
  const oldClear = renderer.getClearColor(new THREE.Color()), oldAlpha = renderer.getClearAlpha();
  const oldRT = renderer.getRenderTarget(), oldPR = renderer.getPixelRatio();
  renderer.autoClear = false; renderer.localClippingEnabled = true; renderer.setClearColor(0x000000, 1); renderer.setPixelRatio(1);
  const n = Math.max(1, Math.ceil((maxZ - z0) / dz));
  try {
    for (let i = 0; i < n; i++) {
      const z = z0 + (i + 0.5) * dz;
      clip.constant = z;
      renderer.setRenderTarget(rt);
      renderer.setViewport(0, 0, W, H);
      renderer.state.buffers.color.setMask(true); renderer.state.buffers.depth.setMask(true); renderer.state.buffers.stencil.setMask(0xff);
      renderer.clear(true, true, true);
      renderer.render(scene, cam);
      renderer.render(fillScene, quadCam);
      renderer.readRenderTargetPixels(rt, 0, 0, W, H, buf);
      for (let y = 0; y < H; y++) { const src = (H - 1 - y) * W * 4, o = y * W; for (let x = 0; x < W; x++) mask[o + x] = buf[src + x * 4] > 127 ? 1 : 0; }
      onLayer(i, z, mask, info);
      if (onProgress) onProgress(i + 1, n);
      if (i % 4 === 3) await yieldUI();
    }
  } finally {
    renderer.autoClear = oldAuto; renderer.localClippingEnabled = oldClip;
    renderer.setClearColor(oldClear, oldAlpha); renderer.setRenderTarget(oldRT); renderer.setPixelRatio(oldPR);
    rt.dispose(); back.dispose(); front.dispose(); geo.dispose(); fill.geometry.dispose(); fill.material.dispose();
  }
  return info;
}

// "any solid within r cells" (square window), separable with prefix sums
function dilate(src, W, H, r, out, tmp) {
  for (let y = 0; y < H; y++) {
    const o = y * W; let s = 0;
    const pre = tmp; // prefix of this row
    for (let x = 0; x < W; x++) { s += src[o + x]; pre[x] = s; }
    for (let x = 0; x < W; x++) { const a = x - r - 1, b = Math.min(W - 1, x + r); out[o + x] = pre[b] - (a >= 0 ? pre[a] : 0) > 0 ? 1 : 0; }
  }
  const col = new Int32Array(H);
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = 0; y < H; y++) { s += out[y * W + x]; col[y] = s; }
    for (let y = 0; y < H; y++) { const a = y - r - 1, b = Math.min(H - 1, y + r); tmp[y] = col[b] - (a >= 0 ? col[a] : 0) > 0 ? 1 : 0; }
    for (let y = 0; y < H; y++) out[y * W + x] = tmp[y];
  }
}
// distance (in cells, chessboard) from each solid cell to the nearest empty cell
function distance(M, W, H, d) {
  const BIG = 1 << 20;
  for (let i = 0; i < W * H; i++) d[i] = M[i] ? BIG : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) continue;
    let m = d[i];
    if (x > 0) m = Math.min(m, d[i - 1] + 1); else m = 1;
    if (y > 0) { m = Math.min(m, d[i - W] + 1); if (x > 0) m = Math.min(m, d[i - W - 1] + 1); if (x < W - 1) m = Math.min(m, d[i - W + 1] + 1); } else m = 1;
    d[i] = m;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; if (!d[i]) continue;
    let m = d[i];
    if (x < W - 1) m = Math.min(m, d[i + 1] + 1); else m = 1;
    if (y < H - 1) { m = Math.min(m, d[i + W] + 1); if (x < W - 1) m = Math.min(m, d[i + W + 1] + 1); if (x > 0) m = Math.min(m, d[i + W - 1] + 1); } else m = 1;
    d[i] = m;
  }
}

export async function smartSupportPoints(renderer, pos, o, cut = 0, onProgress) {
  const cellMM = 0.1, dz = 0.1, s = o.spacing;
  const zStart = cut > 0 ? cut : 0;
  const hitsAt = rayGrid(pos);
  const zOk = (z) => !(cut > 0) || z >= cut + 0.05;
  // how far a layer may stick out past the one below without support (overhang angle from horizontal)
  const tanA = Math.tan((Math.max(5, Math.min(85, o.angle)) * Math.PI) / 180);
  let prev = null, held, tmp, dist, lab, stack;
  const placed = new Map(), pts = [];
  const stats = { islands: 0, overhangPts: 0, islandPts: 0, maxArea: 0, layers: 0 };
  const gkey = (x, y, z) => `${Math.floor(x / s)},${Math.floor(y / s)},${Math.floor(z / s)}`;
  const free = (x, y, z, r) => {
    const gx = Math.floor(x / s), gy = Math.floor(y / s), gz = Math.floor(z / s);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const l = placed.get(`${gx + a},${gy + b},${gz + c}`);
      if (l) for (const p of l) if ((p.x - x) ** 2 + (p.y - y) ** 2 + (p.z - z) ** 2 < r * r) return false;
    }
    return true;
  };
  // put a touchpoint on the surface under layer z at (x, y)
  const place = (x, y, z, r, first) => {
    if (!free(x, y, z, r)) return false;
    let best = null, bt = -1;
    hitsAt(x, y, (zh, t) => { if (zh <= z + 0.02 && zh >= z - dz * 3 && zOk(zh) && (best === null || zh > best)) { best = zh; bt = t; } });
    let P;
    if (best === null) P = { x, y, z: first && cut > 0 ? cut : z - dz / 2, nx: 0, ny: 0, nz: -1 };
    else { const n = triNormal(pos, bt); P = n[2] < 0 ? { x, y, z: best, nx: n[0], ny: n[1], nz: n[2] } : { x, y, z: best, nx: 0, ny: 0, nz: -1 }; }
    for (const k of ['nx', 'ny', 'nz']) P[k] = +P[k].toFixed(3);
    const key = gkey(x, y, P.z);
    (placed.get(key) || placed.set(key, []).get(key)).push(P);
    pts.push(P);
    return true;
  };

  await forEachLayer(renderer, pos, cellMM, dz, zStart, (i, z, M, gridInfo) => {
    const { W, H } = gridInfo;
    if (!held) { held = new Uint8Array(W * H); tmp = new Int32Array(Math.max(W, H)); dist = new Int32Array(W * H); lab = new Int32Array(W * H); stack = new Int32Array(W * H); }
    const cell = gridInfo.cell, toX = (px) => gridInfo.x0 + (px + 0.5) * cell, toY = (py) => gridInfo.yTop - (py + 0.5) * cell;
    let area = 0; for (let k = 0; k < M.length; k++) area += M[k];
    stats.maxArea = Math.max(stats.maxArea, area * cell * cell);
    stats.layers++;
    const first = !prev;
    if (!area) { prev = prev || new Uint8Array(W * H); prev.fill(0); return; }
    const kOver = Math.max(1, Math.round(dz / tanA / cell));
    if (prev) dilate(prev, W, H, kOver, held, tmp); else held.fill(0);
    // base of a model sitting on the plate needs nothing
    if (first && !o.lifted && !(cut > 0)) { prev = M.slice(); return; }
    distance(M, W, H, dist);
    lab.fill(0);
    let nl = 0;
    for (let s0 = 0; s0 < M.length; s0++) {
      if (!M[s0] || lab[s0]) continue;
      // component of the layer
      nl++; let sp = 0, n = 0, touches = false;
      stack[sp++] = s0; lab[s0] = nl;
      const comp = [];
      while (sp) {
        const q = stack[--sp]; comp.push(q); n++;
        if (held[q]) touches = true;
        const x = q % W, y = (q / W) | 0;
        if (x > 0 && M[q - 1] && !lab[q - 1]) { lab[q - 1] = nl; stack[sp++] = q - 1; }
        if (x < W - 1 && M[q + 1] && !lab[q + 1]) { lab[q + 1] = nl; stack[sp++] = q + 1; }
        if (y > 0 && M[q - W] && !lab[q - W]) { lab[q - W] = nl; stack[sp++] = q - W; }
        if (y < H - 1 && M[q + W] && !lab[q + W]) { lab[q + W] = nl; stack[sp++] = q + W; }
      }
      const island = !touches;
      const U = island ? comp : comp.filter((q) => !held[q]);
      if (!island && U.length < 6) continue; // rasterisation noise along walls
      if (island) stats.islands++;
      // outline ring sits ~0.4 mm in from the edge (centred on thin strips), then the inside
      let maxd = 0, deep = U[0];
      for (const q of U) if (dist[q] > maxd) { maxd = dist[q]; deep = q; }
      const ring = Math.min(4, Math.max(1, Math.ceil(maxd / 2)));
      let c = 0;
      if (island) { if (place(toX(deep % W), toY((deep / W) | 0), z, s * 0.5, first)) c++; }
      for (const q of U) if (dist[q] === ring && place(toX(q % W), toY((q / W) | 0), z, s * 0.8, first)) c++;
      const step = Math.max(1, Math.round(s / cell / 4)); // inside: try a sparse lattice, not every pixel
      for (const q of U) { const x = q % W, y = (q / W) | 0; if (dist[q] > ring && x % step === 0 && y % step === 0 && place(toX(x), toY(y), z, s, first)) c++; }
      if (island && !c) { // tiny island right next to an existing point: still give it its own tip
        const P = { x: toX(deep % W), y: toY((deep / W) | 0), z: z - dz / 2, nx: 0, ny: 0, nz: -1 };
        pts.push(P); c++;
      }
      if (island) stats.islandPts += c; else stats.overhangPts += c;
    }
    prev = M.slice();
  }, onProgress);

  // what is under each touchpoint: plate, or the model (internal support)
  const pts2 = [];
  const plateZ = zStart - (o.lifted ? liftFor(o) : 0);
  for (const P of pts) {
    const [tx, ty, tz] = tipBase(P, o);
    if (tz <= plateZ + 0.3) continue;
    let zb = null;
    hitsAt(tx, ty, (zh) => { if (zh < tz - 0.05 && zOk(zh) && (zb === null || zh > zb)) zb = zh; });
    if (zb !== null && (!o.internal || tz - zb < o.minGap)) continue;
    P.zb = zb;
    pts2.push(P);
  }
  return { points: pts2, stats };
}

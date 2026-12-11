// GPU slicer: renders each layer's cross-section with a stencil winding count, packs 32 pixels
// per texel on the GPU (32x less to read back), and RLE-encodes it straight into CTB layer data.
// Only the area covered by the models is rendered; the rest of the LCD is known to be dark.
// Image convention: column 0 = plate left (-X), row 0 = plate back (+Y), seen from above.
//
// Hollowing: a coarse (~0.1 mm) copy of every layer is rendered a few layers ahead. A cell is
// cavity when the model is solid for `wall` mm above it (and below it, unless the base is open)
// and for `wall` mm around it. The cavity grid is applied on the GPU while packing.
import * as THREE from 'three';
import { RleEncoder } from './ctb.js';
import { offsetOuter } from './offset.js';

// yield to the UI without setTimeout: timers are throttled to 1/s when the window is hidden or
// minimised, which would make slicing crawl
const chan = new MessageChannel();
const waiting = [];
chan.port1.onmessage = () => { const r = waiting.shift(); if (r) r(); };
const yieldUI = () => new Promise((r) => { waiting.push(r); chan.port2.postMessage(0); });

// packs 32 horizontal mask texels into one RGBA8 texel: bit k of the 32-bit word = pixel k
// pixels inside the cavity grid are cleared (hollowing)
const packMaterial = () => new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3,
  uniforms: { src: { value: null }, width: { value: 0 }, cav: { value: null }, useCav: { value: 0 }, off: { value: new THREE.Vector2() }, th: { value: 0 }, cell: { value: new THREE.Vector2(1, 1) } },
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    precision highp float; precision highp int;
    uniform sampler2D src; uniform int width;
    uniform sampler2D cav; uniform int useCav; uniform vec2 off; uniform int th; uniform vec2 cell;
    out vec4 outColor;
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      int x0 = p.x * 32;
      int row = int(off.y) + (th - 1 - p.y);
      int cy = row / int(cell.y);
      vec4 o = vec4(0.0);
      for (int b = 0; b < 4; b++) {
        int v = 0;
        for (int k = 0; k < 8; k++) {
          int x = x0 + b * 8 + k;
          if (x < width && texelFetch(src, ivec2(x, p.y), 0).r > 0.5) {
            if (useCav == 1 && texelFetch(cav, ivec2((int(off.x) + x) / int(cell.x), cy), 0).r > 0.0) continue; // cavity bytes are 0/1 (1/255 once normalised)
            v |= (1 << k);
          }
        }
        o[b] = float(v) / 255.0;
      }
      outColor = o;
    }`,
  depthTest: false, depthWrite: false,
});

// binary erosion by a square of half-width r cells (in place on a Uint8Array w*h)
function erode(a, w, h, r, tmp) {
  if (r <= 0) return;
  for (let y = 0; y < h; y++) { // rows
    const o = y * w;
    let run = 0;
    for (let x = 0; x < w; x++) { run = a[o + x] ? run + 1 : 0; tmp[o + x] = run; }
    run = 0;
    for (let x = w - 1; x >= 0; x--) { run = a[o + x] ? run + 1 : 0; a[o + x] = tmp[o + x] > r && run > r ? 1 : 0; }
  }
  for (let x = 0; x < w; x++) { // columns
    let run = 0;
    for (let y = 0; y < h; y++) { const i = y * w + x; run = a[i] ? run + 1 : 0; tmp[i] = run; }
    run = 0;
    for (let y = h - 1; y >= 0; y--) { const i = y * w + x; run = a[i] ? run + 1 : 0; a[i] = tmp[i] > r && run > r ? 1 : 0; }
  }
}

// pick drain holes: for each separate cavity region, the two cells farthest apart
function pickHoles(U, w, h, maxHoles = 64) {
  const seen = new Uint8Array(w * h), out = [];
  const q = new Int32Array(w * h);
  for (let s = 0; s < w * h && out.length < maxHoles; s++) {
    if (!U[s] || seen[s]) continue;
    let n = 0; q[n++] = s; seen[s] = 1;
    for (let k = 0; k < n; k++) {
      const i = q[k], x = i % w, y = (i / w) | 0;
      if (x > 0 && U[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; q[n++] = i - 1; }
      if (x < w - 1 && U[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; q[n++] = i + 1; }
      if (y > 0 && U[i - w] && !seen[i - w]) { seen[i - w] = 1; q[n++] = i - w; }
      if (y < h - 1 && U[i + w] && !seen[i + w]) { seen[i + w] = 1; q[n++] = i + w; }
    }
    if (n < 20) continue; // tiny pockets of the projection: not worth a hole
    const far = (from) => { const fx = from % w, fy = (from / w) | 0; let best = from, bd = -1; for (let k = 0; k < n; k++) { const i = q[k], d = (i % w - fx) ** 2 + (((i / w) | 0) - fy) ** 2; if (d > bd) { bd = d; best = i; } } return [best, bd]; };
    const [b] = far(q[0]);
    const [c, dc] = far(b);
    out.push(b);
    if (dc > 100 && out.length < maxHoles) out.push(c); // a second hole if the region is long (> 10 cells)
  }
  return out.map((i) => ({ x: i % w, y: (i / w) | 0 }));
}

export async function sliceModels(renderer, meshes, cfg, onProgress, isCancelled) {
  const { resX, resY, bedX, bedY, layerHeight } = cfg;
  const hollow = cfg.hollow && cfg.hollow.mode && cfg.hollow.mode !== 'off' ? cfg.hollow : null;
  const px = bedX / resX, py = bedY / resY;
  const gl = renderer.getContext();

  // scene of stencil-only meshes + XY bounds of everything to slice
  const clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  const common = { colorWrite: false, depthTest: false, depthWrite: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, clippingPlanes: [clip] };
  const back = new THREE.MeshBasicMaterial({ ...common, side: THREE.BackSide, stencilZPass: THREE.IncrementWrapStencilOp, stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp });
  const front = new THREE.MeshBasicMaterial({ ...common, side: THREE.FrontSide, stencilZPass: THREE.DecrementWrapStencilOp, stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp });
  const scene = new THREE.Scene();
  const coarseScene = new THREE.Scene(); // models only (no supports), for hollowing
  const bounds = new THREE.Box3();
  const late = []; // meshes that only start above the plate (a cut model lifted on supports)
  for (const m of meshes) {
    m.updateWorldMatrix(true, false);
    const from = m.userData.sliceFrom || 0;
    const targets = hollow && !m.userData.support ? [scene, coarseScene] : [scene];
    for (const sc of targets) for (const mat of [back, front]) {
      const s = new THREE.Mesh(m.geometry, mat);
      s.matrixAutoUpdate = false; s.matrix.copy(m.matrixWorld); s.matrixWorld.copy(m.matrixWorld);
      if (from > 0) { s.userData.from = from; late.push(s); }
      sc.add(s);
    }
    bounds.union(new THREE.Box3().setFromBufferAttribute(m.geometry.attributes.position).applyMatrix4(m.matrixWorld));
  }
  const maxZ = Math.max(0, bounds.max.z);
  // outer boundary offset (resin setting) in pixels: + grows the outside of each layer, - shrinks it
  const offMm = Math.max(-2, Math.min(2, +cfg.outerOffset || 0));
  const kx = Math.round(offMm / px), ky = Math.round(offMm / py);
  const offset = kx !== 0 || ky !== 0;
  const mx = 2 + Math.max(0, kx), my = 2 + Math.max(0, ky);
  // pixel window covering the models (+2 px margin, more when growing), clamped to the LCD
  const c0 = Math.max(0, Math.floor((bounds.min.x + bedX / 2) / px) - mx), c1 = Math.min(resX, Math.ceil((bounds.max.x + bedX / 2) / px) + mx);
  const r0 = Math.max(0, Math.floor((bedY / 2 - bounds.max.y) / py) - my), r1 = Math.min(resY, Math.ceil((bedY / 2 - bounds.min.y) / py) + my);
  const winW = Math.max(0, c1 - c0), winH = Math.max(0, r1 - r0);

  const maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192);
  const tilesX = Math.max(1, Math.ceil(winW / maxSize));
  const tileW = Math.ceil(Math.ceil(winW / tilesX) / 32) * 32; // multiple of 32 for packing
  const tilesY = Math.max(1, Math.ceil(winH / Math.max(256, Math.floor((64 * 1024 * 1024) / 4 / tileW))));
  const tileH = Math.ceil(winH / tilesY) || 1;
  const packW = tileW / 32;

  const fill = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
    color: 0xffffff, depthTest: false, depthWrite: false, stencilWrite: true, stencilWriteMask: 0,
    stencilFunc: THREE.NotEqualStencilFunc, stencilRef: 0, stencilFuncMask: 0xff,
  }));
  fill.frustumCulled = false;
  const fillScene = new THREE.Scene(); fillScene.add(fill);
  // vent holes (side tunnels): their cross-section in a layer is a rectangle, drawn black over the fill
  const holes = (cfg.holes || []).filter((h) => h.r > 0);
  let holeScene = null, holeGeo = null;
  if (holes.length) {
    holeGeo = new THREE.BufferGeometry();
    holeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(holes.length * 18), 3));
    const hm = new THREE.Mesh(holeGeo, new THREE.MeshBasicMaterial({ color: 0x000000, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
    hm.frustumCulled = false;
    holeScene = new THREE.Scene(); holeScene.add(hm);
  }
  // width of a hole at height dz above its bottom: arch = straight sides up to `lift`, then a half circle
  const holeHalfW = (h, dz) => {
    const lift = h.lift || 0;
    if (dz < (h.half ? 0 : -h.r) || dz > lift + h.r) return 0;
    if (dz <= lift) return h.half || lift ? h.r : Math.sqrt(Math.max(0, h.r * h.r - dz * dz));
    const d = dz - lift;
    return Math.sqrt(Math.max(0, h.r * h.r - d * d));
  };
  const holeLayer = (zl) => {
    const a = holeGeo.attributes.position.array;
    let n = 0;
    for (const h of holes) {
      const hw = holeHalfW(h, zl - h.z);
      if (hw < 1e-3) continue;
      const ux = -h.ny * hw, uy = h.nx * hw;
      const ax = h.x + h.nx * h.out, ay = h.y + h.ny * h.out, bx = h.x - h.nx * h.len, by = h.y - h.ny * h.len;
      a.set([ax + ux, ay + uy, 0, ax - ux, ay - uy, 0, bx - ux, by - uy, 0, ax + ux, ay + uy, 0, bx - ux, by - uy, 0, bx + ux, by + uy, 0], n * 18);
      n++;
    }
    holeGeo.attributes.position.needsUpdate = true;
    holeGeo.setDrawRange(0, n * 6);
    return n;
  };
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  const pack = packMaterial();
  const packQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pack);
  packQuad.frustumCulled = false;
  const packScene = new THREE.Scene(); packScene.add(packQuad);

  const rtOpts = { depthBuffer: true, stencilBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const rt = new THREE.WebGLRenderTarget(tileW, tileH, rtOpts);
  const prt = new THREE.WebGLRenderTarget(packW, tileH, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  pack.uniforms.src.value = rt.texture;
  const cam = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 4000);
  cam.up.set(0, 1, 0); cam.position.set(0, 0, 2000); cam.lookAt(0, 0, 0);

  const bufs = [], words = [];
  for (let t = 0; t < tilesX; t++) { const b = new Uint8Array(packW * tileH * 4); bufs.push(b); words.push(new Uint32Array(b.buffer)); }

  // ---- hollowing state (coarse grid aligned to the pixel window) ----
  let H = null;
  if (hollow) {
    const f = Math.max(1, Math.round(0.1 / px)), g = Math.max(1, Math.round(0.1 / py));
    const cw = Math.max(1, Math.ceil(winW / f)), ch = Math.max(1, Math.ceil(winH / g));
    const cpw = Math.ceil(cw / 32);
    const k = Math.max(1, Math.ceil(hollow.wall / layerHeight)); // wall in layers
    const R = Math.max(1, Math.ceil(hollow.wall / (f * px)));   // wall in coarse cells
    H = {
      f, g, cw, ch, cpw, k, R,
      rt: new THREE.WebGLRenderTarget(cpw * 32, ch, rtOpts),
      prt: new THREE.WebGLRenderTarget(cpw, ch, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }),
      buf: new Uint8Array(cpw * ch * 4),
      mask: new Uint8Array(cw * ch), run: new Uint16Array(cw * ch),
      cav: new Uint8Array(cw * ch), cav2: new Uint8Array(cw * ch), tmp: new Uint16Array(cw * ch),
      hole: null, holes: [],
    };
    H.tex = new THREE.DataTexture(H.cav, cw, ch, THREE.RedFormat, THREE.UnsignedByteType);
    H.tex.minFilter = H.tex.magFilter = THREE.NearestFilter;
    H.tex.unpackAlignment = 1;
    H.tex.needsUpdate = true;
  }
  pack.uniforms.cav.value = H ? H.tex : null;
  pack.uniforms.cell.value.set(H ? H.f : 1, H ? H.g : 1);

  const oldAuto = renderer.autoClear, oldClip = renderer.localClippingEnabled;
  const oldClear = renderer.getClearColor(new THREE.Color()), oldAlpha = renderer.getClearAlpha();
  const oldRT = renderer.getRenderTarget(), oldPR = renderer.getPixelRatio();
  renderer.autoClear = false; renderer.localClippingEnabled = true; renderer.setClearColor(0x000000, 1);
  renderer.setPixelRatio(1);

  const nL = Math.max(1, Math.ceil(maxZ / layerHeight - 1e-6));
  const setLayer = (i) => {
    clip.constant = (i + 0.5) * layerHeight;
    for (const s of late) s.visible = clip.constant >= s.userData.from;
  };
  const clearRT = (target, w, h) => {
    renderer.setRenderTarget(target);
    renderer.setViewport(0, 0, w, h);
    // masks left by the previous pass would block glClear: reset them
    renderer.state.buffers.color.setMask(true);
    renderer.state.buffers.depth.setMask(true);
    renderer.state.buffers.stencil.setMask(0xff);
    renderer.clear(true, true, true);
  };
  // coarse mask of layer i into H.mask (1 = model solid), row 0 = back
  const coarseMask = (i) => {
    if (i >= nL) { H.mask.fill(0); return; }
    setLayer(i);
    cam.left = -bedX / 2 + c0 * px; cam.right = cam.left + H.cpw * 32 * H.f * px;
    cam.top = bedY / 2 - r0 * py; cam.bottom = cam.top - H.ch * H.g * py;
    cam.updateProjectionMatrix();
    clearRT(H.rt, H.cpw * 32, H.ch);
    renderer.render(coarseScene, cam);
    renderer.render(fillScene, quadCam);
    pack.uniforms.width.value = H.cw; pack.uniforms.useCav.value = 0; pack.uniforms.src.value = H.rt.texture;
    renderer.setRenderTarget(H.prt); renderer.setViewport(0, 0, H.cpw, H.ch);
    renderer.render(packScene, quadCam);
    renderer.readRenderTargetPixels(H.prt, 0, 0, H.cpw, H.ch, H.buf);
    pack.uniforms.src.value = rt.texture;
    const w32 = new Uint32Array(H.buf.buffer);
    for (let y = 0; y < H.ch; y++) {
      const src = (H.ch - 1 - y) * H.cpw, o = y * H.cw;
      for (let x = 0; x < H.cw; x++) H.mask[o + x] = (w32[src + (x >>> 5)] >>> (x & 31)) & 1;
    }
  };

  const layers = [];
  let litTotal = 0;
  const rightPad = resX - c1;
  let holeCount = 0;
  try {
    // drain holes: find where the cavity will be (sampled every few layers) and put holes there
    if (H && hollow.mode === 'holes') {
      const U = new Uint8Array(H.cw * H.ch);
      const step = Math.max(1, Math.floor(H.k / 2));
      for (let i = H.k; i < nL - H.k; i += step) {
        coarseMask(i);
        erode(H.mask, H.cw, H.ch, H.R, H.tmp);
        for (let j = 0; j < U.length; j++) U[j] |= H.mask[j];
        if (isCancelled && isCancelled()) throw new Error('cancelled');
      }
      const hr = Math.max(1, Math.round(hollow.holeD / 2 / (H.f * px)));
      erode(U, H.cw, H.ch, hr, H.tmp); // keep the holes clear of the side walls
      H.holes = pickHoles(U, H.cw, H.ch);
      H.hole = new Uint8Array(H.cw * H.ch);
      for (const c of H.holes) for (let dy = -hr; dy <= hr; dy++) for (let dx = -hr; dx <= hr; dx++) {
        const x = c.x + dx, y = c.y + dy;
        if (x >= 0 && y >= 0 && x < H.cw && y < H.ch && dx * dx + dy * dy <= hr * hr) H.hole[y * H.cw + x] = 1;
      }
      holeCount = H.holes.length;
    }
    // with a closed hollow base, side holes on the base also open the floor wall where they go in,
    // so the tunnel reaches the cavity
    if (H && hollow.mode === 'holes' && holes.some((h) => h.half)) {
      if (!H.hole) H.hole = new Uint8Array(H.cw * H.ch);
      for (const h of holes) {
        if (!h.half) continue;
        for (let cy = 0; cy < H.ch; cy++) {
          const y = bedY / 2 - (r0 + (cy + 0.5) * H.g) * py;
          for (let cx = 0; cx < H.cw; cx++) {
            const x = -bedX / 2 + (c0 + (cx + 0.5) * H.f) * px;
            const dx = x - h.x, dy = y - h.y;
            const along = -(dx * h.nx + dy * h.ny), side = Math.abs(dx * -h.ny + dy * h.nx);
            if (along >= -h.out && along <= h.len && side <= h.r) H.hole[cy * H.cw + cx] = 1;
          }
        }
      }
    }

    const lag = H ? H.k : 0;
    for (let i = 0; i < nL + lag; i++) {
      if (isCancelled && isCancelled()) throw new Error('cancelled');
      if (H) {
        // look-ahead: coarse layer i updates how many layers in a row each cell has been solid
        coarseMask(i);
        for (let j = 0; j < H.run.length; j++) H.run[j] = H.mask[j] ? Math.min(65535, H.run[j] + 1) : 0;
      }
      const L = i - lag; // layer to output now
      if (L < 0) continue;
      if (H) {
        // closed cavity: solid k layers above and below; open base: solid k layers above only
        const needClosed = 2 * H.k + 1, needOpen = H.k + 1;
        const open = hollow.mode === 'open';
        for (let j = 0; j < H.run.length; j++) H.cav[j] = H.run[j] >= (open ? needOpen : needClosed) ? 1 : 0;
        erode(H.cav, H.cw, H.ch, H.R, H.tmp);
        if (H.hole) { // drain holes: inside a hole the bottom wall is left out
          for (let j = 0; j < H.run.length; j++) H.cav2[j] = H.run[j] >= needOpen ? 1 : 0;
          erode(H.cav2, H.cw, H.ch, H.R, H.tmp);
          for (let j = 0; j < H.run.length; j++) if (H.hole[j] && H.cav2[j]) H.cav[j] = 1;
        }
        H.tex.needsUpdate = true;
      }
      setLayer(L);
      const nHole = holeScene ? holeLayer((L + 0.5) * layerHeight) : 0;
      const enc = new RleEncoder(1 << 14);
      enc.push(0, r0 * resX); // rows above the models
      const runs = offset ? [] : null; // with an outer offset: lit runs per window row, encoded once the layer is complete
      for (let ty = 0; ty < tilesY && winW; ty++) {
        const rr = ty * tileH, th = Math.min(tileH, winH - rr);
        if (th <= 0) break;
        for (let tx = 0; tx < tilesX; tx++) {
          const cc = tx * tileW, tw = Math.min(tileW, winW - cc);
          cam.left = -bedX / 2 + (c0 + cc) * px; cam.right = cam.left + tileW * px;
          cam.top = bedY / 2 - (r0 + rr) * py; cam.bottom = cam.top - th * py;
          cam.updateProjectionMatrix();
          clearRT(rt, tileW, th);
          renderer.render(scene, cam);
          renderer.render(fillScene, quadCam);
          if (nHole) renderer.render(holeScene, cam);
          pack.uniforms.width.value = tw;
          pack.uniforms.useCav.value = H ? 1 : 0;
          pack.uniforms.off.value.set(cc, rr); pack.uniforms.th.value = th;
          renderer.setRenderTarget(prt);
          renderer.setViewport(0, 0, packW, th);
          renderer.render(packScene, quadCam);
          renderer.readRenderTargetPixels(prt, 0, 0, packW, th, bufs[tx]);
        }
        if (runs) { // collect the lit runs of this band, back to front
          for (let r = 0; r < th; r++) {
            const glRow = th - 1 - r, row = [];
            for (let tx = 0; tx < tilesX; tx++) {
              const cc = tx * tileW, tw = Math.min(tileW, winW - cc);
              const w = words[tx], base = glRow * packW, nW = Math.ceil(tw / 32);
              for (let k = 0; k < nW; k++) {
                const v = w[base + k];
                if (v === 0) continue;
                const bits = Math.min(32, tw - k * 32);
                let b = 0;
                while (b < bits) {
                  if (!((v >>> b) & 1)) { b++; continue; }
                  let e = b + 1;
                  while (e < bits && ((v >>> e) & 1)) e++;
                  const a = cc + k * 32 + b, z = cc + k * 32 + e;
                  if (row.length && row[row.length - 1] === a) row[row.length - 1] = z; else row.push(a, z);
                  b = e;
                }
              }
            }
            runs.push(row);
          }
          continue;
        }
        // encode rows of this band, back to front
        for (let r = 0; r < th; r++) {
          const glRow = th - 1 - r;
          if (c0) enc.push(0, c0);
          for (let tx = 0; tx < tilesX; tx++) {
            const tw = Math.min(tileW, winW - tx * tileW);
            const w = words[tx];
            const base = glRow * packW, nW = Math.ceil(tw / 32);
            for (let k = 0; k < nW; k++) {
              const bits = Math.min(32, tw - k * 32);
              const v = w[base + k];
              if (v === 0) { enc.push(0, bits); continue; }
              if (v === 0xffffffff && bits === 32) { enc.push(0x7f, 32); continue; }
              // mixed word: walk the runs of equal bits
              let b = 0;
              while (b < bits) {
                const on = (v >>> b) & 1;
                let e = b + 1;
                while (e < bits && ((v >>> e) & 1) === on) e++;
                enc.push(on ? 0x7f : 0, e - b);
                b = e;
              }
            }
          }
          if (rightPad) enc.push(0, rightPad);
        }
      }
      if (runs) {
        for (const row of offsetOuter(runs, winW, kx, ky)) {
          let x = 0;
          if (c0) enc.push(0, c0);
          for (let i = 0; i < row.length; i += 2) { if (row[i] > x) enc.push(0, row[i] - x); enc.push(0x7f, row[i + 1] - row[i]); x = row[i + 1]; }
          if (x < winW) enc.push(0, winW - x);
          if (rightPad) enc.push(0, rightPad);
        }
      }
      enc.push(0, (resY - r1) * resX + (winW ? 0 : (r1 - r0) * resX)); // rows below the models
      const rle = enc.finish();
      litTotal += enc.lit;
      layers.push({ index: L, rle, lit: enc.lit });
      onProgress && onProgress(L + 1, nL);
      if (L % 2 === 1) await yieldUI();
    }
  } finally {
    renderer.autoClear = oldAuto; renderer.localClippingEnabled = oldClip;
    renderer.setClearColor(oldClear, oldAlpha); renderer.setRenderTarget(oldRT); renderer.setPixelRatio(oldPR);
    rt.dispose(); prt.dispose(); back.dispose(); front.dispose(); pack.dispose();
    fill.geometry.dispose(); fill.material.dispose(); packQuad.geometry.dispose();
    if (H) { H.rt.dispose(); H.prt.dispose(); H.tex.dispose(); }
    if (holeScene) { holeGeo.dispose(); holeScene.children[0].material.dispose(); }
  }
  const volumeMl = (litTotal * px * py * layerHeight) / 1000;
  return { layers, volumeMl, maxZ, holes: holeCount, vents: holes.length, win: { c0, c1, r0, r1 } };
}

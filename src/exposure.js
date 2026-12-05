// Resin exposure test: prints a row of small test cells, each cured for a different time,
// in ONE print. Each layer is exposed several times at the same height (no lift between):
// all cells get t1, then the cells that need more get (t2 - t1), and so on. This needs a
// printer that honours per-layer settings (ChiTu boards with CTB v4+ do).
import { RleEncoder, buildCTB } from './ctb.js';

export const CELL_W = 22, CELL_D = 14; // mm
export const PILLARS = [0.3, 0.4, 0.5, 0.6, 0.8, 1.0];
export const HOLES = [0.3, 0.4, 0.5, 0.6, 0.8, 1.0];
export const WALLS = [0.1, 0.15, 0.2, 0.3, 0.4, 0.6];

const fmtT = (t) => (Math.round(t * 100) / 100).toString();

// Draw one cell (base or features) into a bit mask, in plate pixels. Row 0 = back of the cell.
function cellMask(kind, label, px, py) {
  const cw = Math.ceil(CELL_W / px), ch = Math.ceil(CELL_D / py);
  const cv = new OffscreenCanvas(cw, ch);
  const g = cv.getContext('2d');
  g.setTransform(cw / CELL_W, 0, 0, ch / CELL_D, 0, 0); // draw in mm
  g.fillStyle = '#fff';
  const rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  if (kind === 'base') rr(0, 0, CELL_W, CELL_D, 0.8);
  else {
    // exposure label (raised)
    g.font = 'bold 3.4px Arial, sans-serif'; g.textBaseline = 'top';
    g.fillText(label, 0.8, 0.8, 9.6);
    // pillars
    PILLARS.forEach((d, i) => { g.beginPath(); g.arc(1.4 + i * 1.65, 6.9, d / 2, 0, Math.PI * 2); g.fill(); });
    // block with holes
    g.fillRect(0.6, 9, 10.2, 4.4);
    g.globalCompositeOperation = 'destination-out';
    HOLES.forEach((d, i) => { g.beginPath(); g.arc(1.5 + i * 1.65, 11.2, d / 2, 0, Math.PI * 2); g.fill(); });
    g.globalCompositeOperation = 'source-over';
    // thin walls
    let x = 11.8;
    for (const t of WALLS) { g.fillRect(x, 0.8, t, 12.4); x += t + 0.8; }
    // overcure comb: bars with shrinking gaps (0.5 .. 0.1 mm)
    g.fillRect(x, 0.8, 0.6, 12.4);
    let y = 0.8;
    for (const gap of [0.5, 0.4, 0.3, 0.2, 0.1]) { y += gap; g.fillRect(x + 0.6, y, CELL_W - 0.6 - x - 0.6, 1.2); y += 1.2; }
  }
  const img = g.getImageData(0, 0, cw, ch).data;
  const m = new Uint8Array(cw * ch);
  let lit = 0;
  for (let i = 0; i < m.length; i++) if (img[i * 4 + 3] > 127) { m[i] = 1; lit++; }
  return { w: cw, h: ch, m, lit };
}

// Grid slots on the plate (mm, centre origin, +Y back), nearest to centre first, avoiding dead zones.
export function placeCells(n, bedX, bedY, dead) {
  const gap = 3, margin = 4;
  const cols = Math.floor((bedX - 2 * margin + gap) / (CELL_W + gap));
  const rows = Math.floor((bedY - 2 * margin + gap) / (CELL_D + gap));
  const slots = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = -((cols * (CELL_W + gap) - gap) / 2) + c * (CELL_W + gap);
    const yTop = (rows * (CELL_D + gap) - gap) / 2 - r * (CELL_D + gap);
    const hitsDead = dead.some((z) => {
      const nx = Math.max(x, Math.min(z.x, x + CELL_W)), ny = Math.max(yTop - CELL_D, Math.min(z.y, yTop));
      return Math.hypot(nx - z.x, ny - z.y) <= z.r + 1;
    });
    if (!hitsDead) slots.push({ x, yTop, r, c, dist: Math.hypot(x + CELL_W / 2, yTop - CELL_D / 2) });
  }
  if (slots.length < n) throw new Error(`Only ${slots.length} test cells fit on this plate (with dead zones avoided). Use fewer exposures.`);
  return slots.sort((a, b) => a.dist - b.dist).slice(0, n).sort((a, b) => a.r - b.r || a.c - b.c);
}

// Encode one layer image: the given cells' masks at their pixel positions, everything else dark.
function encodeLayer(cells, resX, resY) {
  const enc = new RleEncoder(1 << 14);
  const byRow = [...cells].sort((a, b) => a.row0 - b.row0 || a.col0 - b.col0);
  let r = 0;
  while (r < resY) {
    const act = byRow.filter((c) => r >= c.row0 && r < c.row0 + c.mask.h);
    if (!act.length) {
      const next = byRow.find((c) => c.row0 > r);
      const until = next ? next.row0 : resY;
      enc.push(0, (until - r) * resX); r = until; continue;
    }
    let col = 0;
    for (const c of act) {
      const { w, m } = c.mask, base = (r - c.row0) * w;
      if (c.col0 > col) enc.push(0, c.col0 - col);
      let k = 0;
      while (k < w) {
        const v = m[base + k]; let j = k + 1;
        while (j < w && m[base + j] === v) j++;
        enc.push(v ? 0x7f : 0, j - k); k = j;
      }
      col = c.col0 + w;
    }
    if (col < resX) enc.push(0, resX - col);
    r++;
  }
  return enc.finish();
}

function preview(W, H, bedX, bedY, cells, times) {
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d');
  g.fillStyle = '#1b1c1f'; g.fillRect(0, 0, W, H);
  const s = Math.min((W - 20) / bedX, (H - 20) / bedY), ox = W / 2, oy = H / 2;
  g.strokeStyle = '#555'; g.strokeRect(ox - (bedX * s) / 2, oy - (bedY * s) / 2, bedX * s, bedY * s);
  cells.forEach((c, i) => {
    g.fillStyle = '#7f9fd6'; g.fillRect(ox + c.x * s, oy - c.yTop * s, CELL_W * s, CELL_D * s);
    g.fillStyle = '#fff'; g.font = `bold ${Math.max(9, 4 * s)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(fmtT(times[i]), ox + (c.x + CELL_W / 2) * s, oy - (c.yTop - CELL_D / 2) * s);
  });
  return { w: W, h: H, data: new Uint8Array(g.getImageData(0, 0, W, H).data.buffer) };
}

// layer counts shared by the file generator and the 3D preview
export function testLayers(r, height) {
  const lh = r.layerHeight, B = Math.max(1, r.bottomCount);
  const baseLayers = Math.max(B + 3, Math.ceil(1.0 / lh));
  const total = baseLayers + Math.ceil(Math.max(0.5, height - baseLayers * lh) / lh);
  return { B, baseLayers, total, baseH: baseLayers * lh, totalH: total * lh };
}
export const cleanTimes = (ts) => [...new Set(ts.map((t) => Math.round(t * 100) / 100))].filter((t) => t > 0).sort((a, b) => a - b);

// opts: { machine, resin, times[], test: 'normal'|'bottom', height, dead[], layerSeconds(r,bottom) }
export async function buildExposureTest(opts, onProgress) {
  const { machine: M, resin: r, test, dead } = opts;
  const times = cleanTimes(opts.times);
  const px = M.w / M.resX, py = M.d / M.resY, lh = r.layerHeight;
  const slots = placeCells(times.length, M.w, M.d, dead || []);
  const cells = slots.map((s, i) => {
    const label = fmtT(times[i]) + 's';
    return {
      ...s, t: times[i],
      col0: Math.round((s.x + M.w / 2) / px), row0: Math.round((M.d / 2 - s.yTop) / py),
      base: cellMask('base', label, px, py), feat: cellMask('feat', label, px, py),
    };
  });
  const { B, baseLayers, total } = testLayers(r, opts.height);
  const bottom = { liftH1: r.bLiftH1, liftS1: r.bLiftS1, liftH2: r.bLiftH2, liftS2: r.bLiftS2, retS1: r.bRetS1, retH2: r.bRetH2, retS2: r.bRetS2 };
  const normal = { liftH1: r.nLiftH1, liftS1: r.nLiftS1, liftH2: r.nLiftH2, liftS2: r.nLiftS2, retS1: r.nRetS1, retH2: r.nRetH2, retS2: r.nRetS2 };
  const noLift = { liftH1: 0, liftS1: r.nLiftS1, liftH2: 0, liftS2: r.nLiftS2, retS1: r.nRetS1, retH2: 0, retS2: r.nRetS2 };
  const layers = [];
  let printTime = 0, litMm2 = 0;
  for (let i = 0; i < total; i++) {
    const isB = i < B;
    const kind = i < baseLayers ? 'base' : 'feat';
    const z = Math.round((i + 1) * lh * 10000) / 10000;
    const shape = cells.map((c) => ({ ...c, mask: c[kind] }));
    litMm2 += shape.reduce((s, c) => s + c.mask.lit, 0) * px * py;
    const varied = test === 'bottom' ? isB : !isB;
    const lift = isB ? bottom : normal;
    const common = { pwm: isB ? r.bottomPwm : r.pwm, waitAfterLift: isB ? r.bottomWaitAfterLift : r.waitAfterLift };
    if (!varied) {
      const exposure = isB ? r.bottomExposure : r.exposure;
      layers.push({ z, exposure, ...lift, ...common, waitBefore: isB ? r.bottomWaitBefore : r.waitBefore, waitAfterCure: isB ? r.bottomWaitAfterCure : r.waitAfterCure, rle: encodeLayer(shape, M.resX, M.resY) });
      printTime += opts.layerSeconds(r, isB);
    } else {
      // stacked exposures at the same height: t1 on all cells, then the increments on the rest
      let prev = 0;
      for (let k = 0; k < cells.length; k++) {
        const t = times[k];
        if (t - prev < 0.01) continue;
        const lastSub = k === cells.length - 1;
        layers.push({
          z, exposure: Math.round((t - prev) * 100) / 100, ...(lastSub ? lift : noLift), ...common,
          waitBefore: k === 0 ? (isB ? r.bottomWaitBefore : r.waitBefore) : 0.5,
          waitAfterCure: lastSub ? (isB ? r.bottomWaitAfterCure : r.waitAfterCure) : 0,
          waitAfterLift: lastSub ? common.waitAfterLift : 0,
          rle: encodeLayer(shape.slice(k), M.resX, M.resY),
        });
        printTime += (t - prev) + (k === 0 ? 0 : 0.5);
        prev = t;
      }
      printTime += opts.layerSeconds(r, isB) - (isB ? r.bottomExposure : r.exposure);
    }
    onProgress && onProgress(i + 1, total);
    if (i % 4 === 3) await new Promise((res) => setTimeout(res, 0));
  }
  const volumeMl = (litMm2 * lh) / 1000, grams = volumeMl * r.density;
  const exposure = test === 'bottom' ? r.exposure : times[0], bottomExposure = test === 'bottom' ? times[0] : r.bottomExposure;
  const blob = buildCTB({
    resX: M.resX, resY: M.resY, bedX: M.w, bedY: M.d, bedZ: M.h || 235, layerHeight: lh, machineName: 'default', layers,
    bottomCount: B, transitionCount: 0, exposure, bottomExposure, lightPWM: r.pwm, bottomPWM: r.bottomPwm,
    bottom, normal, waitBefore: r.waitBefore, waitAfterCure: r.waitAfterCure, waitAfterLift: r.waitAfterLift,
    volumeMl, weightG: grams, cost: (grams / 1000) * (r.pricePerKg || 0), printTime, density: r.density,
    previewLarge: preview(400, 300, M.w, M.d, cells, times), previewSmall: preview(200, 125, M.w, M.d, cells, times),
  });
  return { blob, layers: layers.length, heightMm: total * lh, printTime, volumeMl, grams, cells, times };
}

// 2D map of where the cells go, for the dialog
export function drawPlan(canvas, M, times, dead) {
  const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  g.clearRect(0, 0, W, H);
  const s = Math.min((W - 8) / M.w, (H - 8) / M.d), ox = W / 2, oy = H / 2;
  g.fillStyle = '#1b1c1f'; g.fillRect(ox - (M.w * s) / 2, oy - (M.d * s) / 2, M.w * s, M.d * s);
  g.strokeStyle = '#4a4d55'; g.strokeRect(ox - (M.w * s) / 2, oy - (M.d * s) / 2, M.w * s, M.d * s);
  for (const z of dead || []) { g.fillStyle = 'rgba(224,82,82,.6)'; g.beginPath(); g.arc(ox + z.x * s, oy - z.y * s, z.r * s, 0, Math.PI * 2); g.fill(); }
  const sorted = [...times].sort((a, b) => a - b);
  const slots = placeCells(sorted.length, M.w, M.d, dead || []);
  slots.forEach((c, i) => {
    g.fillStyle = '#2f6fd6'; g.fillRect(ox + c.x * s, oy - c.yTop * s, CELL_W * s, CELL_D * s);
    g.fillStyle = '#fff'; g.font = '11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(fmtT(sorted[i]) + 's', ox + (c.x + CELL_W / 2) * s, oy - (c.yTop - CELL_D / 2) * s);
  });
  g.fillStyle = '#6d717a'; g.font = '10px sans-serif'; g.textAlign = 'center'; g.fillText('FRONT', ox, oy + (M.d * s) / 2 - 6);
}

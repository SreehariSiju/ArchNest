// Dead-zone check print: a thin sheet where the whole LCD lights up except the dead zones you
// marked. Print it and the sheet has gaps exactly where ArchNest thinks the damaged spots are,
// so you can hold it against the screen (or compare with a known bad print) and see if they match.
import { RleEncoder, buildCTB } from './ctb.js';
import { deadBounds, drawDead2D } from './deadzones.js';

// x range [lo, hi] (mm) where the horizontal line at height y crosses a capsule (segment a-b, radius r)
function capsuleSpan(ax, ay, bx, by, r, y) {
  let lo = Infinity, hi = -Infinity;
  const circle = (cx, cy) => { const d = y - cy; if (Math.abs(d) <= r) { const h = Math.sqrt(r * r - d * d); lo = Math.min(lo, cx - h); hi = Math.max(hi, cx + h); } };
  circle(ax, ay); circle(bx, by);
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  if (L > 1e-12) {
    // the straight part: points that project inside the segment and lie within r of it (all linear in x)
    let a = -Infinity, b = Infinity;
    const need = (k, m) => { // k * x + m >= 0
      if (Math.abs(k) < 1e-12) { if (m < 0) { a = Infinity; b = -Infinity; } return; }
      const x0 = -m / k; if (k > 0) a = Math.max(a, x0); else b = Math.min(b, x0);
    };
    const R = r * Math.sqrt(L), oy = y - ay;
    need(dx, -ax * dx + oy * dy);            // projection >= start
    need(-dx, L + ax * dx - oy * dy);        // projection <= end
    need(-dy, R + ax * dy + oy * dx);        // distance to the line <= r (one side)
    need(dy, R - ax * dy - oy * dx);         // (other side)
    if (a <= b) { lo = Math.min(lo, a); hi = Math.max(hi, b); }
  }
  return lo <= hi ? [lo, hi] : null;
}
// x ranges where row y crosses zone z
function zoneSpans(z, y) {
  if (z.type === 'rect') return y >= z.y0 && y <= z.y1 ? [[z.x0, z.x1]] : [];
  if (z.type === 'stroke') {
    const p = z.pts, out = [];
    if (p.length === 1) { const s = capsuleSpan(p[0][0], p[0][1], p[0][0], p[0][1], z.r, y); if (s) out.push(s); }
    for (let i = 1; i < p.length; i++) { const s = capsuleSpan(p[i - 1][0], p[i - 1][1], p[i][0], p[i][1], z.r, y); if (s) out.push(s); }
    return out;
  }
  const d = y - z.y;
  if (Math.abs(d) > z.r) return [];
  const h = Math.sqrt(z.r * z.r - d * d);
  return [[z.x - h, z.x + h]];
}

// One layer image for the whole LCD: lit everywhere except the dead zones.
function encodeSheet(M, dead) {
  const px = M.w / M.resX, py = M.d / M.resY;
  const zones = dead.map((z) => ({ z, b: deadBounds(z) }));
  const enc = new RleEncoder(1 << 16);
  for (let row = 0; row < M.resY; row++) {
    const y = M.d / 2 - (row + 0.5) * py;
    const cols = [];
    for (const { z, b } of zones) {
      if (y < b[1] || y > b[3]) continue;
      for (const [x0, x1] of zoneSpans(z, y)) {
        const c0 = Math.max(0, Math.ceil((x0 + M.w / 2) / px - 0.5)), c1 = Math.min(M.resX - 1, Math.floor((x1 + M.w / 2) / px - 0.5));
        if (c1 >= c0) cols.push([c0, c1]);
      }
    }
    cols.sort((a, b) => a[0] - b[0]);
    let col = 0;
    for (const [c0, c1] of cols) {
      if (c1 < col) continue;
      if (c0 > col) enc.push(0x7f, c0 - col);
      enc.push(0, c1 + 1 - Math.max(col, c0));
      col = c1 + 1;
    }
    if (col < M.resX) enc.push(0x7f, M.resX - col);
  }
  const rle = enc.finish();
  return { rle, lit: enc.lit };
}

function preview(W, H, M, dead) {
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d');
  g.fillStyle = '#1b1c1f'; g.fillRect(0, 0, W, H);
  const s = Math.min((W - 20) / M.w, (H - 20) / M.d), ox = W / 2, oy = H / 2;
  g.fillStyle = '#9fb7e0'; g.fillRect(ox - (M.w * s) / 2, oy - (M.d * s) / 2, M.w * s, M.d * s);
  g.fillStyle = '#1b1c1f';
  for (const z of dead) drawDead2D(g, z, (x, y) => [ox + x * s, oy - y * s], s);
  return { w: W, h: H, data: new Uint8Array(g.getImageData(0, 0, W, H).data.buffer) };
}

// opts: { machine, resin, dead[], thickness (mm), layerSeconds(r, bottom) }
export function buildDeadTest(opts) {
  const { machine: M, resin: r, dead } = opts;
  const lh = r.layerHeight;
  const total = Math.max(2, Math.round(opts.thickness / lh));
  const B = Math.min(total, Math.max(1, r.bottomCount));
  const { rle, lit } = encodeSheet(M, dead);
  const bottom = { liftH1: r.bLiftH1, liftS1: r.bLiftS1, liftH2: r.bLiftH2, liftS2: r.bLiftS2, retS1: r.bRetS1, retH2: r.bRetH2, retS2: r.bRetS2 };
  const normal = { liftH1: r.nLiftH1, liftS1: r.nLiftS1, liftH2: r.nLiftH2, liftS2: r.nLiftS2, retS1: r.nRetS1, retH2: r.nRetH2, retS2: r.nRetS2 };
  const layers = [];
  let printTime = 0;
  for (let i = 0; i < total; i++) {
    const isB = i < B;
    layers.push({
      z: Math.round((i + 1) * lh * 10000) / 10000, exposure: isB ? r.bottomExposure : r.exposure, pwm: isB ? r.bottomPwm : r.pwm, ...(isB ? bottom : normal),
      waitBefore: isB ? r.bottomWaitBefore : r.waitBefore, waitAfterCure: isB ? r.bottomWaitAfterCure : r.waitAfterCure, waitAfterLift: isB ? r.bottomWaitAfterLift : r.waitAfterLift, rle,
    });
    printTime += opts.layerSeconds(r, isB);
  }
  const volumeMl = (lit * (M.w / M.resX) * (M.d / M.resY) * lh * total) / 1000, grams = volumeMl * r.density;
  const params = {
    resX: M.resX, resY: M.resY, bedX: M.w, bedY: M.d, bedZ: M.h || 235, layerHeight: lh, machineName: 'default', layers,
    bottomCount: B, transitionCount: 0, exposure: r.exposure, bottomExposure: r.bottomExposure, lightPWM: r.pwm, bottomPWM: r.bottomPwm,
    bottom, normal, waitBefore: r.waitBefore, waitAfterCure: r.waitAfterCure, waitAfterLift: r.waitAfterLift,
    volumeMl, weightG: grams, cost: (grams / 1000) * (r.pricePerKg || 0), printTime, density: r.density,
    previewLarge: preview(400, 300, M, dead), previewSmall: preview(200, 125, M, dead),
  };
  return { blob: buildCTB(params), params, layers: total, heightMm: total * lh, printTime, volumeMl, grams };
}

// Footprint rasterising + plate nesting. Runs inside a Web Worker (or main thread fallback).
// Units: mm. Plate origin at its centre, +X right, +Y towards the back.

const FINE = 0.25; // footprint sample size (mm)

// ---------- footprint: filled XY silhouette of a mesh ----------
export function computeFootprint(pos) {
  const f = FINE;
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1];
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
  }
  const ox = minx - 2 * f, oy = miny - 2 * f;
  const W = Math.ceil((maxx - ox) / f) + 3, H = Math.ceil((maxy - oy) / f) + 3;
  const g = new Uint8Array(W * H);
  const mark = (x, y) => { g[Math.floor((y - oy) / f) * W + Math.floor((x - ox) / f)] = 1; };
  const line = (x0, y0, x1, y1) => {
    const dx = x1 - x0, dy = y1 - y0;
    const n = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (f * 0.5));
    for (let k = 0; k <= n; k++) { const t = n ? k / n : 0; mark(x0 + dx * t, y0 + dy * t); }
  };
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], bx = pos[i + 3], by = pos[i + 4], cx = pos[i + 6], cy = pos[i + 7];
    line(ax, ay, bx, by); line(bx, by, cx, cy); line(cx, cy, ax, ay);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < f * f * 2) continue;
    const s = area > 0 ? 1 : -1;
    const i0 = Math.floor((Math.min(ax, bx, cx) - ox) / f), i1 = Math.floor((Math.max(ax, bx, cx) - ox) / f);
    const j0 = Math.floor((Math.min(ay, by, cy) - oy) / f), j1 = Math.floor((Math.max(ay, by, cy) - oy) / f);
    for (let j = j0; j <= j1; j++) {
      const py = oy + (j + 0.5) * f;
      for (let ii = i0; ii <= i1; ii++) {
        const px = ox + (ii + 0.5) * f;
        if (s * ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) >= 0 &&
            s * ((cx - bx) * (py - by) - (cy - by) * (px - bx)) >= 0 &&
            s * ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) >= 0) g[j * W + ii] = 1;
      }
    }
  }
  // flood the outside (4-connected); everything not reached is solid
  const ext = new Uint8Array(W * H);
  const stack = [0];
  ext[0] = 1;
  while (stack.length) {
    const p = stack.pop(), x = p % W, y = (p / W) | 0;
    const nb = [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1];
    for (const q of nb) if (q >= 0 && !ext[q] && !g[q]) { ext[q] = 1; stack.push(q); }
  }
  let n = 0;
  for (let p = 0; p < W * H; p++) if (!ext[p]) n++;
  const pts = new Float32Array(n * 2);
  let k = 0;
  for (let j = 0; j < H; j++) for (let ii = 0; ii < W; ii++) if (!ext[j * W + ii]) {
    pts[k++] = ox + (ii + 0.5) * f; pts[k++] = oy + (j + 0.5) * f;
  }
  return { pts, area: n * f * f };
}

// ---------- rotated, dilated bit mask at cell size c ----------
function rotatedMask(pts, angle, c, halo) {
  const cs = Math.cos(angle), sn = Math.sin(angle), h2 = FINE / 2;
  const n = pts.length / 2;
  const qx = new Float32Array(n), qy = new Float32Array(n);
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pts[2 * i], y = pts[2 * i + 1];
    const a = cs * x - sn * y, b = sn * x + cs * y;
    qx[i] = a; qy[i] = b;
    if (a < minx) minx = a; if (a > maxx) maxx = a;
    if (b < miny) miny = b; if (b > maxy) maxy = b;
  }
  const r = h2 * Math.SQRT2;
  const ox = minx - r - halo * c, oy = miny - r - halo * c;
  const w = Math.floor((maxx + r + halo * c - ox) / c) + 1;
  const h = Math.floor((maxy + r + halo * c - oy) / c) + 1;
  const g = new Uint8Array(w * h);
  // mark the cells under each rotated fine square's corners + centre (conservative)
  const offs = [[0, 0], [h2, h2], [h2, -h2], [-h2, h2], [-h2, -h2]].map(([x, y]) => [cs * x - sn * y, sn * x + cs * y]);
  let sx = 0, sy = 0, cnt = 0;
  for (let i = 0; i < n; i++) {
    for (const [dx, dy] of offs) {
      const ci = Math.floor((qx[i] + dx - ox) / c), cj = Math.floor((qy[i] + dy - oy) / c);
      const p = cj * w + ci;
      if (!g[p]) { g[p] = 1; sx += ci; sy += cj; cnt++; }
    }
  }
  let G = g;
  if (halo > 0) {
    const disc = [];
    for (let dy = -halo; dy <= halo; dy++) for (let dx = -halo; dx <= halo; dx++)
      if (dx * dx + dy * dy <= halo * halo + halo) disc.push([dx, dy]);
    G = g.slice();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const p = j * w + i;
      if (!g[p]) continue;
      if (i > 0 && i < w - 1 && j > 0 && j < h - 1 && g[p - 1] && g[p + 1] && g[p - w] && g[p + w]) continue;
      for (const [dx, dy] of disc) {
        const x = i + dx, y = j + dy;
        if (x >= 0 && x < w && y >= 0 && y < h) G[y * w + x] = 1;
      }
    }
  }
  const wpr = Math.ceil(w / 32);
  const bits = new Uint32Array(wpr * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++)
    if (G[j * w + i]) bits[j * wpr + (i >> 5)] |= 1 << (i & 31);
  return { w, h, wpr, bits, ox, oy, cx: sx / cnt, cy: sy / cnt, cells: cnt };
}

function shiftedBits(m, s) {
  const wps = m.wpr + 1, out = new Uint32Array(m.h * wps);
  for (let r = 0; r < m.h; r++) for (let k = 0; k < wps; k++) {
    const lo = k < m.wpr ? m.bits[r * m.wpr + k] : 0;
    const prev = k > 0 ? m.bits[r * m.wpr + k - 1] : 0;
    out[r * wps + k] = s ? ((lo << s) | (prev >>> (32 - s))) >>> 0 : lo;
  }
  return out;
}

// ---------- plate occupancy grid ----------
class Plate {
  constructor(W, D, c) {
    this.c = c; this.W = W; this.D = D;
    this.Wc = Math.floor(W / c); this.Hc = Math.floor(D / c);
    this.Ww = Math.ceil(this.Wc / 32) + 2;
    this.bits = new Uint32Array(this.Ww * this.Hc);
    for (let y = 0; y < this.Hc; y++) for (let x = this.Wc; x < this.Ww * 32; x++) this.set(x, y);
  }
  set(x, y) { this.bits[y * this.Ww + (x >> 5)] |= 1 << (x & 31); }
  clone() { const p = Object.create(Plate.prototype); Object.assign(p, this); p.bits = this.bits.slice(); return p; }
  border(m) {
    for (let y = 0; y < this.Hc; y++) for (let x = 0; x < this.Wc; x++)
      if (x < m || y < m || x >= this.Wc - m || y >= this.Hc - m) this.set(x, y);
  }
  dead(zones) {
    const c = this.c;
    for (const z of zones) {
      const x0 = Math.max(0, Math.floor((z.x - z.r + this.W / 2) / c)), x1 = Math.min(this.Wc - 1, Math.floor((z.x + z.r + this.W / 2) / c));
      const y0 = Math.max(0, Math.floor((z.y - z.r + this.D / 2) / c)), y1 = Math.min(this.Hc - 1, Math.floor((z.y + z.r + this.D / 2) / c));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        // block every cell the circle touches
        const px = Math.max(x * c, Math.min(z.x + this.W / 2, (x + 1) * c));
        const py = Math.max(y * c, Math.min(z.y + this.D / 2, (y + 1) * c));
        if ((px - z.x - this.W / 2) ** 2 + (py - z.y - this.D / 2) ** 2 <= z.r * z.r) this.set(x, y);
      }
    }
  }
  fits(sm, wps, h, X, Y) {
    const wo = X >> 5, b = this.bits, Ww = this.Ww;
    for (let r = 0; r < h; r++) {
      const pb = (Y + r) * Ww + wo, mb = r * wps;
      for (let k = 0; k < wps; k++) if (b[pb + k] & sm[mb + k]) return false;
    }
    return true;
  }
  place(sm, wps, h, X, Y) {
    const wo = X >> 5, b = this.bits, Ww = this.Ww;
    for (let r = 0; r < h; r++) {
      const pb = (Y + r) * Ww + wo, mb = r * wps;
      for (let k = 0; k < wps; k++) b[pb + k] |= sm[mb + k];
    }
  }
}

// ---------- state ----------
const store = new Map(); // id -> {pts, area}
const maskCache = new Map();

function getMask(id, ang, c, halo) {
  const key = `${id}|${ang.toFixed(5)}|${c}|${halo}`;
  let m = maskCache.get(key);
  if (!m) { m = rotatedMask(store.get(id).pts, ang, c, halo); maskCache.set(key, m); }
  return m;
}
function dropCache(id) { for (const k of maskCache.keys()) if (k.startsWith(id + '|')) maskCache.delete(k); }

// Best spot for one mask on the plate. Score = weighted centroid position (lower = better).
function bestSpot(plate, m, wx, wy, bestScore) {
  const { Wc, Hc } = plate;
  if (m.w > Wc || m.h > Hc) return null;
  const wps = m.wpr + 1, shifts = new Array(32);
  let best = null;
  for (let X = 0; X + m.w <= Wc; X++) {
    if ((X + m.cx) * wx + m.cy * wy >= bestScore) break;
    const s = X & 31;
    const sm = shifts[s] || (shifts[s] = shiftedBits(m, s));
    for (let Y = 0; Y + m.h <= Hc; Y++) {
      const sc = (X + m.cx) * wx + (Y + m.cy) * wy;
      if (sc >= bestScore) break;
      if (plate.fits(sm, wps, m.h, X, Y)) { bestScore = sc; best = { X, Y, sm, score: sc }; break; }
    }
  }
  return best;
}

// extra clearance per model (mm), e.g. a raft that sticks out past the model
let extra = {};
const exCells = (id, c) => Math.max(0, Math.ceil((extra[id] || 0) / c - 1e-9));
function runOnce(base, ids, angles, c, halo, wx, wy) {
  const plate = base.clone();
  const placed = [], unplaced = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const id of ids) {
    let best = null;
    for (const ang of angles) {
      const m = getMask(id, ang, c, halo + exCells(id, c));
      const r = bestSpot(plate, m, wx, wy, best ? best.score : Infinity);
      if (r) best = { ...r, m, ang };
    }
    if (!best) { unplaced.push(id); continue; }
    plate.place(best.sm, best.m.wpr + 1, best.m.h, best.X, best.Y);
    placed.push({ id, X: best.X, Y: best.Y, ang: best.ang, m: best.m });
    minX = Math.min(minX, best.X); minY = Math.min(minY, best.Y);
    maxX = Math.max(maxX, best.X + best.m.w); maxY = Math.max(maxY, best.Y + best.m.h);
  }
  const spread = placed.length ? (maxX - minX) * (maxY - minY) : 0;
  return { placed, unplaced, quality: placed.length * 1e9 - spread };
}

function basePlate(o) {
  const plate = new Plate(o.plateW, o.plateD, o.c);
  const halo = Math.max(0, Math.ceil(o.gap / 2 / o.c - 1e-9));
  const m = Math.max(0, Math.round((o.margin - halo * o.c) / o.c));
  if (m) plate.border(m);
  plate.dead(o.dead || []);
  return { plate, halo };
}

function arrange(o, post) {
  const { c } = o;
  const ids = o.ids.filter((id) => store.has(id));
  extra = o.extra || {};
  const { plate, halo } = basePlate(o);
  const step = (o.stepDeg * Math.PI) / 180;
  const anglesFor = (off) => { const a = []; for (let t = off; t < 2 * Math.PI - 1e-6; t += step) a.push(t); return a; };
  const byArea = [...ids].sort((a, b) => store.get(b).area - store.get(a).area);

  let best = runOnce(plate, byArea, anglesFor(0), c, halo, 1, 0.3);
  let tries = 1;
  const t0 = Date.now();
  while (o.timeMs > 0 && Date.now() - t0 < o.timeMs && best.unplaced.length + best.placed.length > 1) {
    const order = byArea.map((id) => [id, store.get(id).area * (0.75 + Math.random() * 0.5)])
      .sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    if (Math.random() < 0.3) { const i = (Math.random() * order.length) | 0, j = (Math.random() * order.length) | 0; [order[i], order[j]] = [order[j], order[i]]; }
    const off = (((Math.random() * 4) | 0) * step) / 4;
    const wx = 0.15 + Math.random() * 0.85, wy = 0.15 + Math.random() * 0.85;
    const r = runOnce(plate, order, anglesFor(off), c, halo, wx, wy);
    tries++;
    if (r.quality > best.quality) {
      best = r;
      post({ type: 'progress', reqId: o.reqId, placed: best.placed.length, total: ids.length, tries });
    } else if (tries % 5 === 0) post({ type: 'progress', reqId: o.reqId, placed: best.placed.length, total: ids.length, tries });
  }
  const placements = best.placed.map(({ id, X, Y, ang, m }) => ({
    id, angle: ang,
    x: -o.plateW / 2 + X * c - m.ox,
    y: -o.plateD / 2 + Y * c - m.oy,
  }));
  return { placements, unplaced: best.unplaced, tries };
}

// Which models touch each other (rafts included), stick out over the plate edge or sit on a dead zone.
// Returns why[id] = 'overlap' | 'edge' | 'dead'. Overlaps are checked on an enlarged plate so a model
// hanging over the edge still counts, and both models of a touching pair are reported (placed in
// order, then in reverse).
function validate(o) {
  const c = o.c, pad = 80;
  extra = o.extra || {};
  const why = {};
  const items = o.items.filter((it) => store.has(it.id));
  const masks = new Map(items.map((it) => [it.id, rotatedMask(store.get(it.id).pts, it.angle, c, exCells(it.id, c))]));
  const real = basePlate({ ...o, gap: 0, margin: 0 }).plate;
  for (const order of [items, [...items].reverse()]) {
    const big = new Plate(o.plateW + 2 * pad, o.plateD + 2 * pad, c);
    for (const it of order) {
      const m = masks.get(it.id);
      const X = Math.round((it.x + o.plateW / 2 + pad + m.ox) / c), Y = Math.round((it.y + o.plateD / 2 + pad + m.oy) / c);
      if (X < 0 || Y < 0 || X + m.w > big.Wc || Y + m.h > big.Hc) continue; // far off the plate: edge check below
      const sm = shiftedBits(m, X & 31);
      if (!big.fits(sm, m.wpr + 1, m.h, X, Y)) why[it.id] = 'overlap';
      big.place(sm, m.wpr + 1, m.h, X, Y);
    }
  }
  for (const it of items) {
    if (why[it.id]) continue;
    const m = masks.get(it.id);
    const X = Math.round((it.x + o.plateW / 2 + m.ox) / c), Y = Math.round((it.y + o.plateD / 2 + m.oy) / c);
    if (X < 0 || Y < 0 || X + m.w > real.Wc || Y + m.h > real.Hc) { why[it.id] = 'edge'; continue; }
    if (!real.fits(shiftedBits(m, X & 31), m.wpr + 1, m.h, X, Y)) why[it.id] = 'dead';
  }
  return why;
}

export function handle(msg, post) {
  switch (msg.type) {
    case 'footprint': {
      const fp = computeFootprint(msg.pos);
      store.set(msg.id, fp); dropCache(msg.id);
      post({ type: 'footprint', reqId: msg.reqId, id: msg.id, area: fp.area });
      break;
    }
    case 'ping': post({ type: 'pong' }); break;
    case 'clone': store.set(msg.newId, store.get(msg.id)); post({ type: 'ok', reqId: msg.reqId }); break;
    case 'remove': store.delete(msg.id); dropCache(msg.id); break;
    case 'arrange': post({ type: 'result', reqId: msg.reqId, ...arrange(msg, post) }); break;
    case 'validate': { const why = validate(msg); post({ type: 'validated', reqId: msg.reqId, bad: Object.keys(why).map(Number), why }); break; }
  }
}

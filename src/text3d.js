// Raised text (names, labels) as a solid to add to a model.
// The text is drawn on a canvas with a bold system font, then every row of lit pixels becomes a thin
// box; boxes of the same width in rows below each other are merged. The boxes are closed shells, and the
// slicer joins overlapping shells, so the text merges with the model where it sinks into the surface.
// Frame: X to the right along the text, Y up along the letters, Z out of the surface.

const PX = 20; // canvas pixels per mm (0.05 mm, finer than the printer's pixels)

// triangles of a box, outward facing
function box(out, x0, x1, y0, y1, z0, z1) {
  const q = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const p = (x, y, z) => [x, y, z];
  q(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)); // front (+Z)
  q(p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)); // back
  q(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)); // bottom (-Y)
  q(p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0)); // top
  q(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)); // left
  q(p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)); // right
}

// text: string; height: letter height in mm (capital letters); depth: how far it stands out (mm);
// sink: how far it goes into the surface (mm). Returns { tris: Float32Array, w, h } centred on 0,0.
export function textSolid(text, height = 4, depth = 0.8, sink = 0.6) {
  text = String(text || '').trim();
  if (!text) return null;
  const font = (px) => `bold ${px}px "Arial Black", Arial, "Liberation Sans", Helvetica, sans-serif`;
  const c = document.createElement('canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  // font size that makes a capital H `height` mm tall
  g.font = font(100);
  const capH = g.measureText('H').actualBoundingBoxAscent || 72;
  const size = Math.max(8, Math.round((height * PX * 100) / capH));
  g.font = font(size);
  const m = g.measureText(text);
  const asc = Math.ceil(m.actualBoundingBoxAscent), desc = Math.ceil(m.actualBoundingBoxDescent);
  const W = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + 4, H = asc + desc + 4;
  if (W * H > 30e6) return null;
  c.width = W; c.height = H;
  g.font = font(size); g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
  g.fillText(text, 2 + m.actualBoundingBoxLeft, 2 + asc);
  const a = g.getImageData(0, 0, W, H).data;
  // rows of runs -> rectangles (a run continues the rectangle above it if it has the same span)
  const out = [], rects = [], open = new Map(); // "x0,x1" -> top row
  const mm = 1 / PX, cx = W / 2, base = 2 + asc; // y = 0 at the baseline, x = 0 in the middle
  const close = (x0, x1, top, bottom) => {
    const r = [(x0 - cx) * mm, (x1 - cx) * mm, (base - bottom) * mm, (base - top) * mm];
    rects.push(r); box(out, ...r, -sink, depth);
  };
  for (let y = 0; y <= H; y++) {
    const runs = new Set();
    if (y < H) {
      let x = 0;
      while (x < W) {
        if (a[(y * W + x) * 4 + 3] < 128) { x++; continue; }
        let e = x + 1;
        while (e < W && a[(y * W + e) * 4 + 3] >= 128) e++;
        runs.add(`${x},${e}`);
        x = e;
      }
    }
    for (const [k, top] of open) if (!runs.has(k)) { const [x0, x1] = k.split(',').map(Number); close(x0, x1, top, y); open.delete(k); }
    for (const k of runs) if (!open.has(k)) open.set(k, y);
  }
  if (!out.length) return null;
  return { tris: new Float32Array(out), rects, depth, sink, w: W * mm, h: H * mm, capMid: height / 2 }; // capMid: the click point is the middle of the capitals
}

// Place the text on a surface: p = point, n = outward normal, up = the direction the letters should point
// (any vector not along n). Returns the triangles in the same space as p.
export function placeText(solid, p, n, up) {
  const nz = norm(n);
  let uy = sub(up, scale(nz, dot(up, nz)));
  if (len(uy) < 1e-6) uy = Math.abs(nz[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], uy = sub(uy, scale(nz, dot(uy, nz)));
  uy = norm(uy);
  const ux = cross(uy, nz);
  const t = solid.tris, out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    const x = t[i], y = t[i + 1] - solid.capMid, z = t[i + 2];
    out[i] = p[0] + ux[0] * x + uy[0] * y + nz[0] * z;
    out[i + 1] = p[1] + ux[1] * x + uy[1] * y + nz[1] * z;
    out[i + 2] = p[2] + ux[2] * x + uy[2] * y + nz[2] * z;
  }
  return out;
}
// Wrap the text round a model so every letter lies on its surface.
// pos = the model's triangles, p = the clicked point, n = the surface normal there, up = the way the letters
// point, angle = turn of the text in degrees. Rows of the text are planes across the model: the outline of the
// model in the middle row is the line the text runs along (measured along the surface, so letters keep their
// width round a bend), and the outlines in the other rows say how far in or out the surface is there.
// Returns null when there is no surface to follow.
const ROW = 0.25, STEP = 0.25, CELL = 0.5;
export function wrapText(solid, pos, p, n, up, angle = 0) {
  const uy = norm(up);
  let nz = sub(n, scale(uy, dot(n, uy)));
  if (len(nz) < 1e-3) return null;
  nz = norm(nz);
  const ux = cross(uy, nz);
  let lo = Infinity, hi = -Infinity, half = 0;
  // turned text is turned on the unrolled surface, so it still follows the model
  const ca = Math.cos((angle * Math.PI) / 180), sa = Math.sin((angle * Math.PI) / 180);
  const turn = (x, y) => [x * ca - (y - solid.capMid) * sa, x * sa + (y - solid.capMid) * ca];
  const boxes = solid.rects.map(([x0, x1, y0, y1]) => [turn(x0, y0), turn(x1, y0), turn(x0, y1), turn(x1, y1)]);
  for (const b of boxes) for (const [x, y] of b) { lo = Math.min(lo, y); hi = Math.max(hi, y); half = Math.max(half, Math.abs(x)); }
  const tall = hi - lo;
  const r0 = Math.floor((lo - tall) / ROW), r1 = Math.ceil((hi + tall) / ROW), nr = r1 - r0 + 1;

  // outline of the model in every row: segments [x, z, x, z] running along the text, outside on the left
  const rows = Array.from({ length: nr }, () => []);
  const q = new Float64Array(9), E = 1e-5; // E: keeps rows off the flat faces and vertices of the model
  for (let i = 0; i < pos.length; i += 9) {
    let a = Infinity, b = -Infinity;
    for (let k = 0; k < 9; k += 3) {
      const x = pos[i + k] - p[0], y = pos[i + k + 1] - p[1], z = pos[i + k + 2] - p[2];
      const v = uy[0] * x + uy[1] * y + uy[2] * z;
      q[k + 1] = v; if (v < a) a = v; if (v > b) b = v;
      q[k] = ux[0] * x + ux[1] * y + ux[2] * z; q[k + 2] = nz[0] * x + nz[1] * y + nz[2] * z;
    }
    const f = Math.max(r0, Math.ceil((a - E) / ROW)), t = Math.min(r1, Math.floor((b - E) / ROW));
    if (f > t) continue;
    // face normal across the rows
    const e0 = q[3] - q[0], e1 = q[4] - q[1], e2 = q[5] - q[2], g0 = q[6] - q[0], g1 = q[7] - q[1], g2 = q[8] - q[2];
    const nx = e1 * g2 - e2 * g1, nn = e0 * g1 - e1 * g0;
    for (let r = f; r <= t; r++) {
      const y = r * ROW + E, s = [];
      for (let k = 0; k < 3; k++) {
        let A = k * 3, B = ((k + 1) % 3) * 3;
        if (q[A + 1] < y === q[B + 1] < y) continue;
        if (q[A + 1] > q[B + 1]) [A, B] = [B, A]; // same order from both triangles of an edge: same point
        const u = (y - q[A + 1]) / (q[B + 1] - q[A + 1]);
        s.push(q[A] + (q[B] - q[A]) * u, q[A + 2] + (q[B + 2] - q[A + 2]) * u);
      }
      if (s.length !== 4) continue;
      rows[r - r0].push((s[2] - s[0]) * nn - (s[3] - s[1]) * nx < 0 ? [s[2], s[3], s[0], s[1]] : s);
    }
  }

  // The line the text runs along: from the click, 1 mm steps along the outside of the outline. Each step goes
  // to the outermost point of the outline 1 mm away (found by turning from where it came from, over the outside),
  // so cracks, folds and loose bits in scanned models do not stop it or lead it inside.
  const mid = rows[-r0];
  const reach = half * 1.3 + 6;
  const walk = (dir, start) => {
    const pts = [start];
    let back = dir > 0 ? Math.PI : 0;
    for (let L = 0; L <= reach;) {
      const [x, z] = pts[pts.length - 1];
      let next = null;
      for (let R = 1; R <= 3 && !next; R++) { // further only over a wide gap
        let turned = 2 * Math.PI - 0.3;
        for (const s of mid) {
          const ax = s[0] - x, az = s[1] - z, dx = s[2] - s[0], dz = s[3] - s[1];
          const a = dx * dx + dz * dz, b = ax * dx + az * dz, c = ax * ax + az * az - R * R, D = b * b - a * c;
          if (D < 0 || !a) continue;
          for (const u of [(-b - Math.sqrt(D)) / a, (-b + Math.sqrt(D)) / a]) {
            if (u < 0 || u > 1) continue;
            const px = ax + dx * u, pz = az + dz * u, t = (((back - Math.atan2(pz, px)) * dir) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
            if (t > (pts.length > 1 ? 1 : 1.5) && t < turned) { turned = t; next = [x + px, z + pz]; }
          }
        }
      }
      if (!next) break;
      L += Math.hypot(next[0] - x, next[1] - z);
      back = Math.atan2(z - next[1], x - next[0]);
      pts.push(next);
    }
    if (pts.length < 2) return null;
    // evenly spaced; past the end of an open outline it goes straight on
    const out = [];
    let i = 1, done = 0;
    for (let want = 0; want <= reach; want += STEP) {
      while (i < pts.length - 1 && done + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < want) { done += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); i++; }
      const a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = (want - done) / l;
      out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
    }
    return out;
  };
  let back, ahead;
  const sound = () => back && ahead && back[8][0] < back[0][0] && ahead[8][0] > ahead[0][0]; // one to each side
  // clicked in a small pit: start from the points around it that stick out most
  const starts = [[0, 0], ...mid.filter((s) => Math.abs(s[0]) < 2 && Math.abs(s[1]) < 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map((s) => [s[0], s[1]])];
  for (const st of starts) { back = walk(-1, st); ahead = walk(1, st); if (sound()) break; }
  if (!back || !ahead) return null;
  const line = [...back.slice(1).reverse(), ...ahead];
  const smooth = (v, R) => v.map((_, i) => {
    let x = 0, z = 0, w = 0;
    for (let j = Math.max(0, i - 3 * R); j <= Math.min(v.length - 1, i + 3 * R); j++) { const g = Math.exp(-((j - i) ** 2) / (2 * R * R)); x += v[j][0] * g; z += v[j][1] * g; w += g; }
    return [x / w, z / w];
  });
  const C = smooth(line, 4), zero = back.length - 1; // 1 mm: round off gum bumps and sharp corners
  const N = smooth(C.map((_, i) => {
    const a = C[Math.max(0, i - 1)], b = C[Math.min(C.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  }), 4).map(([x, z]) => { const l = Math.hypot(x, z) || 1; return [x / l, z / l]; });
  const S = [0];
  for (let i = 1; i < C.length; i++) S.push(S[i - 1] + Math.hypot(C[i][0] - C[i - 1][0], C[i][1] - C[i - 1][1]));
  const s0 = S[zero];

  // how far out the surface is (along N) in every row, from the middle row outwards
  const nc = C.length, H = new Float64Array(nc * nr), ok = new Uint8Array(nc * nr);
  const from = Math.max(0, S.findIndex((s) => s - s0 >= -half) - 2);
  let to = S.findIndex((s) => s - s0 > half) + 2;
  if (to < 2 || to > nc) to = nc;
  // per row, the segments by 2 mm square, so a ray only looks at the ones around it
  const BIN = 2, bins = rows.map((list) => {
    const g = new Map();
    for (const s of list) {
      const a0 = Math.floor(Math.min(s[0], s[2]) / BIN), a1 = Math.floor(Math.max(s[0], s[2]) / BIN), b0 = Math.floor(Math.min(s[1], s[3]) / BIN), b1 = Math.floor(Math.max(s[1], s[3]) / BIN);
      for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { const k = a * 4096 + b; const l = g.get(k); l ? l.push(s) : g.set(k, [s]); }
    }
    return g;
  });
  const cast = (r, c, want, tol) => {
    const [cx, cz] = C[c], [dx, dz] = N[c], near = new Set();
    for (let t = want - tol; ; t = Math.min(t + 0.5, want + tol)) {
      for (const i of [-0.3, 0.3]) for (const j of [-0.3, 0.3]) { // the square's neighbours too when close to its side
        const l = bins[r].get(Math.floor((cx + dx * t + i) / BIN) * 4096 + Math.floor((cz + dz * t + j) / BIN));
        if (l) near.add(l);
      }
      if (t >= want + tol) break;
    }
    let hit = NaN, d = tol;
    for (const l of near) for (const s of l) {
      const a = (s[0] - cx) * dz - (s[1] - cz) * dx, b = (s[2] - cx) * dz - (s[3] - cz) * dx; // sideways of the ray
      if ((a > 0) === (b > 0) && a && b || a === b) continue; // not crossed
      const u = a / (a - b), t = (s[0] + (s[2] - s[0]) * u - cx) * dx + (s[1] + (s[3] - s[1]) * u - cz) * dz;
      const far = Math.abs(t - want) + (a > b ? 1 : 0); // a surface facing away only if there is nothing better (inside-out parts)
      if (far < d) { d = far; hit = t; }
    }
    return hit;
  };
  for (let c = from; c < to; c++) {
    const h0 = cast(-r0, c, 0, 4);
    for (const dir of [1, -1]) {
      let h = Number.isNaN(h0) ? 0 : h0, gap = 0; // gap: rows since the surface was last found
      for (let r = -r0; r >= 0 && r < nr; r += dir) {
        const t = r === -r0 ? h0 : gap > 8 ? NaN : cast(r, c, h, 2.2) /* steps over ledges up to 2 mm */;
        if (Number.isNaN(t)) gap++; // past the edge of the surface, or a small crack in it
        else {
          h = t; ok[r * nc + c] = 1;
          for (; gap; gap--) ok[(r - gap * dir) * nc + c] = 1;
        }
        H[r * nc + c] = h;
      }
    }
  }
  // too close to an edge: move the text up or down until it is all on the surface
  const rl = Math.floor(lo / ROW), rh = Math.ceil(hi / ROW);
  const colAt = (x) => { // column at or before x along the text
    let a = from, b = to - 1;
    while (b - a > 1) { const m = (a + b) >> 1; S[m] <= x + s0 ? (a = m) : (b = m); }
    return a;
  };
  const under = new Set(); // row,column of the surface grid under the letters
  for (const [x0, x1, y0, y1] of solid.rects) {
    const I = Math.ceil((x1 - x0) / STEP), J = Math.ceil((y1 - y0) / ROW);
    for (let j = 0; j <= J; j++) for (let i = 0; i <= I; i++) {
      const [x, y] = turn(x0 + ((x1 - x0) * i) / I, y0 + ((y1 - y0) * j) / J);
      under.add(Math.round(y / ROW) * nc + colAt(x));
    }
  }
  const letters = [...under].map((k) => { const c = ((k % nc) + nc) % nc; return [(k - c) / nc, c]; });
  let shift = 0, miss = Infinity;
  const reachR = Math.floor(tall / ROW);
  for (let k = 0; k <= 2 * reachR; k++) {
    const d = k & 1 ? (k + 1) / 2 : -k / 2;
    if (rl + d < r0 || rh + d > r1) continue;
    let m = 0;
    for (const [r, c] of letters) if (!ok[(r + d - r0) * nc + c]) m++;
    if (m < miss) { miss = m; shift = d; }
    if (!m) break;
  }

  const point = (tx, ty, z) => {
    const [x, y] = turn(tx, ty), a = colAt(x), b = Math.min(a + 1, to - 1);
    const u = (x + s0 - S[a]) / (S[b] - S[a] || 1);
    const yy = y + shift * ROW, rf = Math.min(nr - 1.001, Math.max(0, yy / ROW - r0)), r = Math.floor(rf), v = rf - r;
    const at = (rr) => H[rr * nc + a] * (1 - u) + H[rr * nc + b] * u;
    let nx = N[a][0] * (1 - u) + N[b][0] * u, nn = N[a][1] * (1 - u) + N[b][1] * u;
    const l = Math.hypot(nx, nn) || 1; nx /= l; nn /= l;
    const o = at(r) * (1 - v) + at(r + 1) * v + z;
    const X = C[a][0] * (1 - u) + C[b][0] * u + nx * o, Z = C[a][1] * (1 - u) + C[b][1] * u + nn * o;
    return [p[0] + ux[0] * X + uy[0] * yy + nz[0] * Z, p[1] + ux[1] * X + uy[1] * yy + nz[1] * Z, p[2] + ux[2] * X + uy[2] * yy + nz[2] * Z];
  };
  // the letters, cut into small cells so they can bend; every rectangle stays one closed shell
  const out = [];
  const quad = (a, b, c, d) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const cuts = (a, b) => { const v = [a]; for (let k = Math.floor(a / CELL) + 1; k * CELL < b - 1e-6; k++) if (k * CELL > a + 1e-6) v.push(k * CELL); v.push(b); return v; };
  const onModel = (tx, ty) => { const [x, y] = turn(tx, ty), r = Math.round(y / ROW) + shift - r0; return r >= 0 && r < nr && ok[r * nc + colAt(x)]; };
  const shell = (xs, ys) => {
    const I = xs.length, J = ys.length;
    const F = [], B = [];
    for (const y of ys) for (const x of xs) { F.push(point(x, y, solid.depth)); B.push(point(x, y, -solid.sink)); }
    const k = (i, j) => j * I + i;
    for (let j = 0; j < J - 1; j++) for (let i = 0; i < I - 1; i++) {
      quad(F[k(i, j)], F[k(i + 1, j)], F[k(i + 1, j + 1)], F[k(i, j + 1)]);
      quad(B[k(i, j)], B[k(i, j + 1)], B[k(i + 1, j + 1)], B[k(i + 1, j)]);
    }
    for (let i = 0; i < I - 1; i++) {
      quad(B[k(i, 0)], B[k(i + 1, 0)], F[k(i + 1, 0)], F[k(i, 0)]);
      quad(B[k(i, J - 1)], F[k(i, J - 1)], F[k(i + 1, J - 1)], B[k(i + 1, J - 1)]);
    }
    for (let j = 0; j < J - 1; j++) {
      quad(B[k(0, j)], F[k(0, j)], F[k(0, j + 1)], B[k(0, j + 1)]);
      quad(B[k(I - 1, j)], B[k(I - 1, j + 1)], F[k(I - 1, j + 1)], F[k(I - 1, j)]);
    }
  };
  for (const [x0, x1, y0, y1] of solid.rects) {
    const xs = cuts(x0, x1), ys = cuts(y0, y1);
    if (!miss || ys.every((y) => xs.every((x) => onModel(x, y)))) { shell(xs, ys); continue; }
    // does not fit on the model: leave out what would hang in the air
    for (let j = 0; j < ys.length - 1; j++) for (let i = 0; i < xs.length - 1; i++) {
      const X = [xs[i], xs[i + 1]], Y = [ys[j], ys[j + 1]];
      if (X.every((x) => Y.every((y) => onModel(x, y)))) shell(X, Y);
    }
  }
  const res = new Float32Array(out);
  res.miss = miss; // spots under the letters with no surface
  return res;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => scale(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

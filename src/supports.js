// Support generation for resin prints.
// Supports are stored per model as points in the model's own coordinates:
//   { x, y, z, zb }  z = contact point on the model, zb = bottom on the model (null = build plate)
// and turned into closed solids (touchpoint cone, pillar, foot, cross braces, rafts) for display
// and slicing. Overlapping solids are fine: the slicer takes their union.

export const SUPPORT_DEFAULTS = {
  // touchpoints
  tipD: 0.4, tipLen: 1.2, spacing: 2.5, angle: 45, internal: true, minGap: 1.0,
  // pillars
  pillarD: 1.0, footD: 2.0, lift: 5, brace: true, braceD: 0.8, braceH: 3, tree: false, treeDist: 4,
  // rafts
  raft: 'mini', raftT: 1.0, raftGap: 3, raftR: 3,
};

// height of the model's bottom above the plate
export const liftFor = (o) => (o.raft && o.raft !== 'none' ? o.raftT + o.raftGap : o.lift);

// Where the pillar of a support ends (its top), for a touchpoint p with surface normal (nx, ny, nz).
// The tip leaves the surface along its normal, tilted at least ~40° downward, so on side walls and
// edges the pillar stands beside the model and only the tip leans in to touch it.
export function tipBase(p, o) {
  let dx = p.nx ?? 0, dy = p.ny ?? 0, dz = Math.min(p.nz ?? -1, -0.8);
  const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
  let L = o.tipLen;
  const h = Math.hypot(dx, dy);
  if (h > 0.3) L = Math.max(L, (o.pillarD / 2 + 0.35) / h); // keep the pillar clear of the wall
  return [p.x + dx * L, p.y + dy * L, p.z + dz * L];
}

// Where supports are needed (tuned for dental models: arches, bases, thin shells).
// Instead of a fixed grid, points are placed on the model's own surfaces, most important first:
//   1. low points (vertices lower than everything around them: where a print would start in mid-air)
//   2. the cut face outline and the edges of every downward-facing area (rims of thin walls/shells)
//   3. downward-facing areas flatter than `angle`, filled evenly
//   4. the inside of a cut face
// then thinned so no two touchpoints are closer than the density allows. Each point gets a
// support straight down to the plate, or (if `internal`) to the part of the model below it.
// cut = mm removed from the bottom of the model; o.lifted = the model is raised off the plate.
export function autoSupportPoints(pos, o, cut = 0) {
  const s = o.spacing, cosT = Math.cos((o.angle * Math.PI) / 180);
  const nT = pos.length / 9;
  const zOk = (z) => !(cut > 0) || z >= cut + 0.05; // above the cut
  let seed = 12345;
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // ---- weld vertices, triangle normals ----
  const vid = new Int32Array(nT * 3), vmap = new Map(), V = [];
  for (let i = 0; i < nT * 3; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let id = vmap.get(k);
    if (id === undefined) { id = V.length / 3; vmap.set(k, id); V.push(x, y, z); }
    vid[i] = id;
  }
  const nV = V.length / 3;
  const NX = new Float32Array(nT), NY = new Float32Array(nT), NZ = new Float32Array(nT), AREA = new Float32Array(nT);
  const qual = new Uint8Array(nT); // downward-facing, flat enough, above the cut
  for (let t = 0; t < nT; t++) {
    const i = t * 9;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) continue;
    NX[t] = nx / l; NY[t] = ny / l; NZ[t] = nz / l; AREA[t] = l / 2;
    qual[t] = -NZ[t] > cosT && zOk(Math.min(pos[i + 2], pos[i + 5], pos[i + 8])) ? 1 : 0;
  }
  // ---- edges ----
  const edges = new Map(); // key -> [triA, triB or -1, va, vb]
  for (let t = 0; t < nT; t++) for (let e = 0; e < 3; e++) {
    const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)];
    const key = a < b ? a * nV + b : b * nV + a;
    const E = edges.get(key);
    if (E) { if (E[1] < 0) E[1] = t; } else edges.set(key, [t, -1, a, b]);
  }

  // ---- vertical ray queries (1 mm grid of triangles) ----
  const G = 1.0, tg = new Map();
  for (let t = 0; t < nT; t++) {
    const i = t * 9;
    if (!zOk(Math.max(pos[i + 2], pos[i + 5], pos[i + 8]))) continue;
    const x0 = Math.floor(Math.min(pos[i], pos[i + 3], pos[i + 6]) / G), x1 = Math.floor(Math.max(pos[i], pos[i + 3], pos[i + 6]) / G);
    const y0 = Math.floor(Math.min(pos[i + 1], pos[i + 4], pos[i + 7]) / G), y1 = Math.floor(Math.max(pos[i + 1], pos[i + 4], pos[i + 7]) / G);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const k = x * 100003 + y; let l = tg.get(k); if (!l) tg.set(k, (l = [])); l.push(t); }
  }
  const hitsAt = (x, y, fn) => { // calls fn(z, tri) for every triangle above/below (x, y)
    for (const t of tg.get(Math.floor(x / G) * 100003 + Math.floor(y / G)) || []) {
      const i = t * 9, ax = pos[i], ay = pos[i + 1];
      const ux = pos[i + 3] - ax, uy = pos[i + 4] - ay, vx = pos[i + 6] - ax, vy = pos[i + 7] - ay;
      const det = ux * vy - uy * vx; if (Math.abs(det) < 1e-12) continue;
      const px = x - ax, py = y - ay, b1 = (px * vy - py * vx) / det, b2 = (ux * py - uy * px) / det;
      if (b1 < 0 || b2 < 0 || b1 + b2 > 1) continue;
      fn(pos[i + 2] + b1 * (pos[i + 5] - pos[i + 2]) + b2 * (pos[i + 8] - pos[i + 2]), t);
    }
  };
  const below = (x, y, z) => { // highest model surface under (x, y) below z, or null
    let best = null;
    hitsAt(x, y, (zh) => { if (zh < z - 0.05 && zOk(zh) && (best === null || zh > best)) best = zh; });
    return best;
  };
  // downward-facing surface near height z at (x, y): its z, or null
  const areaZ = (x, y, z) => { let r = null; hitsAt(x, y, (zh, t) => { if (qual[t] && Math.abs(zh - z) < 0.6 && (r === null || Math.abs(zh - z) < Math.abs(r - z))) r = zh; }); return r; };
  // solid at the cut height: odd number of surfaces above it
  const solidAtCut = (x, y) => { let n = 0; hitsAt(x, y, (zh) => { if (zh > cut) n++; }); return n % 2 === 1; };
  // walk inward from an edge point (direction dx, dy) to find how wide the area is there,
  // and return the point in the middle of it (at most 1 mm in): thin strips get one centred row
  const inset = (x, y, dx, dy, inside) => {
    let w = 0;
    while (w < 2.0 && inside(x + dx * (w + 0.1), y + dy * (w + 0.1))) w += 0.1;
    const m = Math.min(1.0, Math.max(0.1, w / 2));
    return [x + dx * m, y + dy * m];
  };

  const cand = []; // {x, y, z, r, pri, cut}
  const add = (x, y, z, pri, r, isCut = false, t = -1) => cand.push({ x, y, z, pri, r, cut: isCut, nx: t >= 0 ? NX[t] : 0, ny: t >= 0 ? NY[t] : 0, nz: t >= 0 ? NZ[t] : -1 });

  // 1. low points: lower than all neighbouring vertices
  const nbMin = new Float32Array(nV).fill(Infinity);
  for (const [, , a, b] of edges.values()) {
    if (V[b * 3 + 2] < nbMin[a]) nbMin[a] = V[b * 3 + 2];
    if (V[a * 3 + 2] < nbMin[b]) nbMin[b] = V[a * 3 + 2];
  }
  for (let v = 0; v < nV; v++) {
    const z = V[v * 3 + 2];
    if (z < nbMin[v] - 1e-4 && zOk(z) && (o.lifted || z > 0.05)) add(V[v * 3], V[v * 3 + 1], z, 0, s * 0.6);
  }
  // 2a. edges of downward-facing areas, and bottom rims of open shells
  const tc = (t, k) => (pos[t * 9 + k] + pos[t * 9 + 3 + k] + pos[t * 9 + 6 + k]) / 3;
  for (const [t0, t1, a, b] of edges.values()) {
    const q0 = qual[t0], q1 = t1 >= 0 ? qual[t1] : 0;
    let inT = -1;
    if (q0 !== q1) inT = q0 ? t0 : t1; // border of a downward area
    else if (t1 < 0) { // open edge: is it the bottom of its wall?
      if (tc(t0, 2) > Math.max(V[a * 3 + 2], V[b * 3 + 2]) + 0.02 && zOk(Math.min(V[a * 3 + 2], V[b * 3 + 2]))) inT = t0;
    }
    if (inT < 0) continue;
    const ax = V[a * 3], ay = V[a * 3 + 1], az = V[a * 3 + 2], bx = V[b * 3], by = V[b * 3 + 1], bz = V[b * 3 + 2];
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    // move points inward, across the edge and into the area (up to 0.4 mm), so the whole tip
    // lands on the surface instead of hanging over the edge
    let c = 0; for (let k = 0; k < 3; k++) { const w = vid[inT * 3 + k]; if (w !== a && w !== b) c = w; }
    const ex = (bx - ax) / len, ey = (by - ay) / len, ez = (bz - az) / len;
    let px = V[c * 3] - ax, py = V[c * 3 + 1] - ay, pz = V[c * 3 + 2] - az;
    const dot = px * ex + py * ey + pz * ez; px -= ex * dot; py -= ey * dot; pz -= ez * dot;
    const pd = Math.hypot(px, py, pz), m = pd > 1e-6 ? Math.min(0.4, pd * 0.45) / pd : 0;
    const hxy = Math.hypot(px, py), flatIn = hxy > 0.5 * pd && qual[inT];
    const n = Math.max(1, Math.round(len / (s * 0.8)));
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n;
      const ex0 = ax + (bx - ax) * f, ey0 = ay + (by - ay) * f, ez0 = az + (bz - az) * f;
      if (flatIn) { // edge of a downward area: centre across its local width
        const [x, y] = inset(ex0, ey0, px / hxy, py / hxy, (X, Y) => areaZ(X, Y, ez0) !== null);
        const z = areaZ(x, y, ez0);
        if (z !== null) { if (zOk(z)) add(x, y, z, 1, s * 0.8, false, inT); }
        else if (zOk(ez0 + pz * m)) add(ex0 + px * m, ey0 + py * m, ez0 + pz * m, 1, s * 0.8, false, inT);
      } else { // rim of a wall: a small step up the wall
        const x = ex0 + px * m, y = ey0 + py * m, z = ez0 + pz * m;
        if (zOk(z)) add(x, y, z, 1, s * 0.8, false, inT);
      }
    }
  }
  // 2b/4. the cut face: outline (inset) and inside
  if (cut > 0 && o.lifted) {
    const segs = [];
    for (let t = 0; t < nT; t++) {
      const i = t * 9, P = [0, 1, 2].map((k) => [pos[i + k * 3], pos[i + k * 3 + 1], pos[i + k * 3 + 2]]);
      const hit = [];
      for (let k = 0; k < 3; k++) {
        const p = P[k], q = P[(k + 1) % 3];
        if ((p[2] - cut) * (q[2] - cut) < 0) { const f = (cut - p[2]) / (q[2] - p[2]); hit.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); }
      }
      if (hit.length === 2) segs.push([hit[0][0], hit[0][1], hit[1][0], hit[1][1], NX[t], NY[t]]);
    }
    for (const [x0, y0, x1, y1, nx, ny] of segs) {
      const len = Math.hypot(x1 - x0, y1 - y0), nl = Math.hypot(nx, ny) || 1;
      const n = Math.max(1, Math.round(len / (s * 0.8)));
      for (let k = 0; k < n; k++) {
        const f = (k + 0.5) / n;
        const [x, y] = inset(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, -nx / nl, -ny / nl, solidAtCut);
        add(x, y, cut, 1, s * 0.8, true);
      }
    }
    // inside: scanlines every s, even-odd fill
    let y0 = Infinity, y1 = -Infinity;
    for (const g of segs) { y0 = Math.min(y0, g[1], g[3]); y1 = Math.max(y1, g[1], g[3]); }
    for (let y = y0 + s / 2; y < y1; y += s) {
      const xs = [];
      for (const [ax, ay, bx, by] of segs) if ((ay - y) * (by - y) < 0) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = xs[k] + s / 2; x < xs[k + 1] - 0.3; x += s) add(x, y, cut, 3, s, true);
    }
  }
  // 3. fill downward-facing areas evenly (random points, thinned below)
  for (let t = 0; t < nT; t++) {
    if (!qual[t]) continue;
    let k = (AREA[t] * 4) / (s * s);
    k = Math.floor(k) + (rnd() < k - Math.floor(k) ? 1 : 0);
    const i = t * 9;
    for (let j = 0; j < k; j++) {
      let u = rnd(), v = rnd(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      add(pos[i] + (pos[i + 3] - pos[i]) * u + (pos[i + 6] - pos[i]) * v, pos[i + 1] + (pos[i + 4] - pos[i + 1]) * u + (pos[i + 7] - pos[i + 1]) * v,
        pos[i + 2] + (pos[i + 5] - pos[i + 2]) * u + (pos[i + 8] - pos[i + 2]) * v, 2, s, false, t);
    }
  }

  // ---- thin out: most important first, lowest first ----
  cand.sort((a, b) => a.pri - b.pri || a.z - b.z);
  const cell = s / 2, grid = new Map(), kept = [];
  const ck = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (const c of cand) {
    const gx = Math.floor(c.x / cell), gy = Math.floor(c.y / cell), gz = Math.floor(c.z / cell), R = Math.ceil(c.r / cell);
    let ok = true;
    for (let dz = -R; dz <= R && ok; dz++) for (let dy = -R; dy <= R && ok; dy++) for (let dx = -R; dx <= R && ok; dx++) {
      const l = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
      if (l) for (const p of l) if ((p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (p.z - c.z) ** 2 < c.r * c.r) { ok = false; break; }
    }
    if (!ok) continue;
    const key = ck(c.x, c.y, c.z);
    (grid.get(key) || grid.set(key, []).get(key)).push(c);
    kept.push(c);
  }

  const pts = [];
  for (const c of kept) {
    const P = { x: c.x, y: c.y, z: c.z, nx: +c.nx.toFixed(3), ny: +c.ny.toFixed(3), nz: +c.nz.toFixed(3), zb: null };
    if (c.cut) { pts.push(P); continue; }
    const [tx, ty, tz] = tipBase(P, o);
    if (tz <= (cut > 0 ? cut : 0) - (o.lifted ? liftFor(o) : 0) + 0.3) continue; // tip would reach the plate
    const zb = below(tx, ty, tz + 0.05);
    if (zb === null) { if (o.lifted || c.z > 0.05) pts.push(P); continue; }
    if (!o.internal || tz - zb < o.minGap) continue; // would have to stand on the model (or no room)
    P.zb = zb;
    pts.push(P);
  }
  return pts;
}

// ---- solids ----
// Closed solid of revolution around (x, y): profile = [[r, z], ...] bottom to top.
function revolve(out, x, y, prof, seg = 8) {
  const ring = (r, z) => Array.from({ length: seg }, (_, k) => { const a = (k / seg) * Math.PI * 2; return [x + r * Math.cos(a), y + r * Math.sin(a), z]; });
  const rings = prof.map(([r, z]) => ring(r, z));
  const tri = (a, b, c) => out.push(...a, ...b, ...c);
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < seg; k++) {
    const a = rings[i][k], b = rings[i][(k + 1) % seg], c = rings[i + 1][(k + 1) % seg], d = rings[i + 1][k];
    tri(a, b, c); tri(a, c, d);
  }
  const z0 = prof[0][1], z1 = prof[prof.length - 1][1];
  for (let k = 0; k < seg; k++) {
    tri([x, y, z0], rings[0][(k + 1) % seg], rings[0][k]);
    tri([x, y, z1], rings[rings.length - 1][k], rings[rings.length - 1][(k + 1) % seg]);
  }
}
// closed cylinder between two points (cross braces)
function strut(out, a, b, r, seg = 6) { frustum(out, a, b, r, r, seg); }
// closed cone frustum from a (radius ra) to b (radius rb)
function frustum(out, a, b, ra, rb, seg = 8) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d);
  if (L < 1e-6) return;
  d[0] /= L; d[1] /= L; d[2] /= L;
  const t = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let u = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]];
  const ul = Math.hypot(...u); u = u.map((v) => v / ul);
  const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]; // d x u, so u x v = d
  const ring = (p, r) => Array.from({ length: seg }, (_, k) => { const an = (k / seg) * Math.PI * 2, c = Math.cos(an) * r, s = Math.sin(an) * r; return [p[0] + u[0] * c + v[0] * s, p[1] + u[1] * c + v[1] * s, p[2] + u[2] * c + v[2] * s]; });
  const A = ring(a, ra), B = ring(b, rb);
  const tri = (p, q, w) => out.push(...p, ...q, ...w);
  for (let k = 0; k < seg; k++) {
    const k1 = (k + 1) % seg;
    tri(A[k], A[k1], B[k1]); tri(A[k], B[k1], B[k]);
    tri(a, A[k1], A[k]); tri(b, B[k], B[k1]);
  }
}
// closed box (raft pieces)
function box(out, x0, y0, z0, x1, y1, z1) {
  const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const q = (a, b, c, d) => out.push(...P[a], ...P[b], ...P[c], ...P[a], ...P[c], ...P[d]);
  q(0, 3, 2, 1); q(4, 5, 6, 7); q(0, 1, 5, 4); q(1, 2, 6, 5); q(2, 3, 7, 6); q(3, 0, 4, 7);
}

// Lowest model surface above each 0.5 mm cell (conservative: a triangle's lowest z over its whole
// footprint). A support part at (x, y, z) is clear of the model if z is well below this.
const underCache = new WeakMap();
function underMap(pos) {
  let m = underCache.get(pos);
  if (m) return m;
  // lowest model z per 0.5 mm cell, from the real surface height inside the cell (a big tilted
  // triangle must not lend its lowest corner to every cell it passes over)
  const c = 0.5, g = new Map();
  const put = (x, y, z) => { const k = Math.floor(x / c) * 100003 + Math.floor(y / c), v = g.get(k); if (v === undefined || z < v) g.set(k, z); };
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    // edges (also covers walls and slivers)
    for (const [px, py, pz, qx, qy, qz] of [[ax, ay, az, bx, by, bz], [bx, by, bz, cx, cy, cz], [cx, cy, cz, ax, ay, az]]) {
      const n = Math.max(1, Math.ceil(Math.hypot(qx - px, qy - py) / (c * 0.5)));
      for (let k = 0; k <= n; k++) { const t = k / n; put(px + (qx - px) * t, py + (qy - py) * t, pz + (qz - pz) * t); }
    }
    // inside: the plane height at the cell corners that lie in the triangle
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-9) continue;
    const x0 = Math.floor(Math.min(ax, bx, cx) / c), x1 = Math.ceil(Math.max(ax, bx, cx) / c);
    const y0 = Math.floor(Math.min(ay, by, cy) / c), y1 = Math.ceil(Math.max(ay, by, cy) / c);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const X = x * c, Y = y * c;
      const l1 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d, l2 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d, l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const z = l1 * az + l2 * bz + l3 * cz;
      // a corner is shared by the 4 cells around it
      for (const [ox, oy] of [[0.25, 0.25], [-0.25, 0.25], [0.25, -0.25], [-0.25, -0.25]]) put(X + ox * c, Y + oy * c, z);
    }
  }
  m = (x, y) => { const v = g.get(Math.floor(x / c) * 100003 + Math.floor(y / c)); return v === undefined ? Infinity : v; };
  underCache.set(pos, m);
  return m;
}

// Geometry for all supports of a model, in model coordinates. plateZ = model-local z of the plate.
// o.tree: neighbouring pillars merge into one trunk (fewer, stronger columns, less resin), when the
// branches and trunk stay clear of the model (o.modelPos is used for that check).
export function supportGeometry(points, o, plateZ) {
  const out = [];
  const scale = o.pillarScale || 1;
  const tr = o.tipD / 2, pr = (o.pillarD / 2) * scale, fr = Math.max(pr, o.footD / 2);
  const raft = o.raft && o.raft !== 'none';
  const base = raft ? plateZ + o.raftT - 0.05 : plateZ; // pillars start on top of the raft
  const under = o.modelPos ? underMap(o.modelPos) : () => Infinity;
  const clear = (x, y, z) => z < under(x, y) - 0.4;
  const plateTops = []; // tops of pillars that go down to the plate
  for (const p of points) {
    const onPlate = p.zb === null || p.zb === undefined;
    const bot = onPlate ? base : p.zb - 0.25;
    let [tx, ty, tz] = tipBase(p, o);
    if (tz - bot < 0.6) { // too close to the plate for a full tip: straight short support
      tx = p.x; ty = p.y; tz = Math.max(bot + 0.3, p.z - (p.z - bot) * 0.45);
      if (p.z + 0.25 - bot <= 0.2) continue;
    }
    // tip: from the pillar top to just inside the surface (0.25 mm, so it bonds)
    const dl = Math.hypot(p.x - tx, p.y - ty, p.z - tz) || 1;
    const sink = 0.25 / dl;
    frustum(out, [tx, ty, tz - pr * 0.3], [p.x + (p.x - tx) * sink, p.y + (p.y - ty) * sink, p.z + (p.z - tz) * sink], pr, tr);
    if (onPlate) plateTops.push({ x: tx, y: ty, z: tz });
    else {
      const tl = Math.min(o.tipLen, (tz - bot) * 0.45);
      revolve(out, tx, ty, [[tr, bot], [pr, bot + tl], [pr, tz]]);
    }
  }
  // group into trees: up to 6 tops within the merge distance share a trunk
  const columns = []; // { x, y, z1, r } vertical columns standing on the plate
  const used = new Uint8Array(plateTops.length);
  if (o.tree) {
    const D = o.treeDist || 4;
    const order = plateTops.map((_, i) => i).sort((a, b) => plateTops[b].z - plateTops[a].z);
    for (const i of order) {
      if (used[i]) continue;
      const a = plateTops[i];
      const group = [i];
      for (const j of order) if (j !== i && !used[j] && group.length < 6 && Math.hypot(plateTops[j].x - a.x, plateTops[j].y - a.y) < D) group.push(j);
      if (group.length < 2) continue;
      const cx = group.reduce((s, k) => s + plateTops[k].x, 0) / group.length, cy = group.reduce((s, k) => s + plateTops[k].y, 0) / group.length;
      const reach = Math.max(...group.map((k) => Math.hypot(plateTops[k].x - cx, plateTops[k].y - cy)));
      const jz = Math.min(...group.map((k) => plateTops[k].z)) - reach - 0.6; // branches at ~45°
      if (jz < base + 2) continue; // too low for a tree
      // branches and trunk must not run through the model
      let ok = clear(cx, cy, jz + 0.3);
      for (const k of group) for (let f = 0.25; f < 1 && ok; f += 0.25) { const t = plateTops[k]; ok = clear(t.x + (cx - t.x) * f, t.y + (cy - t.y) * f, t.z + (jz - t.z) * f); }
      if (!ok) continue;
      const trunkR = Math.min(pr * 2, pr * (1 + 0.25 * (group.length - 1)));
      for (const k of group) { used[k] = 1; const t = plateTops[k]; frustum(out, [t.x, t.y, t.z + pr * 0.3], [cx, cy, jz], pr, pr * 1.1); }
      revolve(out, cx, cy, [[trunkR, jz - 0.1], [trunkR * 0.9, jz + 0.6], [pr * 0.8, jz + 1.0]]); // knuckle
      columns.push({ x: cx, y: cy, z1: jz, r: trunkR });
    }
  }
  plateTops.forEach((t, i) => { if (!used[i]) columns.push({ x: t.x, y: t.y, z1: t.z, r: pr }); });
  const pillars = [];
  for (const c of columns) {
    const H = c.z1 - base;
    const footH = raft ? Math.min(0.4, H * 0.1) : Math.min(0.6, H * 0.15);
    revolve(out, c.x, c.y, [[raft ? c.r * 1.3 : Math.max(fr, c.r * 1.3), base], [c.r, base + footH], [c.r, c.z1]]);
    pillars.push({ x: c.x, y: c.y, z0: base + footH, z1: c.z1 });
  }
  // cross braces: zig-zag struts between neighbouring pillars
  if (o.brace && pillars.length > 1) {
    const maxD = o.spacing * 1.6, done = new Set();
    pillars.forEach((a, i) => {
      const near = pillars.map((b, j) => [j, Math.hypot(b.x - a.x, b.y - a.y)]).filter(([j, d]) => j !== i && d < maxD).sort((p, q) => p[1] - q[1]).slice(0, 2);
      for (const [j] of near) {
        const key = i < j ? `${i},${j}` : `${j},${i}`;
        if (done.has(key)) continue;
        done.add(key);
        const b = pillars[j];
        const z0 = Math.max(a.z0, b.z0) + 0.5, z1 = Math.min(a.z1, b.z1) - 0.5;
        let flip = false;
        for (let z = z0; z + o.braceH <= z1; z += o.braceH) {
          const [p, q] = flip ? [b, a] : [a, b];
          strut(out, [p.x, p.y, z], [q.x, q.y, z + o.braceH], o.braceD / 2);
          flip = !flip;
        }
      }
    });
  }
  // rafts
  if (raft && pillars.length) {
    const t = o.raftT, R = o.raftR;
    if (o.raft === 'mini') {
      for (const p of pillars) revolve(out, p.x, p.y, [[R, plateZ], [R, plateZ + t * 0.5], [R - t * 0.5, plateZ + t]], 16);
    } else { // full raft: one slab under all the pillars (0.5 mm grid, rows of boxes)
      const c = 0.5;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pillars) { x0 = Math.min(x0, p.x - R); x1 = Math.max(x1, p.x + R); y0 = Math.min(y0, p.y - R); y1 = Math.max(y1, p.y + R); }
      const w = Math.ceil((x1 - x0) / c), h = Math.ceil((y1 - y0) / c);
      const g = new Uint8Array(w * h);
      const rc = Math.ceil(R / c);
      for (const p of pillars) {
        const gx = Math.floor((p.x - x0) / c), gy = Math.floor((p.y - y0) / c);
        for (let dy = -rc; dy <= rc; dy++) for (let dx = -rc; dx <= rc; dx++) {
          const X = gx + dx, Y = gy + dy;
          if (X >= 0 && Y >= 0 && X < w && Y < h && (dx * dx + dy * dy) * c * c <= R * R) g[Y * w + X] = 1;
        }
      }
      // one box per run of filled cells in each row
      for (let y = 0; y < h; y++) {
        let x = 0;
        while (x < w) {
          if (!g[y * w + x]) { x++; continue; }
          let e = x; while (e < w && g[y * w + e]) e++;
          box(out, x0 + x * c, y0 + y * c - 0.01, plateZ, x0 + e * c, y0 + (y + 1) * c + 0.01, plateZ + t);
          x = e;
        }
      }
    }
  }
  return new Float32Array(out);
}

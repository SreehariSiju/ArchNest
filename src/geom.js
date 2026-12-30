// In-place mesh orientation helpers on non-indexed position arrays.

export function applyRotation(pos, m) { // m: 3x3 row-major
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    pos[i] = m[0] * x + m[1] * y + m[2] * z;
    pos[i + 1] = m[3] * x + m[4] * y + m[5] * z;
    pos[i + 2] = m[6] * x + m[7] * y + m[8] * z;
  }
}

// Rotation matrix that maps unit vector a onto unit vector b.
export function rotBetween(a, b) {
  const [ax, ay, az] = a, [bx, by, bz] = b;
  const vx = ay * bz - az * by, vy = az * bx - ax * bz, vz = ax * by - ay * bx;
  const c = ax * bx + ay * by + az * bz;
  if (c < -0.999999) { // opposite: 180 deg about any perpendicular axis
    const p = Math.abs(ax) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    let ux = ay * p[2] - az * p[1], uy = az * p[0] - ax * p[2], uz = ax * p[1] - ay * p[0];
    const l = Math.hypot(ux, uy, uz); ux /= l; uy /= l; uz /= l;
    return [2 * ux * ux - 1, 2 * ux * uy, 2 * ux * uz, 2 * uy * ux, 2 * uy * uy - 1, 2 * uy * uz, 2 * uz * ux, 2 * uz * uy, 2 * uz * uz - 1];
  }
  const k = 1 / (1 + c);
  return [
    vx * vx * k + c, vx * vy * k - vz, vx * vz * k + vy,
    vy * vx * k + vz, vy * vy * k + c, vy * vz * k - vx,
    vz * vx * k - vy, vz * vy * k + vx, vz * vz * k + c,
  ];
}

// Put the largest flat face of the model down onto the plate.
export function layFlat(pos) {
  const buckets = new Map();
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const wx = pos[i + 6] - pos[i], wy = pos[i + 7] - pos[i + 1], wz = pos[i + 8] - pos[i + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-12) continue;
    nx /= l; ny /= l; nz /= l;
    const d = nx * pos[i] + ny * pos[i + 1] + nz * pos[i + 2];
    const key = `${Math.round(nx * 25)},${Math.round(ny * 25)},${Math.round(nz * 25)},${Math.round(d / 0.4)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { a: 0, x: 0, y: 0, z: 0, d: 0 }));
    const a = l / 2;
    b.a += a; b.d += d * a; b.x += nx * a; b.y += ny * a; b.z += nz * a;
  }
  let best = null;
  for (const b of buckets.values()) if (!best || b.a > best.a) best = b;
  if (!best) return pos;
  const l = Math.hypot(best.x, best.y, best.z);
  applyRotation(pos, rotBetween([best.x / l, best.y / l, best.z / l], [0, 0, -1]));
  return trueUp(pos, -best.d / best.a);
}
// The bucket above holds only part of a scanned base, which leaves the model tilted by about 0.1 degree
// (up to 0.4 mm over an arch). Fit a plane through the whole base (all faces looking down near height z)
// and turn the model onto that.
function trueUp(pos, z) {
  for (const near of [0.8, 0.4, 0.25]) {
    let w = 0, sx = 0, sy = 0, sz = 0, xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
    for (let i = 0; i < pos.length; i += 9) {
      const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
      const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
      if (l < 1e-12 || nz > -0.97 * l) continue;
      if (Math.abs((pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3 - z) > near) continue;
      for (let e = 0; e < 3; e++) { // edge midpoints: exact for a plane fit over the triangle
        const a = i + e * 3, b = i + ((e + 1) % 3) * 3, m = l / 6;
        const x = (pos[a] + pos[b]) / 2, y = (pos[a + 1] + pos[b + 1]) / 2, h = (pos[a + 2] + pos[b + 2]) / 2 - z;
        w += m; sx += m * x; sy += m * y; sz += m * h; xx += m * x * x; xy += m * x * y; yy += m * y * y; xz += m * x * h; yz += m * y * h;
      }
    }
    if (!w) break;
    const cx = sx / w, cy = sy / w, cz = sz / w;
    xx = xx / w - cx * cx; yy = yy / w - cy * cy; xy = xy / w - cx * cy; xz = xz / w - cx * cz; yz = yz / w - cy * cz;
    const det = xx * yy - xy * xy;
    if (!(det > 1)) break; // too small or too narrow to say
    const a = (xz * yy - yz * xy) / det, b = (yz * xx - xz * xy) / det, l = Math.hypot(a, b, 1);
    if (Math.hypot(a, b) > 0.03) break; // not the same face any more
    const M = rotBetween([a / l, b / l, -1 / l], [0, 0, -1]);
    applyRotation(pos, M);
    z = M[6] * cx + M[7] * cy + M[8] * (z + cz);
  }
  return pos;
}

export function flip(pos) { // 180 deg about X
  applyRotation(pos, [1, 0, 0, 0, -1, 0, 0, 0, -1]);
  return pos;
}

// Footprint bbox centre to (0,0), bottom to z=0.
export function recenter(pos) {
  let a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < a[k]) a[k] = v; if (v > b[k]) b[k] = v; }
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, cz = a[2];
  for (let i = 0; i < pos.length; i += 3) { pos[i] -= cx; pos[i + 1] -= cy; pos[i + 2] -= cz; }
  return { sx: b[0] - a[0], sy: b[1] - a[1], sz: b[2] - a[2] };
}

// Scans are often exported as several overlapping shells (base + teeth), and some of them come out
// inside-out. The slicer counts surface crossings, so an inside-out shell cancels the solid around it
// and leaves a void in the print. Turn every closed inside-out shell the right way round (a closed
// shell fully inside another one is left alone: that is the cavity of a hollowed model).
// Returns the number of shells flipped. Works in place.
export function fixShells(pos) {
  const nT = pos.length / 9;
  if (!nT) return 0;
  const ids = new Map(), par = [], tv = new Int32Array(nT * 3);
  const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const i = t * 9 + k * 3, key = `${pos[i]},${pos[i + 1]},${pos[i + 2]}`;
    let v = ids.get(key);
    if (v === undefined) { v = par.length; par.push(v); ids.set(key, v); }
    tv[t * 3 + k] = v;
  }
  for (let t = 0; t < nT; t++) { const a = find(tv[t * 3]); par[find(tv[t * 3 + 1])] = a; par[find(tv[t * 3 + 2])] = a; }
  const vol = new Map(), open = new Set(), edges = new Map();
  for (let t = 0; t < nT; t++) {
    const s = find(tv[t * 3]), i = t * 9;
    const v = pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 5] * pos[i + 7]) - pos[i + 1] * (pos[i + 3] * pos[i + 8] - pos[i + 5] * pos[i + 6]) + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 4] * pos[i + 6]);
    vol.set(s, (vol.get(s) || 0) + v);
    for (let k = 0; k < 3; k++) { // directed edge a->b must be matched by b->a in a closed, consistent shell
      const a = tv[t * 3 + k], b = tv[t * 3 + ((k + 1) % 3)];
      const key = a < b ? a * 4194304 + b : b * 4194304 + a;
      edges.set(key, (edges.get(key) || 0) + (a < b ? 1 : -1));
    }
  }
  for (const [key, c] of edges) if (c !== 0) open.add(find(Math.floor(key / 4194304)));
  const flipS = new Set();
  for (const [s, v] of vol) if (v < 0 && !open.has(s)) flipS.add(s);
  if (!flipS.size) return 0;
  for (let t = 0; t < nT; t++) {
    if (!flipS.has(find(tv[t * 3]))) continue;
    const i = t * 9;
    for (let k = 0; k < 3; k++) { const x = pos[i + 3 + k]; pos[i + 3 + k] = pos[i + 6 + k]; pos[i + 6 + k] = x; }
  }
  return flipS.size;
}

// ---------- repair on import ----------
// Cleans a triangle soup in place where it can and returns a (possibly longer) array:
//  - drops degenerate triangles (two corners the same, or no area) and exact duplicates
//  - makes neighbouring triangles agree on which side is outside (flips the odd ones)
//  - fills holes (open edge loops, up to 4000 corners each) with ear-clipped triangles
//  - then turns closed inside-out shells the right way round (fixShells)
// Returns { pos, removed, flipped, holes, shells }.
export function repairMesh(pos) {
  const nT0 = pos.length / 9;
  // weld corners with identical coordinates (typed hash table on the float bits)
  const bits = new Uint32Array(pos.buffer, pos.byteOffset, pos.length);
  let size = 1; while (size < nT0 * 6) size <<= 1;
  const table = new Int32Array(size).fill(-1), mask = size - 1;
  const P = new Float32Array(pos.length), PB = new Uint32Array(P.buffer);
  const corner = new Int32Array(nT0 * 3);
  let nV = 0;
  for (let c = 0; c < nT0 * 3; c++) {
    const x = bits[c * 3], y = bits[c * 3 + 1], z = bits[c * 3 + 2];
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for (;;) {
      const v = table[h];
      if (v < 0) { table[h] = nV; PB[nV * 3] = x; PB[nV * 3 + 1] = y; PB[nV * 3 + 2] = z; corner[c] = nV++; break; }
      if (PB[v * 3] === x && PB[v * 3 + 1] === y && PB[v * 3 + 2] === z) { corner[c] = v; break; }
      h = (h + 1) & mask;
    }
  }
  // drop degenerate and duplicate triangles
  const tri = [];
  const tsize = size, ttab = new Int32Array(tsize).fill(-1);
  let removed = 0;
  for (let t = 0; t < nT0; t++) {
    const a = corner[t * 3], b = corner[t * 3 + 1], c = corner[t * 3 + 2];
    if (a === b || b === c || a === c) { removed++; continue; }
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const wx = P[c * 3] - P[a * 3], wy = P[c * 3 + 1] - P[a * 3 + 1], wz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    if (nx * nx + ny * ny + nz * nz < 1e-14) { removed++; continue; }
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
    let h = (Math.imul(lo, 73856093) ^ Math.imul(mid, 19349663) ^ Math.imul(hi, 83492791)) & mask, dup = false;
    for (;;) {
      const o = ttab[h];
      if (o < 0) { ttab[h] = tri.length / 3; break; }
      const p0 = tri[o * 3], p1 = tri[o * 3 + 1], p2 = tri[o * 3 + 2];
      if (Math.min(p0, p1, p2) === lo && Math.max(p0, p1, p2) === hi && p0 + p1 + p2 === a + b + c) { dup = true; break; }
      h = (h + 1) & mask;
    }
    if (dup) { removed++; continue; }
    tri.push(a, b, c);
  }
  // undirected edges: first two triangles on each, and how many there are
  const nT = tri.length / 3;
  const E = edgeTable(tri);
  const { e0, e1, en } = E;
  // make neighbouring triangles agree on which side is outside
  const hasDir = (t, a, b) => { for (let k = 0; k < 3; k++) if (tri[t * 3 + k] === a && tri[t * 3 + ((k + 1) % 3)] === b) return true; return false; };
  const done = new Uint8Array(nT);
  let flipped = 0;
  for (let s = 0; s < nT; s++) {
    if (done[s]) continue;
    done[s] = 1;
    const stack = [s];
    while (stack.length) {
      const t = stack.pop();
      for (let k = 0; k < 3; k++) {
        const a = tri[t * 3 + k], b = tri[t * 3 + ((k + 1) % 3)];
        const e = E.get(a, b);
        if (en[e] !== 2) continue;
        const o = e0[e] === t ? e1[e] : e0[e];
        if (done[o]) continue;
        done[o] = 1;
        if (hasDir(o, a, b)) { const x = tri[o * 3 + 1]; tri[o * 3 + 1] = tri[o * 3 + 2]; tri[o * 3 + 2] = x; flipped++; }
        stack.push(o);
      }
    }
  }
  // holes: edges on only one triangle, chained into loops
  const next = new Map();
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const a = tri[t * 3 + k], b = tri[t * 3 + ((k + 1) % 3)];
    if (en[E.get(a, b)] === 1) { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); }
  }
  let holes = 0;
  const add = [];
  for (const start of [...next.keys()]) {
    while (next.get(start)?.length) {
      const loop = [start];
      let cur = next.get(start).pop();
      let guard = 0;
      while (cur !== start && guard++ < 200000) {
        loop.push(cur);
        const l = next.get(cur);
        if (!l || !l.length) break;
        cur = l.pop();
      }
      if (cur !== start || loop.length < 3 || loop.length > 4000) continue;
      // the fill goes the other way round than the open edges
      const f = earClip(loop.reverse(), P);
      if (f) { add.push(...f); holes++; }
    }
  }
  const all = add.length ? tri.concat(add) : tri;
  const shells = flipInsideOut(all, P);
  const out = new Float32Array(all.length * 3);
  for (let i = 0; i < all.length; i++) { const v = all[i]; out[i * 3] = P[v * 3]; out[i * 3 + 1] = P[v * 3 + 1]; out[i * 3 + 2] = P[v * 3 + 2]; }
  return { pos: out, removed, flipped, holes, shells, capTris: add.length / 3 }; // the hole caps are the last capTris triangles
}

// Undirected edges of an indexed mesh in a typed hash table: get(a, b) -> edge index;
// e0 / e1 = first two triangles on the edge, en = how many triangles use it, ea = one end.
function edgeTable(tri) {
  const nT = tri.length / 3;
  let size = 1; while (size < nT * 4) size <<= 1;
  const mask = size - 1, slot = new Int32Array(size).fill(-1);
  const cap = nT * 3;
  const ea = new Int32Array(cap), eb = new Int32Array(cap), e0 = new Int32Array(cap), e1 = new Int32Array(cap).fill(-1), en = new Int32Array(cap);
  let n = 0;
  const look = (a, b, add, t) => {
    const lo = a < b ? a : b, hi = a < b ? b : a;
    let h = (Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663)) & mask;
    for (;;) {
      const e = slot[h];
      if (e < 0) { if (!add) return -1; slot[h] = n; ea[n] = lo; eb[n] = hi; e0[n] = t; en[n] = 1; return n++; }
      if (ea[e] === lo && eb[e] === hi) { if (add) { if (en[e] === 1) e1[e] = t; en[e]++; } return e; }
      h = (h + 1) & mask;
    }
  };
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) look(tri[t * 3 + k], tri[t * 3 + ((k + 1) % 3)], true, t);
  return { get: (a, b) => look(a, b, false, 0), e0: e0.subarray(0, n), e1: e1.subarray(0, n), en: en.subarray(0, n), ea: ea.subarray(0, n) };
}

// fixShells on an indexed mesh: closed shells with negative volume are turned round. In place.
function flipInsideOut(tri, P) {
  const nT = tri.length / 3, nV = P.length / 3;
  const par = new Int32Array(nV); for (let i = 0; i < nV; i++) par[i] = i;
  const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  for (let t = 0; t < nT; t++) { const a = find(tri[t * 3]); par[find(tri[t * 3 + 1])] = a; par[find(tri[t * 3 + 2])] = find(tri[t * 3]); }
  const vol = new Map(), E = edgeTable(tri), bal = new Int32Array(E.en.length);
  for (let t = 0; t < nT; t++) {
    const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3, s = find(tri[t * 3]);
    const v = P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
    vol.set(s, (vol.get(s) || 0) + v);
    for (let k = 0; k < 3; k++) {
      const x = tri[t * 3 + k], y = tri[t * 3 + ((k + 1) % 3)];
      bal[E.get(x, y)] += x < y ? 1 : -1;
    }
  }
  const open = new Set();
  for (let e = 0; e < bal.length; e++) if (bal[e] !== 0) open.add(find(E.ea[e]));
  // a closed inside-out shell that sits wholly inside a bigger right-way-round shell is the cavity
  // of a model that was hollowed on purpose: keep it. Others are turned round.
  const box = new Map();
  for (let t = 0; t < nT; t++) {
    const s = find(tri[t * 3]);
    let bb = box.get(s);
    if (!bb) box.set(s, bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    for (let k = 0; k < 3; k++) { const i = tri[t * 3 + k] * 3; for (let d = 0; d < 3; d++) { const v = P[i + d]; if (v < bb[d]) bb[d] = v; if (v > bb[d + 3]) bb[d + 3] = v; } }
  }
  const inside = (a, b) => a[0] > b[0] && a[1] > b[1] && a[2] > b[2] && a[3] < b[3] && a[4] < b[4] && a[5] < b[5];
  const isCavity = (s, v) => { for (const [o, w] of vol) if (o !== s && w > -v && !open.has(o) && inside(box.get(s), box.get(o))) return true; return false; };
  const flipS = new Set();
  for (const [s, v] of vol) if (v < 0 && !open.has(s) && !isCavity(s, v)) flipS.add(s);
  if (!flipS.size) return 0;
  for (let t = 0; t < nT; t++) if (flipS.has(find(tri[t * 3]))) { const x = tri[t * 3 + 1]; tri[t * 3 + 1] = tri[t * 3 + 2]; tri[t * 3 + 2] = x; }
  return flipS.size;
}

// Triangulate a closed 3D loop (vertex ids into P) by ear clipping in its best-fit plane.
function earClip(loop, P) {
  let nx = 0, ny = 0, nz = 0; // Newell normal
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i] * 3, b = loop[(i + 1) % loop.length] * 3;
    nx += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
    ny += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
    nz += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
  }
  const L = Math.hypot(nx, ny, nz);
  if (L < 1e-12) return null;
  nx /= L; ny /= L; nz /= L;
  // 2D basis in the plane
  let ux = Math.abs(nx) < 0.9 ? 1 : 0, uy = ux ? 0 : 1, uz = 0;
  const d = ux * nx + uy * ny + uz * nz; ux -= d * nx; uy -= d * ny; uz -= d * nz;
  const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  const X = new Float64Array(loop.length), Y = new Float64Array(loop.length);
  loop.forEach((id, i) => { const p = id * 3; X[i] = P[p] * ux + P[p + 1] * uy + P[p + 2] * uz; Y[i] = P[p] * vx + P[p + 1] * vy + P[p + 2] * vz; });
  const idx = loop.map((_, i) => i);
  const cross = (a, b, c) => (X[b] - X[a]) * (Y[c] - Y[a]) - (Y[b] - Y[a]) * (X[c] - X[a]);
  const inside = (p, a, b, c) => cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  const out = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < loop.length * loop.length) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cross(a, b, c) <= 1e-12) continue; // reflex or flat corner
      let ok = true;
      for (const p of idx) if (p !== a && p !== b && p !== c && inside(p, a, b, c)) { ok = false; break; }
      if (!ok) continue;
      out.push(loop[a], loop[b], loop[c]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) { // no clean ear (twisted loop): fan the rest so the hole still closes
      for (let i = 1; i + 1 < idx.length; i++) out.push(loop[idx[0]], loop[idx[i]], loop[idx[i + 1]]);
      idx.length = 0;
    }
  }
  if (idx.length === 3) out.push(loop[idx[0]], loop[idx[1]], loop[idx[2]]);
  return out;
}

// Base check: does the bottom of the arch rest on the plate? The outline seen from above is compared with what
// touches the plate: every spot of the outline needs some contact within about 7 mm. Teeth and gums that lean
// out over the base are fine (they are never that far from it); a piece of the arch whose bottom hangs above
// the plate is not.
// arch: the model has the size of a dental arch. Anything else (crowns, rings, parts) is not judged.
// cutH: the lowest cut that puts the whole bottom on the plate (0 = already there, null = no cut does it).
// Up to SEAT mm is no real unevenness (scan noise, a speck under the base).
export const SEAT = 0.3;
const FULL = 0.9, TOUCH = 0.15;
export function archBase(pos, cell = 0.5) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zMax = -Infinity, zMin = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]);
    zMax = Math.max(zMax, pos[i + 2]); zMin = Math.min(zMin, pos[i + 2]);
  }
  const height = zMax - zMin, long = Math.max(x1 - x0, y1 - y0), short = Math.min(x1 - x0, y1 - y0);
  const arch = long >= 40 && long <= 110 && short >= 28 && height >= 5 && height <= 45;
  const W = Math.max(1, Math.ceil((x1 - x0) / cell) + 1), H = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
  const lo = new Float32Array(W * H).fill(Infinity); // lowest surface over each cell
  const put = (cx, cy, z) => { const k = cy * W + cx; if (z < lo[k]) lo[k] = z; };
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) put(Math.floor((x - x0) / cell), Math.floor((y - y0) / cell), z);
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue; // seen edge-on from above
    const i0 = Math.floor((Math.min(ax, bx, cx) - x0) / cell), i1 = Math.floor((Math.max(ax, bx, cx) - x0) / cell);
    const j0 = Math.floor((Math.min(ay, by, cy) - y0) / cell), j1 = Math.floor((Math.max(ay, by, cy) - y0) / cell);
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const px = x0 + (k + 0.5) * cell, py = y0 + (j + 0.5) * cell;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      put(k, j, l1 * az + l2 * bz + l3 * cz);
    }
  }
  // summed-area tables: how many cells of a window are outline / rest on the plate
  const R = Math.round(7 / cell), W1 = W + 1;
  const sum = (test) => {
    const t = new Int32Array(W1 * (H + 1));
    for (let j = 0; j < H; j++) for (let k = 0, row = 0; k < W; k++) { row += test(lo[j * W + k]) ? 1 : 0; t[(j + 1) * W1 + k + 1] = t[j * W1 + k + 1] + row; }
    return t;
  };
  const win = (t, k, j) => {
    const a = Math.max(0, k - R), b = Math.min(W, k + R + 1), c = Math.max(0, j - R), d = Math.min(H, j + R + 1);
    return t[d * W1 + b] - t[c * W1 + b] - t[d * W1 + a] + t[c * W1 + a];
  };
  const outline = sum((z) => z !== Infinity), cells = outline[outline.length - 1];
  if (!cells) return { arch, covered: 1, cutH: 0, height };
  const coverage = (c) => {
    const touch = sum((z) => z - zMin <= c + 0.1);
    let ok = 0;
    for (let j = 0; j < H; j++) for (let k = 0; k < W; k++) if (lo[j * W + k] !== Infinity && win(touch, k, j) >= TOUCH * win(outline, k, j)) ok++;
    return ok / cells;
  };
  const covered = coverage(0);
  let cutH = covered >= FULL ? 0 : null;
  for (let i = 1; arch && cutH === null && i <= 0.6 * height * 10; i++) if (coverage(i / 10) >= FULL) cutH = i / 10;
  return { arch, covered, cutH, height };
}

// Base fill: for a model whose bottom is uneven but too short to cut, build a solid that fills the gap
// between the plate (z = 0, the model's lowest point) and the model's underside wherever that gap is no
// higher than `limit` mm. Returned as extra triangles (a closed, outward-facing shell) to add to the model:
// it overlaps the model by `overlap` mm, and the slicer and other slicers join overlapping shells.
// Higher gaps (the open space inside an arch, an undercut) are left alone.
export function baseFill(pos, limit, cell = 0.25, overlap = 0.15) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zMin = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]); zMin = Math.min(zMin, pos[i + 2]);
  }
  const W = Math.max(1, Math.ceil((x1 - x0) / cell) + 1), H = Math.max(1, Math.ceil((y1 - y0) / cell) + 1);
  // lowest surface above each cell centre (only triangles that reach down into the fill zone matter)
  const lo = new Float32Array(W * H).fill(Infinity);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2] - zMin, bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5] - zMin, cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8] - zMin;
    if (Math.min(az, bz, cz) > limit) continue;
    // only the underside counts: faces turned down (within 60°), not the steep sides of teeth leaning out
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nz = ux * vy - uy * vx, nl = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz);
    if (!(nz < -0.5 * nl)) continue;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / cell - 0.5)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / cell - 0.5)), j1 = Math.min(H - 1, Math.floor((Math.max(ay, by, cy) - y0) / cell - 0.5));
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const px = x0 + (k + 0.5) * cell, py = y0 + (j + 0.5) * cell;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const z = l1 * az + l2 * bz + l3 * cz, q = j * W + k;
      if (z < lo[q]) lo[q] = z;
    }
  }
  // column height per cell: 0 = no fill
  const h = new Float32Array(W * H);
  let n = 0, filledArea = 0;
  for (let q = 0; q < W * H; q++) if (lo[q] > 0.05 && lo[q] <= limit) { h[q] = lo[q] + overlap; n++; filledArea += cell * cell; }
  if (!n) return null;
  const tri = [];
  const X = (k) => x0 + k * cell, Y = (j) => y0 + j * cell; // cell k spans X(k)..X(k+1)
  const z0 = zMin;
  const quad = (a, b, c, d) => tri.push(...a, ...b, ...c, ...a, ...c, ...d); // a-b-c-d counter-clockwise seen from outside
  const at = (k, j) => (k < 0 || j < 0 || k >= W || j >= H ? 0 : h[j * W + k]);
  for (let j = 0; j < H; j++) for (let k = 0; k < W; k++) {
    const t = h[j * W + k];
    if (t) {
      const zt = z0 + t, xa = X(k), xb = X(k + 1), ya = Y(j), yb = Y(j + 1);
      quad([xa, ya, zt], [xb, ya, zt], [xb, yb, zt], [xa, yb, zt]); // top, facing up
      quad([xa, ya, z0], [xa, yb, z0], [xb, yb, z0], [xb, ya, z0]); // bottom, facing down
    }
    // walls on the cell's +X and +Y edges, facing the lower side
    for (const [dk, dj] of [[1, 0], [0, 1]]) {
      const u = at(k + dk, j + dj);
      if (t === u) continue;
      const lo2 = z0 + Math.min(t, u), hi2 = z0 + Math.max(t, u);
      if (dk) { // edge x = X(k+1), from Y(j) to Y(j+1)
        const x = X(k + 1), ya = Y(j), yb = Y(j + 1);
        if (t > u) quad([x, ya, lo2], [x, yb, lo2], [x, yb, hi2], [x, ya, hi2]); // faces +X
        else quad([x, yb, lo2], [x, ya, lo2], [x, ya, hi2], [x, yb, hi2]); // faces -X
      } else { // edge y = Y(j+1), from X(k) to X(k+1)
        const y = Y(j + 1), xa = X(k), xb = X(k + 1);
        if (t > u) quad([xb, y, lo2], [xa, y, lo2], [xa, y, hi2], [xb, y, hi2]); // faces +Y
        else quad([xa, y, lo2], [xb, y, lo2], [xb, y, hi2], [xa, y, hi2]); // faces -Y
      }
    }
  }
  // the -X and -Y edges of the grid border (cells in column 0 / row 0)
  for (let j = 0; j < H; j++) { const t = h[j * W]; if (t) { const x = X(0), ya = Y(j), yb = Y(j + 1); quad([x, yb, z0], [x, ya, z0], [x, ya, z0 + t], [x, yb, z0 + t]); } }
  for (let k = 0; k < W; k++) { const t = h[k]; if (t) { const y = Y(0), xa = X(k), xb = X(k + 1); quad([xa, y, z0], [xb, y, z0], [xb, y, z0 + t], [xa, y, z0 + t]); } }
  return { tris: new Float32Array(tri), area: filledArea };
}

// open edges (each edge used by only one triangle): > 0 means the scan is an open surface, not a solid
export function openEdges(pos) {
  const key = (i) => `${Math.round(pos[i] * 1e4)},${Math.round(pos[i + 1] * 1e4)},${Math.round(pos[i + 2] * 1e4)}`;
  const cnt = new Map();
  for (let i = 0; i < pos.length; i += 9) {
    const v = [key(i), key(i + 3), key(i + 6)];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      const k = a < b ? a + '|' + b : b + '|' + a;
      cnt.set(k, (cnt.get(k) || 0) + 1);
    }
  }
  let n = 0;
  for (const c of cnt.values()) if (c === 1) n++;
  return n;
}

// Scan to model (like PreForm's model builder): a solid with a flat base, teeth up (+Z).
// The model's outline on the plate is sampled on a grid. Each cell gets the lowest and highest
// surface above it. Then:
//  - closed scan (a solid): a plinth from the new flat bottom up into the model's underside
//    (it overlaps the model by `overlap`; the slicer unions overlapping shells) -> { tris, replace: false }
//  - open scan (a surface): a new solid from the top surface straight down to the flat bottom,
//    which replaces the scan -> { tris, replace: true }
// The base is `baseH` mm below the scan's lowest point. Small gaps in the outline (< 2 cells) are closed.
export function modelBase(pos, { baseH = 2, open = false, cell = open ? 0.15 : 0.25, overlap = 0.3 } = {}) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zMin = Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]); zMin = Math.min(zMin, pos[i + 2]);
  }
  x0 -= 2 * cell; y0 -= 2 * cell;
  const W = Math.ceil((x1 - x0) / cell) + 3, H = Math.ceil((y1 - y0) / cell) + 3;
  const lo = new Float32Array(W * H).fill(Infinity), hi = new Float32Array(W * H).fill(-Infinity);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / cell - 0.5)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / cell - 0.5)), j1 = Math.min(H - 1, Math.floor((Math.max(ay, by, cy) - y0) / cell - 0.5));
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const px = x0 + (k + 0.5) * cell, py = y0 + (j + 0.5) * cell;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
      const z = l1 * az + l2 * bz + l3 * cz, q = j * W + k;
      if (z < lo[q]) lo[q] = z;
      if (z > hi[q]) hi[q] = z;
    }
  }
  // outline: covered cells, with 1-cell gaps closed (grow 1, shrink 1)
  let cov = new Uint8Array(W * H);
  for (let q = 0; q < W * H; q++) cov[q] = hi[q] > -Infinity ? 1 : 0;
  const grow = (src, v) => {
    const out = new Uint8Array(W * H);
    for (let j = 0; j < H; j++) for (let k = 0; k < W; k++) {
      let any = !v, all = true;
      for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
        const jj = j + dj, kk = k + dk, s = jj < 0 || kk < 0 || jj >= H || kk >= W ? 0 : src[jj * W + kk];
        if (s) any = true; else all = false;
      }
      out[j * W + k] = v ? (any ? 1 : 0) : (all ? 1 : 0);
    }
    return out;
  };
  cov = grow(grow(cov, true), false);
  // height of the top per covered cell: gap cells borrow the mean of their covered neighbours
  const top = new Float32Array(W * H).fill(NaN);
  for (let q = 0; q < W * H; q++) if (cov[q] && hi[q] > -Infinity) top[q] = open ? hi[q] : lo[q] + overlap;
  for (let pass = 0; pass < 4; pass++) for (let j = 0; j < H; j++) for (let k = 0; k < W; k++) {
    const q = j * W + k;
    if (!cov[q] || !Number.isNaN(top[q])) continue;
    let s = 0, n = 0;
    for (const [dk, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const t = top[(j + dj) * W + k + dk]; if (t === t && t !== undefined) { s += t; n++; } }
    if (n) top[q] = s / n;
  }
  for (let q = 0; q < W * H; q++) if (cov[q] && Number.isNaN(top[q])) top[q] = zMin + overlap;
  const zb = zMin - baseH;
  // corner heights: mean of the covered cells around each corner (a smooth top, no steps)
  const CW = W + 1, ch = new Float32Array(CW * (H + 1));
  for (let j = 0; j <= H; j++) for (let k = 0; k <= W; k++) {
    let s = 0, n = 0;
    for (const [kk, jj] of [[k - 1, j - 1], [k, j - 1], [k - 1, j], [k, j]]) if (kk >= 0 && jj >= 0 && kk < W && jj < H && cov[jj * W + kk]) { s += top[jj * W + kk]; n++; }
    ch[j * CW + k] = n ? Math.max(zb + 0.05, s / n) : zb;
  }
  const tri = [];
  const X = (k) => x0 + k * cell, Y = (j) => y0 + j * cell, Z = (k, j) => ch[j * CW + k];
  const T = (a, b, c) => tri.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const C = (k, j) => cov[j * W + k] && k >= 0 && j >= 0 && k < W && j < H;
  for (let j = 0; j < H; j++) for (let k = 0; k < W; k++) {
    if (!cov[j * W + k]) continue;
    const p00 = [X(k), Y(j), Z(k, j)], p10 = [X(k + 1), Y(j), Z(k + 1, j)], p11 = [X(k + 1), Y(j + 1), Z(k + 1, j + 1)], p01 = [X(k), Y(j + 1), Z(k, j + 1)];
    T(p00, p10, p11); T(p00, p11, p01); // top, facing up
    const b00 = [X(k), Y(j), zb], b10 = [X(k + 1), Y(j), zb], b11 = [X(k + 1), Y(j + 1), zb], b01 = [X(k), Y(j + 1), zb];
    T(b00, b11, b10); T(b00, b01, b11); // bottom, facing down
    // walls where the neighbour is not covered, facing out
    if (!(k > 0 && C(k - 1, j))) { T(b00, p00, p01); T(b00, p01, b01); } // -X
    if (!(k < W - 1 && C(k + 1, j))) { T(b10, b11, p11); T(b10, p11, p10); } // +X
    if (!(j > 0 && C(k, j - 1))) { T(b00, b10, p10); T(b00, p10, p00); } // -Y
    if (!(j < H - 1 && C(k, j + 1))) { T(b01, p01, p11); T(b01, p11, b11); } // +Y
  }
  return { tris: new Float32Array(tri), replace: open };
}

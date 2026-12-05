// Vent / drain holes for hollow models.
//
// A hole is a horizontal tunnel through the side wall: { x, y, z, nx, ny, r, len, half } in the
// model's own coordinates. (x, y) is on the outer surface, (nx, ny) points out of the model, len is
// how far it goes in (null = wall thickness of ArchNest's own hollowing + 1.5 mm). half = the hole
// sits on the model's base, so only the upper half of the circle is there: a small arch at the
// bottom edge that lets resin drain and air in, far below the teeth.
//
// Most of the work is done on a "column map": for a grid of vertical lines through the model, the
// heights where each line enters or leaves the mesh (with direction, so overlapping shells such as
// teeth merged into a base still count as solid).

// ---- column map ----
export function columnMap(pos, cell = 0.4) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < zmin) zmin = z; if (z > zmax) zmax = z;
  }
  // odd offsets so cell centres almost never fall exactly on a shared triangle edge
  x0 -= cell + 0.01234; y0 -= cell + 0.00731;
  const nx = Math.ceil((x1 - x0) / cell) + 2, ny = Math.ceil((y1 - y0) / cell) + 2;
  const start = new Int32Array(nx * ny + 1);
  const visit = (fn) => {
    for (let t = 0; t < pos.length; t += 9) {
      const ax = pos[t], ay = pos[t + 1], az = pos[t + 2], bx = pos[t + 3], by = pos[t + 4], bz = pos[t + 5], cx = pos[t + 6], cy = pos[t + 7], cz = pos[t + 8];
      const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(d) < 1e-12) continue; // vertical triangle: no vertical line crosses it
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / cell - 0.5)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell - 0.5));
      const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / cell - 0.5)), j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - y0) / cell - 0.5));
      if (i0 > i1 || j0 > j1) continue;
      const s = d < 0 ? 1 : -1; // face looking down: the line enters the solid there
      for (let j = j0; j <= j1; j++) {
        const py = y0 + (j + 0.5) * cell;
        for (let i = i0; i <= i1; i++) {
          const px = x0 + (i + 0.5) * cell;
          const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / d;
          const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / d;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          fn(j * nx + i, w0 * az + w1 * bz + w2 * cz, s);
        }
      }
    }
  };
  visit((k) => { start[k + 1]++; });
  for (let k = 0; k < nx * ny; k++) start[k + 1] += start[k];
  const z = new Float32Array(start[nx * ny]), sg = new Int8Array(z.length), fill = start.slice(0, nx * ny);
  visit((k, zz, s) => { const p = fill[k]++; z[p] = zz; sg[p] = s; });
  for (let k = 0; k < nx * ny; k++) { // sort each column by height (short lists: insertion sort)
    for (let a = start[k] + 1; a < start[k + 1]; a++) {
      const zv = z[a], sv = sg[a];
      let b = a - 1;
      while (b >= start[k] && z[b] > zv) { z[b + 1] = z[b]; sg[b + 1] = sg[b]; b--; }
      z[b + 1] = zv; sg[b + 1] = sv;
    }
  }
  return { x0, y0, cell, nx, ny, start, z, sg, zmin, zmax };
}
const cellAt = (M, x, y) => {
  const i = Math.floor((x - M.x0) / M.cell), j = Math.floor((y - M.y0) / M.cell);
  return i < 0 || j < 0 || i >= M.nx || j >= M.ny ? -1 : j * M.nx + i;
};
const insideK = (M, k, z) => {
  if (k < 0) return false;
  let w = 0;
  for (let p = M.start[k]; p < M.start[k + 1] && M.z[p] < z; p++) w += M.sg[p];
  return w > 0;
};
export const insideAt = (M, x, y, z) => insideK(M, cellAt(M, x, y), z);
const topK = (M, k) => (k < 0 || M.start[k] === M.start[k + 1] ? -Infinity : M.z[M.start[k + 1] - 1]);
// solid stretches of one column: [[z0, z1], ...]
function solidRuns(M, k) {
  const out = [];
  let w = 0, from = 0;
  for (let p = M.start[k]; p < M.start[k + 1]; p++) {
    const was = w > 0;
    w += M.sg[p];
    if (!was && w > 0) from = M.z[p];
    else if (was && w <= 0) out.push([from, M.z[p]]);
  }
  return out;
}

// Is the model hollow? (an imported hollow model: a closed cavity inside, or an open-base shell)
export function hollowInfo(M) {
  let tall = 0, hol = 0;
  for (let k = 0; k < M.nx * M.ny; k++) {
    if (M.start[k + 1] - M.start[k] < 2) continue;
    const runs = solidRuns(M, k);
    if (!runs.length || runs[runs.length - 1][1] - M.zmin < 8) continue;
    tall++;
    // solid models have a thick base under every tall column (gaps higher up are undercuts);
    // a hollow one has only a thin floor wall, or (open base) just a thin roof
    if (runs[0][1] - runs[0][0] <= 3.5) hol++;
  }
  return { hollow: tall > 40 && hol / tall > 0.4, frac: tall ? hol / tall : 0 };
}

// Check a hole at (x, y) going in along -(nx, ny) at height zq. wall = ArchNest's own hollow wall
// (the model is solid in the file), or null when the model itself is hollow.
// Returns { len } or { why }.
export function probeHole(M, x, y, nx, ny, zq, r, wall, clear = 4) {
  // the wall must go on past both sides of the hole: at a corner or the end of a wall the hole
  // would cut off a sliver that then hangs in the air above it
  const ux = -ny, uy = nx;
  for (const sd of [-1, 1]) for (const t of [0.6, 1.2]) {
    const d = r + 1.2;
    if (!insideK(M, cellAt(M, x + ux * sd * d - nx * t, y + uy * sd * d - ny * t), zq)) return { why: 'at a corner or the end of a wall' };
  }
  // keep away from the teeth: the model must stand well above the top of the hole here
  for (let t = 0.5; t <= 3.5; t += 1) if (topK(M, cellAt(M, x - nx * t, y - ny * t)) < zq + r + clear) return { why: 'too close to the teeth / top' };
  if (wall == null) {
    let seen = false;
    for (let t = 0; t <= 8; t += 0.2) {
      const px = x - nx * t, py = y - ny * t;
      const k = cellAt(M, px, py);
      const inn = insideK(M, k, zq);
      if (inn) seen = true;
      else if (seen) return topK(M, k) > zq + 1 ? { len: +(t + 0.6).toFixed(2) } : { why: 'goes right through' };
    }
    return { why: 'no hollow space behind the wall' };
  }
  for (let t = 0.6; t <= 2 * wall + 1; t += 0.2) if (!insideK(M, cellAt(M, x - nx * t, y - ny * t), zq)) return { why: 'too thin to hollow here' };
  return { len: null };
}

// A hole on the base at (x, y). A model that is itself hollow may have a floor wall thicker than
// the hole is high: then the hole becomes a taller arch (straight sides up to the cavity, round top).
export function fitBaseHole(M, x, y, nx, ny, base, r, wall, clear = 4) {
  const levels = wall == null ? [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5] : [0];
  let p = null;
  for (const l of levels) {
    p = probeHole(M, x, y, nx, ny, base + r * 0.5 + l, r, wall, clear);
    if (!p.why) return { len: p.len, lift: l };
  }
  return p;
}
// Where the line through (x, y) along (nx, ny) leaves the model at height z: offset s from (x, y),
// the crossing nearest to it (null = none within 8 mm)
export function edgeAlong(M, x, y, nx, ny, z) {
  let best = null;
  for (let s = -8; s <= 8; s += 0.1) {
    if (insideAt(M, x + nx * s, y + ny * s, z) && !insideAt(M, x + nx * (s + 0.1), y + ny * (s + 0.1), z) && (best === null || Math.abs(s) < Math.abs(best))) best = s + 0.05;
  }
  return best;
}

// Pick up to `count` hole spots on the outer edge of the base, spread as far apart as possible
// (on an arch that is the two back ends, away from the front teeth).
export function autoHoles(M, { r, count = 2, wall = null, base = 0, existing = [], clear = 4 }) {
  const { nx, ny, cell, x0, y0 } = M;
  const zq = base + r * 0.5;
  const N = nx * ny;
  const S = new Uint8Array(N);
  for (let k = 0; k < N; k++) S[k] = insideK(M, k, zq) ? 1 : 0;
  // empty space reachable from the border = outside (not the cavity)
  const out = new Uint8Array(N), q = new Int32Array(N);
  let qh = 0, qt = 0;
  const push = (k) => { if (!S[k] && !out[k]) { out[k] = 1; q[qt++] = k; } };
  for (let i = 0; i < nx; i++) { push(i); push((ny - 1) * nx + i); }
  for (let j = 0; j < ny; j++) { push(j * nx); push(j * nx + nx - 1); }
  while (qh < qt) {
    const k = q[qh++], i = k % nx, j = (k / nx) | 0;
    if (i > 0) push(k - 1); if (i < nx - 1) push(k + 1); if (j > 0) push(k - nx); if (j < ny - 1) push(k + nx);
  }
  // smoothed solid mask for edge directions
  const B = new Float32Array(N), R = 2;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let s = 0;
    for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
      const a = i + di, b = j + dj;
      if (a >= 0 && b >= 0 && a < nx && b < ny) s += S[b * nx + a];
    }
    B[j * nx + i] = s;
  }
  const cand = [];
  let cx = 0, cy = 0, cn = 0;
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i;
    if (!S[k]) continue;
    const px = x0 + (i + 0.5) * cell, py = y0 + (j + 0.5) * cell;
    cx += px; cy += py; cn++;
    if (!(out[k - 1] || out[k + 1] || out[k - nx] || out[k + nx])) continue;
    if (B[k] < 13) continue; // sharp outside corner: a poor spot for a hole
    let gx = B[k + 1] - B[k - 1], gy = B[k + nx] - B[k - nx];
    const g = Math.hypot(gx, gy);
    if (g < 1e-6) continue;
    gx = -gx / g; gy = -gy / g; // outward
    cand.push({ x: px + gx * cell * 0.5, y: py + gy * cell * 0.5, nx: gx, ny: gy });
  }
  if (!cn) return { holes: [], tried: 0 };
  cx /= cn; cy /= cn;
  const ok = [];
  for (const c of cand) {
    const p = fitBaseHole(M, c.x, c.y, c.nx, c.ny, base, r, wall, clear);
    if (p.why) continue;
    c.len = p.len; c.lift = p.lift;
    c.d0 = Math.hypot(c.x - cx, c.y - cy);
    ok.push(c);
  }
  const chosen = [];
  const minGap = Math.max(8, r * 4);
  const distTo = (c) => Math.min(Infinity, ...existing.map((h) => Math.hypot(h.x - c.x, h.y - c.y)), ...chosen.map((h) => Math.hypot(h.x - c.x, h.y - c.y)));
  while (chosen.length < count && ok.length) {
    let best = null, bd = -1;
    for (const c of ok) {
      const d = chosen.length || existing.length ? distTo(c) : c.d0;
      if (d > bd) { bd = d; best = c; }
    }
    if (!best || ((chosen.length || existing.length) && bd < minGap)) break;
    chosen.push(best);
  }
  return {
    holes: chosen.map((c) => ({ x: +c.x.toFixed(3), y: +c.y.toFixed(3), z: base, nx: +c.nx.toFixed(4), ny: +c.ny.toFixed(4), r, len: c.len, half: true, ...(c.lift ? { lift: c.lift } : {}) })),
    tried: cand.length,
  };
}

// Triangles of hole markers for the 3D view (model coordinates). lenOf(h) = how deep it goes in.
export function holeGeometry(holes, lenOf, out = 1.5) {
  const v = [];
  // add a triangle facing out of the tunnel (ref = a direction pointing outwards there)
  const tri = (p, q, r, ref) => {
    const ax = q[0] - p[0], ay = q[1] - p[1], az = q[2] - p[2], bx = r[0] - p[0], by = r[1] - p[1], bz = r[2] - p[2];
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    if (nx * ref[0] + ny * ref[1] + nz * ref[2] >= 0) v.push(...p, ...q, ...r); else v.push(...p, ...r, ...q);
  };
  for (const h of holes) {
    const ux = -h.ny, uy = h.nx, seg = h.half ? 12 : 24, a1 = h.half ? Math.PI : Math.PI * 2;
    const L = lenOf(h), zc = h.z + (h.lift || 0);
    const ring = (s) => {
      const bx = h.x + h.nx * s, by = h.y + h.ny * s, pts = [];
      if (h.half && h.lift) pts.push([bx + ux * h.r, by + uy * h.r, h.z]);
      for (let i = 0; i <= seg; i++) {
        const a = (a1 * i) / seg, c = Math.cos(a) * h.r, z = Math.sin(a) * h.r;
        pts.push([bx + ux * c, by + uy * c, zc + z]);
      }
      if (h.half && h.lift) pts.push([bx - ux * h.r, by - uy * h.r, h.z]);
      return { pts, c: [bx, by, h.z] }; // fan centre on the flat bottom (the circle centre for a round hole)
    };
    const A = ring(out), Bv = ring(-L);
    const n = A.pts.length - 1;
    for (let i = 0; i < n; i++) {
      // side: outwards = away from the tunnel's axis
      const m = A.pts[i], k = A.pts[i + 1];
      const ox = (m[0] + k[0]) / 2 - A.c[0], oy = (m[1] + k[1]) / 2 - A.c[1], oz = (m[2] + k[2]) / 2 - zc;
      const along = ox * h.nx + oy * h.ny, ref = [ox - h.nx * along, oy - h.ny * along, oz];
      tri(A.pts[i], Bv.pts[i], Bv.pts[i + 1], ref);
      tri(A.pts[i], Bv.pts[i + 1], A.pts[i + 1], ref);
      tri(A.c, A.pts[i + 1], A.pts[i], [h.nx, h.ny, 0]);
      tri(Bv.c, Bv.pts[i], Bv.pts[i + 1], [-h.nx, -h.ny, 0]);
    }
    if (h.half) { // flat bottom
      const [p0, p1, q0, q1] = [A.pts[0], A.pts[n], Bv.pts[0], Bv.pts[n]];
      tri(p0, q1, q0, [0, 0, -1]);
      tri(p0, p1, q1, [0, 0, -1]);
    }
  }
  return new Float32Array(v);
}

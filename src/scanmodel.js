// Raw scan to model, done on import: an open intraoral scan (just a surface) becomes a closed, printable
// model. It is stood teeth up, the scan surface is kept exactly as scanned (teeth are never changed), small
// scan gaps are patched in place, and the outer edge goes straight down to a flat bottom placed as high as
// it can be while every spot keeps enough solid under it not to break.
import { ShapeUtils, Vector2 } from 'three';
import { applyRotation, rotBetween } from './geom.js';

const Q = 1e4; // weld precision: 0.1 µm

// open edges of a triangle soup: [[keyA, keyB, zA, zB], ...] (directed as in their triangle)
function boundary(pos) {
  const key = (i) => `${Math.round(pos[i] * Q)},${Math.round(pos[i + 1] * Q)},${Math.round(pos[i + 2] * Q)}`;
  const dir = new Map();
  for (let i = 0; i < pos.length; i += 9) {
    const k = [key(i), key(i + 3), key(i + 6)], z = [pos[i + 2], pos[i + 5], pos[i + 8]];
    for (let e = 0; e < 3; e++) { const a = k[e], b = k[(e + 1) % 3]; dir.set(a + '|' + b, [a, b, z[e], z[(e + 1) % 3]]); }
  }
  const edges = [];
  for (const [id, e] of dir) if (!dir.has(e[1] + '|' + e[0])) edges.push(e);
  return { edges };
}

// cut away everything below z = t; returns the kept triangles (new points on the cut lie exactly at z = t)
function trim(pos, t) {
  const out = [];
  // the point where edge a-b crosses z = t, worked out the same way from either side so neighbours weld
  const cutAt = (a, b) => {
    if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) [a, b] = [b, a];
    const s = (t - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, t];
  };
  for (let i = 0; i < pos.length; i += 9) {
    const P = [[pos[i], pos[i + 1], pos[i + 2]], [pos[i + 3], pos[i + 4], pos[i + 5]], [pos[i + 6], pos[i + 7], pos[i + 8]]];
    const up = P.map((p) => p[2] >= t);
    const n = up.filter(Boolean).length;
    if (n === 3) { out.push(...P[0], ...P[1], ...P[2]); continue; }
    if (n === 0) continue;
    // walk the triangle's corners in order, keeping the part above the plane (a triangle or a quad)
    const poly = [];
    for (let k = 0; k < 3; k++) {
      const a = P[k], b = P[(k + 1) % 3];
      if (up[k]) poly.push(a);
      if (up[k] !== up[(k + 1) % 3]) poly.push(cutAt(a, b));
    }
    for (let k = 1; k + 1 < poly.length; k++) out.push(...poly[0], ...poly[k], ...poly[k + 1]);
  }
  return new Float32Array(out);
}

// chain directed open edges into closed loops of points
function loops(pos) {
  const pt = new Map();
  const key = (i) => { const k = `${Math.round(pos[i] * Q)},${Math.round(pos[i + 1] * Q)},${Math.round(pos[i + 2] * Q)}`; if (!pt.has(k)) pt.set(k, [pos[i], pos[i + 1], pos[i + 2]]); return k; };
  const dir = new Set(), list = [];
  for (let i = 0; i < pos.length; i += 9) {
    const k = [key(i), key(i + 3), key(i + 6)];
    for (let e = 0; e < 3; e++) { const a = k[e], b = k[(e + 1) % 3]; if (a !== b) { dir.add(a + '|' + b); list.push([a, b]); } }
  }
  const next = new Map();
  for (const [a, b] of list) if (!dir.has(b + '|' + a)) { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); }
  const out = [];
  for (const start of [...next.keys()]) {
    while (next.get(start)?.length) {
      const loop = [start];
      let cur = next.get(start).pop(), guard = 0;
      while (cur !== start && guard++ < 1e6) {
        loop.push(cur);
        const l = next.get(cur);
        if (!l || !l.length) break;
        cur = l.pop();
      }
      if (cur === start && loop.length >= 3) out.push(loop.map((k) => pt.get(k)));
    }
  }
  return out;
}

// Lowest safe bottom for a scan (teeth up): `minThick` mm below the low part of its top surface
// (5th percentile over a 0.5 mm grid, so a few ragged flaps don't count). Every spot of the model then
// has at least about `minThick` mm of solid under its top surface, and the model is no taller than that needs.
export function autoBottom(pos, minThick = 3) {
  const cell = 0.5;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) { x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]); }
  const W = Math.ceil((x1 - x0) / cell) + 1, H = Math.ceil((y1 - y0) / cell) + 1;
  const hi = new Float32Array(W * H).fill(-Infinity);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / cell - 0.5)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / cell - 0.5)), j1 = Math.min(H - 1, Math.floor((Math.max(ay, by, cy) - y0) / cell - 0.5));
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const px = x0 + (k + 0.5) * cell, py = y0 + (j + 0.5) * cell;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const z = l1 * az + l2 * bz + l3 * cz, q = j * W + k;
      if (z > hi[q]) hi[q] = z;
    }
  }
  const v = [...hi].filter((z) => z > -Infinity).sort((a, b) => a - b);
  let z0 = Infinity;
  for (let i = 2; i < pos.length; i += 3) z0 = Math.min(z0, pos[i]);
  return v.length ? v[Math.floor(v.length * 0.05)] - minThick : z0;
}

// total length of the open edges (a raw scan has a long one; a model with a small hole a short one)
export function openLength(pos) {
  const { edges } = boundary(pos);
  let L = 0;
  for (const [a, b] of edges) { const p = a.split(',').map(Number), q = b.split(',').map(Number); L += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / Q; }
  return L;
}

// triangles closing a small hole in place: a fan round its middle (closed whatever the hole's shape)
function patch(L) {
  const c = [0, 1, 2].map((k) => L.reduce((sum, p) => sum + p[k], 0) / L.length), out = [];
  L.forEach((a, i) => out.push(...L[(i + 1) % L.length], ...a, ...c));
  return out;
}
const area2 = (L) => { let s = 0; for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
function inPoly(p, L) {
  let c = false;
  for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
    const a = L[i], b = L[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
// where the loop crosses itself seen from above: for every edge, its crossing points in order
function crossings(L) {
  const n = L.length, on = L.map(() => []);
  for (let i = 0; i < n; i++) {
    const a = L[i], b = L[(i + 1) % n], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    const rx = b[0] - a[0], ry = b[1] - a[1];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours
      const c = L[j], d = L[(j + 1) % n];
      if (Math.min(c[0], d[0]) > x1 || Math.max(c[0], d[0]) < x0 || Math.min(c[1], d[1]) > y1 || Math.max(c[1], d[1]) < y0) continue;
      const sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue;
      const u = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, v = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
      if (u <= 0 || u >= 1 || v <= 0 || v >= 1) continue;
      const p = [a[0] + u * rx, a[1] + u * ry];
      on[i].push([u, p]); on[j].push([v, p]);
    }
  }
  return on.map((l) => l.sort((p, q) => p[0] - q[0]).map((e) => e[1]));
}
// a ring that meets itself, split at the meeting points into rings that don't
function simpleLoops(ring) {
  const key = (p) => Math.round(p[0] * Q) + ',' + Math.round(p[1] * Q), out = [], at = new Map();
  let path = [];
  for (const p of ring) {
    const k = key(p);
    if (at.has(k)) {
      const part = path.splice(at.get(k) + 1);
      for (const q of part) at.delete(key(q));
      if (part.length >= 2) out.push([p, ...part]);
    } else { at.set(k, path.length); path.push(p); }
  }
  if (path.length >= 3) out.push(path);
  return out;
}
const perimeter = (L) => L.reduce((s, p, i) => { const q = L[(i + 1) % L.length]; return s + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }, 0);

// pos: an open scan surface, teeth up. Everything below bottomZ is cut away; the surface above it is kept
// exactly as it is. Small holes in the surface (scan gaps) are patched in place; the scan's outer edge (and
// the cut line) goes straight down to a flat bottom at bottomZ. Returns a closed solid, or throws.
export function scanToModel(pos, { bottomZ } = {}) {
  if (bottomZ == null) bottomZ = autoBottom(pos);
  let t = bottomZ;
  // keep the cut off the scan's own points (a point right on the plane leaves a gap in the cut line)
  for (let tries = 0; tries < 20; tries++) {
    let hit = false;
    for (let i = 2; i < pos.length; i += 3) if (Math.abs(pos[i] - t) < 2e-4) { hit = true; break; }
    if (!hit) break;
    t -= 3e-4;
  }
  const surf = trim(pos, t);
  if (!surf.length) throw new Error('Nothing of the scan is left above its base.');
  const ls = loops(surf);
  if (!ls.length) throw new Error('The scan is already closed.');
  // the scan's outer edge: the longest loop; loops that touch the cut also go down. Other short loops are gaps.
  const per = ls.map(perimeter), big = Math.max(...per);
  const tri = [], fill = [], down = [];
  ls.forEach((L, i) => {
    const onCut = L.some((p) => Math.abs(p[2] - t) < 1e-6);
    if (per[i] === big || onCut || per[i] > 0.25 * big) down.push(L);
    else fill.push(...patch(L));
  });
  // Walls: every open edge a→b goes straight down to the bottom (edges lying on the cut need none). Where the
  // outline crosses itself seen from above, the crossing point is added to both bottom edges.
  const outlines = [];
  for (const L of down) {
    const mids = crossings(L), ring = [];
    L.forEach((a, i) => {
      const b = L[(i + 1) % L.length], low = [[a[0], a[1]], ...mids[i], [b[0], b[1]]].map((p) => [p[0], p[1], t]);
      ring.push(...low.slice(0, -1));
      const flat = Math.abs(a[2] - t) < 1e-6 && Math.abs(b[2] - t) < 1e-6;
      if (!flat) tri.push(...b, ...a, ...low[0]);
      if (!flat || low.length > 2) for (let k = 1; k < low.length; k++) tri.push(...b, ...low[k - 1], ...low[k]);
    });
    outlines.push(...simpleLoops(ring));
  }
  // bottom: counterclockwise loops are outlines, clockwise ones holes in the smallest outline around them
  const v2 = (L) => L.map((p) => new Vector2(p[0], p[1])), holesOf = new Map();
  const solid = outlines.filter((L) => area2(L) > 0).sort((p, q) => area2(p) - area2(q));
  for (const L of outlines) {
    if (area2(L) > 0) continue;
    const o = solid.find((M) => area2(M) > -area2(L) && inPoly(L[0], M));
    if (o) holesOf.set(o, [...(holesOf.get(o) || []), L]); else solid.push(L);
  }
  for (const L of solid) {
    const holes = holesOf.get(L) || [], all = [...L, ...holes.flat()], up = area2(L) < 0;
    for (const f of ShapeUtils.triangulateShape(v2(L), holes.map(v2))) {
      let [a, b, c] = f.map((k) => all[k]);
      if (((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) !== up) [b, c] = [c, b]; // face down
      tri.push(...a, ...b, ...c);
    }
  }
  const out = new Float32Array(surf.length + fill.length + tri.length);
  out.set(surf); out.set(fill, surf.length); out.set(tri, surf.length + fill.length);
  return { pos: out, bottomZ: t };
}

// Is this an open scan of a dental arch, and not a closed model with some cracks in it? The facing directions
// of a closed surface cancel out; an open one faces mostly one way. Hairline cracks, however long, don't count.
export function isOpenScan(surf) {
  if (openLength(surf) < 60) return false;
  let nx = 0, ny = 0, nz = 0, all = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < surf.length; i += 9) {
    const ux = surf[i + 3] - surf[i], uy = surf[i + 4] - surf[i + 1], uz = surf[i + 5] - surf[i + 2], vx = surf[i + 6] - surf[i], vy = surf[i + 7] - surf[i + 1], vz = surf[i + 8] - surf[i + 2];
    const a = uy * vz - uz * vy, b = uz * vx - ux * vz, c = ux * vy - uy * vx;
    nx += a; ny += b; nz += c; all += Math.hypot(a, b, c);
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], surf[i + k]); hi[k] = Math.max(hi[k], surf[i + k]); }
  }
  const size = [0, 1, 2].map((k) => hi[k] - lo[k]).sort((p, q) => q - p);
  return Math.hypot(nx, ny, nz) > 0.15 * all && size[0] >= 35 && size[0] <= 130 && size[1] >= 25;
}
// Turn the scan teeth up and level. "Up" is the way the surface mostly faces; "level" comes from the arch
// itself: the direction it is thinnest in (principal axes of the surface), so the base comes out low all round.
export function orientScan(pos) {
  let nx = 0, ny = 0, nz = 0, A = 0;
  const c = [0, 0, 0], tri = [];
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2], vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    const a = uy * vz - uz * vy, b = uz * vx - ux * vz, d = ux * vy - uy * vx, w = Math.hypot(a, b, d);
    nx += a; ny += b; nz += d; A += w;
    const g = [0, 1, 2].map((k) => (pos[i + k] + pos[i + 3 + k] + pos[i + 6 + k]) / 3);
    for (let k = 0; k < 3; k++) c[k] += w * g[k];
    tri.push([w, g]);
  }
  if (!(A > 0)) return;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const [w, g] of tri) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (w * (g[i] - c[i] / A) * (g[j] - c[j] / A)) / A;
  // thinnest direction: power iteration on (trace - C), started from the way the surface faces
  const tr = C[0][0] + C[1][1] + C[2][2];
  let v = [nx, ny, nz];
  for (let it = 0; it < 500; it++) {
    const q = [0, 1, 2].map((i) => tr * v[i] - C[i][0] * v[0] - C[i][1] * v[1] - C[i][2] * v[2]);
    const l = Math.hypot(...q) || 1;
    v = q.map((x) => x / l);
  }
  const N = Math.hypot(nx, ny, nz) || 1, dot = (v[0] * nx + v[1] * ny + v[2] * nz) / N;
  if (Math.abs(dot) < 0.7) v = [nx / N, ny / N, nz / N]; // more than 45° apart: a short or odd scan, trust the facing
  else if (dot < 0) v = v.map((x) => -x);
  applyRotation(pos, rotBetween(v, [0, 0, 1]));
}

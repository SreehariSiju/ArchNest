// Scan to model: a raw dental scan (teeth up, +Z) becomes a printable model with a flat base.
//
//  1. Trim: everything below the trim height is cut away (ragged scan edges, skirts, uneven bottoms).
//  2. The scan surface above the cut is kept exactly as it is: every tooth stays untouched.
//  3. Base: each open edge left (the cut line, and any scan edge above it) goes straight down to a flat
//     bottom `baseH` below the cut, and the bottom is closed flat. The result is one closed solid.
import { ShapeUtils, Vector2 } from 'three';

const Q = 1e4; // weld precision: 0.1 µm

// default trim height in mm above the scan's lowest point:
//  - open scan: above most of its ragged open edge (75% of its points), at most 40% of the height
//  - closed scan: the uneven part of the bottom (lowest-surface spread), at most 30% of the height
export function autoTrim(pos) {
  let z0 = Infinity, z1 = -Infinity;
  for (let i = 2; i < pos.length; i += 3) { z0 = Math.min(z0, pos[i]); z1 = Math.max(z1, pos[i]); }
  const H = z1 - z0;
  const { edges } = boundary(pos);
  if (edges.length) {
    // most of the ragged edge goes (75% of its points); any edge left above the cut still gets a wall down to the base
    const zs = edges.map((e) => e[2] - z0).sort((x, y) => x - y);
    return Math.max(0, Math.min(zs[Math.floor(zs.length * 0.75)] + 0.1, 0.4 * H));
  }
  // closed: the lowest surface over a 0.5 mm grid (triangles rasterised), 90th percentile of its height
  const cell = 0.5;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pos.length; i += 3) { x0 = Math.min(x0, pos[i]); x1 = Math.max(x1, pos[i]); y0 = Math.min(y0, pos[i + 1]); y1 = Math.max(y1, pos[i + 1]); }
  const W = Math.ceil((x1 - x0) / cell) + 1, Hh = Math.ceil((y1 - y0) / cell) + 1;
  const lo = new Float32Array(W * Hh).fill(Infinity);
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2], bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5], cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / cell - 0.5)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - x0) / cell - 0.5));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / cell - 0.5)), j1 = Math.min(Hh - 1, Math.floor((Math.max(ay, by, cy) - y0) / cell - 0.5));
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const px = x0 + (k + 0.5) * cell, py = y0 + (j + 0.5) * cell;
      const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const z = l1 * az + l2 * bz + l3 * cz, q = j * W + k;
      if (z < lo[q]) lo[q] = z;
    }
  }
  const v = [...lo].filter((z) => z < Infinity).map((z) => z - z0).sort((a, b) => a - b);
  return v.length ? Math.min(v[Math.floor(v.length * 0.9)] + 0.1, 0.3 * H) : 0.1;
}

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

const area2 = (L) => { let s = 0; for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
function inPoly(p, L) {
  let c = false;
  for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
    const a = L[i], b = L[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

// pos: the scan (teeth up). trimH: mm above its lowest point. Returns a closed solid, or throws.
export function scanToModel(pos, { trimH, baseH = 2 } = {}) {
  let z0 = Infinity;
  for (let i = 2; i < pos.length; i += 3) z0 = Math.min(z0, pos[i]);
  if (trimH == null || !(trimH >= 0)) trimH = autoTrim(pos);
  let t = z0 + Math.max(trimH, 0.01);
  // keep the cut off the scan's own points (a point right on the plane leaves a gap in the cut line)
  for (let tries = 0; tries < 20; tries++) {
    let hit = false;
    for (let i = 2; i < pos.length; i += 3) if (Math.abs(pos[i] - t) < 2e-4) { hit = true; break; }
    if (!hit) break;
    t += 3e-4;
  }
  let surf = trim(pos, t);
  if (!surf.length) throw new Error('The trim height is above the whole scan.');
  // the kept surface must face out (up): flip it if most of it faces down
  let nzSum = 0;
  for (let i = 0; i < surf.length; i += 9) {
    const ux = surf[i + 3] - surf[i], uy = surf[i + 4] - surf[i + 1], vx = surf[i + 6] - surf[i], vy = surf[i + 7] - surf[i + 1];
    nzSum += ux * vy - uy * vx;
  }
  if (nzSum < 0) for (let i = 0; i < surf.length; i += 9) for (let k = 0; k < 3; k++) { const a = surf[i + 3 + k]; surf[i + 3 + k] = surf[i + 6 + k]; surf[i + 6 + k] = a; }
  const zb = t - Math.max(baseH, 0);
  const ls = loops(surf);
  if (!ls.length) throw new Error('Nothing to build a base on: the trimmed scan has no open edge.');
  const tri = [];
  // walls: every open edge a→b goes straight down to the bottom
  for (const L of ls) for (let i = 0; i < L.length; i++) {
    const a = L[i], b = L[(i + 1) % L.length];
    const a2 = [a[0], a[1], zb], b2 = [b[0], b[1], zb];
    tri.push(...b, ...a, ...a2, ...b, ...a2, ...b2);
  }
  // bottom: outlines with holes, from how the loops nest in the XY plane
  const flat = ls.map((L) => L.map((p) => [p[0], p[1]]));
  const depth = flat.map((L, i) => flat.reduce((d, M, j) => d + (j !== i && Math.abs(area2(M)) > Math.abs(area2(L)) && inPoly(L[0], M) ? 1 : 0), 0));
  flat.forEach((L, i) => {
    if (depth[i] % 2) return; // a hole: filled together with its outline
    const holes = flat.filter((M, j) => depth[j] === depth[i] + 1 && inPoly(M[0], L));
    const v2 = (P) => P.map((p) => new Vector2(p[0], p[1]));
    const all = [...L, ...holes.flat()];
    for (const f of ShapeUtils.triangulateShape(v2(L), holes.map(v2))) {
      let [a, b, c] = f.map((k) => all[k]);
      if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) [b, c] = [c, b]; // face down
      tri.push(a[0], a[1], zb, b[0], b[1], zb, c[0], c[1], zb);
    }
  });
  const out = new Float32Array(surf.length + tri.length);
  out.set(surf); out.set(tri, surf.length);
  return { pos: out, trimH, loops: ls.length };
}

// An open scan (a surface, not a solid) whose hole patch is big: a raw intraoral scan rather than a model
// with a small hole. capFrom: index of the first patch triangle (the patches are the last triangles).
export function isOpenScan(pos, capFrom) {
  let all = 0, cap = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2], vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    const a = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    all += a; if (i / 9 >= capFrom) cap += a;
  }
  return capFrom * 9 < pos.length && cap > 0.05 * all;
}
// turn the scan teeth up: the surface (without the patches) faces mostly one way; that way becomes +Z
export function orientScan(pos, capFrom) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < capFrom * 9; i += 9) {
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2], vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    nx += uy * vz - uz * vy; ny += uz * vx - ux * vz; nz += ux * vy - uy * vx;
  }
  const L = Math.hypot(nx, ny, nz);
  if (L < 1e-9) return;
  nx /= L; ny /= L; nz /= L;
  // rotation taking (nx, ny, nz) to (0, 0, 1): axis n x z, angle acos(nz)
  let ax = ny, ay = -nx;
  const s = Math.hypot(ax, ay), c = nz;
  if (s < 1e-9) { if (c > 0) return; ax = 1; ay = 0; } else { ax /= s; ay /= s; }
  const sn = s < 1e-9 ? 0 : s, cs = s < 1e-9 ? -1 : c, t = 1 - cs;
  const R = [t * ax * ax + cs, t * ax * ay, sn * ay, t * ax * ay, t * ay * ay + cs, -sn * ax, -sn * ay, sn * ax, cs];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    pos[i] = R[0] * x + R[1] * y + R[2] * z; pos[i + 1] = R[3] * x + R[4] * y + R[5] * z; pos[i + 2] = R[6] * x + R[7] * y + R[8] * z;
  }
}

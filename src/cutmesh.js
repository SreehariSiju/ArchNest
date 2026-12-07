// Cut a mesh with a horizontal plane and close the cut with a flat cap, so an exported STL
// matches what ArchNest prints: everything below the plate (or below a cut model's support
// height) is gone and the base is a closed, downward-facing surface. Other slicers show
// an open or buried base as faces seen from behind (red in ChiTuBox).
// pos: non-indexed triangle positions (9 floats per triangle), already in world space.

import { ShapeUtils, Vector2 } from 'three';

export function cutBelow(pos, z0) {
  const out = [];
  const segs = []; // cut edges on the plane: [x1, y1, x2, y2], in the order that walks the kept part
  const push = (a, b, c) => out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  const EPS = 1e-6;
  let below = 0;
  for (let t = 0; t < pos.length; t += 9) {
    const v = [[pos[t], pos[t + 1], pos[t + 2]], [pos[t + 3], pos[t + 4], pos[t + 5]], [pos[t + 6], pos[t + 7], pos[t + 8]]];
    // a vertex on the plane counts as above, so the plane never passes exactly through a vertex
    const d = v.map((p) => (Math.abs(p[2] - z0) < EPS ? EPS : p[2] - z0));
    const n = d.filter((x) => x < 0).length;
    if (n === 0) { push(v[0], v[1], v[2]); continue; }
    below++;
    if (n === 3) continue;
    // clip the triangle against the plane (keep z >= z0), walking its edges in order
    const poly = [];
    let cutIn = null, cutOut = null;
    for (let i = 0; i < 3; i++) {
      const a = v[i], b = v[(i + 1) % 3], da = d[i], db = d[(i + 1) % 3];
      if (da >= 0) poly.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const s = da / (da - db);
        const q = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, z0];
        poly.push(q);
        if (da >= 0) cutOut = q; else cutIn = q; // leaving / coming back into the kept part
      }
    }
    for (let i = 1; i + 1 < poly.length; i++) push(poly[0], poly[i], poly[i + 1]);
    // the kept polygon runs cutOut -> (along the plane) -> cutIn; the cap walks it the other way
    if (cutOut && cutIn) segs.push([cutIn[0], cutIn[1], cutOut[0], cutOut[1]]);
  }
  if (!below) return pos; // nothing below the plane: unchanged
  for (const tri of capTriangles(segs)) for (const p of tri) out.push(p.x, p.y, z0);
  return new Float32Array(out);
}

// Join the cut edges into closed outlines and fill them (outer outlines with their holes).
function capTriangles(segs) {
  const key = (x, y) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)}`;
  const from = new Map();
  for (const s of segs) {
    const k = key(s[0], s[1]);
    if (!from.has(k)) from.set(k, []);
    from.get(k).push(s);
  }
  const used = new Set(), loops = [];
  for (const s of segs) {
    if (used.has(s)) continue;
    const loop = [];
    let cur = s;
    const start = key(s[0], s[1]);
    for (let guard = 0; cur && guard <= segs.length; guard++) {
      used.add(cur);
      loop.push(new Vector2(cur[0], cur[1]));
      const k = key(cur[2], cur[3]);
      if (k === start) { loops.push(loop); break; }
      cur = (from.get(k) || []).find((x) => !used.has(x));
    }
  }
  // outlines: the cut edges run clockwise (seen from above) around solid material and
  // counter-clockwise around holes, so the area sign tells outer outlines from holes
  const items = loops.filter((l) => l.length >= 3).map((l) => ({ l, a: ShapeUtils.area(l) }));
  const inside = (p, l) => {
    let c = false;
    for (let i = 0, j = l.length - 1; i < l.length; j = i++)
      if ((l[i].y > p.y) !== (l[j].y > p.y) && p.x < ((l[j].x - l[i].x) * (p.y - l[i].y)) / (l[j].y - l[i].y) + l[i].x) c = !c;
    return c;
  };
  const outers = items.filter((o) => o.a < 0).sort((a, b) => Math.abs(a.a) - Math.abs(b.a));
  const groups = new Map(outers.map((o) => [o, []]));
  for (const h of items.filter((o) => o.a > 0)) {
    const host = outers.find((o) => Math.abs(o.a) > Math.abs(h.a) && inside(h.l[0], o.l)); // smallest outline around it
    if (host) groups.get(host).push(h.l);
  }
  const tris = [];
  for (const [o, holes] of groups) {
    const all = [...o.l, ...holes.flat()];
    for (const [a, b, c] of ShapeUtils.triangulateShape(o.l, holes)) {
      const A = all[a], B = all[b], C = all[c];
      // the cap faces down: clockwise seen from above
      const cross = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
      tris.push(cross > 0 ? [A, C, B] : [A, B, C]);
    }
  }
  return tris;
}

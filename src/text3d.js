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
  const out = [], open = new Map(); // "x0,x1" -> top row
  const mm = 1 / PX, cx = W / 2, base = 2 + asc; // y = 0 at the baseline, x = 0 in the middle
  const close = (x0, x1, top, bottom) => box(out, (x0 - cx) * mm, (x1 - cx) * mm, (base - bottom) * mm, (base - top) * mm, -sink, depth);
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
  return { tris: new Float32Array(out), w: W * mm, h: H * mm, capMid: height / 2 }; // capMid: the click point is the middle of the capitals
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
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => scale(a, 1 / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

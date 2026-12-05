// Dead-zone shapes (plate mm, centre origin, +Y back):
//   spot   { x, y, r }                       (also old saved zones without a type)
//   rect   { type: 'rect', x0, y0, x1, y1 }  (x0 < x1, y0 < y1)
//   stroke { type: 'stroke', r, pts: [[x, y], ...] }  brush line, r = half the brush width

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// distance from a point to the zone (0 inside)
export function deadDist(z, x, y) {
  if (z.type === 'rect') return Math.hypot(Math.max(z.x0 - x, 0, x - z.x1), Math.max(z.y0 - y, 0, y - z.y1));
  if (z.type === 'stroke') {
    const p = z.pts;
    let d = Math.hypot(x - p[0][0], y - p[0][1]);
    for (let i = 1; i < p.length; i++) d = Math.min(d, segDist(x, y, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
    return Math.max(0, d - z.r);
  }
  return Math.max(0, Math.hypot(x - z.x, y - z.y) - z.r);
}

// [x0, y0, x1, y1]
export function deadBounds(z) {
  if (z.type === 'rect') return [z.x0, z.y0, z.x1, z.y1];
  if (z.type === 'stroke') {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, y] of z.pts) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
    return [a - z.r, b - z.r, c + z.r, d + z.r];
  }
  return [z.x - z.r, z.y - z.r, z.x + z.r, z.y + z.r];
}

// does the zone come within `pad` mm of the rectangle [x0, y0, x1, y1]?
export function deadNearRect(z, x0, y0, x1, y1, pad = 0) {
  const b = deadBounds(z);
  if (b[0] > x1 + pad || b[2] < x0 - pad || b[1] > y1 + pad || b[3] < y0 - pad) return false;
  if (z.type === 'rect') return true;
  if (!z.type) return Math.hypot(Math.max(x0 - z.x, 0, z.x - x1), Math.max(y0 - z.y, 0, z.y - y1)) <= z.r + pad;
  // stroke: segment vs rectangle, checked on a fine grid of the rectangle
  const st = Math.max(0.25, Math.min(1, z.r / 2));
  for (let y = y0; y <= y1 + 1e-9; y += st) for (let x = x0; x <= x1 + 1e-9; x += st) if (deadDist(z, x, y) <= pad + st * 0.71) return true;
  return false;
}

export function deadLabel(z) {
  if (z.type === 'rect') return `Box ${(z.x1 - z.x0).toFixed(1)} × ${(z.y1 - z.y0).toFixed(1)} mm at X ${((z.x0 + z.x1) / 2).toFixed(1)}, Y ${((z.y0 + z.y1) / 2).toFixed(1)}`;
  if (z.type === 'stroke') {
    let L = 0; for (let i = 1; i < z.pts.length; i++) L += Math.hypot(z.pts[i][0] - z.pts[i - 1][0], z.pts[i][1] - z.pts[i - 1][1]);
    return `Brush ${L.toFixed(1)} mm long, ${(z.r * 2).toFixed(1)} mm wide`;
  }
  return `Spot X ${z.x.toFixed(1)}, Y ${z.y.toFixed(1)} · r ${z.r} mm`;
}

// 2D canvas drawing; map(x, y) -> [px, py], s = px per mm
export function drawDead2D(g, z, map, s) {
  g.beginPath();
  if (z.type === 'rect') {
    const [a, b] = map(z.x0, z.y1), [c, d] = map(z.x1, z.y0);
    g.fillRect(a, b, c - a, d - b);
    return;
  }
  if (z.type === 'stroke') {
    g.save(); g.lineCap = g.lineJoin = 'round'; g.lineWidth = Math.max(1, z.r * 2 * s); g.strokeStyle = g.fillStyle;
    z.pts.forEach(([x, y], i) => { const [px, py] = map(x, y); i ? g.lineTo(px, py) : g.moveTo(px, py); });
    if (z.pts.length === 1) { const [px, py] = map(z.pts[0][0], z.pts[0][1]); g.lineTo(px + 0.01, py); }
    g.stroke(); g.restore();
    return;
  }
  const [px, py] = map(z.x, z.y);
  g.arc(px, py, z.r * s, 0, Math.PI * 2); g.fill();
}

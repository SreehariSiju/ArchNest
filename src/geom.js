// In-place mesh orientation helpers on non-indexed position arrays.

function applyRotation(pos, m) { // m: 3x3 row-major
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    pos[i] = m[0] * x + m[1] * y + m[2] * z;
    pos[i + 1] = m[3] * x + m[4] * y + m[5] * z;
    pos[i + 2] = m[6] * x + m[7] * y + m[8] * z;
  }
}

// Rotation matrix that maps unit vector a onto unit vector b.
function rotBetween(a, b) {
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
    if (!b) buckets.set(key, (b = { a: 0, x: 0, y: 0, z: 0 }));
    const a = l / 2;
    b.a += a; b.x += nx * a; b.y += ny * a; b.z += nz * a;
  }
  let best = null;
  for (const b of buckets.values()) if (!best || b.a > best.a) best = b;
  if (!best) return pos;
  const l = Math.hypot(best.x, best.y, best.z);
  applyRotation(pos, rotBetween([best.x / l, best.y / l, best.z / l], [0, 0, -1]));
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
// shell fully inside another one becomes solid too: dental models are meant to be solid).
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

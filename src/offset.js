// Outer boundary offset (resin setting): grows (+) or shrinks (-) the outside edge of every layer
// by a fixed distance, like XY compensation in other slicers. Holes in a layer (background not
// connected to the outside) are left as they are.
// A layer is a list of rows; each row is a flat array of solid runs [a0, b0, a1, b1, ...]
// (columns a..b-1 lit, sorted, not touching). Everything works on runs, so it is fast.

// background runs of one row (the gaps between solid runs) inside 0..w
function gaps(row, w) {
  const g = [];
  let x = 0;
  for (let i = 0; i < row.length; i += 2) { if (row[i] > x) g.push(x, row[i]); x = row[i + 1]; }
  if (x < w) g.push(x, w);
  return g;
}

// for each row, a Uint8Array with 1 per background run that is connected to the outside of the layer
function outsideFlags(bg, w) {
  const h = bg.length, start = new Int32Array(h + 1);
  for (let y = 0; y < h; y++) start[y + 1] = start[y] + bg[y].length / 2;
  const parent = new Int32Array(start[h]);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  // runs in neighbouring rows that overlap belong together (4-connected)
  for (let y = 0; y + 1 < h; y++) {
    const A = bg[y], B = bg[y + 1];
    let i = 0, j = 0;
    while (i < A.length && j < B.length) {
      if (A[i] < B[j + 1] && B[j] < A[i + 1]) union(start[y] + i / 2, start[y + 1] + j / 2);
      if (A[i + 1] < B[j + 1]) i += 2; else j += 2;
    }
  }
  const out = new Uint8Array(parent.length);
  for (let y = 0; y < h; y++) {
    const R = bg[y];
    for (let i = 0; i < R.length; i += 2) {
      if (y === 0 || y === h - 1 || R[i] === 0 || R[i + 1] === w) out[find(start[y] + i / 2)] = 1;
    }
  }
  return bg.map((R, y) => { const f = new Uint8Array(R.length / 2); for (let i = 0; i < f.length; i++) f[i] = out[find(start[y] + i)]; return f; });
}

// union of runs, sorted and merged, clipped to 0..w (w < 32768: a run packs into one int to sort fast)
function merge(list, w) {
  const n = list.length / 2;
  if (!n) return [];
  const keys = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, list[2 * i]), b = Math.min(w, list[2 * i + 1]);
    keys[i] = b > a ? a * 32768 + b : -1;
  }
  keys.sort();
  const res = [];
  for (let i = 0; i < n; i++) {
    const k = keys[i];
    if (k < 0) continue;
    const a = (k / 32768) | 0, b = k - a * 32768;
    if (res.length && a <= res[res.length - 1]) { if (b > res[res.length - 1]) res[res.length - 1] = b; } else res.push(a, b);
  }
  return res;
}

// a - b for two sorted run lists
function subtract(a, b) {
  const res = [];
  let j = 0;
  for (let i = 0; i < a.length; i += 2) {
    let x = a[i];
    const e = a[i + 1];
    while (j < b.length && b[j + 1] <= x) j += 2;
    let k = j;
    while (k < b.length && b[k] < e) {
      if (b[k] > x) res.push(x, b[k]);
      x = Math.max(x, b[k + 1]);
      k += 2;
    }
    if (x < e) res.push(x, e);
  }
  return res;
}

// rows grown by a round brush kx × ky pixels (half-widths)
function dilate(rows, sel, w, kx, ky) {
  const h = rows.length;
  const reach = [];
  for (let d = -ky; d <= ky; d++) reach.push(Math.round(kx * Math.sqrt(Math.max(0, 1 - (ky ? (d / ky) ** 2 : 0)))));
  return rows.map((_, y) => {
    const list = [];
    for (let d = -ky; d <= ky; d++) {
      const yy = y + d;
      if (yy < 0 || yy >= h) continue;
      const R = rows[yy], f = sel && sel[yy], r = reach[d + ky];
      for (let i = 0; i < R.length; i += 2) if (!f || f[i / 2]) list.push(R[i] - r, R[i + 1] + r);
    }
    return merge(list, w);
  });
}

// rows: solid runs per row; w: row width; kx, ky: offset in pixels (+ grow, - shrink)
export function offsetOuter(rows, w, kx, ky) {
  kx = Math.round(Math.abs(kx)) * Math.sign(kx); ky = Math.round(Math.abs(ky)) * Math.sign(ky);
  if (!kx && !ky) return rows;
  const bg = rows.map((R) => gaps(R, w));
  const out = outsideFlags(bg, w);
  if (kx > 0 || ky > 0) {
    // grow: everything within reach of the model, except the holes
    const grown = dilate(rows, null, w, Math.abs(kx), Math.abs(ky));
    return grown.map((G, y) => subtract(G, bg[y].filter((_, i) => !out[y][i >> 1])));
  }
  // shrink: take away everything within reach of the outside
  const near = dilate(bg, out, w, Math.abs(kx), Math.abs(ky));
  return rows.map((R, y) => subtract(R, near[y]));
}

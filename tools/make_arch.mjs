// Generates synthetic U-shaped dental-arch-like STLs for testing.
import fs from 'node:fs';
const out = process.argv[2] || 'test-stl';
fs.mkdirSync(out, { recursive: true });
function box(tris, cx, cy, z0, w, l, h, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = [];
  for (const dz of [0, h]) for (const [a, b] of [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]])
    P.push([cx + a * c - b * s, cy + a * s + b * c, z0 + dz]);
  const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  for (const f of F) tris.push(f.map((i) => P[i]));
}
function arch(R, k, seed) {
  const tris = [];
  let r = seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const N = 28;
  for (let i = 0; i < N; i++) {
    const t = -1.45 + (2.9 * i) / (N - 1);
    const x = R * Math.sin(t), y = R * k * Math.cos(t);
    const tx = R * Math.cos(t), ty = -R * k * Math.sin(t);
    const ang = Math.atan2(ty, tx);
    box(tris, x, y, 0, 3.2, 11, 13, ang); // base wall
    box(tris, x, y, 0, 5, 11, 1, ang); // flat foot
    if (i % 2 === 0) box(tris, x, y, 13, 3.6, 9, 3 + rnd() * 4, ang); // tooth
  }
  return tris;
}
function write(file, tris, rotX) {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  let o = 84;
  for (const t of tris) {
    o += 12;
    for (const [x, y, z] of t) {
      const Y = rotX ? -z : y, Z = rotX ? y : z; // stand it up to test "lay flat"
      buf.writeFloatLE(x, o); buf.writeFloatLE(Y, o + 4); buf.writeFloatLE(Z, o + 8); o += 12;
    }
    o += 2;
  }
  fs.writeFileSync(file, buf);
}
for (let i = 0; i < 14; i++) {
  const R = 25 + (i % 4) * 2, k = 0.8 + (i % 3) * 0.08;
  write(`${out}/arch_${String(i + 1).padStart(2, '0')}.stl`, arch(R, k, i + 7), i % 5 === 0);
}
console.log('ok');

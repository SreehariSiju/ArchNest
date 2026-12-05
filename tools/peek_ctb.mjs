import fs from 'node:fs';
import { cryptLayer } from '../src/ctb.js';
const b = fs.readFileSync(process.argv[2]); const dv = new DataView(b.buffer, b.byteOffset);
const key = dv.getUint32(100, true), defs = dv.getUint32(64, true), n = dv.getUint32(68, true), resX = dv.getUint32(52, true);
for (const li of process.argv.slice(3).map(Number)) {
  const o = defs + li * 36, addr = dv.getUint32(o + 12, true), size = dv.getUint32(o + 16, true);
  const d = cryptLayer(key, li, new Uint8Array(b.subarray(addr, addr + size)));
  const runs = []; let px = 0;
  for (let i = 0; i < d.length && runs.length < 6; i++) {
    let c = d[i], s = 1;
    if (c & 0x80) { c &= 0x7f; const l = d[++i];
      if (!(l & 0x80)) s = l; else if ((l & 0xc0) === 0x80) s = ((l & 0x3f) << 8) + d[++i];
      else if ((l & 0xe0) === 0xc0) { s = ((l & 0x1f) << 16) + (d[i + 1] << 8) + d[i + 2]; i += 2; }
      else { s = ((l & 0xf) << 24) + (d[i + 1] << 16) + (d[i + 2] << 8) + d[i + 3]; i += 3; } }
    runs.push([c, s, px % resX, Math.floor(px / resX)]); px += s;
  }
  console.log('layer', li, 'bytes', size, 'first runs [grey,len,x,y]:', JSON.stringify(runs));
}

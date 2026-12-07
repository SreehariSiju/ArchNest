// CTB v5 writer (Chitubox format), from the publicly documented file layout.
// All multi-byte values little endian. Speeds in mm/min, times in seconds.

const MAGIC_CTB = 0x12fd0086;
export const DISCLAIMER = 'Layout and record format for the ctb and cbddlp file types are the copyrighted programs or codes of CBD Technology (China) Inc..The Customer or User shall not in any manner reproduce, distribute, modify, decompile, disassemble, decrypt, extract, reverse engineer, lease, assign, or sublicense the said programs or codes.';
const RESERVED_V4 = 380;

// ---------- layer RLE ----------
// Mirror an RLE layer image (w x h, row-major): axis 'x' reverses each row (left <-> right),
// axis 'y' reverses the row order (front <-> back). Works on runs, so empty rows cost nothing.
export function flipRowsRLE(rle, w, h) { return mirrorRLE(rle, w, h, 'y'); }
export function mirrorRLE(rle, w, h, axis) {
  const rows = new Array(h);
  let row = 0, col = 0, i = 0;
  const add = (color, n) => {
    while (n > 0 && row < h) {
      const take = Math.min(n, w - col);
      if (color) (rows[row] || (rows[row] = [])).push(col, take, color);
      col += take; n -= take;
      if (col === w) { col = 0; row++; }
    }
  };
  while (i < rle.length) {
    const b = rle[i++];
    if (!(b & 0x80)) { add(b, 1); continue; }
    const color = b & 0x7f;
    const c = rle[i++];
    let n;
    if (!(c & 0x80)) n = c;
    else if ((c & 0xc0) === 0x80) n = ((c & 0x3f) << 8) | rle[i++];
    else if ((c & 0xe0) === 0xc0) { n = ((c & 0x1f) << 16) | (rle[i] << 8) | rle[i + 1]; i += 2; }
    else { n = ((c & 0x0f) * 16777216) + (rle[i] << 16) + (rle[i + 1] << 8) + rle[i + 2]; i += 3; }
    add(color, n);
  }
  const enc = new RleEncoder(Math.max(1024, rle.length + 64));
  for (let q = 0; q < h; q++) {
    const r = axis === 'y' ? h - 1 - q : q;
    let segs = rows[r];
    if (!segs) { enc.push(0, w); continue; }
    if (axis === 'x') { // mirror the runs of this row
      const m = [];
      for (let k = segs.length - 3; k >= 0; k -= 3) m.push(w - segs[k] - segs[k + 1], segs[k + 1], segs[k + 2]);
      segs = m;
    }
    let x = 0;
    for (let k = 0; k < segs.length; k += 3) {
      if (segs[k] > x) enc.push(0, segs[k] - x);
      enc.push(segs[k + 2], segs[k + 1]);
      x = segs[k] + segs[k + 1];
    }
    if (x < w) enc.push(0, w - x);
  }
  return enc.finish();
}
// Streaming encoder: push(grey7, count) in image order; call finish() to get bytes.
export class RleEncoder {
  constructor(cap = 1 << 16) { this.buf = new Uint8Array(cap); this.n = 0; this.color = 0x7f; this.stride = 0; this.lit = 0; }
  ensure(k) {
    if (this.n + k <= this.buf.length) return;
    let c = this.buf.length * 2; while (c < this.n + k) c *= 2;
    const b = new Uint8Array(c); b.set(this.buf.subarray(0, this.n)); this.buf = b;
  }
  push(grey7, count) {
    if (grey7 === this.color) { this.stride += count; return; }
    this.flush(); this.color = grey7; this.stride = count;
  }
  flush() {
    let s = this.stride, c = this.color;
    if (c) this.lit += s;
    while (s > 0) {
      const run = Math.min(s, 0xfffffff);
      this.rep(run, c); s -= run;
    }
    this.stride = 0;
  }
  rep(stride, color) {
    this.ensure(5);
    const b = this.buf;
    if (stride === 1) { b[this.n++] = color; return; }
    b[this.n++] = color | 0x80;
    if (stride <= 0x7f) b[this.n++] = stride;
    else if (stride <= 0x3fff) { b[this.n++] = (stride >> 8) | 0x80; b[this.n++] = stride & 0xff; }
    else if (stride <= 0x1fffff) { b[this.n++] = (stride >> 16) | 0xc0; b[this.n++] = (stride >> 8) & 0xff; b[this.n++] = stride & 0xff; }
    else { b[this.n++] = (stride >>> 24) | 0xe0; b[this.n++] = (stride >> 16) & 0xff; b[this.n++] = (stride >> 8) & 0xff; b[this.n++] = stride & 0xff; }
  }
  finish() { this.flush(); return this.buf.slice(0, this.n); }
}

export function cryptLayer(seed, layerIndex, data) {
  if (!seed) return data;
  const init = (Math.imul(seed, 0x2d83cdac) + 0xd8a83423) >>> 0;
  let key = Math.imul((Math.imul(layerIndex, 0x1e1530cd) + 0xec3d47cd) >>> 0, init) >>> 0;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let i = 0;
  for (; i + 4 <= data.length; i += 4) {
    dv.setUint32(i, (dv.getUint32(i, true) ^ key) >>> 0, true);
    key = (key + init) >>> 0;
  }
  for (let shift = 0; i < data.length; i++, shift += 8) data[i] ^= (key >>> shift) & 0xff;
  return data;
}

// ---------- preview (RGB15 RLE) ----------
export function encodePreview(rgba, w, h) {
  const out = [];
  const put16 = (v) => { out.push(v & 0xff, (v >> 8) & 0xff); };
  const MASK = 0x20, LIMIT = 0xfff;
  let color = 0, rep = 0;
  const emit = () => {
    if (rep === 0) return;
    if (rep === 1) put16(color & ~MASK);
    else if (rep === 2) { put16(color & ~MASK); put16(color & ~MASK); }
    else { put16(color | MASK); put16((rep - 1) | 0x3000); }
  };
  for (let p = 0; p < w * h; p++) {
    const r = rgba[p * 4], g = rgba[p * 4 + 1], b = rgba[p * 4 + 2];
    const c = (b >> 3) | ((g >> 2) << 5) | ((r >> 3) << 11);
    if (c === color) { if (++rep === LIMIT) { emit(); rep = 0; } }
    else { emit(); color = c; rep = 1; }
  }
  emit();
  return new Uint8Array(out);
}

// ---------- writer ----------
export class W {
  constructor() { this.chunks = []; this.pos = 0; this.cur = new DataView(new ArrayBuffer(1 << 16)); this.cn = 0; }
  _room(k) { if (this.cn + k > this.cur.byteLength) this._push(); }
  _push() { if (this.cn) { this.chunks.push(new Uint8Array(this.cur.buffer, 0, this.cn)); this.cur = new DataView(new ArrayBuffer(1 << 16)); this.cn = 0; } }
  u8(v) { this._room(1); this.cur.setUint8(this.cn, v); this.cn++; this.pos++; }
  u16(v) { this._room(2); this.cur.setUint16(this.cn, v, true); this.cn += 2; this.pos += 2; }
  u32(v) { this._room(4); this.cur.setUint32(this.cn, v >>> 0, true); this.cn += 4; this.pos += 4; }
  f32(v) { this._room(4); this.cur.setFloat32(this.cn, v, true); this.cn += 4; this.pos += 4; }
  bytes(b) { this._push(); this.chunks.push(b); this.pos += b.length; }
  zeros(n) { this.bytes(new Uint8Array(n)); }
  blob() { this._push(); return new Blob(this.chunks, { type: 'application/octet-stream' }); }
}
export const ascii = (s) => new TextEncoder().encode(s);

/*
  p = {
    resX, resY, bedX, bedY, bedZ, layerHeight, machineName,
    layers: [{ z, exposure, pwm, liftH1, liftS1, liftH2, liftS2, retS1, retH2, retS2, waitBefore, waitAfterCure, waitAfterLift, rle (encrypted later) }],
    bottomCount, transitionCount, exposure, bottomExposure, lightPWM, bottomPWM,
    bottom: {liftH1, liftS1, liftH2, liftS2, retS1, retH2, retS2}, normal: {...},
    waitBefore, waitAfterCure, waitAfterLift, volumeMl, weightG, cost, printTime,
    previewLarge: {w,h,data}, previewSmall: {w,h,data}, density
  }
*/
export function buildCTB(p) {
  const key = (Math.floor(Math.random() * (0x7fffffff - 255)) + 255) >>> 0;
  const nL = p.layers.length;
  const w = new W();
  // header placeholder (112 bytes) written at the end: collect values
  const H = {};
  w.zeros(112);

  const previews = [p.previewLarge, p.previewSmall];
  const prevAddr = [];
  for (const pv of previews) {
    prevAddr.push(w.pos);
    const enc = encodePreview(pv.data, pv.w, pv.h);
    w.u32(pv.w); w.u32(pv.h); w.u32(w.pos + 24); w.u32(enc.length);
    w.u32(0); w.u32(0); w.u32(0); w.u32(0);
    w.bytes(enc);
  }

  const b = p.bottom, n = p.normal;
  H.printParamsAddr = w.pos;
  w.f32(b.liftH1 + b.liftH2); w.f32(b.liftS1);
  w.f32(n.liftH1 + n.liftH2); w.f32(n.liftS1);
  w.f32(n.retS1);
  w.f32(p.volumeMl); w.f32(p.weightG); w.f32(p.cost);
  w.f32(0); w.f32(0); // light-off delays (we use wait times instead)
  w.u32(p.bottomCount);
  w.u32(0); w.u32(0); w.u32(0); w.u32(0);

  const name = ascii(p.machineName);
  H.slicerAddr = w.pos;
  const slicerSize = 76;
  const v4Addr = H.slicerAddr + slicerSize + name.length + DISCLAIMER.length;
  w.f32(b.liftH2); w.f32(b.liftS2); w.f32(n.liftH2); w.f32(n.liftS2);
  w.f32(n.retH2); w.f32(n.retS2); w.f32(p.waitAfterLift);
  w.u32(H.slicerAddr + slicerSize); w.u32(name.length);
  w.u8(0x0f); w.u16(0); w.u8(0x50);
  w.u32(Math.floor(Date.now() / 60000));
  w.u32(1); // AA level
  w.u32(0x01090000);
  w.f32(p.waitBefore); w.f32(p.waitAfterLift);
  w.u32(p.transitionCount);
  w.u32(v4Addr);
  w.u32(0); w.u32(0);
  w.bytes(name);

  const discAddr = w.pos;
  const disc = ascii(DISCLAIMER);
  if (disc.length !== 320) throw new Error('disclaimer size');
  w.bytes(disc);

  const resinAddr = w.pos + 84 + RESERVED_V4;
  w.f32(b.retS1); w.f32(b.retS2);
  w.u32(0); w.f32(4); w.u32(0); w.f32(4);
  w.f32(p.waitBefore); w.f32(p.waitAfterLift); w.f32(p.waitAfterCure);
  w.f32(b.retH2);
  w.f32(0); w.u32(0); w.u32(5);
  w.u32(nL - 1);
  w.u32(0); w.u32(0); w.u32(0); w.u32(0);
  w.u32(discAddr); w.u32(320); w.u32(resinAddr);
  w.zeros(RESERVED_V4);

  // resin parameters (v5)
  const resinSize = 40 + name.length;
  const mAddr = resinAddr + resinSize - name.length;
  w.u32(0); w.u8(0); w.u8(0); w.u8(0); w.u8(0);
  w.u32(mAddr); w.u32(0); w.u32(mAddr); w.u32(0); w.u32(mAddr); w.u32(name.length);
  w.f32(p.density || 1.1); w.u32(0);
  w.bytes(name);

  // layer table then layer data
  H.layerDefAddr = w.pos;
  const tableStart = w.pos;
  let dataOff = tableStart + 36 * nL;
  const defs = [];
  for (let i = 0; i < nL; i++) {
    const L = p.layers[i];
    // The printer cures the plate upside down, so the LCD needs the plate seen from below: each row
    // is mirrored left-right compared with our top-down slices. Checked with test prints on a Mighty Revo:
    // no flip printed mirrored; a front-back flip printed the right shape but turned 180 degrees on the
    // plate; left-right gives the right shape in the right place.
    const img = p.mirror === false ? L.rle.slice() : mirrorRLE(L.rle, p.resX, p.resY, 'x');
    const rle = cryptLayer(key, i, img); // own copy: the plain layers are still used for the layer preview
    const addr = dataOff + 84;
    defs.push({ L, rle, addr });
    dataOff = addr + rle.length;
  }
  const writeDef = (L, addr, size) => {
    w.f32(L.z); w.f32(L.exposure); w.f32(0);
    w.u32(addr); w.u32(size); w.u32(0); w.u32(84); w.u32(0); w.u32(0);
  };
  for (const d of defs) writeDef(d.L, d.addr, d.rle.length);
  for (const d of defs) {
    const L = d.L;
    writeDef(L, d.addr, d.rle.length);
    w.u32(84 + d.rle.length);
    w.f32(L.liftH1 + L.liftH2); w.f32(L.liftS1); w.f32(L.liftH2); w.f32(L.liftS2);
    w.f32(L.retS1); w.f32(L.retH2); w.f32(L.retS2);
    w.f32(L.waitAfterCure); w.f32(L.waitAfterLift); w.f32(L.waitBefore);
    w.f32(L.pwm);
    w.bytes(d.rle);
  }

  // header
  const hb = new DataView(new ArrayBuffer(112));
  let o = 0;
  const u = (v) => { hb.setUint32(o, v >>> 0, true); o += 4; };
  const f = (v) => { hb.setFloat32(o, v, true); o += 4; };
  u(MAGIC_CTB); u(5);
  f(p.bedX); f(p.bedY); f(p.bedZ);
  u(0); u(0);
  f(p.layers.length ? p.layers[nL - 1].z : 0); f(p.layerHeight);
  f(p.exposure); f(p.bottomExposure); f(0);
  u(p.bottomCount); u(p.resX); u(p.resY);
  u(prevAddr[0]); u(H.layerDefAddr); u(nL); u(prevAddr[1]);
  // ProjectorType: 0 = show the layer images as they are, 1 = printer mirrors them left-right
  // (display mirror: horizontal). Our images are already a true top-down view, so it
  // must be 0, the same as ChituBox writes for the Mighty Revo (mirror type "none"). With 1 the
  // prints came out mirrored.
  u(Math.round(p.printTime)); u(0);
  u(H.printParamsAddr); u(60); u(1);
  hb.setUint16(o, p.lightPWM, true); o += 2;
  hb.setUint16(o, p.bottomPWM, true); o += 2;
  u(key); u(H.slicerAddr); u(slicerSize);
  w.chunks[0] = new Uint8Array(hb.buffer);
  return w.blob();
}

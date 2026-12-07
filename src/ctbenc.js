// Encrypted CTB writer (CTB v5, "encrypted" variant), the file type ChituBox writes and that
// SDCP printers such as the Phrozen Sonic Mighty Revo need: plain CTB shows greyed out on them.
//
// Layout: 48-byte header, slicer settings (288 bytes, AES-256-CBC), previews, machine name,
// disclaimer, resin parameters, layer pointer table, layers (88-byte definition + RLE image,
// XOR-scrambled per layer), 8 bytes, signature (encrypted SHA-256 of the checksum), 4 bytes.
// All values little endian. Speeds in mm/min, times in seconds, heights in mm.
// Runs in the browser and in Node (WebCrypto), so it needs no extra program.

import { encodePreview, mirrorRLE, cryptLayer, ascii, DISCLAIMER, W } from './ctb.js';

const MAGIC = 0x12fd0107;
const VERSION = 5;
const HEADER_SIZE = 48;
const SETTINGS_SIZE = 288;
const LAYER_DEF_SIZE = 88;
const LAYER_KEY = 0xefbeadde;
const CHECKSUM = 0xcafebabe;
const PAGE = 2 ** 32;
const hex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
const KEY = hex('d05b8e3371de3d1ae54f22dddf5bfd94ab5d643a9d7ebfaf4203f310d8522aea');
const IV = hex('0f010a05050b060708060a0c0c0d090f');

const subtle = globalThis.crypto.subtle;
let aesKey = null;
// AES-256-CBC without padding: WebCrypto always pads, so encrypt and drop the extra last block
// (data is a whole number of 16-byte blocks, so the blocks before it are not affected).
async function aes(data) {
  aesKey ??= await subtle.importKey('raw', KEY, { name: 'AES-CBC' }, false, ['encrypt']);
  const out = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: IV }, aesKey, data));
  return out.slice(0, data.length);
}

/* p: the same object buildCTB() takes (see ctb.js). Returns a Promise<Blob>. */
export async function buildEncryptedCTB(p) {
  const nL = p.layers.length;
  const b = p.bottom, n = p.normal;
  const w = new W();
  w.zeros(HEADER_SIZE + SETTINGS_SIZE); // header and settings are written at the end
  const S = {};

  // previews: 16-byte table (width, height, image offset, image length) then the RGB15 image
  const prevAddr = [];
  for (const pv of [p.previewLarge, p.previewSmall]) {
    prevAddr.push(w.pos);
    const enc = encodePreview(pv.data, pv.w, pv.h);
    w.u32(pv.w); w.u32(pv.h); w.u32(w.pos + 8); w.u32(enc.length);
    w.bytes(enc);
  }

  const name = ascii(p.machineName || 'default');
  S.machineNameAddr = w.pos; w.bytes(name);
  const disc = ascii(DISCLAIMER);
  if (disc.length !== 320) throw new Error('disclaimer size');
  S.disclaimerAddr = w.pos; w.bytes(disc);

  // resin parameters: 40 bytes then resin type, resin name and machine name (types/names left empty)
  S.resinAddr = w.pos;
  const mAddr = S.resinAddr + 40;
  w.u32(0); w.u8(0); w.u8(0); w.u8(0); w.u8(0);
  w.u32(mAddr); w.u32(0); w.u32(mAddr); w.u32(0); w.u32(mAddr); w.u32(name.length);
  w.f32(p.density || 1.1); w.u32(0);
  w.bytes(name);

  // layer pointers (16 bytes each), then each layer: definition + image
  S.layerPtrAddr = w.pos;
  let pos = w.pos + 16 * nL;
  const layers = [];
  for (let i = 0; i < nL; i++) {
    const L = p.layers[i];
    // the printer needs the plate seen from below: rows mirrored left-right (see ctb.js)
    const img = p.mirror === false ? L.rle.slice() : mirrorRLE(L.rle, p.resX, p.resY, 'x');
    const rle = cryptLayer(LAYER_KEY, i, img);
    layers.push({ L, rle, at: pos });
    pos += LAYER_DEF_SIZE + rle.length;
  }
  for (const { at } of layers) {
    const page = Math.floor(at / PAGE);
    w.u32(at - page * PAGE); w.u32(page); w.u32(LAYER_DEF_SIZE); w.u32(0);
  }
  for (const { L, rle, at } of layers) {
    const dataAt = at + LAYER_DEF_SIZE, page = Math.floor(dataAt / PAGE);
    w.u32(LAYER_DEF_SIZE); w.f32(L.z); w.f32(L.exposure); w.f32(0);
    w.u32(dataAt - page * PAGE); w.u32(page); w.u32(rle.length); w.u32(0);
    w.u32(0); w.u32(0); // not AES-encrypted
    w.f32(L.liftH1 + L.liftH2); w.f32(L.liftS1); w.f32(L.liftH2); w.f32(L.liftS2);
    w.f32(L.retS1); w.f32(L.retH2); w.f32(L.retS2);
    w.f32(L.waitAfterCure); w.f32(L.waitAfterLift); w.f32(L.waitBefore);
    w.f32(L.pwm); w.u32(0);
    w.bytes(rle);
  }
  w.u32(1109414650); w.u32(0);

  // signature: encrypted SHA-256 of the checksum value (8 bytes, little endian)
  const ck = new DataView(new ArrayBuffer(8)); ck.setUint32(0, CHECKSUM, true);
  const sig = await aes(new Uint8Array(await subtle.digest('SHA-256', ck.buffer)));
  const sigAddr = w.pos;
  w.bytes(sig);
  w.u32(1833054899);

  // settings
  const sb = new DataView(new ArrayBuffer(SETTINGS_SIZE));
  let o = 0;
  const u = (v) => { sb.setUint32(o, v >>> 0, true); o += 4; };
  const f = (v) => { sb.setFloat32(o, v, true); o += 4; };
  const u16 = (v) => { sb.setUint16(o, v, true); o += 2; };
  const u8 = (v) => { sb.setUint8(o, v); o += 1; };
  u(CHECKSUM); u(0);
  u(S.layerPtrAddr);
  f(p.bedX); f(p.bedY); f(p.bedZ);
  u(0); u(0);
  f(nL ? p.layers[nL - 1].z : 0); f(p.layerHeight);
  f(p.exposure); f(p.bottomExposure); f(0);
  u(p.bottomCount); u(p.resX); u(p.resY); u(nL);
  u(prevAddr[0]); u(prevAddr[1]);
  u(Math.round(p.printTime));
  u(0); // projector type 0: images are used as they are (see ctb.js)
  f(b.liftH1 + b.liftH2); f(b.liftS1); f(n.liftH1 + n.liftH2); f(n.liftS1); f(n.retS1);
  f(p.volumeMl); f(p.weightG); f(p.cost);
  f(0); // bottom light-off delay
  u(1);
  u16(p.lightPWM); u16(p.bottomPWM);
  u(LAYER_KEY);
  f(b.liftH2); f(b.liftS2); f(n.liftH2); f(n.liftS2); f(n.retH2); f(n.retS2);
  f(p.waitAfterLift);
  u(S.machineNameAddr); u(name.length);
  // per-layer settings flag: on only when some layer differs from the bottom/normal values (exposure
  // tests), so the printer follows each layer's own values then. Transition layers don't count.
  const KEYS = ['liftH1', 'liftS1', 'liftH2', 'liftS2', 'retS1', 'retH2', 'retS2'];
  const perLayer = p.layers.some((L, i) => {
    const isB = i < p.bottomCount, g = isB ? b : n;
    const transition = !isB && i < p.bottomCount + (p.transitionCount || 0); // the printer works these out itself
    return (!transition && L.exposure !== (isB ? p.bottomExposure : p.exposure)) || L.pwm !== (isB ? p.bottomPWM : p.lightPWM)
      || KEYS.some((k) => L[k] !== g[k]) || L.waitBefore !== p.waitBefore || L.waitAfterCure !== p.waitAfterCure || L.waitAfterLift !== p.waitAfterLift;
  });
  u8(0x0f); u16(0); u8(perLayer ? 0x40 : 0); // anti-alias flag, padding, per-layer settings flag
  u(Math.floor(Date.now() / 60000));
  u(1); // anti-alias level
  f(p.waitBefore); f(p.waitAfterLift);
  u(p.transitionCount);
  f(b.retS1); f(b.retS2);
  u(0); f(4); u(0); f(4);
  f(p.waitBefore); f(p.waitAfterLift); f(p.waitAfterCure);
  f(b.retH2);
  u(0); u(0); u(4);
  u(nL - 1);
  u(0); u(0); u(0); u(0);
  u(S.disclaimerAddr); u(320);
  u(0); u(S.resinAddr); u(0); u(0);
  if (o !== SETTINGS_SIZE) throw new Error('settings size ' + o);
  const settings = await aes(new Uint8Array(sb.buffer));

  const hb = new DataView(new ArrayBuffer(HEADER_SIZE));
  o = 0;
  const h = (v) => { hb.setUint32(o, v >>> 0, true); o += 4; };
  h(MAGIC); h(SETTINGS_SIZE); h(HEADER_SIZE); h(0); h(VERSION); h(sig.length); h(sigAddr); h(0);
  hb.setUint16(o, 1, true); hb.setUint16(o + 2, 1, true); o += 4;
  h(0); h(42); h(0);

  const head = new Uint8Array(HEADER_SIZE + SETTINGS_SIZE);
  head.set(new Uint8Array(hb.buffer), 0); head.set(settings, HEADER_SIZE);
  w._push();
  w.chunks[0] = head;
  return w.blob();
}

// ---------- reading (resin settings import) ----------
// AES-256-CBC decrypt without padding: WebCrypto insists on padding, so add one block that
// decrypts to a full padding block, then drop it.
async function aesDecrypt(data) {
  const k = await subtle.importKey('raw', KEY, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
  const last = data.slice(data.length - 16);
  const pad = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: last }, k, new Uint8Array(16).fill(16))).slice(0, 16);
  const all = new Uint8Array(data.length + 16); all.set(data); all.set(pad, data.length);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: IV }, k, all));
}
const r2 = (v) => Math.round(v * 100) / 100;

/* Resin profile and printer from an encrypted CTB (ChituBox, ArchNest). null if it isn't one. */
export async function parseEncryptedCtb(buf, fileName) {
  const dv = new DataView(buf);
  if (buf.byteLength < HEADER_SIZE + SETTINGS_SIZE || dv.getUint32(0, true) !== MAGIC) return null;
  const sOff = dv.getUint32(8, true), sLen = dv.getUint32(4, true);
  if (sLen < SETTINGS_SIZE || sOff + sLen > buf.byteLength) return null;
  const s = new DataView((await aesDecrypt(new Uint8Array(buf, sOff, sLen))).buffer);
  const f = (o) => r2(s.getFloat32(o, true)), u = (o) => s.getUint32(o, true);
  const nL = u(64), ptr = u(8), bottomCount = u(52);
  // per-layer waits and light power, from the first bottom layer and the first normal layer
  const layer = (i) => {
    if (i >= nL || ptr + 16 * (i + 1) > buf.byteLength) return null;
    const at = dv.getUint32(ptr + 16 * i, true) + dv.getUint32(ptr + 16 * i + 4, true) * PAGE;
    if (at + LAYER_DEF_SIZE > buf.byteLength) return null;
    const g = (o) => r2(dv.getFloat32(at + o, true));
    return { waitAfterCure: g(68), waitAfterLift: g(72), waitBefore: g(76), pwm: Math.round(dv.getFloat32(at + 80, true)) };
  };
  const B = layer(0) || {}, N = layer(Math.min(bottomCount, nL - 1)) || {};
  const p = {
    name: fileName.replace(/\.[^.]+$/, ''),
    layerHeight: f(36), bottomCount, transitionCount: u(188), exposure: f(40), bottomExposure: f(44),
    pwm: N.pwm || s.getUint16(124, true) || 255, bottomPwm: B.pwm || s.getUint16(126, true) || 255,
    waitBefore: N.waitBefore ?? f(180), bottomWaitBefore: B.waitBefore ?? f(216),
    waitAfterCure: N.waitAfterCure ?? f(224), bottomWaitAfterCure: B.waitAfterCure ?? f(224),
    waitAfterLift: N.waitAfterLift ?? f(156), bottomWaitAfterLift: B.waitAfterLift ?? f(156),
    bLiftH1: r2(Math.max(0, f(84) - f(132))), bLiftS1: f(88), bLiftH2: f(132), bLiftS2: f(136) || f(88),
    bRetS1: f(192) || f(100), bRetH2: f(228), bRetS2: f(196) || f(192) || f(100),
    nLiftH1: r2(Math.max(0, f(92) - f(140))), nLiftS1: f(96), nLiftH2: f(140), nLiftS2: f(144) || f(96),
    nRetS1: f(100), nRetH2: f(148), nRetS2: f(152) || f(100),
  };
  if (f(104) > 0 && f(108) > 0) p.density = r2(f(108) / f(104));
  const machine = { resX: u(56), resY: u(60), w: f(12), d: f(16), h: f(20) };
  const mo = u(160), ml = u(164);
  if (mo && ml > 0 && ml < 256 && mo + ml <= buf.byteLength) machine.name = new TextDecoder().decode(new Uint8Array(buf, mo, ml)).replace(/\0+$/, '');
  return { profile: p, machine, source: 'Chitubox file v5' };
}

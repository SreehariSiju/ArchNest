// Minimal ZIP reader: lists entries from the central directory and inflates them
// with the browser's DecompressionStream. Handles stored (0) and deflate (8) entries.
export async function readZip(buf, wanted = () => true) {
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid zip file');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const nameBytes = new Uint8Array(buf, p + 46, nameLen);
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'utf-8').decode(nameBytes);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || !wanted(name)) continue;
    if (flags & 1) throw new Error(`${name} is password protected`);
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = new Uint8Array(buf, start, csize);
    let data;
    if (method === 0) data = raw.slice().buffer;
    else if (method === 8) data = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    else throw new Error(`${name}: unsupported zip compression (${method})`);
    out.push({ name: name.split('/').pop(), path: name, data });
  }
  return out;
}

// ZIP writer: files = [{ name, data: Uint8Array | ArrayBuffer }] -> Blob
const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
export async function writeZip(files, onFile = () => {}) {
  const parts = [], dir = [], now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let at = 0, dirSize = 0;
  for (const f of files) {
    onFile(f);
    const raw = new Uint8Array(typeof f.data === 'function' ? f.data() : f.data), name = new TextEncoder().encode(f.name);
    let c = 0xffffffff;
    for (let i = 0; i < raw.length; i++) c = CRC[(c ^ raw[i]) & 255] ^ (c >>> 8);
    const body = await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
    const head = (central) => {
      const h = new DataView(new ArrayBuffer(central ? 46 : 30)), o = central ? 2 : 0;
      h.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
      if (central) h.setUint16(4, 20, true);
      h.setUint16(4 + o, 20, true); h.setUint16(6 + o, 0x800, true); h.setUint16(8 + o, 8, true);
      h.setUint16(10 + o, time, true); h.setUint16(12 + o, date, true);
      h.setUint32(14 + o, (c ^ 0xffffffff) >>> 0, true); h.setUint32(18 + o, body.size, true); h.setUint32(22 + o, raw.length, true);
      h.setUint16(26 + o, name.length, true);
      if (central) h.setUint32(42, at, true);
      return h;
    };
    parts.push(head(false), name, body); dir.push(head(true), name);
    dirSize += 46 + name.length;
    at += 30 + name.length + body.size;
    if (at > 0xf0000000) throw new Error('too big for one zip file (4 GB)');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...dir, end], { type: 'application/zip' });
}

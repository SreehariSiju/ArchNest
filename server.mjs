// Local helper for ArchNest: serves the app and talks to ChiTu-board resin printers
// on the LAN (SDCP V3 and legacy ChiTu WiFi). No dependencies; needs Node 22+.
import http from 'node:http';
import dgram from 'node:dgram';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { exec, execFile } from 'node:child_process';

const PORT = Number(process.env.PORT) || 5180;
const DIR = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(DIR, 'dist', 'index.html');
const CHUNK = 1024 * 1024;

// ---------- discovery (UDP broadcast "M99999" on port 3000) ----------
function broadcastAddrs() {
  const out = new Set(['255.255.255.255']);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const ip = a.address.split('.').map(Number), mask = a.netmask.split('.').map(Number);
    out.add(ip.map((v, i) => (v & mask[i]) | (~mask[i] & 255)).join('.'));
  }
  return [...out];
}
// Two kinds of ChiTu-board printers answer "M99999":
//  - SDCP V3 (JSON reply): Phrozen Revo / Mighty, Elegoo Saturn 3/4 Ultra, Mars 4/5 Ultra, other CBD boards
//  - legacy ChiTu WiFi (text reply "ok MAC:.. IP:.. VER:.. ID:.. NAME:.."): older ChiTu boards with WiFi
// Both are normalised to { Id, Data: {...}, proto }.
function parseReply(text, fromIp) {
  try {
    const j = JSON.parse(text);
    if (j?.Data?.MainboardIP || j?.Data?.MainboardID) { j.Data.MainboardIP ||= fromIp; j.proto = 'sdcp'; return j; }
  } catch {}
  if (/^ok\b/i.test(text) && /MAC:|IP:|NAME:/i.test(text)) {
    const g = (k) => (new RegExp(`${k}:(\\S+)`, 'i').exec(text) || [])[1] || '';
    return { proto: 'legacy', Id: '', Data: { Name: g('NAME') || 'ChiTu printer', MachineName: g('NAME') || 'ChiTu WiFi printer', MainboardIP: g('IP') || fromIp, MainboardID: g('MAC') || g('ID') || fromIp, FirmwareVersion: g('VER'), ProtocolVersion: 'legacy' } };
  }
  return null;
}
function discover(ms = 2000, target = null) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket('udp4');
    let done = false;
    const finish = () => { if (done) return; done = true; try { sock.close(); } catch {} resolve([...found.values()]); };
    sock.on('message', (msg, rinfo) => {
      const j = parseReply(msg.toString(), rinfo.address);
      if (j) { found.set(j.Data.MainboardIP, j); if (target) finish(); }
    });
    sock.on('error', () => {});
    sock.bind(() => {
      sock.setBroadcast(true);
      for (const a of target ? [target] : broadcastAddrs()) sock.send('M99999', 3000, a);
    });
    setTimeout(finish, ms);
  });
}
// ask one printer directly (unicast): works where broadcast is blocked
const identify = async (ip) => (await discover(2500, ip))[0] || null;

// ---------- SDCP over websocket ----------
function sdcpRequest(ip, info, cmd, data, waitMs = 8000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${ip}:3030/websocket`);
    const reqId = crypto.randomUUID().replace(/-/g, '');
    const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error(`No answer from printer (cmd ${cmd})`)); }, waitMs);
    ws.onerror = () => { clearTimeout(timer); reject(new Error(`Cannot connect to ws://${ip}:3030`)); };
    ws.onopen = () => {
      ws.send(JSON.stringify({
        Id: info.Id,
        Data: { Cmd: cmd, Data: data, RequestID: reqId, MainboardID: info.Data.MainboardID, TimeStamp: Math.floor(Date.now() / 1000), From: 0 },
        Topic: `sdcp/request/${info.Data.MainboardID}`,
      }));
    };
    let status = null, attributes = null;
    // Cmd 0 / Cmd 1: the status / attribute report follows the ack on its own topic
    const want = cmd === 0 ? 'status' : cmd === 1 ? 'attributes' : null;
    const take = (j) => {
      if (j.Topic?.startsWith('sdcp/status/')) status = j.Status;
      if (j.Topic?.startsWith('sdcp/attributes/')) attributes = j.Attributes;
    };
    ws.onmessage = (e) => {
      let j; try { j = JSON.parse(e.data); } catch { return; }
      take(j);
      if (j.Topic?.startsWith('sdcp/response/') && j.Data?.RequestID === reqId) {
        clearTimeout(timer);
        const done = () => { try { ws.close(); } catch {} resolve({ response: j.Data, status, attributes }); };
        const have = () => (want === 'status' ? status : want === 'attributes' ? attributes : true);
        if (!have()) {
          const t2 = setTimeout(done, 2500);
          ws.onmessage = (e2) => { try { take(JSON.parse(e2.data)); if (have()) { clearTimeout(t2); done(); } } catch {} };
        } else done();
      }
    };
  });
}
async function getInfo(ip, id, mainboardId) {
  if (id && mainboardId) return { Id: id, Data: { MainboardID: mainboardId, MainboardIP: ip } };
  const j = await identify(ip);
  if (!j) throw new Error(`Printer at ${ip} did not answer. Is it on and on the same network?`);
  return j;
}

// ---------- upload (HTTP multipart, 1 MB chunks) ----------
// Each chunk goes as one ready-made body with a Content-Length. Node's fetch + FormData sends the
// form with chunked transfer encoding, which the printer reads very slowly (~8.5 s per MB, measured
// on a Mighty Revo); with a Content-Length only the first chunk is slow (the printer sets up the
// file) and the rest take ~0.4 s each. Chunks bigger than 1 MB are refused.
const upAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
function postChunk(ip, fields, name, part) {
  const B = '----ArchNest' + crypto.randomBytes(12).toString('hex');
  const NL = '\r\n';
  const head = Object.entries(fields).map(([k, v]) => `--${B}${NL}Content-Disposition: form-data; name="${k}"${NL}${NL}${v}${NL}`).join('') +
    `--${B}${NL}Content-Disposition: form-data; name="File"; filename="${name.replace(/"/g, '_')}"${NL}Content-Type: application/octet-stream${NL}${NL}`;
  const body = Buffer.concat([Buffer.from(head), part, Buffer.from(`${NL}--${B}--${NL}`)]);
  return new Promise((ok, fail) => {
    const req = http.request({ host: ip, port: 3030, path: '/uploadFile/upload', method: 'POST', agent: upAgent, timeout: 120000,
      headers: { 'Content-Type': `multipart/form-data; boundary=${B}`, 'Content-Length': body.length } }, (res) => {
      let d = ''; res.setEncoding('utf8');
      res.on('data', (c) => (d += c));
      res.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch {} ok({ ok: res.statusCode >= 200 && res.statusCode < 300, body: j }); });
    });
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.on('error', fail);
    req.end(body);
  });
}
async function upload(ip, name, buf, onProgress) {
  const md5 = crypto.createHash('md5').update(buf).digest('hex');
  const uuid = crypto.randomUUID().replace(/-/g, '');
  for (let off = 0; off < buf.length; off += CHUNK) {
    const part = buf.subarray(off, Math.min(off + CHUNK, buf.length));
    const fields = { 'S-File-MD5': md5, Check: '1', Offset: String(off), Uuid: uuid, TotalSize: String(buf.length) };
    let r;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { r = await postChunk(ip, fields, name, part); break; }
      catch (e) { if (attempt === 2) throw new Error(`Upload failed: ${e.message}`); await new Promise((q) => setTimeout(q, 1000)); }
    }
    if (!r.ok || r.body.success === false) throw new Error(`Printer refused upload: ${JSON.stringify(r.body.messages || r.body)}`);
    onProgress(Math.min(off + CHUNK, buf.length), buf.length);
  }
}

// ---------- legacy ChiTu WiFi (UDP port 3000, G-code style) ----------
// M28 <name> opens a file, data goes in packets: payload + offset(u32 LE) + XOR checksum + 0x83,
// M29 closes it, M6030 ':<name>' starts the print. Each step answers "ok ...".
function legacySession(ip) {
  const sock = dgram.createSocket('udp4');
  let waiter = null;
  sock.on('message', (msg) => { const t = msg.toString(); if (waiter) { const w = waiter; waiter = null; w(t); } });
  sock.on('error', () => {});
  const ready = new Promise((r) => sock.bind(r));
  const send = async (data, ms = 3000) => {
    await ready;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { waiter = null; reject(new Error('Printer did not answer')); }, ms);
      waiter = (txt) => { clearTimeout(t); resolve(txt); };
      sock.send(typeof data === 'string' ? Buffer.from(data) : data, 3000, ip);
    });
  };
  return { send, close: () => { try { sock.close(); } catch {} } };
}
async function legacyUpload(ip, name, buf, onProgress) {
  const s = legacySession(ip);
  const PK = 0x500;
  try {
    const r = await s.send(`M28 ${name}`);
    if (!/ok/i.test(r)) throw new Error(`Printer refused file: ${r.trim()}`);
    for (let off = 0; off < buf.length; off += PK) {
      const part = buf.subarray(off, Math.min(off + PK, buf.length));
      const pkt = Buffer.alloc(part.length + 6);
      part.copy(pkt, 0); pkt.writeUInt32LE(off, part.length);
      let x = 0; for (let i = 0; i < part.length + 4; i++) x ^= pkt[i];
      pkt[part.length + 4] = x; pkt[part.length + 5] = 0x83;
      let ok = false;
      for (let attempt = 0; attempt < 5 && !ok; attempt++) {
        try { ok = /ok/i.test(await s.send(pkt, 2000)); } catch {}
      }
      if (!ok) throw new Error(`Upload failed at ${off} bytes`);
      if ((off / PK) % 64 === 0 || off + PK >= buf.length) onProgress(Math.min(off + PK, buf.length), buf.length);
    }
    await s.send('M29', 10000);
  } finally { s.close(); }
}
async function legacyCommand(ip, cmd, ms = 5000) {
  const s = legacySession(ip);
  try { return await s.send(cmd, ms); } finally { s.close(); }
}

// ---------- file conversion with UVtools (for printers that want .goo, .prz, .pwmx …) ----------
// fmt 'ctbenc' = encrypted CTB (what ChituBox sends; required by e.g. Phrozen Revo firmware)
const FORMATS = { ctbenc: { target: 'CTBEncryptedFile', ext: 'ctb', args: ['-v', '5'] } };
async function convertWithUVtools(buf, fmt) {
  const F = FORMATS[fmt] || { target: fmt, ext: fmt, args: [] };
  const exe = findUVtools();
  if (!exe) throw new Error(fmt === 'ctbenc'
    ? 'This printer needs encrypted CTB files. Install UVtools (free, https://github.com/sn4k3/UVtools) so ArchNest can write them.'
    : `This printer needs .${F.ext} files. Install UVtools (https://github.com/sn4k3/UVtools) so the app can convert, or slice for it in its own software.`);
  const base = path.join(os.tmpdir(), `ta_conv_${Date.now()}`);
  const src = base + '.src.ctb', dst = base + '.' + F.ext;
  fs.writeFileSync(src, buf);
  try {
    // Only use the output when UVtools finished without an error: a half-written file shows greyed out on the printer.
    await new Promise((ok, fail) => execFile(exe, ['convert', src, F.target, dst, ...F.args], { maxBuffer: 64 << 20, timeout: 600000 },
      (err, stdout, stderr) => (!err && fs.existsSync(dst) ? ok() : fail(new Error('UVtools could not convert: ' + (stderr || err?.message || stdout || 'no output file').trim().split(String.fromCharCode(10))[0].trim().slice(0, 300))))));
    // Read the converted file back: it must open and have the same resolution and layer count as the original.
    const props = async (file) => {
      const out = await new Promise((ok, fail) => execFile(exe, ['print-properties', file, '--partial-mode'], { maxBuffer: 64 << 20, timeout: 180000 },
        (err, stdout, stderr) => (err && !stdout ? fail(new Error(stderr || err.message)) : ok(stdout))));
      const P = {};
      for (const line of out.split(/\r?\n/)) { const m = /^([A-Za-z0-9]+): (.*)$/.exec(line); if (m && !(m[1] in P)) P[m[1]] = m[2]; }
      return P;
    };
    const [a, b] = await Promise.all([props(src), props(dst)]);
    for (const k of ['ResolutionX', 'ResolutionY', 'LayerCount'])
      if (!b[k] || a[k] !== b[k]) throw new Error(`UVtools wrote a damaged file (${k}: ${b[k] || 'missing'}, expected ${a[k]}). Nothing was sent; try again.`);
    return fs.readFileSync(dst);
  } finally { fs.rmSync(src, { force: true }); fs.rmSync(dst, { force: true }); }
}

function findUVtools() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  const c = [process.env.UVTOOLS,
    // Windows
    'C:/Program Files/UVtools/UVtoolsCmd.exe', path.join(process.env.LOCALAPPDATA || '', 'Programs/UVtools/UVtoolsCmd.exe'),
    // macOS
    '/Applications/UVtools.app/Contents/MacOS/UVtoolsCmd', path.join(home, 'Applications/UVtools.app/Contents/MacOS/UVtoolsCmd'),
    // Linux (install script puts it in /opt or ~/Applications; also anything on PATH)
    '/opt/uvtools/UVtoolsCmd', '/usr/bin/UVtoolsCmd', '/usr/local/bin/UVtoolsCmd', path.join(home, 'Applications/UVtools/UVtoolsCmd'),
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, process.platform === 'win32' ? 'UVtoolsCmd.exe' : 'UVtoolsCmd'))];
  return c.find((x) => x && fs.existsSync(x));
}

// ---------- HTTP server ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
const PRINT_ACK = ['OK', 'Printer busy', 'File not found', 'MD5 check failed', 'File read failed', 'Resolution does not match this printer', 'Unknown file format', 'Machine model mismatch'];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const q = Object.fromEntries(url.searchParams);
  try {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(APP).pipe(res);
      return;
    }
    if (url.pathname === '/api/ping') return json(res, 200, { ok: true });
    if (url.pathname === '/api/discover' || url.pathname === '/api/identify') {
      const list = url.pathname === '/api/identify' ? [await identify(q.ip)].filter(Boolean) : await discover();
      // SDCP printers report their own resolution, plate size and accepted file types
      await Promise.all(list.filter((j) => j.proto === 'sdcp').map(async (j) => {
        try { j.attributes = (await sdcpRequest(j.Data.MainboardIP, j, 1, {}, 4000)).attributes; } catch {}
      }));
      if (url.pathname === '/api/identify' && !list.length) return json(res, 404, { error: `No printer answered at ${q.ip}.` });
      return json(res, 200, list);
    }
    if (url.pathname === '/api/convert' && req.method === 'POST') {
      const out = await convertWithUVtools(await readBody(req), (q.fmt || 'ctbenc').replace(/[^a-z0-9]/gi, '').toLowerCase());
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(out);
      return;
    }
    if (url.pathname === '/api/caps') return json(res, 200, { uvtools: !!findUVtools() });
    if (url.pathname === '/api/status') {
      const info = await getInfo(q.ip, q.id, q.mb);
      const r = await sdcpRequest(q.ip, info, 0, {}, 5000);
      return json(res, 200, { info, status: r.status });
    }
    if (url.pathname === '/api/inspect' && req.method === 'POST') {
      const exe = findUVtools();
      if (!exe) return json(res, 400, { error: 'UVtools is not installed. Install it from https://github.com/sn4k3/UVtools to import this file type.' });
      const ext = (path.extname(q.name || '') || '.bin').replace(/[^.\w]/g, '');
      const tmp = path.join(os.tmpdir(), `ta_inspect_${Date.now()}${ext}`);
      fs.writeFileSync(tmp, await readBody(req));
      try {
        const out = await new Promise((ok, fail) => execFile(exe, ['print-properties', tmp, '--partial-mode'], { maxBuffer: 64 << 20, timeout: 180000 },
          (err, stdout, stderr) => (err && !stdout ? fail(new Error(stderr || err.message)) : ok(stdout))));
        const props = {};
        for (const line of out.split(/\r?\n/)) {
          const m = /^([A-Za-z0-9]+): (.*)$/.exec(line);
          if (m && !(m[1] in props)) props[m[1]] = m[2];
        }
        if (!props.ResolutionX) return json(res, 400, { error: 'UVtools could not read this file.' });
        return json(res, 200, props);
      } finally { fs.rmSync(tmp, { force: true }); }
    }
    if (url.pathname === '/api/files') {
      const info = await getInfo(q.ip, q.id, q.mb);
      const r = await sdcpRequest(q.ip, info, 258, { Url: q.url || '/local/' }, 8000);
      return json(res, 200, r.response?.Data || {});
    }
    if (url.pathname === '/api/send' && req.method === 'POST') {
      const buf = await readBody(req);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const say = (o) => res.write(JSON.stringify(o) + '\n');
      try {
        let name = (q.name || 'plate.ctb').replace(/[\\/:*?"<>|]/g, '_');
        let data = buf;
        const fmt = (q.fmt || 'ctb').toLowerCase().replace(/[^a-z0-9]/g, '');
        if (fmt !== 'ctb') {
          say({ step: 'convert', msg: fmt === 'ctbenc' ? 'Encrypting CTB for the printer (UVtools)…' : `Converting to .${fmt} with UVtools…` });
          data = await convertWithUVtools(buf, fmt);
          name = name.replace(/\.[^.]+$/, '') + '.' + (FORMATS[fmt]?.ext || fmt);
        }
        if (q.proto === 'legacy') {
          say({ step: 'connect', msg: `Contacting ChiTu WiFi printer at ${q.ip}…` });
          await legacyUpload(q.ip, name, data, (done, total) => say({ step: 'upload', done, total }));
          say({ step: 'uploaded', msg: `Uploaded ${name}` });
          if (q.start === '1') {
            say({ step: 'start', msg: 'Starting print…' });
            const r = await legacyCommand(q.ip, `M6030 ':${name}'`, 10000);
            if (!/ok/i.test(r)) throw new Error(`Printer refused to start: ${r.trim()}`);
          }
          say({ step: 'done' });
          res.end();
          return;
        }
        say({ step: 'connect', msg: `Contacting printer at ${q.ip}…` });
        const info = await getInfo(q.ip, q.id, q.mb);
        if (q.start === '1') {
          const st = await sdcpRequest(q.ip, info, 0, {}, 5000).catch(() => null);
          const cur = st?.status?.CurrentStatus || [];
          if (cur.length && !cur.includes(0)) throw new Error('Printer is busy (printing or working). Upload cancelled.');
        }
        await upload(q.ip, name, data, (done, total) => say({ step: 'upload', done, total }));
        say({ step: 'uploaded', msg: `Uploaded ${name}` });
        if (q.start === '1') {
          say({ step: 'start', msg: 'Starting print…' });
          // The printer checks and stores the file after the last chunk, so it can take a few seconds
          // to show up. Wait until it is in the file list, then start it by the path the printer
          // reports (Phrozen wants "/local/<name>"; other SDCP boards take the bare name).
          let stored = null;
          for (let i = 0; i < 15 && !stored; i++) {
            const fl = await sdcpRequest(q.ip, info, 258, { Url: '/local/' }, 8000).catch(() => null);
            const list = fl?.response?.Data?.FileList || [];
            stored = list.map((f) => f.name).find((n) => n === name || n.endsWith('/' + name)) || null;
            if (!stored) await new Promise((r) => setTimeout(r, 1000));
          }
          const tries = [...new Set([stored, `/local/${name}`, name].filter(Boolean))];
          let ack = -1;
          for (const fn of tries) {
            const r = await sdcpRequest(q.ip, info, 128, { Filename: fn, StartLayer: 0 }, 15000);
            ack = r.response?.Data?.Ack ?? -1;
            if (ack !== 2) break; // 2 = file not found: try the next form of the name
          }
          if (ack !== 0) throw new Error(`Printer refused to start: ${PRINT_ACK[ack] || 'code ' + ack}`);
          say({ step: 'started', msg: 'Print started' });
        }
        say({ step: 'done' });
      } catch (e) { say({ step: 'error', msg: e.message }); }
      res.end();
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 500, { error: e.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}/`;
  console.log(`ArchNest running at ${url}  (close this window to stop)`);
  if (!process.env.NO_OPEN) exec(`start "" "${url}"`);
});

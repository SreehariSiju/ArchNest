// Talks to the nesting worker; falls back to the main thread if workers are blocked (e.g. opened from file://).
import ArrangeWorker from './worker.js?worker&inline';
import * as core from './core.js';

let seq = 0;
const pending = new Map();
let send;

function onMsg(m) {
  const p = pending.get(m.reqId);
  if (!p) return;
  if (m.type === 'progress') { p.onProgress && p.onProgress(m); return; }
  pending.delete(m.reqId);
  p.resolve(m);
}

async function startWorker() {
  const w = new ArrangeWorker();
  await new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error('worker timeout')), 3000);
    w.onerror = (e) => { clearTimeout(t); fail(e); };
    w.onmessage = () => { clearTimeout(t); ok(); };
    w.postMessage({ type: 'ping' });
  });
  w.onmessage = (e) => onMsg(e.data);
  return (msg, transfer) => w.postMessage(msg, transfer || []);
}

try {
  send = await startWorker();
} catch (err) {
  console.warn('Worker unavailable, running on main thread', err);
  send = (msg) => setTimeout(() => core.handle(msg, onMsg), 0);
}

export function request(msg, transfer, onProgress) {
  return new Promise((resolve) => {
    const reqId = ++seq;
    pending.set(reqId, { resolve, onProgress });
    send({ ...msg, reqId }, transfer);
  });
}
export function fire(msg) { send(msg); }

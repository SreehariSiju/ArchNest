// Print history: what was sent from ArchNest (with the STL names on that plate) joined with what the
// printers report (live status and the task history they keep), so it also lists prints started elsewhere.
const $ = (id) => document.getElementById(id);
const KEY = 'ta.prints', MAX = 500;
// { mb, printer, file, task, sentAt, begin, end, status, layer, layers, stl: [names], resin, ml, grams } (times in ms)
let log = [];
try { log = JSON.parse(localStorage.getItem(KEY)) || []; } catch {}
const when = (r) => r.begin || r.sentAt || 0;
function save() {
  log.sort((a, b) => when(b) - when(a));
  log.length = Math.min(log.length, MAX);
  localStorage.setItem(KEY, JSON.stringify(log));
  if ($('histModal').classList.contains('show')) render();
}
const base = (f) => String(f || '').split('/').pop();
const same = (r, mb, file) => r.mb === mb && base(r.file) === base(file);

export function recordSent(p, info) {
  log.push({ mb: p.mb || p.ip, printer: p.name, status: 'sent', sentAt: Date.now(), ...info });
  save();
}
// the record of a printer task: the known one, else the file sent from here that has not been printed yet,
// else a new one (started at the printer, or the same file printed again: the STL names are copied)
function recordOf(p, task, file, begin) {
  const mb = p.mb || p.ip;
  const known = log.find((r) => r.mb === mb && r.task === task);
  if (known) return known;
  const mine = log.filter((r) => same(r, mb, file)).sort((a, b) => (b.sentAt || 0) - (a.sentAt || 0));
  let r = mine.find((x) => !x.task && x.sentAt && x.sentAt < begin + 600000);
  if (r) { r.task = task; return r; }
  r = { mb, printer: p.name, file: base(file), task, begin };
  const twin = mine.find((x) => x.stl && x.sentAt && x.sentAt < begin + 600000);
  if (twin) for (const k of ['stl', 'resin', 'ml', 'grams', 'layers']) r[k] = twin[k];
  log.push(r);
  return r;
}
// live status, called on every poll
export function noteStatus(p, st) {
  const pi = st.PrintInfo || {}, mb = p.mb || p.ip, task = pi.TaskId;
  const busy = (st.CurrentStatus || []).includes(1) || [1, 2, 3, 4, 5, 6, 7, 10].includes(pi.Status);
  let changed = false;
  if (task && pi.Filename && (busy || log.some((r) => r.mb === mb && r.task === task))) {
    const r = recordOf(p, task, pi.Filename, Date.now() - (pi.CurrentTicks || 0));
    const status = busy ? (pi.Status === 6 || pi.Status === 5 ? 'paused' : 'printing') : pi.Status === 9 ? 'done' : pi.Status === 8 ? 'stopped' : r.status;
    if (!r.begin) r.begin = Date.now() - (pi.CurrentTicks || 0);
    if (pi.TotalLayer) { r.layers = pi.TotalLayer; r.layer = pi.CurrentLayer; }
    if (r.status !== status) { if (!busy && !r.end) r.end = Date.now(); r.status = status; changed = true; }
  }
  // a job that was running and is gone now: how it ended comes from the printer's own history, if it keeps one
  for (const r of log) if (r.mb === mb && (r.status === 'printing' || r.status === 'paused') && (!busy || (task && r.task !== task))) { r.status = 'ended'; changed = true; }
  if (changed) save();
}
// the printer's own task list (SDCP Cmd 321)
const ENDED = { 1: 'done', 2: 'failed', 3: 'stopped' };
const ms = (t) => (t > 1e12 ? t : t > 1e9 ? t * 1000 : 0);
export function mergeTasks(p, tasks) {
  for (const t of tasks) {
    if (!t.TaskId) continue;
    const begin = ms(t.BeginTime), r = recordOf(p, t.TaskId, t.TaskName, begin || Date.now());
    if (begin) r.begin = begin;
    if (ENDED[t.TaskStatus]) { r.status = ENDED[t.TaskStatus]; r.end = ms(t.EndTime) || r.end; r.told = 1; }
    else if (!r.status) r.status = 'ended';
    if (t.AlreadyPrintLayer) r.layer = t.AlreadyPrintLayer;
    const T = t.SliceInformation?.TotalLayer ?? t.SliceInformation?.LayerCount;
    if (T) r.layers = T;
  }
  save();
}
export const knownTasks = (p) => log.filter((r) => r.mb === (p.mb || p.ip) && r.told).slice(0, 200).map((r) => r.task);

const LABEL = { sent: 'Sent, not started', printing: 'Printing', paused: 'Paused', done: 'Finished', stopped: 'Stopped', failed: 'Failed', ended: 'Ended' };
const span = (t) => { const m = Math.max(1, Math.round(t / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const stamp = (t) => (t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
function render() {
  const q = $('histFind').value.trim().toLowerCase(), who = $('histPrinter').value;
  const names = [...new Set(log.map((r) => r.printer))];
  $('histPrinter').replaceChildren(new Option('All printers', ''), ...names.map((n) => new Option(n, n)));
  $('histPrinter').value = names.includes(who) ? who : '';
  const list = log.filter((r) => (!$('histPrinter').value || r.printer === $('histPrinter').value) && (!q || [r.file, r.printer, ...(r.stl || [])].join('\n').toLowerCase().includes(q)));
  const body = $('histBody');
  body.innerHTML = '';
  for (const r of list) {
    const tr = document.createElement('tr');
    const cell = (text, cls) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.append(td); return td; };
    cell(stamp(when(r)));
    const f = cell('', 'hFile');
    const b = document.createElement('b'); b.textContent = base(r.file); f.append(b);
    if (r.stl?.length) {
      const d = document.createElement('details'), s = document.createElement('summary');
      s.textContent = `${r.stl.length} STL file${r.stl.length > 1 ? 's' : ''}`;
      d.append(s, ...r.stl.map((n) => { const x = document.createElement('div'); x.textContent = n + '.stl'; return x; }));
      d.open = !!q; f.append(d);
    }
    cell(String(r.printer || '').split(' – ')[0]);
    cell(LABEL[r.status] || '', 'h-' + r.status);
    cell(r.begin && r.end > r.begin ? span(r.end - r.begin) : '');
    cell(r.layers ? (r.layer && r.status !== 'done' ? `${r.layer}/${r.layers}` : r.layers) : '');
    cell(r.ml ? `${r.ml.toFixed(1)} ml` : '').title = r.resin || '';
    body.append(tr);
  }
  $('histEmpty').hidden = list.length > 0;
  $('histEmpty').textContent = log.length ? 'Nothing matches.' : 'No prints yet. Every print you send is listed here with its STL files.';
}
export function openHistory() { $('histFind').value = ''; $('histModal').classList.add('show'); render(); }
export function initHistory() { $('histFind').oninput = render; $('histPrinter').onchange = render; }

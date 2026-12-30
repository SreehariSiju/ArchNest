// Resin settings page, slicing to CTB, saving and sending to the printer.
import * as THREE from 'three';
import { sliceModels } from './slicer.js';
import { buildCTB } from './ctb.js';
import { buildEncryptedCTB, parseEncryptedCtb } from './ctbenc.js';
import { plateName } from './naming.js';
import { parseChituCfg, parseChituCfgx, parseCtb } from './importers.js';
import { buildExposureTest, drawPlan } from './exposure.js';
import { initHistory, openHistory, recordSent, noteStatus, mergeTasks, knownTasks } from './history.js';
import { askText, askConfirm, showAlert } from './ask.js';

const $ = (id) => document.getElementById(id);

// Values for a new resin profile: a safe general starting point for a standard resin at 0.1 mm.
// Tune exposure for your resin with Calibrate → Resin exposure test.
const DEFAULT_RESIN = {
  name: 'Standard resin – 0.1 mm',
  layerHeight: 0.1, bottomCount: 4, transitionCount: 6,
  exposure: 2.8, bottomExposure: 30,
  waitBefore: 3, bottomWaitBefore: 3, waitAfterCure: 0, bottomWaitAfterCure: 0, waitAfterLift: 0, bottomWaitAfterLift: 0,
  pwm: 255, bottomPwm: 255,
  bLiftH1: 8, bLiftS1: 80, bLiftH2: 3, bLiftS2: 120, bRetS1: 160, bRetH2: 2, bRetS2: 90,
  nLiftH1: 6, nLiftS1: 130, nLiftH2: 2, nLiftS2: 180, nRetS1: 160, nRetH2: 2, nRetS2: 120,
  outerOffset: 0,
  density: 1.1, pricePerKg: 0,
};

// Named and grouped like ChiTuBox's resin settings, so they read the same.
// Rows: [key, label, unit, step, min, max, tooltip?]; a pair: { pair: [key1, key2], label, unit, step, min, max }
// (shown "first + second", as ChiTuBox does); { calc: (v) => text, label, unit } is a read-only value; '-' is a gap.
// Retract distance: ChiTuBox shows the first part greyed out (it is the lift height minus the second part).
const FORM = [
  ['Print', [
    ['layerHeight', 'Layer Height', 'mm', 0.01, 0.01, 0.3],
    ['bottomCount', 'Bottom Layer Count', '', 1, 0, 100],
    ['exposure', 'Exposure Time', 's', 0.1, 0.1, 200],
    ['bottomExposure', 'Bottom Exposure Time', 's', 0.5, 0.1, 400],
    '-',
    ['transitionCount', 'Transition Layer Count', '', 1, 0, 100],
    { calc: (v) => (v.transitionCount > 0 ? ((v.bottomExposure - v.exposure) / (v.transitionCount + 1)).toFixed(3) : '–'), label: 'Transition Layer Interval Time Difference', unit: 's' },
    '-',
    ['waitAfterCure', 'Rest Time Before Lift', 's', 0.1, 0, 60],
    ['waitAfterLift', 'Rest Time After Lift', 's', 0.1, 0, 60],
    ['waitBefore', 'Rest Time After Retract', 's', 0.1, 0, 60],
    ['bottomWaitAfterCure', 'Bottom Rest Time Before Lift', 's', 0.1, 0, 60],
    ['bottomWaitAfterLift', 'Bottom Rest Time After Lift', 's', 0.1, 0, 60],
    ['bottomWaitBefore', 'Bottom Rest Time After Retract', 's', 0.1, 0, 60],
  ]],
  ['Lift and Retract', [
    { pair: ['bLiftH1', 'bLiftH2'], label: 'Bottom Lift Distance', unit: 'mm', step: 0.1, min: 0, max: 50 },
    { pair: ['nLiftH1', 'nLiftH2'], label: 'Lifting Distance', unit: 'mm', step: 0.1, min: 0, max: 50 },
    { pair: [(v) => +(v.bLiftH1 + v.bLiftH2 - v.bRetH2).toFixed(3), 'bRetH2'], label: 'Bottom Retract Distance', unit: 'mm', step: 0.1, min: 0, max: 50 },
    { pair: [(v) => +(v.nLiftH1 + v.nLiftH2 - v.nRetH2).toFixed(3), 'nRetH2'], label: 'Retract Distance', unit: 'mm', step: 0.1, min: 0, max: 50 },
    '-',
    { pair: ['bLiftS1', 'bLiftS2'], label: 'Bottom Lift Speed', unit: 'mm/min', step: 1, min: 1, max: 1000 },
    { pair: ['nLiftS1', 'nLiftS2'], label: 'Lifting Speed', unit: 'mm/min', step: 1, min: 1, max: 1000 },
    { pair: ['bRetS1', 'bRetS2'], label: 'Bottom Retract Speed', unit: 'mm/min', step: 1, min: 1, max: 1000 },
    { pair: ['nRetS1', 'nRetS2'], label: 'Retract Speed', unit: 'mm/min', step: 1, min: 1, max: 1000 },
  ]],
  ['Light', [
    ['pwm', 'Light PWM', '0–255', 1, 1, 255],
    ['bottomPwm', 'Bottom Light PWM', '0–255', 1, 1, 255],
  ]],
  ['Accuracy', [
    ['outerOffset', 'Outer Boundary Offset', 'mm', 0.01, -1, 1, 'Moves the outside edge of every layer: + makes parts bigger, − smaller (to correct a print that comes out too big or too small). Holes inside a layer are not changed. 0 = off.'],
  ]],
  ['Resin', [
    ['density', 'Density', 'g/ml', 0.01, 0.5, 3],
    ['pricePerKg', 'Price per kg (optional)', '', 1, 0, 100000],
  ]],
];
// every editable key in the form
const formKeys = () => FORM.flatMap(([, rows]) => rows.flatMap((f) => (Array.isArray(f) ? [f[0]] : f.pair ? f.pair.filter((k) => typeof k === 'string') : [])));

// A fresh install starts with one generic profile; labs add their own resins (or import them).
const START_PROFILES = [{ ...DEFAULT_RESIN }];
let resins = JSON.parse(localStorage.getItem('ta.resins') || 'null') || structuredClone(START_PROFILES);
let resinIdx = Math.min(+localStorage.getItem('ta.resinIdx') || 0, resins.length - 1);
// Resin profiles belong to a printer, like in ChiTuBox: each resin has a "printer" key, the list shows only
// the current printer's resins, and each printer remembers the resin last used on it (ta.resinByPrinter).
let resinByPrinter = JSON.parse(localStorage.getItem('ta.resinByPrinter') || '{}');
const saveResins = () => {
  if (resins[resinIdx] && resins[resinIdx].printer) resinByPrinter[resins[resinIdx].printer] = resins[resinIdx].name;
  localStorage.setItem('ta.resins', JSON.stringify(resins)); localStorage.setItem('ta.resinIdx', String(resinIdx));
  localStorage.setItem('ta.resinByPrinter', JSON.stringify(resinByPrinter));
};
export const currentResin = () => { const { printer, ...r } = resins[resinIdx] || {}; return { ...DEFAULT_RESIN, ...r }; };
const printerKey = () => (ctx && ctx.printerKey ? ctx.printerKey() : 'custom');
const ownResins = (k = printerKey()) => resins.map((r, i) => [r, i]).filter(([r]) => r.printer === k);
let lastPrinter = null;
const printerRes = (k) => (ctx && ctx.printerRes ? ctx.printerRes(k) : '');
// a "14K" / "16K" tag in a name
const kTag = (s) => ((String(s).match(/(\d+)\s?K\b/i) || [])[1] || '');
// A resin named for one printer model ("… 14K …") that sits on a printer named for another ("… 16K …") is
// moved to a printer with that model in its name (or dropped there if that printer has it already).
function sortByResolution() {
  if (!ctx || !ctx.printerKeys) return;
  const keys = ctx.printerKeys().filter((k) => k !== 'custom');
  const keep = resins[resinIdx];
  let changed = false;
  resins = resins.filter((r) => {
    const t = kTag(r.name), pt = kTag(ctx.printerName(r.printer));
    if (!t || !pt || t === pt) return true;
    const to = keys.find((k) => kTag(ctx.printerName(k)) === t);
    if (!to) return true;
    changed = true;
    if (resins.some((x) => x !== r && x.printer === to && x.name === r.name)) return false;
    r.printer = to; return true;
  });
  if (changed) { const i = resins.indexOf(keep); resinIdx = i >= 0 ? i : 0; }
}
// make sure the selected resin belongs to the current printer. A printer with no resins yet gets a copy of
// the resins of the printer used before it (a new printer made from the 16K starts with the 16K's resins).
function fitResinToPrinter() {
  const k = printerKey();
  // first start with this version: the old shared list is split between the printers. A resin whose name
  // names a printer model ("… 14K …") goes to the printers with that in their name; any other is copied to every printer.
  if (resins.some((r) => !r.printer)) {
    const picked = resins[resinIdx], keys = ctx && ctx.printerKeys ? ctx.printerKeys() : [k];
    const pname = (key) => (ctx && ctx.printerName ? ctx.printerName(key) : key);
    const out = [];
    for (const r of resins) {
      if (r.printer) { out.push(r); continue; }
      const tag = (r.name.match(/\b\d+\s?K\b/i) || [])[0];
      const norm = (x) => x.replace(/\s/g, '').toLowerCase();
      const hits = tag ? keys.filter((key) => norm(pname(key)).includes(norm(tag))) : [];
      for (const key of hits.length ? hits : keys) out.push({ ...structuredClone(r), printer: key });
    }
    resins = out;
    const again = picked && resins.findIndex((r) => r.name === picked.name && r.printer === k);
    resinIdx = again >= 0 ? again : -1;
  }
  sortByResolution();
  if (!ownResins(k).length) {
    // a printer with no resins yet: copy the resins of another printer with the same LCD resolution
    // (resin settings depend on the screen), else start from the default profile
    const res = printerRes(k), seen = new Set(), from = [];
    if (res) for (const r of resins) if (r.printer !== k && r.printer !== 'custom' && printerRes(r.printer) === res && !seen.has(r.name)) { seen.add(r.name); from.push(r); }
    for (const r of from.length ? from : [DEFAULT_RESIN]) resins.push({ ...structuredClone(r), printer: k });
  }
  if (!resins[resinIdx] || resins[resinIdx].printer !== k) {
    const hit = ownResins(k).find(([r]) => r.name === resinByPrinter[k]);
    resinIdx = (hit || ownResins(k)[0])[1];
  }
  lastPrinter = k;
  saveResins();
}
// called by main.js when the printer is changed
export function printerSwitched() {
  const before = resinIdx;
  fitResinToPrinter(); renderResinSelect();
  if (resinIdx !== before) invalidate();
}
// a printer was deleted: its resins go with it
export function dropPrinterResins(k) {
  const keep = resins[resinIdx];
  resins = resins.filter((r) => r.printer !== k);
  resinIdx = Math.max(0, resins.indexOf(keep));
  delete resinByPrinter[k];
  saveResins();
}
// for restoring a saved build: the resin with that name on that printer
export const resinIndexFor = (name, printer) => { const hit = resins.findIndex((r) => r.name === name && r.printer === printer); return hit >= 0 ? hit : resinIdx; };

// Network printers found by "Find printers" / "Add by IP", remembered between sessions.
// { name, ip, proto: 'sdcp'|'legacy', id, mb, resX, resY, formats: ['CTB', ...], model }
let netPrinters = JSON.parse(localStorage.getItem('ta.netPrinters') || '[]');
const saveNet = () => localStorage.setItem('ta.netPrinters', JSON.stringify(netPrinters));

let ctx; // { renderer, scene, camera, S, machine(), meshes(), hasBad(), status(text) }
let last = null; // { blob, name, info, resX, resY }
let slicing = false, cancel = false;

// ---------------- resin page ----------------
function renderResinSelect() {
  const sel = $('resinSel');
  sel.innerHTML = '';
  for (const [r, i] of ownResins()) sel.add(new Option(r.name, String(i)));
  sel.value = String(resinIdx);
}
function openResinPage(source = '') {
  $('resinSource').textContent = source;
  const body = $('resinForm');
  const r = currentResin();
  const num = (k, step, min, max) => `<input type="number" id="rf_${k}" step="${step}" min="${min}" max="${max}" value="${r[k]}">`;
  const row = (f, i) => {
    if (f === '-') return '<i class="gap"></i>';
    if (Array.isArray(f)) { const [k, label, unit, step, min, max, tip] = f; return `<label${tip ? ` title="${tip}"` : ''}><span>${label}</span><span class="inp">${num(k, step, min, max)}<em>${unit}</em></span></label>`; }
    if (f.calc) return `<label><span>${f.label}</span><span class="inp"><input type="text" id="rf_calc${i}" disabled><em>${f.unit}</em></span></label>`;
    const part = (k, j) => (typeof k === 'string' ? num(k, f.step, f.min, f.max) : `<input type="text" id="rf_ro${i}_${j}" disabled>`);
    return `<label><span>${f.label}</span><span class="inp pair">${part(f.pair[0], 0)}<b>+</b>${part(f.pair[1], 1)}<em>${f.unit}</em></span></label>`;
  };
  body.innerHTML = `<label class="full">Profile name <input id="rf_name" type="text" value="${r.name.replace(/"/g, '&quot;')}"></label>` +
    FORM.map(([title, rows], gi) => `<fieldset class="g${gi}"><legend>${title}</legend>${rows.map((f, i) => row(f, `${gi}_${i}`)).join('')}</fieldset>`).join('') +
    `<div class="note" id="rf_note"></div>`;
  const note = () => {
    const v = readForm();
    // read-only values: transition step, first part of the retract distances
    FORM.forEach(([, rows], gi) => rows.forEach((f, i) => {
      if (f.calc) $(`rf_calc${gi}_${i}`).value = f.calc(v);
      if (f.pair) f.pair.forEach((k, j) => { if (typeof k === 'function') $(`rf_ro${gi}_${i}_${j}`).value = k(v); });
    }));
    $('rf_note').textContent = `Time per normal layer ≈ ${layerSeconds(v, false).toFixed(1)} s, per bottom layer ≈ ${layerSeconds(v, true).toFixed(1)} s.`;
  };
  body.oninput = note; note();
  $('resinModal').classList.add('show');
}
function readForm() {
  const v = { ...currentResin(), name: $('rf_name').value.trim() || 'Unnamed resin' };
  for (const k of formKeys()) { const x = parseFloat($('rf_' + k).value); if (!isNaN(x)) v[k] = x; }
  v.bRetH2 = Math.min(v.bRetH2, v.bLiftH1 + v.bLiftH2); v.nRetH2 = Math.min(v.nRetH2, v.nLiftH1 + v.nLiftH2);
  return v;
}
function layerSeconds(r, bottom) {
  const p = bottom ? 'b' : 'n';
  const H = r[p + 'LiftH1'] + r[p + 'LiftH2'];
  const t = (d, s) => (d > 0 && s > 0 ? d / s : 0);
  const move = t(r[p + 'LiftH1'], r[p + 'LiftS1']) + t(r[p + 'LiftH2'], r[p + 'LiftS2']) + t(H - r[p + 'RetH2'], r[p + 'RetS1']) + t(r[p + 'RetH2'], r[p + 'RetS2']);
  const waits = bottom ? r.bottomWaitBefore + r.bottomWaitAfterCure + r.bottomWaitAfterLift : r.waitBefore + r.waitAfterCure + r.waitAfterLift;
  return (bottom ? r.bottomExposure : r.exposure) + move * 60 + waits;
}

// ---------------- slicing ----------------
function thumbnail(w, h) {
  const { renderer, scene, camera } = ctx;
  const cam = camera.clone(); cam.aspect = w / h; cam.updateProjectionMatrix();
  const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4 });
  const old = renderer.getRenderTarget();
  renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
  const buf = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  renderer.setRenderTarget(old); rt.dispose();
  const out = new Uint8Array(w * h * 4); // flip to top-down
  for (let y = 0; y < h; y++) out.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return { w, h, data: out };
}

export const getLast = () => last;
export function invalidate() {
  if (last) {
    last = null;
    $('sliceInfo').innerHTML = '<span class="warn">Plate or settings changed. Slice again.</span>';
    $('btnSaveCtb').disabled = $('btnSend').disabled = true;
    ctx.sliced && ctx.sliced();
  }
  updateSummary();
}

// ---------------- build tabs: per-tab print state ----------------
export const getBuildState = () => ({ resinIdx, last, info: $('sliceInfo').innerHTML });
export function setBuildState(st) {
  resinIdx = Math.min(st?.resinIdx ?? resinIdx, resins.length - 1);
  last = st?.last || null;
  fitResinToPrinter(); renderResinSelect();
  $('sliceInfo').innerHTML = st?.info || '';
  $('btnSaveCtb').disabled = $('btnSend').disabled = !last;
  updateSummary();
  ctx && ctx.sliced && ctx.sliced();
}
export const resinName = (i) => (resins[i] || resins[0]).name;

// ---------------- right panel ----------------
const fmtTime = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
const kv = (rows) => rows.map((r) => (r === '-' ? '<i class="sep"></i>' : `<span class="k">${r[0]}</span><span class="v${r[2] ? ' big' : ''}">${r[1]}</span>`)).join('');
function estimateTime(r, nLayers) {
  const B = Math.min(r.bottomCount, nLayers), T = Math.min(r.transitionCount, Math.max(0, nLayers - B));
  let t = B * layerSeconds(r, true) + (nLayers - B) * layerSeconds(r, false);
  for (let i = 0; i < T; i++) t += ((r.bottomExposure - r.exposure) * (T - i)) / (T + 1);
  return t;
}
export function updateSummary() {
  if (!ctx) return;
  const m = ctx.machine(), r = currentResin();
  $('infoPrinter').innerHTML = kv([['Model', `<b>${m.name}</b>`], ['LCD', `${m.resX} × ${m.resY} px`], ['Build volume', `${m.w} × ${m.d} × ${m.h} mm`],
    ['Pixel', `${((m.w / m.resX) * 1000).toFixed(1)} × ${((m.d / m.resY) * 1000).toFixed(1)} µm`]]);
  $('infoJob').innerHTML = kv([['Layer height', `${r.layerHeight} mm`], ['Exposure', `${r.exposure} s`], ['Bottom', `${r.bottomCount} × ${r.bottomExposure} s`],
    ['Transition', `${r.transitionCount} layers`], ['Lift (normal)', `${+(r.nLiftH1 + r.nLiftH2).toFixed(2)} mm`]]);
  const cost = (g) => (r.pricePerKg ? `${((g / 1000) * r.pricePerKg).toFixed(2)}` : '<span class="dim">set price in resin settings</span>');
  if (last && last.stats) {
    const st = last.stats;
    $('sumKind').textContent = '(sliced)';
    $('summary').innerHTML = kv([['Print time', fmtTime(st.printTime), 1], ['Resin', `${st.volumeMl.toFixed(1)} ml`, 1], ['Weight', `${st.grams.toFixed(0)} g`],
      ['Cost', cost(st.grams)], '-', ['Layers', st.layers], ['Height', `${st.heightMm.toFixed(1)} mm`], ['Models', st.models], ['File', `${(last.blob.size / 1048576).toFixed(1)} MB`]]);
    return;
  }
  const ex = ctx.expo && ctx.expo();
  if (ex) {
    $('sumKind').textContent = '(exposure test)';
    $('summary').innerHTML = kv([['Cells', ex.times.length], ['Times', `${Math.min(...ex.times)}–${Math.max(...ex.times)} s`], ['Testing', ex.test === 'bottom' ? 'bottom exposure' : 'normal exposure'],
      ['Height', `${ex.height} mm`], '-', ['File', '<span class="dim">click Slice to build</span>']]);
    return;
  }
  const sm = ctx.summary();
  $('sumKind').textContent = '';
  if (!sm.count) { $('summary').innerHTML = '<span class="dim" style="grid-column:1/-1">Nothing on the plate yet.</span>'; return; }
  const nL = Math.max(1, Math.ceil(sm.maxH / r.layerHeight - 1e-6));
  const g = sm.volumeMl * r.density;
  $('summary').innerHTML = kv([['Print time', '≈ ' + fmtTime(estimateTime(r, nL)), 1], ['Resin', `≈ ${sm.volumeMl.toFixed(1)} ml`, 1], ['Weight', `≈ ${g.toFixed(0)} g`],
    ['Cost', cost(g)], '-', ['Layers', nL], ['Height', sm.maxH > m.h ? `<span class="warn">${sm.maxH.toFixed(1)} mm – taller than the printer (${m.h} mm)!</span>` : `${sm.maxH.toFixed(1)} mm`], ['Models', `${sm.count}${sm.bad ? ` <span class="warn">(${sm.bad} red)</span>` : ''}`]]);
}

export const runSlice = () => slice();
async function slice() {
  if (ctx.expo && ctx.expo()) return generateExpo(ctx.expo());
  if (slicing) { cancel = true; return false; }
  const meshes = ctx.meshes();
  if (!meshes.length) { showAlert('Nothing on the plate to slice.'); return; }
  if (ctx.hasBad() && !(await askConfirm('Some models are red (overlapping, over the plate edge or on a dead zone).', { title: 'Slice anyway?', ok: 'Slice' }))) return;
  const m = ctx.machine();
  const tall = ctx.summary().maxH;
  if (tall > m.h && !(await askConfirm(`The tallest model is ${tall.toFixed(1)} mm but the printer's build height is ${m.h} mm.`, { title: 'Too tall for this printer', ok: 'Slice anyway' }))) return;
  const r = currentResin();
  slicing = true; cancel = false;
  let ok = false;
  $('btnSlice').textContent = 'Cancel slicing';
  $('btnSliceSend').disabled = true;
  $('btnSaveCtb').disabled = $('btnSend').disabled = true;
  const t0 = performance.now();
  try {
    const res = await sliceModels(ctx.renderer, meshes, { resX: m.resX, resY: m.resY, bedX: m.w, bedY: m.d, layerHeight: r.layerHeight, outerOffset: r.outerOffset, hollow: ctx.hollow ? ctx.hollow() : null, holes: ctx.holes ? ctx.holes() : [] },
      (i, n) => { $('sliceInfo').textContent = `Slicing layer ${i} / ${n}…`; }, () => cancel);
    const B = r.bottomCount, T = r.transitionCount;
    const bottom = { liftH1: r.bLiftH1, liftS1: r.bLiftS1, liftH2: r.bLiftH2, liftS2: r.bLiftS2, retS1: r.bRetS1, retH2: r.bRetH2, retS2: r.bRetS2 };
    const normal = { liftH1: r.nLiftH1, liftS1: r.nLiftS1, liftH2: r.nLiftH2, liftS2: r.nLiftS2, retS1: r.nRetS1, retH2: r.nRetH2, retS2: r.nRetS2 };
    let printTime = 0;
    const layers = res.layers.map((L, i) => {
      const isB = i < B;
      let exposure = isB ? r.bottomExposure : r.exposure;
      if (!isB && i < B + T) exposure = r.bottomExposure - ((r.bottomExposure - r.exposure) * (i - B + 1)) / (T + 1);
      exposure = Math.round(exposure * 100) / 100;
      printTime += layerSeconds(r, isB) - (isB ? r.bottomExposure : r.exposure) + exposure;
      return {
        z: Math.round((i + 1) * r.layerHeight * 10000) / 10000, exposure, pwm: isB ? r.bottomPwm : r.pwm, ...(isB ? bottom : normal),
        waitBefore: isB ? r.bottomWaitBefore : r.waitBefore, waitAfterCure: isB ? r.bottomWaitAfterCure : r.waitAfterCure,
        waitAfterLift: isB ? r.bottomWaitAfterLift : r.waitAfterLift, rle: L.rle,
      };
    });
    const grams = res.volumeMl * r.density;
    const ctbParams = {
      resX: m.resX, resY: m.resY, bedX: m.w, bedY: m.d, bedZ: m.h || 235, layerHeight: r.layerHeight, machineName: 'default', layers,
      bottomCount: B, transitionCount: T, exposure: r.exposure, bottomExposure: r.bottomExposure, lightPWM: r.pwm, bottomPWM: r.bottomPwm,
      bottom, normal, waitBefore: r.waitBefore, waitAfterCure: r.waitAfterCure, waitAfterLift: r.waitAfterLift,
      volumeMl: res.volumeMl, weightG: grams, cost: (grams / 1000) * r.pricePerKg, printTime, density: r.density,
      previewLarge: thumbnail(400, 300), previewSmall: thumbnail(200, 125),
    };
    const blob = buildCTB(ctbParams);
    const d = new Date(), p2 = (x) => String(x).padStart(2, '0');
    const nModels = ctx.summary().count;
    // named after the models, e.g. "Angel L(0-5)" (see naming.js)
    const name = (ctx.names ? plateName(ctx.names(), d) : `plate_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}_${nModels}pcs`) + '.ctb';
    const h = Math.floor(printTime / 3600), mi = Math.round((printTime % 3600) / 60);
    last = { blob, ctb: ctbParams, name, resX: m.resX, resY: m.resY, resin: structuredClone(r), plate: ctx.plateRef ? ctx.plateRef() : null,
      preview: { rles: res.layers.map((L) => L.rle), win: res.win, layerHeight: r.layerHeight, resX: m.resX, resY: m.resY, bedX: m.w, bedY: m.d },
      stats: { printTime, volumeMl: res.volumeMl, grams, layers: layers.length, heightMm: layers.length * r.layerHeight, models: nModels } };
    $('sliceInfo').innerHTML = `✅ Sliced in ${((performance.now() - t0) / 1000).toFixed(0)} s (${h} h ${mi} min print)${res.holes ? `, ${res.holes} drain hole(s)` : ''}${res.vents ? `, ${res.vents} vent hole(s)` : ''}. <span class="dim">${m.name} · ${r.name}</span>`;
    $('btnSaveCtb').disabled = false; $('btnSend').disabled = false;
    // resin picked or edited while slicing: this file has the old settings
    if (JSON.stringify(currentResin()) !== JSON.stringify(r)) invalidate();
    updateSummary();
    ctx.sliced && ctx.sliced();
    ok = true;
  } catch (e) {
    $('sliceInfo').textContent = e.message === 'cancelled' ? 'Slicing cancelled.' : 'Slicing failed: ' + e.message;
    if (e.message !== 'cancelled') console.error(e);
  } finally {
    slicing = false;
    $('btnSlice').textContent = 'Slice';
    $('btnSliceSend').disabled = false;
  }
  return ok;
}
// "Slice & send…": slice (unless this plate is already sliced), then open the Send to printer window
async function sliceAndSend() {
  if (slicing) return;
  if (last || (await slice())) openSend();
}

// Slice & print: slice, then upload to this printer's network printer and start the print, no dialog.
// The network printer is the one last used with this printer profile, else the one online with the
// same LCD resolution. Without one (or with several and none used before) the Send window opens.
const netFor = JSON.parse(localStorage.getItem('ta.netFor') || '{}'); // printer profile key -> mainboard id / ip
const netId = (p) => p.mb || p.ip;
function rememberNet(p) { netFor[printerKey()] = netId(p); localStorage.setItem('ta.netFor', JSON.stringify(netFor)); }
async function sliceAndPrint() {
  if (slicing) return;
  if (!last && !(await slice())) return;
  $('sendStart').checked = true;
  if (!(await checkHelper())) { openSend(); return; }
  try { (await (await fetch('/api/discover')).json()).forEach(mergePrinter); saveNet(); } catch {}
  const fits = (p) => !p.resX || (p.resX === last.resX && p.resY === last.resY);
  let p = netPrinters.find((x) => netId(x) === netFor[printerKey()] && fits(x));
  if (!p) {
    const same = netPrinters.filter((x) => x.online && x.resX === last.resX && x.resY === last.resY);
    if (same.length === 1) p = same[0];
  }
  if (!p) { openSend(); return; }
  if (localStorage.getItem('ta.printNoAsk') !== '1') {
    const ok = await askConfirm(`"${last.name}" is uploaded to ${p.name} (${p.ip}) and the print starts right away.\n\nMake sure the vat has resin and the build plate is clean.`,
      { title: 'Start printing now?', ok: 'Print', check: "Don't ask again" });
    if (!ok) return;
    if (ok === 'checked') localStorage.setItem('ta.printNoAsk', '1');
  }
  await sendTo(p, { name: last.name, start: true, log: (t) => { $('sliceInfo').textContent = t; } });
}

// The encrypted CTB (what ChituBox writes, and what Phrozen and other newer printers need) is
// made from the same slice on first use and kept.
async function encryptedBlob() {
  if (!last.enc) last.enc = await buildEncryptedCTB(last.ctb);
  return last.enc;
}
// Save .ctb: encrypted CTB, which every printer that reads CTB v5 accepts
async function saveCtb() {
  if (!last) return;
  let blob = last.blob;
  if (last.ctb) {
    $('btnSaveCtb').disabled = true; const old = $('btnSaveCtb').textContent; $('btnSaveCtb').textContent = 'Preparing…';
    try { blob = await encryptedBlob(); } catch (e) { console.error(e); showAlert('Could not prepare the file: ' + e.message); return; }
    finally { $('btnSaveCtb').textContent = old; $('btnSaveCtb').disabled = false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = last.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------------- send to printer ----------------
let helperOk = false;
async function checkHelper() {
  if (location.protocol === 'file:') return false;
  try { const r = await fetch('/api/ping'); helperOk = r.ok; } catch { helperOk = false; }
  return helperOk;
}
function sendFormat(p) {
  // the file type chosen for this printer in the Send dialog, if not Auto
  if (p.fileType === 'ctb' || p.fileType === 'ctbenc') return p.fileType;
  // Auto: CTB when the printer accepts it (or does not say), else its first listed type.
  // SDCP (newer CBD) boards get encrypted CTB, as ChituBox sends; plain CTB shows greyed out on them.
  const f = (p.formats || []).map((x) => String(x).toLowerCase());
  if (!f.length || f.includes('ctb')) return p.proto === 'legacy' ? 'ctb' : 'ctbenc';
  return f[0];
}
function renderNetList() {
  const sel = $('sendPrinter');
  sel.innerHTML = '';
  if (!netPrinters.length) sel.add(new Option('No printers yet – click "Find printers"', '-1'));
  netPrinters.forEach((p, i) => {
    const match = !last || !p.resX || (p.resX === last.resX && p.resY === last.resY);
    const fmt = sendFormat(p);
    sel.add(new Option(`${p.online === false ? '⚪ offline · ' : p.online ? '🟢 ' : ''}${p.name} (${p.ip})` +
      `${p.proto === 'legacy' ? ' · ChiTu WiFi' : ''}${fmt !== 'ctb' && fmt !== 'ctbenc' ? ` · needs .${fmt}` : ''}${match ? '' : ' – different resolution!'}`, String(i)));
  });
  let firstMatch = netPrinters.findIndex((p) => p.online && last && p.resX === last.resX && p.resY === last.resY);
  if (firstMatch < 0) firstMatch = netPrinters.findIndex((p) => last && p.resX === last.resX && p.resY === last.resY);
  if (firstMatch >= 0) sel.value = String(firstMatch);
  syncSendType();
}
function syncSendType() {
  const p = netPrinters[+$('sendPrinter').value];
  $('sendType').value = p?.fileType || 'auto';
  $('sendType').disabled = !p;
}
async function openSend() {
  if (!last) return;
  $('sendName').value = last.name;
  $('sendLog').textContent = '';
  $('sendBar').style.width = '0';
  renderNetList();
  $('sendModal').classList.add('show');
  if (await checkHelper()) { await discoverPrinters(); $('btnDoSend').disabled = false; return; }
  $('sendLog').innerHTML = 'Network sending needs the local helper. Close this page and open the app with <b>Start Teeth Arranger.bat</b>. You can still use <b>Save .ctb</b> and copy it to a USB stick.';
  $('btnDoSend').disabled = true;
}
// merge one discovery answer into the saved list; returns the entry
function mergePrinter(j) {
  const D = j.Data, A = j.attributes || {};
  const ip = D.MainboardIP;
  const ex = netPrinters.find((p) => p.mb && p.mb === D.MainboardID) || netPrinters.find((p) => p.ip === ip);
  const [rx, ry] = String(A.Resolution || '').split(/x/i).map(Number);
  const [bx, by, bz] = String(A.XYZsize || '').split(/x/i).map(Number);
  const entry = {
    name: D.Name && D.MachineName && D.Name !== D.MachineName ? `${D.Name} – ${D.MachineName}` : (D.MachineName || D.Name || ip),
    model: D.MachineName || '', brand: D.BrandName || '', ip, proto: j.proto || 'sdcp', id: j.Id || '', mb: D.MainboardID || '',
    resX: rx || ex?.resX || 0, resY: ry || ex?.resY || 0, formats: A.SupportFileType || ex?.formats || [], online: true,
  };
  if (ex) Object.assign(ex, entry); else netPrinters.push(entry);
  // a printer that reports its LCD + plate size can be added to the Printer list for slicing
  if (rx && ry && bx && by && ctx.addPrinter) ctx.addPrinter({ name: D.MachineName || entry.name, resX: rx, resY: ry, w: bx, d: by, h: bz || 0 }, 'network');
  return ex || entry;
}
async function discoverPrinters() {
  if (!(await checkHelper())) { $('sendLog').textContent = 'Local helper not running.'; return; }
  $('sendLog').textContent = 'Searching the network…';
  const list = await (await fetch('/api/discover')).json();
  const seen = new Set(list.map(mergePrinter));
  netPrinters.forEach((p) => (p.online = seen.has(p)));
  saveNet(); renderNetList(); pollPrinters();
  $('sendLog').textContent = list.length ? `Found ${list.length} printer(s).` :
    'No printers answered. Check they are on and on the same Wi-Fi/LAN, or use "Add by IP" (some routers block broadcasts).';
}
async function addByIp() {
  if (!(await checkHelper())) { $('sendLog').textContent = 'Local helper not running.'; return; }
  const ip = ((await askText('Printer IP address (shown in the printer\'s network settings)')) || '').trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return;
  $('sendLog').textContent = `Asking ${ip}…`;
  const r = await fetch('/api/identify?ip=' + encodeURIComponent(ip));
  const j = await r.json();
  if (!r.ok) { $('sendLog').textContent = `${j.error} Only ChiTu-board printers (SDCP or ChiTu WiFi) can be reached this way.`; return; }
  const p = mergePrinter(j[0]);
  saveNet(); renderNetList(); $('sendPrinter').value = String(netPrinters.indexOf(p));
  $('sendLog').textContent = `Added ${p.name}.`;
}
// ---------------- live printer status ----------------
// SDCP printers (Phrozen, Elegoo and other newer ChiTu boards) report the running job: file,
// layer, elapsed and estimated total time (ms). Old ChiTu WiFi printers only report bytes read,
// so they are not shown.
const JOB_STATE = { 0: 'Idle', 1: 'Homing', 2: 'Printing', 3: 'Printing', 4: 'Printing', 5: 'Pausing…', 6: 'Paused', 7: 'Stopping…', 8: 'Stopped', 9: 'Finished', 10: 'Checking file…' };
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtLeft = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
async function printerState(p) {
  try {
    const r = await fetch(`/api/status?ip=${encodeURIComponent(p.ip)}&id=${encodeURIComponent(p.id)}&mb=${encodeURIComponent(p.mb)}`);
    if (!r.ok) return { p, off: true };
    const j = await r.json();
    return { p, st: j.status };
  } catch { return { p, off: true }; }
}
function printerRow({ p, st, off }) {
  const name = esc(p.name.split(' – ')[0] || p.name);
  if (off || !st) return `<div class="pst off"><div class="pstTop"><b>${name}</b><span>offline</span></div></div>`;
  const cur = st.CurrentStatus || [], pi = st.PrintInfo || {};
  const busy = cur.includes(1) || [1, 2, 3, 4, 5, 6, 7, 10].includes(pi.Status);
  if (!busy) {
    const done = pi.Status === 9 && pi.Filename;
    return `<div class="pst"><div class="pstTop"><b>${name}</b><span class="${done ? 'ok' : 'dim'}">${done ? 'Finished' : cur.includes(2) ? 'Receiving file…' : 'Idle'}</span></div>` +
      (done ? `<div class="pstFile">${esc(pi.Filename)}</div>` : '') + '</div>';
  }
  const L = pi.CurrentLayer || 0, T = pi.TotalLayer || 0, pct = T ? Math.min(100, (L / T) * 100) : 0;
  // time left: the printer's own estimate while it holds, else extrapolate from the layer rate
  let left = (pi.TotalTicks || 0) - (pi.CurrentTicks || 0);
  if (!(left > 0) && L > 0 && T > L) left = (pi.CurrentTicks / L) * (T - L);
  const paused = pi.Status === 6 || pi.Status === 5;
  const eta = T && L >= T ? 'raising the plate' : left > 0 && !paused ? `${fmtLeft(left)} left · done ${clock(Date.now() + left)}` : paused ? 'paused' : 'almost done';
  return `<div class="pst"><div class="pstTop"><b>${name}</b><span>${T && L >= T ? 'Finishing…' : JOB_STATE[pi.Status] || 'Printing'}</span></div>` +
    `<div class="pstFile" title="${esc(pi.Filename || '')}">${esc(pi.Filename || '')}</div>` +
    `<div class="bar"><div style="width:${pct.toFixed(1)}%"></div></div>` +
    `<div class="pstInfo"><span>${Math.round(pct)}% · layer ${L}/${T}</span><span>${eta}</span></div>${jobButtons(p, pi)}</div>`;
}
// Pause / Resume and Stop under the progress bar. Off while the printer is still busy with the last command.
const asked = new Map(); // printer id -> { action, at }: just clicked, the printer has not reported it yet
function jobButtons(p, pi) {
  const a = asked.get(p.mb), paused = pi.Status === 6;
  if (a && (Date.now() - a.at > 60000 || (a.action === 'pause' && paused) || (a.action === 'resume' && [2, 3, 4].includes(pi.Status)) || [7, 8].includes(pi.Status))) asked.delete(p.mb);
  const wait = asked.has(p.mb) || pi.Status === 5 || pi.Status === 7, off = wait ? ' disabled' : '', id = esc(p.mb);
  const main = paused ? ['resume', '▶ Resume', 'Go on with the print'] : ['pause', '⏸ Pause', 'Pause the print (the printer first finishes the layer it is on)'];
  return `<div class="pstBtns"><button data-job="${main[0]}" data-mb="${id}" title="${main[2]}"${off}>${main[1]}</button><button data-job="stop" data-mb="${id}" class="danger" title="Stop the print for good"${off}>■ Stop</button></div>`;
}
async function jobControl(mb, action) {
  const p = netPrinters.find((x) => x.mb === mb);
  if (!p) return;
  const name = p.name.split(' – ')[0] || p.name;
  if (action === 'stop' && !(await askConfirm('The print ends here and can\'t be continued.', { title: `Stop the print on ${name}?`, ok: 'Stop print', cancel: 'Keep printing', danger: true }))) return;
  asked.set(mb, { action, at: Date.now() });
  for (const b of document.querySelectorAll('.pstBtns button')) if (b.dataset.mb === mb) b.disabled = true;
  try {
    const r = await fetch('/api/control?' + new URLSearchParams({ ip: p.ip, id: p.id, mb, action }), { method: 'POST', headers: { 'X-ArchNest': '1' } });
    if (!r.ok) throw new Error((await r.json()).error);
  } catch (e) { asked.delete(mb); showAlert(`${name} did not ${action} the print.\n\n${e.message}`, { title: 'Printer' }); }
  setTimeout(pollPrinters, 1500);
}
// print history: shown at once from what is saved, then filled up from the printers
async function showHistory() {
  openHistory();
  const list = netPrinters.filter((p) => p.proto !== 'legacy' && p.ip && p.id && p.mb);
  if (!list.length || !(await checkHelper())) { $('histNote').textContent = ''; return; }
  $('histNote').textContent = 'Asking the printers…';
  const quiet = (await Promise.all(list.map(async (p) => {
    try {
      const r = await fetch('/api/history?' + new URLSearchParams({ ip: p.ip, id: p.id, mb: p.mb, known: knownTasks(p).join(',') }));
      if (!r.ok) return p.name;
      mergeTasks(p, (await r.json()).tasks);
    } catch { return p.name; }
  }))).filter(Boolean);
  $('histNote').textContent = quiet.length ? `Not reachable now: ${quiet.map((n) => n.split(' – ')[0]).join(', ')}` : '';
}
// ---------------- print finished: sound + notification ----------------
// Each printer's running job is remembered by its TaskId; when that job reports Finished (9)
// the chime plays once, even if a poll or two was missed in between.
let finishSound = localStorage.getItem('ta.finishSound') !== '0';
const running = new Map(); // printer mb -> TaskId of the job seen printing
const announced = new Set(JSON.parse(localStorage.getItem('ta.announced') || '[]'));
function syncSoundBtn() {
  const b = $('btnFinishSound'); if (!b) return;
  b.textContent = finishSound ? '🔔' : '🔕';
  b.classList.toggle('off', !finishSound);
  b.title = finishSound ? 'Sound when a print finishes: on (click to turn off)' : 'Sound when a print finishes: off (click to turn on)';
}
let audioCtx = null;
export function playChime() {
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime + 0.05;
    // two rounds of a rising three-note bell (C6 E6 G6)
    [0, 1.1].forEach((r) => [1046.5, 1318.5, 1568].forEach((f, i) => {
      const t = t0 + r + i * 0.16;
      for (const [mul, vol] of [[1, 0.25], [2.01, 0.06]]) {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = f * mul;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
        o.connect(g).connect(audioCtx.destination);
        o.start(t); o.stop(t + 0.95);
      }
    }));
  } catch {}
}
function printFinished(p, file) {
  const name = p.name.split(' – ')[0] || p.name;
  if (finishSound) playChime();
  try { new Notification(`${name}: print finished`, { body: file || '', silent: true }); } catch {}
}
function watchFinish(rows) {
  for (const { p, st } of rows) {
    if (!st) continue; // offline for now: keep what we knew
    const pi = st.PrintInfo || {}, cur = st.CurrentStatus || [];
    const task = pi.TaskId || pi.Filename;
    if (!task) continue;
    const busy = cur.includes(1) || [1, 2, 3, 4, 5, 6, 7, 10].includes(pi.Status);
    if (busy) { running.set(p.mb, task); continue; }
    if (pi.Status === 9 && running.get(p.mb) === task && !announced.has(task)) {
      announced.add(task);
      localStorage.setItem('ta.announced', JSON.stringify([...announced].slice(-50)));
      printFinished(p, pi.Filename);
    }
    running.delete(p.mb);
  }
}

let pollTimer = 0, lastScan = 0;
async function pollPrinters() {
  clearTimeout(pollTimer);
  // look for printers on the network by itself: at start, then every 5 minutes (new / moved printers)
  if (Date.now() - lastScan > 300000 && (await checkHelper())) {
    lastScan = Date.now();
    try { (await (await fetch('/api/discover')).json()).forEach(mergePrinter); saveNet(); } catch {}
  }
  const list = netPrinters.filter((p) => p.proto !== 'legacy' && p.ip && p.id && p.mb);
  if (list.length && (await checkHelper())) {
    const rows = await Promise.all(list.map(printerState));
    $('printerStatus').innerHTML = rows.map(printerRow).join('');
    watchFinish(rows);
    for (const { p, st } of rows) if (st) noteStatus(p, st);
    $('printersCard').hidden = false;
  } else $('printersCard').hidden = true;
  pollTimer = setTimeout(pollPrinters, document.hidden ? 60000 : 15000);
}

async function forgetPrinter() {
  const i = +$('sendPrinter').value;
  if (!netPrinters[i] || !(await askConfirm('It can be found again with Find printers.', { title: `Remove ${netPrinters[i].name} from the list?`, ok: 'Remove' }))) return;
  netPrinters.splice(i, 1); saveNet(); renderNetList();
}
let lastSent = null; // { ip, name, start, at }: warns before the same file goes to the same printer twice
async function doSend() {
  const p = netPrinters[+$('sendPrinter').value];
  if (!p || !last) return;
  const start = $('sendStart').checked;
  if (lastSent && lastSent.ip === p.ip && lastSent.name === last.name && Date.now() - lastSent.at < 30 * 60000) {
    const mins = Math.max(1, Math.round((Date.now() - lastSent.at) / 60000));
    if (!(await askConfirm(`"${last.name}" was already sent to ${p.name} ${mins} min ago${lastSent.start ? ' and the print was started' : ''}.\n\nSend it again?`, { title: 'Already sent', ok: 'Send again' }))) return;
  }
  if (start && !(await askConfirm(`"${last.name}" is uploaded to ${p.name} and the print starts right away.\n\nMake sure the vat has resin and the build plate is clean.`, { title: 'Start printing now?', ok: 'Upload and start' }))) return;
  $('btnDoSend').disabled = true;
  await sendTo(p, { name: $('sendName').value.trim() || last.name, start, log: (t) => { $('sendLog').textContent = t; }, bar: true });
  $('btnDoSend').disabled = false;
}
// upload `last` to network printer p (and start it). Marks the plate as printed only when the printer said it got it.
async function sendTo(p, { name: nm, start, log, bar }) {
  const sent = last, stl = sent.plate && ctx.names ? ctx.names() : []; // the plate's STL names, for the history
  if (p.resX && (p.resX !== last.resX || p.resY !== last.resY)) { showAlert(`This file was sliced for ${last.resX}×${last.resY} but ${p.name} is ${p.resX}×${p.resY}. Pick the matching printer in the Printer box and slice again.`); return; }
  let fmt = sendFormat(p);
  if (fmt === 'ctbenc' && !last.ctb) fmt = 'ctb';
  if (fmt !== 'ctb' && fmt !== 'ctbenc') { showAlert(`${p.name} only accepts .${fmt} files, which ArchNest can't write yet. Pick "Encrypted CTB" or "Plain CTB" under File type if the printer also reads CTB, or save an STL and slice it in the printer's own software.`); return; }
  const name = nm.replace(/\.[^.]+$/, '') + '.' + (fmt === 'ctbenc' ? 'ctb' : fmt);
  let ok = false;
  try {
    let body = last.blob;
    if (fmt === 'ctbenc') { log('Preparing the file for the printer…'); body = await encryptedBlob(); }
    const qs = new URLSearchParams({ ip: p.ip, id: p.id || '', mb: p.mb || '', proto: p.proto || 'sdcp', fmt: fmt === 'ctbenc' ? 'ctb' : fmt, name, start: start ? '1' : '0' });
    const res = await fetch('/api/send?' + qs, { method: 'POST', body });
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '', up0 = null;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.indexOf('\n')) >= 0) {
        const m = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1);
        if (m.step === 'upload') {
          if (!up0) up0 = { t: performance.now(), b: m.done };
          const secs = (performance.now() - up0.t) / 1000, rate = secs > 0.5 ? (m.done - up0.b) / secs : 0;
          const eta = rate ? Math.round((m.total - m.done) / rate) : 0;
          if (bar) $('sendBar').style.width = `${(100 * m.done) / m.total}%`;
          log(`Uploading… ${(m.done / 1048576).toFixed(1)} / ${(m.total / 1048576).toFixed(1)} MB` + (rate ? ` · ${(rate / 1024).toFixed(0)} KB/s · ${eta >= 60 ? Math.floor(eta / 60) + ' min ' : ''}${eta % 60} s left` : ''));
        }
        else if (m.step === 'error') log('❌ ' + m.msg);
        else if (m.step === 'done') { ok = true; lastSent = { ip: p.ip, name, start, at: Date.now() }; log(start ? `✅ Uploaded "${name}" to ${p.name} and the print started.` : `✅ Uploaded "${name}" to ${p.name}. Start it from the printer screen.`); }
        else if (m.msg) log(m.msg);
      }
    }
  } catch (e) { log('❌ ' + e.message); }
  if (ok) {
    recordSent(p, { file: name, stl, resin: sent.resin?.name, ml: sent.stats?.volumeMl, grams: sent.stats?.grams, layers: sent.stats?.layers });
    setTimeout(pollPrinters, 3000);
    rememberNet(p); if (ctx.markSent) ctx.markSent(sent.plate, { printer: p.name, name, start, at: Date.now() });
  }
  return ok;
}

// ---------------- import ----------------
async function readSettingsFile(file) {
  const name = file.name, ext = name.split('.').pop().toLowerCase();
  const buf = await file.arrayBuffer();
  if (ext === 'json') {
    const j = JSON.parse(new TextDecoder().decode(buf));
    const list = Array.isArray(j) ? j : [j];
    return list.map((p) => ({ profile: { ...DEFAULT_RESIN, ...p, name: p.name || name }, machine: null, source: 'Exported profile' }));
  }
  if (['cfg', 'txt', 'cfgx'].includes(ext) || buf.byteLength < 200000) {
    const text = new TextDecoder().decode(buf);
    const rx = parseChituCfgx(text, name);
    if (rx) return rx;
    const r = parseChituCfg(text, name);
    if (r) return [r];
  }
  if (['ctb', 'cbddlp', 'photon'].includes(ext)) {
    const r = parseCtb(buf, name) || (await parseEncryptedCtb(buf, name));
    if (r) return [r];
  }
  throw new Error(`ArchNest can't read .${ext} files yet. Import a ChiTuBox .cfgx profile or a .ctb file instead.`);
}

async function importFile(file) {
  let results;
  const old = $('sliceInfo').innerHTML;
  $('sliceInfo').textContent = `Reading ${file.name}…`;
  try { results = await readSettingsFile(file); }
  catch (e) { $('sliceInfo').innerHTML = old; showAlert(`Could not import ${file.name}:\n${e.message}`); return; }
  $('sliceInfo').innerHTML = old;
  for (const r of results) {
    const p = { ...DEFAULT_RESIN, ...r.profile };
    for (const k of Object.keys(DEFAULT_RESIN)) if (typeof DEFAULT_RESIN[k] === 'number' && !Number.isFinite(+p[k])) p[k] = DEFAULT_RESIN[k];
    // the resin goes to the printer the file was made for (same LCD resolution); without printer
    // details in the file, to the current printer, like ChiTuBox
    let note = `Imported from ${file.name} (${r.source}). Check the values, then Save.`;
    let k = printerKey();
    if (r.machine && r.machine.resX && ctx.addPrinter) {
      const pr = ctx.addPrinter(r.machine, file.name);
      if (pr) {
        k = pr.key;
        if (pr.added) note += ` Printer "${pr.name}" was added to the printer list.`;
        else if (pr.key !== printerKey()) note += ` It was made for ${r.machine.resX}×${r.machine.resY} px, so it went to "${pr.name}".`;
      }
    }
    p.printer = k;
    if (ownResins(k).some(([x]) => x.name === p.name)) p.name += ' (imported)';
    resins.push(p);
    resinIdx = resins.length - 1;
    saveResins();
    if (k !== printerKey() && ctx.selectPrinter) { lastPrinter = k; ctx.selectPrinter(k); resinIdx = resins.indexOf(p); saveResins(); }
    renderResinSelect(); invalidate();
    openResinPage(note);
  }
}

// ---------------- init ----------------
export function initPrint(c) {
  ctx = c;
  setTimeout(pollPrinters, 1500);
  syncSoundBtn();
  fitResinToPrinter();
  // turning the sound on plays it once, so you hear what it sounds like
  $('btnFinishSound').onclick = () => { finishSound = !finishSound; localStorage.setItem('ta.finishSound', finishSound ? '1' : '0'); syncSoundBtn(); if (finishSound) playChime(); };
  renderResinSelect();
  $('resinSel').onchange = () => { resinIdx = +$('resinSel').value; saveResins(); invalidate(); ctx.changed && ctx.changed(); };
  $('btnResin').onclick = () => openResinPage();
  // manual refresh of the right panel: re-reads the saved resin profiles too
  $('btnSumRefresh').onclick = () => {
    try { const saved = JSON.parse(localStorage.getItem('ta.resins')); if (Array.isArray(saved) && saved.length) { resins = saved; resinIdx = Math.min(resinIdx, resins.length - 1); fitResinToPrinter(); renderResinSelect(); } } catch {}
    if (last && JSON.stringify(currentResin()) !== JSON.stringify(last.resin || currentResin())) invalidate(); else updateSummary();
  };
  $('btnResinSave').onclick = () => { resins[resinIdx] = { ...readForm(), printer: printerKey() }; saveResins(); renderResinSelect(); $('resinModal').classList.remove('show'); invalidate(); };
  $('btnResinNew').onclick = () => {
    const v = { ...readForm(), printer: printerKey() };
    if (ownResins().some(([r]) => r.name === v.name)) v.name += ' (copy)';
    resins.push(v); resinIdx = resins.length - 1; saveResins(); renderResinSelect(); openResinPage('Saved as a new profile.'); invalidate();
  };
  $('btnResinAdd').onclick = () => {
    resins.push({ ...structuredClone(DEFAULT_RESIN), name: `New resin ${ownResins().length + 1}`, printer: printerKey() });
    resinIdx = resins.length - 1; saveResins(); renderResinSelect(); invalidate();
    openResinPage('New profile with default values. Rename it and set your resin\'s exposure and lift settings.');
    setTimeout(() => { $('rf_name').focus(); $('rf_name').select(); }, 50);
  };
  $('btnResinExport').onclick = () => {
    const v = readForm();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ teethArrangerResin: 1, ...v }, null, 2)], { type: 'application/json' }));
    a.download = v.name.replace(/[\\/:*?"<>|]/g, '_') + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('btnResinImport').onclick = () => $('resinFile').click();
  $('resinFile').onchange = async (e) => { const files = [...e.target.files]; e.target.value = ''; for (const f of files) await importFile(f); };
  // delete the selected resin profile (Delete in the side panel and in the Settings window)
  const deleteResin = async () => {
    if (ownResins().length < 2) { showAlert('This is the only resin profile for this printer, so it cannot be deleted. Add another one first.'); return; }
    if (!(await askConfirm('This resin profile is deleted for good.', { title: `Delete "${resins[resinIdx].name}"?`, ok: 'Delete', danger: true }))) return;
    resins.splice(resinIdx, 1); resinIdx = -1; fitResinToPrinter(); renderResinSelect(); $('resinModal').classList.remove('show'); invalidate();
    ctx.changed && ctx.changed();
  };
  $('btnResinDel').onclick = deleteResin;
  $('btnResinDelSide').onclick = deleteResin;
  $('btnResinReset').onclick = () => { const n = $('rf_name').value; resins[resinIdx] = { ...structuredClone(DEFAULT_RESIN), name: n, printer: printerKey() }; openResinPage(); };
  document.querySelectorAll('.modal .close').forEach((b) => (b.onclick = () => b.closest('.modal').classList.remove('show')));
  $('btnSlice').onclick = () => slice();
  $('btnSliceSend').onclick = sliceAndPrint;
  $('btnSaveCtb').onclick = saveCtb;
  $('btnSend').onclick = () => { $('sendStart').checked = false; openSend(); };
  $('btnDiscover').onclick = discoverPrinters;
  $('btnAddIp').onclick = addByIp;
  $('btnForget').onclick = forgetPrinter;
  $('btnDoSend').onclick = doSend;
  initHistory();
  $('btnHistory').onclick = showHistory;
  $('printerStatus').onclick = (e) => { const b = e.target.closest('[data-job]'); if (b) jobControl(b.dataset.mb, b.dataset.job); };
  // File type is remembered per printer
  $('sendPrinter').addEventListener('change', syncSendType);
  $('sendType').onchange = () => {
    const p = netPrinters[+$('sendPrinter').value];
    if (!p) return;
    if ($('sendType').value === 'auto') delete p.fileType; else p.fileType = $('sendType').value;
    saveNet();
  };
  initExposure();
  checkHelper();
  updateSummary();
}

// ---------------- exposure test ----------------
let expoTimes = [];
function readExpo() {
  const t0 = parseFloat($('ex_start').value), st = parseFloat($('ex_step').value), n = Math.max(2, Math.min(20, parseInt($('ex_count').value) || 8));
  expoTimes = Array.from({ length: n }, (_, i) => Math.round((t0 + i * st) * 100) / 100).filter((t) => t > 0);
  $('ex_times').textContent = 'Times: ' + expoTimes.map((t) => t + ' s').join(', ');
  $('ex_best').innerHTML = expoTimes.map((t) => `<option value="${t}">${t} s</option>`).join('');
  try { drawPlan($('ex_plan'), ctx.machine(), expoTimes, ctx.dead()); $('ex_info').textContent = ''; $('btnExpoMake').disabled = false; }
  catch (e) { $('ex_info').innerHTML = `<span class="warn">${e.message}</span>`; $('btnExpoMake').disabled = true; }
}
function openExpo() {
  const r = currentResin(), bottom = $('ex_test').value === 'bottom';
  if (!$('ex_start').value || openExpo.lastTest !== $('ex_test').value) {
    const base = bottom ? r.bottomExposure : r.exposure;
    const step = bottom ? Math.max(2, Math.round(base / 8)) : Math.max(0.2, Math.round(base * 0.15 * 10) / 10);
    $('ex_start').value = Math.max(bottom ? 1 : 0.5, Math.round((base - 3 * step) * 10) / 10);
    $('ex_step').value = step;
    if (!$('ex_count').value) $('ex_count').value = 8;
    if (!$('ex_height').value) $('ex_height').value = 4;
    openExpo.lastTest = $('ex_test').value;
  }
  readExpo();
  $('expoModal').classList.add('show');
}
// "Create test print": opens a new tab showing the test cells on the plate, then builds the file
async function makeExpo() {
  const params = { times: expoTimes.slice(), test: $('ex_test').value, height: parseFloat($('ex_height').value) || 4 };
  $('expoModal').classList.remove('show');
  ctx.newExpoBuild(params);
  await generateExpo(params);
}
// Dead-zone check print (Dead zones panel): the whole LCD lights except the marked zones, so the printed
// sheet shows whether the zones sit on the real damaged spots. It becomes this tab's file (Save / Send).
export async function makeDeadTest(thickness) {
  if (slicing) return false;
  const dead = ctx.dead();
  if (!dead.length) { showAlert('Mark the dead zones first, then make the check print.'); return false; }
  const m = ctx.machine(), r = currentResin();
  slicing = true;
  $('btnSlice').disabled = $('btnSliceSend').disabled = true; $('btnSaveCtb').disabled = $('btnSend').disabled = true;
  $('sliceInfo').textContent = 'Making the dead zone check print…';
  await new Promise((res) => setTimeout(res, 30));
  let ok = false;
  try {
    const { buildDeadTest } = await import('./deadtest.js');
    const res = buildDeadTest({ machine: m, resin: r, dead, thickness, layerSeconds });
    const safe = m.name.replace(/[^\w.-]+/g, '_').slice(0, 40);
    last = { blob: res.blob, ctb: res.params, name: `dead_zone_check_${safe}.ctb`, resX: m.resX, resY: m.resY, resin: structuredClone(r),
      stats: { printTime: res.printTime, volumeMl: res.volumeMl, grams: res.grams, layers: res.layers, heightMm: res.heightMm, models: `dead zone check (${dead.length} zone${dead.length === 1 ? '' : 's'})` } };
    $('sliceInfo').innerHTML = `✅ Dead zone check ready: a ${res.heightMm.toFixed(2)} mm sheet over the whole screen, with gaps where your ${dead.length} dead zone${dead.length === 1 ? ' is' : 's are'}. Use <b>Save .ctb</b> or <b>Send to printer…</b>.<br>` +
      `<span class="dim">Uses ${r.name}. Slice again to print your models.</span>`;
    $('btnSaveCtb').disabled = $('btnSend').disabled = false;
    updateSummary();
    ok = true;
  } catch (e) { $('sliceInfo').innerHTML = `<span class="warn">Dead zone check failed: ${e.message}</span>`; console.error(e); }
  slicing = false;
  $('btnSlice').disabled = $('btnSliceSend').disabled = false;
  return ok;
}
// build the exposure test file for the current (exposure test) tab
async function generateExpo(params) {
  if (slicing) return false;
  let ok = false;
  const m = ctx.machine(), r = currentResin(), { test } = params;
  const ts = [...params.times].sort((x, y) => x - y), range = `${ts[0]}–${ts[ts.length - 1]} s`;
  slicing = true;
  $('btnSlice').disabled = $('btnSliceSend').disabled = true; $('btnSaveCtb').disabled = $('btnSend').disabled = true;
  try {
    const res = await buildExposureTest({ machine: m, resin: r, times: params.times, test, height: params.height, dead: ctx.dead(), layerSeconds },
      (i, n) => { $('sliceInfo').textContent = `Building exposure test: layer ${i} / ${n}…`; });
    const safe = r.name.replace(/[^\w.-]+/g, '_').slice(0, 40);
    last = { blob: res.blob, ctb: res.params, name: `exposure_test_${test}_${ts[0]}-${ts[ts.length - 1]}s_${safe}.ctb`, resX: m.resX, resY: m.resY,
      stats: { printTime: res.printTime, volumeMl: res.volumeMl, grams: res.grams, layers: res.layers, heightMm: res.heightMm, models: `${res.cells.length} test cells` } };
    $('sliceInfo').innerHTML = `✅ Exposure test ready (${test} exposure, ${range}). Use <b>Save .ctb</b> or <b>Send to printer…</b>.<br>` +
      `<span class="dim">Needs a printer that follows per-layer settings (ChiTu boards with CTB v4/v5 do). If every cell looks the same, your printer ignores them.</span>`;
    $('btnSaveCtb').disabled = $('btnSend').disabled = false;
    updateSummary();
    ok = true;
  } catch (e) { $('sliceInfo').innerHTML = `<span class="warn">Exposure test failed: ${e.message}</span>`; console.error(e); }
  slicing = false;
  $('btnSlice').disabled = $('btnSliceSend').disabled = false;
  return ok;
}
function initExposure() {
  $('btnExpo').onclick = openExpo;
  for (const id of ['ex_start', 'ex_step', 'ex_count', 'ex_height']) $(id).oninput = readExpo;
  $('ex_test').onchange = openExpo;
  $('btnExpoMake').onclick = makeExpo;
  $('btnExpoApply').onclick = async () => {
    const t = parseFloat($('ex_best').value); if (!t) return;
    const bottom = $('ex_test').value === 'bottom';
    const r = resins[resinIdx];
    if (!(await askConfirm(`Set ${bottom ? 'bottom exposure' : 'exposure'} of "${r.name}" to ${t} s?`, { title: 'Save to resin profile', ok: 'Save' }))) return;
    r[bottom ? 'bottomExposure' : 'exposure'] = t; saveResins(); invalidate();
    $('ex_info').textContent = `Saved: ${r.name} now uses ${t} s.`;
  };
}

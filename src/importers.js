// Read print settings out of other slicers' files.
// Returns { profile: {...resin fields}, machine: {name,resX,resY,w,d,h} | null, source }
// Resin fields match print.js: lift distances/speeds per stage (mm, mm/min), waits (s).

const num = (v, d = 0) => { const x = parseFloat(v); return Number.isFinite(x) ? x : d; };
const r2 = (x) => Math.round(x * 1000) / 1000;

// ---------- ChituBox 2 machine + resin profile (.cfgx, JSON with {currentvalue}) ----------
// One file can hold several resin profiles (material[].slice[]); each becomes its own profile.
export function parseChituCfgx(text, fileName) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || !j.printerinfo || !Array.isArray(j.material)) return null;
  const cv = (o, k, d) => (o && o[k] && 'currentvalue' in o[k] ? o[k].currentvalue : d);
  const pi = j.printerinfo;
  const machine = {
    name: cv(pi, 'machinename', '') || cv(pi, 'machinetype', ''),
    resX: num(cv(pi, 'resolutionx')), resY: num(cv(pi, 'resolutiony')),
    w: r2(num(cv(pi, 'machinewidth'))), d: r2(num(cv(pi, 'machinedepth'))), h: r2(num(cv(pi, 'machineheight'))),
  };
  const out = [];
  for (const mat of j.material) {
    for (const sl of mat.slice || []) {
      const pr = sl.print || {}, rs = sl.resin || {}, ad = sl.advanced || {};
      const g = (k, d) => num(cv(pr, k), d);
      const density = num(cv(rs, 'resindensity'), 1.1);
      const p = {
        name: sl.name || mat.name || fileName.replace(/\.[^.]+$/, ''),
        layerHeight: r2(g('layerheight', 0.05)),
        bottomCount: g('bottomlayercount', 4),
        transitionCount: g('transitionlayercount', 0),
        exposure: r2(g('normalexposuretime', 3)),
        bottomExposure: r2(g('bottomlayerexposuretime', 30)),
        pwm: num(cv(ad, 'normallightintensitypwm'), 255), bottomPwm: num(cv(ad, 'bottomlightintensitypwm'), 255),
        density: r2(density),
      };
      // resincost is left out: its unit (bottle, litre, kg) is not clear from the file
      for (const [pre, src] of [['b', 'bottomlayer'], ['n', 'normallayer']]) {
        p[pre + 'LiftH1'] = r2(g(src + 'liftheight', 0));
        p[pre + 'LiftS1'] = r2(g(src + 'liftspeed', 60));
        p[pre + 'LiftH2'] = r2(g(src + 'liftheight2', 0));
        p[pre + 'LiftS2'] = r2(g(src + 'liftspeed2', p[pre + 'LiftS1']));
        p[pre + 'RetS1'] = r2(g(src + 'dropspeed', 150));
        p[pre + 'RetH2'] = r2(g(src + 'dropheight2', 0));
        p[pre + 'RetS2'] = r2(g(src + 'dropspeed2', p[pre + 'RetS1']));
      }
      p.bottomWaitBefore = r2(g('bottomresttimeafterretract', 0) + g('bottomlightofftime', 0));
      p.bottomWaitAfterCure = r2(g('bottomresttimebeforelift', 0));
      p.bottomWaitAfterLift = r2(g('bottomresttimeafterlift', 0));
      p.waitBefore = r2(g('normalresttimeafterretract', 0) + g('lightofftime', 0));
      p.waitAfterCure = r2(g('normalresttimebeforelift', 0));
      p.waitAfterLift = r2(g('normalresttimeafterlift', 0));
      out.push({ profile: p, machine, source: 'ChituBox profile (.cfgx)' });
    }
  }
  return out.length ? out : null;
}

// ---------- ChituBox / Phrozen resin profile (.cfg, "@@Profile@@key:value") ----------
export function parseChituCfg(text, fileName) {
  const kv = {};
  for (const seg of text.split(/@@|\r?\n/)) {
    const i = seg.indexOf(':');
    if (i > 0) kv[seg.slice(0, i).trim()] = seg.slice(i + 1).trim();
  }
  if (!('normalExposureTime' in kv) && !('normalLayerLiftHeight' in kv)) return null;
  const name = (text.split('@@')[1] || '').trim() || kv.resinName || fileName.replace(/\.[^.]+$/, '');
  const p = {
    name,
    layerHeight: num(kv.layerHeight, 0.05),
    bottomCount: num(kv.bottomLayerCount, 4),
    transitionCount: num(kv.transitionLayerCount, 0),
    exposure: num(kv.normalExposureTime, 3),
    bottomExposure: num(kv.bottomLayerExposureTime, 30),
    pwm: num(kv.normalLightIntensityPWM, 255), bottomPwm: num(kv.bottomLightIntensityPWM, 255),
    density: num(kv.resinDensity, 1.1),
  };
  for (const [pre, src] of [['b', 'bottomLayer'], ['n', 'normalLayer']]) {
    p[pre + 'LiftH1'] = num(kv[src + 'LiftHeight']);
    p[pre + 'LiftS1'] = num(kv[src + 'LiftSpeed'], 60);
    p[pre + 'LiftH2'] = num(kv[src + 'LiftHeight2']);
    p[pre + 'LiftS2'] = num(kv[src + 'LiftSpeed2'], p[pre + 'LiftS1']);
    p[pre + 'RetS1'] = num(kv[src + 'DropSpeed'], 150);
    p[pre + 'RetH2'] = num(kv[src + 'DropHeight2']);
    p[pre + 'RetS2'] = num(kv[src + 'DropSpeed2'], p[pre + 'RetS1']);
  }
  p.bottomWaitBefore = num(kv.bottomRestTimeAfterRetract) + num(kv.bottomLightOffTime);
  p.bottomWaitAfterCure = num(kv.bottomRestTimeBeforeLift);
  p.bottomWaitAfterLift = num(kv.bottomRestTimeAfterLift);
  p.waitBefore = num(kv.normalRestTimeAfterRetract) + num(kv.lightOffTime);
  p.waitAfterCure = num(kv.normalRestTimeBeforeLift);
  p.waitAfterLift = num(kv.normalRestTimeAfterLift);
  const machine = kv.machineType ? { name: kv.machineType } : null;
  return { profile: p, machine, source: 'ChituBox resin profile' };
}

// ---------- CTB / CBDDLP / PHOTON (unencrypted Chitubox binary) ----------
export function parseCtb(buf, fileName) {
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (![0x12fd0086, 0x12fd0019].includes(magic)) return null; // encrypted CTB etc. -> UVtools
  const ver = dv.getUint32(4, true);
  const f = (o) => dv.getFloat32(o, true), u = (o) => dv.getUint32(o, true);
  const H = {
    bedX: f(8), bedY: f(12), bedZ: f(16), layerHeight: f(32), exposure: f(36), bottomExposure: f(40), lightOff: f(44),
    bottomCount: u(48), resX: u(52), resY: u(56), layerDefs: u(64), layerCount: u(68), ppAddr: u(84),
    pwm: dv.getUint16(96, true), bottomPwm: dv.getUint16(98, true), slicerAddr: u(104),
  };
  const p = {
    name: fileName.replace(/\.[^.]+$/, ''),
    layerHeight: r2(H.layerHeight), bottomCount: H.bottomCount, transitionCount: 0,
    exposure: r2(H.exposure), bottomExposure: r2(H.bottomExposure), pwm: H.pwm || 255, bottomPwm: H.bottomPwm || 255,
    waitBefore: r2(H.lightOff), bottomWaitBefore: r2(H.lightOff), waitAfterCure: 0, bottomWaitAfterCure: 0, waitAfterLift: 0, bottomWaitAfterLift: 0,
  };
  if (ver >= 2 && H.ppAddr) {
    const o = H.ppAddr;
    Object.assign(p, { bLiftH1: r2(f(o)), bLiftS1: r2(f(o + 4)), nLiftH1: r2(f(o + 8)), nLiftS1: r2(f(o + 12)), nRetS1: r2(f(o + 16)), bRetS1: r2(f(o + 16)) });
    const bOff = f(o + 32), nOff = f(o + 36);
    p.bottomWaitBefore = r2(bOff); p.waitBefore = r2(nOff);
    p.bLiftH2 = p.nLiftH2 = p.bRetH2 = p.nRetH2 = 0;
    p.bLiftS2 = p.bLiftS1; p.nLiftS2 = p.nLiftS1; p.bRetS2 = p.bRetS1; p.nRetS2 = p.nRetS1;
  }
  // Per-layer extended records (v3+) hold the real two-stage values.
  const layerEx = (i) => {
    if (ver < 3 || i >= H.layerCount) return null;
    const d = H.layerDefs + i * 36;
    const addr = u(d + 12);
    const e = addr - 84;
    if (e <= 0 || e + 84 > buf.byteLength) return null;
    return {
      exposure: f(e + 4), liftTotal: f(e + 40), liftS1: f(e + 44), liftH2: f(e + 48), liftS2: f(e + 52),
      retS1: f(e + 56), retH2: f(e + 60), retS2: f(e + 64), waitAfterCure: f(e + 68), waitAfterLift: f(e + 72), waitBefore: f(e + 76), pwm: f(e + 80),
    };
  };
  const apply = (L, pre, bottom) => {
    if (!L) return;
    const h2 = ver >= 4 ? L.liftH2 : 0;
    p[pre + 'LiftH1'] = r2(Math.max(0, L.liftTotal - h2)); p[pre + 'LiftS1'] = r2(L.liftS1);
    p[pre + 'LiftH2'] = r2(h2); p[pre + 'LiftS2'] = r2(h2 ? L.liftS2 : L.liftS1);
    p[pre + 'RetS1'] = r2(L.retS1); p[pre + 'RetH2'] = r2(ver >= 4 ? L.retH2 : 0); p[pre + 'RetS2'] = r2(L.retH2 && L.retS2 ? L.retS2 : L.retS1);
    if (ver >= 4) {
      if (bottom) { p.bottomWaitBefore = r2(L.waitBefore); p.bottomWaitAfterCure = r2(L.waitAfterCure); p.bottomWaitAfterLift = r2(L.waitAfterLift); }
      else { p.waitBefore = r2(L.waitBefore); p.waitAfterCure = r2(L.waitAfterCure); p.waitAfterLift = r2(L.waitAfterLift); }
    }
    if (L.pwm > 0) p[bottom ? 'bottomPwm' : 'pwm'] = Math.round(L.pwm);
  };
  apply(layerEx(0), 'b', true);
  apply(layerEx(Math.min(H.bottomCount, H.layerCount - 1)), 'n', false);
  if (ver >= 3 && H.slicerAddr) p.transitionCount = u(H.slicerAddr + 60);
  const machine = { resX: H.resX, resY: H.resY, w: r2(H.bedX), d: r2(H.bedY), h: r2(H.bedZ) };
  if (ver >= 3 && H.slicerAddr) { // SlicerInfo: MachineNameAddress @+28, MachineNameSize @+32
    const a = u(H.slicerAddr + 28), n = u(H.slicerAddr + 32);
    if (a && n > 0 && n < 256 && a + n <= buf.byteLength) machine.name = new TextDecoder().decode(new Uint8Array(buf, a, n)).replace(/\0+$/, '');
  }
  return { profile: p, machine, source: `Chitubox file v${ver}` };
}

// ---------- UVtools "print-properties" output (any format UVtools reads) ----------
export function fromUVtoolsProps(P, fileName) {
  const g = (k, d = 0) => num(P[k], d);
  const p = {
    name: (P.MaterialName && P.MaterialName.trim()) || fileName.replace(/\.[^.]+$/, ''),
    layerHeight: g('LayerHeight', 0.05), bottomCount: g('BottomLayerCount', 4), transitionCount: g('TransitionLayerCount'),
    exposure: g('ExposureTime', 3), bottomExposure: g('BottomExposureTime', 30),
    pwm: g('LightPWM', 255) || 255, bottomPwm: g('BottomLightPWM', 255) || 255,
    bottomWaitBefore: g('BottomWaitTimeBeforeCure') + g('BottomLightOffDelay'), waitBefore: g('WaitTimeBeforeCure') + g('LightOffDelay'),
    bottomWaitAfterCure: g('BottomWaitTimeAfterCure'), waitAfterCure: g('WaitTimeAfterCure'),
    bottomWaitAfterLift: g('BottomWaitTimeAfterLift'), waitAfterLift: g('WaitTimeAfterLift'),
  };
  for (const [pre, k] of [['b', 'Bottom'], ['n', '']]) {
    p[pre + 'LiftH1'] = g(k + 'LiftHeight'); p[pre + 'LiftS1'] = g(k + 'LiftSpeed', 60);
    p[pre + 'LiftH2'] = g(k + 'LiftHeight2'); p[pre + 'LiftS2'] = g(k + 'LiftSpeed2') || p[pre + 'LiftS1'];
    p[pre + 'RetS1'] = g(k + 'RetractSpeed', 150); p[pre + 'RetH2'] = g(k + 'RetractHeight2'); p[pre + 'RetS2'] = g(k + 'RetractSpeed2') || p[pre + 'RetS1'];
  }
  if (P.MaterialGrams && P.MaterialMilliliters && num(P.MaterialMilliliters) > 0) p.density = r2(num(P.MaterialGrams) / num(P.MaterialMilliliters));
  const machine = { name: P.MachineName, resX: g('ResolutionX'), resY: g('ResolutionY'), w: g('DisplayWidth'), d: g('DisplayHeight'), h: g('MachineZ') };
  return { profile: p, machine, source: `${(fileName.split('.').pop() || '').toUpperCase()} file (read with UVtools)` };
}

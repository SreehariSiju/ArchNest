import { buildCTB, RleEncoder } from '../src/ctb.js';
import fs from 'node:fs';
const [resX, resY, bedX, bedY] = (process.argv[3] || '15120,6230,211.68,118.37').split(',').map(Number);
const layers = [];
const st = { liftH1: 6, liftS1: 130, liftH2: 2, liftS2: 180, retS1: 160, retH2: 2, retS2: 120 };
for (let i = 0; i < 20; i++) {
  const e = new RleEncoder();
  // white rect: rows 500..1500, cols 1000..5000 (top-left area = back-left of plate)
  for (let r = 0; r < resY; r++) {
    if (r >= 500 && r < 1500) { e.push(0, 1000); e.push(0x7f, 4000); e.push(0, resX - 5000); }
    else e.push(0, resX);
  }
  layers.push({ z: (i + 1) * 0.1, exposure: i < 4 ? 30 : 2.8, pwm: 255, ...st, waitBefore: 3, waitAfterCure: 0, waitAfterLift: 0, rle: e.finish() });
}
const pv = (w, h) => ({ w, h, data: new Uint8Array(w * h * 4).fill(128) });
const blob = buildCTB({ resX, resY, bedX, bedY, bedZ: 235, layerHeight: 0.1, machineName: 'default', layers,
  bottomCount: 4, transitionCount: 0, exposure: 2.8, bottomExposure: 30, lightPWM: 255, bottomPWM: 255,
  bottom: { liftH1: 8, liftS1: 80, liftH2: 3, liftS2: 120, retS1: 160, retH2: 2, retS2: 90 }, normal: st,
  waitBefore: 3, waitAfterCure: 0, waitAfterLift: 0, volumeMl: 1, weightG: 1.1, cost: 0, printTime: 100,
  previewLarge: pv(400, 300), previewSmall: pv(200, 125), density: 1.1 });
fs.writeFileSync(process.argv[2], Buffer.from(await blob.arrayBuffer()));
console.log('written', blob.size);

// 3D preview of the exposure test cells on the build plate (display only, not sliced:
// the print file itself is made by exposure.js from the same layout).
import * as THREE from 'three';
import { CELL_W, CELL_D, PILLARS, HOLES, WALLS, placeCells, testLayers, cleanTimes } from './exposure.js';

const MAT = new THREE.MeshStandardMaterial({ color: 0x8fb4ee, roughness: 0.6, metalness: 0.05 });

function labelPlane(text, w, h) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 96;
  const g = cv.getContext('2d');
  g.fillStyle = '#ffffff'; g.font = 'bold 80px Arial, sans-serif'; g.textBaseline = 'middle';
  g.fillText(text, 4, 50, 248);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
}

// one cell, built in cell mm coordinates (u right, v toward the front), origin = back-left corner
function cellMesh(label, baseH, featH) {
  const g = new THREE.Group();
  const at = (mesh, u, v, z) => { mesh.position.set(u, -v, z); g.add(mesh); return mesh; };
  // base slab with rounded corners
  const r = 0.8, s = new THREE.Shape();
  s.moveTo(r, 0); s.lineTo(CELL_W - r, 0); s.quadraticCurveTo(CELL_W, 0, CELL_W, r);
  s.lineTo(CELL_W, CELL_D - r); s.quadraticCurveTo(CELL_W, CELL_D, CELL_W - r, CELL_D);
  s.lineTo(r, CELL_D); s.quadraticCurveTo(0, CELL_D, 0, CELL_D - r); s.lineTo(0, r); s.quadraticCurveTo(0, 0, r, 0);
  const base = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: baseH, bevelEnabled: false }), MAT);
  base.scale.y = -1; g.add(base);
  const z0 = baseH;
  // pillars
  PILLARS.forEach((d, i) => { const m = at(new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, featH, 16), MAT), 1.4 + i * 1.65, 6.9, z0 + featH / 2); m.rotation.x = Math.PI / 2; });
  // block with holes
  const hb = new THREE.Shape();
  hb.moveTo(0.6, 9); hb.lineTo(10.8, 9); hb.lineTo(10.8, 13.4); hb.lineTo(0.6, 13.4); hb.lineTo(0.6, 9);
  HOLES.forEach((d, i) => { const h = new THREE.Path(); h.absarc(1.5 + i * 1.65, 11.2, d / 2, 0, Math.PI * 2, true); hb.holes.push(h); });
  const blk = new THREE.Mesh(new THREE.ExtrudeGeometry(hb, { depth: featH, bevelEnabled: false, curveSegments: 16 }), MAT);
  blk.scale.y = -1; blk.position.z = z0; g.add(blk);
  // walls
  let x = 11.8;
  for (const t of WALLS) { at(new THREE.Mesh(new THREE.BoxGeometry(t, 12.4, featH), MAT), x + t / 2, 0.8 + 6.2, z0 + featH / 2); x += t + 0.8; }
  // gap comb
  at(new THREE.Mesh(new THREE.BoxGeometry(0.6, 12.4, featH), MAT), x + 0.3, 7, z0 + featH / 2);
  let y = 0.8;
  const tw = CELL_W - 0.6 - x - 0.6;
  for (const gap of [0.5, 0.4, 0.3, 0.2, 0.1]) { y += gap; at(new THREE.Mesh(new THREE.BoxGeometry(tw, 1.2, featH), MAT), x + 0.6 + tw / 2, y + 0.6, z0 + featH / 2); y += 1.2; }
  // exposure time label lying on the base
  at(labelPlane(label, 9.6, 3.6), 0.8 + 4.8, 0.8 + 1.8, z0 + 0.02);
  return g;
}

// params: { times, height }; returns a Group in plate mm, or throws if the cells don't fit
export function buildExpoPreview(params, M, resin, dead) {
  const times = cleanTimes(params.times);
  const L = testLayers(resin, params.height);
  const slots = placeCells(times.length, M.w, M.d, dead || []);
  const group = new THREE.Group();
  slots.forEach((sl, i) => {
    const c = cellMesh(`${times[i]}s`, L.baseH, L.totalH - L.baseH);
    c.position.set(sl.x, sl.yTop, 0);
    group.add(c);
  });
  return group;
}

export function disposeGroup(g) {
  g.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== MAT) { o.material.map?.dispose(); o.material.dispose(); } });
}

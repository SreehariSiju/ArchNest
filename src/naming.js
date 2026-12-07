// File name for a sliced plate, built from the model names.
// Lab files are usually "<patient>_<Upper|Lower>_<step>.stl" (sometimes with "Final", "Model" and
// so on in between). Those become e.g. "Angel L(0-5) U(1-3), Ben U5": patient, jaw, steps.
// Models without that pattern are counted ("+2 other"); with no pattern at all the name is
// "<model name> x<n>" for one design, else "plate_<date>_<n>pcs".

const JAWS = { upper: 'U', up: 'U', u: 'U', maxilla: 'U', maxillary: 'U', max: 'U', mx: 'U', top: 'U',
  lower: 'L', low: 'L', lo: 'L', l: 'L', mandible: 'L', mandibular: 'L', mand: 'L', md: 'L', bottom: 'L' };
const FILLER = new Set(['final', 'model', 'models', 'scan', 'arch', 'case', 'stl', 'jaw', 'print', 'copy', 'new', 'step', 'stage']);
const MAX = 90; // characters before ".ctb"

// "Angel_Final_Lower_5 (2).stl" -> { person: "Angel", jaw: "L", n: 5 }, or null
export function parseModelName(raw) {
  let s = String(raw || '').replace(/\.(stl|obj|3mf|ply)$/i, '');
  s = s.replace(/\s*\(\d+\)$/, '').replace(/[_\s-]*#\d+$/, '').replace(/[_\s-]*copy(\s*\d+)?$/i, '');
  // split "Upper5" / "L5" / "U12" into word + number
  const tokens = s.split(/[\s_.\-]+/).filter(Boolean).flatMap((t) => {
    const m = /^([A-Za-z]+)(\d+)$/.exec(t);
    return m && JAWS[m[1].toLowerCase()] ? [m[1], m[2]] : [t];
  });
  for (let i = tokens.length - 1; i > 0; i--) {
    const jaw = JAWS[tokens[i].toLowerCase()];
    if (!jaw) continue;
    const next = tokens[i + 1];
    // a single letter (U / L) only counts when a step number follows or it is the last word
    if (tokens[i].length === 1 && next !== undefined && !/^\d+$/.test(next)) continue;
    const name = tokens.slice(0, i).filter((t) => !FILLER.has(t.toLowerCase()) && !/^\d+$/.test(t));
    if (!name.length) return null;
    const n = next !== undefined && /^\d+$/.test(next) ? +next : null;
    return { person: name.join(' '), jaw, n };
  }
  return null;
}

// [0,1,2,3,5,7,8] -> "0-3,5,7-8"
export function ranges(nums) {
  const v = [...new Set(nums)].sort((a, b) => a - b), out = [];
  for (let i = 0; i < v.length; i++) {
    let j = i;
    while (j + 1 < v.length && v[j + 1] === v[j] + 1) j++;
    out.push(i === j ? String(v[i]) : `${v[i]}-${v[j]}`);
    i = j;
  }
  return out.join(',');
}

const clean = (s) => s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();

export function plateName(names, date = new Date()) {
  const people = new Map(); // key -> { person, U: [], L: [], Ux: bool, Lx: bool }
  let other = 0;
  for (const raw of names) {
    const m = parseModelName(raw);
    if (!m) { other++; continue; }
    const key = m.person.toLowerCase();
    if (!people.has(key)) people.set(key, { person: m.person, U: [], L: [], Ux: false, Lx: false });
    const e = people.get(key);
    if (m.n === null) e[m.jaw + 'x'] = true; else e[m.jaw].push(m.n);
  }
  const p2 = (x) => String(x).padStart(2, '0');
  if (!people.size) {
    const bases = [...new Set(names.map((n) => clean(String(n).replace(/\.(stl|obj|3mf|ply)$/i, '').replace(/\s*\(\d+\)$/, ''))))];
    if (bases.length === 1 && bases[0]) return clean(`${bases[0]}${names.length > 1 ? ` x${names.length}` : ''}`).slice(0, MAX);
    return `plate_${date.getFullYear()}${p2(date.getMonth() + 1)}${p2(date.getDate())}_${p2(date.getHours())}${p2(date.getMinutes())}_${names.length}pcs`;
  }
  const jawPart = (e, j) => {
    if (e[j].length) { const r = ranges(e[j]); return new Set(e[j]).size === 1 && !e[j + 'x'] ? `${j}${r}` : `${j}(${r})`; }
    return e[j + 'x'] ? j : '';
  };
  const parts = [...people.values()].map((e) => clean([e.person, jawPart(e, 'L'), jawPart(e, 'U')].filter(Boolean).join(' ')));
  // keep within the length limit: drop people from the end and say how many are left out
  let shown = parts.length, out;
  for (;;) {
    const more = parts.length - shown;
    out = parts.slice(0, shown).join(', ') + (more ? ` +${more} more` : '') + (other ? ` +${other} other` : '');
    if (out.length <= MAX || shown === 1) break;
    shown--;
  }
  return out.slice(0, MAX).trim();
}

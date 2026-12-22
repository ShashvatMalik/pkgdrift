// Five-fold evaluation. Packages, not updates, are assigned to folds, so the model is always
// judged on packages it has never seen. Writes data/model.json for the command-line tool.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { train, score, tail, kindOf } from '../src/model.js';

const read = (f) => readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const ids = (u) => [...new Set(u.events.map((e) => e.id))];
const updates = read('updates.jsonl'), fakes = read('simulated.jsonl');
// Simulated attacks are scored as routine releases, because those are installed automatically.
const row = (u) => ({ ids: ids(u), kind: u.to ? kindOf(u.from, u.to) : 'routine' });
const scoreOf = (m, u) => { const r = row(u); return score(m, r.ids, r.kind); };
const K = 5, LEVEL = 0.01;
const fold = (n) => createHash('sha256').update(n).digest()[0] % K;
const asc = (a, b) => a - b;

const pct = (k, n) => `${((100 * k) / n).toFixed(1)}% (${k}/${n})`;
let fp = 0, n = 0;
const hit = {}, total = {}, anyRule = {}, hookRule = {}, falseAlarms = [];
for (let k = 0; k < K; k++) {
  const calib = (k + 1) % K;
  const model = train(updates.filter((u) => ![k, calib].includes(fold(u.name))).map(row));
  model.reference = updates.filter((u) => fold(u.name) === calib).map((u) => scoreOf(model, u)).sort(asc);
  const flagged = (u) => tail(model, scoreOf(model, u)) <= LEVEL;
  for (const u of updates.filter((u) => fold(u.name) === k)) { n++; if (flagged(u)) { fp++; falseAlarms.push(u); } }
  for (const f of fakes.filter((f) => fold(f.name) === k)) {
    total[f.attack] = (total[f.attack] ?? 0) + 1;
    if (flagged(f)) hit[f.attack] = (hit[f.attack] ?? 0) + 1;
    if (f.events.length) anyRule[f.attack] = (anyRule[f.attack] ?? 0) + 1;
    if (ids(f).some((x) => x.startsWith('hook') || x === 'dep:new-hook')) hookRule[f.attack] = (hookRule[f.attack] ?? 0) + 1;
  }
}
const base = (test) => pct(updates.filter(test).length, updates.length);
console.log(`real updates wrongly flagged   pkgdrift ${pct(fp, n)}   any change ${base((u) => u.events.length)}   install-script rule ${base((u) => ids(u).some((x) => x.startsWith('hook') || x === 'dep:new-hook'))}`);
for (const a of Object.keys(total)) console.log(`${a.padEnd(12)} caught   pkgdrift ${pct(hit[a] ?? 0, total[a])}   any change ${pct(anyRule[a] ?? 0, total[a])}   install-script rule ${pct(hookRule[a] ?? 0, total[a])}`);
if (process.argv.includes('-v')) for (const u of falseAlarms) console.log(`  ${u.name} ${u.from} -> ${u.to}: ${ids(u).join(', ')}`);

// Shipped model: weights from every update, reference scores from packages held out in turn.
const model = train(updates.map(row));
model.reference = [];
for (let k = 0; k < K; k++) {
  const m = train(updates.filter((u) => fold(u.name) !== k).map(row));
  for (const u of updates.filter((u) => fold(u.name) === k)) model.reference.push(+scoreOf(m, u).toFixed(3));
}
model.reference.sort(asc);
model.threshold = model.reference[Math.ceil(model.reference.length * (1 - LEVEL))];
model.packages = new Set(updates.map((u) => u.name)).size;
writeFileSync(new URL('../data/model.json', import.meta.url), JSON.stringify(model));
console.log('threshold', model.threshold, 'bits');

// Downloads the last few real updates of popular packages and records what changed in each.
// Usage: node bench/collect.js > data/updates.jsonl
import { readFileSync } from 'node:fs';
import { packument, fingerprintOf, describeDeps } from '../src/registry.js';
import { diff } from '../src/diff.js';
import { compare, isStable } from '../src/semver.js';

const UPDATES = Number(process.env.UPDATES ?? 8);
const names = [...new Set(readFileSync(new URL('./packages.txt', import.meta.url), 'utf8').split(/\s+/).filter(Boolean))];
let done = 0, failed = 0;

async function one(name) {
  const doc = await packument(name);
  const versions = Object.keys(doc.versions).filter((v) => isStable(v) && !doc.versions[v].deprecated).sort(compare)
    .slice(-(UPDATES + 1))
    .filter((v) => (doc.versions[v].dist.unpackedSize ?? 0) < 25_000_000);
  let prev = null;
  for (const v of versions) {
    let cur;
    try { cur = await fingerprintOf(doc.versions[v]); } catch (e) { failed++; console.error(name, v, e.message); prev = null; continue; }
    if (prev) {
      const fresh = Object.fromEntries(Object.entries(cur.deps).filter(([d]) => !(d in prev.deps)));
      const events = diff(prev, cur, await describeDeps(fresh, doc.time[v]));
      console.log(JSON.stringify({ name, from: prev.version, to: v, date: doc.time[v], events }));
    }
    prev = cur;
  }
}

const queue = [...names];
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) {
    const n = queue.shift();
    try { await one(n); } catch (e) { failed++; console.error(n, e.message); }
    if (++done % 25 === 0) console.error(`${done}/${names.length} packages, ${failed} failures`);
  }
}));
console.error(`finished: ${done} packages, ${failed} failures`);

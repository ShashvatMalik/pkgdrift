import { readFileSync } from 'node:fs';
import { packument, fingerprintOf, describeDeps } from './registry.js';
import { diff, LABELS } from './diff.js';
import { bits, score, tail, kindOf } from './model.js';
import { compare, isStable } from './semver.js';

const model = JSON.parse(readFileSync(new URL('../data/model.json', import.meta.url), 'utf8'));

/** Compares two versions of a package. `from` and `to` default to the last two stable releases. */
export async function checkUpdate(name, from, to) {
  const doc = await packument(name);
  const stable = Object.keys(doc.versions).filter(isStable).sort(compare);
  to ??= doc['dist-tags']?.latest ?? stable.at(-1);
  from ??= stable.filter((v) => compare(v, to) < 0).at(-1);
  for (const v of [from, to]) if (!doc.versions[v]) throw new Error(`${name}@${v ?? '?'} is not on the registry`);

  const [prev, next] = await Promise.all([fingerprintOf(doc.versions[from]), fingerprintOf(doc.versions[to])]);
  const fresh = Object.fromEntries(Object.entries(next.deps).filter(([d]) => !(d in prev.deps)));
  const events = diff(prev, next, await describeDeps(fresh, doc.time[to]));
  const kind = kindOf(from, to);
  const total = score(model, events.map((e) => e.id), kind);
  return {
    name, from, to, kind,
    score: Number(total.toFixed(1)),
    rarity: tail(model, total),
    flagged: total >= model.threshold,
    findings: events.map((e) => ({ ...e, label: LABELS[e.id], bits: Number(bits(model, e.id, kind).toFixed(1)) }))
      .sort((a, b) => b.bits - a.bits),
  };
}

/** Map<name, Set<version>> of registry packages in a package-lock.json (lockfile version 2 or 3). */
export function readLock(json) {
  const lock = JSON.parse(json);
  if (!lock.packages) throw new Error('This lockfile format is too old. Run "npm install" with npm 7 or newer first.');
  const out = new Map();
  for (const [path, p] of Object.entries(lock.packages)) {
    if (!path.includes('node_modules/') || p.link || !p.version || (p.resolved && !/^https?:.*\.tgz/.test(p.resolved))) continue;
    const name = p.name ?? path.slice(path.lastIndexOf('node_modules/') + 13);
    if (!out.has(name)) out.set(name, new Set());
    out.get(name).add(p.version);
  }
  return out;
}

/** Which packages changed version, and which are completely new, between two lockfiles. */
export function lockChanges(oldJson, newJson) {
  const before = readLock(oldJson), after = readLock(newJson);
  const updates = [], added = [];
  for (const [name, versions] of after) for (const to of versions) {
    const had = before.get(name);
    if (!had) { added.push({ name, version: to }); continue; }
    if (had.has(to)) continue;
    const sorted = [...had].sort(compare);
    updates.push({ name, from: sorted.filter((v) => compare(v, to) < 0).at(-1) ?? sorted[0], to });
  }
  return { updates, added };
}

export { LABELS };
export const modelInfo = { updates: model.n.all, packages: model.packages, threshold: model.threshold };

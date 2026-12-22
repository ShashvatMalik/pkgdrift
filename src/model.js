// How surprising is this update?
//
// Every event gets a weight in bits: -log2(p), where p is how often that event happens in ordinary
// updates of popular packages. An event seen in 1 of 2 updates is worth 1 bit; 1 in 1024 is 10 bits.
// The score is the sum. Events are not truly independent, so the sum is never read as a probability.
// Instead it is ranked against the scores of ordinary updates ("rarer than 99.4% of them").
//
// p depends on the kind of release. New abilities are normal in a major version (4.x to 5.0) and
// odd in a patch, and patches are what `npm update` pulls in without anyone looking.

const SHRINK = 20; // how many updates' worth of trust the pooled rate gets inside each kind

export const kindOf = (from, to) => (from.split('.')[0] === to.split('.')[0] ? 'routine' : 'major');

/** @param rows list of { ids: string[], kind: 'routine' | 'major' } */
export function train(rows) {
  const model = { n: { all: 0, routine: 0, major: 0 }, count: {} };
  for (const { ids, kind } of rows) {
    model.n.all++;
    model.n[kind]++;
    for (const id of new Set(ids)) {
      const c = (model.count[id] ??= { all: 0, routine: 0, major: 0 });
      c.all++;
      c[kind]++;
    }
  }
  return model;
}

/** Weight of one event. The Jeffreys prior keeps never-seen events large but finite, and the rate
 *  within a kind is pulled towards the overall rate when that kind has little data. */
export function bits(model, id, kind) {
  const c = model.count[id] ?? { all: 0, routine: 0, major: 0 };
  const pooled = (c.all + 0.5) / (model.n.all + 1);
  return -Math.log2((c[kind] + SHRINK * pooled) / (model.n[kind] + SHRINK));
}

export const score = (model, ids, kind) => [...new Set(ids)].reduce((s, id) => s + bits(model, id, kind), 0);

/** Share of ordinary updates that score at least this high. */
export function tail(model, s) {
  const ref = model.reference; // sorted ascending
  let lo = 0, hi = ref.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (ref[mid] < s - 1e-9) lo = mid + 1; else hi = mid; }
  return (ref.length - lo) / ref.length;
}

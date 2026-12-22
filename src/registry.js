import { createHash } from 'node:crypto';
import { readTarball } from './tar.js';
import { fingerprint } from './fingerprint.js';

const REGISTRY = process.env.npm_config_registry?.replace(/\/$/, '') ?? 'https://registry.npmjs.org';

async function get(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (res.ok) return res;
      if (res.status < 500 && res.status !== 429) throw Object.assign(new Error(`${res.status} for ${url}`), { fatal: true });
      throw new Error(`${res.status} for ${url}`);
    } catch (e) {
      if (e.fatal || i >= tries) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

export const packument = async (name) =>
  (await get(`${REGISTRY}/${name.replace('/', '%2f')}`)).json();

/** Downloads one version, checks its hash and returns its files. Nothing is written or executed. */
export async function download(manifest) {
  const buf = Buffer.from(await (await get(manifest.dist.tarball)).arrayBuffer());
  const [, algo, expected] = /^(sha\d+)-([A-Za-z0-9+/=]+)/.exec(manifest.dist.integrity ?? '') ?? [];
  if (algo && createHash(algo).update(buf).digest('base64') !== expected)
    throw new Error(`Hash mismatch for ${manifest.name}@${manifest.version}`);
  return readTarball(buf);
}

export const fingerprintOf = async (manifest) => fingerprint(await download(manifest), manifest);

const HOOK = /^(?:pre|post)?install$/;
const DAY = 86_400_000;

/** For dependencies that are new in an update: how old were they, and do they run on install? */
export async function describeDeps(deps, publishedAt) {
  const out = {};
  await Promise.all(Object.entries(deps).slice(0, 25).map(async ([name, range]) => {
    if (/^(?:npm:|file:|git|https?:|workspace:|link:)/.test(range)) return;
    try {
      const doc = await packument(name);
      const at = Date.parse(publishedAt);
      const latest = Object.keys(doc.versions).filter((v) => Date.parse(doc.time[v]) <= at)
        .sort((x, y) => Date.parse(doc.time[y]) - Date.parse(doc.time[x]))[0];
      const m = doc.versions[latest ?? doc['dist-tags']?.latest];
      out[name] = {
        ageDays: (at - Date.parse(doc.time.created)) / DAY,
        hasHook: Object.keys(m?.scripts ?? {}).some((s) => HOOK.test(s)),
      };
    } catch { /* unpublished dependency: leave it out rather than guess */ }
  }));
  return out;
}

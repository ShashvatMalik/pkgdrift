// Turns an unpacked package into a "fingerprint": the set of things its code is able to do.
import { tokens } from './lexer.js';

const NETWORK = new Set(['http', 'https', 'http2', 'net', 'tls', 'dns', 'dgram']);
const SCRIPT = /\.(?:[cm]?js|jsx)$/i;
const BINARY = /\.(?:node|exe|dll|so|dylib|sh|bat|ps1|bin)$/i;
const MAX_SCRIPT = 4 * 1024 * 1024;
const SECRET_PATH = /(?:^|[/\\~])\.(?:npmrc|netrc|ssh|aws|kube|docker\/config|git-credentials|gnupg)\b|\bid_(?:rsa|ed25519)\b|\/proc\/(?:self|\d+)\/(?:mem|environ|maps)/;
const SECRET_ENV = /TOKEN|SECRET|PASSW|PRIVATE_KEY|CREDENTIAL|ACCESS_KEY/i;
const WALLET = /\b0x[a-fA-F0-9]{40}\b|\bbc1[a-z0-9]{25,60}\b/;
const HOST = /\b(?:https?|wss?):\/\/([a-z0-9.-]+\.[a-z0-9-]{2,}|\[[0-9a-f:]+\])/gi;

/** Shannon entropy in bits per character. English is about 4, packed data is close to 6. */
export function entropy(s) {
  const count = new Map();
  for (const c of s) count.set(c, (count.get(c) ?? 0) + 1);
  let h = 0;
  for (const k of count.values()) { const p = k / s.length; h -= p * Math.log2(p); }
  return h;
}

/** What one source file can do. */
export function scanSource(src) {
  const caps = new Set();
  const hosts = new Set();
  let hexNames = 0;
  // A sliding window of the last four tokens is enough for every pattern below.
  let a = null, b = null, c = null, d = null;
  let pendingEnv = false;

  for (const t of tokens(src)) {
    [a, b, c, d] = [b, c, d, t];

    if (pendingEnv) { // the token right after `process.env`
      if (t.t === 'p' && (t.v === '.' || t.v === '[' || t.v === '?')) pendingEnv = 'name';
      else { caps.add('env-all'); pendingEnv = false; }
      if (pendingEnv === 'name') { pendingEnv = null; continue; }
    } else if (pendingEnv === null) { // the property being read
      if (t.t === 'id' || t.t === 'str') { if (SECRET_ENV.test(t.v)) caps.add('env-secret'); }
      pendingEnv = false;
    }

    if (t.t === 'str' || t.t === 'tpl') {
      const v = t.v;
      const imported = (b?.v === 'require' || b?.v === 'import') && b.t === 'id' && c?.v === '('
        || c?.t === 'id' && (c.v === 'from' || c.v === 'import');
      if (imported) {
        const m = v.replace(/^node:/, '').split('/')[0];
        if (NETWORK.has(m)) caps.add('network');
        else if (m === 'child_process') caps.add('exec');
        else if (m === 'vm') caps.add('dynamic-code');
        else if (m === 'fs') caps.add('files');
        else if (m === 'os') caps.add('host-info');
      }
      if (v.length > 7) {
        for (const m of v.matchAll(HOST)) hosts.add(m[1].toLowerCase());
        if (SECRET_PATH.test(v)) caps.add('secret-paths');
        if (WALLET.test(v)) caps.add('wallet');
      }
      if ((v === 'base64' || v === 'hex') && c?.v === ',') caps.add('decode');
      if (v.length > 1500 && !/\s/.test(v.slice(0, 1500)) && entropy(v.slice(0, 4000)) > 4.8) caps.add('packed-data');
      continue;
    }

    if (t.t === 'id') {
      if (t.v === 'env' && c?.v === '.' && b?.v === 'process') pendingEnv = true;
      else if (t.v === 'XMLHttpRequest' || t.v === 'WebSocket' || t.v === 'sendBeacon') caps.add('network');
      else if (t.v === 'Function' && c?.v === 'new') caps.add('dynamic-code');
      else if (t.v === 'ethereum' || t.v === 'solana') caps.add('wallet');
      if (/^_0x[0-9a-f]{3,}$/i.test(t.v)) hexNames++;
      continue;
    }

    if (t.t === 'p' && t.v === '(' && c?.t === 'id' && b?.v !== '.' && b?.v !== 'function') {
      if (c.v === 'eval') caps.add('dynamic-code');
      else if (c.v === 'fetch') caps.add('network');
      else if (c.v === 'atob') caps.add('decode');
    }
  }
  if (pendingEnv === true) caps.add('env-all');
  if (hexNames >= 10) caps.add('obfuscated');
  return { caps, hosts };
}

const HOOKS = ['preinstall', 'install', 'postinstall'];

/** Fingerprint of a whole package: Map<path, Buffer> plus its registry manifest. */
export function fingerprint(files, manifest) {
  const pkg = JSON.parse(files.get('package.json')?.toString('utf8').replace(/^\ufeff/, '') ?? '{}');
  const perFile = {};
  const caps = new Set();
  const hosts = new Set();
  let scriptBytes = 0;

  for (const [path, body] of files) {
    if (BINARY.test(path)) { perFile[path] = ['binary']; caps.add('binary'); continue; }
    if (!SCRIPT.test(path)) continue;
    scriptBytes += body.length;
    if (body.length > MAX_SCRIPT) { perFile[path] = ['too-large']; continue; }
    const r = scanSource(body.toString('utf8'));
    for (const x of r.caps) caps.add(x);
    for (const h of r.hosts) hosts.add(h);
    perFile[path] = [...r.caps].sort();
  }

  const hooks = {};
  for (const h of HOOKS) if (pkg.scripts?.[h]) hooks[h] = pkg.scripts[h];
  if (files.has('binding.gyp') && !hooks.install) hooks.install = 'node-gyp rebuild (implicit)';

  return {
    name: manifest?.name ?? pkg.name,
    version: manifest?.version ?? pkg.version,
    caps: [...caps].sort(),
    hosts: [...hosts].sort(),
    hooks,
    deps: { ...pkg.dependencies, ...pkg.optionalDependencies },
    files: perFile,
    scriptBytes,
    publisher: manifest?._npmUser?.name ?? null,
    provenance: Boolean(manifest?.dist?.attestations),
  };
}

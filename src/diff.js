// Compares two fingerprints of the same package and lists what is new.

const RISKY = new Set(['network', 'exec', 'env-all', 'env-secret', 'dynamic-code', 'decode',
  'secret-paths', 'wallet', 'obfuscated', 'packed-data', 'binary']);

export const LABELS = {
  'gain:network': 'can now use the network',
  'gain:exec': 'can now start other programs',
  'gain:env-all': 'now reads every environment variable at once',
  'gain:env-secret': 'now reads an environment variable that looks like a secret',
  'gain:dynamic-code': 'can now run code built at runtime',
  'gain:decode': 'now decodes hidden (base64 or hex) data',
  'gain:secret-paths': 'now mentions files that hold passwords or keys',
  'gain:wallet': 'now mentions crypto wallets',
  'gain:obfuscated': 'now contains obfuscated code',
  'gain:packed-data': 'now contains a large packed blob',
  'gain:binary': 'now ships a binary or shell script',
  'gain:files': 'can now use the file system',
  'gain:host-info': 'now reads details about the machine',
  'hook:added': 'now runs a script when it is installed',
  'hook:changed': 'changed the script it runs on install',
  'host:new': 'mentions a web address it never mentioned before',
  'dep:new': 'has a new dependency',
  'dep:new-young': 'has a new dependency that was first published under 30 days earlier',
  'dep:new-hook': 'has a new dependency that runs a script on install',
  'file:risky': 'has a new file that combines two or more sensitive abilities',
  'size:jump': 'has more than doubled its code (and by over 50 kB)',
  'publisher:changed': 'was published by a different account',
  'provenance:lost': 'lost its build provenance',
};

/**
 * @param depInfo optional map: new dependency -> { ageDays, hasHook }
 * @returns list of { id, detail }
 */
export function diff(prev, next, depInfo = {}) {
  const events = [];
  const add = (id, detail) => events.push({ id, detail });

  const where = (cap) => Object.entries(next.files).filter(([, c]) => c.includes(cap)).map(([f]) => f);
  for (const cap of next.caps) if (!prev.caps.includes(cap)) add(`gain:${cap}`, where(cap).slice(0, 3).join(', '));

  const added = Object.keys(next.hooks).filter((h) => !(h in prev.hooks));
  const changed = Object.keys(next.hooks).filter((h) => h in prev.hooks && prev.hooks[h] !== next.hooks[h]);
  if (added.length) add('hook:added', added.map((h) => `${h}: ${next.hooks[h]}`).join('; ').slice(0, 160));
  if (changed.length) add('hook:changed', changed.map((h) => `${h}: ${next.hooks[h]}`).join('; ').slice(0, 160));

  const hosts = next.hosts.filter((h) => !prev.hosts.includes(h));
  if (hosts.length) add('host:new', hosts.slice(0, 5).join(', '));

  const deps = Object.keys(next.deps).filter((d) => !(d in prev.deps));
  if (deps.length) add('dep:new', deps.slice(0, 5).join(', '));
  const young = deps.filter((d) => depInfo[d]?.ageDays < 30);
  if (young.length) add('dep:new-young', young.join(', '));
  const hooked = deps.filter((d) => depInfo[d]?.hasHook);
  if (hooked.length) add('dep:new-hook', hooked.join(', '));

  const risky = Object.entries(next.files)
    .filter(([f, c]) => !(f in prev.files) && c.filter((x) => RISKY.has(x)).length >= 2)
    .map(([f, c]) => `${f} (${c.filter((x) => RISKY.has(x)).join(' + ')})`);
  if (risky.length) add('file:risky', risky.slice(0, 3).join(', '));

  if (next.scriptBytes > 2 * prev.scriptBytes && next.scriptBytes - prev.scriptBytes > 50_000)
    add('size:jump', `${Math.round(prev.scriptBytes / 1024)} kB to ${Math.round(next.scriptBytes / 1024)} kB`);
  if (prev.publisher && next.publisher && prev.publisher !== next.publisher)
    add('publisher:changed', `${prev.publisher} to ${next.publisher}`);
  if (prev.provenance && !next.provenance) add('provenance:lost', '');
  return events;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readTarball } from '../src/tar.js';
import { fingerprint } from '../src/fingerprint.js';
import { diff } from '../src/diff.js';
import { train, bits, score, tail, kindOf } from '../src/model.js';
import { compare, isStable } from '../src/semver.js';
import { lockChanges } from '../src/index.js';

const files = (o) => new Map(Object.entries(o).map(([k, v]) => [k, Buffer.from(v)]));
const fp = (o) => fingerprint(files(o), { name: 'x', version: '1.0.0' });
const ids = (a, b, d) => diff(fp(a), fp(b), d).map((e) => e.id).sort();

test('reads archives made by the system tar, including very long names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pkgdrift-'));
  try {
    const long = `${'d'.repeat(90)}/${'e'.repeat(90)}`;
    mkdirSync(join(dir, 'package', long), { recursive: true });
    writeFileSync(join(dir, 'package', 'index.js'), 'hello');
    writeFileSync(join(dir, 'package', long, 'é.js'), 'x'.repeat(1000));
    for (const format of ['gnu', 'pax', 'ustar']) {
      execFileSync('tar', ['-czf', join(dir, 'a.tgz'), `--format=${format}`, '-C', dir, 'package']);
      const got = readTarball(readFileSync(join(dir, 'a.tgz')));
      assert.equal(got.get('index.js').toString(), 'hello', format);
      assert.equal(got.get(`${long}/é.js`).length, 1000, format);
    }
  } finally { rmSync(dir, { recursive: true }); }
});
test('refuses a decompression bomb', () => {
  assert.throws(() => readTarball(gzipSync(Buffer.alloc(320 * 1024 * 1024))));
});
test('an unchanged package has no findings', () => {
  const a = { 'package.json': '{"scripts":{"install":"x"}}', 'i.js': 'require("https")' };
  assert.deepEqual(ids(a, a), []);
});
test('an install script plus a risky new file is seen', () => {
  const got = ids({ 'package.json': '{}', 'i.js': '1' },
    { 'package.json': '{"scripts":{"preinstall":"node s.js"}}', 'i.js': '1', 's.js': 'require("child_process");({...process.env})' });
  assert.deepEqual(got, ['file:risky', 'gain:env-all', 'gain:exec', 'hook:added']);
});
test('new dependencies carry their own warning signs', () => {
  assert.deepEqual(ids({ 'package.json': '{}' }, { 'package.json': '{"dependencies":{"d":"1"}}' }, { d: { ageDays: 1, hasHook: true } }),
    ['dep:new', 'dep:new-hook', 'dep:new-young']);
});
test('rare events weigh more, and more so in small releases', () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ kind: i < 20 ? 'major' : 'routine', ids: i < 10 ? ['common'] : i === 50 ? ['rare'] : [] }));
  const m = train(rows);
  assert.ok(bits(m, 'rare', 'routine') > bits(m, 'common', 'major'));
  assert.ok(bits(m, 'common', 'routine') > bits(m, 'common', 'major'));
  assert.ok(Number.isFinite(bits(m, 'never', 'major')));
  assert.equal(score(m, ['rare', 'rare'], 'routine'), bits(m, 'rare', 'routine'));
});
test('tail share', () => {
  const m = { reference: [0, 0, 5, 10] };
  assert.equal(tail(m, 0), 1);
  assert.equal(tail(m, 5), 0.5);
  assert.equal(tail(m, 11), 0);
});
test('version order', () => {
  assert.deepEqual(['1.10.0', '1.2.0', '2.0.0-beta.2', '2.0.0', '2.0.0-beta.10'].sort(compare),
    ['1.2.0', '1.10.0', '2.0.0-beta.2', '2.0.0-beta.10', '2.0.0']);
  assert.equal(isStable('1.0.0-rc.1'), false);
  assert.equal(kindOf('4.9.0', '5.0.0'), 'major');
});
test('lockfile changes', () => {
  const lock = (o) => JSON.stringify({ packages: { '': {}, ...Object.fromEntries(Object.entries(o).map(([k, version]) => [`node_modules/${k}`, { version }])) } });
  assert.deepEqual(lockChanges(lock({ a: '1.0.0', '@s/b': '1.0.0', 'a/node_modules/c': '2.0.0' }), lock({ a: '1.0.1', '@s/b': '1.0.0', 'a/node_modules/c': '2.1.0', n: '1.0.0' })),
    { updates: [{ name: 'a', from: '1.0.0', to: '1.0.1' }, { name: 'c', from: '2.0.0', to: '2.1.0' }], added: [{ name: 'n', version: '1.0.0' }] });
});

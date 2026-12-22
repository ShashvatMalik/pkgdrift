import test from 'node:test';
import assert from 'node:assert/strict';
import { tokens } from '../src/lexer.js';
import { scanSource, entropy } from '../src/fingerprint.js';

const kinds = (s) => [...tokens(s)].map((t) => `${t.t}:${t.v}`);
const caps = (s) => [...scanSource(s).caps].sort();

test('comments and strings are not code', () => {
  assert.deepEqual(caps('// eval(x)\n/* require("https") */ const a = "eval(1)";'), []);
});
test('regex and division are told apart', () => {
  assert.deepEqual(kinds('a / b / c').filter((k) => k.startsWith('re')), []);
  assert.deepEqual(kinds('x = /ab[/]c/g').filter((k) => k.startsWith('re')), ['re:ab[/]c']);
  assert.deepEqual(kinds('if (x) /y"/.test(z)').filter((k) => k.startsWith('re')), ['re:y"']);
  assert.deepEqual(kinds('(a) / 2 / "s"').filter((k) => k.startsWith('str')), ['str:s']);
});
test('code inside a template literal is still seen', () => {
  assert.deepEqual(caps('`a ${ `b ${ eval(x) }` } c`'), ['dynamic-code']);
});
test('escaped names do not hide', () => {
  assert.deepEqual(caps(String.raw`\u0065val(x)`), ['dynamic-code']);
  assert.deepEqual(caps(String.raw`require("\x68ttps")`), ['network']);
});
test('all import styles', () => {
  for (const s of ['require("https")', 'import h from "node:https"', 'import "https"', 'import("https")', 'export * from "https"'])
    assert.deepEqual(caps(s), ['network'], s);
});
test('reading one variable differs from reading all', () => {
  assert.deepEqual(caps('process.env.NODE_ENV'), []);
  assert.deepEqual(caps('process.env.NPM_TOKEN'), ['env-secret']);
  assert.deepEqual(caps('process.env["AWS_SECRET"]'), ['env-secret']);
  assert.deepEqual(caps('send({ ...process.env })'), ['env-all']);
  assert.deepEqual(caps('x = process.env'), ['env-all']);
});
test('a method called fetch or eval is not the global one', () => {
  assert.deepEqual(caps('cache.fetch(k); model.eval(); function fetch(a) {}'), []);
});
test('broken input does not hang', () => {
  for (const s of ['`${', '"abc', '/*', 'a = /[', '}}}', '\\']) kinds(s);
});
test('entropy', () => {
  assert.equal(entropy('aaaa'), 0);
  assert.equal(entropy('abcd'), 2);
});

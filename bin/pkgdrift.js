#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { checkUpdate, lockChanges, modelInfo } from '../src/index.js';

const HELP = `pkgdrift: flags npm updates whose behaviour changed in a way ordinary updates rarely do.

  pkgdrift check <package> [from] [to]   compare two versions (default: the last two releases)
  pkgdrift lock                          check what changed in package-lock.json since the last commit
  pkgdrift lock <old.json> <new.json>    compare two lockfiles

  --json   machine-readable output

Exit code 1 means at least one update was flagged. A flag means "read this one before you
install it", not "this is malware". Packages are downloaded and read, never installed or run.`;

const json = process.argv.includes('--json');
const [cmd, ...args] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
// Text from a package must not be able to send control codes to the terminal.
const safe = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f]/g, '?');

function print(r) {
  const mark = r.flagged ? paint('31;1', 'REVIEW') : paint('32', 'ok');
  console.log(`${mark}  ${safe(r.name)} ${r.from} -> ${r.to}  ${r.score} bits`
    + (r.flagged ? `, stranger than ${(100 * (1 - r.rarity)).toFixed(1)}% of ordinary updates` : ''));
  if (r.flagged || cmd === 'check') for (const f of r.findings)
    console.log(`        ${String(f.bits).padStart(4)}  ${f.label}${f.detail ? paint('2', `  (${safe(f.detail)})`) : ''}`);
}

async function main() {
  if (cmd === 'check' && args[0]) {
    const r = await checkUpdate(...args);
    json ? console.log(JSON.stringify(r, null, 2)) : print(r);
    return r.flagged ? 1 : 0;
  }
  if (cmd === 'lock' && (args.length === 0 || args.length === 2)) {
    const [before, after] = args.length
      ? args.map((f) => readFileSync(f, 'utf8'))
      : [execFileSync('git', ['show', 'HEAD:./package-lock.json'], { encoding: 'utf8', maxBuffer: 1 << 28 }), readFileSync('package-lock.json', 'utf8')];
    const { updates, added } = lockChanges(before, after);
    const results = [], errors = [];
    const queue = [...updates];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let u; (u = queue.shift()); ) {
        try { results.push(await checkUpdate(u.name, u.from, u.to)); } catch (e) { errors.push(`${u.name}: ${e.message}`); }
      }
    }));
    results.sort((a, b) => b.score - a.score);
    if (json) console.log(JSON.stringify({ results, added, errors }, null, 2));
    else {
      results.forEach(print);
      if (added.length) console.log(`\n${added.length} new packages have no earlier version to compare with: ${added.slice(0, 8).map((a) => safe(a.name)).join(', ')}${added.length > 8 ? ', ...' : ''}`);
      errors.forEach((e) => console.error(`could not check ${safe(e)}`));
      console.log(`\n${results.filter((r) => r.flagged).length} of ${results.length} updates need a look. Baseline: ${modelInfo.updates} real updates of ${modelInfo.packages} popular packages.`);
    }
    // An update that could not be checked must not pass silently.
    return errors.length ? 2 : results.some((r) => r.flagged) ? 1 : 0;
  }
  console.log(HELP);
  return cmd ? 2 : 0;
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error(`pkgdrift: ${safe(e.message)}`); process.exitCode = 2; });

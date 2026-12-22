# pkgdrift

Flags npm updates whose behaviour changed in a way ordinary updates rarely do.

When an attacker takes over a popular package, the next release suddenly does things the package never did before: it runs a script on install, reads your tokens, or opens a network connection. pkgdrift downloads the old and new version, works out what each one is *able* to do, and scores the difference against 2,251 real updates of 286 popular packages.

It has no dependencies, and it never installs or runs the packages it checks.

```
$ node bin/pkgdrift.js check xml2js 0.6.0 0.6.1
REVIEW  xml2js 0.6.0 -> 0.6.1  63.2 bits, stranger than 99.9% of ordinary updates
         9.4  can now start other programs  (lib/xml2js.bc.js)
         9.4  can now use the file system  (lib/xml2js.bc.js)
         8.4  can now run code built at runtime  (lib/xml2js.bc.js)
         ...
```

That release is a real one. It looks like a 3.3 MB build file was published by accident, not like an attack. A flag means "read this one before you install it".

## Use

Needs Node 20 or newer. To try it without downloading anything first:

```
npx github:ShashvatMalik/pkgdrift check axios
```

Or clone this repository and run:

```
node bin/pkgdrift.js check axios             # the last two releases
node bin/pkgdrift.js check axios 1.6.0 1.8.0
node bin/pkgdrift.js lock                    # what changed in package-lock.json since the last commit
node bin/pkgdrift.js lock old.json new.json --json
```

Exit code 0 means nothing was flagged, 1 means something was, and 2 means a check could not be completed.

## How it works

1. **Download** both versions from the registry, verify their hashes and unpack them in memory.
2. **Read the code.** A small JavaScript lexer separates code from comments, strings and regular expressions, then a scanner records abilities: network, starting programs, reading all environment variables, decoding hidden data, running code built at runtime, and so on.
3. **Compare** the two versions. Only new abilities count, so a package that always used the network is not penalised for it. For new dependencies it also checks their age and whether they run a script on install.
4. **Score.** Each change is worth `-log2(p)` bits, where `p` is how often it happens in ordinary updates. Rates are estimated separately for major and other releases, because a patch that gains abilities is stranger than a rewrite that does. The total is ranked against ordinary updates, and the top 1% is flagged.

## Results

Five-fold cross-validation, split by package, so each package is scored by a model that never saw it.

| | pkgdrift | flag any change | flag install scripts only |
|---|---|---|---|
| Ordinary updates wrongly flagged | 1.0% | 16.2% | 0.2% |
| Install-script worm | 100% | 100% | 100% |
| New malicious dependency | 100% | 100% | 100% |
| Hidden wallet code | 100% | 100% | 0% |
| Token theft in readable code | 97.9% | 100% | 0% |
| Packed code run at runtime | 73.9% | 94.8% | 0% |
| One plain network call | 46.3% | 100% | 0% |

None of the 2,251 ordinary updates added an install script where there was none before.

**Read these numbers carefully.** The attacks are simulated: harmless stand-ins for published attack patterns, added to 287 real packages. npm deletes real malicious releases, so they were not tested. The false alarm rate is 1% by design, because that is where the threshold is set. Splitting major from other releases was added after looking at a first round of results, so the catch rates may be slightly optimistic. The ordinary updates are assumed to be clean.

## Limits

- An attacker who knows the tool can avoid it, for example by building the word `https` at runtime, or by targeting a package that already has every ability.
- It reads JavaScript only. Compiled files are noticed but not analysed.
- Brand-new packages have no earlier version, so `lock` lists them without a score.
- The baseline covers popular packages. Small or unusual ones may behave differently.

## Repeat the experiment

```
node bench/collect.js  > data/updates.jsonl     # about 2 minutes, downloads about 2,500 package versions
node bench/simulate.js > data/simulated.jsonl
node bench/evaluate.js -v
node --test
```

MIT licence.

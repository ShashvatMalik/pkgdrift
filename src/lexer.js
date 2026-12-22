// A small JavaScript lexer. It does not build a syntax tree. It only separates code from
// comments, strings, templates and regular expressions, which is what a scanner needs to avoid
// being fooled by the word "eval" in a comment or a URL in a licence header.

const ID_START = /[\p{ID_Start}$_]/u;
const ID_PART = /[\p{ID_Continue}$\u200c\u200d]/u;
const isIdStart = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 36 || c === 95;
const isIdPart = (c) => isIdStart(c) || (c >= 48 && c <= 57);

// After one of these words a "/" starts a regular expression, not a division.
const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'throw', 'case', 'do', 'else', 'yield', 'await']);

const SIMPLE = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

function unescape(raw) {
  if (!raw.includes('\\')) return raw;
  return raw.replace(/\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|(\r\n|[\s\S]))/g,
    (_, x, brace, u, other) => {
      if (x || u) return String.fromCharCode(parseInt(x || u, 16));
      if (brace) { const p = parseInt(brace, 16); return p <= 0x10ffff ? String.fromCodePoint(p) : ''; }
      if (other === '\n' || other === '\r\n') return '';
      return SIMPLE[other] ?? other;
    });
}

/** Token kinds: id, str, tpl (one literal chunk of a template), num, re, p (punctuator). */
export function* tokens(src) {
  const n = src.length;
  let i = src.startsWith('#!') ? Math.max(src.indexOf('\n'), 0) : 0;
  let prev = null;         // last significant token, decides regex versus division
  const braces = [];       // true where "}" returns us to a template literal
  const parens = [];       // true where "(" followed if / while / for / with
  let closedControl = false;

  const emit = (t, v) => { prev = { t, v }; return prev; };

  const template = function* (start) {
    let j = start;
    while (j < n) {
      const c = src[j];
      if (c === '\\') { j += 2; continue; }
      if (c === '`') { i = j + 1; yield emit('tpl', unescape(src.slice(start, j))); return; }
      if (c === '$' && src[j + 1] === '{') {
        i = j + 2;
        yield emit('tpl', unescape(src.slice(start, j)));
        braces.push(true);
        prev = { t: 'p', v: '{' };
        return;
      }
      j++;
    }
    i = n;
  };

  while (i < n) {
    const c = src.charCodeAt(i);
    if (c <= 32 || c === 0xa0 || c === 0xfeff || c === 0x2028 || c === 0x2029) { i++; continue; }

    if (c === 47) { // "/"
      const d = src.charCodeAt(i + 1);
      if (d === 47) { while (i < n && src.charCodeAt(i) !== 10) i++; continue; }
      if (d === 42) { const e = src.indexOf('*/', i + 2); i = e === -1 ? n : e + 2; continue; }
      const operand = prev && (prev.t === 'num' || prev.t === 'str' || prev.t === 'tpl' || prev.t === 're'
        || (prev.t === 'id' && !REGEX_AFTER.has(prev.v))
        || (prev.t === 'p' && (prev.v === ']' || prev.v === '}' || (prev.v === ')' && !closedControl))));
      if (!operand) {
        let j = i + 1, inClass = false, ok = false;
        for (; j < n; j++) {
          const r = src[j];
          if (r === '\\') { j++; continue; }
          if (r === '\n') break;
          if (r === '[') inClass = true;
          else if (r === ']') inClass = false;
          else if (r === '/' && !inClass) { ok = true; break; }
        }
        if (ok) {
          const body = src.slice(i + 1, j);
          i = j + 1;
          while (i < n && isIdPart(src.charCodeAt(i))) i++;
          yield emit('re', body);
          continue;
        }
      }
      i++;
      yield emit('p', '/');
      continue;
    }

    if (c === 34 || c === 39) {
      let j = i + 1;
      while (j < n) {
        const q = src.charCodeAt(j);
        if (q === 92) { j += src.charCodeAt(j + 1) === 13 && src.charCodeAt(j + 2) === 10 ? 3 : 2; continue; }
        if (q === c || q === 10) break;
        j++;
      }
      const v = unescape(src.slice(i + 1, j));
      i = j + 1;
      yield emit('str', v);
      continue;
    }

    if (c === 96) { yield* template(i + 1); continue; }

    if (isIdStart(c) || c === 35 || c === 92 || (c > 127 && ID_START.test(src[i]))) {
      let j = i + 1;
      while (j < n) {
        const q = src.charCodeAt(j);
        if (isIdPart(q) || q === 92 || (q > 127 && ID_PART.test(src[j]))) { j++; continue; }
        break;
      }
      const raw = src.slice(i, j);
      i = j;
      // Identifiers may legally hide behind unicode escapes, e.g. \u0065val.
      yield emit('id', raw.includes('\\') ? unescape(raw) : raw);
      continue;
    }

    if ((c >= 48 && c <= 57) || (c === 46 && src.charCodeAt(i + 1) >= 48 && src.charCodeAt(i + 1) <= 57)) {
      let j = i + 1;
      while (j < n && /[0-9a-zA-Z_.]/.test(src[j])) j++;
      const v = src.slice(i, j);
      i = j;
      yield emit('num', v);
      continue;
    }

    const ch = src[i];
    if (ch === '}' && braces.pop()) { yield* template(i + 1); continue; }
    if (ch === '{') braces.push(false);
    if (ch === '(') parens.push(prev?.t === 'id' && /^(if|while|for|with)$/.test(prev.v));
    if (ch === ')') closedControl = parens.pop() === true;
    i++;
    yield emit('p', ch);
  }
}

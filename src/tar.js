// Minimal .tgz reader, so that a supply-chain tool has no dependencies of its own.
import { gunzipSync } from 'node:zlib';

const BLOCK = 512;
const MAX_UNPACKED = 300 * 1024 * 1024; // refuse decompression bombs

const text = (buf, start, len) => {
  const slice = buf.subarray(start, start + len);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? len : end).toString('utf8');
};

function size(buf, start) {
  // Large sizes use base-256 with the top bit set; everything else is octal text.
  if (buf[start] & 0x80) {
    let n = buf[start] & 0x7f;
    for (let i = 1; i < 12; i++) n = n * 256 + buf[start + i];
    return n;
  }
  return parseInt(text(buf, start, 12).trim() || '0', 8);
}

function paxRecords(body) {
  // Each record is "<length> <key>=<value>\n", where length counts the whole record in bytes.
  const out = {};
  let i = 0;
  while (i < body.length) {
    const space = body.indexOf(32, i);
    if (space === -1) break;
    const len = parseInt(body.subarray(i, space).toString('latin1'), 10);
    if (!(len > 0)) break;
    const record = body.subarray(space + 1, i + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

/** Returns Map<path, Buffer> of regular files, with npm's leading "package/" folder removed. */
export function readTarball(tgz) {
  const buf = gunzipSync(tgz, { maxOutputLength: MAX_UNPACKED });
  const files = new Map();
  let longName = null;
  let pax = {};
  for (let off = 0; off + BLOCK <= buf.length; ) {
    if (buf[off] === 0) { off += BLOCK; continue; }
    const len = size(buf, off + 124);
    if (!Number.isFinite(len) || len < 0) throw new Error('Corrupt tar header');
    const type = String.fromCharCode(buf[off + 156] || 48);
    const body = buf.subarray(off + BLOCK, off + BLOCK + len);
    const prefix = text(buf, off + 257, 6).startsWith('ustar') ? text(buf, off + 345, 155) : '';
    const shortName = (prefix ? `${prefix}/` : '') + text(buf, off, 100);
    off += BLOCK + Math.ceil(len / BLOCK) * BLOCK;

    if (type === 'x') { pax = paxRecords(body); continue; }
    if (type === 'L') { longName = text(body, 0, body.length); continue; }
    if (type === 'g') continue;

    const name = pax.path ?? longName ?? shortName;
    longName = null;
    pax = {};
    if (type !== '0' && type !== '7') continue;
    files.set(name.replace(/^\.\//, '').replace(/^[^/]+\//, ''), Buffer.from(body));
  }
  return files;
}

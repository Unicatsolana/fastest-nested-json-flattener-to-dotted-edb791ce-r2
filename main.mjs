import { readdirSync, readFileSync, openSync, writeSync, closeSync } from 'node:fs';

// main.mjs — nested JSON array in, dotted-column CSV out (see README.md).
// One scanner pass over the input text, no JSON.parse and no object graph:
// numbers are copied verbatim (the input already writes them as
// JSON.stringify would), plain strings are sliced out (a raw JSON string
// can hold a comma but never a quote, LF or CR, so CSV quoting for them is
// one comma check), escaped strings are decoded with CSV quote-doubling
// fused into the decode, and arrays are copied as their own text less the
// whitespace between tokens (which is their JSON.stringify text).
// Each distinct key path is cached in a tree keyed by single keys, so a
// dotted column name is built and hashed once per distinct path, not once
// per row; a dotted key and the same nested path merge into one column
// through the name registry on first sight of each path. Cells are kept in
// two flat arrays (column index, finished cell text) with per-row start
// offsets. Emit joins a reusable row array for dense rows and builds
// sparse rows from sorted positions and cached comma runs.
const QRE2 = /[,\n\r]/;
const FLUSH_AT = 262144;

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const file = readdirSync(inDir)[0];
const text = readFileSync(inDir + '/' + file, 'utf8');
const n = text.length;
let i = 0;

const names = [];
const colIdx = Object.create(null);
const idxArr = [];
const cellArr = [];
const starts = [0];
let nc = 0;
const root = { prefix: '', idx: -1, kids: Object.create(null) };

function skipWs() {
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9) i++;
    else break;
  }
}

// i is at the opening quote and the first closing-quote candidate at
// firstEnd has a backslash before it. Find the real end (a quote preceded
// by an odd run of backslashes is escaped) and return the raw content.
function rawContent(firstEnd) {
  let end = firstEnd;
  while (true) {
    let bs = 0, k = end - 1;
    while (text.charCodeAt(k) === 92) { bs++; k--; }
    if ((bs & 1) === 0) break;
    end = text.indexOf('"', end + 1);
  }
  const raw = text.slice(i + 1, end);
  i = end + 1;
  return raw;
}

function decodePlain(raw) {
  let j = 0, seg = 0, out = '';
  while (true) {
    const b = raw.indexOf('\\', j);
    if (b < 0) { out += raw.slice(seg); return out; }
    out += raw.slice(seg, b);
    const e = raw.charCodeAt(b + 1);
    if (e === 117) { out += String.fromCharCode(parseInt(raw.substr(b + 2, 4), 16)); j = b + 6; }
    else {
      out += e === 110 ? '\n' : e === 116 ? '\t' : e === 114 ? '\r' : e === 98 ? '\b' : e === 102 ? '\f' : raw[b + 1];
      j = b + 2;
    }
    seg = j;
  }
}

// Decode an escaped string straight into its CSV field: inner quotes are
// doubled as they are decoded, and the need to quote is tracked on the way.
function decodeCell(raw) {
  let j = 0, seg = 0, out = '', needQ = false;
  while (true) {
    const b = raw.indexOf('\\', j);
    if (b < 0) {
      const s = raw.slice(seg);
      if (!needQ && s.includes(',')) needQ = true;
      out += s;
      break;
    }
    const s = raw.slice(seg, b);
    if (!needQ && s.includes(',')) needQ = true;
    out += s;
    const e = raw.charCodeAt(b + 1);
    if (e === 117) {
      const ch = String.fromCharCode(parseInt(raw.substr(b + 2, 4), 16));
      if (ch === '"') { out += '""'; needQ = true; }
      else { if (ch === ',' || ch === '\n' || ch === '\r') needQ = true; out += ch; }
      j = b + 6;
    } else if (e === 34) { out += '""'; needQ = true; j = b + 2; }
    else {
      out += e === 110 ? '\n' : e === 116 ? '\t' : e === 114 ? '\r' : e === 98 ? '\b' : e === 102 ? '\f' : raw[b + 1];
      if (e === 110 || e === 114) needQ = true;
      j = b + 2;
    }
    seg = j;
  }
  return needQ ? '"' + out + '"' : out;
}

function parseObject(node) {
  i++; // {
  if (text.charCodeAt(i) <= 32) skipWs();
  if (text.charCodeAt(i) === 125) { i++; return; }
  while (true) {
    const ks = i + 1;
    const ke = text.indexOf('"', ks);
    let k = text.slice(ks, ke);
    if (k.includes('\\')) k = decodePlain(rawContent(ke));
    else i = ke + 1;
    let kid = node.kids[k];
    if (kid === undefined) {
      // Build the dotted name once; prefix reuses it instead of
      // concatenating node.prefix + k a second time per new path.
      const name = node.prefix + k;
      kid = { name, prefix: name + '.', idx: -1, kids: Object.create(null) };
      node.kids[k] = kid;
    }
    if (text.charCodeAt(i) <= 32) skipWs();
    i++; // colon
    if (text.charCodeAt(i) <= 32) skipWs();
    const c = text.charCodeAt(i);
    if (c === 123) {
      parseObject(kid);
    } else {
      let cell;
      if (c === 34) {
        const s0 = i + 1;
        const e0 = text.indexOf('"', s0);
        const s = text.slice(s0, e0);
        if (!s.includes('\\')) { i = e0 + 1; cell = s.includes(',') ? '"' + s + '"' : s; }
        else cell = decodeCell(rawContent(e0));
      } else if (c === 91) {
        // Array: copy its text less whitespace between tokens. Track
        // whether the finished text holds a comma or a quote (a literal
        // LF or CR cannot appear in JSON text), which decides quoting.
        const start = i;
        let depth = 0, inStr = false, esc = false, hasWs = false, needQ = false, hasQ = false, j = i;
        while (j < n) {
          const d = text.charCodeAt(j);
          if (inStr) {
            if (esc) esc = false;
            else if (d === 92) esc = true;
            else if (d === 34) inStr = false;
          } else if (d === 34) { inStr = true; needQ = true; hasQ = true; }
          else if (d === 91 || d === 123) depth++;
          else if (d === 93 || d === 125) { depth--; if (depth === 0) { j++; break; } }
          else if (d === 44) needQ = true;
          else if (d === 32 || d === 10 || d === 13 || d === 9) hasWs = true;
          j++;
        }
        i = j;
        let s;
        if (!hasWs) {
          s = text.slice(start, j);
        } else {
          s = '';
          let seg = start;
          inStr = false; esc = false;
          for (let m = start; m < j; m++) {
            const d = text.charCodeAt(m);
            if (inStr) {
              if (esc) esc = false;
              else if (d === 92) esc = true;
              else if (d === 34) inStr = false;
            } else if (d === 34) inStr = true;
            else if (d === 32 || d === 10 || d === 13 || d === 9) { s += text.slice(seg, m); seg = m + 1; }
          }
          s += text.slice(seg, j);
        }
        cell = !needQ ? s : hasQ ? '"' + s.replaceAll('"', '""') + '"' : '"' + s + '"';
      } else if (c === 116) { cell = 'true'; i += 4; }
      else if (c === 102) { cell = 'false'; i += 5; }
      else if (c === 110) { cell = ''; i += 4; }
      else {
        const s = i;
        while (i < n) {
          const d = text.charCodeAt(i);
          if ((d >= 48 && d <= 57) || d === 45 || d === 43 || d === 46 || d === 101 || d === 69) i++;
          else break;
        }
        // Input numbers are already in JSON.stringify form; -0 is the one
        // form that would differ, so normalize it if it ever appears.
        cell = i - s === 2 && text.charCodeAt(s) === 45 && text.charCodeAt(s + 1) === 48
          ? '0'
          : text.slice(s, i);
      }
      let idx = kid.idx;
      if (idx < 0) {
        idx = colIdx[kid.name];
        if (idx === undefined) { idx = names.length; colIdx[kid.name] = idx; names.push(kid.name); }
        kid.idx = idx;
      }
      idxArr[nc] = idx;
      cellArr[nc] = cell;
      nc++;
    }
    if (text.charCodeAt(i) <= 32) skipWs();
    const d = text.charCodeAt(i);
    i++;
    if (d === 125) return;
    if (text.charCodeAt(i) <= 32) skipWs();
  }
}

if (text.charCodeAt(i) <= 32) skipWs();
i++; // [
if (text.charCodeAt(i) <= 32) skipWs();
if (text.charCodeAt(i) === 93) {
  i++;
} else {
  while (true) {
    parseObject(root);
    starts.push(nc);
    if (text.charCodeAt(i) <= 32) skipWs();
    const d = text.charCodeAt(i);
    i++;
    if (d === 93) break;
    if (text.charCodeAt(i) <= 32) skipWs();
  }
}

const sorted = names.slice().sort();
const posOf = new Int32Array(names.length);
for (let p = 0; p < sorted.length; p++) posOf[colIdx[sorted[p]]] = p;
const ncols = sorted.length;

function quote(s) {
  return s.includes('"')
    ? '"' + s.replaceAll('"', '""') + '"'
    : QRE2.test(s) ? '"' + s + '"' : s;
}

const commas = [''];
for (let g = 1; g <= ncols; g++) commas.push(commas[g - 1] + ',');
const cells = new Array(ncols).fill('');
const fd = openSync(outDir + '/' + file.replace(/\.in$/, '.out'), 'w');
let buf = sorted.map(quote).join(',') + '\n';
let dirty = false;
let packed = new Float64Array(1024);
const rows = starts.length - 1;
for (let r = 0; r < rows; r++) {
  const s = starts[r], e = starts[r + 1], cnt = e - s;
  if (cnt * 6 < ncols && cnt < 1048576) {
    // Sparse row: sort packed (position, cell) pairs natively and fill the
    // gaps with cached comma runs instead of joining mostly-empty cells.
    if (dirty) {
      const ps = starts[r - 1];
      for (let j = ps; j < s; j++) cells[posOf[idxArr[j]]] = '';
      dirty = false;
    }
    if (packed.length < cnt) packed = new Float64Array(cnt * 2);
    for (let j = 0; j < cnt; j++) packed[j] = posOf[idxArr[s + j]] * 1048576 + j;
    const sub = packed.subarray(0, cnt);
    sub.sort();
    let line = '', prev = -1;
    for (let j = 0; j < cnt; j++) {
      const p = sub[j];
      const pos = (p / 1048576) | 0;
      line += commas[prev < 0 ? pos : pos - prev] + cellArr[s + (p - pos * 1048576)];
      prev = pos;
    }
    line += commas[prev < 0 ? (ncols > 0 ? ncols - 1 : 0) : ncols - 1 - prev] + '\n';
    buf += line;
  } else {
    if (dirty && cnt < ncols) {
      const ps = starts[r - 1];
      for (let j = ps; j < s; j++) cells[posOf[idxArr[j]]] = '';
    }
    dirty = false;
    for (let j = s; j < e; j++) cells[posOf[idxArr[j]]] = cellArr[j];
    buf += cells.join(',') + '\n';
    if (cnt < ncols) {
      for (let j = s; j < e; j++) cells[posOf[idxArr[j]]] = '';
    } else dirty = true;
  }
  if (buf.length > FLUSH_AT) { writeSync(fd, buf); buf = ''; }
}
if (buf) writeSync(fd, buf);
closeSync(fd);

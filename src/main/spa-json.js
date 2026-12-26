'use strict';
/*
 * Format-preserving parser and editor for PipeWire's SPA-JSON config syntax.
 *
 * SPA-JSON is a relaxed JSON:
 *   - the top level is an implicit object (no braces)
 *   - keys may be unquoted, `=` or `:` between key and value is optional
 *   - commas are optional, `#` starts a comment that runs to the end of the line
 *   - values may be bare words (`true`, `48000`, `alsa_output.*`), but only printable ASCII
 *     without `:`, `=`, `#` or `\`; anything else needs quotes
 *
 * It accepts and rejects what PipeWire's own parser does (spa/utils/json-core.h), so a file that
 * looks fine here isn't refused by PipeWire.
 *
 * The parser keeps source offsets for every node, so edits only touch the exact text that
 * changes. Everything else (comments, alignment, blank lines) is left byte-for-byte intact.
 */

class SpaJsonError extends Error {
  constructor(message, src, pos) {
    const { line, col } = lineCol(src, pos);
    super(`${message} (line ${line}, column ${col})`);
    this.name = 'SpaJsonError';
    this.line = line;
    this.col = col;
    this.pos = pos;
    this.reason = message;
  }
}

function lineCol(src, pos) {
  let line = 1;
  let last = -1;
  for (let i = 0; i < pos && i < src.length; i++) {
    if (src.charCodeAt(i) === 10) { line++; last = i; }
  }
  return { line, col: pos - last };
}

const WS = new Set([' ', '\t', '\r', '\n', ',']);
// What ends an unquoted word, for keys and values alike.
const BARE_END = new Set([' ', '\t', '\r', '\n', ',', ':', '=', '}', ']', '"', '#']);
const ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/', u: 'u' };

function parse(src) {
  let i = 0;
  const n = src.length;

  function skip() {
    while (i < n) {
      const c = src[i];
      if (WS.has(c)) { i++; continue; }
      if (c === '#') {
        while (i < n && src[i] !== '\n') i++;
        continue;
      }
      break;
    }
  }

  function parseString() {
    const start = i;
    i++; // opening quote
    let out = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        const e = src[i + 1];
        if (e === undefined) break;
        if (!Object.prototype.hasOwnProperty.call(ESCAPES, e)) {
          throw new SpaJsonError(`Invalid escape '\\${e}' (for a backslash, write '\\\\')`, src, i);
        }
        if (e === 'u') {
          const hex = src.slice(i + 2, i + 6);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 6;
            continue;
          }
        }
        out += ESCAPES[e];
        i += 2;
        continue;
      }
      if (c === '"') {
        i++;
        return { type: 'string', start, end: i, value: out };
      }
      if (c === '\n' || c === '\r') break;
      if (c < ' ') throw new SpaJsonError('Tabs and control characters are not allowed in quotes (write \\t for a tab)', src, i);
      out += c;
      i++;
    }
    throw new SpaJsonError('Unterminated string', src, start);
  }

  function parseBare() {
    const start = i;
    while (i < n && !BARE_END.has(src[i])) {
      const c = src[i];
      if (c === '{' || c === '[') throw new SpaJsonError(`Missing space or '=' before '${c}'`, src, i);
      if (c === '\\' || c < ' ' || c > '~') {
        throw new SpaJsonError(`'${String.fromCodePoint(src.codePointAt(i))}' is only allowed inside quotes`, src, i);
      }
      i++;
    }
    if (i === start) throw new SpaJsonError(`Unexpected character '${src[i]}'`, src, i);
    return { type: 'bare', start, end: i, raw: src.slice(start, i) };
  }

  function parseKey() {
    if (src[i] === '"') {
      const s = parseString();
      return { key: s.value, keyStart: s.start, keyEnd: s.end };
    }
    const b = parseBare();
    return { key: b.raw, keyStart: b.start, keyEnd: b.end };
  }

  function parseObjectBody(node, closing) {
    for (;;) {
      skip();
      if (i >= n) {
        if (closing) throw new SpaJsonError("Missing closing '}'", src, node.start);
        node.close = n;
        node.end = n;
        return node;
      }
      const c = src[i];
      if (c === '}') {
        if (!closing) throw new SpaJsonError("Unexpected '}'", src, i);
        node.close = i;
        i++;
        node.end = i;
        return node;
      }
      if (c === ']') throw new SpaJsonError("Unexpected ']'", src, i);
      if (c === '{' || c === '[') throw new SpaJsonError(`Expected a key but found '${c}'`, src, i);
      const k = parseKey();
      // separator
      for (skip(); src[i] === '=' || src[i] === ':'; skip()) i++;
      if (i >= n || src[i] === '}') {
        throw new SpaJsonError(`Missing value for key '${k.key}'`, src, k.keyStart);
      }
      const value = parseValue();
      node.entries.push({ key: k.key, keyStart: k.keyStart, keyEnd: k.keyEnd, value });
    }
  }

  function parseArray() {
    const node = { type: 'array', start: i, open: i, items: [] };
    i++;
    for (;;) {
      skip();
      if (i >= n) throw new SpaJsonError("Missing closing ']'", src, node.start);
      if (src[i] === ']') {
        node.close = i;
        i++;
        node.end = i;
        return node;
      }
      if (src[i] === '}') throw new SpaJsonError("Unexpected '}' inside list", src, i);
      if (src[i] === '=' || src[i] === ':') throw new SpaJsonError(`Unexpected '${src[i]}' inside list`, src, i);
      node.items.push(parseValue());
    }
  }

  function parseValue() {
    const c = src[i];
    if (c === '{') {
      const node = { type: 'object', start: i, open: i, entries: [] };
      i++;
      return parseObjectBody(node, true);
    }
    if (c === '[') return parseArray();
    if (c === '"') return parseString();
    const b = parseBare();
    if (src[i] === ':' || src[i] === '=') {
      throw new SpaJsonError(`A value containing '${src[i]}' needs quotes`, src, b.start);
    }
    return b;
  }

  skip();
  let root;
  if (src[i] === '{') {
    // Some files wrap the whole config in braces.
    const start = i;
    root = { type: 'object', start, open: i, entries: [], explicitRoot: true };
    i++;
    parseObjectBody(root, true);
    skip();
    if (i < n) throw new SpaJsonError('Unexpected content after closing brace', src, i);
  } else {
    root = { type: 'object', start: 0, open: -1, entries: [], implicit: true };
    parseObjectBody(root, false);
  }
  return root;
}

function bareToJS(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(raw)) return Number(raw);
  if (/^-?0x[0-9a-fA-F]+$/.test(raw)) return parseInt(raw, 16);
  return raw;
}

function toJS(node) {
  switch (node.type) {
    case 'object': {
      const o = {};
      for (const e of node.entries) o[e.key] = toJS(e.value);
      return o;
    }
    case 'array': return node.items.map(toJS);
    case 'string': return node.value;
    case 'bare': return bareToJS(node.raw);
    default: return undefined;
  }
}

function parseToJS(src) {
  return toJS(parse(src));
}

/* ---------- lookup ---------- */

function lastEntry(obj, key) {
  for (let k = obj.entries.length - 1; k >= 0; k--) {
    if (obj.entries[k].key === key) return obj.entries[k];
  }
  return null;
}

/** Returns the last (winning) entry at `path`, or null. */
function findEntry(root, path) {
  let obj = root;
  for (let p = 0; p < path.length; p++) {
    const e = lastEntry(obj, path[p]);
    if (!e) return null;
    if (p === path.length - 1) return e;
    if (e.value.type !== 'object') return null;
    obj = e.value;
  }
  return null;
}

function getValue(src, path) {
  const e = findEntry(parse(src), path);
  return e ? toJS(e.value) : undefined;
}

/* ---------- serialization ---------- */

const SAFE_BARE = /^[A-Za-z0-9_.\-/+*~@]+$/;

function serializeKey(k) {
  return SAFE_BARE.test(k) && !/^[~]/.test(k) ? k : JSON.stringify(k);
}

function serialize(value, indent = '', step = '    ') {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'string') {
    if (SAFE_BARE.test(value) && bareToJS(value) === value) return value;
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[ ]';
    const scalar = value.every((v) => v === null || typeof v !== 'object');
    if (scalar) return `[ ${value.map((v) => serialize(v)).join(' ')} ]`;
    const inner = indent + step;
    return `[\n${value.map((v) => inner + serialize(v, inner, step)).join('\n')}\n${indent}]`;
  }
  const keys = Object.keys(value);
  if (keys.length === 0) return '{ }';
  const inner = indent + step;
  return `{\n${keys.map((k) => `${inner}${serializeKey(k)} = ${serialize(value[k], inner, step)}`).join('\n')}\n${indent}}`;
}

/* ---------- text helpers ---------- */

function lineStart(src, pos) {
  const i = src.lastIndexOf('\n', pos - 1);
  return i + 1;
}
function lineEnd(src, pos) {
  const i = src.indexOf('\n', pos);
  return i === -1 ? src.length : i;
}
/** Indentation of the line containing pos, if only whitespace precedes pos on that line. */
function indentBefore(src, pos) {
  const ls = lineStart(src, pos);
  const pre = src.slice(ls, pos);
  return /^[ \t]*$/.test(pre) ? pre : null;
}
function lineIndent(src, pos) {
  const ls = lineStart(src, pos);
  return /^[ \t]*/.exec(src.slice(ls))[0];
}
function detectStep(src) {
  // Guess the indentation unit used by the file.
  const m = /\n( +|\t+)\S/.exec(src);
  if (!m) return '    ';
  if (m[1][0] === '\t') return '\t';
  return m[1].length >= 2 && m[1].length <= 8 ? ' '.repeat(Math.min(m[1].length, 4)) : '    ';
}
function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** True when `text` has every `[`/`{` closed (ignores strings roughly). */
function balanced(text) {
  let depth = 0;
  let inStr = false;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (inStr) {
      if (c === '\\') k++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
  }
  return depth === 0 && !inStr;
}

function childIndent(src, obj, step) {
  for (let k = obj.entries.length - 1; k >= 0; k--) {
    const ind = indentBefore(src, obj.entries[k].keyStart);
    if (ind !== null) return ind;
  }
  if (obj.implicit) return '';
  return lineIndent(src, obj.open) + step;
}

/**
 * Find a commented-out definition (`#key = value`) that sits directly inside `obj`
 * (not inside one of its child objects/arrays). Returns { start, end, indent, sep, trailing } or null.
 */
function findCommentedEntry(src, obj, key) {
  const from = obj.implicit ? 0 : obj.open + 1;
  const to = obj.implicit ? src.length : obj.close;
  const region = src.slice(from, to);
  const re = new RegExp(
    `^([ \\t]*)#+([ \\t]*)(${escapeRe(key)}|"${escapeRe(key)}")([ \\t]*[=:][ \\t]*)(.*?)([ \\t]+#.*)?$`,
    'gm',
  );
  let best = null;
  let m;
  while ((m = re.exec(region))) {
    const start = from + m.index;
    const insideChild = obj.entries.some(
      (e) => (e.value.type === 'object' || e.value.type === 'array') && start > e.value.start && start < e.value.end,
    );
    if (insideChild) continue;
    if (!balanced(m[5])) continue;
    // Keep `=` aligned with neighbouring lines: pad for the `#` characters we drop.
    const removed = m[0].length - m[0].replace(/^([ \t]*)#+[ \t]*/, '$1').length;
    const sep = /^[ \t]/.test(m[4]) ? ' '.repeat(removed) + m[4] : m[4];
    best = { start, end: start + m[0].length, indent: m[1], sep, trailing: m[6] || '' };
  }
  return best;
}

function splice(src, start, end, text) {
  return src.slice(0, start) + text + src.slice(end);
}

function insertEntry(src, obj, key, value, step) {
  const indent = childIndent(src, obj, step);
  const text = `${serializeKey(key)} = ${serialize(value, indent, step)}`;

  if (!obj.implicit) {
    const openLine = lineStart(src, obj.open);
    const closeLine = lineStart(src, obj.close);
    if (openLine === closeLine) {
      // Inline object `{ a = 1 }` — keep it inline unless the value is multi-line.
      if (!text.includes('\n')) {
        const before = src.slice(0, obj.close).replace(/[ \t]*$/, '');
        return `${before} ${text} ${src.slice(obj.close)}`;
      }
      const closeIndent = lineIndent(src, obj.open);
      const before = src.slice(0, obj.close).replace(/[ \t]*$/, '');
      return `${before}\n${indent}${text}\n${closeIndent}${src.slice(obj.close)}`;
    }
  }

  if (obj.entries.length) {
    const last = obj.entries[obj.entries.length - 1];
    const eol = lineEnd(src, last.value.end);
    if (obj.implicit || eol < obj.close) {
      return splice(src, eol, eol, `\n${indent}${text}`);
    }
  }

  if (!obj.implicit) {
    // Insert on its own line just before the closing brace.
    const cl = lineStart(src, obj.close);
    if (/^[ \t]*$/.test(src.slice(cl, obj.close))) {
      return splice(src, cl, cl, `${indent}${text}\n`);
    }
    const before = src.slice(0, obj.close).replace(/[ \t]*$/, '');
    return `${before}\n${indent}${text}\n${lineIndent(src, obj.open)}${src.slice(obj.close)}`;
  }

  // Implicit root with no entries: append to the end of the file.
  let out = src;
  if (out.length && !out.endsWith('\n')) out += '\n';
  if (out.length && !out.endsWith('\n\n')) out += '\n';
  return `${out}${text}\n`;
}

/**
 * Set the value at `path` (array of keys) and return the new text.
 * Keeps the rest of the file untouched. Uncomments a `#key = ...` line in place if one exists.
 */
function setValue(src, path, value) {
  if (!path.length) throw new Error('Empty path');
  const step = detectStep(src);
  const root = parse(src);
  let obj = root;
  for (let p = 0; p < path.length - 1; p++) {
    const e = lastEntry(obj, path[p]);
    if (!e) {
      let nested = value;
      for (let q = path.length - 1; q > p; q--) nested = { [path[q]]: nested };
      return insertEntry(src, obj, path[p], nested, step);
    }
    if (e.value.type !== 'object') {
      throw new Error(`Cannot set ${path.join(' → ')}: '${path[p]}' is not a section`);
    }
    obj = e.value;
  }
  const key = path[path.length - 1];
  const e = lastEntry(obj, key);
  if (e) {
    const indent = lineIndent(src, e.keyStart);
    // `44100# note`: older PipeWire versions only see the comment after a space.
    const gap = src[e.value.end] === '#' ? ' ' : '';
    return splice(src, e.value.start, e.value.end, serialize(value, indent, step) + gap);
  }
  const c = findCommentedEntry(src, obj, key);
  if (c) {
    const line = `${c.indent}${serializeKey(key)}${c.sep}${serialize(value, c.indent, step)}${c.trailing}`;
    return splice(src, c.start, c.end, line);
  }
  return insertEntry(src, obj, key, value, step);
}

/**
 * Remove every definition at `path`. mode 'comment' comments the lines out (for files the user
 * wrote by hand), mode 'remove' deletes them (for files Pipewired manages).
 */
function removeValue(src, path, mode = 'remove') {
  let out = src;
  for (let guard = 0; guard < 100; guard++) {
    const root = parse(out);
    const e = findEntry(root, path);
    if (!e) return out;
    const ind = indentBefore(out, e.keyStart);
    const eol = lineEnd(out, e.value.end);
    const rest = out.slice(e.value.end, eol);
    const ownsLines = ind !== null && /^[ \t\r,]*(#[^]*)?$/.test(rest);
    if (mode === 'comment') {
      if (ownsLines) {
        const ls = lineStart(out, e.keyStart);
        const block = out.slice(ls, eol);
        const commented = block
          .split('\n')
          .map((l) => l.replace(/^[ \t]*/, '$&#'))
          .join('\n');
        out = splice(out, ls, eol, commented);
      } else {
        out = splice(out, e.keyStart, e.value.end, '');
      }
    } else if (ownsLines) {
      const ls = lineStart(out, e.keyStart);
      const end = eol < out.length ? eol + 1 : eol;
      out = splice(out, ls, end, '');
    } else {
      out = splice(out, e.keyStart, e.value.end, '');
    }
  }
  return out;
}

/** Validate text; returns null when OK, otherwise { message, line, col }. */
function validate(src) {
  try {
    parse(src);
    return null;
  } catch (err) {
    if (err instanceof SpaJsonError) return { message: err.reason, line: err.line, col: err.col };
    return { message: String(err.message || err), line: 1, col: 1 };
  }
}

module.exports = {
  SpaJsonError,
  parse,
  toJS,
  parseToJS,
  findEntry,
  getValue,
  setValue,
  removeValue,
  serialize,
  validate,
};

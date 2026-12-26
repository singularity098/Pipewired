'use strict';
/* Small line-based diff (LCS) producing unified-style hunks for the review screen. */

function splitLines(text) {
  if (text === null || text === undefined || text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function diffLines(beforeText, afterText, context = 3) {
  if (Buffer.isBuffer(beforeText) || Buffer.isBuffer(afterText)) {
    return { lines: [{ t: '@', text: 'Not a text file' }], added: 0, removed: 0 };
  }
  const a = splitLines(beforeText);
  const b = splitLines(afterText);

  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;

  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const ops = [];
  for (let k = 0; k < pre; k++) ops.push({ t: ' ', text: a[k], a: k + 1, b: k + 1 });

  if (A.length * B.length > 4e6) {
    // Too big for LCS: show as full replacement.
    A.forEach((l, k) => ops.push({ t: '-', text: l, a: pre + k + 1 }));
    B.forEach((l, k) => ops.push({ t: '+', text: l, b: pre + k + 1 }));
  } else {
    const n = A.length;
    const m = B.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) {
        ops.push({ t: ' ', text: A[i], a: pre + i + 1, b: pre + j + 1 });
        i++;
        j++;
      } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
        ops.push({ t: '-', text: A[i], a: pre + i + 1 });
        i++;
      } else {
        ops.push({ t: '+', text: B[j], b: pre + j + 1 });
        j++;
      }
    }
  }
  for (let k = 0; k < suf; k++) {
    ops.push({ t: ' ', text: a[a.length - suf + k], a: a.length - suf + k + 1, b: b.length - suf + k + 1 });
  }

  // Collapse unchanged runs into hunks.
  const out = [];
  let added = 0;
  let removed = 0;
  const changed = ops.map((o) => o.t !== ' ');
  const keep = new Array(ops.length).fill(false);
  ops.forEach((o, k) => {
    if (o.t === '+') added++;
    if (o.t === '-') removed++;
    if (changed[k]) for (let c = Math.max(0, k - context); c <= Math.min(ops.length - 1, k + context); c++) keep[c] = true;
  });
  let gap = false;
  ops.forEach((o, k) => {
    if (keep[k]) {
      if (gap || (out.length === 0 && k > 0)) out.push({ t: '@', text: `@@ line ${o.a || o.b} @@` });
      gap = false;
      out.push(o);
    } else {
      gap = true;
    }
  });
  return { lines: out, added, removed };
}

module.exports = { diffLines };

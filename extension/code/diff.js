// Line differences between two texts, as rows: { sign: ' ' | '+' | '-', line, old, text }. `line` counts in the new
// text and `old` in the old one.

const toLines = (text) => (text ? text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') : []);

/** Myers' algorithm. Returns the pairs [old index, new index] of the lines that stay. */
function matches(a, b) {
  const max = a.length + b.length, reach = new Map([[1, 0]]), trace = [];
  for (let d = 0; d <= max; d++) {
    if (d > 4000) return []; // nothing in common worth showing: everything removed, everything added
    trace.push(new Map(reach));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach.get(k - 1) < reach.get(k + 1)) ? reach.get(k + 1) : reach.get(k - 1) + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      reach.set(k, x);
      if (x >= a.length && x - k >= b.length) return walkBack(trace, a.length, b.length);
    }
  }
  return [];
}

function walkBack(trace, x, y) {
  const pairs = [];
  for (let d = trace.length - 1; d >= 0; d--) {
    const reach = trace[d], k = x - y;
    const before = k === -d || (k !== d && reach.get(k - 1) < reach.get(k + 1)) ? k + 1 : k - 1;
    const fromX = d ? reach.get(before) : 0, fromY = d ? fromX - before : 0;
    while (x > fromX && y > fromY) pairs.push([--x, --y]);
    [x, y] = [fromX, fromY];
  }
  return pairs.reverse();
}

function diffRows(oldText, newText, firstLine = 1, firstOld = 1) {
  const a = toLines(oldText), b = toLines(newText), rows = [];
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  let x = 0, y = 0;
  const keep = () => { rows.push({ sign: ' ', line: firstLine + y, old: firstOld + x, text: b[y] }); x++; y++; };
  const upTo = (toX, toY) => {
    while (x < toX) { rows.push({ sign: '-', line: null, old: firstOld + x, text: a[x] }); x++; }
    while (y < toY) { rows.push({ sign: '+', line: firstLine + y, old: null, text: b[y] }); y++; }
  };
  while (x < start) keep();
  for (const [i, j] of matches(a.slice(start, endA), b.slice(start, endB))) { upTo(start + i, start + j); keep(); }
  upTo(endA, endB);
  while (x < a.length) keep();
  return rows;
}

const count = (rows) => ({ added: rows.filter((row) => row.sign === '+').length, removed: rows.filter((row) => row.sign === '-').length });

/** Leaves out long stretches without changes, but not the rows that `keep` wants. A gap is one row with the sign '…'. */
function shorten(rows, keep = () => false, around = 3) {
  const near = new Uint8Array(rows.length);
  rows.forEach((row, index) => { if (row.sign !== ' ' || keep(row)) near.fill(1, Math.max(0, index - around), index + around + 1); });
  const short = [];
  rows.forEach((row, index) => {
    if (near[index]) short.push(row);
    else if (short.at(-1)?.sign !== '…') short.push({ sign: '…', line: null, text: '' });
  });
  return short;
}

/** Closes long stretches of empty lines: in a script, functions and classes are left out. The code gets lines such as "…12". */
function closeGaps(rows, most = 400) {
  const lines = [];
  let empty = [];
  const flush = () => { if (empty.length > 3) lines.push(`…${empty.length}`); else lines.push(...empty); empty = []; };
  for (const row of rows) { if (row.sign === ' ' && !row.text.trim()) { empty.push(' '); continue; } flush(); lines.push(row.sign + row.text); if (lines.length >= most) return [...lines, `…${rows.length}`]; }
  flush();
  return lines;
}

module.exports = { closeGaps, diffRows, count, shorten, toLines };

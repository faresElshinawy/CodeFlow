// Notes on lines. A note remembers the text of its line, so it can follow the line when the code above it changes.

const { randomUUID } = require('crypto');
const { toLines } = require('../code/diff');

const KEY = 'notes', LONGEST = 20000;

/** The number of the line with this text that is nearest to `line`, or 0. */
function nearest(lines, text, line) {
  let best = 0;
  lines.forEach((one, index) => { if (one.trim() === text.trim() && (!best || Math.abs(index + 1 - line) < Math.abs(best - line))) best = index + 1; });
  return best;
}

class Notes {
  /** A note: { id, path, side: 'new' | 'old', line, text, body, lost, at }. `at` is the version it was written on, see compare.js */
  constructor(store) { this.store = store; this.all = store.get(KEY, []); }

  save() { return this.store.update(KEY, this.all); }

  add({ path, side, line, text, body, at = null }) {
    const note = { id: randomUUID(), path, side, line, text: text.trim(), body: body.trim().slice(0, LONGEST), lost: false, at };
    if (!note.body) return null;
    this.all.push(note);
    this.save();
    return note;
  }

  edit(id, body) {
    const note = this.all.find((one) => one.id === id);
    if (!note) return;
    if (!body.trim()) return this.remove(id);
    note.body = body.trim().slice(0, LONGEST);
    this.save();
  }

  remove(id) { this.all = this.all.filter((note) => note.id !== id); this.save(); }

  clear() { this.all = []; this.save(); }

  /** Moves every note to the nearest line with its text. @param textOf (path, side) -> the file's text, or undefined if not known */
  follow(textOf, version = null) {
    let moved = false;
    for (const note of this.all) {
      if ((note.at ?? null) !== version) continue; // it belongs to another version
      const text = textOf(note.path, note.side);
      if (text === undefined) continue;
      const lines = toLines(text), best = nearest(lines, note.text, note.line), lost = !best;
      const line = best || Math.max(1, Math.min(note.line, lines.length));
      if (line !== note.line || lost !== note.lost) { Object.assign(note, { line, lost }); moved = true; }
    }
    if (moved) this.save();
  }

  /** All notes as text, to paste into a message. */
  asText() {
    return [...this.all].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1))
      .map((note) => `${note.path}:${note.line}${note.at ? ` (in ${note.at.startsWith('branch ') ? note.at : `commit ${note.at.slice(0, 9)}`})` : ''}${note.side === 'old' ? ' (before the change)' : ''}${note.lost ? ' (this line has changed since)' : ''}\n> ${note.text}\n${note.body}`).join('\n\n');
  }
}

module.exports = { Notes, nearest };

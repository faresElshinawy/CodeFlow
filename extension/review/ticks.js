// What was reviewed. A tick belongs to one part of a file: a changed method, or what changed outside the methods. It is
// kept as a hash of that part before and after, so it stops counting as soon as the code changes.

const { createHash } = require('crypto');
const { callName } = require('../code/linker');

const KEY = 'ticks', MOST = 5000; // old ticks fall out at the end
const REST = 'outside the methods';

class Ticks {
  constructor(store) { this.store = store; this.all = new Set(store.get(KEY, [])); }

  /** The parts of a changed file: [{ key, name, hash }]. */
  static parts(file, changed) {
    const hash = (key, ...texts) => createHash('sha1').update(JSON.stringify([file.path, key, ...texts])).digest('base64');
    const parts = file.methods.map((key) => { const { name, oldText, newText } = changed.get(key); return { key, name: callName(name), hash: hash(key, oldText, newText) }; });
    if (file.rest) parts.push({ key: REST, name: REST, hash: hash(REST, file.rest.old, file.rest.now) });
    return parts;
  }

  has(part) { return this.all.has(part.hash); }

  clear() { this.all.clear(); return this.store.update(KEY, []); }

  set(parts, on) {
    for (const { hash } of parts) { this.all.delete(hash); if (on) this.all.add(hash); }
    return this.store.update(KEY, [...this.all].slice(-MOST));
  }
}

module.exports = { Ticks };

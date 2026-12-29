// Keeps the facts of every PHP file in memory, by content. Only content that was not seen before goes to reader.php.

const { cpus } = require('os');
const fs = require('fs/promises'), path = require('path'), { createHash } = require('crypto');
const { run } = require('../run');
const { isRead } = require('./files');

const hash = (text) => createHash('sha1').update(text).digest('base64');

const TOO_BIG = 512 * 1024; // no code is that long: it is data, such as a list of all zip codes

class Index {
  constructor(php = 'php') { this.php = php; this.exclude = []; this.facts = new Map(); this.seen = new Map(); this.good = new Map(); }

  /**
   * @param files paths of all PHP files
   * @param old   [{ path, text }] earlier versions of changed files
   * @param texts Map(path -> text) of files that are not to be read from disk, for a commit
   * @returns { now: Map(path -> { facts, text, broken }), old: Map(path -> ...) }
   */
  async load(root, files, old, signal, texts = new Map()) {
    const own = (file) => isRead(file, this.exclude);
    const now = [], wanted = files.filter(own);
    for (let at = 0; at < wanted.length; at += 500) now.push(...await Promise.all(wanted.slice(at, at + 500).map((file) => (texts.has(file) ? this.fromText(file, texts.get(file)) : this.fromDisk(root, file))))); // not thousands of open files at once
    const before = old.filter(({ path: file, text }) => own(file) && text != null).map(({ path: file, text }) => ({ path: file, text, key: hash(text) }));
    const all = [...now.filter(Boolean), ...before];

    await this.read(new Map(all.filter(({ key }) => !this.facts.has(key)).map(({ key, text }) => [key, text])), signal);

    const used = new Set(all.map(({ key }) => key));
    const result = { now: new Map(), old: new Map() };
    for (const file of now) {
      if (!file) continue;
      const facts = this.facts.get(file.key) ?? { error: 'PHP gave no answer for this file' };
      if (facts.error) { // half-typed code: keep the last version that could be read
        const good = texts.has(file.path) ? null : this.good.get(file.path);
        if (good) used.add(good.key);
        result.now.set(file.path, { ...(good ?? { text: file.text, facts: null }), broken: facts.error });
      } else {
        const entry = { key: file.key, text: file.text, facts };
        if (!texts.has(file.path)) this.good.set(file.path, entry);
        result.now.set(file.path, entry);
      }
    }
    for (const file of before) result.old.set(file.path, { text: file.text, facts: this.facts.get(file.key)?.error ? null : this.facts.get(file.key) ?? null });
    for (const key of this.facts.keys()) if (!used.has(key)) this.facts.delete(key);
    return result;
  }

  fromText(file, text) { return text == null || text.length > TOO_BIG ? null : { path: file, text, key: hash(text) }; }

  async fromDisk(root, file) {
    const full = path.join(root, file), stat = await fs.stat(full).catch(() => null);
    if (!stat?.isFile() || stat.size > TOO_BIG) { this.seen.delete(file); return null; }
    const known = this.seen.get(file);
    if (known && known.time === stat.mtimeMs && known.size === stat.size) return known;
    const text = await fs.readFile(full, 'utf8').catch(() => null);
    if (text === null) return null;
    const entry = { path: file, text, key: hash(text), time: stat.mtimeMs, size: stat.size };
    this.seen.set(file, entry);
    return entry;
  }

  /** Large batches are shared by several PHP processes. */
  async read(texts, signal) {
    const entries = [...texts].sort((a, b) => b[1].length - a[1].length), share = Math.max(1, Math.min(10, cpus().length - 2, Math.ceil(entries.length / 150)));
    await Promise.all(Array.from({ length: entries.length ? share : 0 }, async (_, part) => {
      const lines = entries.filter((_, index) => index % share === part).map(([key, code]) => JSON.stringify({ key, code }) + '\n');
      // -n: no php.ini, so no debugger and no file that is loaded before the script
      const answer = await run(this.php, ['-n', '-d', 'memory_limit=1G', '-d', 'display_errors=stderr', path.join(__dirname, 'reader.php')], { cwd: __dirname, input: lines.join(''), signal });
      for (const line of answer.toString().split('\n')) {
        if (!line) continue;
        const { key, facts, error } = JSON.parse(line);
        this.facts.set(key, facts ?? { error });
      }
    }));
  }
}

module.exports = { Index };

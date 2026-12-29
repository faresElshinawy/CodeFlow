// Keeps the facts of every PHP file in memory, by content. Only content that was not seen before goes to reader.php.

const fs = require('fs/promises'), path = require('path'), { createHash } = require('crypto');
const { run } = require('../run');
const { isTest } = require('../changes');

const hash = (text) => createHash('sha1').update(text).digest('base64');

class Index {
  constructor(php = 'php') { this.php = php; this.facts = new Map(); this.seen = new Map(); this.good = new Map(); }

  /** The folders with the project's own classes, from composer.json, plus the routes. */
  async folders(root) {
    const composer = await fs.readFile(path.join(root, 'composer.json'), 'utf8').then(JSON.parse).catch(() => ({}));
    const own = Object.values(composer.autoload?.['psr-4'] ?? { App: 'app/' }).flat().map((folder) => folder.replace(/^\.?\//, '').replace(/\/?$/, '/'));
    return [...own.filter((folder) => folder !== '/'), 'routes/', 'bootstrap/app.php'];
  }

  /**
   * @param files paths of all PHP files
   * @param old   [{ path, text }] earlier versions of changed files
   * @returns { now: Map(path -> { facts, text, broken }), old: Map(path -> ...) }
   */
  async load(root, files, old, signal) {
    const folders = await this.folders(root);
    const own = (file) => file.endsWith('.php') && !file.endsWith('.blade.php') && !isTest(file) && folders.some((folder) => file.startsWith(folder));
    const now = await Promise.all(files.filter(own).map((file) => this.fromDisk(root, file)));
    const before = old.filter(({ path: file, text }) => own(file) && text != null).map(({ path: file, text }) => ({ path: file, text, key: hash(text) }));
    const all = [...now.filter(Boolean), ...before];

    await this.read(new Map(all.filter(({ key }) => !this.facts.has(key)).map(({ key, text }) => [key, text])), signal);

    const used = new Set(all.map(({ key }) => key));
    const result = { now: new Map(), old: new Map() };
    for (const file of now) {
      if (!file) continue;
      const facts = this.facts.get(file.key);
      if (facts.error) { // half-typed code: keep the last version that could be read
        const good = this.good.get(file.path);
        if (good) used.add(good.key);
        result.now.set(file.path, { ...(good ?? { text: file.text, facts: null }), broken: facts.error });
      } else {
        const entry = { key: file.key, text: file.text, facts };
        this.good.set(file.path, entry);
        result.now.set(file.path, entry);
      }
    }
    for (const file of before) result.old.set(file.path, { text: file.text, facts: this.facts.get(file.key).error ? null : this.facts.get(file.key) });
    for (const key of this.facts.keys()) if (!used.has(key)) this.facts.delete(key);
    return result;
  }

  async fromDisk(root, file) {
    const full = path.join(root, file), stat = await fs.stat(full).catch(() => null);
    if (!stat?.isFile()) { this.seen.delete(file); return null; }
    const known = this.seen.get(file);
    if (known && known.time === stat.mtimeMs && known.size === stat.size) return known;
    const text = await fs.readFile(full, 'utf8').catch(() => null);
    if (text === null) return null;
    const entry = { path: file, text, key: hash(text), time: stat.mtimeMs, size: stat.size };
    this.seen.set(file, entry);
    return entry;
  }

  /** Large batches are shared by a few PHP processes. */
  async read(texts, signal) {
    const entries = [...texts], share = entries.length > 200 ? 4 : 1;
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

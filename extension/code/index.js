// Keeps the facts of every PHP file in memory, by content. Only content that was not seen before goes to reader.php.
// Texts are kept compressed: only the few files of a drawing are ever looked at.

const os = require('os'), zlib = require('zlib'), { promisify } = require('util');
const fs = require('fs/promises'), path = require('path'), { createHash } = require('crypto');
const { Talk } = require('../run');
const { isRead } = require('./files');
const { wayOf } = require('./php');

const hash = (text) => createHash('sha1').update(text).digest('base64');
const deflate = promisify(zlib.deflateRaw);
/** Exactly as many bytes as needed: zlib hands out a piece of a larger block, and that would stay in memory with it. */
const exactly = (bytes) => { const own = Buffer.allocUnsafeSlow(bytes.length); bytes.copy(own); return own; };
const pack = async (text) => exactly(await deflate(text, { level: 3 }));
const unpack = (packed) => zlib.inflateRawSync(packed).toString('utf8');

const TOO_BIG = 512 * 1024; // no code is that long: it is data, such as a list of all zip codes
const AT_ONCE = 80; // files that are in memory as they are, at the same time
const OF_HELPER = 40 * 1024 * 1024; // what one PHP helper needs at most
const LATEST = 60; // texts that stay unpacked

/** A file as it was read. Its text is unpacked when it is asked for. */
class Version {
  constructor(path, key, packed, latest) { Object.assign(this, { path, key, packed }); Object.defineProperty(this, 'latest', { value: latest }); }

  get text() {
    let text = this.latest.get(this.key);
    if (text === undefined) text = unpack(this.packed); else this.latest.delete(this.key);
    this.latest.set(this.key, text); // the newest stands last
    if (this.latest.size > LATEST) this.latest.delete(this.latest.keys().next().value);
    return text;
  }

  get bytes() { return this.packed.length; }
}

class Index {
  constructor(php = 'php') { this.php = php; this.exclude = []; this.helpers = 0; this.clear(); }

  /** Forgets everything. The next load() reads all files again. */
  clear() { Object.assign(this, { facts: new Map(), seen: new Map(), good: new Map(), latest: new Map(), words: new Map(), shared: new Map(), lists: new Map(), size: new Map() }); }

  /**
   * @param files paths of all PHP files
   * @param old   [{ path, text }] earlier versions of changed files
   * @param texts Map(path -> text) of files that are not to be read from disk, for a commit
   * @returns { now: Map(path -> { facts, text, broken }), old: Map(path -> ...) }
   */
  async load(root, files, old, signal, texts = new Map()) {
    const own = (file) => isRead(file, this.exclude), wanted = files.filter(own);
    const jobs = [...wanted.map((file) => () => (texts.has(file) ? this.fromText(file, texts.get(file)) : this.fromDisk(root, file))), ...old.filter(({ path: file, text }) => own(file) && text != null).map(({ path: file, text }) => () => this.fromText(file, text))];
    const helpers = new Helpers(this, wanted.length, signal), versions = new Array(jobs.length), asked = new Map();
    let at = 0;
    const work = async () => {
      while (at < jobs.length) {
        signal?.throwIfAborted();
        const number = at++, found = await jobs[number]();
        if (!found) continue;
        const { version, text } = found, { key } = version;
        versions[number] = version;
        if (text === undefined || this.facts.has(key)) continue;
        if (!asked.has(key)) asked.set(key, helpers.read(key, text)); // two files can hold the same
        await asked.get(key);
      }
    };
    try { await Promise.all(Array.from({ length: AT_ONCE }, work)); } finally { helpers.close(); }
    const now = versions.slice(0, wanted.length).filter(Boolean), before = versions.slice(wanted.length).filter(Boolean);

    const used = new Set([...now, ...before].map(({ key }) => key));
    const result = { now: new Map(), old: new Map() }, entry = (version, facts, more) => Object.defineProperties({ key: version.key, facts, ...more }, { text: { get: () => version.text }, version: { value: version } });
    for (const version of now) {
      const facts = this.facts.get(version.key) ?? { error: 'PHP gave no answer for this file' };
      if (facts.error) { // half-typed code: keep the last version that could be read
        const good = texts.has(version.path) ? null : this.good.get(version.path);
        if (good) used.add(good.key);
        result.now.set(version.path, good ? entry(good.version, good.facts, { broken: facts.error }) : entry(version, null, { broken: facts.error }));
      } else {
        const found = entry(version, facts);
        if (!texts.has(version.path)) this.good.set(version.path, found);
        result.now.set(version.path, found);
      }
    }
    for (const version of before) { const facts = this.facts.get(version.key); result.old.set(version.path, entry(version, facts?.error ? null : facts ?? null)); }
    for (const key of this.facts.keys()) if (!used.has(key)) { this.facts.delete(key); this.size.delete(key); }
    const there = new Set(wanted);
    for (const map of [this.seen, this.good]) for (const file of map.keys()) if (!there.has(file)) map.delete(file);
    return result;
  }

  async fromText(file, text) { return text == null || text.length > TOO_BIG ? null : { version: await this.version(file, text), text }; }

  async version(file, text) { return new Version(file, hash(text), await pack(text), this.latest); }

  /** The text comes along only if the file was read just now. */
  async fromDisk(root, file) {
    const full = path.join(root, file), stat = await fs.stat(full).catch(() => null);
    if (!stat?.isFile() || stat.size > TOO_BIG) { this.seen.delete(file); return null; }
    const known = this.seen.get(file);
    if (known && known.time === stat.mtimeMs && known.size === stat.size) return { version: known.version, ...(!this.facts.has(known.version.key) && { text: known.version.text }) };
    const text = await fs.readFile(full, 'utf8').catch(() => null);
    if (text === null) return null;
    const version = await this.version(file, text);
    this.seen.set(file, { version, time: stat.mtimeMs, size: stat.size });
    return { version, text };
  }

  /** How to start PHP. It is asked once, and again only after it failed or another PHP was chosen. */
  way() {
    if (this.start?.php !== this.php) {
      const start = this.start = { php: this.php, way: wayOf(this.php) };
      start.way.catch(() => { if (this.start === start) this.start = null; });
    }
    return this.start.way;
  }

  /** Takes one answer of a helper: { key, facts } or { key, error }. */
  take(line) {
    const { key, facts, error } = JSON.parse(line);
    if (facts) {
      if (facts.outlines) facts.outlines = exactly(zlib.deflateRawSync(facts.outlines, { level: 3 }));
      this.share(facts.classes); this.share(facts.functions); this.share(facts.script);
      facts.mentions = Object.fromEntries(Object.entries(facts.mentions).map(([name, number]) => [this.word(name), number]));
    }
    this.facts.set(key, facts ?? { error });
    this.size.set(key, line.length);
  }

  word(text) { const known = this.words.get(text); if (known === undefined) this.words.set(text, text); return known ?? text; }

  /** The same names and descriptions, such as ["prop", ["this"], "orders"], stand in the facts thousands of times. Each is kept once. */
  share(value) {
    if (typeof value === 'string') return this.word(value);
    if (!value || typeof value !== 'object') return value;
    if (!Array.isArray(value)) { for (const key in value) value[key] = this.share(value[key]); return value; }
    let id = '';
    for (let at = 0; at < value.length; at++) {
      const one = value[at] = this.share(value[at]);
      if (id !== null) { if (typeof one === 'string') id += `"${one}`; else { const inner = Array.isArray(one) ? this.lists.get(one) : undefined; id = inner === undefined ? null : `${id}#${inner}`; } }
    }
    if (id === null) return value; // it holds a line number or the like, so there is only one
    const known = this.shared.get(id);
    if (known) return known;
    this.shared.set(id, value); this.lists.set(value, this.lists.size);
    return value;
  }
}

/** The PHP programs that read files. They get their work piece by piece, so they stay small however large the project is. */
class Helpers {
  constructor(index, files, signal) { Object.assign(this, { index, files, signal, all: [] }); }

  /** As many as help and as fit: with little free memory there are fewer, and it takes longer. There is always one. */
  static count(files, free = os.freemem(), processors = os.cpus().length) {
    const wanted = Math.max(1, Math.min(10, processors - 2, Math.ceil(files / 150))), fit = Math.floor((free * 0.4) / OF_HELPER);
    return { count: Math.max(1, Math.min(wanted, fit)), slow: fit < wanted };
  }

  /** Another helper starts when the others have enough to do. */
  async read(key, text) {
    const way = await this.index.way();
    if (this.closed) throw new Error('reading was stopped'); // nobody would end a helper that starts now
    this.limit ??= Helpers.count(this.files);
    const free = this.all.find((helper) => helper.waiting.length < 2);
    if (!free && this.all.length < this.limit.count) {
      this.all.push(new Talk(this.index.php, [...way, '-d', 'memory_limit=1G', '-d', 'display_errors=stderr', path.join(__dirname, 'reader.php')], { cwd: __dirname, signal: this.signal, env: { XDEBUG_MODE: 'off' } }));
      this.index.helpers = this.all.length;
      if (this.all.length === 1) this.index.onSlow?.(this.limit.slow);
    }
    const helper = free ?? this.all.reduce((a, b) => (b.waiting.length < a.waiting.length ? b : a));
    this.index.take(await helper.ask(JSON.stringify({ key, code: text })));
  }

  close() { this.closed = true; for (const helper of this.all) helper.end(); this.all = []; this.index.helpers = 0; }
}

module.exports = { Index, Helpers, unpack };

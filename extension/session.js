// One project: reads it, answers the screen's questions and refreshes. Knows nothing about VS Code.

const { Index } = require('./code/index');
const { analyse, REST_OF_CODE } = require('./code/features');
const { FlowBuilder } = require('./code/flow');
const { Explorer } = require('./code/explore');
const { SCRIPT } = require('./code/linker');
const { namesIn } = require('./code/names');
const { diffRows, count, shorten, toLines } = require('./code/diff');
const { Ticks, REST } = require('./review/ticks');
const { Notes, nearest } = require('./review/notes');
const { refusal } = require('./review/gitActions');
const { isRead } = require('./code/files');
const { NOW, resolve, versionKey } = require('./compare');

const { freemem } = require('os');

const shortName = (name) => name.split('\\').at(-1);

class Session {
  /**
   * @param send  gets every message for the screen
   * @param store keeps ticks and notes: { get(key, otherwise), update(key, value) }
   */
  constructor(repository, php, send, store = { get: (_, otherwise) => otherwise, update() {} }, wait = 300) {
    Object.assign(this, { repository, send, wait, compare: NOW, versions: null, turn: 0, model: null, flow: null });
    this.index = new Index(php);
    this.index.onSlow = (slow) => { if (slow) this.send({ type: 'busy', on: true, slow }); };
    this.ticks = new Ticks(store);
    this.notes = new Notes(store);
    this.onNotes = () => {};
    this.unread();
  }

  /** `ready` waits until the project was read. */
  unread() { this.ready = new Promise((resolve) => { this.isReady = resolve; }); }

  /**
   * Waits for a quiet moment, but never longer than `longest`: something may be changing all the time.
   * Only the newest refresh may reach the screen.
   */
  refresh(wait = this.wait, longest = 2000) {
    clearTimeout(this.timer);
    this.since ??= Date.now();
    const left = Math.max(0, Math.min(wait, this.since + longest - Date.now()));
    return new Promise((resolve) => { this.timer = setTimeout(() => { this.since = null; this.read().then(resolve); }, left); });
  }

  /**
   * What Clarimap keeps in memory, in bytes. The compressed parts are exact. What the facts need is measured on real projects:
   * about 2.7 times their length. VS Code runs all extensions in one process, so only that whole process is known exactly.
   */
  memory() {
    let own = 0;
    for (const { version } of this.index.seen.values()) own += version.bytes;
    for (const facts of this.index.facts.values()) own += facts.outlines?.length ?? 0;
    for (const size of this.index.size.values()) own += size * 2.7;
    return { type: 'memory', own: Math.round(own), files: this.index.facts.size, helpers: this.index.helpers, all: process.memoryUsage().rss, free: freemem() };
  }

  /** Gives the memory back. What is on the screen stays, and the next question reads the project again. */
  free() {
    if (!this.model) return;
    this.freed = { turn: this.turn, files: this.model.files.map((file) => file.path) };
    this.index.clear();
    this.unread();
    Object.assign(this, { model: null, builder: null, explorer: null, flow: null });
    this.send(this.memory());
  }

  /** Reads the project again if its memory was given back. Numbers of files in the message are of the time before. */
  async wake(message = {}) {
    if (this.model) return message;
    await this.refresh(0);
    if (!this.model || !this.freed || message.version !== this.freed.turn) return message;
    const now = (id) => this.model.files.findIndex((file) => file.path === this.freed.files[id]);
    return { ...message, version: this.turn, ...(message.type === 'file' && { id: now(message.id) }), ...(message.file !== undefined && { file: now(message.file) }) };
  }

  stop() { clearTimeout(this.timer); this.running?.abort(); this.turn++; }

  async read() {
    this.running?.abort();
    const turn = ++this.turn, running = this.running = new AbortController(), { signal } = running;
    this.send({ type: 'busy', on: true });
    try {
      const hasGit = this.hasGit = await this.repository.hasGit(signal);
      const { compare } = this, versions = hasGit ? await resolve(this.repository, compare, signal) : { from: null, to: null, label: '' };
      const [changes, { files, texts }] = await Promise.all([hasGit ? this.repository.changes(versions.from, versions.to, signal) : [],
        versions.to ? this.repository.phpFilesAt(versions.to, (file) => isRead(file, this.index.exclude), signal) : this.repository.phpFiles(signal, hasGit).then((all) => ({ files: all }))]);
      let world = { now: new Map(), old: new Map() }, problem = null;
      try {
        world = await this.index.load(this.repository.root, files, changes.map(({ oldPath, oldText }) => ({ path: oldPath, text: oldText })), signal, texts);
      } catch (error) {
        if (signal.aborted) return;
        problem = { text: error.code === 'ENOENT' ? 'PHP was not found, so the files are listed without links between them.' : `PHP could not read the code: ${error.message.split('\n')[0]}`, settings: true };
      }
      if (turn !== this.turn) return;
      this.versions = versions;
      this.version = versionKey(compare);
      this.model = analyse(world, changes);
      this.builder = new FlowBuilder(this.model);
      this.explorer = new Explorer(this.model, this.builder);
      this.flow = null;
      this.parts = this.model.files.map((file) => Ticks.parts(file, this.model.changed));
      this.notes.follow((path, side) => this.textOf(path, side), this.version);
      this.send({ type: 'list', version: turn, list: this.list(), problem });
      this.review();
      this.isReady();
    } catch (error) {
      if (turn === this.turn && !signal.aborted) this.send({ type: 'failed', text: error.message.split('\n')[0] });
    } finally {
      if (turn === this.turn) { this.send({ type: 'busy', on: false }); this.send(this.memory()); }
    }
  }

  list() {
    const { files, tests, listed, shared, other, changed } = this.model;
    const groups = new Map(), own = new Set(listed.filter((feature) => feature.own).map((feature) => feature.group)), late = (name) => (name === REST_OF_CODE ? 2 : own.has(name) ? 1 : 0); // routes come first
    const method = (key) => { const one = changed.get(key), { owner, name, state, file } = one; one.count ??= count(diffRows(one.oldText, one.newText)); return { id: key, name: name === SCRIPT ? file.path.split('/').at(-1) : owner.startsWith('functions in ') ? `${name}()` : `${shortName(owner)}.${name}()`, state, path: file.path, ...one.count }; };
    const inFeature = new Map();
    for (const [key, by] of this.model.users) for (const { feature, depth } of by) inFeature.set(feature, [...(inFeature.get(feature) ?? []), { key, depth }]);
    for (const feature of listed) groups.set(feature.group, [...(groups.get(feature.group) ?? []), { id: feature.id, title: feature.title, changes: (inFeature.get(feature) ?? []).sort((a, b) => a.depth - b.depth).map(({ key }) => method(key)), route: feature.route ? `${feature.route.verb} ${feature.route.uri}` : feature.subtitle }]);
    return {
      compare: { kind: this.compare.kind, label: this.versions.label, detail: this.versions.detail }, hasGit: this.hasGit, tests,
      files: files.map((file, id) => ({ id, path: file.path, state: file.state, broken: Boolean(file.broken), beside: file.methods.length > 0 && this.parts[id].some((part) => part.key === REST), ...(file.binary ? {} : count(this.rows(file))) })),
      groups: [...groups].map(([name, features]) => ({ name, features })).sort((a, b) => late(a.name) - late(b.name) || a.name.localeCompare(b.name)),
      shared: shared.map(({ key, features }) => ({ ...method(key), features: features.map(({ id, title, group }) => ({ id, title, group })) })),
      other: other.map(method), otherFiles: files.map((_, id) => id).filter((id) => this.parts[id].some((part) => part.key === REST)), // also what changed beside the methods: no feature shows it
    };
  }

  /**
   * Where the project starts: all routes, commands and scheduled jobs, changed or not, by controller. A project without routes starts in its
   * pages of plain PHP. Not part of the message for the diagram, because a large project has thousands. A changed one leads to its place in the review.
   */
  starts() {
    const { features, routesOf, listed } = this.model, changed = new Set(listed), groups = new Map();
    const add = (group, one) => groups.set(group, [...(groups.get(group) ?? []), one]);
    for (const routes of routesOf.values()) for (const { id, title, group, place, route } of routes) {
      const feature = features.get(id), address = `${route.verb} ${route.uri}`;
      add(group, { id: changed.has(feature) && feature.route.verb === route.verb && feature.route.uri === route.uri ? id : place, title, address, route: true });
    }
    for (const feature of features.values()) if (!feature.route && !feature.own && (feature.byItself || !routesOf.size)) add(feature.group, { id: changed.has(feature) ? feature.id : `method ${feature.key}`, title: feature.title, address: feature.subtitle ?? '' });
    return [...groups].map(([name, starts]) => ({ name, starts: starts.sort((a, b) => a.title.localeCompare(b.title)) })).sort((a, b) => a.name.localeCompare(b.name));
  }

  textOf(path, side) {
    const file = this.model.files.find((one) => (side === 'old' ? one.oldPath : one.path) === path);
    return (side === 'old' ? file?.oldText : file?.newText ?? this.model.linker.files.get(path)?.text) ?? undefined;
  }

  /** Tells the screen what is reviewed, and all notes. */
  review() {
    const { files, changed, users } = this.model, methods = new Set();
    const open = this.parts.map((parts) => parts.filter((part) => { const ticked = this.ticks.has(part); if (ticked) methods.add(part.key); return !ticked; }).map((part) => part.name));
    const features = new Map();
    for (const [key, by] of users) for (const { feature } of by) features.set(feature.id, (features.get(feature.id) ?? true) && methods.has(key));
    this.send({
      type: 'review', version: this.turn, methods: [...methods].filter((key) => changed.has(key)), open: open.map((names, id) => ({ names, of: this.parts[id].length })),
      features: [...features].filter(([, done]) => done).map(([id]) => id),
      notes: this.notes.all.map((note) => ({ ...note, file: (note.at ?? null) !== this.version ? -1 : files.findIndex((file) => (note.side === 'old' ? file.oldPath : file.path) === note.path) })),
    });
    this.onNotes(this.notes.all);
  }

  /** Ticks a method, or everything in a file. */
  tick({ method, file, on, version }) {
    let parts = null;
    if (method !== undefined) { const id = this.model.files.indexOf(this.model.changed.get(method)?.file); parts = this.parts[id]?.filter((part) => part.key === method); }
    else if (version === this.turn) parts = this.parts[file];
    if (parts?.length) { this.ticks.set(parts, Boolean(on)); this.review(); }
  }

  /**
   * A new note: { path, side, line, body }, or { file, version, side, line, body, seen } from the screen. `seen` is the text
   * of the line it was written on: the file may have changed while the note was typed.
   */
  addNote({ path, file, version, side, line, body, seen }) {
    if (!['old', 'new'].includes(side) || typeof body !== 'string') return;
    const found = version === this.turn ? this.model.files[file] : null, place = path ?? (side === 'old' ? found?.oldPath : found?.path);
    const lines = place ? toLines(this.textOf(place, side)) : [];
    if (typeof seen === 'string' && lines[line - 1]?.trim() !== seen.trim()) line = nearest(lines, seen, line) || line;
    const text = typeof seen === 'string' ? seen : lines[line - 1];
    if (text === undefined || !Number.isInteger(line) || line < 1) return;
    this.notes.add({ path: place, side, line, text, body, at: this.version });
    this.notes.follow((one, which) => this.textOf(one, which), this.version);
    this.review();
  }

  /** Deletes all notes, all ticks or both. */
  forget({ notes, ticks }) { if (notes) this.notes.clear(); if (ticks) this.ticks.clear(); if (this.model) this.review(); }

  /** Is this method, or everything in this file, ticked? */
  isTicked({ key, file }) {
    const parts = key ? this.parts.flat().filter((part) => part.key === key) : this.parts[file] ?? [];
    return parts.length > 0 && parts.every((part) => this.ticks.has(part));
  }

  changeNote(id, body) { if (body === undefined) this.notes.remove(id); else if (typeof body === 'string') this.notes.edit(id, body); this.review(); }

  rows(file) { return (file.rows ??= diffRows(file.oldText ?? '', file.newText ?? '')); }

  /** The card an id stands for: one of the drawing, a changed method, or what a name in the code leads to: "class ..." or "method ...". */
  cardOf(id) {
    const { changed, linker } = this.model, [, kind, name] = /^(class|method) (.*)$/s.exec(id) ?? [];
    if (this.flow && Object.hasOwn(this.flow.cards, id)) return this.flow.cards[id];
    if (changed.has(id)) return this.builder.card(id);
    if (kind === 'class') return this.builder.classCard(name);
    return kind && (linker.method(name) || changed.has(name)) ? this.builder.card(name) : null;
  }

  /** Where the names in the code of a card or a changed file lead, for the lines as they are and as they were. */
  names({ card, file, version }) {
    const { linker, past, files, changed } = this.model, found = card !== undefined ? this.cardOf(card) : version === this.turn ? files[file] : null, path = found?.file ?? found?.path;
    if (!path || found.folder) return null;
    const change = files.find((one) => one.path === path || one.oldPath === path), old = change?.oldText != null ? namesIn(past(), change.oldPath) : null;
    for (const names of Object.values(old?.calls ?? {})) for (const [name, id] of Object.entries(names)) if (!linker.method(id.slice(7)) && !changed.has(id.slice(7))) delete names[name];
    return { now: namesIn(linker, change?.path ?? path), old };
  }

  /** Answers one message of the screen. Everything is asked for by id; an id that is not known is ignored. */
  answer(message) {
    if (message.type === 'memory') return this.send(this.memory());
    if (!this.model) return;
    this.builder.all = new Set(Array.isArray(message.all) ? message.all.map(String) : []); // what the user asked to see completely
    if (message.type === 'feature') {
      const feature = this.model.features.get(message.id);
      if (feature) this.show(message.id, this.builder.build(feature));
    } else if (message.type === 'explore') {
      const flow = this.explorer.build(String(message.id), Boolean(message.names));
      if (flow) this.show(message.id, flow); else this.send({ type: 'gone', id: message.id });
    } else if (message.type === 'method' && this.model.changed.has(message.id)) {
      this.send({ type: 'card', id: message.id, card: this.builder.card(message.id) });
    } else if (message.type === 'see') this.send({ type: 'seen', id: message.id, card: this.cardOf(String(message.id)) });
    else if (message.type === 'names') this.send({ type: 'names', of: message.of, ...this.names(message) });
    else if (message.type === 'file' && message.version === this.turn && this.model.files[message.id]) {
      const file = this.model.files[message.id], noted = this.notes.all.filter((note) => (note.at ?? null) === this.version && note.path === (note.side === 'old' ? file.oldPath : file.path));
      const keep = (row) => noted.some((note) => note.line === (note.side === 'old' ? row.old : row.line));
      this.send({ type: 'file', id: message.id, file: { refusal: refusal(file, this.compare.kind), path: file.path, oldPath: file.oldPath, state: file.state, binary: file.binary, ...count(this.rows(file)), rows: file.binary ? [] : shorten(this.rows(file), keep) } });
    } else if (message.type === 'tick') this.tick(message);
    else if (message.type === 'note') this.addNote({ ...message, path: undefined });
    else if (message.type === 'changeNote') this.changeNote(message.id, message.body);
  }

  show(asked, flow) { this.flow = flow; this.send({ type: 'flow', asked, flow }); }

  /** The place in the project that an id stands for: { path, line, change }. */
  place({ card, link, at, file, version, note }) {
    const noted = note !== undefined ? this.notes.all.find((one) => one.id === note) : null;
    if (noted) return { at: noted.at ?? null, path: noted.path, line: noted.line, old: noted.side === 'old', change: this.model?.files.find((one) => (noted.side === 'old' ? one.oldPath : one.path) === noted.path) };
    const found = card !== undefined ? this.model && this.cardOf(String(card)) : null;
    const line = link !== undefined ? this.flow?.links[link]?.at[at] : null;
    if (found?.folder) return null;
    if (found) return { path: found.file, line: found.line, change: this.model.files[found.fileId], ...(found.saved && found.gone && { old: true }) }; // a line that was removed is only in the old file
    if (line) return { path: line[0], line: line[1], change: this.model.files.find((one) => one.path === line[0]) };
    const change = version === this.turn ? this.model?.files[file] : null;
    return change ? { path: change.path, line: 1, change } : null;
  }
}

module.exports = { Session };

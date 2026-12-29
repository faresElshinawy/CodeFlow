// One project: reads it, answers the screen's questions and refreshes. Knows nothing about VS Code.

const { Index } = require('./code/index');
const { analyse } = require('./code/features');
const { FlowBuilder } = require('./code/flow');
const { diffRows, count, shorten } = require('./code/diff');

const shortName = (name) => name.split('\\').at(-1);

class Session {
  /** @param send gets every message for the screen */
  constructor(repository, php, send, wait = 300) {
    Object.assign(this, { repository, send, wait, from: 'HEAD', turn: 0, model: null, flow: null });
    this.index = new Index(php);
  }

  /** Waits for a quiet moment. Only the newest refresh may reach the screen. */
  refresh(wait = this.wait) {
    clearTimeout(this.timer);
    return new Promise((resolve) => { this.timer = setTimeout(() => this.read().then(resolve), wait); });
  }

  stop() { clearTimeout(this.timer); this.running?.abort(); this.turn++; }

  async read() {
    this.running?.abort();
    const turn = ++this.turn, running = this.running = new AbortController(), { signal } = running;
    this.send({ type: 'busy', on: true });
    try {
      const [changes, files] = await Promise.all([this.repository.changes(this.from, signal), this.repository.phpFiles(signal)]);
      let world = { now: new Map(), old: new Map() }, problem = null;
      try {
        world = await this.index.load(this.repository.root, files, changes.map(({ oldPath, oldText }) => ({ path: oldPath, text: oldText })), signal);
      } catch (error) {
        if (signal.aborted) return;
        problem = { text: error.code === 'ENOENT' ? 'PHP was not found, so the files are listed without links between them.' : `PHP could not read the code: ${error.message.split('\n')[0]}`, settings: true };
      }
      if (turn !== this.turn) return;
      this.model = analyse(world, changes);
      this.builder = new FlowBuilder(this.model);
      this.flow = null;
      this.send({ type: 'list', version: turn, list: this.list(), problem });
    } catch (error) {
      if (turn === this.turn && !signal.aborted) this.send({ type: 'failed', text: error.message.split('\n')[0] });
    } finally {
      if (turn === this.turn) this.send({ type: 'busy', on: false });
    }
  }

  list() {
    const { files, tests, listed, shared, other, otherFiles, changed } = this.model;
    const groups = new Map();
    for (const feature of listed) groups.set(feature.group, [...(groups.get(feature.group) ?? []), { id: feature.id, title: feature.title, route: `${feature.route.verb} ${feature.route.uri}` }]);
    const method = (key) => { const { owner, name, state, file } = changed.get(key); return { id: key, name: owner.startsWith('functions in ') ? `${name}()` : `${shortName(owner)}.${name}()`, state, path: file.path }; };
    return {
      from: this.from, tests,
      files: files.map((file, id) => ({ id, path: file.path, state: file.state, broken: Boolean(file.broken), ...(file.binary ? {} : count(this.rows(file))) })),
      groups: [...groups].map(([name, features]) => ({ name, features })).sort((a, b) => a.name.localeCompare(b.name)),
      shared: shared.map(({ key, features }) => ({ ...method(key), features: features.map(({ id, title, group }) => ({ id, title, group })) })),
      other: other.map(method), otherFiles: otherFiles.map((file) => files.indexOf(file)),
    };
  }

  rows(file) { return (file.rows ??= diffRows(file.oldText ?? '', file.newText ?? '')); }

  /** Answers one message of the screen. Everything is asked for by id; an id that is not known is ignored. */
  answer(message) {
    if (!this.model) return;
    if (message.type === 'feature') {
      const feature = this.model.features.get(message.id);
      if (feature) { this.flow = this.builder.build(feature); this.send({ type: 'flow', flow: this.flow }); }
    } else if (message.type === 'method' && this.model.changed.has(message.id)) {
      this.send({ type: 'card', id: message.id, card: this.builder.card(message.id) });
    } else if (message.type === 'file' && message.version === this.turn && this.model.files[message.id]) {
      const file = this.model.files[message.id];
      this.send({ type: 'file', id: message.id, file: { path: file.path, oldPath: file.oldPath, state: file.state, binary: file.binary, ...count(this.rows(file)), rows: file.binary ? [] : shorten(this.rows(file)) } });
    }
  }

  /** The place in the project that an id stands for: { path, line, change }. */
  place({ card, link, at, file, version }) {
    const found = card !== undefined ? this.flow?.cards[card] ?? (this.model?.changed.has(card) ? this.builder.card(card) : null) : null;
    const line = link !== undefined ? this.flow?.links[link]?.at[at] : null;
    if (found) return { path: found.file, line: found.line, change: this.model.files[found.fileId] };
    if (line) return { path: line[0], line: line[1], change: this.model.files.find((one) => one.path === line[0]) };
    const change = version === this.turn ? this.model?.files[file] : null;
    return change ? { path: change.path, line: 1, change } : null;
  }
}

module.exports = { Session };

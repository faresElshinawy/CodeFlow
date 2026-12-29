// One feature as cards, folded steps and links. The styles on the screen only draw this.

const { Linker, SCRIPT, callName } = require('./linker');
const { diffRows, count, toLines, closeGaps } = require('./diff');
const { shortName } = require('./features');

const MAX_UNCHANGED = 8, MAX_CALLERS = 6;
const MOST_SERVICES = 12, MOST_IN_COLUMN = 7, FEW_FILLERS = 3;
/** What an arrow says when it is more than a call. */
const WORDS = { makes: 'makes', runs: 'runs', extends: 'extends', 'is filled by': 'filled by', asks: 'asks' };
const MAIN = new Set(['service', 'own', 'contract']); // these get a card of their own
const NAMES = { observer: 'observer', validation: 'rule', response: 'resource', service: 'class', model: 'model', job: 'job', controller: 'controller', own: 'class', contract: 'interface', gate: 'check', command: 'command', helper: 'helper', script: 'script' };
const plural = (name) => (name === 'class' ? 'classes' : `${name}s`);

/** The end of a long address. The full one stands in the title. */
const shortUri = (uri) => {
  const parts = uri.split('/');
  while (parts.join('/').length > 30 && parts.length > 2) parts.splice(0, 1);
  const short = parts.join('/');
  return short === uri ? uri : short.replace(/^\//, '');
};

class FlowBuilder {
  constructor(model) {
    Object.assign(this, model);
    this.controllers = new Set([...this.features.values()].filter((feature) => feature.route?.controller).map((feature) => feature.route.controller.toLowerCase())); // in any folder
  }

  /** How many of something are drawn at first. `all` holds the names of what the user asked to see completely. */
  limit(name, first) { return this.all?.has(name) ? Infinity : first; }

  source(key) {
    const removed = this.changed.get(key)?.state === 'deleted';
    return { linker: removed ? this.before : this.linker, removed };
  }

  type(owner) {
    if (owner.kind === 'class' && (/\\Middleware\\/.test(owner.name) || this.linker.isPolicy(owner.name))) return 'gate';
    if (owner.kind === 'functions' || this.helpers.has(owner.name.toLowerCase())) return 'helper';
    const { name } = owner, { linker } = this;
    if (linker.is(name, 'request') || linker.is(name, 'rule')) return 'validation';
    if (linker.is(name, 'resource')) return 'response';
    if (linker.is(name, 'model') || owner.kind === 'enum' || /\\Models\\/.test(name)) return 'model';
    if (/\\Observers\\/.test(name) || [...linker.observers.values()].some((list) => list.includes(name))) return 'observer';
    if (linker.is(name, 'command')) return 'command';
    if (linker.is(name, 'mail') || linker.is(name, 'notification')) return 'job';
    if (linker.is(name, 'job') || /\\(Jobs|Listeners)\\/.test(name)) return 'job';
    if (/\\Controllers\\/.test(name) || this.controllers.has(name.toLowerCase())) return 'controller';
    if (owner.kind === 'interface') return 'contract';
    return owner.kind === 'class' && !owner.abstract && /\\Services?\\|Services?$/i.test(name) ? 'service' : 'own';
  }

  /** What stands above the name of a class, if its type does not say it already: what it is, and its folder. */
  label(owner) {
    const kind = { interface: 'Interface', trait: 'Trait', enum: 'Enum' }[owner.kind];
    if (kind) return kind;
    if (this.type(owner) === 'gate') return this.linker.isPolicy(owner.name) ? 'Policy' : 'Middleware';
    for (const [what, label] of [['mail', 'Mail'], ['notification', 'Notification']]) if (this.linker.is(owner.name, what)) return this.linker.is(owner.name, 'queued') ? `${label}, queued` : label;
    if (this.type(owner) !== 'own') return undefined;
    const folder = owner.name.split('\\').slice(1, -1).at(-1);
    return owner.abstract ? 'Abstract class' : folder ? `Class · ${folder}` : 'Class';
  }

  /** Gets a card of its own: a service, and in plain PHP also a function of another file. */
  isMain(key, start) {
    const { class: owner } = this.linker.method(key), type = this.type(owner);
    return MAIN.has(type) || (type === 'helper' && start.startsWith('functions in ') && !this.helpers.has(owner.name.toLowerCase()) && !start.startsWith(`${owner.name.toLowerCase()}::`));
  }

  line(file, number) { return (toLines(this.linker.files.get(file)?.text)[number - 1] ?? '').trim(); }

  /** A card for a method. Its code has "+", "-" or " " before each line. */
  card(key, more = {}) {
    const { linker, removed } = this.source(key), { class: owner, method, file } = linker.method(key), change = this.changed.get(key);
    const rows = change ? diffRows(change.oldText, change.newText, method.line, change.oldLine) : toLines(linker.files.get(file).text).slice(method.line - 1, method.end).map((text, index) => ({ sign: ' ', line: method.line + index, text }));
    const indent = Math.min(...rows.filter((row) => row.text.trim()).map((row) => row.text.match(/^\s*/)[0].length));
    return {
      flow: removed ? null : `method ${key}`, label: owner.kind === 'functions' ? (method.name === SCRIPT ? undefined : 'Function') : this.label(owner), type: method.name === SCRIPT ? 'script' : this.type(owner), name: owner.kind === 'functions' ? file.split('/').at(-1) : shortName(owner.name), method: callName(method.name), file, line: method.line,
      code: (method.name === SCRIPT ? closeGaps(rows) : rows.map((row) => row.sign + row.text.slice(indent))).join('\n'),
      ...(change && { key, state: change.state, oldLine: change.oldLine, ...count(rows) }), gone: removed, fileId: this.files.findIndex((one) => one.path === file || one.oldPath === file), unknown: linker.steps(key).unknown, ...more,
    };
  }

  /** A card for a whole class, with its code. A class that is gone is shown as it was. */
  classCard(name) {
    const now = this.linker.class(name), found = now ?? this.past().class(name);
    if (!found || found.kind === 'functions') return null;
    const { file, line, end } = found, fileId = this.files.findIndex((one) => (now ? one.path : one.oldPath) === file), change = this.files[fileId];
    const all = change ? (change.rows ??= diffRows(change.oldText ?? '', change.newText ?? '')) : null, at = (number) => all.findIndex((row) => row.line === number);
    const rows = !all ? toLines(this.linker.files.get(file).text).slice(line - 1, end).map((text) => ({ sign: ' ', text })) : now ? all.slice(at(line), at(end) + 1) : all.filter((row) => row.sign === '-' && row.old >= line && row.old <= end);
    return { isClass: true, label: this.label(found), type: this.type(found), name: shortName(found.name), method: '', file, line, code: rows.map((row) => row.sign + row.text).join('\n'), oldLine: rows.find((row) => row.old)?.old ?? null, gone: !now, fileId, unknown: 0, flow: now ? `file ${file}` : null };
  }

  /** The steps of a method. Unchanged methods of the same class are replaced by what they do. */
  stepsOf(key, seen = new Set([key])) {
    const own = key.slice(0, key.lastIndexOf('::'));
    return this.linker.steps(key).flatMap((step) => {
      const found = { ...step, from: key };
      if (step.kind !== 'calls' || step.to.slice(0, step.to.lastIndexOf('::')) !== own) return [found];
      if (seen.has(step.to)) return [];
      seen.add(step.to);
      return [...(this.changed.has(step.to) ? [found] : []), ...this.stepsOf(step.to, seen)];
    });
  }

  at(step) { const { file } = this.linker.method(step.from); return [file, step.line, this.line(file, step.line)]; }

  build(feature) {
    const { linker } = this, { route } = feature, cards = {}, links = new Map(), owners = new Map();
    const columns = [route ? ['route'] : [], [], [], [], [], []], middle = [];
    if (route) cards.route = { type: 'route', name: `${route.file.split('/').at(-1)}:${route.line}`, method: `${route.verb} ${shortUri(route.uri)}`, file: route.file, line: route.line, code: ` ${this.line(route.file, route.line)}`, fileId: this.files.findIndex((file) => file.path === route.file), unknown: 0, missing: feature.missing && `${shortName(route.controller)}.${route.method ?? ''}()` };

    const link = (from, to, kind, at) => {
      const id = `${from} ${to}`, found = links.get(id) ?? { from, to, kind, at: [] };
      if (at && !found.at.some((one) => one[0] === at[0] && one[1] === at[1])) found.at.push(at);
      links.set(id, found);
    };
    /** Adds a card once, and remembers which methods it stands for. */
    const place = (id, column, make, keys) => {
      if (!cards[id]) { cards[id] = { ...make(), keys: [] }; columns[column].push(id); }
      for (const key of keys) { if (!cards[id].keys.includes(key)) cards[id].keys.push(key); if (!owners.has(key)) owners.set(key, id); }
      return id;
    };
    const classOf = (key) => key.slice(0, key.lastIndexOf('::'));

    if (feature.key) {
      const { keys: gates = [], others = [] } = feature.middleware ?? {};
      if (gates.length) { // what runs before anything else
        const [first] = gates, many = gates.length > 1, line = [route.file, route.line, this.line(route.file, route.line)];
        place('middleware', 0, () => (many ? { several: true, type: 'gate', label: 'Middleware', name: `${gates.length} checks`, method: 'before the controller', file: route.file, line: route.line, code: ` ${line[2]}`, fileId: this.files.findIndex((file) => file.path === route.file), unknown: 0 } : this.card(first)), gates);
        cards.middleware.note = `${many ? 'These run first, in this order. ' : ''}${others.length ? `From packages: ${others.join(', ')}.` : ''}`.trim() || undefined;
        link('route', 'middleware', 'passes', line);
      } else if (others.length) cards.route.note = `Middleware from packages: ${others.join(', ')}.`;
      const entry = gates.length ? 'middleware' : 'route';
      const requests = !route ? [] : linker.requests(feature.key).filter((request) => request.methods.length).map(({ name, methods }) => {
        const main = methods.find((key) => this.changed.has(key)) ?? methods[0];
        const id = place(classOf(main), 0, () => this.card(main), [main, ...methods.filter((key) => key !== main && this.changed.has(key))]);
        link(entry, id, 'handles', [route.file, route.line, this.line(route.file, route.line)]);
        return { id, name };
      });
      const start = linker.method(feature.key), controller = place(classOf(feature.key), 1, () => this.card(feature.key), [feature.key]);
      const signature = [start.file, start.method.line, this.line(start.file, start.method.line)];
      for (const { id } of requests) link(id, controller, 'handles', signature);
      if (!route) this.callers(feature.key, controller, { cards, columns, link });
      else if (!requests.length) link(entry, controller, 'handles', [route.file, route.line, this.line(route.file, route.line)]);

      const steps = this.stepsOf(feature.key), services = [];
      const used = steps.filter((step) => step.kind === 'calls' && this.isMain(step.to, feature.key) && !step.own), names = [...new Set(used.map((step) => classOf(step.to)))];
      const isChanged = new Set(used.filter((step) => this.changed.has(step.to)).map((step) => classOf(step.to))), first = new Set(names.sort((a, b) => isChanged.has(b) - isChanged.has(a)).slice(0, MOST_SERVICES)); // the others stand under the card
      for (const step of used) {
        if (!first.has(classOf(step.to))) continue;
        const id = place(classOf(step.to), 2, () => this.card(step.to, { via: step.via }), [step.to]);
        link(controller, id, 'calls', this.at(step));
        if (!services.includes(id)) services.push(id);
      }
      const outcomes = (from, list) => {
        for (const step of list) {
          if (step.kind === 'saves') {
            const id = place(`saved ${step.model}`, 3, () => this.saved(step), step.observers);
            link(from, id, 'saves', this.at(step));
          } else if (step.kind === 'queues' || step.kind === 'triggers') {
            const label = step.kind === 'triggers' ? `Listener of ${shortName(step.event)}` : step.after ? 'Job, queued after commit' : 'Job';
            if (classOf(step.to) !== from) link(from, place(classOf(step.to), 3, () => this.card(step.to, { label }), [step.to]), step.kind, this.at(step));
          } else if (step.kind === 'sends' && classOf(step.to) !== from) link(from, place(classOf(step.to), 3, () => this.card(step.to), [step.to, ...step.also.filter((key) => this.changed.has(key))]), step.queued ? 'queues' : 'sends', this.at(step));
          else if (step.kind === 'answers' && classOf(step.to) !== from) link(from, place(classOf(step.to), 3, () => this.card(step.to), [step.to]), 'answers', this.at(step));
        }
      };
      outcomes(controller, steps);
      for (const id of services) outcomes(id, cards[id].keys.flatMap((key) => this.stepsOf(key)));
      this.relations([controller, ...services], { cards, columns, place, link });
      this.folds(cards, owners, { controller });
    }

    const used = columns.map((ids, column) => ({ ids, column })).filter(({ ids }) => ids.length);
    for (const { ids, column } of used) middle.push(column === 0 && route ? ids[Math.min(cards.middleware ? 2 : 1, ids.length - 1)] : ids[Math.floor((ids.length - 1) / 2)]);
    for (const card of Object.values(cards)) delete card.keys;
    return withStory(this, { id: feature.id, title: feature.title, route: route ? `${route.verb} ${route.uri}` : feature.subtitle, cards, columns: used.map(({ ids }) => ids), middle, links: [...links.values()].map((one) => (WORDS[one.kind] ? { ...one, label: WORDS[one.kind] } : one)) }, feature);
  }

  /**
   * What the main classes are connected to: the classes they use, the classes behind an interface, who makes them and what they
   * are built on. A full column takes no more cards: the rest stands in a row under the card that uses it.
   */
  relations(main, { cards, columns, place, link }) {
    const { linker } = this, classOf = (key) => key.slice(0, key.lastIndexOf('::')), columnOf = (id) => columns.findIndex((ids) => ids.includes(id));
    const isOpen = (key) => Boolean(linker.method(key)?.method.open), touched = (name) => [...(linker.class(name)?.methods.keys() ?? [])].some((method) => this.changed.has(`${name}::${method}`));
    const has = (column) => column < columns.length && columns[column].length < MOST_IN_COLUMN;

    /** A class stands to the right of the interface it fills, also when something calls it directly. */
    const behind = (name) => { const found = Object.keys(cards).filter((id) => (cards[id].keys ?? []).some((key) => isOpen(key) && linker.fillers(key).some((one) => classOf(one) === name))).map(columnOf); return found.length ? Math.max(...found) : null; };

    // Open methods first, then changed classes, then the others.
    for (const [round, wanted] of [isOpen, (key) => touched(classOf(key)), () => true].entries()) for (const id of main) for (const step of cards[id].keys.flatMap((key) => this.stepsOf(key))) {
      if ((step.kind !== 'calls' && step.kind !== 'runs') || step.own || !linker.method(step.to) || !this.isMain(step.to, '')) continue;
      const to = classOf(step.to), column = (behind(to) ?? columnOf(id)) + 1;
      if (to === id || main.includes(to) || (!cards[to] && (!wanted(step.to) || !has(column)))) continue;
      if (round === 2 && !cards[to] && columns[column].length >= FEW_FILLERS + 1) continue; // many small helpers would hide the rest
      link(id, place(to, column, () => this.card(step.to, { via: step.via }), [step.to]), step.kind, this.at(step));
    }

    // A policy that is asked stands beside the classes that are used.
    for (const id of main) for (const step of cards[id].keys.flatMap((key) => this.stepsOf(key))) {
      const to = step.kind === 'asks' && classOf(step.to), column = columnOf(id) + 1;
      if (to && to !== id && (cards[to] || has(column) || this.changed.has(step.to))) link(id, place(to, column, () => this.card(step.to), [step.to]), 'asks', this.at(step));
    }

    for (const id of Object.keys(cards)) for (const key of (cards[id].keys ?? []).filter(isOpen)) {
      const fills = linker.steps(key).map((step) => ({ ...step, from: key })), first = [...fills].sort((a, b) => touched(classOf(b.to)) - touched(classOf(a.to)));
      for (const step of first.filter((one, index) => touched(classOf(one.to)) || (first.length <= FEW_FILLERS ? true : index < FEW_FILLERS - 1))) {
        const to = classOf(step.to), column = columnOf(id) + 1;
        if (to === id || (!cards[to] && !has(column))) continue;
        link(id, place(to, column, () => this.card(step.to), [step.to]), 'is filled by', this.at(step));
      }
    }

    // Who makes a class that is drawn, and what it is built on.
    for (const id of Object.keys(cards)) {
      const { keys, saved } = cards[id];
      if (!keys || saved || id === 'route') continue;
      for (const step of keys.flatMap((key) => this.stepsOf(key))) {
        const made = step.kind === 'makes' ? step.made.toLowerCase() : step.kind === 'creates' ? classOf(step.to) : null;
        if (made && made !== id && cards[made] && !linker.is(linker.class(made)?.name, 'thrown')) link(id, made, 'makes', this.at(step));
      }
      const parent = linker.class(id)?.parent, base = parent && linker.class(parent), wide = columnOf(id) + 1;
      if (!base || !MAIN.has(this.type(base)) || !MAIN.has(cards[id].type)) continue;
      const to = base.name.toLowerCase(), tells = touched(to) || [...base.methods.values()].some((method) => method.open); // a parent that all classes share says nothing about this one
      if (!cards[to] && (!tells || wide < 3 || !has(wide))) continue;
      const { file, line } = linker.class(id);
      link(id, place(to, wide, () => this.classCard(to), []), 'extends', [file, line, this.line(file, line)]);
    }
  }

  /** The methods that lead to a method, on the left of it. */
  callers(key, card, { cards, columns, link }) {
    const own = key.slice(0, key.lastIndexOf('::')), classes = new Map();
    for (const { from, step } of this.linker.users().get(key) ?? []) {
      const name = from.slice(0, from.lastIndexOf('::'));
      if (from === key) continue;
      classes.set(name, [...(classes.get(name) ?? []), { from, step }]);
    }
    const all = [...classes], shown = all.slice(0, MAX_CALLERS), rest = all.slice(MAX_CALLERS).flatMap(([, uses]) => [...new Set(uses.map(({ from }) => from))]);
    for (const [name, uses] of shown) {
      const id = name === own ? `caller ${name}` : `user ${name}`, methods = [...new Set(uses.map(({ from }) => from))];
      cards[id] = this.card(methods[0]);
      columns[0].push(id);
      if (methods.length > 1) this.group(cards, id, 'users', methods.slice(1), `+${methods.length - 1} ${methods.length === 2 ? 'method' : 'methods'}`, 'Hide methods');
      for (const { from, step } of uses) link(id, card, step.kind === 'saves' ? 'saves, which runs' : step.kind, this.at({ from, line: step.line }));
    }
    if (rest.length) this.group(cards, card, 'users', rest, `+${rest.length} more that use it`, 'Hide more that use it', 30);
  }

  /** Puts methods in a list under a card. */
  group(cards, id, name, keys, closed, opened, first = Infinity) {
    const shown = keys.slice(0, this.limit(`${id} ${name}`, first));
    for (const key of shown) cards[key] ??= this.card(key);
    (cards[id].groups ??= []).push({ name, ids: shown, closed, opened, more: keys.length - shown.length });
  }

  /** A saved model has no method in the app: its card shows the lines that save it. */
  saved(step) {
    const owner = this.linker.class(step.model), [file, line, code] = this.at(step);
    return { saved: true, type: 'model', label: 'Model, saved', name: shortName(step.model), method: `${step.name}()`, file, line, code: ` ${code}`, note: 'Laravel saves the model here:', fileId: this.files.findIndex((one) => one.path === file), modelFile: owner?.file, unknown: 0 };
  }

  /** Everything that has no card of its own goes under the card that uses it. */
  folds(cards, owners, { controller }) {
    const main = new Set(Object.keys(cards)), rows = new Map([...main].map((id) => [id, []]));
    const add = (owner, key) => { if (owners.has(key)) return; owners.set(key, owner); rows.get(owner).push(key); };

    for (const id of main) {
      const { keys } = cards[id];
      if (!keys) continue;
      if (cards[id].saved) { for (const key of keys) rows.get(id).push(key); continue; }
      for (const key of keys.slice(cards[id].several ? 0 : 1)) rows.get(id).push(key);
      if (id === 'middleware') continue; // what it does itself is another story: a click on it tells that
      for (const key of keys) for (const step of this.stepsOf(key)) {
        if (step.kind === 'saves') { if (id !== controller) for (const to of step.observers) add(id, to); continue; }
        if (!step.to || (step.kind === 'creates' && !this.changed.has(step.to))) continue;
        if (!main.has(step.to.slice(0, step.to.lastIndexOf('::'))) || this.changed.has(step.to)) add(id, step.to);
      }
    }

    // Changed code further away, found from the card that is nearest to it. Removed code is found in the old version.
    const deep = new Map([...main].map((id) => [id, []]));
    for (const [world, wanted] of [[this.linker, (key) => this.changed.has(key)], [this.before, (key) => this.changed.get(key)?.state === 'deleted']]) {
      if (!world) continue;
      const from = new Map(owners), queue = [...from.keys()].filter((key) => world.method(key));
      for (let index = 0; index < queue.length; index++) for (const step of world.steps(queue[index])) for (const to of Linker.targets(step)) {
        if (from.has(to)) continue;
        from.set(to, from.get(queue[index]));
        queue.push(to);
        if (wanted(to)) { deep.get(from.get(to)).push(to); owners.set(to, from.get(to)); }
      }
    }

    for (const id of main) {
      const all = rows.get(id), changed = all.filter((key) => this.changed.has(key)), same = all.filter((key) => !this.changed.has(key));
      const shown = [...changed, ...same.slice(0, Math.max(0, this.limit(id, MAX_UNCHANGED) - changed.length))];
      const put = (key) => { cards[key] ??= this.card(key); return key; };
      if (shown.length) {
        const types = new Set(shown.map((key) => this.type(this.source(key).linker.method(key).class)));
        const name = types.size === 1 ? NAMES[[...types][0]] : 'step';
        Object.assign(cards[id], { folds: shown.map(put), foldCount: all.length, foldName: name, foldPlural: plural(name), more: all.length - shown.length });
      }
      if (deep.get(id).length) cards[id].deep = deep.get(id).map(put);
    }
  }
}

/** Adds what the flowchart and the sequence diagram need. */
function withStory(builder, flow, feature) {
  if (!feature.key) return flow;
  const { Story } = require('./story'), story = Object.assign(new Story(builder, flow), { gates: feature.middleware?.keys });
  return Object.assign(flow, { chart: story.chart(feature.key, feature.route), sequence: story.sequence(feature.key, feature.route) });
}

module.exports = { withStory, FlowBuilder, MAIN, TYPES: ['route', ...Object.keys(NAMES)] };

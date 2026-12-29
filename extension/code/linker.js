// Joins the facts of all files: which method does a call lead to? PHP does not care about upper and lower case in
// class and method names, so everything is looked up in lower case. A method's key is "class::method".

const RELATION_ENDS_IN_ONE = new Set(['find', 'findorfail', 'first', 'firstorfail', 'create', 'firstorcreate', 'firstornew', 'updateorcreate', 'sole', 'make', 'forcecreate', 'findornew', 'firstwhere']);
const QUERY_IS_OVER = new Set(['get', 'pluck', 'count', 'exists', 'doesntexist', 'paginate', 'simplepaginate', 'value', 'sum', 'avg', 'update', 'delete', 'insert', 'max', 'min', 'chunk', 'each', 'cursor', 'all', 'toarray']);
const ONE_OF_LIST = new Set(['first', 'last', 'find', 'firstwhere', 'firstorfail', 'findorfail', 'sole', 'pop', 'shift', 'random', 'get']);
const SAME_LIST = new Set(['all', 'filter', 'reject', 'where', 'wherein', 'wherenotin', 'wherenotnull', 'values', 'sortby', 'sortbydesc', 'sort', 'unique', 'take', 'skip', 'slice', 'load', 'loadmissing', 'fresh', 'each', 'merge', 'concat', 'push', 'reverse', 'keyby', 'only', 'except', 'diff', 'intersect']);
const GIVES_LIST = new Set(['get', 'all', 'paginate', 'simplepaginate', 'cursor']);
const SAME_MODEL = new Set(['refresh', 'load', 'loadmissing', 'fresh', 'fill', 'replicate', 'withoutrelations', 'setrelation']);
const CREATED = ['creating', 'created', 'saving', 'saved'], UPDATED = ['updating', 'updated', 'saving', 'saved'];
/** Saving one model runs these observer methods. */
const EVENTS = { update: UPDATED, updateorfail: UPDATED, save: [...new Set([...CREATED, ...UPDATED])], push: [...new Set([...CREATED, ...UPDATED])], create: CREATED, forcecreate: CREATED, firstorcreate: CREATED, updateorcreate: [...new Set([...CREATED, ...UPDATED])], delete: ['deleting', 'deleted'], forcedelete: ['deleting', 'deleted', 'forceDeleting', 'forceDeleted'], restore: ['restoring', 'restored'] };
const CREATES_ON_QUERY = new Set(['create', 'forcecreate', 'firstorcreate', 'updateorcreate']);

const REQUEST_METHODS = ['rules', 'prepareForValidation', 'authorize', 'withValidator', 'after', 'passedValidation', 'messages', 'attributes'];
const FRAMEWORK = {
  model: /^Illuminate\\(Database\\Eloquent\\(Model|Relations\\(Morph)?Pivot)|Foundation\\Auth\\User)$/,
  request: /^Illuminate\\Foundation\\Http\\FormRequest$/,
  resource: /^Illuminate\\Http\\Resources\\Json\\/,
  rule: /^Illuminate\\Contracts\\Validation\\/,
  job: /^Illuminate\\(Contracts\\Queue\\ShouldQueue|Foundation\\Bus\\Dispatchable)$/,
};
const { Paths } = require('./files');
const SCRIPT = '(script)'; // the name of the code outside functions
const RULE_METHODS = ['validate', 'passes', '__invoke'];

class Linker {
  /** @param files Map(path -> { facts, text }) */
  constructor(files) {
    this.files = files;
    this.classes = new Map(); this.functions = new Map(); this.bindings = new Map(); this.observers = new Map(); this.listeners = new Map();
    this.methodNames = new Set(); this.known = new Map(); this.stepsOf = new Map(); this.paths = new Paths(files.keys());
    const add = (map, key, value) => { const list = map.get(key.toLowerCase()) ?? []; if (!list.includes(value)) list.push(value); map.set(key.toLowerCase(), list); };

    for (const [file, { facts }] of files) {
      for (const found of facts?.classes ?? []) {
        const methods = new Map(found.methods.map((method) => [method.name.toLowerCase(), method]));
        this.classes.set(found.name.toLowerCase(), { ...found, file, methods });
        for (const name of methods.keys()) this.methodNames.add(name);
      }
      if (facts?.functions.length || facts?.script) {
        const name = `functions in ${file}`, methods = new Map([...facts.functions, ...(facts.script && !facts.routes.length ? [facts.script] : [])].map((method) => [method.name.toLowerCase(), method]));
        this.classes.set(name.toLowerCase(), { name, kind: 'functions', file, line: 1, parent: null, interfaces: [], traits: [], properties: {}, methods });
        for (const method of methods.keys()) if (method !== SCRIPT) this.functions.set(method, `${name.toLowerCase()}::${method}`);
      }
      for (const [from, to] of facts?.bindings ?? []) this.bindings.set(from.toLowerCase(), to);
      for (const [model, observer] of facts?.observers ?? []) if (observer) add(this.observers, model, observer);
      for (const [event, listener] of facts?.listeners ?? []) add(this.listeners, event, listener);
    }
  }

  class(name) { return name ? this.classes.get(name.toLowerCase()) : undefined; }

  /** { class, method, file } of a key. */
  method(key) {
    const at = key.lastIndexOf('::'), owner = this.classes.get(key.slice(0, at)), method = owner?.methods.get(key.slice(at + 2));
    return method && { class: owner, method, file: owner.file };
  }

  /** The key of a method, looked up in the class, its traits and its parents. */
  find(name, method, seen = new Set()) {
    if (!name || !method) return null;
    const bound = this.bindings.get(name.toLowerCase());
    const found = this.class(bound && !seen.size ? bound : name);
    if (!found || seen.has(found)) return null;
    seen.add(found);
    const lower = method.toLowerCase();
    if (found.methods.has(lower)) return `${found.name.toLowerCase()}::${lower}`;
    for (const next of [...found.traits, found.parent, ...(found.kind === 'interface' ? found.interfaces : [])]) {
      const key = this.find(next, method, seen);
      if (key) return key;
    }
    return null;
  }

  property(name, property) {
    for (let found = this.class(name), hops = 0; found && hops < 20; found = this.class(found.parent), hops++) {
      if (found.properties[property]) return { type: found.properties[property], self: found.name };
      for (const trait of found.traits) { const type = this.class(trait)?.properties[property]; if (type) return { type, self: found.name }; }
    }
    return null;
  }

  /** Is the class one of Laravel's models, requests, ...? */
  is(name, what) {
    const id = `${what} ${name}`;
    if (!this.known.has(id)) {
      this.known.set(id, false); // stops a class that extends itself
      const found = this.class(name);
      this.known.set(id, FRAMEWORK[what].test(name ?? '') || Boolean(found && [found.parent, ...found.interfaces, ...found.traits].some((next) => next && this.is(next, what))));
    }
    return this.known.get(id);
  }

  /** Is every parent of the class in the project, apart from Laravel's own controller? Else a method may come from a package. */
  ownsAll(name) { const found = this.class(name); return Boolean(found) && [found.parent, ...found.traits].every((next) => !next || /^Illuminate\\/.test(next) || this.ownsAll(next)); }

  relation(model, name) { const key = this.find(model, name); return key && this.method(key).method.relation; }

  /** The class of a described value. "?X" is a query for X, "*X" a list of X, null is not known. */
  typeOf(value, self, depth = 0) {
    if (!value || depth > 24) return null;
    const next = (inner, owner = self) => this.typeOf(inner, owner, depth + 1);
    const [kind, first, second] = value;
    if (kind === 'this') return self;
    if (kind === 'class') return first === 'self' || first === 'static' ? self : first === 'parent' ? this.class(self)?.parent ?? null : first;
    if (kind === 'list') return `*${first}`;
    if (kind === 'item') { const list = next(first); return list?.[0] === '*' ? list.slice(1) : null; }
    if (kind === 'any') { for (const option of value.slice(1)) { const type = next(option); if (type) return type; } return null; }
    if (kind === 'func') { const key = this.functions.get(first.toLowerCase()); return key ? next(this.method(key).method.returns, null) : null; }

    if (kind === 'prop') {
      const owner = next(first);
      if (!owner || '?*'.includes(owner[0])) return null;
      const property = this.property(owner, second);
      if (property) return next(property.type, property.self);
      const relation = this.is(owner, 'model') && this.relation(owner, second);
      return relation ? `${relation[1] ? '*' : ''}${relation[0]}` : null;
    }

    const owner = kind === 'static' ? next(['class', first]) : next(first), name = second.toLowerCase();
    if (!owner) return null;
    if (owner[0] === '*') return ONE_OF_LIST.has(name) ? owner.slice(1) : SAME_LIST.has(name) ? owner : null;
    if (owner[0] === '?') {
      const model = owner.slice(1);
      return RELATION_ENDS_IN_ONE.has(name) ? model : GIVES_LIST.has(name) ? `*${model}` : QUERY_IS_OVER.has(name) ? null : owner;
    }
    const key = this.find(owner, second), model = this.is(owner, 'model');
    if (key) {
      const { method, class: declared } = this.method(key);
      if (method.relation && model) return `?${method.relation[0]}`;
      const returned = method.returns;
      return returned?.[0] === 'class' && ['self', 'static'].includes(returned[1]) ? owner : next(returned, declared.kind === 'trait' ? owner : declared.name);
    }
    if (!model) return null;
    if (kind === 'call' && SAME_MODEL.has(name)) return owner;
    if (kind === 'call' && EVENTS[name]) return null;
    return RELATION_ENDS_IN_ONE.has(name) ? owner : GIVES_LIST.has(name) ? `*${owner}` : QUERY_IS_OVER.has(name) ? null : `?${owner}`;
  }

  /**
   * What a method does: { kind, to, line, via } with kind calls, creates, answers, validates, queues or triggers, and
   * { kind: 'saves', model, name, observers, line }. `unknown` counts calls that may lead to the app but have no known class.
   */
  steps(key) {
    const known = this.stepsOf.get(key);
    if (known) return known;
    const steps = [];
    steps.unknown = 0;
    this.stepsOf.set(key, steps);
    const found = this.method(key);
    if (!found) return steps;
    const self = found.class.kind === 'functions' ? null : found.class.name;
    let place = 0; // where in the file the step stands
    const push = (kind, to, line, more) => { if (to) steps.push({ kind, to, line, place, ...more }); };

    const send = (type, line, after) => {
      if (!type || '?*'.includes(type[0])) return;
      const listeners = this.listeners.get(type.toLowerCase());
      if (listeners) for (const listener of listeners) push('triggers', this.find(listener, 'handle') ?? this.find(listener, '__invoke'), line, { event: type });
      else push('queues', this.find(type, 'handle') ?? this.find(type, '__invoke'), line, { after });
    };
    const save = (model, name, line, quiet) => {
      const observers = quiet ? [] : (this.observers.get(model.toLowerCase()) ?? []).flatMap((observer) => EVENTS[name.toLowerCase()].map((event) => this.find(observer, event))).filter(Boolean);
      steps.push({ kind: 'saves', model, name, line, place, observers: [...new Set(observers)] });
    };

    for (const [index, [kind, ...rest]] of found.method.steps.entries()) {
      place = found.method.places[index];
      if (kind === 'func') push('calls', this.functions.get(rest[0].toLowerCase()), rest[1]);
      else if (kind === 'include') push('includes', this.script(this.paths.find(found.file, rest[0])), rest[1]);
      else if (kind === 'send') send(this.typeOf(rest[0], self), rest[1], rest[2]);
      else if (kind === 'new') {
        const [name, line] = [this.typeOf(['class', rest[0]], self), rest[1]];
        if (this.is(name, 'resource')) push('answers', this.find(name, 'toArray'), line);
        else if (this.is(name, 'rule')) for (const method of RULE_METHODS) push('validates', this.find(name, method), line);
        else push('creates', this.find(name, '__construct'), line);
      } else {
        const isStatic = kind === 'static';
        const [receiver, name, line, quiet, after] = rest;
        const lower = name.toLowerCase(), type = isStatic ? this.typeOf(['class', receiver], self) : this.typeOf(receiver, self);
        if (!type) { if (this.methodNames.has(lower)) steps.unknown++; continue; }
        if (type[0] === '*') continue; // a method of Laravel's collection
        const query = type[0] === '?', target = query ? type.slice(1) : type, model = this.is(target, 'model');
        const to = query ? this.find(target, `scope${name}`) : this.find(target, name) ?? (model ? this.find(target, `scope${name}`) : null);
        const called = to && !query && this.method(to).class.name.toLowerCase() !== target.toLowerCase() && this.bindings.has(target.toLowerCase()) ? { via: target.split('\\').at(-1) } : {};
        if (to) push('calls', to, line, { ...called, own: !isStatic && receiver?.[0] === 'this' });
        else if (isStatic && lower.startsWith('dispatch')) send(target, line, after);
        else if (isStatic && this.is(target, 'resource')) push('answers', this.find(target, 'toArray'), line);
        else if (model && EVENTS[lower] && (query || isStatic ? CREATES_ON_QUERY.has(lower) : true)) save(target, name, line, quiet);
      }
    }
    return steps;
  }

  /** Who leads to a method: Map(key -> [{ from, step }]), for the whole project. */
  users() {
    if (this.usedBy) return this.usedBy;
    this.usedBy = new Map();
    for (const from of this.keys()) for (const step of this.steps(from)) for (const to of Linker.targets(step)) {
      if (!this.usedBy.has(to)) this.usedBy.set(to, []);
      this.usedBy.get(to).push({ from, step });
    }
    return this.usedBy;
  }

  *keys() { for (const [name, { methods }] of this.classes) for (const method of methods.keys()) yield `${name}::${method}`; }

  /** The key of the code outside functions in a file, if it has any. */
  script(file) { const key = file && `functions in ${file.toLowerCase()}::${SCRIPT}`; return key && this.method(key) ? key : null; }

  /** All include and require lines, also of files that only hold classes or functions: [{ from, to, line }]. */
  includes() {
    return (this.included ??= [...this.files].flatMap(([from, { facts }]) => [facts?.script, ...(facts?.functions ?? []), ...(facts?.classes ?? []).flatMap((found) => found.methods)]
      .flatMap((method) => (method?.steps ?? []).filter(([kind]) => kind === 'include').map(([, written, line]) => ({ from, to: this.paths.find(from, written), line }))).filter(({ to }) => to)));
  }

  /** The keys a step leads to. */
  static targets(step) { return step.kind === 'saves' ? step.observers : [step.to]; }

  /** The form requests of a controller method, with the methods that Laravel calls on them. */
  requests(key) {
    return (this.method(key)?.method.takes ?? []).filter((name) => this.is(name, 'request') && this.class(name))
      .map((name) => ({ name, methods: REQUEST_METHODS.map((method) => this.find(name, method)).filter(Boolean) }));
  }

  /** Every method reached from the given ones: Map(key -> number of steps). */
  reach(starts) {
    const depth = new Map(starts), queue = [...depth.keys()];
    for (let index = 0; index < queue.length; index++) {
      for (const step of this.steps(queue[index])) for (const to of Linker.targets(step)) {
        if (!depth.has(to)) { depth.set(to, depth.get(queue[index]) + 1); queue.push(to); }
      }
    }
    return depth;
  }
}

/** "cancel()", or "whole script" for code outside functions. */
const callName = (name) => (name === SCRIPT ? 'whole script' : `${name}()`);

module.exports = { Linker, SCRIPT, callName };

// Joins the facts of all files: which method does a call lead to? PHP does not care about upper and lower case in
// class and method names, so everything is looked up in lower case. A method's key is "class::method".

const { posix } = require('path');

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
  thrown: /^(\w*(Exception|Error)|Throwable)$|^(Illuminate|Symfony|Psr)\\.*Exception$/,
  mail: /^Illuminate\\(Mail\\Mailable|Contracts\\Mail\\Mailable)$/,
  notification: /^Illuminate\\Notifications\\Notification$/,
  command: /^Illuminate\\Console\\Command$/,
  queued: /^Illuminate\\Contracts\\Queue\\ShouldQueue$/,
  job: /^Illuminate\\(Contracts\\Queue\\ShouldQueue|Foundation\\Bus\\Dispatchable)$/,
};
const { Paths } = require('./files'), { unpack } = require('./index');
const SCRIPT = '(script)'; // the name of the code outside functions
const RULE_METHODS = ['validate', 'passes', '__invoke'];
const RUN_BY = { through: ['handle', '__invoke'], pipe: ['handle', '__invoke'], call: ['run'], callOnce: ['run'] };

/** What Laravel calls on a mail or a notification when it is sent. The first one that is there tells the most. */
const SENT = ['toMail', 'content', 'build', 'toArray', 'toDatabase', 'toBroadcast', 'envelope', 'via'];
const camel = (name) => name.replace(/[-_](\w)/g, (_, letter) => letter.toUpperCase());

class Linker {
  /** @param files Map(path -> { facts, text }) */
  constructor(files) {
    this.files = files;
    this.classes = new Map(); this.functions = new Map(); this.bindings = new Map(); this.observers = new Map(); this.listeners = new Map();
    this.aliases = new Map(); this.groups = new Map(); this.policies = new Map(); this.abilities = new Map();
    this.methodNames = new Set(); this.known = new Map(); this.stepsOf = new Map(); this.found = new Map(); this.paths = new Paths(files.keys());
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
      for (const [event, listener, method] of facts?.listeners ?? []) add(this.listeners, event, method && method !== 'handle' ? `${listener}@${method}` : listener);
      for (const [name, middleware] of facts?.aliases ?? []) this.aliases.set(name, middleware);
      for (const [name, middleware] of facts?.groups ?? []) this.groups.set(name, [...(this.groups.get(name) ?? []), middleware]);
      for (const [model, policy] of facts?.policies ?? []) this.policies.set(model.toLowerCase(), policy);
      for (const [ability, policy, method] of facts?.abilities ?? []) this.abilities.set(ability, [policy, method]);
    }
    for (const [event, listener] of this.discovered()) add(this.listeners, event, listener);
  }

  /** Listeners that no code registers, because Laravel finds them by itself: [event, "Listener" or "Listener@method"]. */
  discovered() {
    const roots = [...this.files.keys()].filter((file) => /(^|\/)bootstrap\/app\.php$/.test(file)).map((file) => file.slice(0, -'bootstrap/app.php'.length)).sort((a, b) => b.length - a.length);
    const folders = [...this.files].flatMap(([file, { facts }]) => {
      if (!facts?.discover) return []; // it says nothing about it, or switches it off
      const root = roots.find((one) => file.startsWith(one)) ?? '';
      return (facts.discover.length ? facts.discover : ['app/Listeners']).map((folder) => (folder[0] === '.' ? posix.join(posix.dirname(file), folder) : root + folder));
    });
    if (!folders.length) return [];
    const inside = new RegExp(`^(${folders.map((folder) => folder.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('|')})/`);
    return [...this.classes.values()].filter(({ kind, abstract, name, file }) => kind === 'class' && !abstract && inside.test(file) && file.split('/').at(-1) === `${name.split('\\').at(-1)}.php`)
      .flatMap(({ name, methods }) => [...methods.values()].flatMap((method) => (method.hears ?? []).map((event) => [event, method.name === 'handle' || (method.name === '__invoke' && !methods.has('handle')) ? name : `${name}@${method.name}`])));
  }

  class(name) { return name ? this.classes.get(name.toLowerCase()) : undefined; }

  /** { class, method, file } of a key. */
  method(key) {
    const at = key.lastIndexOf('::'), owner = this.classes.get(key.slice(0, at)), method = owner?.methods.get(key.slice(at + 2));
    return method && { class: owner, method, file: owner.file };
  }

  /** The decisions and loops of a method, for the flowchart. */
  outline(key) {
    const { method, file } = this.method(key), { outlines } = this.files.get(file).facts;
    return method.outline == null || !outlines ? [] : JSON.parse(unpack(outlines))[method.outline];
  }

  /** The key of a method, looked up in the class, its traits and its parents. */
  find(name, method) {
    if (!name || !method) return null;
    let known = this.found.get(name);
    if (!known) this.found.set(name, known = new Map());
    let key = known.get(method);
    if (key === undefined) known.set(method, key = this.search(name, method, new Set()));
    return key;
  }

  search(name, method, seen) {
    if (!name) return null;
    const bound = this.bindings.get(name.toLowerCase());
    const found = this.class(bound && !seen.size ? bound : name);
    if (!found || seen.has(found)) return null;
    seen.add(found);
    const lower = method.toLowerCase();
    if (found.methods.has(lower)) return `${found.name.toLowerCase()}::${lower}`;
    for (const next of [...found.traits, found.parent, ...(found.kind === 'interface' ? found.interfaces : [])]) {
      const key = this.search(next, method, seen);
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

  /** Every class and interface that a class is a kind of, near ones first. */
  ancestors(name, seen = new Set()) {
    const found = this.class(name);
    for (const next of found ? [found.parent, ...found.interfaces] : []) if (next && !seen.has(next.toLowerCase())) { seen.add(next.toLowerCase()); this.ancestors(next, seen); }
    return seen;
  }

  /** The classes that can stand for an interface or an abstract class: Map(name -> [class]). */
  get filled() {
    if (this.byContract) return this.byContract;
    this.byContract = new Map();
    for (const found of this.classes.values()) if (found.kind !== 'interface' && found.kind !== 'functions') for (const name of this.ancestors(found.name)) {
      const contract = this.classes.get(name);
      if (contract && (contract.kind === 'interface' || contract.abstract)) this.byContract.set(name, [...(this.byContract.get(name) ?? []), found]);
    }
    return this.byContract;
  }

  /** The methods that fill an open one: a method of an interface, or an abstract one. */
  fillers(key) {
    const { class: owner, method } = this.method(key), own = method.name.toLowerCase(), keys = new Set();
    for (const found of this.filled.get(owner.name.toLowerCase()) ?? []) {
      const to = found.methods.has(own) ? `${found.name.toLowerCase()}::${own}` : this.find(found.name, own);
      if (to && to !== key && !this.method(to).method.open) keys.add(to);
    }
    return [...keys];
  }

  /** Is this one of several classes that the project can choose from? */
  isChoice(name) { return [...this.ancestors(name)].some((one) => { const found = this.classes.get(one); return found && (found.kind === 'interface' || found.abstract); }); }

  /**
   * The middleware behind the names on a route: { keys: handle() of each class of the project, others: names from packages }.
   * A name can be a class, a short name or a group, with settings behind ":". "-x" takes x away again.
   */
  middleware(names) {
    const keys = [], others = [], without = new Set(names.filter((name) => name[0] === '-').map((name) => name.slice(1)));
    const add = (name, seen) => {
      const [bare] = name.split(':');
      if (without.has(name) || without.has(bare) || seen.has(bare)) return;
      const inside = !this.class(bare) && !this.aliases.has(bare) && this.groups.get(bare);
      if (inside) { for (const one of inside) add(one, new Set([...seen, bare])); return; }
      const key = this.find(this.aliases.get(bare) ?? bare, 'handle');
      if (key) { if (!keys.includes(key)) keys.push(key); return; }
      const policy = bare === 'can' && this.answer(...name.slice(4).split(','));
      if (policy) { if (!keys.includes(policy)) keys.push(policy); return; }
      const said = bare.includes('\\') ? `${bare.split('\\').at(-1)}${name.slice(bare.length)}` : name;
      if (!others.includes(said)) others.push(said);
    };
    for (const name of names) if (name[0] !== '-') add(name, new Set());
    return { keys, others };
  }

  /** The middleware that a controller asks for itself, for one of its methods. */
  ownMiddleware(key) {
    const { class: owner, method } = this.method(key) ?? {};
    return (owner?.middleware ?? []).filter(([, only, except]) => (!only.length || only.includes(method.name)) && !except.includes(method.name)).flatMap(([names]) => names);
  }

  /** The method that answers a question such as "update" about a model: of its policy, or what the ability was defined with. */
  answer(ability, about) {
    const defined = this.abilities.get(ability);
    if (defined) return this.find(...defined);
    const policy = about && this.policyOf(about);
    return policy ? this.find(policy, camel(ability)) : null;
  }

  /** A policy of Laravel: registered, or in a folder for policies. Other classes can be called "...Policy" too. */
  isPolicy(name) { this.allPolicies ??= new Set([...this.policies.values()].map((one) => one.toLowerCase())); return /\\Policies\\/.test(name) || this.allPolicies.has(name.toLowerCase()); }

  policyOf(model) {
    const own = this.policies.get(model.toLowerCase());
    if (own) return own;
    const parts = model.split('\\'), short = `${parts.pop()}Policy`;
    for (const base of [parts.filter((part) => !['Models', 'Entities'].includes(part)), parts]) for (let length = base.length; length > 0; length--) {
      const name = [...base.slice(0, length), 'Policies', ...base.slice(length), short].join('\\');
      if (this.class(name)) return name;
      if (this.class([...base.slice(0, length), 'Policies', short].join('\\'))) return [...base.slice(0, length), 'Policies', short].join('\\');
    }
    return null;
  }

  /** The class of a command: ["text", "orders:clean"], ["class", X] or ["const", X, "NAME"]. */
  command(what) {
    this.commands ??= new Map([...this.classes.values()].filter((found) => found.command && this.is(found.name, 'command')).map((found) => [found.command, found.name]));
    const [kind, first, second] = what;
    if (kind === 'text') return this.commands.get(first) ?? null;
    if (kind === 'const') { const text = this.class(first)?.constants?.[second]; return text?.[0] === 'text' ? this.commands.get(text[1]) ?? null : null; }
    return (kind === 'class' || kind === 'one') && this.is(first, 'command') && this.class(first) ? first : null;
  }

  relation(model, name) { const key = this.find(model, name); return key && this.method(key).method.relation; }

  /** The first class of a described value, see types(). */
  typeOf(value, self) { return this.types(value, self)[0] ?? null; }

  /**
   * The classes that a described value can have. "?X" is a query for X, "*X" a list of X, "~X" the name of the class X.
   * An empty list: not known.
   */
  types(value, self, depth = 0) {
    if (!value || depth > 24) return [];
    const next = (inner, owner = self) => this.types(inner, owner, depth + 1), all = (list) => [...new Set(list.flat())];
    const [kind, first, second] = value;
    if (kind === 'this') return self ? [self] : [];
    if (kind === 'class' || kind === 'one') {
      const name = first === 'self' || first === 'static' ? self : first === 'parent' ? this.class(self)?.parent : first;
      return name ? [kind === 'one' ? `~${name}` : name] : [];
    }
    if (kind === 'list') return [`*${first}`];
    if (kind === 'many') return all(value.slice(1).map((one) => next(one).map((type) => `*${type}`)));
    if (kind === 'item') return next(first).filter((type) => type[0] === '*').map((type) => type.slice(1));
    if (kind === 'of') return next(first).filter((type) => type[0] === '~').map((type) => type.slice(1));
    if (kind === 'any') return all(value.slice(1).map((one) => next(one)));
    if (kind === 'func') { const key = this.functions.get(first.toLowerCase()); return key ? next(this.method(key).method.returns, null) : []; }
    if (kind === 'const') return this.constant(next(['class', first])[0], second, depth);

    if (kind === 'prop') return all(next(first).map((owner) => {
      if ('?*~'.includes(owner[0])) return [];
      const property = this.property(owner, second);
      if (property) return next(property.type, property.self);
      const model = this.is(owner, 'model'), relation = model && this.relation(owner, second), casts = model && this.class(owner)?.casts, cast = casts && Object.hasOwn(casts, second) && casts[second];
      return relation ? [`${relation[1] ? '*' : ''}${relation[0]}`] : cast && this.class(cast) ? [cast] : [];
    }));

    const name = second.toLowerCase();
    return all((kind === 'static' ? next(['class', first]) : next(first)).map((owner) => {
      if (owner[0] === '~') return [];
      if (owner[0] === '*') return ONE_OF_LIST.has(name) ? [owner.slice(1)] : SAME_LIST.has(name) ? [owner] : [];
      if (owner[0] === '?') {
        const model = owner.slice(1);
        return RELATION_ENDS_IN_ONE.has(name) ? [model] : GIVES_LIST.has(name) ? [`*${model}`] : QUERY_IS_OVER.has(name) ? [] : [owner];
      }
      const key = this.find(owner, second), model = this.is(owner, 'model');
      if (key) {
        const { method, class: declared } = this.method(key);
        if (method.relation && model) return [`?${method.relation[0]}`];
        const returned = method.returns;
        return returned?.[0] === 'class' && ['self', 'static'].includes(returned[1]) ? [owner] : next(returned, declared.kind === 'trait' ? owner : declared.name);
      }
      if (this.class(owner)?.kind === 'enum') return name === 'from' || name === 'tryfrom' ? [owner] : name === 'cases' ? [`*${owner}`] : [];
      if (!model) return [];
      if (kind === 'call' && SAME_MODEL.has(name)) return [owner];
      if (kind === 'call' && EVENTS[name]) return [];
      return RELATION_ENDS_IN_ONE.has(name) ? [owner] : GIVES_LIST.has(name) ? [`*${owner}`] : QUERY_IS_OVER.has(name) ? [] : [`?${owner}`];
    }));
  }

  /** A case of an enum, or what stands in a constant. */
  constant(name, wanted, depth) {
    for (let found = this.class(name), hops = 0; found && hops < 20; found = this.class(found.parent), hops++) {
      if (found.cases?.includes(wanted)) return [found.name];
      for (const one of [found, ...found.interfaces.map((next) => this.class(next)), ...found.traits.map((next) => this.class(next))]) if (one?.constants && Object.hasOwn(one.constants, wanted)) return this.types(one.constants[wanted], one.name, depth + 1);
    }
    return [];
  }

  /**
   * What a method does: { kind, to, line, via } with kind calls, creates, answers, validates, queues, triggers, runs (a class from a
   * list), asks (a policy), sends (a mail or notification, with what else Laravel calls on it in `also`) or fills (the classes behind an open method), { kind: 'makes', made, line } for a class without a constructor, and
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
    if (found.method.open) { for (const to of this.fillers(key)) push('fills', to, found.method.line); return steps; }

    const make = (name, line) => {
      const letter = ['mail', 'notification'].find((what) => this.is(name, what));
      if (letter && name.toLowerCase() !== self?.toLowerCase()) {
        const [first, ...also] = [...new Set([...SENT, '__construct'].map((one) => this.find(name, one)).filter(Boolean))];
        return push('sends', first, line, { also, letter, queued: this.is(name, 'queued') });
      }
      const to = this.find(name, '__construct');
      if (to) push('creates', to, line); else if (this.class(name) && name.toLowerCase() !== self?.toLowerCase() && !this.is(name, 'thrown')) steps.push({ kind: 'makes', made: this.class(name).name, line, place });
    };

    const send = (type, line, after) => {
      if (!type || '?*'.includes(type[0])) return;
      const listeners = this.listeners.get(type.toLowerCase());
      if (listeners) for (const [listener, method] of listeners.map((one) => one.split('@'))) push('triggers', method ? this.find(listener, method) : this.find(listener, 'handle') ?? this.find(listener, '__invoke'), line, { event: type });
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
      else if (kind === 'get') { for (const type of this.types(rest[0], self)) if (!'?*~'.includes(type[0]) && this.isChoice(type)) make(type, rest[1]); } // app(X::class) alone says little: only if X was chosen among others
      else if (kind === 'ask') { const about = rest[1] ? this.types(rest[1], self).map((type) => type.replace(/^~/, '')).find((type) => !'?*'.includes(type[0])) : null; push('asks', this.answer(rest[0], about), rest[2]); }
      else if (kind === 'command') { const name = this.command(rest[0]); push('calls', name && (this.find(name, 'handle') ?? this.find(name, '__invoke')), rest[1]); }
      else if (kind === 'callable') { for (const type of this.types(rest[0], self)) if (!'?*~'.includes(type[0])) push('calls', this.find(type, rest[1]), rest[2], { own: rest[0][0] === 'this' }); }
      else if (kind === 'run') {
        for (const type of this.types(rest[0], self)) { const name = type.replace(/^\*/, ''); if (name[0] === '~') push('runs', RUN_BY[rest[1]].map((one) => this.find(name.slice(1), one)).find(Boolean), rest[2]); }
      }
      else if (kind === 'new') {
        const [name, line] = [this.typeOf(['class', rest[0]], self), rest[1]];
        if (this.is(name, 'resource')) push('answers', this.find(name, 'toArray'), line);
        else if (this.is(name, 'rule')) for (const method of RULE_METHODS) push('validates', this.find(name, method), line);
        else make(name, line);
      } else {
        const isStatic = kind === 'static';
        const [receiver, name, line, quiet, after] = rest;
        const lower = name.toLowerCase(), types = isStatic ? this.types(['class', receiver], self) : this.types(receiver, self);
        if (!types.length && this.methodNames.has(lower)) steps.unknown++;
        for (const type of types) {
        if (type[0] === '*' || type[0] === '~') continue; // a method of Laravel's collection
        const query = type[0] === '?', target = query ? type.slice(1) : type, model = this.is(target, 'model');
        const to = query ? this.find(target, `scope${name}`) : this.find(target, name) ?? (model ? this.find(target, `scope${name}`) : null);
        const called = to && !query && this.method(to).class.name.toLowerCase() !== target.toLowerCase() && this.bindings.has(target.toLowerCase()) ? { via: target.split('\\').at(-1) } : {};
        if (to) push('calls', to, line, { ...called, own: !isStatic && receiver?.[0] === 'this' });
        else if (isStatic && lower.startsWith('dispatch')) send(target, line, after);
        else if (isStatic && this.is(target, 'resource')) push('answers', this.find(target, 'toArray'), line);
        else if (model && EVENTS[lower] && (query || isStatic ? CREATES_ON_QUERY.has(lower) : true)) save(target, name, line, quiet);
        }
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
  static targets(step) { return step.kind === 'saves' ? step.observers : step.to ? [step.to, ...(step.also ?? [])] : []; }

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

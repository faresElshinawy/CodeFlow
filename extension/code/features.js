// From changed files to the list on the left: features (routes), shared code and other changes.

const { Linker, SCRIPT } = require('./linker');
const { Paths, shared, isSettings } = require('./files');
const { toLines } = require('./diff');

const SHARED_FROM = 4; // a changed method that this many features use is shared code
const shortName = (name) => name.split('\\').at(-1);

/** "cancelOpenOrders" -> "Cancel open orders" */
const words = (name) => {
  const text = name.replace(/^__/, '').replace(/_/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().trim();
  return text[0].toUpperCase() + text.slice(1);
};

/** A name that says what a route does: "cancel" in OrderController is "Cancel order", "index" is "List orders". */
const VERBS = { index: 'List', show: 'Show', store: 'Create', create: 'Form for a new', edit: 'Form to edit', update: 'Update', destroy: 'Delete' };
function titleOf({ controller, method, verb, uri }) {
  if (!method) return `${verb} ${uri}`;
  const subject = controller ? words(shortName(controller).replace(/Controller$/, '') || 'item').toLowerCase() : '';
  if (method === '__invoke') return subject[0].toUpperCase() + subject.slice(1);
  const title = VERBS[method] ?? words(method);
  if (method === 'index') return `${title} ${subject}${subject.endsWith('s') ? '' : 's'}`;
  return subject && !title.replace(/^Form .*/, '').includes(' ') ? `${title} ${subject}` : title;
}

/** All routes, in any folder, with the prefixes of the files that load them. */
function routes(files, paths = new Paths(files.keys())) {
  const loads = [];
  for (const [from, { facts }] of files) for (const include of facts?.includes ?? []) {
    const to = paths.find(from, include.file) ?? paths.find(from, `routes/${include.file}`);
    if (to) loads.push({ ...include, from, to });
  }
  const byTarget = new Map();
  for (const load of loads) byTarget.set(load.to, [...(byTarget.get(load.to) ?? []), load]);
  const join = (...parts) => parts.map((part) => part.replace(/^\/|\/$/g, '')).filter(Boolean).join('/');
  const contexts = (file, seen = []) => {
    const by = (byTarget.get(file) ?? []).filter((load) => !seen.includes(load.from));
    if (!by.length) { const own = /(^|\/)routes\/(api|web)\.php$/i.exec(file)?.[2].toLowerCase(); return [{ prefix: own === 'api' ? 'api' : '', controller: null, middleware: own ? [own] : [] }]; } // Laravel's own default
    return by.flatMap((load) => (files.get(load.from).facts.routes.length || byTarget.has(load.from) ? contexts(load.from, [...seen, file]) : [{ prefix: '', controller: null, middleware: [] }])
      .map((outer) => ({ prefix: join(outer.prefix, load.prefix), controller: load.controller ?? outer.controller, middleware: [...outer.middleware, ...load.middleware] })));
  };
  return [...files].flatMap(([file, { facts }]) => (facts?.routes.length
    ? contexts(file).flatMap((outer) => facts.routes.map((route) => ({ ...route, uri: `/${join(outer.prefix, route.uri)}`, controller: route.controller ?? (route.method ? outer.controller : null), middleware: [...outer.middleware, ...route.middleware], file }))) : []));
}

/** A controller written as text, without its namespace: the class with that name that is nearest to the route file. */
function controllerOf(route, linker, byShortName) {
  if (!route.controller || linker.class(route.controller)) return route.controller;
  const all = (byShortName.get(shortName(route.controller).toLowerCase()) ?? []).map((found) => ({ found, near: shared(route.file, found.file) })).sort((a, b) => b.near - a.near);
  return all.length && (all.length === 1 || all[0].near > all[1].near) ? all[0].found.name : route.controller;
}

/** When a command or a job starts by itself: Map(class in lower case, or "class::method" -> "daily at 10:00"). */
function schedule(files, linker) {
  const found = new Map(), said = ([name, value]) => {
    if (name === 'cron' || name === 'at') return `at ${value}`;
    const text = words(name).toLowerCase().replace(/ at$/, '');
    return value ? `${text}${/ on$/.test(text) ? '' : ' at'} ${value}` : text;
  };
  for (const { facts } of files.values()) for (const { kind, what, method, when } of facts?.schedule ?? []) {
    const name = kind === 'command' ? linker.command(what) : linker.class(what[1])?.name;
    if (!name) continue;
    const id = method ? linker.find(name, method) : name.toLowerCase(), text = when.map(said).join(', ') || 'on a schedule';
    if (id) found.set(id, found.has(id) && found.get(id) !== text ? `${found.get(id)} and ${text}` : text);
  }
  return found;
}

/** What starts a class that no code of the project calls. The first that fits names its group in the list. */
const STARTED_BY = [
  ['Filament', (linker, name, parents) => [name, ...parents].some((one) => /(^|\\)filament\\/i.test(one))],
  ['Livewire', (linker, name, parents) => [name, ...parents].some((one) => /(^|\\)livewire\\/i.test(one))],
  ['Listeners', (linker, name) => /\\Listeners\\/.test(name) || [...linker.listeners.values()].some((list) => list.some((one) => one.split('@')[0] === name))],
  ['Observers', (linker, name) => /\\Observers\\/.test(name) || [...linker.observers.values()].some((list) => list.includes(name))],
  ['Jobs', (linker, name) => linker.is(name, 'job')],
  ['Mails and notifications', (linker, name) => linker.is(name, 'mail') || linker.is(name, 'notification')],
  ['Seeders and factories', (linker, name, parents) => parents.some((one) => /^Illuminate\\Database\\(Seeder|Eloquent\\Factories\\Factory)$/i.test(one))],
  ['Middleware and policies', (linker, name) => /\\Middleware\\/.test(name) || linker.isPolicy(name)],
  ['Requests and rules', (linker, name) => linker.is(name, 'request') || linker.is(name, 'rule')],
  ['Models', (linker, name) => linker.is(name, 'model')],
  ['Controllers', (linker, name) => /\\Controllers\\/.test(name)],
  ['Service providers', (linker, name, parents) => parents.some((one) => /\\serviceprovider$/i.test(one))],
];
const REST_OF_CODE = 'Other code', FIRST = ['handle', '__invoke', 'run'];

/**
 * Features for changed code that no route, command or schedule reaches. It is followed upwards to the methods that nothing calls,
 * because a framework may call them without a trace in the code. There is one feature for each class, with all its methods that start something.
 */
function ownStarts(linker, keys) {
  const users = linker.users(), classOf = (key) => key.slice(0, key.lastIndexOf('::')), tops = new Map();
  for (const key of keys) {
    if (!linker.method(key)) continue; // deleted
    const seen = new Set([key]), queue = [key], found = [];
    for (const one of queue) {
      const by = [...new Set((users.get(one) ?? []).map(({ from }) => from))].filter((from) => from !== one);
      if (!by.length) found.push(one);
      for (const from of by) if (!seen.has(from)) { seen.add(from); queue.push(from); }
    }
    for (const top of found.length ? found : [key]) { // they call each other in a circle: then the change itself is the start
      if (linker.method(top).method.name === SCRIPT) continue; // a settings file starts nothing
      tops.set(classOf(top), (tops.get(classOf(top)) ?? new Set()).add(top));
    }
  }
  return [...tops].map(([id, starts]) => {
    const { name, file, kind } = linker.class(id), parents = [...linker.ancestors(name)], rank = (key) => { const at = FIRST.indexOf(linker.method(key).method.name); return at < 0 ? FIRST.length : at; };
    const ordered = [...starts].sort((a, b) => rank(a) - rank(b) || linker.method(a).method.line - linker.method(b).method.line), group = kind === 'functions' ? REST_OF_CODE : STARTED_BY.find(([, fits]) => fits(linker, name, parents))?.[0] ?? REST_OF_CODE;
    return { id: `starts ${id}`, key: ordered[0], keys: ordered, route: null, own: true, missing: false, title: kind === 'functions' ? file.split('/').at(-1) : words(shortName(name)), subtitle: `${file}. ${group === REST_OF_CODE ? 'No route leads here, and no call from other code was found.' : 'No route leads here. It is started from outside your code.'}`, group, starts: ordered.map((key) => [key, 0]) };
  });
}

const insideClass = (version, line) => version.facts.classes.some((found) => found.line <= line && line <= found.end);

/** The changed methods of one file, and the code outside its methods if that changed. */
function changedMethods(change, now, old) {
  const read = (version) => {
    const lines = toLines(version?.text), methods = new Map(), inside = new Set();
    const add = (owner, method) => {
      methods.set(`${owner.toLowerCase()}::${method.name.toLowerCase()}`, { owner, method, text: lines.slice(method.line - 1, method.end).join('\n') });
      for (let line = method.line; line <= method.end; line++) inside.add(line);
    };
    for (const found of version?.facts?.classes ?? []) for (const method of found.methods) add(found.name, method);
    for (const method of version?.facts?.functions ?? []) add(`functions in ${change.path}`, method);
    if (version?.facts?.script && !version.facts.routes.length) { // lines of functions and classes stay empty, so that the numbers are right
      methods.set(`functions in ${change.path.toLowerCase()}::${SCRIPT}`, { owner: `functions in ${change.path}`, method: version.facts.script, text: lines.map((line, index) => (inside.has(index + 1) || insideClass(version, index + 1) ? '' : line)).join('\n') });
      return { methods, rest: '' };
    }
    return { methods, rest: lines.filter((line, index) => !inside.has(index + 1) && line.trim()).join('\n') };
  };
  const after = read(now), before = read(old), found = [];
  for (const [key, { owner, method, text }] of after.methods) {
    const was = before.methods.get(key);
    if (was?.text !== text) found.push({ key, owner, name: method.name, line: method.line, oldLine: was?.method.line ?? 1, state: was ? 'changed' : 'new', oldText: was?.text ?? '', newText: text });
  }
  for (const [key, { owner, method, text }] of before.methods) {
    if (!after.methods.has(key)) found.push({ key, owner, name: method.name, line: method.line, oldLine: method.line, state: 'deleted', oldText: text, newText: '' });
  }
  return { methods: found, rest: after.rest !== before.rest && { old: before.rest, now: after.rest } };
}

function analyse(world, changes) {
  const linker = new Linker(world.now), files = changes.filter((change) => !change.test);
  const changed = new Map();
  for (const file of files) {
    const now = world.now.get(file.path), old = world.old.get(file.oldPath);
    const whole = (text, id) => (text == null ? id ?? '' : toLines(text).join('\n'));
    Object.assign(file, { methods: [], rest: { old: whole(file.oldText, file.oldId), now: whole(file.newText, file.newId) }, broken: now?.broken });
    if (!now?.facts && !old?.facts) continue;
    const found = changedMethods(file, now, old);
    file.rest = found.rest;
    for (const method of found.methods) { file.methods.push(method.key); changed.set(method.key, { ...method, file }); }
  }

  // The code as it was, to see who used a method that is gone.
  let before = null;
  const past = () => {
    if (before) return before;
    const past = new Map(world.now);
    for (const file of files) { past.delete(file.path); if (world.old.has(file.oldPath)) past.set(file.oldPath, world.old.get(file.oldPath)); }
    return (before = new Linker(past));
  };
  if ([...changed.values()].some((method) => method.state === 'deleted')) past();

  const byShortName = new Map();
  for (const found of linker.classes.values()) { const name = shortName(found.name).toLowerCase(); byShortName.set(name, [...(byShortName.get(name) ?? []), found]); }
  const all = routes(world.now, linker.paths).map((route) => ({ ...route, controller: controllerOf(route, linker, byShortName) })), features = new Map();
  const routesOf = new Map(); // file -> all its routes, also those that lead to a method that another route has too
  // Two controllers may share their short name: then the folder tells them apart.
  const named = new Map();
  for (const { controller } of all) if (controller) named.set(shortName(controller), (named.get(shortName(controller)) ?? new Set()).add(controller.toLowerCase()));
  const groupOf = (controller) => {
    if (!controller) return 'Routes without a controller';
    const folder = controller.split('\\').slice(0, -1).join('/').replace(/^.*Controllers\/?/, '');
    return shortName(controller) + (named.get(shortName(controller)).size > 1 && folder ? ` (${folder})` : '');
  };
  for (const route of all) {
    const key = route.controller && route.method ? linker.find(route.controller, route.method) : null;
    const id = key ?? `${route.verb} ${route.uri}`;
    const starts = key ? [[key, 0], ...linker.requests(key).flatMap((request) => request.methods.map((method) => [method, 1]))] : [];
    const middleware = linker.middleware([...route.middleware, ...(key ? linker.ownMiddleware(key) : [])]);
    const feature = { id, key, route, title: titleOf(route), group: groupOf(route.controller), missing: Boolean(route.controller && !key && linker.ownsAll(route.controller)), starts, middleware };
    if (!features.has(id)) features.set(id, feature);
    routesOf.set(route.file, [...(routesOf.get(route.file) ?? []), { ...feature, place: `route ${route.verb} ${route.uri} in ${route.file}` }]);
  }
  // Commands and scheduled jobs start by themselves.
  const later = schedule(world.now, linker);
  const byItself = (key, more) => { if (key && !features.has(key)) features.set(key, { id: key, key, route: null, missing: false, starts: [[key, 0]], byItself: true, ...more }); };
  for (const found of linker.classes.values()) if (found.command && linker.is(found.name, 'command')) {
    const when = later.get(found.name.toLowerCase());
    byItself(linker.find(found.name, 'handle') ?? linker.find(found.name, '__invoke'), { title: found.command, subtitle: `php artisan ${found.command}${when ? `, ${when}` : ''}`, group: 'Commands' });
  }
  for (const [name, when] of later) { const found = linker.class(name.split('::')[0]); if (!linker.is(found.name, 'command')) byItself(name.includes('::') ? name : linker.find(found.name, 'handle') ?? linker.find(found.name, '__invoke'), { title: words(shortName(found.name)), subtitle: `${found.file}, ${when}`, group: 'Scheduled' }); }
  // Pages of plain PHP: code that runs by itself, and that no other file includes.
  const included = new Set(linker.includes().map(({ to }) => to));
  for (const file of world.now.keys()) {
    const key = !isSettings(file) && !/(^|\/)routes\//i.test(file) && !included.has(file) && linker.script(file);
    if (key) features.set(key, { id: key, key, route: null, title: file.split('/').at(-1), subtitle: file, group: `Scripts in ${file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : 'the project folder'}`, missing: false, starts: [[key, 0]] });
  }

  const reached = new Map(), classUse = new Map(), users = new Map([...changed.keys()].map((key) => [key, []]));
  const follow = (feature) => {
    const classes = new Set();
    const middleware = new Map(); // it runs for many routes, so it says little about one of them
    for (const start of feature.middleware?.keys ?? []) { if (!reached.has(start)) reached.set(start, [...linker.reach([[start, 2]])].filter(([key]) => users.has(key))); for (const [key, depth] of reached.get(start)) middleware.set(key, Math.min(depth, middleware.get(key) ?? depth)); }
    const own = linker.reach(feature.starts);
    for (const [key, depth] of middleware) if (!own.has(key)) users.get(key).push({ feature, depth });
    for (const [key, depth] of own) { classes.add(key.slice(0, key.lastIndexOf('::'))); if (users.has(key)) users.get(key).push({ feature, depth }); }
    if (!feature.byItself && !feature.own) for (const name of classes) classUse.set(name, (classUse.get(name) ?? 0) + 1);
    if (before) for (const [key, depth] of before.reach(feature.starts.filter(([start]) => before.method(start)))) if (changed.get(key)?.state === 'deleted') users.get(key).push({ feature, depth });
  };
  for (const feature of features.values()) follow(feature);
  const alone = [...changed.keys()].filter((key) => !users.get(key).length);
  if (alone.length) for (const feature of ownStarts(linker, alone)) { features.set(feature.id, feature); follow(feature); }

  const listed = new Set(), shared = [], other = [];
  for (const [key, method] of changed) {
    const by = users.get(key);
    for (const { feature, depth } of by) if (by.length < SHARED_FROM || depth <= 1) listed.add(feature);
    if (!by.length) other.push(key);
    else if (by.length >= SHARED_FROM) shared.push({ key, features: by.map(({ feature }) => feature) });
    method.uses = by.length;
  }
  // A helper that more than half of all features use says nothing about one of them.
  const routed = [...features.values()].filter((feature) => !feature.byItself && !feature.own).length;
  const helpers = new Set([...classUse].filter(([, uses]) => routed >= 10 && uses > routed / 2).map(([name]) => name));

  linker.stepsOf.clear(); linker.found.clear(); linker.usedBy = null; // all steps were needed to follow the features. A drawing needs few, and they are found again quickly
  return { routesOf, users, linker, before, past, files, tests: changes.length - files.length, changed, features, listed: [...listed], shared: shared.sort((a, b) => b.features.length - a.features.length), other, otherFiles: files.filter((file) => !file.methods.length), helpers };
}

module.exports = { REST_OF_CODE, analyse, routes, words, shortName };

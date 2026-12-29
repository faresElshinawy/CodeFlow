// From changed files to the list on the left: features (routes), shared code and other changes.

const { Linker } = require('./linker');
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

/** All routes, with the prefixes of the files that load them. */
function routes(files) {
  const names = [...files.keys()].filter((file) => file.startsWith('routes/')), loads = [];
  for (const [from, { facts }] of files) for (const include of facts?.includes ?? []) {
    const folder = from.slice(0, from.lastIndexOf('/') + 1);
    const to = [include.file, folder + include.file, `routes/${include.file}`].find((file) => names.includes(file));
    if (to && to !== from) loads.push({ ...include, from, to });
  }
  const join = (...parts) => parts.map((part) => part.replace(/^\/|\/$/g, '')).filter(Boolean).join('/');
  const contexts = (file, seen = []) => {
    const by = loads.filter((load) => load.to === file && !seen.includes(load.from));
    if (!by.length) return [{ prefix: file === 'routes/api.php' ? 'api' : '', controller: null }]; // Laravel's own default
    return by.flatMap((load) => (names.includes(load.from) ? contexts(load.from, [...seen, file]) : [{ prefix: '', controller: null }])
      .map((outer) => ({ prefix: join(outer.prefix, load.prefix), controller: load.controller ?? outer.controller })));
  };
  return names.flatMap((file) => {
    const found = files.get(file).facts?.routes ?? [];
    return found.length ? contexts(file).flatMap((outer) => found.map((route) => ({ ...route, uri: `/${join(outer.prefix, route.uri)}`, controller: route.controller ?? (route.method ? outer.controller : null), file }))) : [];
  });
}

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
  if ([...changed.values()].some((method) => method.state === 'deleted')) {
    const past = new Map(world.now);
    for (const file of files) { past.delete(file.path); if (world.old.has(file.oldPath)) past.set(file.oldPath, world.old.get(file.oldPath)); }
    before = new Linker(past);
  }

  const all = routes(world.now), features = new Map();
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
    if (features.has(id)) continue;
    const starts = key ? [[key, 0], ...linker.requests(key).flatMap((request) => request.methods.map((method) => [method, 1]))] : [];
    features.set(id, { id, key, route, title: titleOf(route), group: groupOf(route.controller), reach: linker.reach(starts), missing: Boolean(route.controller && !key), starts });
  }

  const classUse = new Map(), users = new Map([...changed.keys()].map((key) => [key, []]));
  for (const feature of features.values()) {
    const classes = new Set();
    for (const [key, depth] of feature.reach) { classes.add(key.slice(0, key.lastIndexOf('::'))); if (users.has(key)) users.get(key).push({ feature, depth }); }
    for (const name of classes) classUse.set(name, (classUse.get(name) ?? 0) + 1);
    if (before) for (const [key, depth] of before.reach(feature.starts.filter(([start]) => before.method(start)))) if (changed.get(key)?.state === 'deleted') users.get(key).push({ feature, depth });
  }

  const listed = new Set(), shared = [], other = [];
  for (const [key, method] of changed) {
    const by = users.get(key);
    for (const { feature, depth } of by) if (by.length < SHARED_FROM || depth <= 1) listed.add(feature);
    if (!by.length) other.push(key);
    else if (by.length >= SHARED_FROM) shared.push({ key, features: by.map(({ feature }) => feature) });
    method.uses = by.length;
  }
  // A helper that more than half of all features use says nothing about one of them.
  const helpers = new Set([...classUse].filter(([, uses]) => features.size >= 10 && uses > features.size / 2).map(([name]) => name));

  return { users, linker, before, files, tests: changes.length - files.length, changed, features, listed: [...listed], shared: shared.sort((a, b) => b.features.length - a.features.length), other, otherFiles: files.filter((file) => !file.methods.length), helpers };
}

module.exports = { analyse, routes, words, shortName };

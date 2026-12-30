// The flow of any folder, file or method, changed or not. An id says what to draw: "folder app/Services", "files app/Services"
// (only those directly in it), "file app/X.php", "method class::name" or "route GET /orders in routes/api.php". Ids are only looked up in what was read before, so an unknown one gives nothing.

const { count, diffRows } = require('./diff');
const { shortName } = require('./features');
const { callName, SCRIPT } = require('./linker');

const MANY_FILES = 15; // from here on, a folder shows its subfolders as blocks
const MOST_ON_MAP = 16;
const MANY_LOOSE = 6; // more files than this beside the blocks get a block of their own
const MAX_CARDS = 28, MAX_SIDE = 7, MAX_ROWS = 30, MAX_LINES = 200, MAX_IN_COLUMN = 7, MAX_LINKS = 32;
const LOOSE = 'loose files';
const ROOT = '.'; // the project folder itself
const folderOf = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ROOT);
const isIn = (file, folder) => folder === ROOT || file.startsWith(`${folder}/`);
const bare = (file) => file.split('/').at(-1).replace(/\.php$/, '');

/** Links between files: Map("from|to" -> { from, to, kinds, at }). Naming a class is a weaker link than using it. */
function fileLinks(linker, routesOf) {
  const links = new Map();
  const add = (from, to, kind, number) => {
    if (!to || from === to) return;
    const id = `${from}|${to}`, link = links.get(id) ?? { from, to, kinds: new Set(), at: [] };
    link.kinds.add(kind);
    if (!link.at.includes(number)) link.at.push(number);
    links.set(id, link);
  };
  for (const key of linker.keys()) {
    const { file } = linker.method(key);
    for (const step of linker.steps(key)) {
      if (step.kind === 'saves') add(file, linker.class(step.model)?.file, 'saves', step.line);
      else if (step.kind === 'makes') add(file, linker.class(step.made)?.file, 'makes', step.line);
      else if (step.kind !== 'fills') add(file, linker.method(step.to).file, step.kind, step.line); // that a class fills an interface is written in the class
    }
  }
  for (const found of linker.classes.values()) {
    for (const parent of [found.parent, ...found.interfaces, ...found.traits]) if (parent) add(found.file, linker.class(parent)?.file, 'is a kind of', found.line);
    for (const type of Object.values(found.properties)) if (type?.[0] === 'class') {
      const target = linker.class(type[1]);
      if (target && linker.files.get(found.file).facts.mentions[target.name]) add(found.file, target.file, 'receives', linker.files.get(found.file).facts.mentions[target.name]);
    }
  }
  for (const [file, routes] of routesOf) for (const { key, route } of routes) add(file, (key ? linker.method(key) : linker.class(route.controller))?.file, 'routes to', route.line);
  for (const { from, to, line: number } of linker.includes()) add(from, to, 'includes', number);
  for (const [from, { facts }] of linker.files) for (const load of facts?.includes ?? []) { const to = linker.paths.find(from, load.file); if (to && linker.files.get(to).facts?.routes.length) add(from, to, 'loads the routes of', load.line); }
  for (const [file, { facts }] of linker.files) for (const [name, number] of Object.entries(facts?.mentions ?? {})) {
    const to = linker.class(name)?.file;
    if (to && !links.has(`${file}|${to}`)) add(file, to, 'names', number);
  }
  return [...links.values()].map((link) => ({ ...link, weak: link.kinds.size === 1 && link.kinds.has('names') }));
}

/** Columns from left to right in the direction of the links, with free places ("bends") for lines that skip a column. */
function layout(ids, links) {
  const out = new Map(ids.map((id) => [id, []])), linked = new Set();
  for (const link of links) { out.get(link.from).push(link.to); linked.add(link.from).add(link.to); }

  // In a circle, some links must run backwards. This order (Eades, Lin and Smyth) keeps their weight low; without circles
  // there are none.
  const left = new Set(linked), first = [], last = [];
  const weigh = (id) => links.reduce((sum, { from, to, weight = 1 }) => {
    if (from === id && left.has(to)) { sum.out += weight; } else if (to === id && left.has(from)) sum.into += weight;
    return sum;
  }, { out: 0, into: 0 });
  while (left.size) {
    const all = [...left].map((id) => ({ id, ...weigh(id) }));
    const end = all.find((one) => !one.out), next = end ?? all.find((one) => !one.into) ?? all.reduce((a, b) => (b.out - b.into > a.out - a.into ? b : a));
    end ? last.unshift(next.id) : first.push(next.id);
    left.delete(next.id);
  }
  const order = [...first, ...last], turn = new Map(order.map((id, index) => [id, index]));
  const back = new Set(links.filter((link) => turn.get(link.from) > turn.get(link.to)).map((link) => `${link.from}|${link.to}`));

  const column = new Map();
  for (const id of order) column.set(id, 0);
  for (const id of order) for (const to of out.get(id)) if (!back.has(`${id}|${to}`)) column.set(to, Math.max(column.get(to), column.get(id) + 1));
  // Starts move next to what they use, so their lines stay short.
  for (const id of [...order].reverse()) {
    const next = out.get(id).filter((to) => !back.has(`${id}|${to}`)).map((to) => column.get(to));
    if (next.length && !links.some((link) => link.to === id && !back.has(`${link.from}|${id}`))) column.set(id, Math.min(...next) - 1);
  }

  let columns = [];
  for (const id of order) (columns[column.get(id)] ??= []).push(id);
  columns = columns.filter(Boolean).flatMap((list) => { // a tall column becomes a few shorter ones
    const parts = Math.ceil(list.length / MAX_IN_COLUMN), size = Math.ceil(list.length / parts);
    return Array.from({ length: parts }, (_, part) => list.slice(part * size, (part + 1) * size)).filter((part) => part.length);
  });

  const at = new Map(columns.flatMap((list, index) => list.map((id) => [id, index]))), near = new Map();
  const join = (a, b) => { for (const [one, other] of [[a, b], [b, a]]) near.set(one, [...(near.get(one) ?? []), other]); };
  const drawn = links.map((link, index) => {
    const [from, to] = [at.get(link.from), at.get(link.to)], step = Math.sign(to - from), bends = [];
    for (let place = from + step; step && place !== to; place += step) { const id = `bend ${index} ${place}`; columns[place].push(id); at.set(id, place); bends.push(id); }
    [link.from, ...bends, link.to].reduce((a, b) => { join(a, b); return b; });
    return { ...link, bends };
  });

  // Everything moves towards the middle of its neighbours, a few times from left to right and back.
  const rank = new Map();
  const number = (list) => list.forEach((id, index) => rank.set(id, index - (list.length - 1) / 2));
  columns.forEach(number);
  for (let round = 0; round < 8; round++) {
    for (const index of round % 2 ? columns.map((_, i) => columns.length - 1 - i) : columns.keys()) {
      const wish = new Map(columns[index].map((id) => {
        const others = (near.get(id) ?? []).filter((other) => (round % 2 ? at.get(other) > index : at.get(other) < index)).map((other) => rank.get(other));
        return [id, others.length ? others.reduce((a, b) => a + b, 0) / others.length : rank.get(id)];
      }));
      columns[index].sort((a, b) => wish.get(a) - wish.get(b));
      number(columns[index]);
    }
  }

  const alone = ids.filter((id) => !linked.has(id));
  for (let index = 0; index < alone.length; index += MAX_IN_COLUMN) columns.push(alone.slice(index, index + MAX_IN_COLUMN));
  return { columns, middle: columns.map((list) => list[(list.length - 1) >> 1]), links: drawn };
}

class Explorer {
  constructor(model, builder) { Object.assign(this, { model, builder, linker: model.linker }); }

  get links() { return (this.all ??= fileLinks(this.linker, this.model.routesOf)); }

  /** The lines behind an arrow, with their text: [[file, number, text]]. */
  lines(links) {
    const all = links.flatMap(({ from, at }) => at.map((number) => [from, number])).slice(0, MAX_LINES), texts = new Map();
    return all.map(([file, number]) => { if (!texts.has(file)) texts.set(file, this.linker.files.get(file).text.split(/\r?\n/)); return [file, number, (texts.get(file)[number - 1] ?? '').trim()]; });
  }

  /** Folders and files to choose from. */
  places() {
    const files = [...this.linker.files.keys()], folders = new Set();
    for (const file of files) for (let folder = folderOf(file); !folders.has(folder); folder = folderOf(folder)) folders.add(folder);
    return { folders: [...folders].sort(), files: files.sort() };
  }

  /** The id for a place in the project: the route or method on that line, or else the file or folder. */
  find(place, line) {
    const entry = this.linker.files.get(place);
    if (!entry) return this.linker.files.size && [...this.linker.files.keys()].some((file) => isIn(file, place || ROOT)) ? `folder ${place || ROOT}` : null;
    const routes = line ? (this.model.routesOf.get(place) ?? []).filter(({ route }) => route.line <= line && line <= route.end) : [];
    if (routes.length) return new Set(routes.map(({ key, place: id }) => key ?? id)).size === 1 ? routes[0].place : `file ${place}`; // one line can make several routes: a resource
    if (line) for (const found of [...(entry.facts?.classes ?? []), { name: `functions in ${place}`, methods: entry.facts?.functions ?? [] }]) {
      for (const method of found.methods) if (method.line <= line && line <= method.end) return `method ${this.linker.find(found.name, method.name) ?? `${found.name}::${method.name}`.toLowerCase()}`;
    }
    const script = line && !(entry.facts?.classes ?? []).some((found) => found.line <= line && line <= found.end) && this.linker.script(place);
    if (script) return `method ${script}`;
    return `file ${place}`;
  }

  build(id, names = false) {
    const [, kind, name] = /^(folder|files|file|method|changed|route) (.+)$/.exec(id) ?? [];
    if (kind === 'method') return this.method(id, name);
    if (kind === 'route') return this.route(id);
    if (kind === 'file') return this.linker.files.has(name) ? this.file(id, name) : null;
    return kind ? this.folder(id, name, names, kind === 'files', kind === 'changed') : null;
  }

  route(id) {
    for (const routes of this.model.routesOf.values()) for (const one of routes) if (one.place === id) return { ...this.builder.build(one), id };
    return null;
  }

  method(id, key) {
    if (!this.linker.method(key)) return null;
    const feature = this.model.features.get(key);
    if (feature) return { ...this.builder.build(feature), id };
    const { class: owner, method, file } = this.linker.method(key), users = this.linker.users().get(key) ?? [];
    const title = method.name === SCRIPT ? file.split('/').at(-1) : owner.kind === 'functions' ? `${method.name}()` : `${shortName(owner.name)}.${method.name}()`;
    return { ...this.builder.build({ id, key, title, subtitle: `${file}:${method.line}${users.length ? '' : '. No use of it was found.'}` }), id };
  }

  /** A card for a whole file. Its popup lists the routes and methods. */
  card(file, more) {
    const { facts } = this.linker.files.get(file), main = facts?.classes[0], fileId = this.model.files.findIndex((one) => one.path === file), change = this.model.files[fileId];
    const methods = [...(facts?.classes ?? []).flatMap((found) => found.methods.map((method) => [found.name, method])), ...[...(facts?.functions ?? []), ...(this.linker.script(file) ? [facts.script] : [])].map((method) => [`functions in ${file}`, method])]
      .map(([owner, method]) => { const key = `${owner.toLowerCase()}::${method.name.toLowerCase()}`; return { id: `method ${key}`, name: callName(method.name), state: this.model.changed.get(key)?.state }; });
    const routes = (this.model.routesOf.get(file) ?? []).map(({ key, route, title, place, missing }) => ({ id: place, name: `${route.verb} ${route.uri}`, title: title === `${route.verb} ${route.uri}` ? undefined : title, missing, state: this.model.changed.get(key)?.state }));
    const some = (list, name) => `${list.length} ${name}${list.length === 1 ? '' : 's'}`;
    return {
      whole: true, flow: `file ${file}`, type: facts?.routes.length ? 'route' : this.linker.script(file) && !main ? 'script' : main ? this.builder.type(this.linker.class(main.name)) : 'helper', label: main && !facts.routes.length ? this.builder.label(this.linker.class(main.name)) : undefined,
      name: main ? shortName(main.name) : bare(file), method: [routes.length && some(routes, 'route'), (methods.length || !routes.length) && some(methods, 'method')].filter(Boolean).join(', '), routes, methods, file, line: main?.line ?? 1, fileId, unknown: 0,
      ...(change && { state: change.state, ...count(change.rows ??= diffRows(change.oldText ?? '', change.newText ?? '')) }), ...more,
    };
  }

  file(id, file) {
    const cards = { [file]: this.card(file) }, columns = [[], [file], []];
    const strong = (link) => (link.weak ? 1 : 0), side = (pick) => this.links.filter(pick).sort((a, b) => strong(a) - strong(b) || b.at.length - a.at.length);
    const users = side((link) => link.to === file), uses = side((link) => link.from === file), links = [];
    const put = (list, column, other, name, many) => {
      for (const link of list.slice(0, MAX_SIDE)) {
        const node = `${column} ${link[other]}`; // a file can stand on both sides
        cards[node] = this.card(link[other]);
        columns[column].push(node);
        links.push({ from: column ? file : node, to: column ? node : file, kind: [...link.kinds].join(', '), at: this.lines([link]), total: link.at.length });
      }
      const rest = list.slice(MAX_SIDE);
      if (rest.length) this.group(cards, file, name, rest.map((link) => link[other]), `+${rest.length} more ${many}`);
    };
    put(users, 0, 'from', 'users', users.length === MAX_SIDE + 1 ? 'that uses it' : 'that use it');
    put(uses, 2, 'to', 'uses', 'it uses');
    const used = columns.filter((list) => list.length);
    const text = `${file}. Used by ${users.length} ${users.length === 1 ? 'file' : 'files'}, uses ${uses.length}.`;
    return { id, title: cards[file].name, route: text, up: `folder ${folderOf(file)}`, close: true, cards, columns: used, middle: used.map((list) => list[(list.length - 1) >> 1]), links };
  }

  group(cards, id, name, files, closed) {
    const shown = files.slice(0, this.builder.limit(`${id} ${name}`, MAX_ROWS));
    for (const file of shown) cards[`row ${file}`] ??= this.card(file);
    (cards[id].groups ??= []).push({ name, ids: shown.map((file) => `row ${file}`), closed, opened: 'Hide', more: files.length - shown.length });
  }

  /** @param changed only the changed files: a map of the changes */
  folder(id, folder, names, direct = false, changed = false) {
    const own = changed && new Set(this.model.files.map((file) => file.path));
    const files = [...this.linker.files.keys()].filter((file) => (!own || own.has(file)) && (direct ? folderOf(file) === folder : isIn(file, folder)));
    if (!files.length) return null;
    // Files of a subfolder stand together in one block, unless the folder is small.
    const start = folder === ROOT ? '' : `${folder}/`, inside = (file) => { const rest = file.slice(start.length); return rest.includes('/') ? start + rest.split('/')[0] : null; };
    const blocks = !direct && files.length > MANY_FILES && files.some(inside), loose = blocks && !changed && files.filter((file) => !inside(file)).length > MANY_LOOSE;
    const opened = changed ? this.opened(files, start) : null;
    const node = (file) => (opened ? opened(file) : (blocks && inside(file)) || (loose ? LOOSE : file));
    const nodes = new Map();
    for (const file of files) nodes.set(node(file), [...(nodes.get(node(file)) ?? []), file]);
    if (nodes.size === 1 && !nodes.has(files[0]) && !loose) return this.folder(id, [...nodes.keys()][0], names, direct, changed); // only one subfolder: go straight in

    const joined = new Map(), outside = new Map([...nodes.keys()].map((name) => [name, { users: new Map(), uses: new Map() }]));
    const known = new Set(files);
    for (const link of this.links) {
      if (link.weak && !names) continue;
      const [from, to] = [known.has(link.from) && node(link.from), known.has(link.to) && node(link.to)];
      if (from && to && from !== to) {
        const key = `${from}|${to}`, found = joined.get(key) ?? { from, to, kinds: new Set(), at: [], total: 0 };
        for (const kind of link.kinds) found.kinds.add(kind);
        found.at.push(link); found.total += link.at.length;
        joined.set(key, found);
      } else if (from && !to) outside.get(from).uses.set(link.to, true);
      else if (to && !from) outside.get(to).users.set(link.from, true);
    }

    const weight = new Map([...nodes.keys()].map((name) => [name, 0]));
    for (const link of joined.values()) for (const name of [link.from, link.to]) weight.set(name, weight.get(name) + 1);
    const touched = (name) => nodes.get(name).some((file) => this.model.files.some((one) => one.path === file));
    const all = [...nodes.keys()].sort((a, b) => touched(b) - touched(a) || (nodes.get(b).length > 1) - (nodes.get(a).length > 1) || weight.get(b) - weight.get(a)), shown = all.slice(0, this.builder.limit('cards', MAX_CARDS));

    const cards = {};
    for (const name of shown) {
      cards[name] = known.has(name) ? this.card(name) : this.block(name === LOOSE ? folder : name, nodes.get(name), name === LOOSE);
      if (changed && !known.has(name)) Object.assign(cards[name], { flow: `changed ${name}`, label: folderOf(name) === ROOT ? 'Folder' : folderOf(name), method: `${nodes.get(name).length} changed ${nodes.get(name).length === 1 ? 'file' : 'files'}` });
      const { users, uses } = outside.get(name);
      if (users.size) this.group(cards, name, 'users', [...users.keys()], `Used by ${users.size} outside`);
      if (uses.size) this.group(cards, name, 'uses', [...uses.keys()], `Uses ${uses.size} outside`);
    }
    const links = [...joined.values()].filter((link) => cards[link.from] && cards[link.to]).map((link) => ({ ...link, weight: link.total })).sort((a, b) => b.total - a.total);
    // Too many lines hide everything. The strongest stay, and the strongest one of every card.
    const met = new Set(), most = this.builder.limit('arrows', MAX_LINKS), strongest = links.length <= most ? links : links.filter((link, index) => {
      const fresh = !met.has(link.from) || !met.has(link.to);
      met.add(link.from).add(link.to);
      return fresh || index < most;
    });
    const drawn = layout(shown, strongest);
    const rest = all.length - shown.length;
    return {
      id: `${changed ? 'changed' : direct ? 'files' : 'folder'} ${folder}`, title: changed && folder === ROOT ? 'Map of all changes' : folder === ROOT ? 'The whole project' : folder.split('/').at(-1), route: `${folder === ROOT ? 'Project folder' : folder}, ${files.length} ${changed ? 'changed PHP ' : ''}${files.length === 1 ? 'file' : 'files'}${direct ? ' directly in it' : ''}`,
      up: direct ? `folder ${folder}` : folder !== ROOT ? `${changed ? 'changed' : 'folder'} ${folderOf(folder)}` : null,
      names, canName: true, labels: true, cards, columns: drawn.columns, middle: drawn.middle,
      note: [
        rest > 0 && `${shown.length} of ${all.length} are drawn: first the changed ones and the folders, then those with the most links.`,
        strongest.length < links.length && `The ${strongest.length} strongest of ${links.length} arrows are drawn.`,
      ].filter(Boolean).join(' ') || null,
      more: [rest > 0 && { name: 'cards', text: `Draw all ${all.length}` }, strongest.length < links.length && { name: 'arrows', text: `Draw all ${links.length} arrows` }].filter(Boolean),
      links: drawn.links.map(({ from, to, kinds, at, total, bends }) => ({ from, to, bends, at: this.lines(at), total, kind: [...kinds].join(', '), label: total > 1 ? String(total) : null })),
    };
  }

  /** For the map of changes: opens the largest folder again and again, until there is something to see. */
  opened(files, start) {
    const open = new Set([start]);
    const node = (file) => { let base = start; for (const one of open) if (one.length > base.length && file.startsWith(one)) base = one; const rest = file.slice(base.length); return rest.includes('/') ? base + rest.split('/')[0] : file; };
    for (let round = 0; round < 12; round++) {
      const groups = new Map();
      for (const file of files) groups.set(node(file), [...(groups.get(node(file)) ?? []), file]);
      const [name, inside] = [...groups].filter(([name, all]) => all[0] !== name).sort((a, b) => b[1].length - a[1].length)[0] ?? [];
      if (!name || inside.length < 3) break;
      const parts = new Set(inside.map((file) => { const rest = file.slice(name.length + 1); return rest.includes('/') ? rest.split('/')[0] : rest; }));
      if (groups.size - 1 + parts.size > MOST_ON_MAP) break;
      open.add(`${name}/`);
    }
    return node;
  }

  block(folder, files, loose) {
    const types = files.map((file) => this.card(file).type), type = types.sort((a, b) => types.filter((one) => one === b).length - types.filter((one) => one === a).length)[0];
    const inside = new Set(files), changes = this.model.files.filter((file) => (loose ? inside.has(file.path) : isIn(file.path, folder)));
    return {
      whole: true, folder: true, flow: `${loose ? 'files' : 'folder'} ${folder}`, type, label: loose ? 'Directly in this folder' : 'Folder', name: loose ? 'Other files' : folder.split('/').at(-1), method: `${files.length} ${files.length === 1 ? 'file' : 'files'}${changes.length ? `, ${changes.length} changed` : ''}`, file: folder, line: 1, fileId: -1, unknown: 0,
    };
  }
}

module.exports = { Explorer, layout };

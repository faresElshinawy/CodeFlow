// Where the names in the code of a file lead, for the window that shows code. Only code of the project, never a guess:
// a name that could mean two things is left out. All names are in lower case.

const lastPart = (name) => name.split('\\').at(-1).toLowerCase();

/** @returns { classes: { name: id }, calls: { line: { name: id } } } with ids "class <name>" and "method <key>", or null */
function namesIn(linker, path) {
  const { facts, text } = linker.files.get(path) ?? {};
  if (!facts) return null;
  const classes = new Map(), calls = new Map();
  const put = (map, name, id) => map.set(name, map.has(name) && map.get(name) !== id ? null : id);
  const clear = (map) => Object.fromEntries([...map].filter(([, id]) => id));

  const own = new Map([...text.matchAll(/^\s*use\s+\\?([\w\\]+)\s+as\s+(\w+)\s*;/gm)].map(([, full, name]) => [full.toLowerCase(), name.toLowerCase()]));
  for (const name of Object.keys(facts.mentions)) put(classes, own.get(name.toLowerCase()) ?? lastPart(name), linker.class(name) ? `class ${name.toLowerCase()}` : null);

  for (const name of [...facts.classes.map((found) => found.name), `functions in ${path}`]) {
    const owner = linker.class(name);
    if (owner?.file !== path) continue;
    for (const method of owner.methods.keys()) for (const { kind, to, line } of linker.steps(`${name.toLowerCase()}::${method}`)) {
      if (kind !== 'calls') continue;
      if (!calls.has(line)) calls.set(line, new Map());
      const called = to.slice(to.lastIndexOf('::') + 2);
      put(calls.get(line), called, `method ${to}`);
      if (called.startsWith('scope') && called.length > 5) put(calls.get(line), called.slice(5), `method ${to}`); // Order::open() runs scopeOpen()
    }
  }
  return { classes: clear(classes), calls: Object.fromEntries([...calls].map(([line, map]) => [line, clear(map)])) };
}

module.exports = { namesIn };

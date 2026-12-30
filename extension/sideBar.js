// The lists in VS Code's side bar. They are VS Code's own trees, so the keyboard and screen readers work as everywhere else.

const vscode = require('vscode');

const MANY = 60; // more features than this start closed
const FEW = 40; // up to so many changes stand open under their features
const amount = (number, name) => `${number} ${name}${number === 1 ? '' : 's'}`;
const lines = ({ added = 0, removed = 0 }) => [added && `+${added}`, removed && `−${removed}`].filter(Boolean).join(' ');
const ICONS = { new: ['diff-added', 'gitDecoration.addedResourceForeground'], changed: ['diff-modified', 'gitDecoration.modifiedResourceForeground'], deleted: ['diff-removed', 'gitDecoration.deletedResourceForeground'], done: ['pass-filled', 'testing.iconPassed'] };

/** One section: a tree of items { label, icon, color, description, tooltip, spoken, go, children, closed }. */
class Section {
  constructor(id, about) {
    this.about = about;
    this.changed = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.changed.event;
    this.view = vscode.window.createTreeView(id, { treeDataProvider: this, showCollapseAll: id === 'clarimap.list' });
    this.show([]);
  }

  show(top, { message, description } = {}) {
    this.items = new Map(); this.top = [];
    const add = (item, parent) => { const id = `${parent ?? ''}/${item.id}`; this.items.set(id, { ...item, parent, kids: (item.children ?? []).map((child) => add(child, id)) }); return id; };
    this.top = top.map((item) => add(item));
    this.view.message = message ?? (top.length ? this.about : undefined);
    this.view.description = description;
    this.changed.fire();
  }

  getChildren(id) { return id ? this.items.get(id)?.kids ?? [] : this.top; }
  getParent(id) { return this.items.get(id)?.parent; }

  getTreeItem(id) {
    const { label, icon, color, description, tooltip, spoken, go, kids, closed } = this.items.get(id) ?? { label: '', kids: [] };
    const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
    return Object.assign(new vscode.TreeItem(label, !kids.length ? None : closed ? Collapsed : Expanded), {
      id, description, tooltip: tooltip ?? label, accessibilityInformation: { label: spoken ?? [label, description].filter(Boolean).join(', ') },
      iconPath: icon && new vscode.ThemeIcon(icon, color && new vscode.ThemeColor(color)),
      contextValue: this.items.get(id)?.menu ? `${this.items.get(id).menu.kind}` : undefined,
      ...(go && { command: { command: 'clarimap.pick', title: 'Show in the diagram', arguments: [go] } }),
    });
  }

  /** Marks the item for an id of the diagram, without taking the focus. */
  select(pick) {
    const [id] = [...this.items].find(([, item]) => item.go?.id === pick && !item.go.change) ?? [];
    if (id && this.view.visible) this.view.reveal(id, { select: true, focus: false }).then(undefined, () => {});
  }

  dispose() { this.view.dispose(); this.changed.dispose(); }
}

class SideBar {
  constructor() {
    this.sections = {
      list: new Section('clarimap.list'),
      shared: new Section('clarimap.shared', 'Changed code that more than three features use.'),
      other: new Section('clarimap.other', 'Deleted code that nothing used, settings, and other files.'),
      files: new Section('clarimap.files'),
      routes: new Section('clarimap.routes'),
      notes: new Section('clarimap.notes'),
    };
    this.clear();
  }

  get all() { return Object.values(this.sections); }
  get visible() { return this.all.some((section) => section.view.visible); }
  onDidChangeVisibility(listener) { return vscode.Disposable.from(...this.all.map((section) => section.view.onDidChangeVisibility(listener))); }

  clear() { this.list = null; this.review = null; for (const section of this.all) section.show([]); this.sections.list.view.badge = undefined; }

  /** What to say when the list is empty. */
  state(name) { vscode.commands.executeCommand('setContext', 'clarimap.state', name); }

  /** Listens to the same messages as the diagram. */
  hear(message) {
    const { view } = this.sections.list;
    if (message.type === 'busy') { if (message.on && !this.list) view.message = 'Reading the project…'; }
    else if (message.type === 'failed') view.message = `The changes could not be read: ${message.text}`;
    else if (message.type === 'list') { this.list = message.list; this.problem = message.problem?.text; } // `review` follows at once
    else if (message.type === 'review' && this.list) { this.review = message; this.build(); }
  }

  /** All routes, by controller. Only when the project was read: a tick changes nothing here. */
  buildStarts(groups) {
    const all = groups.flatMap(({ starts }) => starts), routes = all.filter((one) => one.route).length;
    this.sections.routes.show(groups.map(({ name, starts }) => ({
      id: name, label: name, icon: 'symbol-class', closed: true, description: String(starts.length), spoken: `${name}, ${starts.length}`,
      children: starts.map(({ id, title, address }) => ({ id, label: title, icon: 'type-hierarchy-sub', description: address === title ? undefined : address, tooltip: address === title ? title : `${title}\n${address}`, go: { id } })),
    })), { description: String(all.length), message: all.length ? undefined : 'No routes were found in this project.' });
    this.sections.routes.view.title = routes || !all.length ? 'All routes' : 'All starting points';
  }

  build() {
    const { list, review } = this, ticked = new Set(review.methods), done = new Set(review.features), { list: main, shared, other, files, notes } = this.sections;
    const state = (kind, reviewed) => { const [icon, color] = ICONS[reviewed ? 'done' : kind]; return { icon, color }; };
    const method = (one, go) => ({ id: one.id, label: one.name, ...state(one.state, ticked.has(one.id)), description: lines(one), tooltip: `${one.name}\n${one.path}\n${one.state}, ${lines(one)}`, spoken: `${one.name}, ${one.state}, ${one.added} lines added, ${one.removed} removed, ${ticked.has(one.id) ? 'reviewed' : 'not reviewed'}`, go, menu: { kind: 'change', card: one.id, key: one.id, flow: one.state === 'deleted' ? null : `method ${one.id}` } });
    const alone = (one, page) => (one.state === 'deleted' ? { id: page, method: one.id } : { id: `method ${one.id}`, change: one.id });

    const total = list.groups.reduce((sum, group) => sum + group.features.length, 0);
    const few = list.groups.flatMap((group) => group.features).reduce((sum, feature) => sum + feature.changes.length, 0) <= FEW;
    main.show(list.groups.map(({ name, features }) => ({
      id: name, label: name, icon: 'symbol-class', description: amount(features.length, 'feature'), closed: total > MANY,
      children: features.map((feature) => {
        const left = feature.changes.filter((one) => !ticked.has(one.id)).length, all = feature.changes.length;
        return {
          id: feature.id, label: feature.title, ...(done.has(feature.id) ? state('changed', true) : { icon: 'type-hierarchy-sub' }), closed: !few, go: { id: feature.id },
          description: !left ? 'reviewed' : left < all ? `${left} of ${amount(all, 'change')} left` : amount(all, 'change'), tooltip: `${feature.title}\n${feature.route}`,
          spoken: `${feature.title}, ${feature.route}, ${amount(all, 'change')}, ${left} not reviewed`, children: feature.changes.map((one) => method(one, { id: feature.id, change: one.id })),
        };
      }),
    })), { message: this.problem, description: list.compare.label });

    shared.show(list.shared.map((one) => ({ ...method(one, alone(one, 'shared')), description: `${lines(one)}  in ${amount(one.features.length, 'feature')}`, closed: true, children: one.features.map((feature) => ({ id: feature.id, label: feature.title, icon: 'type-hierarchy-sub', description: feature.group, go: { id: feature.id, change: one.id } })) })), { description: String(list.shared.length) });
    const file = (id, beside) => {
      const one = list.files[id], { names, of } = review.open[id], parts = one.path.split('/');
      return { id: one.path, label: parts.at(-1), ...state(one.state, !names.length), description: `${lines(one)}  ${beside && one.beside ? 'outside the methods, ' : ''}${parts.slice(0, -1).join('/')}`, tooltip: `${one.path}\n${of - names.length} of ${of} parts reviewed`, spoken: `${one.path}, ${one.state}, ${one.added ?? 0} lines added, ${one.removed ?? 0} removed, ${of - names.length} of ${of} parts reviewed`, go: { id: 'files', file: id }, menu: { kind: 'change', file: id, version: review.version, flow: one.path.endsWith('.php') && one.state !== 'deleted' ? `file ${one.path}` : null } };
    };
    other.show([...list.other.map((one) => method(one, alone(one, 'other'))), ...list.otherFiles.map((id) => file(id, true))], { description: String(list.other.length + list.otherFiles.length) });
    files.show(list.files.map((_, id) => file(id)), { description: String(list.files.length) });
    notes.show(review.notes.map((note) => ({ id: note.id, label: note.body.split('\n')[0], icon: note.lost ? 'warning' : 'note', description: `${note.path.split('/').at(-1)}:${note.line}`, tooltip: `${note.path}:${note.line}\n${note.body}`, go: { note: note.id }, menu: { kind: 'note', note: note.id } })), { description: String(review.notes.length) });

    const open = review.open.reduce((sum, one) => sum + one.names.length, 0);
    this.state(list.files.length ? (total ? 'list' : list.shared.length ? 'onlyShared' : list.other.length ? 'onlyOther' : 'onlyFiles') : list.hasGit === false ? 'noGit' : list.tests ? 'onlyTests' : 'empty');
    main.view.badge = open ? { value: open, tooltip: `${amount(open, 'change')} not reviewed` } : undefined;
  }

  /** What a right-click in a list is about. */
  menuOf(id) { return this.all.map((section) => section.items.get(id)?.menu).find(Boolean); }

  /** Marks what the diagram shows. */
  select(id) { this.sections.list.select(id); if (id === 'files') this.sections.files.select(id); }

  dispose() { for (const section of this.all) section.dispose(); }
}

module.exports = { SideBar };

// One project folder in VS Code: reads it, watches it, and answers the diagram. It lives as long as the window, so the side
// bar works without the diagram and the other way round.

const vscode = require('vscode'), path = require('path'), os = require('os'), { randomBytes, createHash } = require('crypto');
const { Repository } = require('./changes');
const { Session } = require('./session');
const { isRead } = require('./code/files');
const { EditorNotes } = require('./review/editorNotes');
const { stage, discard } = require('./review/gitActions');
const { NOW, resolve } = require('./compare');
const { pickCommit, pickBranch } = require('./pick');

const REST = 10 * 60 * 1000;
const OLD = 'clarimap-before', THEN = 'clarimap-commit'; // files before a change, and as they are in a commit
const texts = new Map(); // what these files hold, by address
/** An address for a text that is not on disk. The text is part of it, so an open editor never shows another one. */
function keep(scheme, file, text) {
  const uri = vscode.Uri.from({ scheme, path: `/${file}`, query: createHash('sha1').update(text).digest('hex') });
  texts.delete(uri.toString()); texts.set(uri.toString(), text);
  if (texts.size > 300) texts.delete(texts.keys().next().value);
  return uri;
}
const textOf = (uri) => texts.get(uri.toString()) ?? 'This version is not in memory any more. Open it again from Clarimap.';

async function gitApi() {
  const git = vscode.extensions.getExtension('vscode.git');
  return (await git?.activate())?.getAPI(1) ?? git?.exports.getAPI(1) ?? null;
}

function page(webview, folder) {
  const nonce = randomBytes(16).toString('hex'), file = (name) => webview.asWebviewUri(vscode.Uri.joinPath(folder, name));
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clarimap</title><link rel="stylesheet" href="${file('style.css')}"></head>
<body><div id="app"></div>
<script nonce="${nonce}" src="${file('draw.js')}"></script>
<script nonce="${nonce}" src="${file('share.js')}"></script>
<script nonce="${nonce}" src="${file('app.js')}"></script></body></html>`;
}

/** Only real colors, for names that exist: { dark: { ground: '#0c0f14' }, light: {} }. */
const COLOR_NAMES = ['ground', 'bar', 'card', 'control', 'edge', 'ink', 'soft', 'line', 'accent', 'new', 'changed', 'deleted', 'plain', 'validation', 'controller', 'service', 'own', 'contract', 'gate', 'model', 'observer', 'job'];
function cleanColors(colors) {
  const clean = (own) => Object.fromEntries(COLOR_NAMES.filter((name) => /^#[0-9a-f]{6}$/i.test(own?.[name] ?? '')).map((name) => [name, own[name].toLowerCase()]));
  return { dark: clean(colors?.dark), light: clean(colors?.light) };
}

async function openProject(context, folder, sideBar) {
  const root = folder.uri.fsPath, watched = [];
  const git = await gitApi().catch(() => null);
  const php = vscode.workspace.getConfiguration('clarimap').get('phpPath') || 'php';
  // Ticks and notes stay in VS Code's own storage for this workspace, apart for each folder.
  const saved = (key) => `${key} ${root}`, store = { get: (key, otherwise) => context.workspaceState.get(saved(key), otherwise), update: (key, value) => context.workspaceState.update(saved(key), value) };
  const session = new Session(new Repository(root, git?.git.path), php, (message) => { sideBar.hear(message); if (message.type === 'list') sideBar.buildStarts(session.starts()); project.panel?.webview.postMessage(message); }, store);

  /** Always the same column beside the diagram, so that opening files does not split the window again and again. */
  const beside = () => (!project.panel ? vscode.ViewColumn.Active : project.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One);
  const excluded = () => { const own = vscode.workspace.getConfiguration('clarimap', folder.uri).get('exclude'); return Array.isArray(own) ? own.filter((one) => typeof one === 'string' && one.trim()) : []; };
  session.index.exclude = excluded();
  const uri = (file) => vscode.Uri.joinPath(folder.uri, file);
  const before = (change) => keep(OLD, change.oldPath, change.oldText ?? '');
  /** The newer side: the file on disk, or its text in the commit that is shown. The same text on disk is better: it can be edited. */
  const now = async (file) => {
    if (!session.versions?.to) return uri(file);
    const text = session.textOf(file, 'new') ?? (await session.repository.fileAt(session.versions.to, file));
    const disk = await vscode.workspace.fs.readFile(uri(file)).then((found) => Buffer.from(found).toString('utf8'), () => null);
    const found = text == null || disk?.replace(/\r\n/g, '\n') === text.replace(/\r\n/g, '\n') ? uri(file) : keep(THEN, file, text);
    shown.set(file, found);
    editorNotes.show(session.notes.all);
    return found;
  };
  const shown = new Map(); // the files of a commit that were opened
  const at = (line) => ({ selection: new vscode.Range(line - 1, 0, line - 1, 0), viewColumn: beside(), preview: true });

  /** A note can belong to a commit that is not shown now. */
  const noted = async ({ at: version, path: file, old }) => {
    const { to, from } = await resolve(session.repository, version.startsWith('branch ') ? { ...session.compare, kind: 'branch', branch: version.slice(7), base: session.compare.base ?? version.slice(7) } : { kind: 'commit', commit: version });
    return keep(THEN, file, (await session.repository.fileAt(old ? from : to, file)) ?? '');
  };
  const open = async (place) => vscode.window.showTextDocument(place.at && place.at !== session.version ? await noted(place) : place.change && (place.old || place.change.state === 'deleted') ? before(place.change) : await now(place.path), at(place.line));
  const compare = async ({ change, line, path: file }) => {
    if (!change) return;
    if (change.state === 'new') return open({ path: file, line, change });
    if (change.state === 'deleted') return open({ path: file, line, change });
    await vscode.commands.executeCommand('vscode.diff', before(change), await now(change.path), `${path.basename(change.path)} (${session.versions.to ? session.versions.label : 'before and now'})`, at(line));
  };

  const editorNotes = new EditorNotes({
    uriOf: (note) => {
      if ((note.at ?? null) !== session.version) return null;
      if (note.side === 'new') return session.versions.to ? shown.get(note.path) ?? null : uri(note.path);
      const change = session.model?.files.find((file) => file.oldPath === note.path);
      return change ? before(change) : null; // the old text is only known while the file is changed
    },
    fileOf: (document) => {
      const inside = document.scheme === 'file' ? path.relative(root, document.fsPath).split(path.sep).join('/') : document.path.slice(1), side = document.scheme === OLD ? 'old' : 'new';
      if (document.scheme === 'file' && session.versions?.to) return null; // the list is about a commit, not about the files on disk
      return ['file', OLD, THEN].includes(document.scheme) && session.model?.files.some((file) => (side === 'old' ? file.oldPath : file.path) === inside) ? { path: inside, side } : null;
    },
    add: (note) => session.addNote(note), edit: (id, body) => session.changeNote(id, body),
  });
  watched.push(editorNotes);
  session.onNotes = (notes) => editorNotes.show(notes);

  /** Stage or discard a whole file. */
  const change = async (work, message) => {
    const file = message.version === session.turn ? session.model?.files[message.file] : null;
    const repository = git?.getRepository(folder.uri);
    if (!file || !repository) return;
    try {
      const no = await work({ git: repository, repository: session.repository, file, kind: session.compare.kind, confirm: project.confirm, isUnsaved: (full) => vscode.workspace.textDocuments.some((document) => document.isDirty && path.relative(document.uri.fsPath, full) === '') });
      if (no) vscode.window.showWarningMessage(`Clarimap: ${no}`);
    } catch (error) { vscode.window.showErrorMessage(`Git refused: ${error.stderr || error.message}`); }
    return session.refresh(0);
  };

  const receive = async (message) => {
    if (message.type === 'memory') return session.answer(message);
    if (message.type === 'free') return session.free();
    if (message.type === 'style') return ['cards', 'flowchart', 'sequence'].includes(message.style) ? store.update('style', message.style) : undefined;
    if (message.type === 'ready') { project.panel?.webview.postMessage({ type: 'style', style: store.get('style', 'cards') }); project.sendColors(); project.sendCodeWindow(); project.sendSideBar(); project.panelReady(); return session.refresh(0); }
    if (message.type === 'colors') return vscode.workspace.getConfiguration('clarimap').update('colors', cleanColors(message.colors), vscode.ConfigurationTarget.Global);
    if (message.type === 'codeWindow') return vscode.workspace.getConfiguration('clarimap').update('codeWindow', message.beside === true ? 'beside' : undefined, vscode.ConfigurationTarget.Global);
    if (message.type === 'picked') return sideBar.select(message.id);
    if (message.type === 'sideBar') return project.showSideBar(!sideBar.visible);
    if (message.type === 'refresh') return session.refresh(0);
    if (message.type === 'share') return project.share(message);
    if (message.type === 'from') return project.compare(message.id);
    if (message.type === 'choose') return choose(project);
    if (!session.model) message = await session.wake(message); // the memory was given back
    if (message.type === 'stage') return change(stage, message);
    if (message.type === 'discard') return change(discard, message);
    if (message.type === 'copyNotes') { await project.copy(session.notes.asText()); return vscode.window.setStatusBarMessage('Notes copied', 3000); }
    if (message.type === 'settings') return vscode.commands.executeCommand('workbench.action.openSettings', 'clarimap.phpPath');
    if (message.type === 'open' || message.type === 'compare') {
      const place = session.place(message);
      if (!place) return;
      try { await (message.type === 'open' ? open : compare)(place); } catch (error) { vscode.window.showErrorMessage(`Clarimap could not open ${place.path}: ${error.message}`); }
      return;
    }
    session.answer(message);
  };
  const project = {
    root, session, receive, editorNotes, panel: null, panelReady() {}, stale: false,
    confirm: async (title, detail, button) => (await vscode.window.showWarningMessage(title, { modal: true, detail }, button)) === button,
    choice: (title, detail, ...buttons) => vscode.window.showWarningMessage(title, { modal: true, detail }, ...buttons),
    copy: (text) => vscode.env.clipboard.writeText(text),

    sendColors() { project.panel?.webview.postMessage({ type: 'colors', colors: cleanColors(vscode.workspace.getConfiguration('clarimap').get('colors')) }); },

    /** Saves a picture where the user wants it, or copies the text of the drawing. */
    async share({ kind, name, text }) {
      if (typeof text !== 'string' || !text) return;
      if (kind === 'mermaid') { await project.copy(text); return vscode.window.setStatusBarMessage('Mermaid text copied. GitHub draws it between ```mermaid and ```', 6000); }
      if (!['png', 'svg'].includes(kind)) return;
      const clean = String(name).replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').slice(0, 80).replace(/^[. ]+|[. ]+$/g, '') || 'Clarimap';
      const target = await project.where(vscode.Uri.file(path.join(project.sharedIn ?? path.join(os.homedir(), 'Downloads'), `${clean}.${kind}`)), kind);
      if (!target) return;
      project.sharedIn = path.dirname(target.fsPath);
      try { await vscode.workspace.fs.writeFile(target, Buffer.from(text, kind === 'png' ? 'base64' : 'utf8')); } catch (error) { return void vscode.window.showErrorMessage(`Clarimap could not save the picture: ${error.message}`); }
      vscode.window.showInformationMessage(`Saved ${path.basename(target.fsPath)}`, 'Show in folder').then((answer) => answer && vscode.commands.executeCommand('revealFileInOS', target));
    },
    where: (start, kind) => vscode.window.showSaveDialog({ defaultUri: start, filters: kind === 'png' ? { Picture: ['png'] } : { SVG: ['svg'] }, title: 'Save the drawing' }),

    /** Where the code stands is a setting of the user: over the diagram, or beside it. */
    sendCodeWindow() { project.panel?.webview.postMessage({ type: 'codeWindow', beside: vscode.workspace.getConfiguration('clarimap').get('codeWindow') === 'beside' }); },

    /** The button in the diagram says what it will do: show the side bar, or hide it. */
    sendSideBar() { project.panel?.webview.postMessage({ type: 'sideBar', on: sideBar.visible }); },
    async showSideBar(on) {
      if (on) return vscode.commands.executeCommand('clarimap.list.focus', { preserveFocus: true });
      await vscode.commands.executeCommand('workbench.action.closeSidebar');
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (sideBar.visible) await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar'); // the user moved it to the other side
    },

    /** Changes what is compared. @param kind now, last, commit or branch. The last two ask which one. */
    async compare(kind) {
      const chosen = kind === 'commit' ? await pickCommit(session.repository) : kind === 'branch' ? await pickBranch(session.repository) : { ...NOW, kind: kind === 'last' ? 'last' : 'now' };
      if (!chosen) { project.panel?.webview.postMessage({ type: 'compare', compare: session.model ? session.list().compare : { kind: 'now' } }); return; } // nothing chosen: the menu goes back
      return project.compareWith(chosen);
    },
    compareWith(chosen) { session.compare = chosen; return session.refresh(0); },

    /** Opens the diagram, or brings it to the front. */
    async show() {
      if (project.panel) { project.panel.reveal(undefined, true); return project.opened; }
      const views = vscode.Uri.joinPath(context.extensionUri, 'view');
      const panel = project.panel = vscode.window.createWebviewPanel('clarimap', 'Clarimap', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [views] });
      panel.iconPath = vscode.Uri.joinPath(views, 'icon.svg');
      project.opened = new Promise((resolve) => { project.panelReady = resolve; });
      panel.webview.onDidReceiveMessage(receive);
      panel.onDidDispose(() => { if (project.panel === panel) project.panel = null; project.panelReady(); project.rest(); });
      panel.webview.html = page(panel.webview, views);
      return project.opened;
    },

    /** Shows something in the diagram: a feature, a page of the list, a folder, a file or a method. */
    async go(what) { await project.show(); project.panel?.webview.postMessage({ type: 'go', ...what }); },

    /** Nobody looks at the diagram or the lists: after a while the memory is given back. */
    rest(wait = REST) { clearTimeout(project.resting); if (!project.panel && !sideBar.visible) project.resting = setTimeout(() => { if (!project.panel && !sideBar.visible) session.free(); }, wait); },

    /** Reads again if something changed while nobody looked. */
    look() { if (!session.model || project.stale) { project.stale = false; session.refresh(0); } },

    dispose() { clearTimeout(project.resting); session.stop(); project.panel?.dispose(); for (const one of watched) one.dispose(); },
  };

  /** Nobody looks: then nothing is read until somebody does. */
  const refresh = () => {
    if (session.compare.kind === 'commit') return; // a commit never changes
    if (project.panel || sideBar.visible) session.refresh(); else project.stale = true;
  };
  watched.push(sideBar.onDidChangeVisibility(() => { project.sendSideBar(); project.rest(); }));
  watched.push(vscode.workspace.onDidSaveTextDocument((document) => { if (document.uri.fsPath.startsWith(root + path.sep)) refresh(); }));
  // Git's own events wait until the window is in front. Changes from another program should not.
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*'));
  const seen = (file) => {
    const inside = path.relative(root, file.fsPath).split(path.sep).join('/');
    if (isRead(inside, session.index.exclude) || session.model?.files.some((one) => one.path === inside)) refresh();
  };
  watched.push(watcher, watcher.onDidChange(seen), watcher.onDidCreate(seen), watcher.onDidDelete(seen));
  const follow = (repository) => { if (repository && !path.relative(repository.rootUri.fsPath, root).startsWith('..')) watched.push(repository.state.onDidChange(refresh)); };
  for (const repository of git?.repositories ?? []) follow(repository);
  if (git) watched.push(git.onDidOpenRepository(follow));
  watched.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration('clarimap.colors')) project.sendColors();
    if (event.affectsConfiguration('clarimap.codeWindow')) project.sendCodeWindow();
    if (!event.affectsConfiguration('clarimap.phpPath') && !event.affectsConfiguration('clarimap.exclude', folder.uri)) return;
    session.index.exclude = excluded();
    session.index.php = vscode.workspace.getConfiguration('clarimap').get('phpPath') || 'php';
    refresh();
  }));

  return project;
}

/** Lets the user pick a folder or file to draw. */
async function choose(project) {
  project.look();
  await project.session.ready;
  const { folders, files } = project.session.explorer.places(), item = (kind, icon) => (place) => ({ label: `$(${icon}) ${place.split('/').at(-1)}`, description: place, id: `${kind} ${place}` });
  const picked = await vscode.window.showQuickPick([...folders.map(item('folder', 'folder')), ...files.map(item('file', 'file-code'))], { placeHolder: 'A folder or file to draw', matchOnDescription: true });
  if (picked) return project.go({ id: picked.id });
}

/** Finds a route by its name, address or controller. */
async function findRoute(project) {
  project.look();
  await project.session.ready;
  const items = project.session.starts().flatMap(({ name, starts }) => starts.map(({ id, title, address }) => ({ label: title, description: address === title ? name : `${address}  ·  ${name}`, id })));
  if (!items.length) return void vscode.window.showInformationMessage('No routes were found in this project.');
  const picked = await vscode.window.showQuickPick(items, { placeHolder: 'A route by its name, address or controller', matchOnDescription: true });
  if (picked) return project.go({ id: picked.id });
}

module.exports = { openProject, choose, findRoute, textOf, OLD, THEN };

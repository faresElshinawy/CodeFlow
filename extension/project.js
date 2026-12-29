// One project folder in VS Code: reads it, watches it, and answers the diagram. It lives as long as the window, so the side
// bar works without the diagram and the other way round.

const vscode = require('vscode'), path = require('path'), { randomBytes, createHash } = require('crypto');
const { Repository } = require('./changes');
const { Session } = require('./session');
const { isRead } = require('./code/files');
const { EditorNotes } = require('./review/editorNotes');
const { stage, discard } = require('./review/gitActions');

const OLD = 'code-flow-before'; // the scheme of files as they were

async function gitApi() {
  const git = vscode.extensions.getExtension('vscode.git');
  return (await git?.activate())?.getAPI(1) ?? git?.exports.getAPI(1) ?? null;
}

function page(webview, folder) {
  const nonce = randomBytes(16).toString('hex'), file = (name) => webview.asWebviewUri(vscode.Uri.joinPath(folder, name));
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Code Flow</title><link rel="stylesheet" href="${file('style.css')}"></head>
<body><div id="app"></div>
<script nonce="${nonce}" src="${file('draw.js')}"></script>
<script nonce="${nonce}" src="${file('app.js')}"></script></body></html>`;
}

/** Only real colors, for names that exist: { dark: { ground: '#0c0f14' }, light: {} }. */
const COLOR_NAMES = ['ground', 'bar', 'card', 'control', 'edge', 'ink', 'soft', 'line', 'accent', 'new', 'changed', 'deleted', 'plain', 'validation', 'controller', 'service', 'model', 'observer', 'job'];
function cleanColors(colors) {
  const clean = (own) => Object.fromEntries(COLOR_NAMES.filter((name) => /^#[0-9a-f]{6}$/i.test(own?.[name] ?? '')).map((name) => [name, own[name].toLowerCase()]));
  return { dark: clean(colors?.dark), light: clean(colors?.light) };
}

async function openProject(context, folder, sideBar) {
  const root = folder.uri.fsPath, watched = [];
  const git = await gitApi().catch(() => null);
  const php = vscode.workspace.getConfiguration('codeFlow').get('phpPath') || 'php';
  // Ticks and notes stay in VS Code's own storage for this workspace, apart for each folder.
  const saved = (key) => `${key} ${root}`, store = { get: (key, otherwise) => context.workspaceState.get(saved(key), otherwise), update: (key, value) => context.workspaceState.update(saved(key), value) };
  const session = new Session(new Repository(root, git?.git.path), php, (message) => { sideBar.hear(message); project.panel?.webview.postMessage(message); }, store);

  /** Always the same column beside the diagram, so that opening files does not split the window again and again. */
  const beside = () => (!project.panel ? vscode.ViewColumn.Active : project.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One);
  const excluded = () => { const own = vscode.workspace.getConfiguration('codeFlow', folder.uri).get('exclude'); return Array.isArray(own) ? own.filter((one) => typeof one === 'string' && one.trim()) : []; };
  session.index.exclude = excluded();
  const uri = (file) => vscode.Uri.joinPath(folder.uri, file);
  const before = (change) => vscode.Uri.from({ scheme: OLD, path: `/${change.oldPath}`, query: createHash('sha1').update(change.oldText ?? '').digest('hex') });
  const at = (line) => ({ selection: new vscode.Range(line - 1, 0, line - 1, 0), viewColumn: beside(), preview: true });

  const open = async (place) => vscode.window.showTextDocument(place.change && (place.old || place.change.state === 'deleted') ? before(place.change) : uri(place.path), at(place.line));
  const compare = async ({ change, line, path: file }) => {
    if (!change) return;
    if (change.state === 'new') return open({ path: file, line, change });
    if (change.state === 'deleted') return open({ path: file, line, change });
    await vscode.commands.executeCommand('vscode.diff', before(change), uri(change.path), `${path.basename(change.path)} (before and now)`, at(line));
  };

  const editorNotes = new EditorNotes({
    uriOf: (note) => {
      if (note.side === 'new') return uri(note.path);
      const change = session.model?.files.find((file) => file.oldPath === note.path);
      return change ? before(change) : null; // the old text is only known while the file is changed
    },
    fileOf: (document) => {
      const inside = document.scheme === 'file' ? path.relative(root, document.fsPath).split(path.sep).join('/') : document.path.slice(1), side = document.scheme === OLD ? 'old' : 'new';
      return ['file', OLD].includes(document.scheme) && session.model?.files.some((file) => (side === 'old' ? file.oldPath : file.path) === inside) ? { path: inside, side } : null;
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
      const no = await work({ git: repository, repository: session.repository, file, from: session.from, confirm: project.confirm, isUnsaved: (full) => vscode.workspace.textDocuments.some((document) => document.isDirty && path.relative(document.uri.fsPath, full) === '') });
      if (no) vscode.window.showWarningMessage(`Code Flow: ${no}`);
    } catch (error) { vscode.window.showErrorMessage(`Git refused: ${error.stderr || error.message}`); }
    return session.refresh(0);
  };

  const receive = async (message) => {
    if (message.type === 'ready') { project.sendColors(); project.panelReady(); return session.refresh(0); }
    if (message.type === 'colors') return vscode.workspace.getConfiguration('codeFlow').update('colors', cleanColors(message.colors), vscode.ConfigurationTarget.Global);
    if (message.type === 'picked') return sideBar.select(message.id);
    if (message.type === 'showList') return vscode.commands.executeCommand('codeFlow.list.focus');
    if (message.type === 'refresh') return session.refresh(0);
    if (message.type === 'from') { session.from = message.id === 'last' ? 'HEAD^' : 'HEAD'; return session.refresh(0); }
    if (message.type === 'choose') return choose(project);
    if (message.type === 'stage') return change(stage, message);
    if (message.type === 'discard') return change(discard, message);
    if (message.type === 'copyNotes') { await project.copy(session.notes.asText()); return vscode.window.setStatusBarMessage('Notes copied', 3000); }
    if (message.type === 'settings') return vscode.commands.executeCommand('workbench.action.openSettings', 'codeFlow.phpPath');
    if (message.type === 'open' || message.type === 'compare') {
      const place = session.place(message);
      if (!place) return;
      try { await (message.type === 'open' ? open : compare)(place); } catch (error) { vscode.window.showErrorMessage(`Code Flow could not open ${place.path}: ${error.message}`); }
      return;
    }
    session.answer(message);
  };
  const project = {
    root, session, receive, editorNotes, panel: null, panelReady() {}, stale: false,
    confirm: async (title, detail, button) => (await vscode.window.showWarningMessage(title, { modal: true, detail }, button)) === button,
    choice: (title, detail, ...buttons) => vscode.window.showWarningMessage(title, { modal: true, detail }, ...buttons),
    copy: (text) => vscode.env.clipboard.writeText(text),

    sendColors() { project.panel?.webview.postMessage({ type: 'colors', colors: cleanColors(vscode.workspace.getConfiguration('codeFlow').get('colors')) }); },

    /** Opens the diagram, or brings it to the front. */
    async show() {
      if (project.panel) { project.panel.reveal(undefined, true); return project.opened; }
      const views = vscode.Uri.joinPath(context.extensionUri, 'view');
      const panel = project.panel = vscode.window.createWebviewPanel('codeFlow', 'Code Flow', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [views] });
      panel.iconPath = vscode.Uri.joinPath(views, 'icon.svg');
      project.opened = new Promise((resolve) => { project.panelReady = resolve; });
      panel.webview.onDidReceiveMessage(receive);
      panel.onDidDispose(() => { if (project.panel === panel) project.panel = null; project.panelReady(); });
      panel.webview.html = page(panel.webview, views);
      return project.opened;
    },

    /** Shows something in the diagram: a feature, a page of the list, a folder, a file or a method. */
    async go(what) { await project.show(); project.panel?.webview.postMessage({ type: 'go', ...what }); },

    /** Reads again if something changed while nobody looked. */
    look() { if (!session.model || project.stale) { project.stale = false; session.refresh(0); } },

    dispose() { session.stop(); project.panel?.dispose(); for (const one of watched) one.dispose(); },
  };

  /** Nobody looks: then nothing is read until somebody does. */
  const refresh = () => { if (project.panel || sideBar.visible) session.refresh(); else project.stale = true; };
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
    if (event.affectsConfiguration('codeFlow.colors')) project.sendColors();
    if (!event.affectsConfiguration('codeFlow.phpPath') && !event.affectsConfiguration('codeFlow.exclude', folder.uri)) return;
    session.index.exclude = excluded();
    session.index.php = vscode.workspace.getConfiguration('codeFlow').get('phpPath') || 'php';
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

module.exports = { openProject, choose, OLD };

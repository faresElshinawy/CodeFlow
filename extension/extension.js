const vscode = require('vscode'), path = require('path'), { randomBytes, createHash } = require('crypto');
const { Repository } = require('./changes');
const { Session } = require('./session');
const { EditorNotes } = require('./review/editorNotes');
const { stage, discard } = require('./review/gitActions');

const OLD = 'code-flow-before';
let current = null; // the open panel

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

/** @param target { uri, line }: what to draw first. Without it, the changes. */
async function show(context, target) {
  const active = target?.uri ?? vscode.window.activeTextEditor?.document.uri;
  const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? vscode.workspace.workspaceFolders?.[0];
  if (!folder || folder.uri.scheme !== 'file') return vscode.window.showInformationMessage('Open a project folder first, then show its changes.');
  if (current?.root === folder.uri.fsPath) { current.panel.reveal(); return go(current, target); }
  current?.panel.dispose();

  const views = vscode.Uri.joinPath(context.extensionUri, 'view'), root = folder.uri.fsPath;
  const panel = vscode.window.createWebviewPanel('codeFlow', 'Code Flow', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [views] });
  const git = await gitApi().catch(() => null);
  const php = vscode.workspace.getConfiguration('codeFlow').get('phpPath') || 'php';
  // Ticks and notes stay in VS Code's own storage for this workspace, apart for each folder.
  const saved = (key) => `${key} ${root}`, store = { get: (key, otherwise) => context.workspaceState.get(saved(key), otherwise), update: (key, value) => context.workspaceState.update(saved(key), value) };
  const session = new Session(new Repository(root, git?.git.path), php, (message) => panel.webview.postMessage(message), store);
  const watched = [];

  const uri = (file) => vscode.Uri.joinPath(folder.uri, file);
  const before = (change) => vscode.Uri.from({ scheme: OLD, path: `/${change.oldPath}`, query: createHash('sha1').update(change.oldText ?? '').digest('hex') });
  const at = (line) => ({ selection: new vscode.Range(line - 1, 0, line - 1, 0), viewColumn: vscode.ViewColumn.Beside, preview: true });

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
      const no = await work({ git: repository, repository: session.repository, file, from: session.from, confirm: mine.confirm, isUnsaved: (full) => vscode.workspace.textDocuments.some((document) => document.isDirty && path.relative(document.uri.fsPath, full) === '') });
      if (no) vscode.window.showWarningMessage(`Code Flow: ${no}`);
    } catch (error) { vscode.window.showErrorMessage(`Git refused: ${error.stderr || error.message}`); }
    return session.refresh(0);
  };

  const receive = async (message) => {
    if (message.type === 'ready') return session.refresh(0);
    if (message.type === 'refresh') return session.refresh(0);
    if (message.type === 'from') { session.from = message.id === 'last' ? 'HEAD^' : 'HEAD'; return session.refresh(0); }
    if (message.type === 'choose') return choose(mine);
    if (message.type === 'stage') return change(stage, message);
    if (message.type === 'discard') return change(discard, message);
    if (message.type === 'copyNotes') { await mine.copy(session.notes.asText()); return vscode.window.setStatusBarMessage('Notes copied', 3000); }
    if (message.type === 'settings') return vscode.commands.executeCommand('workbench.action.openSettings', 'codeFlow.phpPath');
    if (message.type === 'open' || message.type === 'compare') {
      const place = session.place(message);
      if (!place) return;
      try { await (message.type === 'open' ? open : compare)(place); } catch (error) { vscode.window.showErrorMessage(`Code Flow could not open ${place.path}: ${error.message}`); }
      return;
    }
    session.answer(message);
  };
  const confirm = async (title, detail, button) => (await vscode.window.showWarningMessage(title, { modal: true, detail }, button)) === button;
  const mine = current = { root, panel, session, receive, editorNotes, confirm, copy: (text) => vscode.env.clipboard.writeText(text) };
  panel.webview.onDidReceiveMessage(receive, null, watched);

  const refresh = () => { session.refresh(); };
  watched.push(vscode.workspace.onDidSaveTextDocument((document) => { if (document.uri.fsPath.startsWith(root + path.sep)) refresh(); }));
  // Git's own events wait until the window is in front. Changes from another program should not.
  const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*'));
  const seen = (file) => {
    const inside = path.relative(root, file.fsPath).split(path.sep).join('/');
    if ((inside.endsWith('.php') && !/^(vendor|node_modules|storage|bootstrap\/cache)\//.test(inside)) || session.model?.files.some((one) => one.path === inside)) refresh();
  };
  watched.push(watcher, watcher.onDidChange(seen), watcher.onDidCreate(seen), watcher.onDidDelete(seen));
  const follow = (repository) => { if (repository && !path.relative(repository.rootUri.fsPath, root).startsWith('..')) watched.push(repository.state.onDidChange(refresh)); };
  for (const repository of git?.repositories ?? []) follow(repository);
  if (git) watched.push(git.onDidOpenRepository(follow));
  watched.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (!event.affectsConfiguration('codeFlow.phpPath')) return;
    session.index.php = vscode.workspace.getConfiguration('codeFlow').get('phpPath') || 'php';
    refresh();
  }));

  panel.onDidDispose(() => { session.stop(); for (const one of watched) one.dispose(); if (current === mine) current = null; });
  panel.webview.html = page(panel.webview, views);
  return go(mine, target);
}

/** Draws a place in the project, once the project was read. */
async function go({ root, session, panel }, target) {
  if (!target) return;
  await session.ready;
  const place = path.relative(root, target.uri.fsPath).split(path.sep).join('/'), id = session.explorer.find(place, target.line);
  if (id) return panel.webview.postMessage({ type: 'go', id });
  vscode.window.showInformationMessage(`Code Flow has nothing to draw for ${place || 'the project folder'}. It knows the PHP files in the folders of composer.json, and the routes.`);
}

async function choose({ session, panel }) {
  await session.ready;
  const { folders, files } = session.explorer.places(), item = (kind, icon) => (place) => ({ label: `$(${icon}) ${place.split('/').at(-1)}`, description: place, id: `${kind} ${place}` });
  const picked = await vscode.window.showQuickPick([...folders.map(item('folder', 'folder')), ...files.map(item('file', 'file-code'))], { placeHolder: 'A folder or file to draw', matchOnDescription: true });
  if (picked) panel.webview.postMessage({ type: 'go', id: picked.id });
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('codeFlow.show', () => show(context)),
    vscode.commands.registerCommand('codeFlow.showPlace', (uri) => { const target = uri ?? vscode.window.activeTextEditor?.document.uri; return show(context, target && { uri: target }); }),
    vscode.commands.registerCommand('codeFlow.showMethod', () => { const editor = vscode.window.activeTextEditor; return show(context, editor && { uri: editor.document.uri, line: editor.selection.active.line + 1 }); }),
    vscode.commands.registerCommand('codeFlow.choose', async () => { await show(context); if (current) await choose(current); }),
    ...Object.entries({ saveNote: 'save', editNote: 'edit', keepNote: 'keep', cancelNote: 'cancel' }).map(([name, method]) => vscode.commands.registerCommand(`codeFlow.${name}`, (what) => current?.editorNotes[method](what))),
    vscode.commands.registerCommand('codeFlow.deleteNote', (comment) => current?.session.changeNote(comment.id)),
    // The left side of a diff: the file as it was, straight from what was read.
    vscode.workspace.registerTextDocumentContentProvider(OLD, {
      provideTextDocumentContent: (uri) => current?.session.model?.files.find((file) => `/${file.oldPath}` === uri.path)?.oldText ?? '',
    }),
  );
  return { current: () => current }; // for the tests
}

module.exports = { activate, deactivate() { current?.session.stop(); } };

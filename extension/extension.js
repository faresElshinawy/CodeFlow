const vscode = require('vscode'), path = require('path');
const { openProject, choose, findRoute, textOf, OLD, THEN } = require('./project');
const { SideBar } = require('./sideBar');

function activate(context) {
  let current = null, opening = null;
  const sideBar = new SideBar();

  const close = () => { current?.dispose(); current = null; opening = null; sideBar.clear(); };

  /** The project of a file, or else of the open editor, or else the first one. */
  const project = async (uri) => {
    const active = uri ?? vscode.window.activeTextEditor?.document.uri;
    const folder = (active && vscode.workspace.getWorkspaceFolder(active)) ?? (current && vscode.workspace.workspaceFolders?.find((one) => one.uri.fsPath === current.root)) ?? vscode.workspace.workspaceFolders?.[0];
    if (!folder || folder.uri.scheme !== 'file') { sideBar.state('noFolder'); return null; }
    if (opening?.root === folder.uri.fsPath) return opening.project;
    close();
    const mine = opening = { root: folder.uri.fsPath, project: openProject(context, folder, sideBar) };
    const made = await mine.project;
    if (opening === mine) current = made; else made.dispose();
    return made;
  };

  const need = async (uri) => (await project(uri)) ?? void vscode.window.showInformationMessage('Open a project folder first, then use Clarimap.');

  /** Draws a place in the project, once the project was read. @param what a file or folder, or a changed file of Source Control */
  const draw = async (what, line) => {
    const uri = what?.resourceUri ?? what, found = uri && await need(uri);
    if (!found) return;
    found.look();
    await Promise.all([found.show(), found.session.ready]);
    const place = path.relative(found.root, uri.fsPath).split(path.sep).join('/'), id = found.session.explorer.find(place, line);
    if (id) return found.go({ id });
    const file = found.session.model.files.findIndex((one) => one.path === place || one.oldPath === place);
    if (file >= 0) return found.go({ id: 'files', file }); // it was deleted, or it is not PHP: then there is only its change to show
    vscode.window.showInformationMessage(`Clarimap has nothing to draw for ${place || 'the project folder'}. It draws PHP files and the folders they are in.`);
  };

  const deleteAll = async () => {
    const found = await need();
    if (!found) return;
    const { notes, ticks } = found.session, some = (count, name) => `${count} ${name}${count === 1 ? '' : 's'}`;
    if (!notes.all.length && !ticks.all.size) return vscode.window.showInformationMessage('There are no notes and no ticks to delete.');
    const both = notes.all.length && ticks.all.size, buttons = [both && 'Delete both', notes.all.length && 'Delete notes', ticks.all.size && 'Delete ticks'].filter(Boolean);
    const answer = await found.choice('Delete your notes and ticks?', `This project has ${some(notes.all.length, 'note')} and ${some(ticks.all.size, 'tick')}. This cannot be undone. Your code is not touched.`, ...buttons);
    if (answer) found.session.forget({ notes: answer !== 'Delete ticks', ticks: answer !== 'Delete notes' });
  };

  /** `what` is an item of a list, or what the diagram says about the place that was clicked. */
  const act = (work) => async (what) => { const target = typeof what === 'string' ? sideBar.menuOf(what) : what?.target, found = target && await need(); if (found) return work(found, target); };
  const editor = () => vscode.window.activeTextEditor;
  const commands = {
    show: async () => { const found = await need(); if (found) { await vscode.commands.executeCommand('clarimap.list.focus', { preserveFocus: true }); await found.show(); found.panel?.reveal(); } },
    showPlace: (what) => draw(what ?? editor()?.document.uri),
    showFile: () => draw(editor()?.document.uri),
    showMethod: () => draw(editor()?.document.uri, (editor()?.selection.active.line ?? 0) + 1),
    findRoute: async () => { const found = await need(); if (found) await findRoute(found); },
    choose: async () => { const found = await need(); if (found) await choose(found); },
    pick: async (what) => { const found = await need(); if (found) await (what.note ? found.receive({ type: 'open', note: what.note }) : found.go(what)); },
    refresh: async () => (await need())?.session.refresh(0),
    compareNow: async () => (await need())?.receive({ type: 'from', id: 'now' }),
    compareLast: async () => (await need())?.receive({ type: 'from', id: 'last' }),
    compareCommit: async () => (await need())?.compare('commit'),
    compareBranch: async () => (await need())?.compare('branch'),
    deleteAll,
    // The right-click menu of a card, a row or an item of the lists.
    menuOpen: act((found, target) => found.receive({ ...target, type: 'open' })),
    menuDiff: act((found, target) => found.receive({ ...target, type: 'compare' })),
    menuFlow: act((found, target) => target.flow && found.go({ id: target.flow })),
    menuTick: act((found, { key, file, version }) => found.receive({ type: 'tick', ...(key ? { method: key } : { file, version }), on: !found.session.isTicked({ key, file }) })),
    menuPath: act((found, target) => { const place = found.session.place(target); if (place) return found.copy(place.path); }),
    menuDeleteNote: act((found, { note }) => found.session.changeNote(note)),
    saveNote: (what) => current?.editorNotes.save(what), editNote: (what) => current?.editorNotes.edit(what),
    keepNote: (what) => current?.editorNotes.keep(what), cancelNote: (what) => current?.editorNotes.cancel(what),
    deleteNote: (comment) => current?.session.changeNote(comment.id),
  };

  const look = async () => { if (sideBar.visible) (await project())?.look(); };
  context.subscriptions.push(
    sideBar, sideBar.onDidChangeVisibility(look), { dispose: close },
    vscode.workspace.onDidChangeWorkspaceFolders(() => { if (current && !vscode.workspace.workspaceFolders?.some((one) => one.uri.fsPath === current.root)) close(); look(); }),
    ...Object.entries(commands).map(([name, work]) => vscode.commands.registerCommand(`clarimap.${name}`, work)),
    // Files as they were: before a change, or in a commit.
    ...[OLD, THEN].map((scheme) => vscode.workspace.registerTextDocumentContentProvider(scheme, { provideTextDocumentContent: textOf })),
  );
  look();
  return { current: () => current, sideBar }; // for the tests
}

module.exports = { activate, deactivate() {} };

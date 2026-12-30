// Runs inside VS Code.
const vscode = require('vscode'), assert = require('assert'), fs = require('fs'), path = require('path');

const until = async (what, check) => { for (let tries = 0; tries < 200; tries++) { const found = await check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error(`waited too long for: ${what}`); };

exports.run = async () => {
  const lines = [], save = (line) => fs.writeFileSync(process.env.CLARIMAP_RESULT, [...lines, line].join('\n'));
  const step = async (name, work) => {
    save(`FAIL ${name}: did not finish`);
    try { await work(); lines.push(`ok   ${name}`); } catch (error) { lines.push(`FAIL ${name}: ${error.message}`); }
    save('');
  };
  const extension = vscode.extensions.getExtension('faresElshinawy.code-clarimap'), root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const { current, sideBar } = await extension.activate();
  let session, receive;
  const SERVICE = 'app/Services/OrderService.php';

  await step('the command opens the panel', async () => {
    await vscode.commands.executeCommand('clarimap.show');
    ({ session, receive } = await until('the project', current));
    assert.ok(current().panel);
  });
  await step('the screen starts under its security policy and asks for the first feature', () => until('a flow', () => session.flow?.title === 'Cancel order'));
  await step("a php path in the project's own settings is ignored", () => { assert.equal(session.index.php, 'php'); assert.ok(session.model.listed.length); });
  await step('open file goes to the line of the method', async () => {
    await receive({ type: 'open', card: 'app\\services\\orderservice' });
    const editor = vscode.window.activeTextEditor;
    assert.equal(path.basename(editor.document.fileName), 'OrderService.php');
    assert.match(editor.document.lineAt(editor.selection.start.line).text, /function cancel/);
  });
  await step('open diff shows the old and the new file', async () => {
    await receive({ type: 'compare', card: 'app\\services\\orderservice' });
    const input = await until('the diff', () => { const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input; return tab instanceof vscode.TabInputTextDiff && tab; });
    assert.match((await vscode.workspace.openTextDocument(input.original)).getText(), /OldMath::half/);
    assert.doesNotMatch((await vscode.workspace.openTextDocument(input.modified)).getText(), /OldMath::half/);
  });
  await step('opening files does not split the window again and again', async () => {
    for (const card of ['app\\services\\orderservice', 'app\\http\\controllers\\ordercontroller', 'app\\services\\orderservice']) await receive({ type: 'open', card });
    assert.equal(vscode.window.tabGroups.all.length, 2);
  });
  await step('a name in the code opens its file', async () => {
    for (const [card, file, text] of [['class app\\rules\\goodreason', /GoodReason\.php$/, /class GoodReason/], ['method app\\services\\pricemap::price', /PriceMap\.php$/, /function price/]]) {
      await receive({ type: 'open', card });
      const editor = vscode.window.activeTextEditor;
      assert.match(editor.document.fileName, file); assert.match(editor.document.lineAt(editor.selection.start.line).text, text);
    }
  });
  await step('a deleted file opens as it was', async () => {
    await receive({ type: 'open', card: 'app\\services\\oldmath::half' });
    assert.match(vscode.window.activeTextEditor.document.getText(), /class OldMath/);
  });
  await step('a link opens the line behind it', async () => {
    const link = session.flow.links.findIndex((one) => one.kind === 'saves');
    await receive({ type: 'open', link, at: 0 });
    assert.match(vscode.window.activeTextEditor.document.lineAt(vscode.window.activeTextEditor.selection.start.line).text, /->update\(/);
  });
  await step('a file with spaces in its name opens', async () => {
    await receive({ type: 'open', file: session.model.files.findIndex((file) => file.path.includes(' ')), version: session.turn });
    assert.match(vscode.window.activeTextEditor.document.fileName, /Names with spaces\.php$/);
  });
  await step('a folder of the Explorer is drawn', async () => {
    await vscode.commands.executeCommand('clarimap.showPlace', vscode.Uri.file(path.join(root, 'app', 'Services')));
    await until('the folder', () => session.flow?.id === 'folder app/Services');
  });
  await step('the method at the cursor is drawn', async () => {
    const editor = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'app/Services/PriceMap.php'))), line = editor.document.getText().split('\n').findIndex((text) => text.includes('function price'));
    editor.selection = new vscode.Selection(line, 0, line, 0);
    await vscode.commands.executeCommand('clarimap.showMethod');
    await until('the method', () => session.flow?.id === 'method app\\services\\pricemap::price');
  });
  await step('the route at the cursor is drawn', async () => {
    const editor = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'routes/api.php'))), line = editor.document.getText().split('\n').findIndex((text) => text.includes("'cancel'"));
    editor.selection = new vscode.Selection(line, 0, line, 0);
    await vscode.commands.executeCommand('clarimap.showMethod');
    await until('the route', () => session.flow?.id === 'route PUT /api/orders/{order}/cancel in routes/api.php');
    await vscode.commands.executeCommand('clarimap.showFile');
    await until('the whole file', () => session.flow?.id === 'file routes/api.php');
    assert.equal(session.flow.cards['routes/api.php'].method, '5 routes');
  });
  await step('a changed file of Source Control is drawn, or else its change is shown', async () => {
    const pick = (name) => vscode.commands.executeCommand('clarimap.showPlace', { resourceUri: vscode.Uri.file(path.join(root, name)) }), asked = [], { answer } = session;
    await pick(SERVICE); await until('the file', () => session.flow?.id === `file ${SERVICE}`);
    session.answer = (message) => { asked.push(message); return answer.call(session, message); };
    try {
      for (const name of ['docs/orders.yaml', 'app/Services/OldMath.php']) { await pick(name); await until(name, () => asked.some((one) => one.type === 'file' && session.model.files[one.id].path === name)); }
    } finally { delete session.answer; }
    await pick(SERVICE); await until('the file again', () => session.flow?.id === `file ${SERVICE}`);
  });
  await step('"Observe in Clarimap" stands in every right-click menu', async () => {
    const { menus, commands } = extension.packageJSON.contributes;
    for (const [menu, command] of [['explorer/context', 'showPlace'], ['editor/title/context', 'showPlace'], ['scm/resourceState/context', 'showPlace'], ['editor/context', 'showMethod']]) {
      assert.ok(menus[menu].some((one) => one.command === `clarimap.${command}`), menu);
      assert.equal(commands.find((one) => one.command === `clarimap.${command}`).title, 'Observe in Clarimap');
    }
  });
  await step('the new commands are in the menus', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const name of ['show', 'choose', 'showPlace', 'showMethod', 'showFile', 'findRoute', 'pick', 'deleteAll', 'menuOpen', 'menuTick']) assert.ok(all.includes(`clarimap.${name}`), name);
  });
  await step('saving a file refreshes the diagram', async () => {
    const file = vscode.Uri.file(path.join(root, 'app/Models/Customer.php')), document = await vscode.workspace.openTextDocument(file), edit = new vscode.WorkspaceEdit();
    edit.replace(file, new vscode.Range(0, 0, document.lineCount, 0), document.getText().replace('return "x"', 'return "y"'));
    await vscode.workspace.applyEdit(edit); await document.save();
    await until('the new change', () => session.model.changed.has('app\\models\\customer::label'));
    await until('the flow', () => session.flow);
  });
  await step('a change made outside VS Code refreshes it too', async () => {
    fs.appendFileSync(path.join(root, 'docs/orders.yaml'), 'more: 1\n');
    await until('the new text', () => session.model.files.find((file) => file.path === 'docs/orders.yaml')?.newText.includes('more'));
  });
  const full = path.join(root, SERVICE), read = (file = full) => fs.readFileSync(file, 'utf8');
  const file = (name) => session.model.files.findIndex((one) => one.path === name), message = (type, name) => ({ type, file: file(name), version: session.turn });
  const asked = []; let agree = false;
  current().confirm = async (...question) => { asked.push(question.join(' ')); return agree; };

  await step('a note from the popup appears in the editor', async () => {
    await receive({ type: 'note', file: file(SERVICE), version: session.turn, side: 'new', line: 12, body: 'Is this right?' });
    const [thread] = [...current().editorNotes.threads.values()];
    assert.equal(thread.uri.fsPath.toLowerCase(), full.toLowerCase());
    assert.equal(thread.range.start.line, 11);
    assert.equal(thread.comments[0].body.value.replace(/&nbsp;/g, ' '), 'Is this right?');
  });
  await step('a note from the editor is saved, edited and deleted', async () => {
    const { editorNotes } = current(), thread = editorNotes.controller.createCommentThread(vscode.Uri.file(full), new vscode.Range(2, 0, 2, 0), []);
    await vscode.commands.executeCommand('clarimap.saveNote', { thread, text: 'from the editor' });
    const note = await until('the note', () => session.notes.all.find((one) => one.body === 'from the editor'));
    assert.equal(note.line, 3);
    const comment = () => editorNotes.threads.get(note.id)?.comments[0];
    await vscode.commands.executeCommand('clarimap.editNote', comment());
    assert.equal(comment().mode, vscode.CommentMode.Editing);
    await vscode.commands.executeCommand('clarimap.keepNote', { ...comment(), body: 'changed' });
    assert.equal(session.notes.all.find((one) => one.id === note.id).body, 'changed');
    await vscode.commands.executeCommand('clarimap.deleteNote', comment());
    assert.ok(!session.notes.all.some((one) => one.id === note.id) && !comment());
  });
  await step('all notes are copied', async () => {
    let copied; current().copy = async (text) => { copied = text; }; // not into the real clipboard
    await receive({ type: 'copyNotes' });
    assert.match(copied, /OrderService\.php:12\n> .*\nIs this right\?/);
  });
  await step('ticks and notes are in the storage of the workspace', () => { receive({ type: 'tick', file: file(SERVICE), version: session.turn, on: true }); assert.ok(session.ticks.store.get('ticks', []).length); assert.equal(session.ticks.store.get('notes', []).length, 1); });
  await step('cancelling a discard changes nothing', async () => { const text = read(); await receive(message('discard', SERVICE)); assert.equal(asked.length, 1); assert.equal(read(), text); });
  await step('unsaved text stops a discard', async () => {
    agree = true;
    const document = await vscode.workspace.openTextDocument(full), edit = new vscode.WorkspaceEdit(), text = read();
    edit.insert(document.uri, new vscode.Position(0, 0), ' '); await vscode.workspace.applyEdit(edit);
    await receive(message('discard', SERVICE));
    assert.equal(asked.length, 1); assert.equal(read(), text); assert.ok(document.isDirty);
    await vscode.window.showTextDocument(document); await vscode.commands.executeCommand('workbench.action.files.revert');
  });
  await step('stage, then discard keeps the staged part', async () => {
    await receive(message('stage', SERVICE));
    await until('staged', () => { const one = session.model.files[file(SERVICE)]; return one?.staged && !one.unstaged; });
    const staged = read();
    await receive(message('discard', SERVICE)); // staged only: refused
    assert.equal(asked.length, 1); assert.equal(read(), staged);
    fs.appendFileSync(full, '// more\n');
    await until('the new line', () => session.model.files[file(SERVICE)]?.unstaged);
    await receive(message('discard', SERVICE));
    assert.match(asked.at(-1), /The staged part stays/); await until('the file', () => read() === staged);
  });
  await step('a deleted file comes back, a new one goes, also with spaces in the name', async () => {
    await receive(message('discard', 'app/Services/OldMath.php')); await until('the old file', () => fs.existsSync(path.join(root, 'app/Services/OldMath.php')));
    await until('the list', () => file('app/Services/OldMath.php') < 0);
    await receive(message('discard', 'app/Services/NewThing.php')); await until('the new file to go', () => !fs.existsSync(path.join(root, 'app/Services/NewThing.php')));
    await until('the list', () => file('app/Services/NewThing.php') < 0);
    await receive(message('discard', 'app/Names with spaces.php')); await until('the file with spaces', () => read(path.join(root, 'app/Names with spaces.php')).includes('return 1'));
    assert.ok(read(path.join(root, 'docs/orders.yaml')).includes('more'), 'other files are left alone');
  });
  const labels = (section) => section.top.map((id) => section.items.get(id).label), itemOf = (section, label) => [...section.items].find(([, item]) => item.label === label);
  await step('the side bar lists the changes under their feature', async () => {
    await receive({ type: 'tick', method: 'app\\services\\orderservice::cancel', on: false });
    const { list, notes, files } = sideBar.sections;
    assert.deepEqual(labels(list), ['OrderController']);
    const [id, feature] = itemOf(list, 'Cancel order');
    assert.ok(feature.kids.map((kid) => list.items.get(kid).label).includes('OrderService.cancel()'));
    assert.match((await list.getTreeItem(id)).accessibilityInformation.label, /^Cancel order, PUT .* not reviewed$/);
    assert.equal(notes.top.length, 1);
    assert.equal(files.top.length, session.model.files.length);
    assert.equal(list.view.badge.value, session.parts.flat().filter((part) => !session.ticks.has(part)).length);
  });
  await step('a click on a change in the side bar opens the diagram there', async () => {
    current().panel.dispose(); await until('closed', () => !current().panel);
    session.flow = null;
    await vscode.commands.executeCommand('clarimap.pick', itemOf(sideBar.sections.list, 'OrderService.cancel()')[1].go);
    await until('the diagram', () => current().panel && session.flow?.title === 'Cancel order');
  });
  await step('all routes are in the side bar, and a click opens one', async () => {
    const { routes } = sideBar.sections, [first] = routes.top, kids = routes.getChildren(first).map((id) => routes.getTreeItem(id));
    assert.deepEqual([routes.top.map((id) => routes.getTreeItem(id).label), kids.map(({ label, description }) => `${label} ${description}`)], [['OrderController', 'RefundController'], ['Cancel order PUT /api/orders/{order}/cancel', 'Gone order DELETE /api/orders/{order}', 'List orders GET /api/orders']]);
    assert.equal(routes.getTreeItem(first).collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
    const { command } = kids[2]; await vscode.commands.executeCommand(command.command, ...command.arguments);
    await until('the route', () => session.flow?.id === 'route GET /api/orders in routes/api.php');
    const chosen = vscode.commands.executeCommand('clarimap.findRoute'); await new Promise((resolve) => setTimeout(resolve, 900));
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem'); await chosen;
    await until('the changed route in the review', () => session.flow?.id === 'app\\http\\controllers\\ordercontroller::cancel');
  });
  await step('the button in the diagram shows and hides the side bar', async () => {
    const sent = [], { panel } = current(), post = panel.webview.postMessage.bind(panel.webview);
    await vscode.commands.executeCommand('clarimap.list.focus'); await until('the side bar', () => sideBar.visible); await new Promise((resolve) => setTimeout(resolve, 800)); // VS Code is still showing it: a person is slower than this
    panel.webview.postMessage = (message) => { sent.push(message); return post(message); };
    await receive({ type: 'sideBar' }); await until('it to hide', () => !sideBar.visible);
    await until('the button to know', () => sent.some((one) => one.type === 'sideBar' && !one.on)); await new Promise((resolve) => setTimeout(resolve, 800)); assert.ok(!sideBar.visible, 'it stays hidden');
    await receive({ type: 'sideBar' }); await until('it to come back', () => sideBar.visible);
    await until('the button to know again', () => sent.at(-1).type === 'sideBar' && sent.at(-1).on);
    panel.webview.postMessage = post;
  });
  await step('the right-click menu works from the lists and the diagram', async () => {
    const [id] = itemOf(sideBar.sections.list, 'OrderService.cancel()'), key = 'app\\services\\orderservice::cancel';
    await vscode.commands.executeCommand('clarimap.menuTick', id); assert.ok(session.isTicked({ key }));
    await vscode.commands.executeCommand('clarimap.menuTick', { target: { card: 'app\\services\\orderservice', key } }); assert.ok(!session.isTicked({ key }));
    let copied; current().copy = async (text) => { copied = text; };
    await vscode.commands.executeCommand('clarimap.menuPath', id); assert.equal(copied, SERVICE);
    await vscode.commands.executeCommand('clarimap.menuOpen', id); assert.match(vscode.window.activeTextEditor.document.fileName, /OrderService\.php$/);
    await vscode.commands.executeCommand('clarimap.menuFlow', id); await until('its flow', () => session.flow?.title === 'OrderService.cancel()');
  });
  await step('the chosen drawing is remembered', async () => {
    const saved = () => session.ticks.store.get('style', 'cards');
    await receive({ type: 'style', style: 'flowchart' }); assert.equal(saved(), 'flowchart');
    await receive({ type: 'style', style: 'nonsense' }); assert.equal(saved(), 'flowchart');
    await receive({ type: 'style', style: 'cards' });
  });
  await step('own colors are saved, and nonsense is left out', async () => {
    const config = () => vscode.workspace.getConfiguration('clarimap').get('colors');
    await receive({ type: 'colors', colors: { dark: { ground: '#101010', ink: 'url(x)', nothing: '#111111' }, light: 5 } });
    assert.deepEqual(JSON.parse(JSON.stringify(config())), { dark: { ground: '#101010' }, light: {} });
    await receive({ type: 'colors', colors: {} });
  });
  await step('the code stands over the diagram, until the user wants it beside', async () => {
    const config = () => vscode.workspace.getConfiguration('clarimap'), sent = [], { webview } = current().panel, post = webview.postMessage.bind(webview);
    assert.equal(config().get('codeWindow'), 'over');
    webview.postMessage = (message) => { sent.push(message); return post(message); };
    await receive({ type: 'codeWindow', beside: true });
    assert.equal(config().get('codeWindow'), 'beside');
    await until('the diagram to hear it', () => sent.some((one) => one.type === 'codeWindow' && one.beside === true));
    await receive({ type: 'codeWindow', beside: false });
    assert.equal(config().inspect('codeWindow').globalValue, undefined, 'back to the default, nothing stays in the settings');
  });
  await step('a picture is saved where the user says, and the text is copied', async () => {
    let copied; current().copy = async (text) => { copied = text; };
    const project = current(), { where } = project, places = [], target = (name) => vscode.Uri.file(path.join(root, '..', name));
    project.where = async (start, kind) => { places.push([path.basename(start.fsPath), kind]); return target(`saved.${kind}`); };
    await receive({ type: 'share', kind: 'svg', name: 'Cancel/order: ä?', text: '<svg/>' }); await receive({ type: 'share', kind: 'png', name: '../..', text: Buffer.from('dots').toString('base64') });
    assert.deepEqual(places, [['Cancel order ä.svg', 'svg'], ['Clarimap.png', 'png']]);
    assert.equal(read(target('saved.svg').fsPath), '<svg/>'); assert.equal(read(target('saved.png').fsPath), 'dots');
    project.where = async () => undefined; await receive({ type: 'share', kind: 'svg', name: 'x', text: 'new' }); assert.equal(read(target('saved.svg').fsPath), '<svg/>', 'cancelled');
    await receive({ type: 'share', kind: 'exe', name: 'x', text: 'new' });
    await receive({ type: 'share', kind: 'mermaid', text: 'flowchart LR' }); assert.equal(copied, 'flowchart LR');
    project.where = where; await vscode.commands.executeCommand('notifications.clearAll');
  });
  await step('delete all asks, and deletes what was chosen', async () => {
    await receive({ type: 'tick', file: file('docs/orders.yaml'), version: session.turn, on: true });
    const answer = (what) => { current().choice = async (...question) => { asked.push(question.join(' ')); return what; }; return vscode.commands.executeCommand('clarimap.deleteAll'); };
    await answer(undefined); assert.ok(session.notes.all.length && session.ticks.all.size); assert.match(asked.at(-1), /1 note and \d+ ticks?\. .*Delete both Delete notes Delete ticks/);
    await answer('Delete notes'); assert.ok(!session.notes.all.length && session.ticks.all.size);
    await answer('Delete ticks'); assert.equal(session.ticks.all.size, 0); assert.deepEqual(session.ticks.store.get('ticks'), []);
  });
  await step('closing the diagram leaves the side bar working', async () => { current().panel.dispose(); await until('closed', () => !current().panel); assert.ok(sideBar.sections.list.top.length); });
  await step('the memory is given back when nobody looks, and comes back with the side bar', async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    current().rest(50); await wait(300); assert.ok(session.model, 'the side bar is still open');
    await vscode.commands.executeCommand('workbench.action.closeSidebar'); await until('it to hide', () => !sideBar.visible);
    current().rest(50); await until('the memory to be free', () => !session.model);
    assert.equal(session.memory().files, 0);
    await wait(500); await vscode.commands.executeCommand('clarimap.list.focus');
    await until('the project to be read again', () => session.model && sideBar.sections.list.top.length);
  });
  await step('a right-click works after the memory was given back', async () => {
    current().panel?.dispose(); await vscode.commands.executeCommand('workbench.action.closeSidebar');
    await until('nobody to look', () => !sideBar.visible && !current().panel);
    current().rest(50); await until('the memory to be free', () => !session.model);
    await vscode.commands.executeCommand('clarimap.showPlace', vscode.Uri.file(path.join(root, 'app', 'Jobs')));
    await until('the folder', () => session.flow?.id === 'folder app/Jobs');
    current().panel.dispose(); await vscode.commands.executeCommand('clarimap.list.focus');
  });
  await step('a folder can be drawn with the panel closed', async () => {
    await vscode.commands.executeCommand('clarimap.showPlace', vscode.Uri.file(path.join(root, 'app', 'Models')));
    await until('the folder', () => current()?.session.flow?.id === 'folder app/Models');
  });

  const { execFileSync } = require('child_process');
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const accept = async () => { // presses Enter in the search box that is open
    await new Promise((resolve) => setTimeout(resolve, 700));
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
  };
  await step('a commit is picked from the list and shown', async () => {
    git('add', '-A'); git('commit', '-qm', 'Everything so far');
    fs.appendFileSync(full, '// newer than the commit\n');
    const chosen = current().compare('commit'); await accept(); await chosen;
    await until('the commit', () => session.versions?.to === git('rev-parse', 'HEAD'));
    assert.match(sideBar.sections.list.view.description, /^Commit [0-9a-f]+: Everything so far$/);
  });
  await step('a file of a commit opens as it was then', async () => {
    await receive({ type: 'open', file: file(SERVICE), version: session.turn });
    const { document } = vscode.window.activeTextEditor;
    assert.equal(document.uri.scheme, 'clarimap-commit');
    assert.equal(document.languageId, 'php');
    assert.ok(document.getText().includes('class OrderService') && !document.getText().includes('newer than the commit'));
    await receive({ type: 'compare', file: file(SERVICE), version: session.turn });
    const input = await until('the diff', () => { const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input; return tab instanceof vscode.TabInputTextDiff && tab; });
    assert.deepEqual([input.original.scheme, input.modified.scheme], ['clarimap-before', 'clarimap-commit']);
  });
  await step('a file that is still the same opens from disk', async () => {
    await receive({ type: 'open', file: file('docs/orders.yaml'), version: session.turn });
    assert.equal(vscode.window.activeTextEditor.document.uri.scheme, 'file');
  });
  await step('a note on a commit shows on its file, and opens it later', async () => {
    await receive({ type: 'note', file: file(SERVICE), version: session.turn, side: 'new', line: 4, body: 'then' });
    const note = session.notes.all.at(-1);
    assert.equal(current().editorNotes.threads.get(note.id)?.uri.scheme, 'clarimap-commit');
    await receive({ type: 'from', id: 'now' });
    await until('now', () => session.model && !session.versions.to);
    assert.ok(!current().editorNotes.threads.has(note.id));
    await receive({ type: 'open', note: note.id });
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor.document.uri.scheme, 'clarimap-commit'); assert.equal(editor.selection.start.line, 3);
    session.changeNote(note.id);
  });
  await step('a branch is picked in two steps', async () => {
    git('branch', 'develop', 'HEAD^');
    const chosen = current().compare('branch'); await accept(); await accept(); await chosen;
    await until('the branch', () => / since develop$/.test(session.versions?.label ?? ''));
    assert.ok(session.model.files.length);
  });
  await step('closing the search box changes nothing', async () => {
    const { compare } = session, chosen = current().compare('commit'); // Git may report the new branch just now, so a refresh proves nothing
    await new Promise((resolve) => setTimeout(resolve, 700)); await vscode.commands.executeCommand('workbench.action.closeQuickOpen'); await chosen;
    assert.equal(session.compare, compare);
    await receive({ type: 'from', id: 'now' }); await until('now', () => !session.versions.to);
  });
  if (process.env.CLARIMAP_HOLD) { // for pictures: stay open until the file is there
    const { after } = require('../shop');
    for (const [name, text] of Object.entries(after)) { const one = path.join(root, name); if (text === null) fs.rmSync(one, { force: true }); else fs.writeFileSync(one, text); }
    for (const name of ['workbench.action.files.revert', 'workbench.action.closeAllEditors', 'workbench.action.closePanel', 'workbench.action.closeAuxiliaryBar', 'notifications.clearAll', 'clarimap.show']) await vscode.commands.executeCommand(name);
    fs.writeFileSync(`${process.env.CLARIMAP_HOLD}.ready`, '');
    await until('the pictures', () => fs.existsSync(process.env.CLARIMAP_HOLD));
  }
  if (lines.some((line) => line.startsWith('FAIL'))) throw new Error('see the result');
};

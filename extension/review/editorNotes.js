// Shows the notes in VS Code's own editors and diffs, and takes new ones from there.

const vscode = require('vscode');

class EditorNotes {
  /**
   * @param on { uriOf(note) -> Uri | null, fileOf(uri) -> { path, side } | null, add(place), edit(id, body), remove(id) }
   */
  constructor(on) {
    this.on = on;
    this.threads = new Map();
    this.controller = vscode.comments.createCommentController('codeFlow', 'Code Flow notes');
    this.controller.options = { prompt: 'Write a note', placeHolder: 'Only you can see it' };
    this.controller.commentingRangeProvider = { provideCommentingRanges: (document) => (on.fileOf(document.uri) ? [new vscode.Range(0, 0, document.lineCount - 1, 0)] : []) };
  }

  show(notes) {
    const wanted = new Map(notes.map((note) => [note.id, note]));
    for (const [id, thread] of this.threads) if (!wanted.has(id)) { thread.dispose(); this.threads.delete(id); }
    for (const note of notes) {
      const uri = this.on.uriOf(note), known = this.threads.get(note.id);
      if (known && (!uri || known.uri.toString() !== uri.toString())) { known.dispose(); this.threads.delete(note.id); }
      if (!uri) continue;
      const range = new vscode.Range(note.line - 1, 0, note.line - 1, 0), label = note.lost ? 'Note: the line has changed' : 'Note';
      let thread = this.threads.get(note.id);
      if (!thread) {
        thread = this.controller.createCommentThread(uri, range, [this.comment(note, vscode.CommentMode.Preview)]);
        // Without a state, VS Code calls itself without end as soon as an editor shows the note.
        thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
        thread.canReply = false;
        this.threads.set(note.id, thread);
      }
      if (!thread.range.isEqual(range)) thread.range = range;
      if (thread.label !== label) thread.label = label;
      const [shown] = thread.comments;
      if (shown.mode !== vscode.CommentMode.Editing && shown.text !== note.body) thread.comments = [this.comment(note, vscode.CommentMode.Preview)];
    }
  }

  // Plain text while it is written, and shown as text: a note is not Markdown.
  comment(note, mode) { return { id: note.id, author: { name: 'You' }, contextValue: 'codeFlowNote', mode, body: mode === vscode.CommentMode.Editing ? note.body : new vscode.MarkdownString().appendText(note.body), note, text: note.body }; }

  /** The box of a new note was sent. */
  save({ thread, text }) {
    const file = this.on.fileOf(thread.uri), line = (thread.range?.start.line ?? 0) + 1;
    thread.dispose(); // `add` brings it back as a saved note
    if (file && text.trim()) this.on.add({ ...file, line, body: text });
  }

  mode(comment, mode) { const thread = this.threads.get(comment.id); if (thread) thread.comments = [this.comment(comment.note, mode)]; }
  edit(comment) { this.mode(comment, vscode.CommentMode.Editing); }
  cancel(comment) { this.mode(comment, vscode.CommentMode.Preview); }
  keep(comment) { const body = typeof comment.body === 'string' ? comment.body : comment.body.value; this.cancel(comment); this.on.edit(comment.id, body); }

  dispose() { this.controller.dispose(); }
}

module.exports = { EditorNotes };

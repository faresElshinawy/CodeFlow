# Code Flow

A VS Code extension that draws a Laravel project as a diagram. It shows your Git changes, or any folder, file or method: how the files work together, and what happens step by step when a request comes in.

![A feature drawn as workflow cards](docs/extension.png)

> **Status: working, not finished.** It draws your changes, folders, files and methods as cards, and helps you review them. The other drawing styles exist only on the [design page](#try-the-design-page) so far. The [roadmap](#roadmap) lists what comes next.

## Install

You need:

- VS Code 1.90 or newer, with its built-in Git support switched on
- PHP 8.1 or newer
- Python 3, only to pack the extension

1. Get the code and pack it:

   ```bash
   git clone https://github.com/faresElshinawy/CodeFlow.git
   cd CodeFlow
   python pack.py
   ```

2. Install the file that was made:

   ```bash
   code --install-extension code-flow.vsix
   ```

3. In VS Code, press Ctrl+Shift+P and run **Developer: Reload Window**.

To update, run `git pull` and repeat the steps, with `--force` at the end of the install command.

## Use

### See your changes

1. Open your Laravel project in VS Code.
2. Press Ctrl+Shift+P and run **Code Flow: Show changes as a diagram**. The same button is at the top of the Source Control view.
3. Pick a feature on the left.

| To do this | Do that |
|---|---|
| See what changed in a method | Click its card. "Whole file" shows every change in the file |
| Open the file, or VS Code's own diff | Click the card, then "Open file" or "Open diff" |
| See the lines that connect two files | Click the arrow between them, then a line to open it |
| Show the smaller steps | Click a label such as "+2 observers" |
| See changes further down the line | Click "+3 deeper changes" |
| Look at your latest commit too | Choose "Last commit and uncommitted" at the top |
| Move and zoom | Drag the background, and scroll. "Fit" shows everything again |

The diagram refreshes when you save a file or when something changes in Git.

### Review your changes

![The popup of a whole file, with a tick and a note](docs/review.png)

| To do this | Do that |
|---|---|
| Mark a method as reviewed | Click its card, then "Reviewed" |
| Mark a whole file as reviewed | Click its card, then "Whole file" and "Reviewed" |
| Write a note | In the popup, click the + or − beside a line. In the editor or a diff, click the + beside the line number |
| Find your notes again | Click "Notes" on the left |
| Send your notes to someone | Click "Copy notes" at the top and paste them |
| Stage a file | Click its card, then "Whole file" and "Stage" |
| Throw away the changes in a file | Click its card, then "Whole file" and "Discard…" |

- **A tick belongs to one method.** A file counts as reviewed when all its changed parts are ticked. When the code of a method changes, its tick goes away by itself. Staging does not clear it.
- **A note follows its line** when the code above it changes. If the line itself is gone, the note says so.
- Notes show in the editor while the Code Flow tab is open. They are kept when you close it.
- **Discard always asks first** and tells you how many lines you lose. What you have staged stays. It stops when the file has text that is not saved.
- Stage and Discard work only with "Uncommitted changes" at the top.
- Ticks and notes stay in VS Code on your computer. They are never written into your project.

### See any folder, file or method

It does not have to be changed.

| To draw this | Do that |
|---|---|
| A folder | Right-click it in the Explorer and choose **Show code flow** |
| A file | Right-click it in the Explorer and choose **Show code flow** |
| A method | Right-click inside it in the editor and choose **Show flow of this method** |
| Something you want to search for | Click **Draw a folder or file…** at the top of the diagram |

![A folder with its subfolders as blocks](docs/folder.png)

- **A folder** shows its files and the arrows between them. A large folder shows its subfolders as blocks. Click a block to go in, and "Folder above" to go out.
- **A file** stands in the middle, with the files that use it on the left and the files it uses on the right.
- **A method** shows who calls it on the left and what it does on the right. A controller method shows its whole route.
- A number on an arrow counts the places in the code behind it. Click the arrow to see them.
- Point at a card to light up only its arrows. "Back" returns to the diagram before.

### What the list on the left means

| Entry | What is in it |
|---|---|
| All changed files | Every changed file, by folder. Test files are only counted |
| Shared code | Changed methods that more than three features use, with those features |
| Other changes | Changed code that no route reaches, and files without changed methods |
| Below the line | Features: routes whose own code changed, grouped by controller |

### If something does not work

| What you see | What to do |
|---|---|
| "PHP was not found" | Set `codeFlow.phpPath` in your user settings to the full path of your PHP program |
| "No changes" | Everything is committed. Choose "Last commit and uncommitted" at the top |
| The command is missing | VS Code does not trust the folder yet. Run **Workspaces: Manage Workspace Trust** |
| "Calls could not be followed" in a popup | The code does not say which class a value has. A type or an `@return Collection<int, Order>` comment helps |

## Try the design page

The design page shows how the finished extension will look, with all four styles, ticks and notes. Open `design/mockup.html` from this repository in Chrome, Edge or Firefox. A double-click is enough.

The page draws one feature of an invented online shop. Nothing you do on it changes a file. Ticks and notes are gone when you reload.

| To do this | Do that |
|---|---|
| See what changed in a method | Click its card |
| See the lines that connect two files | Click the arrow between them |
| Show or hide side steps | Click a label such as "+2 observers" |
| Change the drawing style | Use Cards, Flowchart, Sequence or Map at the top |
| See every changed file | Click "All changed files" or "By folder" on the left |
| Mark something as reviewed | Open a card and click "Reviewed" |
| Write a note on a line | Open a card and click the + or − beside the line |
| Move and zoom | Drag the background, and scroll. "Fit" shows everything again |

### The four styles

| Style | Good for |
|---|---|
| Cards | Seeing a whole feature at a glance |
| Flowchart | Following the decisions, with yes and no branches |
| Sequence | Seeing who calls whom, in order |
| Map | Finding your way through many changed files, folder by folder |

![The same feature as a flowchart](docs/flowchart.png)

### Reviewing a change

![The popup with the changes of one method](docs/popup.png)

- A tick counts for the method you see. A file is reviewed when all its changed methods are ticked.
- Stage and Discard appear only under "Whole file", because Git discards the whole file and not one method.

## Show your own feature on the design page

1. Copy `design/sample-flow.js` to `design/private-flow.js`.
2. Replace the shop's cards, links and code with your own.
3. Reload the page. Your example opens first, and the menu at the top switches between the two.

**Git ignores `private-flow.js`, so your code stays on your computer.** Keep that name, and do not put real code into `sample-flow.js`.

<details>
<summary>What the fields mean</summary>

| Field | Meaning |
|---|---|
| `name`, `title`, `route` | The name in the menu, the feature, and its address |
| `fileCount`, `testCount` | How many files changed, and how many test files are left out |
| `features`, `shared`, `other` | The list on the left. The first feature is the one that is drawn |
| `cards` | One entry per method: `type`, `name`, `method`, `file`, `line` and `code` |
| `cards.*.code` | Each line starts with `+` (added), `-` (removed) or a space (not changed) |
| `cards.*.folds`, `foldName` | The side steps under a card, and what to call them |
| `files` | Other changed methods in a file, with the file's added and removed lines |
| `columns`, `middle` | Which card stands in which column, and which one is on the centre line |
| `links` | The arrows, each with the lines behind it as `[file, line, code]` |
| `chart`, `sequence`, `map` | The content of the other three styles |

`type` is one of `route`, `validation`, `controller`, `service`, `model`, `observer`, `job` or `response`.

</details>

## Roadmap

- [x] **1. Design page**
- [x] **2. First working version.** Reads your uncommitted changes and draws them as cards, with popup, open file and open diff
- [x] **3. Explore the code.** Right-click a folder, file or method to see its flow, changed or not
- [ ] **4. Other styles.** Flowchart, sequence and map inside VS Code
- [x] **5. Review.** Ticks, notes, stage and discard
- [ ] **6. Commit and branch.** Draw one commit, or a whole branch against another

### What the extension does and does not do

- It reads PHP and Laravel code without running it: no `artisan`, no `.env`, no database.
- It works on your computer only and sends nothing anywhere.
- It only reads your project and your Git history. The two exceptions are the buttons Stage and Discard.
- It does not guess. When the code does not say which class a call goes to, the popup says so.
- Middleware and Blade views are not part of the diagram.
- The order of steps is the order in the code, not a recording of a real request.

## What is in this repository

```
extension/
  extension.js      opens the panel, files and diffs in VS Code
  session.js        reads the project, refreshes, answers the screen
  changes.js        which files differ from a commit
  code/             reads PHP and works out which method calls which
  review/           ticks, notes, stage and discard
  view/             the screen
  lib/php-parser/   nikic/php-parser 5.10.0, with its licence
design/             the design page and its invented shop
test/               the tests, with another small invented shop
docs/               pictures for this page
pack.py             makes code-flow.vsix
```

## Work on it

There is nothing to build. After a change, pack and install again.

```bash
node --test test/code-flow.test.js
```

This runs the tests. They need Node 18, PHP and Git.

```bash
node test/vscode/run.js "C:/path/to/Code.exe"
```

This opens a separate VS Code with an empty profile for a few seconds and tests the extension there.

## License

[MIT](LICENSE)

The extension includes [nikic/php-parser](https://github.com/nikic/PHP-Parser), which has a BSD 3-Clause licence.

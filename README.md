# Code Flow

A VS Code extension for Laravel projects that draws your Git changes as a diagram: which files changed, how they work together, and what happens step by step when a request comes in.

![A feature drawn as workflow cards](docs/cards.png)

> **Status: design stage.** The extension itself is not built yet. This repository holds a clickable design page that shows how it will look and work. The [roadmap](#roadmap) lists what comes next.

## Try the design page

You need a current version of Chrome, Edge or Firefox. There is nothing to install.

1. Get the code:

   ```bash
   git clone https://github.com/faresElshinawy/CodeFlow.git
   ```

2. Open `CodeFlow/design/mockup.html` in your browser. A double-click is enough.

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
- [ ] **2. First working version.** Reads your uncommitted changes and draws them as cards, with popup, open file and open diff
- [ ] **3. Explore the code.** Right-click a folder, file or method to see its flow, changed or not
- [ ] **4. Other styles.** Flowchart, sequence and map inside VS Code
- [ ] **5. Review.** Ticks, notes, stage and discard
- [ ] **6. Commit and branch.** Draw one commit, or a whole branch against another

### What the extension will and will not do

- It will read PHP and Laravel code without running it: no `artisan`, no `.env`, no database.
- It will work on your computer only and send nothing anywhere.
- It will not guess. When the code does not say which class a call goes to, the popup will say so.
- Middleware and Blade views will not be part of the diagram.

## What is in this repository

```
design/
  mockup.html       the design page
  mockup.css        its look, in a dark and a light theme
  mockup.js         the four styles, the popup, ticks and notes
  sample-flow.js    the invented online shop
docs/               pictures for this page
```

The page is plain HTML, CSS and JavaScript. To change it, edit a file and reload.

## License

[MIT](LICENSE)

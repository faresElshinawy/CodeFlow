# Code Clarimap

Your PHP code, made clear. See how it works together as a map, and review your Git changes on it, inside VS Code. For Laravel, projects made of modules, and plain PHP.

![The list of changes on the left and the diagram on the right](docs/overview.png)

## What you can do with it

- **See what changed, and where it matters.** Clarimap finds the routes that use your changed code and draws each one: route, validation, controller, service, and what is saved, queued and answered.
- **Review step by step.** Go from change to change, tick what you have checked, and write notes on lines.
- **Understand code you do not know.** Draw any folder, file or method, changed or not, and see who uses it and what it uses.

## Install

Open **Extensions** in VS Code (Ctrl+Shift+X), search for **Code Clarimap** and click **Install**. Or run:

```bash
code --install-extension faresElshinawy.code-clarimap
```

It is tested on Windows and Ubuntu. You need VS Code 1.90 or newer, Git, and PHP 8.1 or newer. If PHP is not in your PATH, set `clarimap.phpPath` in your user settings.

## Review your changes

1. **Open Clarimap.** Click its icon in the side bar, or press Shift+Alt+D. The number on the icon counts the changes that you have not reviewed.
2. **Pick a feature** in the list, for example "Cancel order". The changed methods are listed under it. A click on one opens exactly that change.
3. **Click "Start review"** above the diagram. A window shows the first change, with old lines in red and new lines in green.
4. **Check it.** Click **Reviewed** at the bottom to tick it, or the + or − beside a line to write a note. The circle on a card in the diagram ticks it too.
5. **Click "Next change"** beside it, or press N. After the last change it goes on to the next feature.
6. **Click "12 of 40 changes reviewed"** at the top. It shows everything that is still open, also what belongs to no feature. Changed imports and comments do not need a tick of their own.
7. **Copy your notes** with the button at the top, and paste them into a message.

![The window with one change](docs/change.png)

The window stands over the diagram. If you would rather see both at once, click the small button next to ✕: the code moves to the right half, and the diagram stays usable. A second click moves it back. Clarimap remembers your choice in the setting `clarimap.codeWindow`.

### Move around without opening the code

- **‹** and **›** beside "Change 2 of 6" go from change to change. The diagram moves to the changed card and marks it. N and P do the same, and Enter then opens the code.
- **‹** and **›** beside the title go through all changed features, so you do not need the side bar.
- **The title itself is a list.** Click it to jump straight to any changed feature. A ✓ means that you have reviewed it.
- **All 6 changes** shows every change of the feature. A click on one opens its code.
- In "Shared code", "Other changes" and "All changed files" the same buttons and keys go from row to row.
- "Not in this drawing" beside a name means that this drawing leaves that change out. The Cards drawing always shows it.

![The current change is marked, and what it is connected to stands out](docs/move.png)

### Follow a name in the code

Names of classes, methods and functions in the window with the code are links, like in an editor. Point at one and it is underlined.

- **Click** a name to see its code in the same window. **← Back** at the top left takes you back, step by step.
- **Alt+click or Ctrl+click** opens its file in the editor.

This works for code of your own project. Names from Laravel or other packages, and calls that cannot be followed for certain, stay plain text.

![A name in the code that can be followed](docs/names.png)

### What you see in the diagram

| You see | It means |
|---|---|
| A card with a yellow outline | This method changed. Green is new, red is deleted |
| Small rows under a card | Changed code that this card uses |
| "new call" in a row | The change calls this code, which did not change itself. This feature did not reach it before |
| A crossed-out name | This call is gone: the feature does not reach that code any more |
| "+3 unchanged steps" | More code that it uses, without changes. Click to see it |
| An arrow | One uses the other. Click it to see the lines of code |
| A green arrow | A new call: this feature did not reach that code before. Code that only moved to another place is not marked |
| A dashed arrow | It runs later or on its own, such as a job or a listener |
| A word on an arrow | What it is, when it is more than a call: "filled by", "makes", "extends", "runs" |

### Around the controller

| In your code | In the diagram |
|---|---|
| Middleware of a route, a group, a controller, `Kernel.php` or `bootstrap/app.php` | One card before the controller, with your own checks under it in their order. Click it to read which ones come from packages |
| `authorize()`, `Gate::allows()`, `->can()` about a model | The method of the policy that answers |
| A mail or notification that is made | What it does when it is sent. A dashed arrow if it is queued |
| An event | Its listeners: those in `$listen` or `Event::listen()`, and those that Laravel finds by itself in `app/Listeners` or the folders of `withEvents()` |
| An artisan command | In the list under "Commands", with its time, such as "daily at 10:00" |
| A job in the schedule | In the list under "Scheduled" |

![A route with its middleware, a policy, a notification and a mail](docs/laravel.png)

### Your own classes

Not everything is a controller or a service. Clarimap shows each class by what it is: interface, abstract class, trait, enum, function, or class with its folder. The arrows show how they belong together:

| In your code | In the diagram |
|---|---|
| An interface or an abstract class | The classes that fill it. Changed ones always stand there, others fold if there are many |
| A class that chooses between others | Which classes it makes |
| A list such as `[HasStock::class, HasCredit::class]` | Each class of the list, also in a pipeline |
| An enum, also one that a model casts a value to | Its methods |
| A class or method in a variable | Followed, as long as the name is written in the code |

A name that only exists while the program runs, such as one from the database, cannot be known. Such calls are counted, never guessed.

![An interface, the classes behind it, and the class that makes them](docs/own-classes.png)

### Three ways to draw a feature

The buttons at the top right switch between them. Your choice is remembered.

| Drawing | It answers |
|---|---|
| Cards | Which parts are there, and how are they connected? |
| Flowchart | What happens, and what decides it? |
| Sequence | Who calls whom, in which order? |

![A feature as a flowchart](docs/flowchart.png)

In the flowchart, the steps run from top to bottom. What happens only sometimes stands on the right, behind "yes" or "each". Where the request ends early, it says so: "throws …", or "stops with 409: …" for `abort()`, `abort_if()` and `abort_unless()`. A long flowchart can be scrolled. Hold Ctrl to zoom instead.

![The same feature as a sequence diagram](docs/sequence.png)

The sequence diagram keeps to the main path: the controller, its services, and what they save, queue and answer. Below it you see how many smaller calls are left out.

**All changed files** has two views as well: a list, and a map of the changed folders and how they use each other.

### Share a drawing

Click **Share** at the top right:

- **Save as picture (PNG)** or **Save as SVG**: the whole drawing, also what is out of sight, in the colors of your theme.
- **Copy as Mermaid text**: paste it into a pull request, an issue or a README between ` ```mermaid ` and ` ``` `, and GitHub draws it.

A picture shows names of your classes and routes, but no code. What you have ticked is not in it.

### The list in the side bar

| Section | What is in it |
|---|---|
| Changed features | Routes, commands and scheduled jobs that use your changed code, with the changed methods. Below them stands changed code that no route reaches, by what it is: Filament, Livewire, Listeners, Jobs, Models, Service providers and others |
| Shared code | Changed methods that more than three features use |
| Other changes | Deleted code that nothing used, settings, and other files |
| All changed files | Every changed file. Test files are left out |
| All routes | Every route of the project, changed or not, by controller, with commands and scheduled jobs. The search button finds one by its name, address or controller |
| Notes | Your notes |

### Ticks and notes

- A tick belongs to one method. A file is reviewed when all its changed parts are ticked.
- When the code of a method changes, its tick goes away by itself.
- A note follows its line when the code above it changes.
- Notes also show in the editor and in diffs. There you can add one with the + beside the line number.
- To delete a note, click **Delete** on it. To delete everything, open the "…" menu of the list and choose **Delete all notes and ticks**.
- They stay in VS Code on your computer, and are never written into your project.

### Stage and discard

Open a change and click **Whole file**. There you find **Stage** and **Discard…**. Discard asks first and says how many lines you lose. What you have staged stays.

### Look at a commit or a whole branch

The menu at the top of the diagram says what you are looking at. Choose:

| Choice | It shows |
|---|---|
| Uncommitted changes | What you have changed since the last commit |
| Last commit and uncommitted | The same, and your last commit |
| A commit… | One commit. Search by message, author or ID, or paste any commit ID or tag |
| A branch… | Everything that was committed on a branch since it left another one, such as `develop` |

![The search box for a commit](docs/commit.png)

- "Open file" and "Open diff" show the file as it was in that commit. If it is still the same, the file on your disk opens, so that you can edit it.
- A tick counts for the same change everywhere. What you have ticked in a commit is also ticked when you look at its branch.
- A note belongs to the commit or branch it was written on.
- Stage and Discard work only with "Uncommitted changes".
- A merge is compared with the branch that it was merged into.

## Draw any code

![A folder drawn as blocks](docs/folder.png)

| To draw | Do this |
|---|---|
| A folder | Right-click it in the Explorer and choose **Observe in Clarimap** |
| A file | The same, in the Explorer, on its tab, or in the list of changes of Source Control |
| A method or a route | Right-click inside it in the code and choose **Observe in Clarimap** |
| Any route | Open **All routes** in the side bar, or press Ctrl+Shift+P and run **Clarimap: Find a route...** |
| Something you search for | Click **Draw a folder or file…** at the top of the diagram |

- **A folder** shows its files and how they use each other. A large one shows its subfolders as blocks. Click a block to go in.
- **A file** stands in the middle, with who uses it on the left and what it uses on the right.
- **A route file** says how many routes it has. Click its card for the list, and click a route to see its flow.
- **A method** shows who calls it on the left and what it does on the right.

Right-click a card or an item of the list for more: open the file or the diff, show its flow, mark it as reviewed, or copy its path.

## Choose your own colors

Background, text, cards and buttons follow your VS Code theme. Only colors with a meaning are Clarimap's own: the types of cards, the marks for new, changed and deleted, and the main button.

To change any of them, click **Colors** at the top of the diagram. You can change the background, cards, text, buttons, the marks for new, changed and deleted, and the color of each type of card. You see every change at once, and a line below tells you if some text gets hard to read. **Back to the original colors** undoes it all. Dark and light themes have their own colors.

## Keyboard

The **Keys** button at the bottom shows these too.

| Key | What it does |
|---|---|
| Shift+Alt+D | Open Clarimap |
| N, P | Next and previous change. With the window open it shows the code, otherwise the diagram moves there |
| Tab, Enter | Go to the next card, arrow or name in the code, and open it |
| Arrow keys, + and −, 0 | Move, zoom, and fit the diagram |
| Alt+← | Back, in the window and in the diagram. The back button of a mouse does the same |
| Escape | Close the window with the change |

Cards, arrows and lines have names for screen readers.

## If something does not work

| You see | Do this |
|---|---|
| No Clarimap icon | Reload the window. If VS Code does not trust the folder, run **Workspaces: Manage Workspace Trust** |
| "PHP was not found" | Set `clarimap.phpPath` in your user settings to the full path of your PHP program |
| "This PHP has no tokenizer extension" | On Ubuntu and Debian: `sudo phpenmod tokenizer`. On other systems install it, for example the package `php-tokenizer`, or set `clarimap.phpPath` to another PHP |
| "Nothing is uncommitted" | Click **Show the last commit** |
| "Calls could not be followed" | The code does not say which class a value has. A type, or a comment such as `@return Collection<int, Order>`, helps |

## Which projects it reads

| Project | What works |
|---|---|
| Laravel | Everything |
| Laravel with modules, such as `Modules/Shop/routes/api.php` | Everything. Routes get the prefix that the module's provider gives them |
| Plain PHP | Pages show what they call and include. A changed page is listed like a feature, under "Scripts in …" |
| A folder without Git | You can draw any folder, file or method. The lists of changes stay empty |

It reads every PHP file in the project, in any folder. It leaves out `vendor`, `node_modules`, `storage`, tests, Blade views, and files above 512 KB, which hold data and not code. To leave out more, add folders to `clarimap.exclude` in your settings, for example `["legacy", "app/Old"]`.

A first look at a very large project takes a few seconds. After that, only changed files are read again.

## Memory

The number at the bottom of the diagram, such as "Memory: 12 MB", is what Clarimap keeps. A click shows more, and **Free the memory** gives it back. The drawing stays, and your next click reads the project again. VS Code runs all extensions in one process, so the number is an estimate.

- A project of 1,500 files needs about 12 MB, one of 14,000 files about 130 MB.
- While it reads, it starts up to ten small PHP programs. With little free memory it starts fewer and takes longer. It never refuses.
- When the diagram and the side bar have been closed for ten minutes, the memory is given back by itself.

## Large drawings

A drawing starts short, so that you can read it. Nothing is left out for good: **Show 12 more** opens the rest, in a card, a flowchart, a sequence or a folder. How far you open it is up to you.

## What it does, and what it does not

- It reads PHP without running it: no `artisan`, no `.env`, no database. Nothing leaves your computer.
- It changes nothing in your project, except when you click Stage or Discard.
- It follows calls into every class, trait and function of your project, whatever the folder or its name: actions, repositories, DTOs, pipelines, helpers. On top of that it knows these parts of Laravel: routes, middleware, form requests and rules, policies and gates, bindings, models with relations and scopes, observers, events and listeners, jobs, mails, notifications, resources, and commands with their schedule.
- Not followed: your own facades, Livewire, Blade views, WordPress hooks and the routes of other frameworks. A change in such a class is listed and can be reviewed, but calls that only go through them are missing.
- The order of steps is the order in the code, not a recording of a real request.

## Work on it

To install it from the source, you also need Python 3:

```bash
git clone https://github.com/faresElshinawy/code-clarimap.git
cd code-clarimap
python pack.py
code --install-extension code-clarimap.vsix --force
```

Then press Ctrl+Shift+P and run **Developer: Reload Window**.

There is nothing to build. After a change, pack and install again.

```bash
node --test test/clarimap.test.js                   # needs Node 18, PHP and Git
sh test/linux.sh                                     # the same on a clean Ubuntu, needs Docker
node test/vscode/run.js "C:/path/to/Code.exe"        # opens a separate VS Code for a few seconds
```

```
extension/   extension.js and project.js connect it to VS Code
  code/      reads PHP and works out which method calls which
  review/    ticks, notes, stage and discard
  view/      the diagram
design/      the first design, with an invented shop. Open mockup.html in a browser
test/        the tests, with another small invented shop
pack.py      makes code-clarimap.vsix
```

## License

[MIT](LICENSE). The extension includes [nikic/php-parser](https://github.com/nikic/PHP-Parser), which has a BSD 3-Clause licence.

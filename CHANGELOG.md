# Changes

## 1.4.1

- Fixed: on Ubuntu and Debian no code could be read: "Undefined constant T_THROW". Their PHP keeps a part that Clarimap needs, `tokenizer`, in a file of its own, and Clarimap now loads it.
- If a PHP really has no `tokenizer`, Clarimap says so.

## 1.4.0

- **Every changed class can be reviewed as a feature**, also without a route: Filament resources and pages, Livewire components, listeners, jobs, observers, seeders, models, service providers and other code. Clarimap goes up through the callers to where the code starts, and draws it from there.
- **Clearer words when the list is empty:** it says if only other files, tests, settings or shared code changed, with a button to see them. Before, it could say that no route uses the code although many did.

## 1.3.0

- **Share:** save a drawing as PNG or SVG, or copy it as Mermaid text for a pull request. It works for every drawing, and nothing leaves your computer.

## 1.2.0

- **All routes** in the side bar, changed or not, by controller, with commands and scheduled jobs. The search finds a route by its name, address or controller.
- **More listeners:** those that Laravel finds by itself, by Laravel's own rule, and those that are registered with a method: `[X::class, 'method']` and `X::class.'@method'`.
- **`abort()`, `abort_if()` and `abort_unless()`** are shown in the flowchart as places where the request ends: "stops with 409: …".
- A route for several verbs names them: "PUT|PATCH", not "MATCH".

## 1.1.0

- **New and removed calls.** A green arrow leads to code that this feature did not reach before. A call that is gone stands crossed out under the card that used to make it. Code that only moved to another place is not marked.
- **New calls to unchanged code** are no longer hidden among the unchanged steps.
- **The code beside the diagram**, if you want it. The button next to ✕ in the code window moves it there and back. The window over the diagram stays the default.

## 1.0.1

- **Route files show their routes.** The card says "40 routes", not "0 methods". A click lists them, and a click on one shows its flow.
- **Route files are connected** to the controllers their routes lead to.
- **Right-click "Observe in Clarimap"** on a file or folder in the Explorer, on the tab of a file, in the code, and on a changed file in Source Control. On a route, it shows the flow of that route.
- Fixed: a right-click did nothing when Clarimap had been closed for ten minutes and had given its memory back.

## 1.0.0

The first version in the Marketplace, with a new name: Code Clarimap. It was called Code Flow before.

- **Diagrams of your PHP code:** cards, a flowchart, a sequence, and a map of folders or changes.
- **Review:** go from change to change, tick what you have checked, write notes on lines, stage or discard a file.
- **Any version:** uncommitted changes, the last commit, any commit, or a whole branch.
- **Laravel:** routes, middleware, form requests, policies, services, models, observers, events, jobs, mails, notifications, resources, and commands with their schedule.
- **Your own classes:** interfaces and the classes that fill them, factories, lists and pipelines, enums, traits and helpers.
- **Large projects:** about 130 MB for 14,000 files. The memory is shown and can be given back.

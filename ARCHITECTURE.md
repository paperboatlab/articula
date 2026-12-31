# Architecture

A map of the code for contributors. What Articula does for its users is in the
[user docs](https://paperboatlab.org/apps/articula/) (sources in [`docs/`](docs/)); how to build, run and test it is
in the [README](README.md); how to send a change is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Overview

Articula is two parts:

- **The server** (`server/`, C++20, the `articula-server` binary). It owns the workspace (a folder, a hub, or none:
  the Start page), holds one omc session, and answers the page's requests. It also runs from the command line:
  `check`, `simulate`, `generate`, `icon`, `export`.
- **The page** (`src/`, React on [@paperboatlab/ui](https://github.com/paperboatlab/paperboat-ui), "the kit"),
  built into `dist/` and served by the server.

The page talks only to the server, over `articula/0`: JSON messages on a WebSocket on 127.0.0.1. The server answers
only the programs of the user it runs as (Paperboat's `paperboat::local`). Each request has an
`id` that its reply carries back, and an `op` (`open`, `save`, `simulate`, `icon`, `transfer`, …), or `omc` with one
omc expression. The server never starts omc itself: it leases an `omc` session from `paperboatd` (Paperboat's
daemon) over `paperboat-control/0` and sends each expression over `paperboat-runtime/0`. Host paths are mapped to
the session's mounts (`/work/project`, `/work/out`, `/work/deps`, `/work/user`) on the way in and back on the way out.

```mermaid
flowchart LR
  P["page (src/)"] -- "articula/0, WebSocket" --> H
  subgraph S["articula-server (server/)"]
    H["server.cpp: handle(), ops(); the ops in workspace, files, model, simulate, export … .cpp"] --> O["omc.cpp: Omc, the session"]
    H --> I["icon.cpp, connectors.cpp: the importer"]
    H --> G["generate.cpp: the station generator"]
  end
  O -- "paperboat-control/0" --> D[paperboatd]
  O -- "paperboat-runtime/0" --> K[("omc session")]
  D --> K
  H --- W[("the workspace")]
  H -- "paperboat CLI" --> C["packages, hubs, examples, run, pack"]
```

omc holds the model. Every edit on the page is one or more omc calls followed by a fresh read of the model, so what
the window shows is what omc says, and the `.mo` that Save writes stays OMEdit-compatible.

Inside the page, **Studio** is the code's name for the editor window and the API its views share (`Studio` in
`App.tsx`, `StudioApi`, `useStudioStore`, `STUDIO_VERSION`). It is Articula, not a separate product.

## Folders

| Path | What it holds |
| --- | --- |
| `server/` | The server and CLI (CMake; `server/build/` is the build output). |
| `src/` | The page. |
| `share/` | What `paperboat share` loads (`gateway.ts`, built as `gateway.mjs`): runs the server as a child in shared mode and passes signed-in people's requests on to it. `live.ts` answers `live/`: the live text of the hub's models, which it alone writes, and says to every window what was renamed or trashed. |
| `test/` | The page's tests and the browser tests (see [Tests](#tests)). |
| `server/tests/` | The server's tests (Catch2) and their data. |
| `scripts/` | The page build, the test runner, the docs export and its offline check, the test sandbox ([scripts/README.md](scripts/README.md)). |
| `docs/` | The user docs: a Malachite hub (Markdown notes, a `toctree` block for the contents), exported by `malachite hub site` for the [site](https://github.com/paperboatlab/paperboatlab.github.io) and read in Malachite reader. `docs/export/` is generated from the code (see below). |
| `examples/` | A model with deliberate errors (for the Console's messages) and a C++ station. |
| `bin/articula` | The command: starts `articula-server` with the page from `dist/`. |

## The server: `server/src/`, `server/include/articula/`

| File | What it owns |
| --- | --- |
| `main.cpp` | The `articula-server` binary: argument parsing, the CLI commands, then `serve_articula`. |
| `server.cpp`, `server.hpp` | HTTP and WebSocket (ixwebsocket), and every `articula/0` op by name. `handle()` answers a message; `ops()` is the table of ops, each with its function and whether it is disk-only. `serve_articula()` starts it. |
| `live_share.cpp` | The host's window while `paperboat share` shares the open hub (`paperboat::shares`): the share is found and each page told of it, the page's `live/<hub>/` requests are passed on to it, its live WebSockets joined to the share's, and what this server renames or trashes is said to the share. |
| `ops.hpp` | What the server's files share: the ops `ops()` routes to and the helpers they call, by the file that has them. |
| `state.hpp` | `ServerState`: what the server keeps between messages, one of each per server (`server_state()`): the workspace, the examples seen, package jobs and made folders, each model's last build and Cancel, the stations served. Each part has its lock beside what it guards. |
| `paperboat_cli.cpp` | The paperboat CLI: its binary, a command's output or JSON, a process streamed to a log, a free port. |
| `workspace.cpp` | The workspace (a folder, a hub, or none: the Start page) and what goes with it: hubs, `recent.json`, `settings.json`, the hub's other apps. |
| `examples.cpp` | Examples: where paperboat keeps them, which folder is one (read-only in place), and the example ops. |
| `packages.cpp` | Libraries through `paperboat package`: the Libraries panel, what a model uses, check and install, Make a package. |
| `files.cpp` | The workspace's files: the class tree, a class made, renamed, moved or deleted with its `package.order`, the trash, read and save, the config file, a screenshot. |
| `git.cpp` | The folder's Git state (the rail's M/U, the Text view's gutter), read without the folder's own settings: Git runs on an empty git directory of the server's own that borrows the folder's objects. |
| `model.cpp` | Ops on the open model: load and check it, its messages, icon and diagram, a graphic added, what a Delete took put back, generate a station. |
| `simulate.cpp` | Simulate: build once, run with inputs and overrides, read results and why a run failed, Cancel. |
| `shape_files.cpp`, `shape_files.hpp` | A MultiBody shape that is a mesh: where its address leads on this computer, the files the mesh names itself, and the bytes of both for the page (`GET /api/shape-file`). In a shared hub only what is in the hub or an installed library. |
| `export.cpp` | Export: a station served and stopped, Export as ▸ (station, linear, FMU, flat, equations, results), `--from-pst`. |
| `omc.cpp`, `omc.hpp` | `Omc`: the session lease, `eval` with a timeout, restart and replay after a lost session, the path map, `allowed()` (the allow-list for expressions from the page), omc's value parser, and `PackageWatch` (library installs seen through paperboatd). |
| `icon.cpp`, `connectors.cpp`, `import.hpp` | The importer: a class's `Icon(graphics)` into the kit's `IconDef` and its whole `art`, connectors and their domains. Icons of the Modelica Standard Library are cached under `$PAPERBOAT_HOME/cache/articula/`. |
| `seticon.cpp` | The importer's inverse: an `IconDef` written back as a Modelica `Icon` annotation (the `set_icon` op). |
| `generate.cpp`, `generate.hpp` | The station generator: a Modelica model as a C++ station for Simplicial, from omc's back-end equations (torn sets, events, external C functions, MultiBody shapes). |
| `pst.cpp`, `pst.hpp` | Reads a station package (`.pst`, a zip) for `articula export --from-pst`. |
| `boards.cpp`, `boards.hpp` | The Boards of the open folder or hub, as texts with a revision (the kit's `BoardTexts`): `.articula/boards/<board>.toml`, in a hub `.paperboat/articula/boards/`, and what a pinned card keeps in `<board>/<card>.json`. A change made on an older text is answered with the one there now; a text that can't be written is held and tried again. |
| `results.cpp`, `results.hpp` | `/__paperboat/pbr/…`: Paperboat's results service (paperboat's `docs/pbr/api.md`) for the page, passed on by `paperboat::pbr::Relay`. The service is given the folder or hub that is open, whatever root a request names; an example is read only, and for a shared hub's guest its packages and a hub inside it. An answer goes to the page piece by piece, as the service sends it. |
| `write.cpp` | A user's file read (`open_file`) and written in one step (`write_file`), with Paperboat's `paperboat::files`: beneath its folder, in a shared hub beneath the hub and through no link. The library is built from paperboat's `src/files` at the commit in `cmake/pins.cmake`. The trash is Paperboat's `paperboat::trash` (`src/trash`, at the same commit), the same format and rules as the kit's; `files.cpp` holds a file while it goes there and while it comes back. |
| `win32.cpp`, `win32.hpp` | The Windows branches for processes and the environment. |
| `posix.hpp` | The POSIX calls that differ between Linux and macOS (a close-on-exec socket and pipe, `close_from`, `processes_in`: the processes working in a folder, from `/proc` or libproc), and a file time as system time. |
| `text.hpp` | Small text helpers the server's files share: `trim`, `unquote_all`, `short_name`, `parse_num`, `split_named`. |
| `common.hpp` | What the server's larger files include in common: the standard library, the system's sockets (winsock before anything pulls in `windows.h`), the generator's and the package reader's headers, `text.hpp`. |
| `said.hpp` | Generated: the server's messages from `src/messages.ts`. Do not edit; run `npm run docs:export`. |

## The page: `src/`

| Path | What it owns |
| --- | --- |
| `main.tsx`, `App.tsx` | Entry point, and the window: the bar, menus, tabs, panels, settings, dialogs and the workspace flow. Most state lives in `Studio` in `App.tsx`. |
| `state/` | The page's shared state: one reducer over its parts, given by one context (`PageProvider` around `Studio`, `usePage()` inside, `page.tsx`). Each part is a pure module with its own test: `dialogs.ts` (which dialog is open), `console.ts` (the Console window, its tab, the log), `messages.ts` (the model's messages: Check's, the text's, the last run's, a stopped run's card; the one selected), `workflow.ts` (the workflow's dialogs and what each holds: Open's asks, Unsaved, a question, Export and Import, the pickers, Make a package, Switch app; `useWorkflow()` gives them with their setters). |
| `omc/omc.ts` | `OmcClient`, the `articula/0` client: `op(name, args)` for an op, `call(expr)` for one omc expression. |
| `omc/parse.ts` | omc's answers (`{a, "b", {c}}`) as nested arrays. |
| `model/types.ts` | The shared types: `StudioApi`, `StudioModel`, components, connections, export modes. |
| `store/` | `useStudioStore` (`index.tsx`), the `StudioApi` the views share. The pure parts: `exprs.ts` (the omc expressions), `plans.ts` (what each action sends), `read.ts` (reading the model back), `diff.ts` (undo and redo through omc), `splice.ts`, `wires.ts`, `looks.ts` (icons per class). |
| `shell/` | The window's parts: `commands.ts` (the command registry for menus, Ctrl K and shortcuts), `menus.ts`, `docs.ts` (help ids, F1 and the docs window), `f1.ts` (the class F1 opens), `Rail.tsx` (Files and Library), `NewClassSheet.tsx` and `newClass.ts`, `Opening.tsx`, `workspace.ts`, `strip.ts` (the tab strip), `focusPanels.ts`, `help.ts`, `Dialogs.tsx`; dialogs that read the page's state: `SettingsDialog.tsx`, `AboutDialog.tsx`, `ConsoleDialog.tsx`; the dialogs of the workflow (`OpenDialogs.tsx`: Open, Connect, the hub's pickers, Make a package, Unsaved, Export and Import) and of the window (`WindowDialogs.tsx`: the Library, Packages, help, Switch app, Ctrl K, the offers, the toasts); the window's parts as components: the bar (`TopBar.tsx`, with `BarKeys.tsx` at its right end), the left card (`FilesRail.tsx`: Files and the Library), the stage (`StageView.tsx`), and the workbench that holds them with the right card and the Variables sheet (`Workbench.tsx`); the window's settings (`settings.ts`: `settingsIO`, `useStudioSettings`); hooks: `useGit` (`git.ts`), `useTrash` (`trash.ts`), `useFiles` (`files.ts`: Files' new, move, duplicate, rename and remove, each an undoable step), `useServerEvents` (`serverEvents.ts`: omc's log, library changes, omc's session; the toasts), `usePlace` (`place.tsx`: the folder or hub switched, the documents opened and closed, Save as, a new hub), `useSwitcher` (`switcher.tsx`: Open in Malachite, Switch app, the recent list, a deep link, a drop), `useStudioCommands` (`studioCommands.ts`: the window's commands, F1, the shortcuts and Ctrl K's items), `useStrip` (`tabs.ts`: the strip's tabs placed and kept), `useHubs` (`hubs.ts`: the hubs, and a folder, hub or file on its way), `useLayout` (`layout.ts`: the cards hidden, Simulate's width, the row's fit, Focus mode), `useClassViews` (`classViews.ts`: the stage's views a class offers, and whether it exports). |
| `live/` | A shared hub's live text (`openLive`, `types.ts`): one per `.mo` file over `paperboat-collab`'s session, with this person's two histories, the Text view's and the diagram's (`drawHistory.ts`). The view that shows one draws the others' carets, selections and pointers (the kit's `editor/peers`). `hub.ts` connects the shown model's file when the page is a shared hub's, and has the model read again once a change is written. On the desktop one opens only while `paperboat share` shares the open hub: `host.ts` reaches the share through the window's own server, the file's live text takes over from the Text view once nothing is left unsaved, and what was typed goes back to that view as the share ends. A file renamed or moved while the hub is shared takes its live text along (`open.ts`, the writer's `live/events`), and the window's documents follow it (`shell/files.ts`). |
| `text/` | The Text view (`TextStage.tsx`: the file read and saved, or in a shared hub its live text) and its lint (`textLint.ts`). |
| `check/` | Check all (`checkAll.ts`): every class of a package checked, one after another, and the results; `useCheck` (`useCheck.ts`): the page's checks, their marks, and the way from a message to its text. |
| `messages.ts` | The message catalogue: every toast the page shows and every refusal the server sends. |
| `canvas/` | The diagram (on @xyflow/react and the kit's canvas), quick-add (`/`), domain colours. |
| `icon/` | The Icon view (the icon editor), `look.ts` (its rules: shapes, ports, the Paperboat block's look) and `art.tsx`, a library class's own icon drawn and restyled. |
| `library/` | The Library panel (`classes.ts`, `Library.tsx`), a library class opened or duplicated, the Libraries panel (`Packages.tsx`), what a model needs (`needs.ts`, `Needs.tsx`), Make a package (`make.ts`), library news (`news.ts`), the examples and the offer to install one's package (`useExamples`, `examples.ts`). |
| `component/` | A component's popover and dialog: a part's parameters (`dialog.ts` reads them, `ComponentDialog.tsx` shows them). |
| `variables/` | The Variables sheet (`VariablesTree.tsx`) and the Paperboat block. |
| `notch/` | The run notch: Simulate, the check and the station at the foot of the stage. |
| `simulate/` | Simulate: the run, plots (`plots.ts`), the variables browser, the solver and its settings (`solver.ts`); the right card that holds it, with the source above (`SimulatePanel.tsx`). |
| `source/` | Read-only views beside the canvas: the flat model and the generated C++. |
| `transfer/` | Export as ▸ and Import ▸; `useTransfer` (`useTransfer.ts`): the dialog opened on a kind, the last run, the export's picker over a hub. |
| `viewport3d/` | The 3D view of a MultiBody run: `shapes.ts` (each shape placed at one instant, pure), `shapeFiles.ts` (the meshes it is drawn from, read by the kit's `meshFiles` in `mesh-worker.js` beside the page). |
| `version.ts` | The version shown in About: `package.json`'s, which `scripts/build.ts` gives the page (the server's CMake reads it there too). |

## Messages, help ids and the docs export

`src/messages.ts` lists every message once, with what it means and what to do. The page shows one with
`toast(id, values)` or `failed(id, e)`; the server throws one with `say(id, {…})` from the generated `said.hpp`.
`src/shell/docs.ts` gives every panel, page and dialog a help id. F1 opens the kit's docs window at that id's page, on
the docs the build exports into `dist/docs` (`scripts/build.ts`, the kit's `docsSite`), which the server serves under
`/docs/`; on a part of the diagram, a class in the Library or a name in the text it opens the class's documentation
(`src/shell/f1.ts`).

`npm run docs:export` (`scripts/docs-export.ts`) writes, from the code, the keys, commands, settings, messages and
help ids to `docs/export/` (read by the docs hub's `reference` blocks and its check) and the server's messages to `said.hpp`. Both are committed,
and CI fails when either is stale. The format is the kit's: paperboat-ui's `docs/export.md`.

## Tests

| Path | What | Needs |
| --- | --- | --- |
| `test/*.test.ts` | Page tests, run by `npm test` (`scripts/test.ts`, node's test runner over esbuild bundles; `npm test -- test/keys.test.ts` runs one). Pure modules are tested directly; `test/fake.ts` stands in for the server. | Nothing |
| `test/*.test.ts` that start the server or a browser | Browser tests with Playwright: start `articula-server`, open Chrome, drive the page. Their setup is `test/browser.ts`: why a test skips (`skipPage`, `skipBuilt`, `skipServer`), `startApp` (the server on a model and a window on it), `startServer`, `buildPage` (a page from `test/pages/`) and `omcFrom`. `test/tank.ts` is a stand-in server for some; `port.ts` and `notch-open.ts` are helpers. | The built server and page, Chrome (`CHROME`), and for most, omc through paperboatd. Skipped without them; with `ARTICULA_SERVER_STRICT`, as in the CI job `browser-omc`, a file that lacks one fails. |
| `test/pages/` | Small pages the browser tests mount, one per test that needs one. | |
| `test/e2e/` | End-to-end scripts run by hand (an example's read-only workspace). | paperboat, paperboatd, a built server |
| `server/tests/` | The server's tests (Catch2), one file per subject: `omc_test.cpp`, `generate_test.cpp` (the generator and export), `station_test.cpp` (generated stations compiled and run), `cli_test.cpp`, `http_test.cpp`, `icon_test.cpp`, `packages_test.cpp`, `files_test.cpp`, `workspace_test.cpp`, `live_share_test.cpp` (a stand-in share), `examples_test.cpp`, `model_ops_test.cpp` (a model's ops over `handle`). What they share is in `support.hpp`: `op()` (one request over `handle`), `have_omc()`, `SetEnv`, `Store` (a paperboatd of a test's own). Tagged by area (`[omc]`, `[modelica]`, `[station]`, `[server]`, `[trash]`, …). | `[omc]`: paperboatd. `[station]`: Simplicial's SDK (`Paperboat_DIR`) and CMake with Ninja. Skipped without them. |

`npm test` and `npm run test:server` run inside `scripts/sandbox.sh`, so a test never touches your own Paperboat
home, containers or hubs. A test run directly doesn't either: every test and helper that starts something imports
`test/ownFolders.ts` (`test/ownFolders.test.ts` fails for one that doesn't; `server/tests/own_folders.cpp` is the same
rule for the server's tests), which gives the run a `HOME`, a Paperboat home and runtime folders of its own where they
would be yours.

## Where to change what

- **A new op.** Write it in the file for its subject, declare it in `server/src/ops.hpp`, and add its row to `ops()` in
  `server/src/server.cpp`, with `.disk_only = true` if it never needs omc; if it writes a file, call `refuse_in_example` on the path. Call it from the page with `omc.op("name", args)`. No op takes an argument named `id` (that is the request's).
- **A new omc call from the page.** Build the expression in `src/store/exprs.ts` (an edit's plan in `plans.ts`);
  the function must be on the allow-list, `allowed()` in `server/src/omc.cpp`.
- **A new menu command or shortcut.** Add it to `articulaCommands` in `src/shell/commands.ts`, with its `run`
  handler passed in from `App.tsx`; then `npm run docs:export`.
- **A new message, toast or server refusal.** Add it to `src/messages.ts`, then `npm run docs:export`.
- **A new panel or dialog.** Give it a help id in `src/shell/docs.ts` (`INTERFACE`) and pass `HELP.<name>` to the
  kit's `Panel`, `Notch` or `Dialog` (or wrap it in `HelpScope`); then `npm run docs:export`, and add the id to the `help:` front matter of the
  docs page that documents it (`id#heading`); the docs check fails without it.
- **A new setting.** Articula's settings pane is in the `Settings` pages near the end of `App.tsx`; the shared
  settings' schema is the kit's.
- **How a library icon or connector is read.** `server/src/icon.cpp`, `connectors.cpp`; written back:
  `seticon.cpp`; drawn: `src/icon/art.tsx`.
- **The generated station.** `server/src/generate.cpp`; its tests are the `[station]` and `[modelica]` cases.
- **A page test.** A `test/<name>.test.ts`; for pure logic, import the module; for a view, mount a page from
  `test/pages/` (`buildPage`); for the whole window, `startApp` from `test/browser.ts`.
- **A server test.** A `TEST_CASE` in its subject's `server/tests/<subject>_test.cpp` with its area's tag; data in
  `server/tests/data/`. A new file goes in `articula_tests` in `server/CMakeLists.txt`.
- **User-facing behaviour.** Change the matching page in `docs/` in the same pull request.

## Invariants

- omc starts only through `paperboatd`: Articula has no process, container or cleaner of its own for it.
- omc sees only the workspace (writable, for saving `.mo` files), its work folder, the workspace's package volume
  and your libraries (read-only).
- An expression from the page passes `allowed()`: one allow-listed call; no `system`, no `runScript`.
- The page never talks to omc or `paperboatd` directly.
- A library icon is drawn from its own annotation, restyled by rule, never redrawn by hand.
- Hubs belong to Malachite: Articula reads them only through `paperboat hub list --json`. Without Malachite, no
  hubs show; inside a hub, no Git shows.
- One workspace per server, and omc's lease follows it. A file from outside switches the workspace to its folder or
  hub, in the same window.
- An example opened in place is read-only: every op that writes a file refuses a path in it, and omc's lease is
  read-only there. See [Open an example](docs/guides/organise/open-examples.md).
- The server has a new id each time it starts and sends it first on every WebSocket and in `X-Paperboat-Server`
  on every HTTP reply; a request naming another id is refused (409), so a page never talks to a later server on
  the same port.
- `recent.json` and `settings.json` in `$PAPERBOAT_HOME` are shared by every app. `recent.json` keeps one entry
  per kind and path, newest first. `settings.json` is written only through `paperboat settings set`, with a patch of
  the keys that changed.

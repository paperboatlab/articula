# Architecture

The plan and its decisions: `plans/2026-11-25_03-40_articula_v0_1.md` in the workspace. This page is
the map.

## 1. Overview

Articula is an app server (C++20) and a page. The server owns the workspace (a folder, a hub, or none: the
Start page; switched at runtime, plans/2026-11-26_11-05_one_file_workflow.md) and speaks two protocols
of the platform: `paperboat-control/0` to `paperboatd` for omc's session lease, and
`paperboat-runtime/0` to the `omc` runtime the lease starts (`eval` = one omc expression; the
runtime's `serve.pl` bridges it to omc's own ZeroMQ server inside the container, which keeps
`--network=none`). The page is a client of the server only, over `articula/0` (JSON over WebSocket).
The server has an id, new each time it starts: it sends the kit's hello (`{type: "server", id}`) first on every
WebSocket and puts the id in `X-Paperboat-Server` on every HTTP answer, refusing (409) a request that names another
id. The page wires the kit (`heardServer`, `watchServer` once its socket ended, `serverFetch` for the settings flush,
`ServerGone`), so a window whose server stopped never talks to whoever took its port (QA U2).

```mermaid
flowchart LR
  P[page: React + @paperboatlab/ui] -- "articula/0 over WebSocket (127.0.0.1)" --> S
  subgraph S[articula-server]
    H[handle: the ops, the allow-list] --> O[Omc: the lease, path map, replay]
    H --> I[importer: icons, connectors, generate]
  end
  O -- paperboat-control/0 --> D[paperboatd]
  O -- paperboat-runtime/0 --> K[(omc session)]
  D --> K
  H --- W[(the workspace)]
  H --- R[("$PAPERBOAT_HOME: recent.json, settings.json")]
```

## 2. Codemap

- `server/src/omc.cpp`, `include/articula/omc.hpp`: `Omc`: one session lease (`acquire` on its own
  control connection, which the lease lives as long as), `eval` per call with a timeout, a new session
  after a timeout or a gone runtime (replaying `loadModel`/`loadFile`), `cancel()` (ends the session from
  another thread), `restart()` (what `handle()` calls when an op ends on an answer `parse_value` can't read,
  `OmcAnswerError`: an omc the OOM killer took; articula#237). Host paths are mapped to the lease's mounts in every expression (`/work/project` the
  workspace, `/work/out` the work folder omc `cd`s to, `/work/deps` its `HOME`, a workspace's own libraries from before,
  `/work/user` your libraries, in every workspace: the lease's `user`, paperboat#319) and back in every answer;
  natively the map is empty. `script()` runs a `.mos` in a short exec lease (with the network for library
  downloads; `user`: in paperboat's user scope, for the package index). Libraries are yours, in every workspace
  (the owner, 2026-12-06): `paperboat_package()` runs `paperboat package list|add omc` (the MSL for a first model,
  the Libraries panel), and a session whose workspace volume kept libraries from before installs each for you
  once in a background thread (`move_libraries`: each library's newest version; nothing removed; one that can't
  move is noted in `<PAPERBOAT_HOME>/articula/libraries-not-moved.txt` with its folder and not tried again). Also the allow-list (`allowed`) and omc's value parser, and
  `PackageWatch` (paperboat#258): a thread that follows a running paperboatd (`subscribe`; it never starts one)
  and passes each `packages.changed` touching a kind Articula uses (`PAPERBOAT_USES`, else `modelica-library`;
  `package_change`) on. `server.cpp` pushes it to every page as `{op: "packages", added, removed, package, from}`;
  the page (`library/news.ts`) loads each new library (`loadLibrary`), refreshes the Library and says so; an update
  (the same library added and removed at another version) is loaded again the same way: `loadModel` finds the new
  version once the old one's folder is gone (paperboat's container test checks it).
  `main.cpp` sets `PAPERBOAT_FROM=articula` when unset, so a change Articula starts says "from Articula".
  What a model needs (paperboat#259, P7, articula#204), in `server.cpp`: `uses` (omc's `getUses` of the model's
  top-level class, each library with the version it asks for and, when the session has it loaded, `have`),
  `package_check` (`paperboat package check --needs <json> --json`: the CLI holds the one version rule),
  `package_install` (`package install <package>@<version>` in a background thread: `{job}`, then
  `package_install_state {job}` for its state, latest line and words; `job`, never `id`, which is the message's own),
  and `open_packages` (`paperboat launcher --page packages`, Find in Packages…). The CLI's `--json` answer is read
  whole, at the end of what it said (`json_at_end`): one line or pretty-printed over many, as paperboat 0.3.1 writes it.
  Make a package from these… (paperboat#259, articula#204): `package_make` (`paperboat package make <name> <files>`, the
  workspace's own files only; `dry` adds `--dry-run` and the answer's `installed`, `package list --json`'s row of
  that name or null, for the kit's name-taken warning (articula#225; the CLI's own since paperboat#375, `package list` asked only for an older CLI); otherwise `--to` the folder given, else `--hub` the hub it works
  in; `--license`), `package_install_made` (`package install --from <folder>`, `--hub` when it is in the hub's
  `packages/`, a job as above, with `--json`: its state's `installed` is how many add-ons went in, which the kit's
  toast says) and `package_pack` (Save as .pbpkg…); those two take only a folder this server's
  make wrote, so the page installs or packs nothing else.
- `server/src/server.cpp`, `include/articula/server.hpp`: the HTTP/WebSocket server (ixwebsocket) and
  every `articula/0` op (open, class files, save, check, icon, set_icon, simulate, cancel, packages,
  generate/export (`export` serve: `paperboat run` the station; `transfer`: Export as ▸ into the workspace, the
  same `transfer_export` the `articula export` CLI runs; `read_data`: a data file an import reads; `open_simplicial`: Simplicial's page on it,
  `?station=ws://localhost:<port>`, from `paperboat app open simplicial --start --no-open --json`), the hubs: `hubs` from `paperboat hub list --json`, `hub_files`, `hub_new`,
  `hub_open_malachite`), `manage_runtimes` (Model › Manage runtimes…: `paperboat launcher --page runtimes --runtime omc`,
  the Launcher on Runtimes › omc, paperboat#69), the examples (`examples` from `paperboat example list --app
  articula --json`, [] without paperboat; `example_open` (`example`, `to`): `paperboat example open <id> [--to <folder>] --json`, the
  example in place in a new window, `--to` the folder it was opened from; `example_copy` (`example`, `to`): the banner's Copy,
  `paperboat example copy <id> --to <folder> --open --json`; the folder goes through the shell quoted, ids as
  plain words; paperboat#72, paperboat#75), and the one file workflow: the workspace (`workspace`, `open_folder`, `connect`,
  `close_workspace`, `tree`; `Omc::set_project` moves the lease with it, and an `open` from outside switches
  to the file's hub or folder first) and the shared store (`recent`, `recent_forget`, `settings`,
  `settings_write`: `$PAPERBOAT_HOME/recent.json` and `settings.json`, each written whole to a temp file and
  renamed); `workspace_of` is a folder, or the folder holding a file's top package.
- `server/src/icon.cpp`, `connectors.cpp`, `seticon.cpp`: the importer (`Icon(graphics)` → the kit's
  `IconDef`, connectors and their domains; and `icon_art`, the same graphics kept whole, which the `icon`
  op returns as `art`; an MSL class's answer is kept in memory and in `$PAPERBOAT_HOME/cache/articula/icons-<MSL version>-<build>.jsonl`,
  one class a line, since a fresh omc takes 130–330 ms a class; chosen again in each workspace opened) and its inverse; `generate.cpp`: the station generator
  (a C++ station for Simplicial's engine, from omc's back-end equations; the props omc folds as structural are
  kept parameters by a temporary copy of the class marked `Evaluate = false`, which goes when the export ends;
  a linear torn set (a BLT block of several equations) is read as affine in its unknowns (`Affine`) and solved at each
  evaluation by `solve_torn`, Gaussian elimination emitted into the station (`kTornSolver`); a nonlinear one is solved by
  `solve_newton`, damped Newton from the start values with a Jacobian the generator derives (`Sym`, `diff`); the
  initial equations, which the back-end dump leaves out, come from `instantiateModel`'s flat model
  (`initial_equations`), and the generated `start()` solves them for the states not fixed by `solve_newton` over `eval`;
  events (F3): a relation the equations read outside `noEvent` is held in the station's discrete state (the
  Translator's `Hybrid` hook while the BLT is translated), its `a − b` an event function, and the generated `settle`
  runs Modelica's event iteration in `on_event`, with the `when` clauses read from the flat model (`when_clauses`: omc's dump keeps a clause's first branch only) and their `reinit`s; a relation inside a nonlinear torn set is evaluated without an event, with a notice;
  external "C" functions (F4, articula#184): their C found through omc wherever the library lies (`find_c`: the
  `Include` and its quoted includes, `IncludeDirectory`, a `Library`'s `<name>.c` in its source folder), copied into
  `domain/externals/` and compiled as C, in the station's program and its module (simplicial#346), each called
  through a C wrapper (`externals_c`) the generated C++ declares `extern "C"`, with `ModelicaUtilities.h`'s functions
  in the C++; a binary-only library, an array, string or record argument, an external object (MSL tables, #231) or
  another language is refused with its reason;
  MultiBody shapes become its `scene` and `scene.patch` (F5): `multibody_shapes` builds the model once
  with `-d=visxml` for omc's `_visual.xml` and the camera, then turns it off; on the ODE path each shape's 24 values
  are spelled through the equations' variables (`Spec::shapes`, the generated `shape_values` over `eval`, from the state
  as `read()` reads), drawn with `shape_entity`
  (`kShapeEntity`); its `Model` gives g, feedthrough, the states and, for a linear station, `linear()`; a `build-wasm/`
  module is removed on each generate, and `paperboat pack` packs one built since; `op_export` builds it first with
  `paperboat module build`, in Paperboat's build image (`build_station_module()` in `server.cpp`, paperboat#300)).
- `server/src/main.cpp`: the `articula-server` binary: the server, and `check`, `generate`, `icon`.
- `server/src/pst.cpp`, `include/articula/pst.hpp`: `read_pst`, a station package's members by name (miniz), for
  `export_from_pst` in `server.cpp` (`articula export --from-pst`, articula#186): an FMU-path `.pst` of Articula 0.1
  exported again on the equations path from its `modelica/` source, written in its place with the old one kept as
  `<name>.old.pst`.
- `src/App.tsx`: the window (REBRAND: the kit's `.win > .bar`, the frame (the bar, Files/Library and Simulate one surface, the stage and the console in the kit's `.bay`), the kit's `EditorTabs` for the
  open models and `RuntimesKey` for omc, the Panels key, Ctrl K (with the kit's `exampleCommands`: Open example: <name>), menus from the command registry, the
  `WindowKeys` last), and the one file workflow from `@paperboatlab/ui/workspace` and `/hub`: `Start` in the
  bay without a workspace, the File menu from `fileMenu`, the `WorkspaceWell` after the menu bar, `AskOpen`
  outside a hub, our `OpenFile`/`SaveFile` over the hub inside one, the system's dialogs through `shell()` in
  a Paperboat window (a typed path, a download in a browser), `Unsaved`, `ConnectHub`; the kit's `Settings` window
  (File › Settings… Ctrl ,; Help › Keyboard shortcuts Ctrl / opens it on Shortcuts): General (the theme,
  `settings.json`'s), Articula (omc, libraries, solver, export), Editor (`EditorSettingsPane`, `articula.toml`),
  Hub (in a hub), Shortcuts (`ShortcutList` over the command registry);
  `src/shell/`: the cards and dialogs (`Rail` Files/Library, `TextStage` the Text view, whose editor's keys are
  Save's `Mod-s`, what Vim's and Helix's `:w` runs, and the command registry's chords, ahead of the mode, the Console in the kit's `ConsoleWindow` (Log, Messages), `Opening` the kit's Splash over the steps an open waits on (the `open` op's progress: omc, library, file; then reading),
  `menus.ts`).
- `src/library/needs.ts`, `Needs.tsx`: the kit's NeedsNotice at the top of the bay for the model shown: its uses()
  as `package check` needs (`moNeeds`; a version read as a range, `libRange`), the rows and words, and
  `useModelNeeds`, which checks a file once while it is open, installs (then `loadLibrary`, and checks again) and
  hides until the file opens again; App.tsx checks every open file again on a library's news.
- `src/library/make.ts`: Make a package from these…: Files' chosen rows as files (`makeFiles`; the Rail's `onChoose` and
  row menu, `onMake`), Articula's words and `omcMake`, the server's ops as the kit's `MakeCalls`; App.tsx shows the
  kit's `MakePackage` and loads the library it made.
- `src/store/`: `useStudioStore`, the `StudioApi` the views share (omc is the only source of truth: an
  edit is omc calls, then the model is read again); `src/omc/omc.ts` the `articula/0` client. A message's `id` is the
  client's, matched by the reply, so no op takes an argument named `id` (`op()` refuses one; articula#236): the trash's
  `trash_restore`/`trash_delete` take `entry`, the examples' ops `example`.
- `src/canvas/` the diagram (the kit's canvas and its `CanvasTools`), `src/icon/` the icon editor and `art.tsx`
  (a library class's `art` drawn whole and restyled by rule, in the kit plate's place), `src/library/` the
  library browser, `src/split/` the flat model and the generated C++, `src/simulate/` setup, plot and the
  variables browser, `src/viewport3d/` MultiBody shapes, `src/sheet/`, `src/popover/`, `src/dock/`,
  `src/transfer/` Export as ▸ and Import ▸ on the kit's `TransferDialog` (an export is the server's `transfer`;
  an import is edits to the open model through the store, so it undoes).
- **Help ids, messages and the docs export** (paperboat-ui `docs/export.md`): `src/shell/docs.ts` names every panel,
  page and dialog (`INTERFACE`, `HELP.<name>`, in window order): the kit's `Panel`, `Notch` and `Dialog` take it as
  `data-help` (a kit dialog through `HelpScope`, an `AskDialog` through `Ask.help`; the notices through a
  `display: contents` wrapper). F1 is the window's (`f1Key`): the docs' page
  (`https://paperboatlab.org/docs/articula/<docs>/help/<id>.html`) of the one around the focus (the kit's
  `helpAtFocus`); on the model's stage (its diagram or text), or with nothing focused, Help with the class's
  documentation, as before. F1's entry (`help`'s `keyDoes`) says both, in Settings › Shortcuts and `keys.json`.
  `<docs>` is `__DOCS__` (`scripts/build.ts`, the kit's `docsVersion`): a release's version when the commit is its tag, else `next`.
  `src/messages.ts` is the message catalogue: every toast the page shows (`toast(id, values)`, `failed(id, e)`, or
  `news(said)` for one said elsewhere: an export's) and every refusal the server sends, each with what it means and
  what to do. The server is C++: `npm run docs:export` writes the catalogue's `server` messages to
  `server/include/articula/said.hpp` (the kit's `cppMessages`), whose `say` fills one in (`throw say("articula.msg.no-folder",
  {{"path", dir}})`), and `handle()` sends it as `{ok: false, error, msg}` (`id` is the request's); `omc.ts` gives the error
  its `help`, so the toast's Learn more opens the server's message (`failed` keeps it). Articula declares the ids and messages; the behaviour (`HELP`, `toast`, `failed`, `f1Key`, `say`) is the kit's
  `appDocs` and `catalogue`. The window is in the kit's
  `DocsScope` (`docsAt()`), so the kit's own toasts (Files' undo history, a failure) link to Articula's docs too.
  `src/shell/commands.ts` is the command registry (`articulaCommands`), pure, so `npm run docs:export`
  (`scripts/docs-export.ts`) writes the keys, the Ctrl K commands, the settings, the messages and the help ids to
  `docs/export/` from the code (committed; CI fails when it or the header is stale), where the docs build reads them.

## 3. Invariants

- omc starts only through `paperboatd`: no process, container or cleaner of Articula's own.
- omc sees only the workspace (writable: it saves `.mo` files), its work folder, the workspace's package volume and your libraries (read-only).
- An expression from the page passes `allowed()` (one allow-listed call; no `system`, no `runScript`).
- The page never talks to omc or the daemon itself.
- A library icon is drawn from its own annotation (`art`), restyled by rule, never redrawn by hand; the
  token `IconDef` sizes the plate, places the ports, and is what the icon editor edits.
- Hubs are Malachite's: Articula reads them only through `paperboat hub list --json`; no Malachite, no hubs
  (the `hubs` op is null, and no hub word shows). Inside a hub no Git shows.
- One workspace per server, which omc's lease follows: a file opens in this window, switching the
  workspace to its folder or hub when it lies outside (never a second window); closing goes back to Start.
- An example opened in place is read-only (paperboat#75, #91). The server knows one from the platform, not from
  the page's URL: the folder it was started on when `paperboat example open` gave it `PAPERBOAT_EXAMPLE=<id>`, and
  any folder in a `root` of `paperboat example list --json` (an older paperboat, without `root`: its examples'
  folders, `$PAPERBOAT_EXAMPLES_DIR` and `$PAPERBOAT_HOME/cache/examples`). Every op that writes a file refuses a
  path in one (save, Save as, new/duplicate/rename/delete/move class, new/delete package, a dropped or new `.mo`,
  `generate`'s out, an export, Copy into it), the canvas's edit calls are refused while the workspace is one, it
  stays out of `recent.json`, and a hub inside one is no hub (`hubs` leaves it out). omc's leases (the session and
  a libraries script) ask for `"readonly": true`, so paperboatd holds omc, and the simulators it builds, to it on
  every backend (`:ro` in a container, Landlock natively): a model whose code writes into the example by absolute
  path fails, and the server adds the runtimes' words (`… is read-only: it is an example; copy it …`) to the
  "Permission denied" it reports. Running it writes only omc's work folder; an export goes to
  `default_workspace()/exports/<its folder>`. The page reads `workspace`'s `example` ({id, name, exports, cache}),
  so a window opened without `?example=` has it too: the banner and Copy, the store refusing every edit with its
  words, the editor read-only, the canvas locked, the rail without New/Rename/Delete/drag.
- The shared store is every app's: Articula writes only its own entries into `recent.json` (newest first,
  one per kind and path, 40 at most) and only `theme` in `settings.json`, keeping the keys it doesn't know.

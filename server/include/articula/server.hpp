#pragma once

// Articula's server (#160): protocol articula/0 over WebSocket, separate
// from paperboat/0. One omc for the process, shared by every client:
//
//   client → {"id": 1, "op": "omc", "expr": "getClassNames()"}
//   server → {"id": 1, "ok": true, "result": "{Modelica}"} | {"id": 1, "ok": false, "error": "…"}
//   server → {"op": "status", "state": "ready" | "checking" | "failed", "version": "…"}  (on
//            connect and on every change)
//
// Expressions pass only through allowed() (no system(), no runScript). Plain HTTP on the
// same port serves the built Studio app from `app` when given. Both answer only this computer's name at the
// server's port (Host) and its own page (Origin, when sent); anything else gets a 403, a WebSocket a close 4403.
//
// The other ops are Articula's own. Each is {id, op, …} →
// {id, ok: true, result: {…}} | {id, ok: false, error}:
//
//   open      {file?, content?}                 → {file, model, workspace}  a .mo (a relative name lands in the
//                                                  workspace, none: default_workspace()); one from outside switches
//                                                  the workspace to its hub or folder. No file: the model the server
//                                                  was started on while its workspace is open, else {file: null}
//   workspace {}                                → {kind: "folder"|"hub"|null, root, name, hub?, example?}  what it works in;
//                                                  `example` {id, name, exports} when it is one, read-only
//                                                  (paperboat#75): every write under an example is refused. One is the
//                                                  folder the server started on with PAPERBOAT_EXAMPLE, or any folder in
//                                                  a `root` of `paperboat example list --json` (paperboat#91)
//   open_folder {path}                          → workspace          Open folder… (~ allowed); a hub's folder opens the hub
//   connect   {hub}                             → workspace          Connect to a hub… (an id from `hubs`)
//   close_workspace {}                          → {kind: null}       Close folder, Close hub: the Start page
//   tree      {}                                → {root, entries:[{name, path, kind, classKind?, depth}]}
//                                                  the workspace as a tree of .mo classes and packages
//   recent    {}                                → {version, recent:[{kind, path, hub?, app, at}], home}
//   recent_forget {kind?, path?}                → recent             one entry gone, or all (Clear recent)
//   settings  {}                                → {version, theme, scale}   $PAPERBOAT_HOME/settings.json
//   settings_write {theme?, scale?}             → settings
//   hubs, hub_files {root}: the hubs (`paperboat hub list --json`)
//   apps, sessions                              → [...]              `paperboat app list`, `session list` ([] without the CLI)
//   app_open {app, root, path}                  → {url}              another app's page on the workspace at that file
//   results_app {path}                          → {app?}             the app that wrote a results file (`paperboat pbr inspect`)
//   create_class {file, name, kind, within?, base?}
//                                              → {file, model}      write a class file; append package.order
//                                                  when it lands in a package
//   new_package {parent, name, within?}        → {path, name}      make a package folder with package.mo/order
//   duplicate_class {file, name, newName, within?}
//                                              → {file, model}      copy a class file under a new name
//   delete_class {file, name}                  → {}                 remove the file and its package.order entry
//   delete_package {dir, root}                 → {dir}              remove a package folder inside the workspace
//   move_class {file, targetDir, within?}      → {file, model}      move a class to another package, rewrite `within`
//   read_file {file}                           → {text}             the .mo file's own text, for the editor
//   config    {}                                → {path, text|null}  the user's articula.toml, null when absent
//   config_write {text}                        → {path}             write it, making the folder
//   save      {model}                           → {file, was?, now?}  the model's own .mo; `was` and `now` name its
//                                                  texts before and after, for put_back's `calls`
//   catch_up  {model}                           → {state, messages}  the class's file, which another program wrote, read
//                                                  again: "read", "same", "kept" (half typed, unsaved edits) or "gone"
//   icon      {class}                           → {icon, connectors, notice}
//                                                  the imported look of a class (`paperboat modelica icon`)
//   set_icon  {model, icon: {was, now, bases?, extent?, old?}, calls?}
//                                              → {gone}             the icon as drawn, into the class's own text: IconEdit;
//                                                  `gone` the words of the shapes it changed; `calls` as put_back's
//   generate  {source, model, out, dry?}
//                                              → {model, path, reason, out, notices, files?}
//                                                  pushes {op: "progress", id, stage, fraction} first, stage
//                                                  check|flatten|generate|build; `files` (relative path →
//                                                  text) only when `dry`, which writes nothing
//   transfer  {mode: "export", kind, model, out, …}
//                                              → {path, bytes, notes}   Export as ▸: transfer_export(); `out`
//                                                  relative to the workspace's root, or anywhere outside a hub;
//                                                  → {exists} when a file is there, unless `replace`
//   read_data {file}                            → {text}   a .csv/.txt/.toml/.json/.jl in the workspace, for an
//                                                  import to read: whole, or refused (over 16 MB)
//   simulate  {model, stop, vars?, method?, tolerance?, intervals?, start?}
//                                               → {t, series, names, shapes?}  a local check run with omc,
//                                                  method dassl, tolerance 1e-6, 500 intervals from 0 unless given; series for `vars` (all when omitted),
//                                                  `names` every variable in the result; `shapes` (no
//                                                  `vars`) the MultiBody shapes, see visual_shapes(), one that is a
//                                                  mesh with its `file` for GET /api/shape-file, or `why` it has
//                                                  none, another file with why it is a `box`; `unused`
//                                                  [{name, value, why}] the `overrides` that omc didn't take;
//                                                  `parameters` {name: {value, unit?}} as it ran, `units` {name: unit}
//                                                  of its variables, `over` those of the parameters
//                                                  the model has otherwise, `kept` its row of `runs`. Pushes
//                                                  {op: "progress", id, stage, time?, said?}, stage compiling|simulating,
//                                                  `time` how far it is, `said` [{level, text}] what the run's program
//                                                  says since the last one, in the result all of it; one stopped by
//                                                  `cancel` answers what it had by then, with `failure` {kind:
//                                                  "stopped", time}
//   runs      {}                                → [{file, model, runs: [{run, at, ms, start, stop, rows, over, pinned?,
//                                                  version?, failure?, who?, mine?}], next}]  each model's newest 20
//                                                  (src/kept.hpp; two of one `version` ran the same model), until another
//                                                  folder is opened, those pinned in the folder, and the number its next
//                                                  run gets; pushed to every page as {op: "runs", file, model, runs,
//                                                  next} when a model's change
//   run_result {file, run, vars?, points?,      → what simulate answered of one of them; {t, series} alone for `vars`,
//               about?, all?}                      of their rows what a picture `points` across shows; without `points`
//                                                  or `all` (requires non-empty `vars`), a run over 10,001 rows carries
//                                                  every k-th row and `rows`; with `about` the run's {names, parameters,
//                                                  units} too
//   runs_remove {file, runs, back?}             → {}  deletes those of these numbers, or brings them back while there is
//                                                  room for them
//   run_pin   {file, run, pinned}               → {}  writes one into the folder or hub, where it stays (src/pins.hpp),
//                                                  or takes it out again
//   boards    {}                                → {files: [{file, text, rev}], bad, failing: [{file, error}], dir, scratch}
//                                                  the open folder's or hub's Boards (boards.hpp): each a text, which the
//                                                  page reads and writes; `failing` those that couldn't be written yet
//   board_put {board, text, rev, fresh?}        → {rev}              `rev` the revision the change was made on, null: none;
//                                                  → {conflict: {text, rev}} when another is there, and nothing written.
//                                                  A Board removed is made again only with `fresh`
//   board_rename {board, to, text, rev}         → {file, rev}        `to`-2, -3… when that is taken; or the conflict
//   board_remove {board}                        → {}                 its file, and what its pinned cards keep
//   board_pin, board_forget_pin {board, card}   → {pin}, {}          what a pinned card keeps, and let go
//   board_keep_pin {board, card, pin}           → {}
//                                                  pushed to the pages: {op: "boards"} when Boards changed, by another page
//                                                  or on disk, {op: "board_write", file, name, error} when one couldn't
//                                                  be written, `error` null once it is
//
// set_icon and save refuse the Modelica Standard Library: Studio edits only the user's file.

#include <filesystem>
#include <map>
#include <functional>
#include <string>
#include <string_view>

#include <nlohmann/json.hpp>

#include "articula/omc.hpp"

namespace articula {

// Who a page of a shared hub is, as the share's front says (`X-Articula-Person`, `-Name`, `-Color`, `-May`): whose a
// run is, and whether they may run code.
struct Person {
  std::string id, name;
  int color = 0;
  std::optional<bool> may_run = {};  // none: as the share's one word says (ARTICULA_SHARED_RUN)
};

// What a handler may do besides answer: push a message to its client (progress), which .mo
// the server was started on (empty: none), in a shared hub who asks, a message to every other client (`tell`), when
// a person stops it, and whether the page that asked is still there.
struct Session {
  std::function<void(const std::string&)> push = {};
  std::filesystem::path file = {};
  Person person = {};
  std::function<void(const std::string&)> tell = {};
  std::stop_token stop = {};
  std::function<bool()> there = {};
  // said by an export that goes on for long with no more use for omc (a shared hub's holds it until then)
  std::function<void()> done_with_omc = {};
};

// One articula/0 message handled; returns the reply (empty for a message that wants none).
std::string handle(Omc& omc, const std::string& message, const Session& session = {});

// T, ▭, ╱ (set_graphic): a Text, Rectangle or Line at (x, y), in the diagram's units.
std::string new_graphic(const std::string& tool, double x, double y);

// The MSL icons the `icon` op imported, kept between launches (#97): reading a class's icon up its bases takes
// omc 130–330 ms on a fresh session, every launch. One class a line, under a first line naming `key` (the MSL's
// version and this server's build): another key starts the file afresh. A line cut short is skipped; neither
// throws (no cache is only slower).
// An index library's versions, newest first, numbers as numbers (12.0.0 before 9.1.3): releases (4.1.0+maint.om), then
// builds of ones to come (4.2.0-dev, 2.1.2-master), then branches (master), so the first is the one to install.
std::vector<std::string> newest_first(std::vector<std::string> versions);
// Upgrade all in the Libraries panel: name@version for each of your libraries ([{name, versions}]) whose newest version in
// the index ([{name, versions}], newest first) it doesn't have.
std::vector<std::string> library_upgrades(const nlohmann::json& installed, const nlohmann::json& index);

std::map<std::string, nlohmann::json> read_icon_cache(const std::filesystem::path& file, const std::string& key);
void add_icon_cache(const std::filesystem::path& file, const std::string& cls, const nlohmann::json& icon);

// Export as ▸ one kind of the loaded `model` to `out`: relative to `root` (the workspace; the CLI: the current
// folder), or an absolute path or ~/… unless `confined` (a hub: its exports stay in it). The op
// `transfer`'s work: {kind, model, out, …} → {path, bytes, notes}. kind station {path?} |
// linear-station {set?, at?} | linear {lang, set?, at?} | fmu {fmi, fmuType, fmu_solver} | flat | equations
// {stage, mathml?, solving?} | results {text}. `set` {name: number} overrides parameters (the operating point),
// `at` the time to linearise at. A file at `out` already: {exists: path}, nothing written, unless `replace`.
// Pushes {op: "progress", stage} as it goes.
nlohmann::json transfer_export(Omc& omc, const nlohmann::json& in, const std::filesystem::path& root,
                               bool confined = true, const Session& session = {});

// `articula export --from-pst <old.pst>` (F6, articula#186): a station Articula exported before, an FMU-path one from
// Articula 0.1 included, exported again on the equations path from the Modelica source its package carries
// (modelica/<Model>.mo). Its station.toml, descriptor.toml and README.md, which generate writes once and keeps, come from
// the old package, so its name, props, inputs and outputs, and the flows saved against it, stay. Into `out` (a .pst);
// none: in place, the old package kept beside it as <name>.old.pst. A file at another `out`, or that <name>.old.pst, already: {exists: path},
// nothing written, unless `replace`. → {path, bytes, model, notes, old?: where the old package went}. The model can't be a station yet: generate's why.
nlohmann::json export_from_pst(Omc& omc, const std::filesystem::path& pst, const std::filesystem::path& out = {},
                               bool replace = false, const Session& session = {});

// The old package, about to be converted in place, copied beside it as <name>.old.pst; returns where to.
std::filesystem::path keep_old(const std::filesystem::path& pst);

// The station module (station.wasm, simplicial#256) for Julix: `paperboat module build <station>`, in Paperboat's build
// image (paperboat#300), into <station>/build-wasm where `paperboat pack` takes it; its output to `log` and `on_line`.
// {built, note}: note says why there is none (what paperboat said: no podman or docker, a failed build), and then
// build-wasm/ goes; `stop` ends the build. An export without a module packs nothing and fails with the note: a station runs from its module
// (paperboat#301).
struct ModuleBuild {
  bool built = false;
  std::string note;
};
ModuleBuild build_station_module(const std::filesystem::path& station, const std::filesystem::path& log,
                                 const std::function<void(const std::string&)>& on_line = {},
                                 std::stop_token stop = {});

// omc's <model>_visual.xml (-d=visxml) as [{ident, type, T[9], r[3], r_shape[3], lengthDir[3],
// widthDir[3], length, width, height, extra, color[3]}]. Each value is a number, or the result
// variable that drives it as `resolve` says (a cref → its series name, or a number when constant).
nlohmann::json visual_shapes(const std::string& xml, const std::function<nlohmann::json(const std::string&)>& resolve);

// The workspace omc sees for `file` (a folder or a .mo): its folder, or the folder holding its top
// package. Mounted as the omc lease's project.
std::filesystem::path workspace_of(const std::filesystem::path& file);

// The folder this server was started on, when PAPERBOAT_EXAMPLE=<id> is set (`paperboat example open`, paperboat#91):
// that example, read-only, whether or not a list names it. Unset: none (serve_articula calls it).
void note_launched_example(const std::filesystem::path& folder);

// Articula's own folder, where New model goes without a workspace: $ARTICULA_WORKSPACE, else
// ~/Documents/paperboat/articula.
std::filesystem::path default_workspace();

// Serves until killed. Returns 1 when the port can't be taken. port 0 = 30472, else first free of 30500..30599. `file`: a .mo to
// open (created as a stub model when it doesn't exist) in its folder or hub, a folder to work in, or empty (the Start page).
int serve_articula(int port, const std::filesystem::path& app = {}, Omc::Options options = {},
                   const std::filesystem::path& file = {});

}  // namespace articula

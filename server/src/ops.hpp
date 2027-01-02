#pragma once

// What the server's files share (internal: not under include/). The ops are spread over files by subject, each with
// a section here: what the others call of it. server.cpp has HTTP, the WebSocket and the table of ops.

#include <atomic>
#include <chrono>
#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <stop_token>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>
#include <paperboat/files/files.hpp>
#include <paperboat/trash/trash.hpp>

#include "articula/omc.hpp"
#include "articula/said.hpp"
#include "articula/server.hpp"
#include "columns.hpp"
#include "run_flags.hpp"

namespace articula {

namespace fs = std::filesystem;
namespace files = paperboat::files;  // a file opened, made, moved or removed beneath its folder
namespace trash = paperboat::trash;  // the trash every Paperboat app shares
using nlohmann::json;

#ifdef _WIN32
using pid_t = int;
#endif

// ── paperboat_cli.cpp: Running the paperboat CLI: its binary, a command's output or JSON, a process streamed to a log, a free port, whether a port listens.

int free_port();
std::string paperboat_bin();
std::string paperboat_output(const std::string& args);
std::string paperboat_version();
bool paperboat_lists_in_hubs();  // `package install <name> --hub <hub>` lists the package in the hub: 0.19.1 and newer
pid_t spawn_paperboat(const std::vector<std::string>& args, const fs::path& log, const fs::path& input = {});
int run_paperboat(const std::vector<std::string>& args, const fs::path& log, const fs::path& input = {},
                  std::chrono::milliseconds timeout = std::chrono::milliseconds(0));
// `stop` ends the program (SIGTERM to its group) when it is asked: a server that ends doesn't wait out a long download
int run_paperboat_streaming(const std::vector<std::string>& args, const fs::path& log,
                            const std::function<void(const std::string&)>& on_line, std::stop_token stop = {});
json json_at_end(const std::vector<std::string>& lines);
std::string log_tail(const fs::path& log, std::size_t lines = 12);
// `kept`: its log is there to be read afterwards.
Said paperboat_failed(const std::string& what, int code, const fs::path& log, bool kept = true);
bool listening(int port);
std::string quoted_folder(const std::string& given);
json paperboat_json(const std::string& args, const std::string& what);
json cli_list(const std::string& args);
fs::path paperboat_home();

// ── examples.cpp: Examples: where paperboat keeps them, which folder is one (read-only in place), and the example ops.

struct ExampleAt {
  fs::path root;
  std::string id, name;
};
fs::path examples_cache();
struct Examples {
  std::vector<ExampleAt> listed;  // `example list --json`'s, each at its own folder
  std::vector<fs::path> roots;    // the folders they are in; every folder in one is an example's
};
Examples example_folders(bool refresh = false);
std::optional<ExampleAt> example_at(const fs::path& path);
void refuse_in_example(const fs::path& path);
json op_examples();
json op_example_open(const json& in);
json op_package_plan(const json& in);
json op_app_reopen(const json& in);
json op_example_copy(const json& in);

// ── workspace.cpp: The workspace (a folder, a hub, or none: the Start page), switched at runtime, and what goes with it: hubs, recent.json, settings.json, the hub's other apps.

fs::path real_path(const fs::path& p);
bool at_or_inside(const fs::path& path, const fs::path& root);
json op_hubs();
json op_hub_files(const json& in);
json op_open_simplicial(const json& in);
json op_manage_runtimes();
// Make Podman's virtual machine (`paperboat runtime machine init`), each line it prints to `on_line`; throws paperboat's words
// when it isn't made. The server runs it on a thread of its own (a download of 936 MB), the op "make_machine".
void make_machine(const std::function<void(const std::string& line)>& on_line, std::stop_token stop);
json op_app_open(const json& in);
struct Place {
  std::string kind;  // "folder", "hub", or "" (none)
  fs::path root = {};
  std::string name = {};
  std::string hub = {};                   // a hub's id
  std::optional<ExampleAt> example = {};  // an example opened in place: read-only
};
Place current_place();
fs::path workspace_root();  // the open folder or hub, empty on the Start page
std::string readonly_hint(const std::string& error, const Place& p, const std::string& work);
fs::path example_exports(const Place& p);
std::string home_dir();
fs::path user_path(std::string p);
bool inside(const fs::path& path, const fs::path& root);
Place place_of_file(fs::path& file);
Place shared_place(const fs::path& root);
json op_recent();
json op_recent_forget(const json& in);
fs::path private_file(const std::string& what);
json op_settings();
json op_settings_write(const json& in);
json work_in(Omc& omc, const Place& given);
json op_open_folder(Omc& omc, const json& in);
json op_connect(Omc& omc, const json& in);
json op_tree();
json op_open(Omc& omc, const json& in, const Session& session);
json op_workspace();
json op_close_workspace(Omc& omc);
json op_about();
json op_apps();
json op_sessions();
json op_list();

// ── boards.cpp: The folder's or hub's Boards, as texts (boards.hpp).

json op_boards();
json op_board_put(const json& in, const Session& session);
json op_board_rename(const json& in, const Session& session);
json op_board_remove(const json& in, const Session& session);
json op_board_pin(const json& in);
json op_board_keep_pin(const json& in, const Session& session);
json op_board_forget_pin(const json& in);

// ── omc.cpp: paperboatd, starting it.

void start_paperboatd();  // returns when it answers; throws an OmcError that says why it doesn't
// Same, calling `waiting` before spawning and while waiting for it to answer (what `waiting` throws ends the wait).
void start_paperboatd_until(const std::function<void()>& waiting);

// ── git.cpp: The folder's Git state, read without the folder's own settings.

json op_git(const json& in);

// ── guard.cpp: The folder's code that evaluating would run: what holds it, and allowing it.
json op_code(Omc& omc);
json op_allow_code(Omc& omc, const json& in);

// ── server.cpp: A query's value, or a file's name in a mesh, as it was before it was escaped (%20).

std::string unescape(std::string_view s);

// ── files.cpp: The workspace's files: the tree of classes, a class file made, renamed, moved or deleted with its package.order, the trash, read and save, the config file, a screenshot, data for an import.

// A name the Files tree and the hub picker leave out, as the other apps' trees do: a leading dot, node_modules, a write
// in progress (.tmp).
bool hidden_name(const std::string& name);
json tree_of(const fs::path& root);
json op_create_class(const json& in);
json op_new_package(const json& in);
json op_duplicate_class(const json& in);
json op_class_uses(Omc& omc, const json& in);
json op_rename_class(Omc& omc, const json& in);
json op_delete_class(const json& in);
json op_delete_package(const json& in);
json op_trash_list();
json op_trash_restore(const json& in);
json op_trash_delete(const json& in);
json op_trash_empty();
json op_config();
json op_read_file(Omc& omc, const json& in);
json op_move_class(const json& in);
json op_save(Omc& omc, const json& in);
json op_save_typed(const json& in);  // the Text view's save while a run holds omc: the disk alone
json op_prepare_save(Omc& omc, const json& in);
json op_save_prepared(const json& in);
json op_saved_prepared(Omc& omc, const json& in);
void clear_prepared();
json op_catch_up(Omc& omc, const json& in);
trash::Folder trash_here();
json op_screenshots();
std::string workspace_file(const std::string& path, std::size_t most);
json op_save_screenshot(const std::string& name, const std::string& bytes);
// A drop from outside into Files (paperboat-ui's drop.ts), by POST /api/add?path=<in the folder or hub>: a new folder
// (`folder`), a new file a part at a time (the kit's sendInParts: `id`, `at`, `size` and the part as `bytes`), or the
// half of one taken away (`stop`). {path} once it is there, {} for a part before the last; articula.msg.drop-exists
// where something has the name already, and the page takes the next free one.
struct Drop {
  std::string path = {};
  bool folder = false, stop = false;
  std::string id = {}, at = {}, size = {};
};
json op_drop(const Drop& drop, const std::string& bytes);
json op_added();                      // a page's drop is done: the other pages' Files are told
json op_delete_file(const json& in);  // a file or folder to the trash: the Undo of a drop
json op_read_data(const json& in);

// ── model.cpp: Ops on the open model: load it, check it, its messages, its icon and diagram, a graphic added, generate a station; the MSL icon cache.

std::string text_of(const std::string& omc_answer);
std::string user_model(const json& in);
void refuse_other_file(Omc& omc, const json& in);
// Has omc read the file that such a request names, where it holds another file's class of that name.
void load_own_file(Omc& omc, const json& in);
// Whether what omc holds as `model` was read from `file`.
bool class_is_from(Omc& omc, const std::string& model, const fs::path& file);
// `stage` hears the steps an open waits on (the page's splash): "library" before the MSL loads.
using Stage = std::function<void(const char*)>;
std::string load_file(Omc& omc, const fs::path& file, const Stage& stage = {});
json messages_json(const std::vector<OmcMessage>& messages);
json op_check_model(Omc& omc, const json& in);
json op_instantiate_model(Omc& omc, const json& in);
json op_parse_text(Omc& omc, const json& in);
json op_icon(Omc& omc, const json& in);
json op_parts(Omc& omc, const json& in);
// ── search_parts.cpp: the parts a search finds outside the Standard Library, read from their text.
json op_library_parts(Omc& omc, const json& in);
json op_folder_parts();
json op_load_part(Omc& omc, const json& in);
// The icon of a listed class that omc hasn't read, as `op_icon` answers, with `of` for a library's; none for another.
std::optional<json> unread_icon(Omc& omc, const std::string& cls);
// … as a guest is answered: `told_guests` had its library in the list the guest got.
json guest_icon(json icon);
void told_guests(const json& libraries);
json op_diagram(Omc& omc, const json& in);
json op_components(Omc& omc, const json& in);
std::string page_call(Omc& omc, const std::string& expr);
// The text of the file `source`, which has the class `model`, with the page's edits `calls` made in it: its calls to omc,
// what put_back was given for an undo of a Delete, `{graphic}` as set_graphic has it, `{icon}` as set_icon and
// `{diagram}` as set_diagram. And
// `{on, file, calls}`, an undo of what was saved: what the text `on` is with `calls`, for what `file` is; both are texts
// a save gave the names of (kept_text). Nullopt: they can't be made there.
std::optional<std::string> file_with(const std::string& source, const std::string& model, const json& calls);
std::optional<std::string> text_with(std::string text, const std::string& model, const json& calls);
// Keeps a file's text as it is before or after a save, the last ones, for an undo past that save. Answers its name.
std::string kept_text(std::string text);
// Makes omc's class `cls` what `text` says, its own listing of the class with a change that no call of omc's makes. The
// class keeps its file and its place in its package. True when the text `file` of its file says the same: omc has then
// read that, and says a message's line as the file has it.
bool hold(Omc& omc, const std::string& cls, const std::string& text, const std::optional<std::string>& file);
json op_put_back(Omc& omc, const json& in);
json op_set_graphic(Omc& omc, const json& in);
json op_set_diagram(Omc& omc, const json& in);
json op_draw(const json& in);
json op_set_icon(Omc& omc, const json& in);
json op_generate(Omc& omc, const json& in, const Session& session);

// ── simulate.cpp: Simulate: build the model once, run it with its inputs and overrides, read its results and why a run failed, Cancel; the MultiBody shapes.

json op_cancel(Omc& omc, std::optional<std::stop_source> work);  // a simulation or an export, of state.hpp's stops
std::vector<std::string> libraries_dirs(Omc& omc);
json op_build_fresh(Omc& omc, const json& in);
json op_inputs(Omc& omc, const json& in);
json op_simulate(Omc& omc, const json& in, const Session& session);
json op_runs(const json& in, const Session& session);                  // the kept runs of every model (kept.hpp)
json op_run_result(Omc& omc, const json& in, const Session& session);  // what one of them answered, or some curves
json op_runs_remove(const json& in);                                   // some of them deleted, or brought back
json op_run_pin(const json& in);                                       // one pinned, or unpinned
bool omc_own(std::string_view name);       // a variable that OpenModelica made for itself ($cse9, $DER.x, …)
json run_failure(const std::string& log);  // a stopped run, from omc's log: its kind, time, words and place
// A value that sets a size, or is fixed for another reason when the model is built: the built model doesn't take it, so a
// run with it is of a class that extends the model with it (articula#636). `is`: as Modelica writes it; `own`: the
// model's.
struct Size {
  std::string is;
  json own;
};
using Sizes = std::map<std::string, Size>;  // by the parameter's name
// Which of the values `given` to a build the run goes without: [{name, value, why}], `why` in a few words. `init`: the
// build's <model>_init.xml, where names have `prefix`. A number that omc would read as another value is refused. With
// `sizes`, those that another build takes are put there, and aren't listed.
json untaken(Omc& omc, const std::string& model, const std::filesystem::path& init, const std::string& prefix,
             const json& given, Sizes* sizes = nullptr);
json taken(json given, const json& left);  // `given` without those
// `articula simulate` (main.cpp, articula#45): `model` run as a window that nobody has set up would run it, with what
// the model's own setup names (experiment, __OpenModelica_simulationFlags). What the page would be answered, and every
// row of it: the times, then the curves of answer["names"].
struct SetRun {
  json answer;
  Values values;
};
SetRun simulate_as_set(Omc& omc, const std::string& model);

// ── export.cpp: Export: a station served and stopped, Export as ▸ (transfer_export: station, linear, FMU, flat, equations, results), export --from-pst.

json op_export(Omc& omc, const json& in, const Session& session);
void leave_stations();  // as the server ends: a station that still runs keeps its files
json op_transfer(Omc& omc, const json& in, const Session& session);

// ── packages.cpp: Libraries through `paperboat package`: the Libraries panel, what a model uses, check and install, Make a package.

std::map<std::string, std::string> owned_libraries();
json op_packages(Omc& omc, const json& in);
json op_uses(Omc& omc, const json& in);
json op_package_check(const json& in);
json op_package_install(const json& in);
json op_package_install_state(const json& in);
json op_open_packages(const json& in);
json op_package_make(const json& in);
// What `uses(Buildings(version = "10.0.0"), Modelica)` names in a model file's text: each library, with its version, else ""
std::vector<std::pair<std::string, std::string>> uses_in(const std::string& text);
bool comes_with_omc(const std::string& library);  // the Standard Library and its parts
json op_package_install_made(const json& in);
json op_package_pack(const json& in);

// ── server.cpp: HTTP and WebSocket, and the articula/0 ops by name (ops(), handle()).

std::string wire(const json& message);
std::string status(OmcState state, const std::string& version, const std::string& mode, const std::string& error = "");
std::string as_utf8(std::string bytes);

}  // namespace articula

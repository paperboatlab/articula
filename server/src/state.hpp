// The server's state: what it keeps between messages, one of each per server, shared by its pages. Each part has its
// lock beside what the lock guards.

#pragma once

#include <atomic>
#include <filesystem>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <shared_mutex>
#include <string>
#include <utility>

#include "boards.hpp"
#include "kept.hpp"
#include "ops.hpp"
#include "runs.hpp"
#include "shared.hpp"
#include "stops.hpp"
#include "temp_dir.hpp"

namespace articula {

// One install in the background (it may build for minutes, and a connection answers one op at a time): `{job}`, then
// `package_install_state {job}` for its state, the CLI's latest line, and its words when it fails (`job`, not `id`: a
// message's own id is its reply's).
struct PackageJob {
  std::string package, version, state, line, error;
  int installed = -1;  // how many add-ons it put in, from its --json answer (a made package's install); -1: not said
};

// The last build of a model (articula#109): Re-simulate runs its executable again with -override, no compile.
struct Built {
  std::string result, prefix, signature, fingerprint;
  Sizes sizes;  // those it was built with
};

// A station that "serve" started: `paperboat run`, its log, and the folder of its export, which goes with it.
struct ServedStation {
  pid_t pid = 0;
  std::filesystem::path log;
  std::unique_ptr<TempDir> at;
};

struct ServerState {
  // Set as a shared hub's server starts (shared.hpp), before any thread, and only read from then on; none: the desktop.
  std::optional<Shared> shared;
  Runs runs;  // a shared hub's simulation
  Kept kept;  // the runs of the open folder or hub that ended
  Stops stops;
  Boards boards;
  // The workspace (plans/2026-11-26_11-05_one_file_workflow.md): a folder, a hub, or none (the Start page), switched
  // at runtime; omc's lease follows it (its project).
  struct {
    std::mutex mutex;
    Place place;
    // Held shared by a request while it reads or writes the open folder or hub, alone by one that may switch it: no
    // switch comes between the check of the page's and what the request does (server.cpp, handle).
    std::shared_mutex moving;
    // Each workspace opened (work_in): its MSL may be another version, so the icon cache asks again.
    std::atomic<unsigned> opened{0};
    std::mutex store_mutex;  // recent.json and settings.json: this server's writers; another app's in between is
                             // last-writer-wins
  } workspace;

  struct {
    // The example this server was started on (PAPERBOAT_EXAMPLE, paperboat#91): its id and the folder it opened.
    std::optional<ExampleAt> launched;
    std::mutex mutex;
    std::optional<Examples> known;  // `example list`'s answer, until a refresh
  } examples;

  struct {
    std::mutex jobs_mutex;
    std::map<int, PackageJob> jobs;
    int next_job = 1;
    // The folders this server's make wrote: Install it for me now and Save as .pbpkg… take only these, so the page
    // can install or pack nothing but what was just made from its own files.
    std::mutex made_mutex;
    std::set<std::filesystem::path> made;
  } packages;

  struct {
    std::mutex writing_mutex;
    std::filesystem::path writing;  // the result file of the run that goes, for how far it is; empty: none
    std::mutex built_mutex;
    std::map<std::string, Built> built;  // by model
    // Which version of a model its runs are of (Kept): a number for its flat text, by model, with the code it was made of.
    std::map<std::string, std::pair<std::string, std::string>> versions;
    std::mutex held_mutex;
    // What a run holds a model's inputs at (op_inputs), by model, with the code omc held as that was worked out.
    std::map<std::string, std::pair<std::string, json>> held;
    std::mutex shape_mutex;
    // The meshes of the runs' shapes (shape_files.cpp), each by its place here for as long as the server runs: a run is
    // shown long after it ended.
    std::vector<std::filesystem::path> shape_files;
  } simulate;

  struct {
    std::mutex mutex;
    std::map<int, ServedStation> stations;  // by port
  } served;

  // The text that save_typed wrote of each file while omc was held (#1064), for the run that holds it (op_simulate).
  struct {
    std::mutex mutex;
    std::map<std::filesystem::path, std::string> files;
  } typed;

  std::filesystem::path install;  // the app's folder this server serves (Paperboat's install of Articula), set at start
};

// This server's state.
ServerState& server_state();

}  // namespace articula

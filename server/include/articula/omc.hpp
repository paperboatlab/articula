#pragma once

// The OpenModelica compiler as a long-lived session: the `omc` runtime's session mode, leased from
// paperboatd (paperboat/docs/control.md) and spoken to in paperboat-runtime/0 (`eval` per expression).
// The workspace is the lease's project; host paths in an expression become the paths omc sees
// (/work/project, /work/out, /work/deps) and come back as host paths in its answer. One request in
// flight at a time; a request that times out or finds omc gone starts a new session (replaying the
// libraries and files it had loaded), and after 3 restarts in a row the bridge is `failed`.

#include <chrono>

#include <nlohmann/json.hpp>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <stop_token>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace articula {

struct OmcError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

/** omc answered, but its answer can't be read (empty, cut short, malformed): parse_value's error. The session it came
    from is suspect (an omc the OOM killer took, articula#237), so the server restarts it (Omc::restart). */
struct OmcAnswerError : OmcError {
  using OmcError::OmcError;
};

// Paperboat's runtime folder: paperboatd's socket is there, and those of `paperboat share`.
std::filesystem::path paperboat_runtime_dir();

enum class OmcState { Ready, Checking, Failed };
std::string_view name(OmcState state);  // "ready", "checking", "failed"

/** One of omc's messages, split into the level, the prose and the source span omc gave. */
struct OmcMessage {
  std::string level;  // error | warning | info
  std::string text;
  std::string file;
  int line = 0;
  int column = 0;
};
std::vector<OmcMessage> parse_messages(std::string_view raw);  // getErrorString()'s text, a message each
// "Class X not found in scope <TOP>.": what a lookup by name says of a class omc hasn't loaded (the page asks
// whether a package is loaded so); never about a model, whose lookups name its own scope
bool lookup_noise(const OmcMessage& message);
// omc looks for its package index each time it loads a library, and says as an error that it can't reach it: its
// container has no network, on purpose. Nobody asked for the index there (an install runs an omc of its own, `script`)
bool index_lookup(const OmcMessage& message);

// Modelica libraries are yours, in every workspace (the owner, 2026-12-06): paperboat's packages in its user scope, what
// `paperboat package add|list omc` installs and lists, so `paperboat addon list` and `package status` show them too.
// paperboat package <args…> ($PAPERBOAT_BIN, else paperboat on PATH): its exit code and what it said. Each word is a
// library's name, name@version or one of paperboat's own; anything else throws OmcError.
std::pair<int, std::string> paperboat_package(const std::vector<std::string>& args);
// The first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4; the owner's mockup
// articula-msl-offer-p8-b4e1): "install" when you have none, "replace" when a Modelica of yours is in the package's way
// (Articula 0.3.0 added 4.1.0 loose; paperboat package install --replace, paperboat#453), else "" (the package installed,
// indexes without it, an install that couldn't go in, or Not now or Keep mine answered before). What it adds is the
// install's dry run: each add-on but examples, by its kind's label, with the version it pins.
struct MslOffer {
  std::string offer;                                      // "", install or replace
  std::string package, version;                           // modelica-standard-library 4.0.0
  std::vector<std::pair<std::string, std::string>> adds;  // {"Modelica library", "Modelica 4.0.0+maint.om"}
  std::string yours;                                      // replace: your Modelica's version
};
MslOffer msl_offer();
// Not now or Keep mine (`answer`: not-now, keep-mine), kept in Paperboat's home (articula/msl-offer.txt): never asked
// again. Install and Replace are the install every install is (the server's package_install). Anything else throws OmcError.
void msl_decline(const std::string& answer);
// Not now or Keep mine was answered: no offer.
bool msl_declined();
// Your libraries: `paperboat package list omc --json`'s {name, version}s. Throws OmcError when it fails.
std::vector<std::pair<std::string, std::string>> user_libraries();

class Omc {
 public:
  struct Options {
    std::string runtime = "omc@1.27";           // the paperboatd runtime
    std::filesystem::path project = {};         // the workspace: mounted for omc, writable
    bool writable_project = true;               // false: read-only, an example opened in place: the lease
                                                // asks for `readonly` (paperboat#91), enforced by paperboatd
    std::chrono::milliseconds timeout{30'000};  // per request, unless it says its own (or kToItsEnd)
    int max_restarts = 3;                       // in a row, then failed
  };
  using StatusFn = std::function<void(OmcState, const std::string& version)>;
  using LogFn = std::function<void(const OmcMessage&)>;

  Omc();
  explicit Omc(Options options);
  ~Omc();
  Omc(const Omc&) = delete;
  Omc& operator=(const Omc&) = delete;

  /** Release omc now, without waiting for the destructor (SIGTERM/SIGINT). */
  void shutdown();
  /** Work in another folder (empty: none): the session ends, and the next call starts one on the new
      project, loading again the libraries the old one had (not its files: they aren't in the new one).
      `writable` false leases it `readonly` (an example, paperboat#91): paperboatd keeps omc, and what it runs,
      from writing into it on every backend (`:ro` in a container, Landlock natively); omc writes its work folder. */
  void set_project(const std::filesystem::path& project, bool writable = true);
  std::filesystem::path project() const;  // that folder
  /** End the call in flight (a long simulate): it fails with "cancelled", and the next call
      starts a new session. Safe from any thread; from `ending`, where it is to be one work's call. */
  void cancel();
  /** A run's processes in a container (a Mac's are in podman's VM, where Articula can't see them): paperboatd's
      runtime.cancel sends them SIGTERM, and the session, with what it loaded, stays. How many; -1 when it can't (no
      session in a container, or a paperboatd without runtime.cancel). Safe from any thread. */
  int cancel_run();
  /** The installed toolkits may have changed: where the boards' library made of them (rig.cpp) is another one now, a
      session that is up is given it in place of its own; the next one reads it as it starts. False: it is the same. */
  bool renew_boards();
  /** End the session: the next call starts a new one and loads again the libraries and files the old one had (as after
      a timeout). For an answer that couldn't be read (OmcAnswerError, articula#237). */
  void restart();

  // Evaluates one omc expression, e.g. `checkModel(M)`, and returns omc's answer as text
  // (`true`, `"…"`, `{…}`), without the trailing newline. Starts omc on first use. Throws
  // OmcError when omc can't start, or failed (OmcState::Failed). One that evaluates what it
  // reads throws Said when the loaded code would run or write something then, unless a person
  // asked for a run (guard.hpp).
  std::string call(std::string_view expr);
  std::string call(std::string_view expr, std::chrono::milliseconds timeout);
  // The time of a call that runs or builds a model: none of ours. It ends when it is done, when somebody stops it, or
  // when omc is gone, and is never run a second time by itself. A call with a time is asked again in a new session,
  // and the log says so.
  static constexpr std::chrono::milliseconds kToItsEnd = std::chrono::milliseconds::max();
  // Keeps omc for this thread while what it returns lives: no other request's call comes between two of its own.
  std::unique_lock<std::recursive_timed_mutex> alone();
  // The same when nobody's call holds it, else none, at once: for what a reader can do without.
  std::unique_lock<std::recursive_timed_mutex> if_free();

  // A piece of work that a person can stop: the calls this thread makes while it lives. Once `stop` is asked, none of
  // them is made any more, nor waits for its turn: OmcError "cancelled".
  class Work {
   public:
    explicit Work(std::stop_token stop);
    ~Work();
    Work(const Work&) = delete;
    Work& operator=(const Work&) = delete;

   private:
    std::stop_token before_;
  };
  // A call that takes back what a piece of work did (a class it made, an option it set), made as this goes: also when
  // the work was stopped, or failed. Not in a new session, which has none of it.
  class Undo {
   public:
    Undo(Omc& omc, std::string expr);
    ~Undo();
    Undo(const Undo&) = delete;
    Undo& operator=(const Undo&) = delete;

   private:
    Omc& omc_;
    std::string expr_;
  };
  // Where a Stop has ended this thread's call (a run), what that wrote can still be read: while this lives, its calls
  // are made all the same, and no Stop ends them. Not in a new session, as above.
  class Rest {
   public:
    Rest();
    ~Rest();
    Rest(const Rest&) = delete;
    Rest& operator=(const Rest&) = delete;

   private:
    bool before_;
  };
  // Runs `end`, which ends what omc is at, if that is a call of `work` (an empty one: of no work, or nothing at all).
  // No other call begins meanwhile. False: it isn't.
  bool ending(const std::stop_token& work, const std::function<void()>& end);

  // The code omc holds, where evaluating it takes the person's word (guard.hpp, allow.hpp).
  struct Held {
    bool held = false;           // evaluating is refused as things are
    std::string key;             // what allowing would allow; "" where there is nothing to allow or it can't be told
    std::filesystem::path file;  // where the code that runs or writes is; "" for a class with no file
    std::string cls;             // the class that holds it; "" where it can't be told
    int line = 0;                // and its line there, 0 where it can't be told
    bool changed = false;        // this folder's code was allowed before, and isn't as it was then
    bool unsaved = false;        // `file` changed outside while omc holds changes of it that nobody saved
    bool gone = false;           // and was deleted
    std::map<std::filesystem::path, std::string> files;  // what the key names (allow::Contents)
  };
  Held held_code();
  // Throws Said when the code omc holds would run or write something when evaluated, and wasn't allowed: what each call
  // that evaluates is asked first.
  void judge();
  // Allows the code as it is, if `key` still names it: false otherwise.
  bool allow_code(const std::string& key);
  // Allows the code as it is: a person asked to run it. In a shared hub it throws code-not-run instead while the code is
  // held back and somebody who may only edit has written into it: that takes allow_code(key).
  void allow_code();
  // In a shared hub, somebody who may only edit wrote into the folder's code: from here on what reads this computer's
  // files counts as what runs, for everybody, so that theirs is allowed by somebody who may run it first.
  void wrote_without_run();
  // The window writes what it holds of the file `of` (`write` does, there or elsewhere): none of it is unsaved after.
  // `held`: omc's own text goes into `of`, so omc holds what it says if it did before. False when `write` says that it
  // wrote nothing: all is as it was.
  bool saves(const std::filesystem::path& of, bool held, const std::function<bool()>& write);
  // The window made omc hold something else of `file` than it says, by a call that names no class: a text loaded.
  void holds_unsaved(const std::filesystem::path& file);
  // An edit a window made of the class `cls`, as the page asked for it: one of its calls, or what put_back was given.
  // Null: a change that can't be made again in a text.
  struct Edit {
    std::string cls;
    nlohmann::json call;
  };
  // Those omc took of the classes in `file` since it was read or saved, in order, from every window, and the text it held
  // then: empty where that isn't known.
  struct Edits {
    std::string text;
    std::vector<Edit> made;
  };
  void made(const std::filesystem::path& file, Edit edit);
  Edits edits(const std::filesystem::path& file);
  // An undo has left the class `cls` of `file` with the edits `made` and no other.
  void left(const std::filesystem::path& file, const std::string& cls, const std::vector<Edit>& made);
  // `file` holds by now `text` over `was`, which says what omc's classes of it do but for the edits made after the first
  // `made`: it was written without omc's turn, while omc read the model again (#597).
  void wrote_prepared(const std::filesystem::path& file, const std::string& was, const std::string& text,
                      std::size_t made);
  // The edits made of `file` are taken back, every one: omc holds nothing of it that its file didn't say.
  void took_back(const std::filesystem::path& file);
  // Whether `file`, which omc read, holds something else by now or is gone.
  bool changed_outside(const std::filesystem::path& file);
  // Reads again each file omc read that holds something else by now, and lets go of one that is gone, but for what omc
  // holds unsaved (a shared hub, before each job: the live text writes files omc knows nothing of).
  void read_again();
  // The files omc read that hold something else by now than it has of them, but for what it holds unsaved: after
  // read_again(), those it couldn't read.
  std::vector<std::filesystem::path> stale_files();
  // Reads the package whose outermost package.mo is `package` again, unless omc holds something of it unsaved.
  void read_package_again(const std::filesystem::path& package);
  // Asked before the window moves or deletes files, and told after: what it took away itself isn't kept unsaved.
  std::vector<std::filesystem::path> read_files();
  void took_away(const std::vector<std::filesystem::path>& before);
  // Asked before the window writes in the folder: something where what is there may be evaluated (none of it runs or
  // writes, or it was allowed). carry(), once it has written, keeps it so. `all`: what each file holds is taken too, for
  // a write that takes long.
  struct Before {
    std::filesystem::path project;
    std::map<std::filesystem::path, std::string> files;
    bool allowed = false;  // some of the folder's code runs or writes, and it was allowed
  };
  std::optional<Before> may_carry(bool all = false);
  // `only`: what a long write wrote, from the project's root; nothing is kept where anything else differs.
  void carry(const Before& before, const std::filesystem::path& only = {});

  // `getErrorString()` unquoted: what omc said about the calls since the last one. Drains omc's
  // buffer, so it is also what the log callback hears.
  std::string errors();

  // Drains omc's messages and returns them split by level and source. The same list is kept for
  // `last_messages()` and read by `getErrorString()` clients.
  std::vector<OmcMessage> messages();
  // The messages from the last drain, without asking omc again.
  std::vector<OmcMessage> last_messages() const;
  // The top-level classes omc held when it was last asked for them (`getClassNames()`, which each page's Library asks as
  // it opens and as something is loaded). Never waits for omc.
  std::set<std::string> last_classes() const;
  // `getErrorString()` as the last drain saw it; clears the cache (a client's read).
  std::string take_errors();
  // Forgets the last drain, so a new operation starts with a clean read.
  void clear_messages();

  OmcState state() const;
  std::string version() const;  // "OpenModelica 1.27…" once started, else ""
  bool up() const;              // a session runs: none before the first call, nor after a Stop that ended it
  // Why omc failed (OmcState::Failed), in paperboatd's words: "paperboatd: no backend can run omc@…"; else "".
  std::string error() const;
  // Called (from the calling thread) on every state change.
  void on_status(StatusFn fn);
  // Called for each drained message, in order, so a server can stream omc's log.
  void on_log(LogFn fn);
  // Called with a paperboatd that answers, before anything is asked of it: what wants to hear an acquire's own events
  // (the engine's start, which paperboatd says once, to who has subscribed) subscribes first. Set before the first call.
  void on_daemon(std::function<void()> fn);

  // The folder omc runs in, as the host sees it (the lease's work folder: builds, results, dumps).
  std::string workdir() const;
  // Runs a .mos script in a short omc of its own (an exec lease on the same project and package volume; `user`: on
  // yours, every workspace's, and no project), with the network for that step when asked: {exit code, its output}.
  std::pair<int, std::string> script(const std::string& mos, bool network, std::chrono::milliseconds timeout,
                                     bool user = false);
  // A host path as omc sees it (/work/out/… in a container; the same path natively).
  std::string omc_path(const std::string& host) const;
  /** omc's paths in text it wrote itself (a run's log file), as the host's: what its answers get. */
  std::string host_path(const std::string& omc) const;
  // Whether `cls` is a class of an installed library that runs or writes something when it is called; for a guest who may
  // not run code, one that reads this computer's files too.
  bool library_acts(const std::string& cls);
  // The installed libraries' folders, where omc looks for them.
  std::vector<std::filesystem::path> libraries();

  // Where omc runs: the lease's backend, "podman", "docker" or "native".
  std::string mode() const;

 private:
  // held_code, its `file` and `cls` only when `where`
  Held look(bool where);
  // throws Said when `expr` calls a class, which would run it
  void refuse_class_call(std::string_view expr);
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

// What of `expr` may not come from a Studio client over articula/0: nothing when it is one call to a function on the
// allow-list, whose nested calls are allow-listed too or are annotation
// records (capitalised: Placement(…), Line(…)) or their `transformation`s. No `:=`, and a `;` only between the rows
// of a matrix, [0, 1; -2, -3]. Else the name of the call that is kept out, "" when it isn't one call that can be read.
// In a value of the model, `$Code(…)`, no command of omc's: a call there is of a function of Modelica's own, or of one
// that `function` answers true to (none: it knows no function of that name). A capitalised name it doesn't know may be a
// record's, or a component's with its own values.
using IsFunction = std::function<std::optional<bool>(const std::string& name)>;
std::optional<std::string> refused_call(std::string_view expr, const IsFunction& function = {});
bool allowed(std::string_view expr);
const std::vector<std::string>& allowed_calls();

// omc's answers, parsed: `{a, "b", {c}}` → a list of atoms and lists. Strings keep their
// unescaped text; other atoms their spelling (`true`, `1.5`, `Modelica.Blocks`).
struct OmValue {
  bool is_list = false;
  bool is_string = false;
  std::string atom;
  std::vector<OmValue> items;

  const OmValue& operator[](std::size_t i) const { return items.at(i); }
  std::size_t size() const { return items.size(); }
};
OmValue parse_value(std::string_view text);  // throws OmcAnswerError on malformed text
std::string quote(std::string_view text);    // a Modelica string literal

// The outermost package.mo at or above `file`'s folder, "" when it is in no package.
std::filesystem::path package_of(const std::filesystem::path& file);

// A class inside a package needs its package loaded first: omc's loadFile on a file with
// `within Pkg.Sub` fails when Pkg is not there. Loads the outermost package.mo above `file` (once per
// process unless `force`); a file outside any package loads nothing. Throws OmcError.
void load_packages(Omc& omc, const std::filesystem::path& file, bool force = false);
// load_packages, then `file` itself (reloading the package once if omc restarted). Throws OmcError.
void load_class_file(Omc& omc, const std::filesystem::path& file);
// Loads the classes that came into the open folder's packages after omc read them, and those that its loaded files name
// and omc doesn't hold, each from the file of the folder that declares it, and those that these name in turn. Of two
// files that declare one, the one beside the file that names it is meant, or neither. No other file is loaded, one that omc can't read is left out, and nothing outside the folder is
// looked at, a link's target neither. The files it loaded.
// `also`: a name about to be written in the file `in`, which counts as one there.
std::vector<std::filesystem::path> load_named(Omc& omc, const std::filesystem::path& in = {},
                                              const std::string& also = {});
// Before a run of `model`, after read_again(): throws where a file of the folder that the run reads can't be read as it
// is now, with what omc says of it. omc still holds what the file held before, which is not what anybody sees.
void refuse_unread(Omc& omc, const std::string& model);
// The class `file` defines among the loaded user classes (`Pkg.Sub.B` too), or "" when none does.
std::string class_in_file(Omc& omc, const std::filesystem::path& file);

// Package changes (paperboat#258): paperboatd passes on `packages.changed` after every install, update or remove,
// wherever it was made. The kinds Articula uses: PAPERBOAT_USES (`paperboat app open` sets it from apps.toml), else
// "modelica-library".
std::vector<std::string> used_kinds();
// What a `packages.changed` changed of `kinds` (paperboat's eventForApp rule), else nothing: {added: [{name, version}],
// removed: [...], package: {name, version, was} or null, from}. A refusal (packages.failed) changed nothing.
std::optional<nlohmann::json> package_change(const nlohmann::json& event, const std::vector<std::string>& kinds);

// An event of the engine the page says in words (Podman starting, failed, its machine missing or made, a failed pull, a
// runtime run emulated, packages native only, a lease that runs natively: paperboat#663), else nothing. As paperboatd
// sent it: the page's kit (`useEngineNotices`) reads it. A `runtime.started` passes only with a `why_native` or
// `emulated`, as every other is no news.
std::optional<nlohmann::json> engine_event(const nlohmann::json& event);

// While it lives, follows a running paperboatd's events (never starts one: the CLI tells only a running one) and passes
// each change of the kinds Articula uses to `on_change`, each engine event to `on_engine`, and a paperboatd's connection
// closing to `on_gone`, on its own thread. No paperboatd yet: it looks again every few seconds. `on_packages`: after a
// change of what is installed, of any kind, and after changes that it may have missed.
class PackageWatch {
 public:
  explicit PackageWatch(std::function<void(const nlohmann::json& change)> on_change,
                        std::function<void(const nlohmann::json& event)> on_engine = {},
                        std::function<void()> on_gone = {}, std::function<void()> on_packages = {});
  ~PackageWatch();
  PackageWatch(const PackageWatch&) = delete;
  PackageWatch& operator=(const PackageWatch&) = delete;

  // A call that returns once the paperboatd answering now has taken the subscription, the watch looking at once if it
  // was waiting to; at the latest after `within`. It may outlive the watch: then it returns at once.
  std::function<void()> subscriber(std::chrono::milliseconds within) const;

 private:
  struct Link;
  std::shared_ptr<Link> link_;
  std::jthread thread_;
};

}  // namespace articula

namespace paperboat::modelica {
using namespace articula;
}

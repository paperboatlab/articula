// The runs of the open folder's or hub's models, as they ended: the newest `kRuns` of each model, for every page, until
// another folder is opened or the server ends. In memory is a run's row in the list alone. All else of it is its results
// file (run_file.hpp) among the service's kept runs: never in the folder, which a shared hub's guests read, nor in /tmp,
// which is often memory. It is written behind the run's answer, so only the window that ran it has the curves until then.
// The runs a person pinned stay with the folder (pins.hpp): they are never cleared, and one of another day is copied
// among the kept runs once it is read.

#pragma once

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <exception>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <stop_token>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "articula/server.hpp"
#include "columns.hpp"
#include "pins.hpp"
#include "run_file.hpp"

namespace articula {

// The app under which this server keeps its runs' results files: a share's is `articula-<the share's name>`, which
// `paperboat share` removes when it ends; a desktop's `articula-<computer>-<pid>`, which a later server removes when
// this one was killed.
std::string run_spool();

class Kept {
 public:
  static constexpr std::size_t kRuns = 20;
  static constexpr std::uintmax_t kBytes = std::uintmax_t{2} << 30;

  // `most`: the bytes on disk of all the runs together. The oldest go for a new one, which stays whatever its size.
  // `undo`: how long a deleted run waits its turn, to be brought back, before it is the first that goes. `room`: the
  // bytes that the disk of a folder still takes, as a test has them; else the disk is asked.
  using Room = std::function<std::optional<std::uintmax_t>(const std::filesystem::path&)>;
  explicit Kept(std::uintmax_t most = kBytes, std::chrono::milliseconds undo = std::chrono::minutes(1), Room room = {})
      : most_(most), undo_(undo), room_(std::move(room)) {}
  ~Kept() { clear(); }
  Kept(const Kept&) = delete;
  Kept& operator=(const Kept&) = delete;

  // A model's runs go by its file, as another one may have a model of its name; by its name while it has none. `of`,
  // here and below, is the one or the other. Tells every page that a model's changed: the server sets it before a page
  // is there.
  std::function<void(const std::string& of)> changed;
  // `write` makes a run's results file (run_file.hpp) and returns its folder, or none when `cancelled`, which it asks on
  // the way. It is called behind the run's answer, for one run at a time. `read` answers the time and the columns `ids`
  // of such a file, a block of rows at a time: column 0 the time and column i that of ids[i - 1]. Once `stop` is asked
  // for, the blocks throw, also where one is waited for. Both are set before a page is there, as `changed` is; a run has
  // no file without `write`.
  using Write = std::function<std::optional<std::filesystem::path>(
      const std::string& group, const RunFile& run, const Values& values, const std::function<bool()>& cancelled)>;
  Write write;
  using Read = std::function<Blocks(const std::filesystem::path& file, const std::vector<std::string>& ids,
                                    const std::stop_token& stop)>;
  Read read;
  // Waits until no run is waiting for its results file, and no pinned one for its file to be changed, as a test does.
  void written();

  struct About {
    std::string model, file = {};
    Person who = {};  // in a shared hub
    double start = 0, stop = 0;
    std::int64_t at = 0, ms = 0;  // when it began, since 1970, and how long it took
    std::string setup = {};       // all it was asked with but the parameters, only compared
    bool unchanged = false;       // the built model again, with a value that omc didn't take (articula#633)
    // of its parameters, those that a person set for this run alone; the others are the setup's
    std::vector<std::string> hand = {};
  };

  // What a run says as it begins: which folder is open, as a number, and how many files were renamed or moved in it.
  struct Began {
    int folder = 0;
    std::size_t moves = 0;
  };
  Began began() const;
  // A file was renamed or moved, and its runs with it: those that are on their way too. `model`: its name by now.
  void moved(const std::string& from, const std::string& to, const std::string& model);
  // Keeps a run that `began`, with what `simulate` answers of it, under the next number of its model. Its row
  // of the list; null when another folder was opened meanwhile. One that is `unchanged` and like the last of its model
  // is that one over again: its row, and none is added. `values`: its curves, when the `result` holds none itself; they
  // are read until its file is written. `facts`: what that file holds beside.
  nlohmann::json add(const Began& began, About about, const nlohmann::json& result, const Values* values = nullptr,
                     RunFacts facts = {});
  // The runs of a model, the oldest first, as the page of `person` hears them, and the number that its next one gets:
  // {file, model?, runs: [{run, at, ms, start, stop, rows, over, values?, hand?, pinned?, version?,
  // failure?: {kind, time?}, results?: {root, path}, writing?, unwritten?, who?, mine?}], next},
  // with `of` as the `file`; no `model` without a run. `values`: what the model's own parameters had in it, by name.
  // Two of one `version` ran the same model.
  nlohmann::json list(const std::string& of, const Person& person) const;
  // The same of every model that ran, one after the other.
  nlohmann::json lists(const Person& person) const;
  // What `simulate` answered of a run, with its row as `kept`, and of its curves those alone that its 3D view draws
  // from. With `vars`: only `t` and the `series` of those, and of their rows only what a small picture shows, `points`
  // across. A name the run lacks is left out. `about`: all of its `names`, its `parameters` and the `units` with those.
  // Without `points`, a long run has 10,001 rows and says its `rows`.
  // `wait`: for one whose results file is being written, else it throws run-writing. Throws run-gone, and run-unwritten
  // of one that has no file.
  nlohmann::json result(const std::string& of, int run, const Person& person, const nlohmann::json& vars = nullptr,
                        int points = 0, bool about = false, bool wait = true);
  // A run's time and the curves of those of its names that `wanted` says, as they come from its results file: nothing of
  // them is kept on the way. Waits as `result` does with `wait`; a `stop` that is asked for ends the reading, which throws.
  struct Table {
    std::vector<std::string> names;  // "time" first, then as the blocks have their columns
    std::vector<std::string> units;  // of each of `names`; "" for one the run says none of
    std::size_t rows = 0;
    Blocks next;
  };
  Table table(const std::string& of, int run, const std::function<bool(const std::string&)>& wanted,
              const std::stop_token& stop = {});
  // Deletes some of a model's runs, or brings those back that were; a deleted one doesn't count among the newest
  // `kRuns`, and once its minute is over it goes with the next that is kept or deleted. A pinned one leaves the folder
  // as the two files it is, and comes back as those; when they can't go back it isn't pinned: not-pinned. Returns the
  // pinned ones whose results file was gone and whose numbers weren't here either: there is nothing to bring back.
  // Brought back, one that made room meanwhile: run-gone.
  std::vector<int> remove(const std::string& of, const std::vector<int>& runs, bool back = false);
  // Pins a run, which writes it into the folder, or unpins it: it is one of the others again.
  void pin(const std::string& of, int run, bool on);
  // Another folder is opened: none of the last one's is kept, and those pinned in this one are there.
  // `root`: the folder, as the page names its files. `may_write`: those of the form before are made one file each.
  void open(const Pins& pins, const std::filesystem::path& root, bool may_write = true);
  // No folder is open any more, or the server ends: none is kept.
  void clear();
  // The server is told to end: no results file is written from now on, and what waits for one is let go, run-gone.
  void end();

 private:
  struct Run {
    int n = 0;
    About about = {};
    std::size_t rows = 0;
    nlohmann::json over = {};     // the parameters it had otherwise than the model
    nlohmann::json values = {};   // what the model's own parameters had, by name
    std::string version = {};     // which version of the model it is of
    nlohmann::json failure = {};  // null: it ran to its end
    // its results file among the kept runs: a folder once written, or a pinned one's copy once read
    std::filesystem::path results = {};
    std::uintmax_t bytes = 0;    // of `results`, or about what it will take while it is being written
    bool writing = false;        // its results file is still to be written
    std::string unwritten = {};  // why it has none
    std::uint64_t order = 0;     // among all models' runs
    bool gone = false;           // deleted, and still here to bring back
    std::chrono::steady_clock::time_point deleted = {};
    std::filesystem::path pin =
        {};                    // where the folder has it, when pinned: `results` can then be empty until it is read
    nlohmann::json more = {};  // of a pinned one, what its file says beside the curves
    bool busy = false;         // being pinned, unpinned or put back: it makes no room meanwhile
    bool held = false;         // unpinned without `results`: its two files wait at taken(), and are read there
    std::filesystem::path was = {};  // where the folder had it, while what it had there waits at taken()
  };
  static nlohmann::json row(const Run& run, const Person& person);
  // A run's results file, what it holds and its row of the list; one of another day is copied first. Throws as `result`
  // does.
  struct Opened {
    std::filesystem::path file;
    Stored stored;
    nlohmann::json row;
  };
  Opened opened(const std::string& of, int run, const Person& person, bool wait);
  // The time and the curves of those of its names that `wanted` says: column 0 the time and column i that of names[i - 1],
  // of which only the wanted ones are to be read.
  Values curves(const Opened& run, const std::function<bool(const std::string&)>& wanted);
  std::filesystem::path scratch();  // a path of its own, for what is read
  // Waits until no results file of the run is to be written. Throws run-gone when the server ends meanwhile.
  void await(const std::string& of, int run);
  nlohmann::json listed(const std::string& of, const Person& person) const;
  Run* find(const std::string& of, int run);
  Run* numbered(std::uint64_t order);  // among all models' runs
  struct Waiting {
    int folder = 0;
    std::uint64_t order = 0;
    std::string group = {};
    RunFile run = {};
    Values values = {};
    // of a pinned one, instead: its file is made one of the form before, or says where its model is now
    enum class Pinned { no, convert, follow } pinned = Pinned::no;
  };
  void write_behind(const std::stop_token& stop);
  void tend(const Waiting& job);
  void start_writer();  // with mutex_ held
  static void forget_results(const std::filesystem::path& folder);
  void drop(std::vector<Run>& runs, std::size_t at);
  // The run whose file goes first, but for that of `order`: a copy of what the folder has, then one deleted a while
  // ago, then the oldest; `copies`: of the first kind alone. Null: none can go.
  const Run* first_to_go(std::uint64_t order, bool copies = false) const;
  void let_go(const Run& run, std::set<std::string>& told);
  std::set<std::string> make_room(std::uint64_t order, bool copies = false);
  std::optional<std::uintmax_t> room() const;  // on the disk of the runs' files; none: it can't be told
  void take_out(const std::string& of, const std::vector<int>& runs, std::vector<int>& lost);
  std::exception_ptr put_back(const std::string& of, int run);
  std::exception_ptr give_back(const std::string& of, int run);
  void forget_copies(const Run& run);
  void sweep();
  bool bring(const std::string& of, int run);
  void set_pin(const std::string& of, int run, bool on);
  void forget();
  std::string in_folder(const std::string& file) const;
  std::string file_there(const nlohmann::json& about) const;
  std::filesystem::path place();
  std::filesystem::path taken(const Run& run);  // where a deleted pinned run's two files wait, but for their endings

  const std::uintmax_t most_;
  const std::chrono::milliseconds undo_;
  const Room room_;
  mutable std::mutex mutex_;
  std::mutex pinning_, bringing_;  // one at a time; taken before mutex_, pinning_ first
  std::optional<Pins> pins_;       // of the open folder, when it can have some
  std::filesystem::path root_;     // that folder
  int folder_ = 1;
  struct Move {
    std::string from, to, model;
  };
  std::vector<Move> moves_;  // of files in it
  std::uint64_t made_ = 0;
  std::map<std::string, std::vector<Run>> runs_;  // by the model's file, else its name
  std::map<std::string, int> last_;               // each model's last number: one is never given twice
  std::uintmax_t bytes_ = 0;
  std::filesystem::path place_;   // made with the first run
  std::deque<Waiting> waiting_;   // for their results files, and to be made one file
  bool writing_ = false;          // one is being written
  std::set<std::string> logged_;  // what the log has said of runs without one, the writer's alone
  std::atomic<std::uint64_t> scratches_{0};
  std::condition_variable_any work_;
  std::jthread writer_;  // started with the first; the last member, so it ends before what it reads goes
};

}  // namespace articula

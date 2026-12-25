// The runs of the open folder's or hub's models, as they ended: the newest `kRuns` of each model, for every page, until
// another folder is opened or the server ends. In memory is a run's row in the list alone. Its curves, its parameters and
// what omc said are in a file of its own in Paperboat's cache, cache/articula/runs/<computer>-<pid>: never in the folder,
// which a shared hub's guests read, nor in /tmp, which is often memory.

#pragma once

#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "articula/server.hpp"

namespace articula {

class Kept {
 public:
  static constexpr std::size_t kRuns = 20;
  static constexpr std::uintmax_t kBytes = std::uintmax_t{2} << 30;

  // `most`: the bytes on disk of all the runs together. The oldest go for a new one, which stays whatever its size.
  explicit Kept(std::uintmax_t most = kBytes) : most_(most) {}
  ~Kept() { clear(); }
  Kept(const Kept&) = delete;
  Kept& operator=(const Kept&) = delete;

  // A model's runs go by its file, as another one may have a model of its name; by its name while it has none. `of`,
  // here and below, is the one or the other. Tells every page that a model's changed: the server sets it before a page
  // is there.
  std::function<void(const std::string& of)> changed;

  struct About {
    std::string model, file = {};
    Person who = {};  // in a shared hub
    double start = 0, stop = 0;
    std::int64_t at = 0, ms = 0;  // when it began, since 1970, and how long it took
    std::string setup = {};       // all it was asked with but the parameters, only compared
    bool unchanged = false;       // the built model again, with a value that omc didn't take (articula#633)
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
  // is that one over again: its row, and none is added.
  nlohmann::json add(const Began& began, About about, const nlohmann::json& result);
  // The runs of a model, the oldest first, as the page of `person` hears them, and the number that its next one gets:
  // {file, model?, runs: [{run, at, ms, start, stop, rows, over, version?, failure?: {kind, time?}, who?, mine?}], next},
  // with `of` as the `file`; no `model` without a run. Two of one `version` ran the same model.
  nlohmann::json list(const std::string& of, const Person& person) const;
  // The same of every model that ran, one after the other.
  nlohmann::json lists(const Person& person) const;
  // What `simulate` answered of a run, with its row as `kept`; only `t` and the `series` of `vars` when those are named,
  // and of their rows only what a small picture shows, `points` across. A name the run lacks is left out. `about`: all of
  // its `names`, its `parameters` and the `units` with those. Throws run-gone.
  nlohmann::json result(const std::string& of, int run, const Person& person, const nlohmann::json& vars = nullptr,
                        int points = 0, bool about = false) const;
  // Deletes some of a model's runs, or brings those back that were: a deleted one is the first to make room.
  void remove(const std::string& of, const std::vector<int>& runs, bool back = false);
  // Another folder is opened, or the server ends: none is kept.
  void clear();

 private:
  struct Run {
    int n = 0;
    About about = {};
    std::size_t rows = 0;
    nlohmann::json over = {};     // the parameters it had otherwise than the model
    std::string version = {};     // which version of the model it is of
    nlohmann::json failure = {};  // null: it ran to its end
    std::filesystem::path file = {};
    std::uintmax_t bytes = 0;
    std::uint64_t order = 0;  // among all models' runs
    bool gone = false;        // deleted, and still here to bring back
    // whether it makes room before `other`
    bool goes_before(const Run& other) const { return gone != other.gone ? gone : order < other.order; }
  };
  static nlohmann::json row(const Run& run, const Person& person);
  nlohmann::json listed(const std::string& of, const Person& person) const;
  void drop(std::vector<Run>& runs, std::size_t at);
  std::filesystem::path place();

  const std::uintmax_t most_;
  mutable std::mutex mutex_;
  int folder_ = 1;
  struct Move {
    std::string from, to, model;
  };
  std::vector<Move> moves_;  // of files in it
  std::uint64_t made_ = 0;
  std::map<std::string, std::vector<Run>> runs_;  // by the model's file, else its name
  std::map<std::string, int> last_;               // each model's last number: one is never given twice
  std::uintmax_t bytes_ = 0;
  std::filesystem::path place_;  // made with the first run
};

}  // namespace articula

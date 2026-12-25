// The simulation of a shared hub (shared.hpp): one at a time, and seen by everyone. Each page hears
// `{"op":"run","run":{…}}` as a run starts, as its stage changes and as it ends; a page that comes meanwhile hears it
// as it connects. The desktop has none.

#pragma once

#include <chrono>
#include <functional>
#include <mutex>
#include <optional>
#include <string>

#include <nlohmann/json.hpp>

#include "articula/server.hpp"

namespace articula {

class Runs {
 public:
  // Tells every page how the run is now. The server sets it before a page is there.
  std::function<void()> changed;

  // A run of `model` to the time `stop` begins: its number. Throws run-busy while one goes. `file`: the one the model is
  // in, as another file may hold one of its name.
  int begin(const Person& who, const std::string& model, double stop, const std::string& file = {});
  // What run `n` is at: "compiling", "simulating". Nothing once it ended.
  void stage(int n, const std::string& stage);
  // How run `n` ended: "done" with what it answers, "failed" with why, or "cancelled".
  void end(int n, const std::string& how, nlohmann::json result = nullptr, const std::string& error = {});
  // Whether `who` stops the run that goes: their own, or the one they name, having been asked whether to stop it.
  bool stop(const Person& who, std::optional<int> named);
  // The run as the page of `person` hears it: the one that goes, or how the last one ended; none before the first.
  std::optional<nlohmann::json> message(const Person& person) const;
  bool going() const;
  // What run `n` answered, for a page that watched it; only the last one's is kept.
  nlohmann::json result(int n) const;

 private:
  struct Run {
    int n = 0;
    std::string model, file;
    double stop = 0;
    Person who;
    std::string stage, error;
    std::optional<Person> stopped_by;  // another than who runs it
    std::chrono::steady_clock::time_point since;
    bool ended = false;
  };
  void tell() const;

  mutable std::mutex mutex_;
  Run run_;  // n 0: none yet
  nlohmann::json result_;
  int result_of_ = 0;
};

}  // namespace articula

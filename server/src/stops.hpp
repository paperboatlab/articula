// What a person can stop while it goes: a simulation or an export. Each has a stop of its own, which ends the calls it
// makes to omc (Omc::Work) and the programs it started, and nothing of anybody else's.

#pragma once

#include <atomic>
#include <deque>
#include <list>
#include <mutex>
#include <optional>
#include <stop_token>
#include <string>
#include <utility>
#include <vector>

#include "articula/omc.hpp"
#include "articula/server.hpp"

namespace articula {

class Stops {
 public:
  // One that goes, for as long as this lives, on the thread that made it. It has the name its page gave it (`job`), to
  // be stopped by: a simulation's page may give none.
  class Going {
   public:
    Going(Stops& all, const Person& who, std::optional<std::string> job, bool exports);
    ~Going();
    Going(const Going&) = delete;
    Going& operator=(const Going&) = delete;
    std::stop_token token() const { return stop_.get_token(); }
    std::stop_source stop() const { return stop_; }
    bool stopped() const { return stop_.stop_requested(); }
    // It is over, and what it wrote is read whole: no person's Stop changes it from here on (Stops::stop), the end of
    // the server or of its page still does. Whether a Stop came before.
    bool over();
    bool is_over() const { return over_; }  // asked by the thread that says how the run goes

   private:
    Stops& all_;
    std::stop_source stop_;
    std::atomic<bool> over_ = false;
    Omc::Work work_;
  };

  // Whether a run or an export goes, or waits for its turn.
  bool any() const;
  // The simulation that goes, the first of them; none while none does.
  std::optional<std::stop_source> run() const;
  // The export or simulation that `who` named `job`. One that hasn't begun yet (its page still waits for another
  // answer) is stopped as it begins.
  std::optional<std::stop_source> job(const Person& who, const std::string& job);
  // A person's Stop of the one that goes: false, and nothing is stopped, where it is over.
  bool stop(std::stop_source work);
  // The server ends: all that goes, to be stopped. What begins after this is stopped as it begins.
  std::vector<std::stop_source> end();

 private:
  struct One {
    std::string who;
    std::optional<std::string> job;
    std::stop_source stop;
    bool exports = false;
    bool over = false;
  };
  mutable std::mutex mutex_;
  bool ended_ = false;
  std::list<One> going_;
  std::deque<std::pair<std::string, std::string>> early_;  // who and job, stopped before they began: the last few
};

}  // namespace articula

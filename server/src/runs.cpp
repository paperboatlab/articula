#include "runs.hpp"

#include <utility>

#include "articula/said.hpp"

namespace articula {

using nlohmann::json;

namespace {

json shown(const Person& person) { return {{"name", person.name}, {"color", person.color}}; }

}  // namespace

int Runs::begin(const Person& who, const std::string& model, double stop, const std::string& file) {
  int n = 0;
  {
    std::lock_guard lock(mutex_);
    if (run_.n && !run_.ended) throw say("articula.msg.run-busy", {{"who", run_.who.name}, {"model", run_.model}});
    n = run_.n + 1;
    run_ = {n, model, file, stop, who, "starting", {}, {}, {}, std::chrono::steady_clock::now(), false};
  }
  tell();
  return n;
}

void Runs::stage(int n, const std::string& stage, std::optional<double> time) {
  {
    std::lock_guard lock(mutex_);
    if (run_.n != n || run_.ended || (run_.stage == stage && run_.time == time)) return;
    run_.stage = stage;
    run_.time = time;
  }
  tell();
}

void Runs::end(int n, const std::string& how, const std::string& error) {
  {
    std::lock_guard lock(mutex_);
    if (run_.n != n || run_.ended) return;
    run_.ended = true;
    run_.stage = how;
    run_.error = error;
  }
  tell();
}

bool Runs::stop(const Person& who, std::optional<int> named) {
  std::lock_guard lock(mutex_);
  if (!run_.n || run_.ended) return false;
  const bool own = run_.who.id == who.id;
  if (named ? *named != run_.n : !own) return false;
  if (!own) run_.stopped_by = who;
  return true;
}

std::optional<json> Runs::message(const Person& person) const {
  std::lock_guard lock(mutex_);
  if (!run_.n) return std::nullopt;
  json run{{"n", run_.n},         {"model", run_.model},    {"stop", run_.stop},
           {"stage", run_.stage}, {"who", shown(run_.who)}, {"mine", run_.who.id == person.id}};
  if (!run_.ended)
    run["seconds"] = std::chrono::duration<double>(std::chrono::steady_clock::now() - run_.since).count();
  if (!run_.ended && run_.time) run["time"] = *run_.time;
  if (!run_.file.empty()) run["file"] = run_.file;
  if (!run_.error.empty()) run["error"] = run_.error;
  if (run_.stage == "cancelled" && run_.stopped_by) run["stoppedBy"] = shown(*run_.stopped_by);
  return json{{"op", "run"}, {"run", std::move(run)}};
}

bool Runs::going() const {
  std::lock_guard lock(mutex_);
  return run_.n && !run_.ended;
}

void Runs::tell() const {
  if (changed) changed();  // with no lock of ours held: it asks for each page's message
}

}  // namespace articula

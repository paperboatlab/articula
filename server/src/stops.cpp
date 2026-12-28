#include "stops.hpp"

#include <algorithm>

namespace articula {

Stops::Going::Going(Stops& all, const Person& who, std::optional<std::string> job, bool exports)
    : all_(all), work_(stop_.get_token()) {
  std::lock_guard lock(all_.mutex_);
  if (job)
    if (const auto at = std::ranges::find(all_.early_, std::pair(who.id, *job)); at != all_.early_.end()) {
      all_.early_.erase(at);
      stop_.request_stop();
    }
  if (all_.ended_) stop_.request_stop();
  all_.going_.push_back({who.id, std::move(job), stop_, exports});
}

bool Stops::Going::over() {
  std::lock_guard lock(all_.mutex_);
  over_ = true;
  for (One& one : all_.going_)
    if (one.stop == stop_) one.over = true;
  return stop_.stop_requested();
}

Stops::Going::~Going() {
  std::lock_guard lock(all_.mutex_);
  std::erase_if(all_.going_, [&](const One& one) { return one.stop == stop_; });
}

bool Stops::any() const {
  std::lock_guard lock(mutex_);
  return !going_.empty();
}

std::optional<std::stop_source> Stops::run() const {
  std::lock_guard lock(mutex_);
  const auto at = std::ranges::find_if(going_, [](const One& one) { return !one.exports; });
  return at == going_.end() ? std::nullopt : std::optional(at->stop);
}

std::optional<std::stop_source> Stops::job(const Person& who, const std::string& job) {
  std::lock_guard lock(mutex_);
  const auto at = std::ranges::find_if(going_, [&](const One& one) { return one.who == who.id && one.job == job; });
  if (at != going_.end()) return at->stop;
  early_.emplace_back(who.id, job);
  if (early_.size() > 32) early_.pop_front();
  return std::nullopt;
}

bool Stops::stop(std::stop_source work) {
  std::lock_guard lock(mutex_);
  if (std::ranges::any_of(going_, [&](const One& one) { return one.over && one.stop == work; })) return false;
  work.request_stop();
  return true;
}

std::vector<std::stop_source> Stops::end() {
  std::lock_guard lock(mutex_);
  ended_ = true;
  std::vector<std::stop_source> all;
  for (const One& one : going_) all.push_back(one.stop);
  return all;
}

}  // namespace articula

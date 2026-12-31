#include "kept.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <exception>
#include <fstream>
#include <iostream>
#include <memory>
#include <optional>
#include <set>
#include <system_error>
#include <unordered_map>
#include <utility>

#ifdef _WIN32
#include "articula/win32.hpp"
#else
#include <unistd.h>

#include <cerrno>
#include <csignal>
#endif

#include "articula/said.hpp"
#include "ops.hpp"
#include "state.hpp"

namespace articula {

namespace {

#ifdef _WIN32
int own_pid() { return win32::current_pid(); }
bool alive(int pid) { return win32::alive(pid); }
std::string computer() {
  const char* name = std::getenv("COMPUTERNAME");
  return name && *name ? name : "computer";
}
#else
int own_pid() { return static_cast<int>(::getpid()); }
bool alive(int pid) { return ::kill(pid, 0) == 0 || errno == EPERM; }
std::string computer() {
  char name[256] = {};
  return ::gethostname(name, sizeof name - 1) == 0 && *name ? name : "computer";
}
#endif

// A spool's name holds a-z, 0-9, - and _ alone.
std::string plain(std::string name) {
  for (char& c : name) {
    c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (!std::isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_') c = '-';
  }
  return name;
}

// What this computer's spools are named by, but for the server's number.
std::string spool_of_computer() { return "articula-" + plain(computer()).substr(0, 40) + "-"; }

// Where every app's kept runs are.
fs::path spools() { return paperboat_home() / "cache" / "pbr" / "spool"; }

std::uintmax_t folder_bytes(const fs::path& folder) {
  std::error_code ec;
  std::uintmax_t out = 0;
  for (fs::recursive_directory_iterator at(folder, ec), end; !ec && at != end; at.increment(ec))
    if (at->is_regular_file(ec)) out += at->file_size(ec);
  return out;
}

// What servers of this computer left that were killed: their folders are named after them, `own` and their number. A
// home that several computers share has other computers' too, and whether those run can't be told here.
void clear_left(const fs::path& runs, const std::string& own) {
  std::error_code ec;
  std::vector<fs::path> left;
  for (const auto& entry : fs::directory_iterator(runs, ec)) {
    const std::string name = entry.path().filename().string();
    if (!name.starts_with(own)) continue;
    const std::string pid = name.substr(own.size());
    if (!pid.empty() && pid.size() < 10 && pid.find_first_not_of("0123456789") == std::string::npos &&
        !alive(std::stoi(pid)))
      left.push_back(entry.path());
  }
  for (const auto& folder : left) fs::remove_all(folder, ec);
}

using Column = std::vector<double>;

json number(double v) { return std::isfinite(v) ? json(v) : json(); }  // JSON has neither NaN nor infinity
double number(const json& v) { return v.is_number() ? v.get<double>() : std::nan(""); }

// The curves of a `result` that holds them itself. It stays as long as they are read.
Values values_in(const json& result) {
  const auto t = result.find("t");
  return {t == result.end() ? 0 : t->size(),
          [&result](std::size_t column, std::size_t from, std::size_t count, double* to) {
            const json& v =
                column ? result.at("series").at(result.at("names")[column - 1].get<std::string>()) : result.at("t");
            for (std::size_t i = 0; i < count; ++i) to[i] = from + i < v.size() ? number(v[from + i]) : std::nan("");
          }};
}

// The same, copied out of `result`, which is gone by the time they are written.
Values copied_from(const json& result) {
  const Values in = values_in(result);
  const auto all = std::make_shared<std::vector<Column>>();
  const std::size_t width = result.value("names", json::array()).size() + 1;
  for (std::size_t c = 0; c < width; ++c) all->push_back(in.column(c));
  return {in.rows, [all](std::size_t column, std::size_t from, std::size_t count, double* to) {
            std::copy_n(all->at(column).begin() + static_cast<std::ptrdiff_t>(from), count, to);
          }};
}

// What the list says of a run's failure.
json failure_row(const json& failure) {
  if (!failure.is_object()) return nullptr;
  json out{{"kind", failure.value("kind", "other")}};
  if (failure.contains("time")) out["time"] = failure["time"];
  return out;
}

// What the model's own parameters had in a run, by name: a part's and an array's elements are not the model's own. Those
// that a person set for it (`hand`) too, whatever they are of: the next run is given them.
json values_of(const json& parameters, const std::vector<std::string>& hand) {
  json out = json::object();
  for (const auto& [name, one] : parameters.items())
    if ((name.find_first_of(".[") == std::string::npos || std::ranges::find(hand, name) != hand.end()) &&
        one.is_object() && one.contains("value"))
      out[name] = one["value"];
  return out;
}

// What a pinned run says of the run's result, and what its file here has of that beside the curves (kBeside).
json more_of(json& about) {
  json more = json::object();
  for (const char* key : kBeside)
    if (about.contains(key)) more[key] = std::move(about[key]);
  if (about.contains("version")) more["version"] = std::move(about["version"]);
  return more;
}

constexpr std::size_t kMostSaid = std::size_t{1} << 20;

// The last of `text`, at most `most` bytes of it, from the start of a character.
void keep_end(json& text, std::size_t most) {
  if (!text.is_string() || text.get_ref<const std::string&>().size() <= most) return;
  const std::string& all = text.get_ref<const std::string&>();
  std::size_t from = all.size() - most;
  while (from < all.size() && (static_cast<unsigned char>(all[from]) & 0xC0) == 0x80) ++from;
  text = all.substr(from);
}

// A .toml is read up to 16 MiB: of a failed run's log, and of what was said, the last megabyte.
void keep_last(json& about) {
  if (const auto failure = about.find("failure"); failure != about.end() && failure->contains("log"))
    keep_end((*failure)["log"], kMostSaid);
  for (const char* key : {"messages", "said"}) {
    const auto it = about.find(key);
    if (it == about.end() || !it->is_array()) continue;
    std::size_t left = kMostSaid, from = it->size();
    for (; from && left; --from) {
      json& one = (*it)[from - 1];
      if (!one.is_object() || !one.contains("text") || !one["text"].is_string()) continue;
      keep_end(one["text"], left);
      left -= one["text"].get_ref<const std::string&>().size();
    }
    it->erase(it->begin(), it->begin() + static_cast<std::ptrdiff_t>(from));
  }
}

// Paperboat has names of its own for some variables (`t`, beside its time, comes back as `t_2`): ours are in the .toml,
// in the columns' order.
void give_names(json& result, const json& names) {
  const json read = result.value("names", json::array());
  if (!names.is_array()) return;
  std::vector<std::string> now;  // of the columns after the time
  std::set<std::string> taken{"t"}, given{"time"};
  for (std::size_t i = 0; i + 1 < read.size(); ++i) {
    now.push_back(read[i + 1].get<std::string>());
    if (i < names.size()) {
      const std::string is = names[i].get<std::string>();
      std::string made = is;
      for (int n = 2; !taken.insert(made).second; ++n) made = is + "_" + std::to_string(n);
      if (now.back() == made) now.back() = is;
    }
    if (!given.insert(now.back()).second) return;  // another app changed what is in the file
  }
  json units = json::object(), all = json::array({"time"});
  for (std::size_t i = 0; i < now.size(); ++i) {
    const std::string was = read[i + 1].get<std::string>();
    if (result.contains("units") && result["units"].contains(was)) units[now[i]] = result["units"][was];
    all.push_back(now[i]);
  }
  result["names"] = std::move(all);
  if (!units.empty()) result["units"] = std::move(units);
}

// The rows that a picture `points` across shows of `v`: in each stretch the least and the greatest; none of one that
// never changes, which has no turns.
void add_turns(std::set<std::size_t>& rows, const Column& v, std::size_t points) {
  if (std::ranges::all_of(v, [&](double x) { return x == v[0] || (std::isnan(x) && std::isnan(v[0])); })) return;
  const auto less = [](double a, double b) { return std::isnan(b) ? !std::isnan(a) : a < b; };  // no number: last
  const auto more = [](double a, double b) { return std::isnan(b) ? !std::isnan(a) : a > b; };
  for (std::size_t p = 0; p < points; ++p) {
    const auto from = v.begin() + static_cast<std::ptrdiff_t>(p * v.size() / points),
               to = v.begin() + static_cast<std::ptrdiff_t>((p + 1) * v.size() / points);
    if (from == to) continue;
    rows.insert(static_cast<std::size_t>(std::min_element(from, to, less) - v.begin()));
    rows.insert(static_cast<std::size_t>(std::min_element(from, to, more) - v.begin()));
  }
}

// The variables of `names` that a run's 3D view draws from: its shapes say each value as a number or a variable's name.
void named_in(const json& value, const std::set<std::string>& names, std::set<std::string>& out) {
  if (value.is_string()) {
    if (const auto it = names.find(value.get_ref<const std::string&>()); it != names.end()) out.insert(*it);
  } else if (value.is_structured()) {
    for (const json& one : value) named_in(one, names, out);
  }
}

// What a run's results file holds beside the curves. `more`: of a pinned one, what its .pbr, or its .toml of the form
// before, says of the run; the file of a kept one has it as a part (run_file.hpp).
Stored stored_in(const fs::path& file, std::size_t rows, json more) {
  if (std::error_code ec; fs::is_directory(file, ec)) {
    std::ifstream in(file / kRunPart, std::ios::binary);
    json head = json::parse(in, nullptr, false);
    if (!head.is_object()) throw say("articula.msg.run-gone");
    std::vector<std::string> ids = column_ids(head.value("names", json::array()));
    return {std::move(head), std::move(ids), rows};
  }
  Stored out = Pins::read_copy(file);
  if (const auto names = more.find("names"); names != more.end()) give_names(out.head, *names), more.erase(names);
  if (more.is_object()) out.head.update(more);  // nothing, of one that was pinned since the folder opened
  return out;
}

// `rows`: those of the run; `whole`: its head too. `wanted`: the curves to answer, which `values` has.
json answer_of(const json& head, const Values& values, const std::set<std::string>& wanted, bool whole,
               std::size_t points, bool about) {
  const std::size_t rows = values.rows;
  const json names = head.value("names", json::array());
  const auto asked = [&](std::size_t i) { return wanted.contains(names[i].get<std::string>()); };
  std::vector<std::size_t> some;  // the rows to answer, when not all
  if (points && rows > 2 * points) {
    std::set<std::size_t> turns{0, rows - 1};
    for (std::size_t i = 0; i < names.size(); ++i)
      if (asked(i)) add_turns(turns, values.column(i + 1), points);
    some.assign(turns.begin(), turns.end());
  } else if (!points) some = page_rows(rows);
  json series = json::object();
  for (std::size_t i = 0; i < names.size(); ++i)
    if (asked(i)) series[names[i].get<std::string>()] = picked(values, i + 1, some);
  json out = json::object();
  if (whole) {
    out = head;
  } else if (about) {
    for (const char* key : {"names", "parameters", "units"})
      if (head.contains(key)) out[key] = head[key];
  }
  out["t"] = picked(values, 0, some);
  out["series"] = std::move(series);
  if (!points && !some.empty()) out["rows"] = rows;
  return out;
}

// A shape as the folder keeps it, which others may have: without the name that this server gave its mesh's bytes, and
// of a file that it names by a path of this computer the file's own name alone, so it comes back as its box.
void for_the_folder(json& shape) {
  for (const char* key : {"file", "why"}) shape.erase(key);
  const std::string type = shape.value("type", "");
  const bool path = type.starts_with("file:") || type.starts_with('/') || type.starts_with('\\') ||
                    (type.size() > 1 && type[1] == ':');
  if (!path) return;
  shape["type"] = type.substr(type.find_last_of("/\\") + 1);
  shape["box"] = "it was a file of the computer that pinned the run";
}

// Takes out of a run's `names` and `units` what OpenModelica made for itself (omc_own), and answers its values without
// those: a results file holds no more than a page is told of.
Values without_own(json& head, Values values) {
  const json all = head.value("names", json::array());
  json names = json::array();
  std::vector<std::size_t> which{0};
  for (std::size_t i = 0; i < all.size(); ++i)
    if (const std::string name = all[i].get<std::string>(); !omc_own(name))
      names.push_back(name), which.push_back(i + 1);
    else if (head.contains("units")) head["units"].erase(name);
  head["names"] = std::move(names);
  return only_columns(std::move(values), std::move(which));
}

// Whose run it is.
const std::string& of(const Kept::About& about) { return about.file.empty() ? about.model : about.file; }

// A pinned run that is in the folder again says where its model is now. It stays pinned when that can't be written.
void follow_now(const Pins& pins, const fs::path& pin, const std::string& file, const std::string& model,
                const fs::path& scratch, std::mutex& reading) {
  if (file.empty()) return;
  try {
    pins.follow(pin, file, model, scratch, &reading);
  } catch (const std::exception& e) {
    std::cerr << "articula: a pinned run still has its old file's name: " << e.what() << '\n';
  }
}

// The ids to ask a run's results file for, of its names that `wanted` says, and where among the columns answered each of
// its names then is, after the time's own: the time's for one that isn't asked for, and for one whose id is the time's.
std::pair<std::vector<std::string>, std::vector<std::size_t>> to_ask(
    const Stored& stored, const std::function<bool(const std::string&)>& wanted) {
  const json names = stored.head.value("names", json::array());
  std::vector<std::string> ids;
  std::vector<std::size_t> which{0};
  for (std::size_t i = 0; i < names.size(); ++i) {
    const std::string& id = stored.ids.at(i);
    if (id == "t" || !wanted(names[i].get<std::string>())) which.push_back(0);
    else ids.push_back(id), which.push_back(ids.size());
  }
  return {std::move(ids), std::move(which)};
}

}  // namespace

std::string run_spool() {
  std::string share;
  if (const char* home = std::getenv("PAPERBOAT_SHARE_HOME"); server_state().shared && home) {
    fs::path at = fs::path(home).lexically_normal();
    if (at.filename().empty()) at = at.parent_path();
    share = plain(at.filename().string()).substr(0, 55);
  }
  return share.empty() ? spool_of_computer() + std::to_string(own_pid()) : "articula-" + share;
}

// The folder of this server's runs, made for the user alone; what a killed one left goes first. Made again when it is
// gone: somebody emptied Paperboat's cache while Articula was open.
fs::path Kept::place() {
  std::error_code ec;
  if (!place_.empty()) {
    if (fs::is_directory(place_, ec)) return place_;
    // The runs' files went with it. The folder still has the pinned ones, to be read again; the others aren't listed
    // any more. None is taken out here, as the caller may hold one.
    for (auto& [_, own] : runs_)
      for (Run& run : own) {
        forget_results(run.results);
        run.results.clear(), run.writing = false;
        bytes_ -= std::exchange(run.bytes, 0);
        run.held = false;  // its two files waited there
        if (run.pin.empty()) run.gone = true;
      }
    place_.clear();
  }
  const fs::path runs = paperboat_home() / "cache" / "articula" / "runs";
  fs::create_directories(runs, ec);
  clear_left(runs, computer() + "-");
  clear_left(spools(), spool_of_computer());
  if (server_state().shared) fs::remove_all(spools() / run_spool(), ec);  // a killed server of this share's
  // a number too: a test has several
  static std::atomic<int> made{0};
  const int n = made++;
  const fs::path own = runs / (computer() + "-" + std::to_string(own_pid())) / std::to_string(n);
  fs::create_directories(own, ec);
  if (ec) throw say("articula.msg.run-not-kept", {{"folder", own.string()}});
  fs::permissions(own.parent_path(), fs::perms::owner_all, ec);
  return place_ = own;
}

Kept::Began Kept::began() const {
  std::lock_guard lock(mutex_);
  return {folder_, moves_.size()};
}

void Kept::moved(const std::string& from, const std::string& to, const std::string& model) {
  if (from == to) return;
  const std::lock_guard one(pinning_);
  {
    std::lock_guard lock(mutex_);
    moves_.push_back({from, to, model});
    // what a file that was there before left is not this one's, but for what the folder keeps of it
    auto stay = runs_.extract(to), runs = runs_.extract(from);
    if (stay)
      for (std::size_t n = stay.mapped().size(); n--;) drop(stay.mapped(), n);
    last_.erase(to);
    if (!stay && !runs) return;
    auto& own = runs_[to];
    int& last = last_[to];
    if (runs) own = std::move(runs.mapped()), last = last_.extract(from).mapped();
    for (Run& run : own) {
      run.about.file = to, run.about.model = model;
      // the folder says so from behind this: a long run's file takes a while to write again
      if (!run.pin.empty())
        waiting_.push_back({.folder = folder_, .order = run.order, .pinned = Waiting::Pinned::follow});
    }
    if (stay)
      for (Run& run : stay.mapped()) {
        if (std::ranges::find(own, run.n, &Run::n) != own.end()) run.n = last + 1;
        last = std::max(last, run.n);
        own.push_back(std::move(run));
      }
    std::ranges::sort(own, {}, &Run::order);
    if (!waiting_.empty()) start_writer();
  }
  if (changed) changed(to);
}

Kept::Run* Kept::numbered(std::uint64_t order) {
  for (auto& [_, all] : runs_)
    for (Run& run : all)
      if (run.order == order) return &run;
  return nullptr;
}

// A results file goes, and the folders that held it while they are empty.
void Kept::forget_results(const fs::path& folder) {
  if (folder.empty()) return;
  std::error_code ec;
  fs::remove_all(folder, ec);
  fs::remove(folder.parent_path(), ec);                // its model's
  fs::remove(folder.parent_path().parent_path(), ec);  // the server's
}

Kept::Run* Kept::find(const std::string& of, int n) {
  const auto it = runs_.find(of);
  if (it == runs_.end()) return nullptr;
  const auto run = std::ranges::find(it->second, n, &Run::n);
  return run == it->second.end() ? nullptr : &*run;
}

// Takes a run's results file, and the run with it unless the folder has it.
void Kept::drop(std::vector<Run>& runs, std::size_t at) {
  Run& run = runs[at];
  forget_results(run.results);
  bytes_ -= run.bytes;
  run.results.clear();
  run.bytes = 0, run.writing = false;
  if (!run.pin.empty()) return;
  forget_copies(run);
  runs.erase(runs.begin() + static_cast<std::ptrdiff_t>(at));
}

// The two files that waited here for a deleted pinned one go.
void Kept::forget_copies(const Run& run) {
  if (place_.empty()) return;
  std::error_code ec;
  for (const char* ending : {".pbr", ".toml"}) fs::remove(taken(run).replace_extension(ending), ec);
}

// A deleted one whose minute is over is deleted for good.
void Kept::sweep() {
  const auto now = std::chrono::steady_clock::now();
  for (auto& [_, all] : runs_)
    for (std::size_t n = all.size(); n--;)
      if (Run& run = all[n]; run.gone && !run.busy && now - run.deleted >= undo_) run.pin.clear(), drop(all, n);
}

const Kept::Run* Kept::first_to_go(std::uint64_t order, bool copies) const {
  const auto now = std::chrono::steady_clock::now();
  const auto turn = [&](const Run& run) {
    const int kind = run.gone ? (now - run.deleted >= undo_ ? 1 : 2) : run.pin.empty() ? 2 : 0;
    return std::pair(kind, run.order);
  };
  const Run* first = nullptr;
  for (const auto& [_, all] : runs_)
    for (const Run& other : all)
      if (other.order != order && !other.busy && other.bytes && (!copies || (!other.gone && !other.pin.empty())) &&
          (!first || turn(other) < turn(*first)))
        first = &other;
  return first;
}

// Takes its file; `told`: the model whose list lost a run by it.
void Kept::let_go(const Run& run, std::set<std::string>& told) {
  const std::string whose = of(run.about);
  if (run.pin.empty()) told.insert(whose);
  auto& all = runs_[whose];
  drop(all, static_cast<std::size_t>(&run - all.data()));
}

std::optional<std::uintmax_t> Kept::room() const {
  if (room_) return room_(place_);
  std::error_code ec;
  const auto space = fs::space(place_, ec);
  if (ec) return std::nullopt;
  return space.available;
}

// Files go for the one of `order`, until all together are small enough: the models whose runs they were.
std::set<std::string> Kept::make_room(std::uint64_t order, bool copies) {
  std::set<std::string> told;
  // on a disk that is nearly full they take no more than half of what is left
  const std::optional<std::uintmax_t> left = room();
  // none goes for a file that all of them together don't make room for
  if (const Run* run = numbered(order); run && run->writing && left && *left + (bytes_ - run->bytes) < run->bytes)
    return told;
  const std::uintmax_t most = left ? std::min(most_, (*left + bytes_) / 2) : most_;
  while (bytes_ > most) {
    const Run* first = first_to_go(order, copies);
    if (!first) break;  // the new one alone
    let_go(*first, told);
  }
  return told;
}

// Writes the results files, one at a time, from the curves that wait with each.
void Kept::write_behind(const std::stop_token& stop) {
  while (true) {
    Waiting job;
    Write how;
    {
      std::unique_lock lock(mutex_);
      if (!work_.wait(lock, stop, [&] { return !waiting_.empty(); })) return;
      job = std::move(waiting_.front());
      waiting_.pop_front();
      writing_ = true;
      how = write;
    }
    if (job.pinned != Waiting::Pinned::no) {
      try {
        tend(job);
      } catch (const std::exception& e) {  // it stays as it was, and is read as such
        std::cerr << "articula: a pinned run keeps its "
                  << (job.pinned == Waiting::Pinned::convert ? ".toml: " : "old file's name: ") << e.what() << '\n';
      }
      {
        std::lock_guard lock(mutex_);
        writing_ = false;
      }
      work_.notify_all();
      continue;
    }
    const auto wanted = [&] {
      const Run* run = job.folder == folder_ ? numbered(job.order) : nullptr;
      return run && run->writing;
    };
    std::optional<fs::path> made;
    std::string why;
    try {
      const bool still = [&] {
        std::lock_guard lock(mutex_);
        return wanted();
      }();
      if (still && how) {
        RunFile run = job.run;
        const Values values = without_own(run.head, std::move(job.values));
        made = how(job.group, run, values, [&] {
          std::lock_guard lock(mutex_);
          return stop.stop_requested() || !wanted();
        });
      }
    } catch (const std::exception& e) {
      why = e.what();
      // once for a model and a reason: one that is too large would be said at every run of it
      if (logged_.insert(job.run.model + ": " + why).second)
        std::cerr << "articula: no results file for a run of " << job.run.model << ": " << why << '\n';
    }
    job.values = {};  // what they are read from goes
    std::set<std::string> told;
    {
      std::lock_guard lock(mutex_);
      if (wanted()) {
        Run& run = *numbered(job.order);
        run.writing = false, run.unwritten = why;
        if (made) run.results = *made;
        bytes_ -= run.bytes;
        run.bytes = made ? folder_bytes(*made) : 0;
        bytes_ += run.bytes;
        if (made) told = make_room(run.order);                 // none goes for one that wasn't written
        if (made || !why.empty()) told.insert(of(run.about));  // its row says where the file is, or why there is none
      } else if (made) {
        forget_results(*made);
      }
    }
    if (changed)
      for (const auto& whose : told) changed(whose);
    {
      std::lock_guard lock(mutex_);
      writing_ = false;
    }
    work_.notify_all();
  }
}

void Kept::written() {
  std::unique_lock lock(mutex_);
  work_.wait(lock, [&] { return waiting_.empty() && !writing_; });
}

json Kept::add(const Began& began, About about, const json& result, const Values* values, RunFacts facts) {
  // what it went without was never its own, whoever set it
  const json unused = result.value("unused", json::array());
  std::erase_if(about.hand, [&](const std::string& name) {
    return std::ranges::any_of(unused, [&](const json& one) { return one.value("name", "") == name; });
  });
  Run run{.over = result.value("over", json::object()),
          .values = values_of(result.value("parameters", json::object()), about.hand),
          .version = result.value("version", "")};
  if (const auto f = result.find("failure"); f != result.end()) run.failure = failure_row(*f);
  Values curves = values ? *values : copied_from(result);  // written behind: with no lock held
  run.rows = curves.rows;
  std::set<std::string> told;
  json made;
  {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) return nullptr;
    place();  // first: a run whose file went with a lost folder stands for none
    if (const auto own = runs_.find(of(about)); about.unchanged && own != runs_.end() && !own->second.empty())
      // one that was stopped or failed stands for none, and none stands for it
      if (const Run& last = own->second.back(); !last.gone && last.failure.is_null() && !result.contains("failure") &&
                                                last.about.setup == about.setup && last.over == run.over &&
                                                last.about.hand == about.hand)
        return row(last, about.who);
    sweep();
    run.order = ++made_;
    for (std::size_t i = began.moves; i < moves_.size(); ++i)
      if (about.file == moves_[i].from) about.file = moves_[i].to, about.model = moves_[i].model;
    run.about = about;
    told.insert(of(about));
    run.n = ++last_[of(about)];
    auto& own = runs_[of(about)];
    own.push_back(std::move(run));
    // the pinned ones don't count, nor the deleted ones
    const auto counts = [](const Run& r) { return r.pin.empty() && !r.busy && !r.gone; };
    while (static_cast<std::size_t>(std::ranges::count_if(own, counts)) > kRuns)
      drop(own, static_cast<std::size_t>(std::ranges::find_if(own, counts) - own.begin()));  // the oldest
    Run& kept = own.back();
    if (write) {
      // about what its results file will take counts from now on, so the disk doesn't fill past the limit meanwhile
      const json names = result.value("names", json::array());
      kept.writing = true;
      kept.bytes = run_file_estimate(kept.rows, names.size());
      bytes_ += kept.bytes;
      Waiting job{.folder = folder_, .order = kept.order, .group = of(about), .values = std::move(curves)};
      for (const auto& [key, value] : result.items())
        if (key != "t" && key != "series" && key != "builds") job.run.head[key] = value;
      keep_last(job.run.head);  // as much of what was said as a pinned one keeps: one request takes no more than 64 MiB
      job.run.model = about.model, job.run.at = about.at, job.run.ms = about.ms;
      job.run.start = about.start, job.run.stop = about.stop;
      if (const json setup = json::parse(about.setup, nullptr, false); setup.is_object()) job.run.setup = setup;
      job.run.facts = std::move(facts);
      waiting_.push_back(std::move(job));
      start_writer();
    }
    made = row(kept, about.who);
    told.merge(make_room(kept.order));
  }
  if (changed)
    for (const auto& whose : told) changed(whose);  // with no lock of ours held: it asks for the list
  return made;
}

json Kept::row(const Run& run, const Person& person) {
  const About& a = run.about;
  json out{{"run", run.n},   {"at", a.at},       {"ms", a.ms},      {"start", a.start},
           {"stop", a.stop}, {"rows", run.rows}, {"over", run.over}};
  if (!run.values.empty()) out["values"] = run.values;
  if (!a.hand.empty()) out["hand"] = a.hand;
  if (!run.pin.empty()) out["pinned"] = true;
  if (!run.version.empty()) out["version"] = run.version;
  if (!run.failure.is_null()) out["failure"] = run.failure;
  // where the page's results service has it (results.cpp): the app's kept runs, and in them
  if (const fs::path in = run.results.lexically_relative(spools()); !in.empty() && *in.begin() != "..")
    out["results"] = {{"root", "spool:" + in.begin()->generic_string()},
                      {"path", in.lexically_relative(*in.begin()).generic_string()}};
  if (run.writing) out["writing"] = true;
  if (!run.unwritten.empty()) out["unwritten"] = run.unwritten;
  if (!a.who.name.empty()) {  // a pinned one of another day has the name alone
    out["who"] = {{"name", a.who.name}, {"color", a.who.color}};
    out["mine"] = !a.who.id.empty() && a.who.id == person.id;
  }
  return out;
}

json Kept::listed(const std::string& of, const Person& person) const {
  json rows = json::array();
  const auto last = last_.find(of);
  json out{{"file", of}, {"next", last == last_.end() ? 1 : last->second + 1}};
  if (const auto it = runs_.find(of); it != runs_.end()) {
    std::error_code ec;
    const bool lost = !place_.empty() && !fs::is_directory(place_, ec);  // of its runs, the pinned ones can be opened
    for (const Run& run : it->second) {
      // of one that isn't pinned, what it could be read from is gone with its file
      const bool nothing = run.results.empty() && !run.held && !run.writing && run.unwritten.empty();
      if (!run.gone && !(run.pin.empty() && (lost || nothing))) rows.push_back(row(run, person));
    }
    if (!it->second.empty()) out["model"] = it->second.back().about.model;
  }
  out["runs"] = std::move(rows);
  return out;
}

json Kept::list(const std::string& of, const Person& person) const {
  std::lock_guard lock(mutex_);
  return listed(of, person);
}

json Kept::lists(const Person& person) const {
  std::lock_guard lock(mutex_);
  json out = json::array();
  for (const auto& [of, _] : last_) out.push_back(listed(of, person));
  return out;
}

fs::path Kept::taken(const Run& run) { return place() / ("del-" + std::to_string(run.order)); }

// The pinned ones of `runs` leave the folder, each as the two files it is, which wait here: when one can't be copied or
// deleted, none is. One whose results file is gone is deleted as one that isn't pinned while its numbers are here, and
// is `lost` for good when they aren't.
void Kept::take_out(const std::string& of, const std::vector<int>& runs, std::vector<int>& lost) {
  struct One {
    int n;
    fs::path pin, to;
  };
  std::vector<One> all;
  std::optional<Pins> pins;
  {
    std::lock_guard lock(mutex_);
    for (const int n : runs)
      if (const Run* run = find(of, n); run && !run->gone && !run->pin.empty())
        all.push_back({n, run->pin, taken(*run)});
    pins = pins_;
  }
  if (all.empty()) return;
  if (!pins) throw say("articula.msg.no-folder-open");
  std::vector<One> there, bare;
  for (const One& one : all) (pins->take(one.pin, one.to) ? there : bare).push_back(one);
  std::size_t out = 0;
  try {
    for (; out < there.size(); ++out) pins->remove(there[out].pin);
    for (const One& one : bare) pins->remove(one.pin);  // its .toml is left
  } catch (const std::exception&) {
    // the one that stood in the way has both its files still, and those before it go back
    while (out--) give_back(of, there[out].n);
    throw;
  }
  std::lock_guard lock(mutex_);
  for (const One& one : bare)
    if (Run* run = find(of, one.n)) {
      if (run->results.empty()) lost.push_back(one.n);
      run->pin.clear();
    }
}

// A pinned run's two files, which wait here, are the folder's again. When they can't go back it isn't pinned, and its
// numbers are those held here. Either way it is in the list: what stood in the way, or nothing.
std::exception_ptr Kept::give_back(const std::string& of, int n) {
  std::optional<Pins> pins;
  fs::path pin, from, scratch;
  std::string file, model;
  int folder = 0;
  {
    std::lock_guard lock(mutex_);
    Run* run = find(of, n);
    if (!run) return nullptr;
    pins = pins_, pin = run->pin, from = taken(*run), run->busy = true, folder = folder_;
    scratch = place() / ("back-" + std::to_string(run->order));
    file = in_folder(run->about.file), model = run->about.model;
  }
  fs::path now;
  std::exception_ptr wrong;
  try {
    if (!pins) throw say("articula.msg.no-folder-open");
    now = pins->give_back(pin, from);
  } catch (const std::exception& e) {
    wrong = std::make_exception_ptr(say("articula.msg.not-pinned", {{"why", e.what()}}));
  }
  if (!wrong) follow_now(*pins, now, file, model, scratch, bringing_);  // its file was renamed or moved meanwhile
  std::lock_guard lock(mutex_);
  if (Run* run = folder == folder_ ? find(of, n) : nullptr) {
    run->pin = now, run->gone = run->busy = false;
    run->was = wrong ? pin : fs::path{};  // where it was, should it be pinned again
    std::error_code ec;                   // held: only while the two files are still here
    run->held = wrong && run->results.empty() && fs::exists(fs::path(from).replace_extension(".pbr"), ec);
    if (!run->held) forget_copies(*run);
  }
  return wrong;
}

// A deleted one is there again: pinned, when it was and its files go back.
std::exception_ptr Kept::put_back(const std::string& of, int n) {
  {
    std::lock_guard lock(mutex_);
    Run* run = find(of, n);
    if (!run || !run->gone) return nullptr;
    if (run->pin.empty()) {
      run->gone = false;
      return nullptr;
    }
  }
  return give_back(of, n);
}

std::vector<int> Kept::remove(const std::string& of, const std::vector<int>& runs, bool back) {
  const std::lock_guard one(pinning_);
  std::vector<int> lost;
  std::exception_ptr wrong;
  bool missing = false;
  if (back) {
    for (const int n : runs) {
      {
        std::lock_guard lock(mutex_);
        missing = missing || !find(of, n);
      }
      if (std::exception_ptr stood = put_back(of, n); stood && !wrong) wrong = std::move(stood);
    }
  } else {
    {
      std::lock_guard lock(mutex_);
      sweep();
    }
    take_out(of, runs, lost);
    std::lock_guard lock(mutex_);
    for (const int n : runs) {
      Run* run = find(of, n);
      if (!run || run->gone) continue;
      if (std::ranges::find(lost, n) == lost.end()) {
        run->gone = true, run->deleted = std::chrono::steady_clock::now();
        continue;
      }
      drop(runs_[of], static_cast<std::size_t>(run - runs_[of].data()));
    }
  }
  if (changed) changed(of);
  if (wrong) std::rethrow_exception(wrong);
  if (missing) throw say("articula.msg.run-gone");
  return lost;
}

void Kept::pin(const std::string& of, int n, bool on) {
  await(of, n);  // not while pinning_ is held: the writer, which may be at a pinned one's file, would wait for it
  const std::lock_guard one(pinning_);
  {
    std::lock_guard lock(mutex_);
    const Run* run = find(of, n);
    if (!run || run->gone) throw say("articula.msg.run-gone");
    if (run->pin.empty() != on) return;  // it is so already
  }
  set_pin(of, n, on);
  if (changed) changed(of);
}

// The slow part of it, with pinning_ held: a results file is written, or taken out of the folder.
void Kept::set_pin(const std::string& of, int n, bool on) {
  std::optional<Pins> pins;
  fs::path own, from, was, aside;
  json about;
  std::string file, model;
  int folder = 0;
  {
    std::lock_guard lock(mutex_);
    Run* run = find(of, n);
    if (!run) return;
    if (!pins_) throw say("articula.msg.no-folder-open");
    pins = pins_, folder = folder_, from = run->pin, was = run->was, run->busy = true;
    own = place() / ("pin-" + std::to_string(run->order));
    aside = taken(*run);
    file = in_folder(run->about.file), model = run->about.model;
    about = row(*run, run->about.who);
    for (const char* key : {"mine", "pinned", "failure", "values", "results", "writing", "unwritten"}) about.erase(key);
    about["model"] = model;
    if (!file.empty()) about["file"] = file;
  }
  fs::path pin, kept_aside;
  json more;
  std::exception_ptr wrong;
  try {
    const Opened run = opened(of, n, {}, false);  // one of another day is copied before the folder has it no more
    if (on) {
      const json& head = run.stored.head;
      for (const char* key : kBeside)
        if (head.contains(key)) about[key] = head[key];
      keep_last(about);
      if (about.contains("shapes"))
        for (json& shape : about["shapes"]) for_the_folder(shape);
      json names = json::array();
      for (const json& name : head.value("names", json::array()))
        if (name != "time") names.push_back(name);
      about["names"] = std::move(names);
      std::error_code ec;
      // unpinned a while ago, its file goes back as it was, with all that was written into it
      if (!was.empty() && fs::exists(fs::path(aside).replace_extension(".pbr"), ec)) {
        pin = pins->give_back(was, aside);
        follow_now(*pins, pin, file, model, own, bringing_);
      } else {
        pin = pins->put(about, run.file, own).file;
      }
      more = more_of(about), more["names"] = about["names"];
    } else {
      // its file waits here: pinned again, it is the one that it was
      if (pins->take(from, aside)) kept_aside = from;
      pins->remove(from);
    }
  } catch (...) {
    wrong = std::current_exception();
  }
  {
    std::lock_guard lock(mutex_);
    Run* run = folder == folder_ ? find(of, n) : nullptr;
    if (run) run->busy = false;
    if (run && !wrong) {
      run->pin = pin, run->more = std::move(more), run->was = kept_aside;
      if (on) forget_copies(*run);
    }
  }
  if (wrong) std::rethrow_exception(wrong);
}

// Copies a pinned run of the folder among the kept runs, where it is read, when it isn't there; false: there is no such
// run.
bool Kept::bring(const std::string& of, int n) {
  const std::lock_guard one(bringing_);
  std::optional<Pins> pins;
  fs::path from, held;
  std::uint64_t order = 0;
  int folder = 0;
  {
    std::lock_guard lock(mutex_);
    const Run* run = find(of, n);
    if (!run || (run->pin.empty() && !run->held) || !pins_) return false;
    place();  // first: a lost folder leaves no results, and what was held went with it
    if (run->pin.empty() && !run->held) return false;
    if (!run->results.empty()) return true;
    pins = pins_, from = run->pin, order = run->order, folder = folder_;
    if (run->held) held = taken(*run).replace_extension(".pbr");
  }
  const fs::path to = spools() / run_spool() / "pinned" / std::to_string(order);
  const fs::path results = fs::path(to).replace_extension(".pbr");
  std::error_code ec;
  fs::create_directories(to.parent_path(), ec);
  try {
    if (held.empty()) {
      pins->read(from, to);
    } else {
      fs::copy_file(held, results, fs::copy_options::overwrite_existing, ec);
      Pins::read_copy(results);
    }
  } catch (const std::exception&) {
    forget_results(results);
    throw;
  }
  std::lock_guard lock(mutex_);
  Run* run = folder == folder_ ? find(of, n) : nullptr;
  if (!run) {
    forget_results(results);
    return false;
  }
  if (run->held) run->held = false, forget_copies(*run);
  run->results = results;
  run->bytes = fs::file_size(results, ec);
  if (ec) run->bytes = 0;
  bytes_ += run->bytes;
  make_room(order, true);  // looking at one costs no run that isn't pinned
  return true;
}

void Kept::await(const std::string& of, int n) {
  std::unique_lock lock(mutex_);
  const std::stop_token ends = writer_.get_stop_token();
  work_.wait(lock, ends, [&] {
    const Run* run = find(of, n);
    return !run || !run->writing;
  });
  if (ends.stop_requested()) throw say("articula.msg.run-gone");  // what would come after the wait isn't begun
}

Kept::Opened Kept::opened(const std::string& of, int n, const Person& person, bool wait) {
  if (wait) await(of, n);
  for (int turn = 0;; ++turn) {
    Opened out;
    std::size_t rows = 0;
    json more;
    {
      std::lock_guard lock(mutex_);
      Run* run = find(of, n);
      if (!run || run->gone) throw say("articula.msg.run-gone");
      if (run->writing) throw say("articula.msg.run-writing", {{"run", std::to_string(n)}});
      if (!run->unwritten.empty())
        throw say("articula.msg.run-unwritten", {{"run", std::to_string(n)}, {"why", run->unwritten}});
      // somebody emptied Paperboat's cache: a pinned one is copied again
      if (std::error_code ec; !run->results.empty() && !fs::exists(run->results, ec))
        run->results.clear(), bytes_ -= std::exchange(run->bytes, 0);
      out.file = run->results, rows = run->rows, more = run->more, out.row = row(*run, person);
    }
    if (!out.file.empty()) {
      if (turn && changed) changed(of);  // its row says where the file is now
      out.stored = stored_in(out.file, rows, std::move(more));
      return out;
    }
    if (turn > 1 || !bring(of, n)) throw say("articula.msg.run-gone");
  }
}

fs::path Kept::scratch() {
  std::lock_guard lock(mutex_);
  return place() / ("read-" + std::to_string(++scratches_));
}

Values Kept::curves(const Opened& run, const std::function<bool(const std::string&)>& wanted) {
  auto [ids, which] = to_ask(run.stored, wanted);
  if (!run.stored.rows || !read) return {};  // no row: its file may have no table
  return only_columns(values_by_blocks(run.stored.rows, ids.size() + 1, scratch(), read(run.file, ids, {})),
                      std::move(which));
}

json Kept::result(const std::string& of, int n, const Person& person, const json& vars, int points, bool about,
                  bool wait) {
  Opened run = opened(of, n, person, wait);
  const json& head = run.stored.head;
  const json names = head.value("names", json::array());
  std::set<std::string> wanted;
  if (vars.is_array()) {
    for (const json& name : vars)
      if (name.is_string()) wanted.insert(name.get<std::string>());
  } else if (const auto shapes = head.find("shapes"); shapes != head.end()) {
    named_in(*shapes, names.get<std::set<std::string>>(), wanted);
  }
  const Values values = curves(run, [&](const std::string& name) { return wanted.contains(name); });
  json out =
      answer_of(head, values, wanted, !vars.is_array(), static_cast<std::size_t>(std::clamp(points, 0, 10000)), about);
  if (!vars.is_array()) out["kept"] = std::move(run.row);
  return out;
}

Kept::Table Kept::table(const std::string& of, int n, const std::function<bool(const std::string&)>& wanted,
                        const std::stop_token& stop) {
  const Opened run = opened(of, n, {}, true);
  const json names = run.stored.head.value("names", json::array()),
             units = run.stored.head.value("units", json::object());
  const auto curve = [&](const std::string& name) { return name != "time" && wanted(name); };
  auto [ids, which] = to_ask(run.stored, curve);
  Table out{.names = {"time"}, .units = {"s"}, .rows = run.stored.rows, .next = {}};
  std::vector<std::size_t> columns{0};
  for (std::size_t i = 0; i < names.size(); ++i)
    if (const auto& name = names[i].get_ref<const std::string&>(); curve(name)) {
      const auto unit = units.find(name);
      out.names.push_back(name), columns.push_back(which[i + 1]);
      out.units.push_back(unit != units.end() && unit->is_string() ? unit->get<std::string>() : "");
    }
  if (!out.rows || !read) out.next = [](std::vector<std::vector<double>>&) -> std::size_t { return 0; };
  else out.next = only_columns(read(run.file, ids, stop), ids.size() + 1, std::move(columns));
  return out;
}

// `file` from the folder on, as every system writes it; "" for one that isn't in it.
std::string Kept::in_folder(const std::string& file) const {
  const fs::path path = fs::path(file).lexically_relative(root_);
  return file.empty() || path.empty() || *path.begin() == ".." ? "" : path.generic_string();
}

// The file that a pinned run says, as the page names it; "" when it isn't there, or not in the folder.
std::string Kept::file_there(const json& about) const {
  if (!about.contains("file") || !about["file"].is_string()) return "";
  const fs::path path = fs::path(about["file"].get<std::string>()).lexically_normal();
  std::error_code ec;
  if (path.empty() || path.has_root_path() || *path.begin() == "..") return "";
  const fs::path file = (root_ / path).make_preferred();
  return fs::is_regular_file(file, ec) ? file.string() : "";
}

void Kept::open(const Pins& pins, const fs::path& root, bool may_write) {
  std::vector<Pins::Pin> there = pins.list();
  std::lock_guard lock(mutex_);
  forget();
  pins_ = pins;
  root_ = root;
  for (auto& [file, about, old] : there) {
    Run run;
    try {
      run.about.model = about["model"].get<std::string>();
      run.about.file = file_there(about);
      run.about.start = about.value("start", 0.0);
      run.about.stop = about.value("stop", 0.0);
      run.about.at = about["at"].get<std::int64_t>();
      run.about.ms = about.value("ms", std::int64_t{0});
      if (about.contains("who")) run.about.who = {"", about["who"].value("name", ""), about["who"].value("color", 0)};
      run.n = about["run"].get<int>();
      run.rows = about["rows"].get<std::size_t>();
      run.over = about.value("over", json::object());
      run.about.hand = about.value("hand", std::vector<std::string>{});
      run.values = values_of(about.value("parameters", json::object()), run.about.hand);
      run.version = about.value("version", "");
      if (about.contains("failure")) run.failure = failure_row(about["failure"]);
    } catch (const json::exception&) {
      continue;  // somebody wrote something else there
    }
    run.more = more_of(about);
    if (about.contains("names")) run.more["names"] = about["names"];
    run.order = ++made_;
    run.pin = file;
    // of the form before: made one file behind this, where the folder may be written
    if (old && may_write)
      waiting_.push_back({.folder = folder_, .order = run.order, .pinned = Waiting::Pinned::convert});
    // a number that two computers gave is the older run's, and the other gets the next
    auto& own = runs_[of(run.about)];
    int& last = last_[of(run.about)];
    if (std::ranges::find(own, run.n, &Run::n) != own.end()) run.n = last + 1;
    last = std::max(last, run.n);
    own.push_back(std::move(run));
  }
  if (!waiting_.empty()) start_writer();
}

void Kept::tend(const Waiting& job) {
  const std::lock_guard one(pinning_);  // the pinned ones are read meanwhile: bringing_ is held for the exchange
  std::optional<Pins> pins;
  fs::path pin, scratch;
  std::string file, model;
  {
    std::lock_guard lock(mutex_);
    const Run* run = job.folder == folder_ ? numbered(job.order) : nullptr;
    if (!run || run->gone || run->busy || run->pin.empty() || !pins_) return;
    pins = pins_, pin = run->pin, scratch = place() / ("tend-" + std::to_string(run->order));
    file = in_folder(run->about.file), model = run->about.model;
  }
  if (job.pinned == Waiting::Pinned::follow) pins->follow(pin, file, model, scratch, &bringing_);
  else pins->convert(pin, scratch, &bringing_);
}

void Kept::start_writer() {
  if (!writer_.joinable()) writer_ = std::jthread([this](const std::stop_token& stop) { write_behind(stop); });
  work_.notify_all();
}

void Kept::clear() {
  std::lock_guard lock(mutex_);
  forget();
}

void Kept::end() {
  std::lock_guard lock(mutex_);
  waiting_.clear();
  writer_.request_stop();  // wakes the writer and, with its stop, those in `await`
  work_.notify_all();      // and `written`, with nothing queued any more
}

void Kept::forget() {
  ++folder_;
  work_.notify_all();  // nothing is waited for any more
  waiting_.clear();
  for (const auto& [_, all] : runs_)
    for (const Run& run : all) forget_results(run.results);
  pins_.reset();
  moves_.clear();
  runs_.clear();
  last_.clear();
  bytes_ = 0;
  if (place_.empty()) return;
  std::error_code ec;
  fs::remove_all(place_, ec);
  fs::remove(place_.parent_path(), ec);  // while it is empty
  place_.clear();
}

}  // namespace articula

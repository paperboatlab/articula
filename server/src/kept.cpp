#include "kept.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <limits>
#include <optional>
#include <set>
#include <string_view>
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

// What servers of this computer left that were killed: their folders are named after them. A home that several computers
// share has other computers' too, and whether those run can't be told here.
void clear_left(const fs::path& runs) {
  const std::string own = computer() + "-";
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

Column doubles(const json& values) {
  Column out;
  out.reserve(values.size());
  for (const json& v : values) out.push_back(v.is_number() ? v.get<double>() : std::nan(""));
  return out;
}

json number(double v) { return std::isfinite(v) ? json(v) : json(); }  // JSON has neither NaN nor infinity

// A run's file: a line of JSON, then its columns one after the other, 8 bytes for each row as this computer has them.
// The line is what `simulate` answered but for the curves, with `at`: for each of `names` the column it is in, or [value]
// when it never changes. Two names of the same curve, which models have many of, share a column; column 0 is the time.
// The columns start at the next multiple of 8 after the line.
struct Written {
  std::uintmax_t bytes = 0;
  std::size_t rows = 0;
};

std::uintmax_t columns_at(std::size_t line) { return (line + 1 + 7) / 8 * 8; }

Written write_run(const fs::path& file, const json& result) {
  const auto part = [&](const char* key) -> const json& {
    static const json none;
    const auto it = result.find(key);
    return it == result.end() ? none : *it;
  };
  const json &t = part("t"), &series = part("series"), &names = part("names");
  json head = json::object();
  for (const auto& [key, value] : result.items())
    if (key != "t" && key != "series") head[key] = value;
  std::vector<const json*> columns{&t};
  std::unordered_map<std::size_t, std::vector<std::size_t>> seen;  // columns by their bytes' hash
  json at = json::array();
  for (const json& name : names) {
    const json& values = series.at(name.get_ref<const std::string&>());
    if (!values.empty() && std::ranges::all_of(values, [&](const json& v) { return v == values[0]; })) {
      at.push_back(json::array({values[0]}));
      continue;
    }
    const Column v = doubles(values);
    const std::string_view bytes(reinterpret_cast<const char*>(v.data()), v.size() * sizeof(double));
    auto& same = seen[std::hash<std::string_view>{}(bytes)];
    const auto it = std::ranges::find_if(same, [&](std::size_t i) { return *columns[i] == values; });
    if (it != same.end()) {
      at.push_back(*it);
      continue;
    }
    same.push_back(columns.size());
    at.push_back(columns.size());
    columns.push_back(&values);
  }
  head["at"] = std::move(at);
  head["rows"] = t.size();
  const std::string line = head.dump(-1, ' ', false, json::error_handler_t::replace);
  std::ofstream out(file, std::ios::binary | std::ios::trunc);
  out << line << '\n' << std::string(columns_at(line.size()) - line.size() - 1, ' ');
  for (const json* column : columns) {
    Column v = doubles(*column);
    v.resize(t.size(), std::nan(""));
    out.write(reinterpret_cast<const char*>(v.data()), static_cast<std::streamsize>(v.size() * sizeof(double)));
  }
  out.close();
  if (!out) {
    std::error_code ec;
    fs::remove(file, ec);
    throw say("articula.msg.run-not-kept", {{"folder", file.parent_path().string()}});
  }
  return {columns_at(line.size()) + columns.size() * t.size() * sizeof(double), t.size()};
}

// `vars`: null for all of the run.
json read_run(std::ifstream& in, const json& vars) {
  std::string line;
  std::getline(in, line);
  json head = json::parse(line, nullptr, false);
  if (!in || !head.is_object()) throw say("articula.msg.run-gone");
  const std::size_t rows = head["rows"].get<std::size_t>();
  const auto column = [&](std::size_t i) {
    Column v(rows);
    in.seekg(static_cast<std::streamoff>(columns_at(line.size()) + i * rows * sizeof(double)));
    in.read(reinterpret_cast<char*>(v.data()), static_cast<std::streamsize>(rows * sizeof(double)));
    if (!in) throw say("articula.msg.run-gone");
    json out = json::array();
    for (const double x : v) out.push_back(number(x));
    return out;
  };
  std::optional<std::set<std::string>> wanted;
  if (vars.is_array()) {
    wanted.emplace();
    for (const json& name : vars)
      if (name.is_string()) wanted->insert(name.get<std::string>());
  }
  json series = json::object();
  for (std::size_t i = 0; i < head["names"].size(); ++i) {
    const std::string name = head["names"][i];
    if (wanted && !wanted->contains(name)) continue;
    const json& at = head["at"][i];
    series[name] = at.is_array() ? json(std::vector<json>(rows, at[0])) : column(at.get<std::size_t>());
  }
  json out = wanted ? json::object() : std::move(head);
  out.erase("at");
  out.erase("rows");
  out["t"] = column(0);
  out["series"] = std::move(series);
  return out;
}

// Whose run it is.
const std::string& of(const Kept::About& about) { return about.file.empty() ? about.model : about.file; }

}  // namespace

// The folder of this server's runs, made for the user alone; what a killed one left goes first.
fs::path Kept::place() {
  if (!place_.empty()) return place_;
  const fs::path runs = paperboat_home() / "cache" / "articula" / "runs";
  std::error_code ec;
  fs::create_directories(runs, ec);
  clear_left(runs);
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

void Kept::moved(const std::string& from, const std::string& to) {
  if (from == to) return;
  {
    std::lock_guard lock(mutex_);
    moves_.emplace_back(from, to);
    // what a file that was there before left is not this one's
    if (auto gone = runs_.extract(to))
      for (std::size_t n = gone.mapped().size(); n--;) drop(gone.mapped(), n);
    last_.erase(to);
    auto runs = runs_.extract(from);
    if (runs.empty()) return;
    for (Run& run : runs.mapped()) run.about.file = to;
    runs.key() = to;
    runs_.insert(std::move(runs));
    auto last = last_.extract(from);
    last.key() = to;
    last_.insert(std::move(last));
  }
  if (changed) changed(to);
}

void Kept::drop(std::vector<Run>& runs, std::size_t at) {
  std::error_code ec;
  fs::remove(runs[at].file, ec);
  bytes_ -= runs[at].bytes;
  runs.erase(runs.begin() + static_cast<std::ptrdiff_t>(at));
}

json Kept::add(const Began& began, About about, const json& result) {
  Run run{.over = result.value("over", json::object())};
  {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) return nullptr;
    if (const auto own = runs_.find(of(about)); about.unchanged && own != runs_.end() && !own->second.empty())
      if (const Run& last = own->second.back(); last.about.setup == about.setup && last.over == run.over)
        return row(last, about.who);
    run.order = ++made_;
    run.file = place() / (std::to_string(run.order) + ".run");
  }
  // written with no lock held: a large run takes a while, and the lists are asked meanwhile
  const Written written = write_run(run.file, result);
  run.rows = written.rows;
  run.bytes = written.bytes;
  if (const auto f = result.find("failure"); f != result.end() && f->is_object()) {
    run.failure = {{"kind", f->value("kind", "other")}};
    if (f->contains("time")) run.failure["time"] = (*f)["time"];
  }
  std::set<std::string> told;
  {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) {
      std::error_code ec;
      fs::remove(run.file, ec);
      return nullptr;
    }
    for (std::size_t i = began.moves; i < moves_.size(); ++i)
      if (about.file == moves_[i].first) about.file = moves_[i].second;
    run.about = about;
    told.insert(of(about));
    run.n = ++last_[of(about)];
    bytes_ += run.bytes;
    auto& own = runs_[of(about)];
    own.push_back(run);
    if (own.size() > kRuns) drop(own, 0);
    // on a disk that is nearly full they take no more than half of what is left
    std::error_code ec;
    const auto space = fs::space(run.file.parent_path(), ec);
    const std::uintmax_t most = ec ? most_ : std::min(most_, (space.available + bytes_) / 2);
    while (bytes_ > most) {
      auto oldest = runs_.end();
      for (auto it = runs_.begin(); it != runs_.end(); ++it)
        if (!it->second.empty() && it->second[0].order != run.order &&
            (oldest == runs_.end() || it->second[0].order < oldest->second[0].order))
          oldest = it;
      if (oldest == runs_.end()) break;  // the new one alone
      told.insert(oldest->first);
      drop(oldest->second, 0);
    }
  }
  if (changed)
    for (const auto& model : told) changed(model);  // with no lock of ours held: it asks for the list
  return row(run, about.who);
}

json Kept::row(const Run& run, const Person& person) {
  const About& a = run.about;
  json out{{"run", run.n},   {"at", a.at},       {"ms", a.ms},      {"start", a.start},
           {"stop", a.stop}, {"rows", run.rows}, {"over", run.over}};
  if (!run.failure.is_null()) out["failure"] = run.failure;
  if (!a.who.id.empty()) {
    out["who"] = {{"name", a.who.name}, {"color", a.who.color}};
    out["mine"] = a.who.id == person.id;
  }
  return out;
}

json Kept::list(const std::string& of, const Person& person) const {
  std::lock_guard lock(mutex_);
  json out = json::array();
  if (const auto it = runs_.find(of); it != runs_.end())
    for (const Run& run : it->second) out.push_back(row(run, person));
  return out;
}

json Kept::result(const std::string& of, int n, const Person& person, const json& vars) const {
  std::ifstream in;
  json kept;
  {
    std::lock_guard lock(mutex_);
    if (const auto it = runs_.find(of); it != runs_.end())
      if (const auto run = std::ranges::find(it->second, n, &Run::n); run != it->second.end())
        in.open(run->file, std::ios::binary), kept = row(*run, person);
  }
  if (!in.is_open()) throw say("articula.msg.run-gone");
  json out = read_run(in, vars);
  if (!vars.is_array()) out["kept"] = std::move(kept);
  return out;
}

void Kept::clear() {
  std::lock_guard lock(mutex_);
  ++folder_;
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

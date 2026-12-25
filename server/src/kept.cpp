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

// The rows that a picture `points` across shows of `v`: in each stretch the least and the greatest.
void add_turns(std::set<std::size_t>& rows, const Column& v, std::size_t points) {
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

// `vars`: null for all of the run. `points`: 0 for every row. `about`: with `vars`, what the run is about too.
json read_run(std::ifstream& in, const json& vars, std::size_t points, bool about) {
  std::string line;
  std::getline(in, line);
  json head = json::parse(line, nullptr, false);
  if (!in || !head.is_object()) throw say("articula.msg.run-gone");
  const std::size_t rows = head["rows"].get<std::size_t>();
  const auto read = [&](std::size_t i) {
    Column v(rows);
    in.seekg(static_cast<std::streamoff>(columns_at(line.size()) + i * rows * sizeof(double)));
    in.read(reinterpret_cast<char*>(v.data()), static_cast<std::streamsize>(rows * sizeof(double)));
    if (!in) throw say("articula.msg.run-gone");
    return v;
  };
  std::optional<std::set<std::string>> wanted;
  if (vars.is_array()) {
    wanted.emplace();
    for (const json& name : vars)
      if (name.is_string()) wanted->insert(name.get<std::string>());
  }
  const auto asked = [&](std::size_t i) { return !wanted || wanted->contains(head["names"][i].get<std::string>()); };
  std::set<std::size_t> some;  // the rows to answer, when not all
  if (points && rows > 2 * points) {
    some = {0, rows - 1};
    for (std::size_t i = 0; i < head["names"].size(); ++i)
      if (const json& at = head["at"][i]; asked(i) && !at.is_array())
        add_turns(some, read(at.get<std::size_t>()), points);
  }
  const auto column = [&](std::size_t i) {
    const Column v = read(i);
    json out = json::array();
    if (some.empty())
      for (const double x : v) out.push_back(number(x));
    for (const std::size_t row : some) out.push_back(number(v[row]));
    return out;
  };
  json series = json::object();
  for (std::size_t i = 0; i < head["names"].size(); ++i) {
    if (!asked(i)) continue;
    const json& at = head["at"][i];
    series[head["names"][i].get<std::string>()] =
        at.is_array() ? json(std::vector<json>(some.empty() ? rows : some.size(), at[0]))
                      : column(at.get<std::size_t>());
  }
  json out = json::object();
  if (!wanted) {
    out = std::move(head);
    out.erase("at");
    out.erase("rows");
  } else if (about) {
    for (const char* key : {"names", "parameters", "units"})
      if (head.contains(key)) out[key] = std::move(head[key]);
  }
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

void Kept::moved(const std::string& from, const std::string& to, const std::string& model) {
  if (from == to) return;
  {
    std::lock_guard lock(mutex_);
    moves_.push_back({from, to, model});
    // what a file that was there before left is not this one's
    auto gone = runs_.extract(to);
    if (gone)
      for (std::size_t n = gone.mapped().size(); n--;) drop(gone.mapped(), n);
    last_.erase(to);
    if (auto runs = runs_.extract(from)) {
      for (Run& run : runs.mapped()) run.about.file = to, run.about.model = model;
      runs.key() = to;
      runs_.insert(std::move(runs));
      auto last = last_.extract(from);
      last.key() = to;
      last_.insert(std::move(last));
    } else if (!gone) return;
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
  Run run{.over = result.value("over", json::object()), .version = result.value("version", "")};
  {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) return nullptr;
    if (const auto own = runs_.find(of(about)); about.unchanged && own != runs_.end() && !own->second.empty())
      if (const Run& last = own->second.back(); !last.gone && last.about.setup == about.setup && last.over == run.over)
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
      if (about.file == moves_[i].from) about.file = moves_[i].to, about.model = moves_[i].model;
    run.about = about;
    told.insert(of(about));
    run.n = ++last_[of(about)];
    bytes_ += run.bytes;
    auto& own = runs_[of(about)];
    own.push_back(run);
    if (own.size() > kRuns)
      drop(own, static_cast<std::size_t>(std::ranges::min_element(own, &Run::goes_before) - own.begin()));
    // on a disk that is nearly full they take no more than half of what is left
    std::error_code ec;
    const auto space = fs::space(run.file.parent_path(), ec);
    const std::uintmax_t most = ec ? most_ : std::min(most_, (space.available + bytes_) / 2);
    while (bytes_ > most) {
      const Run* first = nullptr;
      for (const auto& [_, all] : runs_)
        for (const Run& other : all)
          if (other.order != run.order && (!first || other.goes_before(*first))) first = &other;
      if (!first) break;  // the new one alone
      const std::string whose = of(first->about);
      told.insert(whose);
      auto& all = runs_[whose];
      drop(all, static_cast<std::size_t>(first - all.data()));
    }
  }
  if (changed)
    for (const auto& whose : told) changed(whose);  // with no lock of ours held: it asks for the list
  return row(run, about.who);
}

json Kept::row(const Run& run, const Person& person) {
  const About& a = run.about;
  json out{{"run", run.n},   {"at", a.at},       {"ms", a.ms},      {"start", a.start},
           {"stop", a.stop}, {"rows", run.rows}, {"over", run.over}};
  if (!run.version.empty()) out["version"] = run.version;
  if (!run.failure.is_null()) out["failure"] = run.failure;
  if (!a.who.id.empty()) {
    out["who"] = {{"name", a.who.name}, {"color", a.who.color}};
    out["mine"] = a.who.id == person.id;
  }
  return out;
}

json Kept::listed(const std::string& of, const Person& person) const {
  json rows = json::array();
  const auto last = last_.find(of);
  json out{{"file", of}, {"next", last == last_.end() ? 1 : last->second + 1}};
  if (const auto it = runs_.find(of); it != runs_.end()) {
    for (const Run& run : it->second)
      if (!run.gone) rows.push_back(row(run, person));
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

void Kept::remove(const std::string& of, const std::vector<int>& runs, bool back) {
  bool any = false;
  {
    std::lock_guard lock(mutex_);
    if (const auto it = runs_.find(of); it != runs_.end())
      for (Run& run : it->second)
        if (run.gone == back && std::ranges::find(runs, run.n) != runs.end()) run.gone = !back, any = true;
  }
  if (any && changed) changed(of);
}

json Kept::result(const std::string& of, int n, const Person& person, const json& vars, int points, bool about) const {
  std::ifstream in;
  json kept;
  {
    std::lock_guard lock(mutex_);
    if (const auto it = runs_.find(of); it != runs_.end())
      if (const auto run = std::ranges::find(it->second, n, &Run::n); run != it->second.end() && !run->gone)
        in.open(run->file, std::ios::binary), kept = row(*run, person);
  }
  if (!in.is_open()) throw say("articula.msg.run-gone");
  json out = read_run(in, vars, static_cast<std::size_t>(std::clamp(points, 0, 10000)), about);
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

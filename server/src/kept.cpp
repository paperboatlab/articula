#include "kept.hpp"

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <fstream>
#include <iostream>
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

// A run's file: a line of JSON, then its columns one after the other, 8 bytes for each row as this computer has them.
// The line is what `simulate` answered but for the curves, with `at`: for each of `names` the column it is in, or [value]
// when it never changes. Two names of the same curve, which models have many of, share a column; column 0 is the time.
// The columns start at the next multiple of 8 after the line.
struct Written {
  std::uintmax_t bytes = 0;
  std::size_t rows = 0;
};

std::uintmax_t columns_at(std::size_t line) { return (line + 1 + 7) / 8 * 8; }

bool same_bytes(const Column& a, const Column& b) {
  return a.size() == b.size() && (a.empty() || !std::memcmp(a.data(), b.data(), a.size() * sizeof(double)));
}

// `full`: hears the file's size when the disk doesn't take it, and then it is written once more.
Written write_run(const fs::path& file, const json& result, const Values& values,
                  const std::function<void(std::uintmax_t)>& full = {}) {
  const json names = result.value("names", json::array());
  json head = json::object();
  for (const auto& [key, value] : result.items())
    if (key != "t" && key != "series") head[key] = value;
  std::vector<std::size_t> columns{0};                             // of `values`, those that are written
  std::unordered_map<std::size_t, std::vector<std::size_t>> seen;  // of `columns`, by their bytes' hash
  json at = json::array();
  for (std::size_t i = 0; i < names.size(); ++i) {
    const Column v = values.column(i + 1);
    const std::string_view bytes(reinterpret_cast<const char*>(v.data()), v.size() * sizeof(double));
    if (!v.empty() &&
        std::ranges::all_of(v, [&](double x) { return x == v[0] || (std::isnan(x) && std::isnan(v[0])); })) {
      at.push_back(json::array({number(v[0])}));
      continue;
    }
    auto& same = seen[std::hash<std::string_view>{}(bytes)];
    const auto it = std::ranges::find_if(same, [&](std::size_t c) { return same_bytes(values.column(columns[c]), v); });
    if (it != same.end()) {
      at.push_back(*it);
      continue;
    }
    same.push_back(columns.size());
    at.push_back(columns.size());
    columns.push_back(i + 1);
  }
  head["at"] = std::move(at);
  head["rows"] = values.rows;
  const std::string line = head.dump(-1, ' ', false, json::error_handler_t::replace);
  const std::uintmax_t bytes = columns_at(line.size()) + columns.size() * values.rows * sizeof(double);
  const auto write = [&] {
    std::ofstream out(file, std::ios::binary | std::ios::trunc);
    out << line << '\n' << std::string(columns_at(line.size()) - line.size() - 1, ' ');
    for (const std::size_t column : columns) {
      const Column v = values.column(column);
      out.write(reinterpret_cast<const char*>(v.data()), static_cast<std::streamsize>(v.size() * sizeof(double)));
    }
    out.close();
    if (out) return true;
    std::error_code ec;
    fs::remove(file, ec);
    return false;
  };
  bool written = write();
  if (!written && full) full(bytes), written = write();
  if (!written) throw say("articula.msg.run-not-kept", {{"folder", file.parent_path().string()}});
  return {bytes, values.rows};
}

// The curves of a run's file, which is open, after its first line of `length` bytes.
Values values_in(const std::shared_ptr<std::ifstream>& in, const json& head, std::size_t length) {
  const std::size_t rows = head.at("rows").get<std::size_t>();
  return {rows, [in, rows, at = head.at("at"), start = columns_at(length)](std::size_t column, std::size_t from,
                                                                           std::size_t count, double* to) {
            std::size_t kept = 0;  // the column in the file
            if (column) {
              const json& one = at.at(column - 1);
              if (one.is_array()) {
                std::fill_n(to, count, number(one[0]));
                return;
              }
              kept = one.get<std::size_t>();
            }
            in->seekg(static_cast<std::streamoff>(start + (kept * rows + from) * sizeof(double)));
            in->read(reinterpret_cast<char*>(to), static_cast<std::streamsize>(count * sizeof(double)));
            if (!*in) throw say("articula.msg.run-gone");
          }};
}

// The first line of a run's file, which is open, and its curves.
std::pair<json, Values> open_run(const std::shared_ptr<std::ifstream>& in) {
  std::string line;
  std::getline(*in, line);
  json head = json::parse(line, nullptr, false);
  if (!*in || !head.is_object()) throw say("articula.msg.run-gone");
  Values values = values_in(in, head, line.size());
  return {std::move(head), std::move(values)};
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

// `vars`: null for all of the run. `points`: 0 for the page's rows, or `all` of them. `about`: with `vars`, what the
// run is about too.
json read_run(const std::shared_ptr<std::ifstream>& in, const json& vars, std::size_t points, bool about, bool all) {
  auto [head, values] = open_run(in);
  const std::size_t rows = values.rows;
  std::optional<std::set<std::string>> wanted;
  if (vars.is_array()) {
    wanted.emplace();
    for (const json& name : vars)
      if (name.is_string()) wanted->insert(name.get<std::string>());
  }
  const auto asked = [&](std::size_t i) { return !wanted || wanted->contains(head["names"][i].get<std::string>()); };
  std::vector<std::size_t> some;  // the rows to answer, when not all
  if (points && rows > 2 * points) {
    std::set<std::size_t> turns{0, rows - 1};
    for (std::size_t i = 0; i < head["names"].size(); ++i)
      if (asked(i) && !head["at"][i].is_array()) add_turns(turns, values.column(i + 1), points);
    some.assign(turns.begin(), turns.end());
  } else if (!points && !all) some = page_rows(rows);
  json series = json::object();
  for (std::size_t i = 0; i < head["names"].size(); ++i)
    if (asked(i)) series[head["names"][i].get<std::string>()] = picked(values, i + 1, some);
  json out = json::object();
  if (!wanted) {
    out = head;
    out.erase("at");
    out.erase("rows");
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

// The results file of a pinned run, copied among the app's kept runs, where the page's results service reaches it: the
// folder has it under a hidden name, which the service opens none of. `held`: the file of one that was taken out of the
// folder, instead. Empty when it can't be copied, and the run is read all the same.
fs::path copied(const Pins& pins, const fs::path& pin, const fs::path& held, std::uint64_t order) {
  const fs::path to = spools() / run_spool() / "pinned" / std::to_string(order);
  const fs::path pbr = fs::path(to).replace_extension(".pbr");
  std::error_code ec;
  try {
    fs::create_directories(to.parent_path(), ec);
    if (!held.empty()) fs::copy_file(held, pbr, fs::copy_options::overwrite_existing);
    else if (!pins.take(pin, to)) return {};
    fs::remove(fs::path(to).replace_extension(".toml"), ec);  // of the form before: the page's service reads the .pbr
    return pbr;
  } catch (const std::exception& e) {
    std::cerr << "articula: the page can't read a pinned run's results file: " << e.what() << '\n';
    fs::remove(pbr, ec);
    return {};
  }
}

// Whose run it is.
const std::string& of(const Kept::About& about) { return about.file.empty() ? about.model : about.file; }

// What a results file holds of a run beside its curves and `simulate`'s answer, until the run is pinned and one is
// written for it: in a file, as the model's own files are in it.
void write_facts(const fs::path& file, const RunFacts& facts, const std::string& setup) {
  json out{{"descriptions", facts.descriptions}, {"initials", facts.initials}, {"discrete", facts.discrete},
           {"components", facts.components},     {"sources", facts.sources},   {"setup", json::object()}};
  if (json asked = json::parse(setup, nullptr, false); asked.is_object()) out["setup"] = std::move(asked);
  std::ofstream(file, std::ios::binary | std::ios::trunc) << out.dump(-1, ' ', false, json::error_handler_t::replace);
}

// The same again, and the setup; nothing of either for a run that has no such file.
std::pair<RunFacts, json> read_facts(const fs::path& file) {
  std::ifstream in(file, std::ios::binary);
  const json all = json::parse(in, nullptr, false);
  if (!all.is_object()) return {{}, json::object()};
  RunFacts facts;
  facts.descriptions = all.value("descriptions", json::object());
  facts.initials = all.value("initials", json::object());
  facts.discrete = all.value("discrete", json::array());
  facts.components = all.value("components", decltype(facts.components){});
  facts.sources = all.value("sources", decltype(facts.sources){});
  return {std::move(facts), all.value("setup", json::object())};
}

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
        run.file.clear();
        forget_results(run.results);
        run.results.clear(), run.results_bytes = 0;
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

// Takes a run's file, and the run with it unless the folder has it.
void Kept::drop(std::vector<Run>& runs, std::size_t at) {
  Run& run = runs[at];
  std::error_code ec;
  if (!run.file.empty()) fs::remove(fs::path(run.file).replace_extension(".facts"), ec);
  fs::remove(run.file, ec);
  forget_results(run.results);
  bytes_ -= run.bytes;
  run.file.clear();
  run.results.clear();
  run.bytes = run.results_bytes = 0;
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
  const std::uintmax_t most = left ? std::min(most_, (*left + bytes_) / 2) : most_;
  while (bytes_ > most) {
    const Run* first = first_to_go(order, copies);
    if (!first) break;  // the new one alone
    let_go(*first, told);
  }
  return told;
}

// Writes the results files, one at a time: each from its run's own file, which is opened here, so it is whole also when
// the run goes meanwhile.
void Kept::write_behind(const std::stop_token& stop) {
  while (true) {
    Waiting job;
    const auto in = std::make_shared<std::ifstream>();
    Write how;
    {
      std::unique_lock lock(mutex_);
      if (!work_.wait(lock, stop, [&] { return !waiting_.empty(); })) return;
      job = std::move(waiting_.front());
      waiting_.pop_front();
      writing_ = true;
      how = write;
      if (const Run* run = job.folder == folder_ ? numbered(job.order) : nullptr;
          job.pinned == Waiting::Pinned::no && run && !run->file.empty())
        in->open(run->file, std::ios::binary);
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
      return run && !run->file.empty();
    };
    std::optional<fs::path> made;
    try {
      if (in->is_open() && how) {
        RunFile run = job.run;
        const Values values = without_own(run.head, open_run(in).second);
        made = how(job.group, run, values, [&] {
          std::lock_guard lock(mutex_);
          return stop.stop_requested() || !wanted();
        });
      }
    } catch (const std::exception& e) {  // the run is as it was, without one
      // once for a model and a reason: one that is too large would be said at every run of it
      if (unwritten_.insert(job.run.model + ": " + e.what()).second)
        std::cerr << "articula: no results file for a run of " << job.run.model << ": " << e.what() << '\n';
    }
    std::set<std::string> told;
    {
      std::lock_guard lock(mutex_);
      if (wanted()) {
        Run& run = *numbered(job.order);
        const std::uintmax_t bytes = made ? folder_bytes(*made) : 0;
        run.bytes = run.bytes - run.results_bytes + bytes;
        bytes_ = bytes_ - run.results_bytes + bytes;
        run.results_bytes = bytes;
        if (made) run.results = *made;
        told = make_room(run.order);
        if (made) told.insert(of(run.about));  // its row says where the file is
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
  {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) return nullptr;
    const fs::path here = place();  // first: a run whose curves went with a lost folder stands for none
    if (const auto own = runs_.find(of(about)); about.unchanged && own != runs_.end() && !own->second.empty())
      // one that was stopped or failed stands for none, and none stands for it
      if (const Run& last = own->second.back(); !last.gone && last.failure.is_null() && !result.contains("failure") &&
                                                last.about.setup == about.setup && last.over == run.over &&
                                                last.about.hand == about.hand)
        return row(last, about.who);
    sweep();
    run.order = ++made_;
    run.file = here / (std::to_string(run.order) + ".run");
  }
  // written with no lock held: a large run takes a while, and the lists are asked meanwhile. A disk that doesn't take
  // it may, once older ones are gone.
  std::set<std::string> told;
  const auto tell = [&] {
    if (changed)
      for (const auto& whose : told) changed(whose);  // with no lock of ours held: it asks for the list
  };
  const auto make_way = [&](std::uintmax_t bytes) {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) return;
    // none goes for a file that all of them together don't make room for
    if (std::optional<std::uintmax_t> left = room()) {
      for (const auto& [_, all] : runs_)
        for (const Run& other : all)
          if (!other.busy) *left += other.bytes;
      if (*left < bytes) return;
    }
    for (std::uintmax_t freed = 0; freed < bytes;) {
      const Run* first = first_to_go(run.order);
      if (!first) break;
      freed += first->bytes;
      let_go(*first, told);
    }
  };
  Written written;
  try {
    written = write_run(run.file, result, values ? *values : values_in(result), make_way);
  } catch (const std::exception&) {
    tell();  // runs went for it all the same
    throw;
  }
  run.rows = written.rows;
  run.bytes = written.bytes;
  if (const auto f = result.find("failure"); f != result.end()) run.failure = failure_row(*f);
  // what a results file holds beside, should the run be pinned
  const fs::path beside = fs::path(run.file).replace_extension(".facts");
  if (!facts.sources.empty() || !facts.components.empty() || !about.setup.empty()) {
    write_facts(beside, facts, about.setup);
    std::error_code ec;  // they are on the disk as the run's own file is, and count with it
    if (const std::uintmax_t more = fs::file_size(beside, ec); !ec) run.bytes += more;
  }
  {
    std::lock_guard lock(mutex_);
    if (began.folder != folder_) {
      std::error_code ec;
      fs::remove(run.file, ec), fs::remove(beside, ec);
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
    // the pinned ones don't count, nor the deleted ones
    const auto counts = [](const Run& r) { return r.pin.empty() && !r.busy && !r.gone; };
    while (static_cast<std::size_t>(std::ranges::count_if(own, counts)) > kRuns)
      drop(own, static_cast<std::size_t>(std::ranges::find_if(own, counts) - own.begin()));  // the oldest
    if (write) {
      // about what its results file will take counts from now on, so the disk doesn't fill past the limit meanwhile
      Run& kept = own.back();
      const json names = result.value("names", json::array());
      kept.results_bytes = run_file_estimate(kept.rows, names.size());
      kept.bytes += kept.results_bytes;
      bytes_ += kept.results_bytes;
      Waiting job{.folder = folder_, .order = kept.order, .group = of(about)};
      for (const auto& [key, value] : result.items())
        if (key != "t" && key != "series") job.run.head[key] = value;
      keep_last(job.run.head);  // as much of what was said as a pinned one keeps: one request takes no more than 64 MiB
      job.run.model = about.model, job.run.at = about.at, job.run.ms = about.ms;
      job.run.start = about.start, job.run.stop = about.stop;
      if (const json setup = json::parse(about.setup, nullptr, false); setup.is_object()) job.run.setup = setup;
      job.run.facts = std::move(facts);
      waiting_.push_back(std::move(job));
      start_writer();
    }
    told.merge(make_room(run.order));
  }
  tell();
  return row(run, about.who);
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
    for (const Run& run : it->second)
      if (!run.gone && !(run.pin.empty() && (lost || (run.file.empty() && !run.held))))
        rows.push_back(row(run, person));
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
      if (run->file.empty()) lost.push_back(one.n);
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
    run->held = wrong && run->file.empty() && fs::exists(fs::path(from).replace_extension(".pbr"), ec);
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
  fs::path scratch, from, was, aside, facts;
  json about;
  std::string file, model;
  int folder = 0;
  {
    std::lock_guard lock(mutex_);
    Run* run = find(of, n);
    if (!run) return;
    if (!pins_) throw say("articula.msg.no-folder-open");
    pins = pins_, folder = folder_, from = run->pin, was = run->was, run->busy = true;
    scratch = place() / ("pin-" + std::to_string(run->order));
    aside = taken(*run), facts = place() / (std::to_string(run->order) + ".facts");
    file = in_folder(run->about.file), model = run->about.model;
    about = row(*run, run->about.who);
    for (const char* key : {"mine", "pinned", "failure", "values", "results"}) about.erase(key);
    about["model"] = model;
    if (!file.empty()) about["file"] = file;
  }
  fs::path pin, kept_aside;
  json more;
  std::exception_ptr wrong;
  try {
    json kept;
    const auto in = open_file_of(of, n, {}, &kept);  // one of another day is read before the folder has it no more
    if (on) {
      auto [head, values] = open_run(in);
      values = without_own(head, std::move(values));
      for (const char* key : kBeside)
        if (head.contains(key)) about[key] = head[key];
      keep_last(about);
      if (about.contains("shapes"))
        for (json& shape : about["shapes"]) for_the_folder(shape);
      json names = json::array();
      for (const json& name : head["names"])
        if (name != "time") names.push_back(name);
      about["names"] = std::move(names);
      std::error_code ec;
      // unpinned a while ago, its file goes back as it was, with all that was written into it
      if (!was.empty() && fs::exists(fs::path(aside).replace_extension(".pbr"), ec)) {
        pin = pins->give_back(was, aside);
        follow_now(*pins, pin, file, model, scratch, bringing_);
      } else {
        const auto [made, setup] = read_facts(facts);
        pin = pins->put(about, head, values, scratch, made, setup).file;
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

// Reads a pinned run of the folder into a file here, when it has none; false: there is no such run.
bool Kept::bring(const std::string& of, int n) {
  const std::lock_guard one(bringing_);
  std::optional<Pins> pins;
  fs::path from, copy, file;
  json more;
  std::uint64_t order = 0;
  int folder = 0;
  bool unreached = false;  // by the page's results service
  {
    std::lock_guard lock(mutex_);
    const Run* run = find(of, n);
    if (!run || (run->pin.empty() && !run->held) || !pins_) return false;
    const fs::path here = place();  // first: a lost folder leaves `file` empty, and what was held went with it
    if (run->pin.empty() && !run->held) return false;
    if (!run->file.empty()) return true;
    pins = pins_, from = run->pin, more = run->more, order = run->order, folder = folder_;
    if (run->held) copy = taken(*run).replace_extension(".pbr");
    file = here / (std::to_string(order) + ".run");
    unreached = run->results.empty();
  }
  const fs::path scratch = fs::path(file).replace_extension(".read");
  auto [result, values] = copy.empty() ? pins->read(from, scratch) : Pins::read_held(copy, scratch);
  if (const auto names = more.find("names"); names != more.end()) give_names(result, *names), more.erase(names);
  result.update(more);
  const Written written = write_run(file, result, values);
  const fs::path results = unreached ? copied(*pins, from, copy, order) : fs::path{};
  std::error_code ec;
  std::lock_guard lock(mutex_);
  Run* run = folder == folder_ ? find(of, n) : nullptr;
  if (!run) {
    fs::remove(file, ec);
    forget_results(results);
    return false;
  }
  if (run->held) run->held = false, forget_copies(*run);
  run->file = file;
  if (!results.empty()) {
    run->results = results;
    run->results_bytes = fs::file_size(results, ec);
    if (ec) run->results_bytes = 0;
  }
  run->bytes = written.bytes + run->results_bytes;
  bytes_ += run->bytes;
  make_room(order, true);  // looking at one costs no run that isn't pinned
  return true;
}

std::shared_ptr<std::ifstream> Kept::open_file_of(const std::string& of, int n, const Person& person, json* kept) {
  const auto in = std::make_shared<std::ifstream>();
  bool brought = false;
  for (int turn = 0; !in->is_open(); ++turn) {
    if (turn && (turn > 2 || !bring(of, n))) throw say("articula.msg.run-gone");
    std::lock_guard lock(mutex_);
    if (const Run* run = find(of, n); run && !run->gone && !run->file.empty())
      in->open(run->file, std::ios::binary), *kept = row(*run, person), brought = turn > 0;
  }
  if (brought && changed) changed(of);  // its row says where the file is now
  return in;
}

json Kept::result(const std::string& of, int n, const Person& person, const json& vars, int points, bool about,
                  bool all) {
  if (all && (!vars.is_array() || std::ranges::none_of(vars, &json::is_string)))
    throw say("articula.msg.bad-request", {{"why", "run_result with all needs vars"}});
  json kept;
  const auto in = open_file_of(of, n, person, &kept);
  json out = read_run(in, vars, static_cast<std::size_t>(std::clamp(points, 0, 10000)), about, all);
  if (!vars.is_array()) out["kept"] = std::move(kept);
  return out;
}

std::pair<std::vector<std::string>, Values> Kept::values(const std::string& of, int n, const json& vars) {
  json kept;
  auto [head, values] = open_run(open_file_of(of, n, {}, &kept));
  std::unordered_map<std::string, std::size_t> column;  // each variable's
  for (std::size_t i = 0; i < head["names"].size(); ++i) column.emplace(head["names"][i].get<std::string>(), i + 1);
  std::vector<std::string> names{"time"};
  std::vector<std::size_t> which{0};
  if (vars.is_array()) {
    for (const json& name : vars)
      if (const auto it = name.is_string() && name.get_ref<const std::string&>() != "time"
                              ? column.find(name.get<std::string>())
                              : column.end();
          it != column.end())
        names.push_back(it->first), which.push_back(it->second);
  } else {
    for (std::size_t i = 0; i < head["names"].size(); ++i)
      if (const auto& name = head["names"][i].get_ref<const std::string&>(); name != "time")
        names.push_back(name), which.push_back(i + 1);
  }
  return {std::move(names), only_columns(std::move(values), std::move(which))};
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

void Kept::forget() {
  ++folder_;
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

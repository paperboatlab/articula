#include "pins.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <map>
#include <optional>
#include <random>
#include <set>
#include <sstream>
#include <string_view>
#include <system_error>
#include <tuple>
#include <utility>
#include <variant>

#include <paperboat/pbr/results.hpp>
#include <toml++/toml.hpp>

#include "articula/said.hpp"
#include "articula/write.hpp"
#include "ops.hpp"

namespace articula {

namespace {

namespace pbr = paperboat::pbr;
using Clock = std::chrono::system_clock;

// ── The .toml: JSON's objects, arrays, words and numbers, but for `at`, a time

toml::date_time to_time(std::int64_t ms) {
  const Clock::time_point t{std::chrono::duration_cast<Clock::duration>(std::chrono::milliseconds(ms))};
  const auto day = std::chrono::floor<std::chrono::days>(t);
  const std::chrono::year_month_day date{day};
  const auto rest = std::chrono::duration_cast<std::chrono::milliseconds>(t - day).count();
  const auto part = [&](std::int64_t of, std::int64_t in) { return static_cast<std::uint8_t>(rest / of % in); };
  return {
      toml::date{static_cast<int>(date.year()), static_cast<unsigned>(date.month()), static_cast<unsigned>(date.day())},
      toml::time{part(3600000, 24), part(60000, 60), part(1000, 60), static_cast<std::uint32_t>(rest % 1000 * 1000000)},
      toml::time_offset{}};
}

std::int64_t to_ms(const toml::date_time& t) {
  const std::chrono::sys_days day{std::chrono::year{t.date.year} / t.date.month / t.date.day};
  const auto minutes = t.time.hour * 60 + t.time.minute - (t.offset ? t.offset->minutes : 0);
  return std::chrono::duration_cast<std::chrono::milliseconds>(day.time_since_epoch()).count() + minutes * 60000LL +
         t.time.second * 1000LL + t.time.nanosecond / 1000000;
}

json to_json(const toml::node& node) {
  if (const auto* table = node.as_table()) {
    json out = json::object();
    for (const auto& [key, value] : *table) out[std::string(key.str())] = to_json(value);
    return out;
  }
  if (const auto* array = node.as_array()) {
    json out = json::array();
    for (const auto& value : *array) out.push_back(to_json(value));
    return out;
  }
  if (const auto* v = node.as_integer()) return v->get();
  if (const auto* v = node.as_floating_point()) return v->get();
  if (const auto* v = node.as_boolean()) return v->get();
  if (const auto* v = node.as_string()) return v->get();
  if (const auto* v = node.as_date_time()) return to_ms(v->get());
  return nullptr;
}

struct Scratch {
  fs::path file;
  ~Scratch() {
    std::error_code ec;
    fs::remove(file, ec);
  }
};

fs::path ending(const fs::path& file, const char* with) { return fs::path(file).replace_extension(with); }

using What = files::Beneath::What;

// Why it failed, without where the folder is on this computer: a guest reads it too.
std::string why(const std::exception& e) {
  const auto* system = dynamic_cast<const fs::filesystem_error*>(&e);
  return system ? system->code().message() : e.what();
}

// `stem`, or with the first of -2, -3, … that neither of its two files has in `folder`.
std::string free_name(const files::Beneath& folder, const std::string& stem) {
  std::string name = stem;
  for (int n = 2; folder.in(name + ".pbr").what() != What::nothing || folder.in(name + ".toml").what() != What::nothing;
       ++n)
    name = stem + "-" + std::to_string(n);
  return name;
}

constexpr std::uintmax_t kMostAbout = std::uintmax_t{16} << 20;  // of what says which run a pin is

// What a results file says of the run it pins, by the part Articula put in it; none for one without.
std::optional<json> own_of(const files::Beneath& file) {
  try {
    if (file.what() != What::file) return std::nullopt;
    const pbr::Container container = pbr::Container::open(file.at());
    if (!container.has(kRunPart) || container.size(kRunPart) > kMostAbout) return std::nullopt;
    json about = json::parse(container.read(kRunPart));
    if (!about.is_object()) return std::nullopt;
    // the model and the file it has since that was renamed or moved (follow)
    if (const pbr::Value* all = container.manifest.find("extensions"))
      if (const pbr::Value* ours = all->find("articula"))
        for (const char* key : {"model", "file"})
          if (const pbr::Value* v = ours->find(key); v && v->is_string()) about[key] = v->as_string();
    return about;
  } catch (const std::exception&) {  // not a results file, or somebody wrote something else there
    return std::nullopt;
  }
}

double number(const pbr::Datum& cell) {
  if (const auto* v = std::get_if<double>(&cell)) return *v;
  if (const auto* v = std::get_if<std::int64_t>(&cell)) return static_cast<double>(*v);
  if (const auto* v = std::get_if<bool>(&cell)) return *v ? 1 : 0;
  return std::nan("");
}

// What the first table of `results` holds: the names and units of its columns as the file's signals say them, the time
// first, their ids and how many rows.
Stored table_in(const pbr::Results& results) {
  if (results.tables.empty()) return {{{"names", {"time"}}}, {"t"}, 0};
  const pbr::Value& table = *results.tables.front();
  const std::string id = table.string_or("id");
  auto rows = results.rows(id);
  std::map<std::string, const pbr::Value*> of;  // each column's signal
  for (const pbr::Value* signal : results.signals)
    if (signal->string_or("table") == id)
      for (const std::string& column : pbr::element_ids(*signal)) of.emplace(column, signal);
  json names{"time"}, units = json::object();
  for (std::size_t i = 1; i < rows.ids().size(); ++i) {
    const std::string& column = rows.ids()[i];
    std::string name = column;
    if (const auto it = of.find(column); it != of.end()) {
      const pbr::Value& signal = *it->second;
      // a signal of one column may have a name of its own, a vector's elements have theirs
      if (column == signal.string_or("id")) name = signal.string_or("name", column);
      if (const std::string unit = signal.string_or("unit"); !unit.empty()) units[name] = unit;
    }
    names.push_back(std::move(name));
  }
  std::vector<pbr::Datum> row;
  std::size_t count = 0;
  if (const pbr::Value* said = table.find("rows"); said && said->is_integer())
    count = static_cast<std::size_t>(std::max<std::int64_t>(0, said->as_int()));
  else
    for (auto once = results.rows(id); once.next(row);) ++count;
  json out{{"names", std::move(names)}};
  if (!units.empty()) out["units"] = std::move(units);
  return {std::move(out), rows.ids(), count};
}

// The `names`, `units` and values of a results file's first table, column 0 the time and column i that of names[i - 1].
using Numbers = std::pair<json, Values>;

Numbers numbers_of(const fs::path& file, const fs::path& scratch) {
  const pbr::Results results = pbr::Results::open(file);
  Stored table = table_in(results);
  if (results.tables.empty()) return {std::move(table.head), {}};
  auto rows = results.rows(results.tables.front()->string_or("id"));
  std::vector<pbr::Datum> row;
  const std::size_t width = table.ids.size();
  Values values = values_by_rows(table.rows, width, scratch, [&](double* out) {
    if (!rows.next(row)) return false;
    for (std::size_t c = 0; c < width; ++c) out[c] = number(row[c]);
    return true;
  });
  std::vector<std::size_t> which{0};
  for (std::size_t i = 0; i < width; ++i) which.push_back(i);
  return {std::move(table.head), only_columns(std::move(values), std::move(which))};
}

// Whether two reads are of the same run, to the last number.
bool same(const Numbers& a, const Numbers& b) {
  if (a.first != b.first || a.second.rows != b.second.rows) return false;
  constexpr std::size_t kRows = 4096;
  std::vector<double> one(kRows), other(kRows);
  for (std::size_t c = 0; c <= a.first.at("names").size(); ++c)
    for (std::size_t from = 0; a.second.rows && from < a.second.rows; from += kRows) {
      const std::size_t count = std::min(kRows, a.second.rows - from);
      a.second.read(c, from, count, one.data()), b.second.read(c, from, count, other.data());
      for (std::size_t i = 0; i < count; ++i)
        if (one[i] != other[i] && !(std::isnan(one[i]) && std::isnan(other[i]))) return false;
    }
  return true;
}

std::string title_of(const json& about) {
  return about.at("model").get<std::string>() + ", Run " + std::to_string(about.at("run").get<int>());
}

// A run as a results file at `target`, outside the folder: all that a kept one holds, and `about` as Articula's part.
void write_pin(const fs::path& target, const json& about, const json& result, const Values& values,
               const RunFacts& facts, const json& setup) {
  RunFile run{.head = result,
              .model = about.at("model").get<std::string>(),
              .at = about.at("at").get<std::int64_t>(),
              .ms = about.value("ms", std::int64_t{0}),
              .start = about.value("start", 0.0),
              .stop = about.value("stop", 0.0),
              .setup = setup,
              .facts = facts};
  // what was said, as much of it as is kept
  for (const char* key : kBeside)
    if (about.contains(key)) run.head[key] = about[key];
  pbr::Value manifest = results_manifest(run);
  manifest.set("title", pbr::Value(title_of(about)));
  pbr::ResultsWriter writer(target, std::move(manifest));
  try {
    fill_results(writer, run, about.dump(-1, ' ', false, json::error_handler_t::replace), values, [] { return false; });
    writer.close(pbr::Form::zip);
  } catch (...) {
    writer.abort();
    throw;
  }
}

// As `paperboat pbr convert` left it, which made the pinned runs of the form before: a table and nothing added since.
bool untouched(const fs::path& file) {
  const pbr::Container container = pbr::Container::open(file);
  const pbr::Value* results = container.manifest.find("results");
  return pbr::marks(container.manifest).empty() && !(results && results->find("view")) &&
         std::ranges::all_of(container.parts, [](const auto& part) { return part.second.role == "table"; });
}

// A copy that didn't come through, in the system's words.
fs::filesystem_error failed(bool read) {
  return {"copy", std::make_error_code(read ? std::errc::io_error : std::errc::no_space_on_device)};
}

void copy(std::ifstream in, const fs::path& to) {
  std::ofstream out(to, std::ios::binary | std::ios::trunc);
  out << in.rdbuf();
  out.close();
  if (!out || !in) throw failed(!in);
}

// `made` whole beside `there` under a hidden name, from which one step puts it there. The name is this server's alone:
// two never write into one file.
files::Beneath half_of(const fs::path& made, const files::Beneath& there) {
  static const unsigned seed = std::random_device{}();
  static std::atomic<unsigned> serial{0};
  files::Beneath half = there.beside("." + there.at().filename().string() + "." + std::to_string(seed) + "-" +
                                     std::to_string(serial++) + ".new");
  std::ofstream out = half.write();
  std::ifstream in(made, std::ios::binary);
  out << in.rdbuf();
  out.close();
  if (!out || !in) {
    half.remove();
    throw failed(!in);
  }
  return half;
}

// A half file that did not take its place goes.
struct Unplaced {
  std::optional<files::Beneath> half;
  ~Unplaced() {
    try {
      if (half) half->remove();
    } catch (const std::runtime_error&) {}  // the disk is gone
  }
};

// What a server that ended on the way left beside the pinned run `name`: nobody writes it, as the run is held.
void sweep(const files::Beneath& folder, const std::string& name) {
  const std::string of = "." + name + ".";
  for (const auto& entry : folder.list())
    if (entry.what == What::file && entry.name.starts_with(of) && entry.name.ends_with(".new"))
      folder.in(entry.name).remove();
}

// What a pinned run is held by: a name that no file has, as the mark of a results file's own would be its writer's
// folder.
fs::path held_by(const fs::path& pbr) { return fs::path(pbr) += ".pin"; }

// Held while a new file takes the old one's place, so that none reads it meanwhile; nothing without a lock.
std::unique_lock<std::mutex> off(std::mutex* reading) {
  return reading ? std::unique_lock(*reading) : std::unique_lock<std::mutex>();
}

}  // namespace

// Letters, digits and _ as they are, and the dots between them. All else as -41, so 'a/b' and '..' are one folder's name
// here, and one that Windows keeps for itself (con, nul) isn't.
std::string folder_of(const std::string& model) {
  static const std::set<std::string, std::less<>> windows = [] {
    std::set<std::string, std::less<>> out{"con", "prn", "aux", "nul"};
    for (char n = '1'; n <= '9'; ++n) out.insert(std::string("com") + n), out.insert(std::string("lpt") + n);
    return out;
  }();
  std::string first = model.substr(0, model.find('.'));
  std::ranges::transform(first, first.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  std::string out;
  for (std::size_t i = 0; i < model.size(); ++i) {
    const auto c = static_cast<unsigned char>(model[i]);
    const bool word = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
    const bool dot = c == '.' && i > 0 && i + 1 < model.size() && model[i - 1] != '.';
    if ((word || dot) && !(i == 0 && windows.contains(first))) {
      out += model[i];
      continue;
    }
    char hex[4];
    std::snprintf(hex, sizeof hex, "-%02X", c);
    out += hex;
  }
  return out;
}

std::string Pins::in_folder(const fs::path& file) const { return file.lexically_relative(root_).generic_string(); }

files::Beneath Pins::at(const fs::path& file) const { return files::Beneath::under(root_, in_folder(file)); }

std::vector<Pins::Pin> Pins::list() const {
  std::vector<Pin> out;
  const auto add = [&](const files::Beneath& folder, const std::string& name) {
    const files::Beneath pbr = folder.in(name), toml = pbr.beside(name.substr(0, name.size() - 4) + ".toml");
    if (pbr.what() != What::file) return;
    const bool old = toml.what() == What::file;
    std::optional<json> about = own_of(pbr);
    if (!about) {
      if (!old || toml.bytes() > kMostAbout) return;
      about = to_json(toml::parse(toml.whole()));
    }
    if (about->at("model").get<std::string>().empty() || about->at("run").get<int>() < 1 ||
        !about->at("at").is_number() || !about->at("rows").is_number())
      return;
    if (std::ranges::all_of(std::initializer_list<const char*>{"over", "parameters", "failure", "who"},
                            [&](const char* key) { return !about->contains(key) || (*about)[key].is_object(); }))
      out.push_back({pbr.at(), std::move(*about), old});
  };
  try {
    const files::Beneath all = at(dir_);
    for (const auto& folder : all.list())
      if (folder.what == What::folder)
        for (const auto& entry : all.in(folder.name).list()) {
          if (entry.what != What::file || !entry.name.ends_with(".pbr") || entry.name.starts_with('.')) continue;
          try {
            add(all.in(folder.name), entry.name);
          } catch (const std::exception&) {  // no TOML, or not of a run
          }
        }
  } catch (const std::exception&) {  // a link is on the way there: none of it is this folder's
  }
  std::ranges::sort(out, {}, [](const Pin& p) {
    return std::tuple(p.about["at"].get<std::int64_t>(), p.about["run"].get<int>(), p.file.stem());  // -2 comes second
  });
  return out;
}

Pins::Pin Pins::put(const json& about, const fs::path& results, const fs::path& scratch) const {
  const std::string model = folder_of(about.at("model").get<std::string>());
  const std::string run = std::to_string(about.at("run").get<int>());
  // the run's number and when it began, to the second: numbers begin again with each session
  const toml::date_time began = to_time(about.at("at").get<std::int64_t>());
  std::ostringstream stem;
  stem << "run-" << run << '-' << began.date << '-';
  char clock[8];
  std::snprintf(clock, sizeof clock, "%02d%02d%02d", began.time.hour, began.time.minute, began.time.second);
  stem << clock;
  // written in the cache, and then put where it stays
  const Scratch made{ending(scratch, ".pbr")};
  std::optional<files::Beneath> half;
  try {
    const files::Beneath folder = at(dir_ / model);
    const std::string name = free_name(folder, stem.str());
    const std::string title = title_of(about);
    pbr::rewrite(results, made.file, [&](pbr::Value& manifest) { manifest.set("title", pbr::Value(title)); },
                 {{kRunPart, about.dump(-1, ' ', false, json::error_handler_t::replace)}});
    folder.make_folder();
    const files::Beneath there = folder.in(name + ".pbr");
    half = half_of(made.file, there);
    if (!half->rename_new(there)) throw say("articula.msg.already-exists", {{"path", in_folder(there.at())}});
    return {there.at(), about};
  } catch (const std::exception& e) {
    const std::string said = why(e);
    try {
      if (half) half->remove();
    } catch (const std::exception&) {  // a link took its folder's place meanwhile, or the disk is gone
    }
    throw say("articula.msg.not-pinned", {{"why", said}});
  }
}

Stored Pins::read(const fs::path& file, const fs::path& to) const {
  const fs::path pbr = ending(to, ".pbr");
  try {
    const files::Beneath pinned = at(file);
    if (pinned.what() != What::file) throw say("articula.msg.no-file", {{"path", in_folder(file)}});
    copy(pinned.read(), pbr);
    return table_in(pbr::Results::open(pbr));
  } catch (const std::exception& e) {
    std::error_code ec;
    fs::remove(pbr, ec);
    throw say("articula.msg.pin-unread", {{"path", in_folder(file)}, {"why", why(e)}});
  }
}

Stored Pins::read_copy(const fs::path& pbr) {
  try {
    return table_in(pbr::Results::open(pbr));
  } catch (const std::exception& e) {
    throw say("articula.msg.pin-unread", {{"path", pbr.filename().string()}, {"why", why(e)}});
  }
}

void Pins::follow(const fs::path& file, const std::string& in_folder, const std::string& model, const fs::path& scratch,
                  std::mutex* reading) const {
  const files::Beneath pbr = at(file);
  if (pbr.what() != What::file) return;
  FileHold held(held_by(pbr.at()));
  held.keep();
  make_one(held, file, scratch, reading);         // one of the form before is made one file as it is written
  const std::optional<json> about = own_of(pbr);  // looked at with the hold: what another server did is done
  if (!about) return;
  if (about->value("model", "") == model && about->value("file", "") == in_folder) return;  // it says so: as it is
  pbr::Value ours;
  ours.set("model", pbr::Value(model)), ours.set("file", pbr::Value(in_folder));
  pbr::ResultsPatch patch{.title = model + ", Run " + std::to_string(about->value("run", 0))};
  patch.extensions["articula"] = std::move(ours);
  sweep(at(file.parent_path()), file.filename().string());
  const Scratch made{ending(scratch, ".pbr")};
  pbr::patch_results(pbr.at(), made.file, patch, {.app = "articula", .app_version = ARTICULA_VERSION});
  Unplaced renamed{half_of(made.file, pbr)};
  if (about_to_replace) about_to_replace(pbr.at());
  const auto lock = off(reading);
  held.check();
  if (pbr.what() != What::file) return;  // deleted meanwhile, by another program
  renamed.half->rename(pbr);
  renamed.half.reset();
}

bool Pins::convert(const fs::path& file, const fs::path& scratch, std::mutex* reading) const {
  const files::Beneath pbr = at(file);
  if (pbr.what() != What::file || pbr.beside(file.stem().string() + ".toml").what() != What::file) return false;
  // a folder that takes nothing is found out here, before the work
  FileHold held(held_by(pbr.at()));
  held.keep();
  return make_one(held, file, scratch, reading);
}

bool Pins::make_one(const FileHold& held, const fs::path& file, const fs::path& scratch, std::mutex* reading) const {
  const files::Beneath pbr = at(file), toml = pbr.beside(file.stem().string() + ".toml");
  const auto old = [&] { return pbr.what() == What::file && toml.what() == What::file; };
  if (!old()) return false;  // or another server made it one while this one waited
  sweep(at(file.parent_path()), file.filename().string());
  Unplaced one;
  if (!own_of(pbr)) {
    const json about = to_json(toml::parse(toml.whole()));
    const Scratch made{ending(scratch, ".pbr")};
    const Numbers was = numbers_of(pbr.at(), ending(scratch, ".values"));
    if (untouched(pbr.at())) write_pin(made.file, about, was.first, was.second, {}, json::object());
    // what another app added stays with it
    else
      pbr::rewrite(pbr.at(), made.file, {}, {{kRunPart, about.dump(-1, ' ', false, json::error_handler_t::replace)}});
    one.half = half_of(made.file, pbr);
    // read back from the folder before the old one goes
    bool reads = false;
    try {
      reads = own_of(*one.half) && same(was, numbers_of(one.half->at(), ending(scratch, ".again")));
    } catch (const std::exception&) {}
    if (!reads)
      throw say("articula.msg.cannot-write", {{"path", in_folder(file)}, {"why", "it does not read back as it was"}});
  }
  if (about_to_replace) about_to_replace(pbr.at());
  const auto lock = off(reading);
  held.check();
  if (!old()) return false;  // deleted meanwhile, by another program
  if (one.half) {
    one.half->rename(pbr);
    one.half.reset();
  }
  toml.remove();
  return true;
}

bool Pins::take(const fs::path& file, const fs::path& to) const {
  try {
    const files::Beneath pbr = at(file);
    if (pbr.what() == What::nothing) return false;
    copy(pbr.read(), ending(to, ".pbr"));
    const files::Beneath toml = pbr.beside(file.stem().string() + ".toml");
    if (toml.what() != What::nothing) copy(toml.read(), ending(to, ".toml"));
    else fs::remove(ending(to, ".toml"));
    return true;
  } catch (const std::exception& e) {
    throw say("articula.msg.cannot-write", {{"path", in_folder(file)}, {"why", why(e)}});
  }
}

fs::path Pins::give_back(const fs::path& file, const fs::path& from) const {
  std::optional<files::Beneath> there;
  const auto neither = [&] {
    try {
      if (there) there->remove();
    } catch (const std::exception&) {  // the disk is gone
    }
  };
  try {
    const files::Beneath folder = at(file.parent_path());
    folder.make_folder();
    const std::string name = free_name(folder, file.stem().string());
    for (const char* kind : {".pbr", ".toml"}) {
      const fs::path held = ending(from, kind);
      if (std::string_view(kind) == ".toml" && !fs::exists(held)) continue;  // it had none
      const files::Beneath one = folder.in(name + kind), half = half_of(held, one);
      if (!half.rename_new(one)) {
        half.remove();
        throw say("articula.msg.already-exists", {{"path", in_folder(one.at())}});
      }
      if (!there) there = one;
    }
    return folder.in(name + ".pbr").at();
  } catch (const Said&) {
    neither();
    throw;
  } catch (const std::exception& e) {
    neither();
    throw say("articula.msg.cannot-write", {{"path", in_folder(file)}, {"why", why(e)}});
  }
}

void Pins::take_in(const fs::path& old) const {
  const auto stays = [](const std::string& what, const std::exception& e) {
    std::cerr << "articula: a pinned run stays in " << what << ": " << e.what() << '\n';
  };
  try {
    const files::Beneath from = at(old), to = at(dir_);
    for (const auto& model : from.list()) {
      if (model.what != What::folder) continue;
      const files::Beneath had = from.in(model.name), has = to.in(model.name);
      for (const auto& entry : had.list()) try {
          if (entry.what == What::file && entry.name.ends_with(".pbr")) {
            const std::string stem = entry.name.substr(0, entry.name.size() - 4);
            const files::Beneath pbr = had.in(entry.name);
            if (had.in(stem + ".toml").what() != What::nothing || !own_of(pbr)) continue;
            has.make_folder();
            pbr.rename_new(has.in(free_name(has, stem) + ".pbr"));
          }
          if (entry.what != What::file || !entry.name.ends_with(".toml")) continue;
          const std::string stem = entry.name.substr(0, entry.name.size() - 5);
          const files::Beneath pbr = had.in(stem + ".pbr"), toml = had.in(entry.name);
          if (pbr.what() != What::file) {
            // a crash between the two moves: its .pbr is over there already, alone
            if (has.in(stem + ".pbr").what() == What::file && has.in(entry.name).what() == What::nothing)
              toml.rename_new(has.in(entry.name));
            continue;
          }
          has.make_folder();
          const std::string name = free_name(has, stem);
          if (!pbr.rename_new(has.in(name + ".pbr"))) continue;
          bool moved = false;
          try {
            moved = toml.rename_new(has.in(name + ".toml"));
          } catch (const std::exception& e) {
            stays(in_folder(had.at()), e);
          }
          if (!moved) has.in(name + ".pbr").rename_new(pbr);  // both, or neither
        } catch (const std::exception& e) {
          stays(in_folder(had.at()), e);
        }
      std::error_code ec;
      if (had.list().empty()) fs::remove(had.at(), ec);  // while it is empty
    }
  } catch (const std::exception& e) {  // a link is on the way
    stays(in_folder(old), e);
  }
}

void Pins::remove(const fs::path& file) const {
  const auto refuse = [&](const std::string& said) {
    throw say("articula.msg.cannot-write", {{"path", in_folder(file)}, {"why", said}});
  };
  try {
    // the .toml first: a .pbr alone is no pinned run
    const files::Beneath pbr = at(file), toml = pbr.beside(file.stem().string() + ".toml");
    // not in the middle of another server's step, which would put the file back
    const FileHold held(held_by(pbr.at()));
    std::optional<std::string> about;
    if (toml.what() == What::file) {
      about = toml.whole();
      if (!toml.remove()) refuse("it can't be deleted");
    }
    if (pbr.what() == What::file && !pbr.remove()) {
      if (about) toml.put(*about, {.only_new = true});  // both, or neither
      refuse("it can't be deleted");
    }
  } catch (const Unwritten& e) {  // without where the folder is: a guest reads it too
    refuse(e.why);
  } catch (const Said&) {
    throw;
  } catch (const std::exception& e) {
    refuse(why(e));
  }
}

}  // namespace articula

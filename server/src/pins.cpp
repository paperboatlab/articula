#include "pins.hpp"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <optional>
#include <set>
#include <sstream>
#include <string_view>
#include <system_error>
#include <tuple>
#include <utility>

#include <toml++/toml.hpp>

#include "articula/said.hpp"
#include "articula/write.hpp"
#include "ops.hpp"
#include "text.hpp"

namespace articula {

namespace {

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

toml::table to_table(const json& object);
toml::array to_array(const json& values);

// Calls `put` with the TOML of `value`; not at all for null, which TOML hasn't.
template <typename Put>
void as_toml(const json& value, Put&& put) {
  if (value.is_object()) put(to_table(value));
  else if (value.is_array()) put(to_array(value));
  else if (value.is_boolean()) put(value.get<bool>());
  else if (value.is_number_integer()) put(value.get<std::int64_t>());
  else if (value.is_number()) put(value.get<double>());
  else if (value.is_string()) put(value.get<std::string>());
}

toml::table to_table(const json& object) {
  toml::table out;
  for (const auto& [key, value] : object.items())
    as_toml(value, [&](auto&& x) { out.insert_or_assign(key, std::forward<decltype(x)>(x)); });
  return out;
}

toml::array to_array(const json& values) {
  toml::array out;
  for (const json& value : values) as_toml(value, [&](auto&& x) { out.push_back(std::forward<decltype(x)>(x)); });
  return out;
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

// ── The numbers as CSV, which `paperboat pbr` makes the .pbr of, and gives back: a first column `t (s)`, then a column
// for each variable, its unit in brackets after its name

std::string cell(const std::string& s) {
  if (s.find_first_of(",\"\n\r") == std::string::npos) return s;
  std::string out = "\"";
  for (const char c : s) out += c == '"' ? std::string("\"\"") : std::string(1, c);
  return out + '"';
}

void write_csv(const fs::path& file, const json& result) {
  const json &t = result.at("t"), &series = result.at("series");
  const json units = result.value("units", json::object());
  std::ofstream out(file, std::ios::binary | std::ios::trunc);
  out << "t (s)";
  std::vector<const json*> columns;
  for (const json& name : result.at("names")) {
    const auto& n = name.get_ref<const std::string&>();
    if (n == "time") continue;
    const auto unit = units.find(n);
    const bool has = unit != units.end() && unit->is_string() && !unit->get_ref<const std::string&>().empty();
    // Paperboat takes a last (…) for the unit: `der(x)` without one says so
    const std::string said = has ? unit->get<std::string>() : std::string();
    out << ',' << cell(has || n.ends_with(')') ? n + " (" + said + ")" : n);
    columns.push_back(&series.at(n));
  }
  out << '\n';
  // the shortest digits that read back the same; nothing where there is no number
  const auto number = [&](const json& v) {
    if (v.is_boolean()) out << (v.get<bool>() ? '1' : '0');
    else if (v.is_number()) out << v.dump();
  };
  for (std::size_t row = 0; row < t.size(); ++row) {
    number(t[row]);
    for (const json* column : columns) {
      out << ',';
      if (row < column->size()) number((*column)[row]);
    }
    out << '\n';
  }
  out.close();
  if (!out) throw say("articula.msg.cannot-write", {{"path", file.filename().string()}, {"why", "the disk is full"}});
}

// "load.w (rad/s)" is load.w, and rad/s. A 'quoted (one)' has its brackets inside its quotes.
std::pair<std::string, std::string> name_and_unit(const std::string& head) {
  bool quoted = false;
  for (std::size_t i = 0; i < head.size(); ++i) {
    if (head[i] == '\\' && quoted) ++i;
    else if (head[i] == '\'') quoted = !quoted;
    else if (!quoted && head.compare(i, 2, " (") == 0 && head.back() == ')')
      return {head.substr(0, i), head.substr(i + 2, head.size() - i - 3)};
  }
  return {head, ""};
}

json read_csv(const fs::path& file) {
  const std::string text = read_whole(file);
  std::vector<std::vector<json>> columns;
  json names = json::array(), units = json::object();
  std::size_t at = 0;
  // one cell and whether its row ends with it
  const auto next = [&](std::string& out) {
    out.clear();
    if (at < text.size() && text[at] == '"') {
      for (++at; at < text.size(); ++at) {
        if (text[at] != '"') out += text[at];
        else if (at + 1 < text.size() && text[at + 1] == '"') out += '"', ++at;
        else break;
      }
      ++at;
    }
    while (at < text.size() && text[at] != ',' && text[at] != '\n') {
      if (text[at] != '\r') out += text[at];
      ++at;
    }
    return at >= text.size() || text[at++] == '\n';
  };
  std::string one;
  for (bool end = false; !end;) {
    end = next(one);
    const auto [name, unit] = name_and_unit(one);
    names.push_back(columns.empty() ? "time" : name);
    if (!columns.empty() && !unit.empty()) units[name] = unit;
    columns.emplace_back();
  }
  while (at < text.size())
    for (std::size_t i = 0;; ++i) {
      const bool end = next(one);
      double v = 0;
      const bool is = double_from_chars(one.data(), one.data() + one.size(), v).ec == std::errc() && std::isfinite(v);
      if (i < columns.size()) columns[i].push_back(is ? json(v) : json());
      if (!end) continue;
      for (++i; i < columns.size(); ++i) columns[i].emplace_back();
      break;
    }
  json series = json::object();
  for (std::size_t i = 0; i < columns.size(); ++i) series[names[i].get<std::string>()] = columns[i];
  json out{{"t", std::move(columns[0])}, {"series", std::move(series)}, {"names", std::move(names)}};
  if (!units.empty()) out["units"] = std::move(units);
  return out;
}

std::string as_text(const json& about) {
  toml::table table = to_table(about);
  table.insert_or_assign("at", to_time(about.at("at").get<std::int64_t>()));
  std::ostringstream text;
  text << "# A run that is pinned in Articula. Its curves are in the .pbr beside it.\n" << table << '\n';
  return text.str();
}

struct Scratch {
  fs::path file;
  ~Scratch() {
    std::error_code ec;
    fs::remove(file, ec);
  }
};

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

constexpr std::uintmax_t kMostAbout = std::uintmax_t{16} << 20;  // of a .toml that is read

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
    const files::Beneath file = folder.in(name), pbr = file.beside(name.substr(0, name.size() - 5) + ".pbr");
    if (pbr.what() != What::file || file.bytes() > kMostAbout) return;
    json about = to_json(toml::parse(file.whole()));
    if (about.at("model").get<std::string>().empty() || about.at("run").get<int>() < 1 || !about.at("at").is_number() ||
        !about.at("rows").is_number())
      return;
    if (std::ranges::all_of(std::initializer_list<const char*>{"over", "parameters", "failure", "who"},
                            [&](const char* key) { return !about.contains(key) || about[key].is_object(); }))
      out.push_back({pbr.at(), std::move(about)});
  };
  try {
    const files::Beneath all = at(dir_);
    for (const auto& folder : all.list())
      if (folder.what == What::folder)
        for (const auto& entry : all.in(folder.name).list()) {
          if (entry.what != What::file || !entry.name.ends_with(".toml")) continue;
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

Pins::Pin Pins::put(const json& about, const json& result, const fs::path& scratch) const {
  const std::string model = folder_of(about.at("model").get<std::string>());
  const std::string run = std::to_string(about.at("run").get<int>());
  // the run's number and when it began, to the second: numbers begin again with each session
  const toml::date_time began = to_time(about.at("at").get<std::int64_t>());
  std::ostringstream stem;
  stem << "run-" << run << '-' << began.date << '-';
  char clock[8];
  std::snprintf(clock, sizeof clock, "%02d%02d%02d", began.time.hour, began.time.minute, began.time.second);
  stem << clock;
  // Paperboat works in the cache alone (it writes nowhere below .paperboat), and the file is then put where it stays
  const Scratch csv{scratch}, made{fs::path(scratch).replace_extension(".pbr")};
  std::optional<files::Beneath> there;
  try {
    const files::Beneath folder = at(dir_ / model);
    const std::string name = free_name(folder, stem.str());
    write_csv(csv.file, result);
    // in the shell's quotes, with nothing in it that they don't hold
#ifdef _WIN32
    const std::string quote = "\"";
#else
    const std::string quote = "'";
#endif
    paperboat_json("pbr convert " + quoted_folder(csv.file.string()) + " --out " + quoted_folder(made.file.string()) +
                       " --title " + quote + model + ", Run " + run + quote,
                   "pbr convert");
    folder.make_folder();
    const auto put = [&](const std::string& ending, const std::string& bytes) {
      const files::Beneath file = folder.in(name + ending);
      if (!file.put(bytes, {.only_new = true}))
        throw say("articula.msg.already-exists", {{"path", in_folder(file.at())}});
      return file;
    };
    there = put(".pbr", read_whole(made.file));
    put(".toml", as_text(about));
    return {there->at(), about};
  } catch (const std::exception& e) {
    const std::string said = why(e);
    try {
      if (there) there->remove();
    } catch (const std::exception&) {  // a link took its folder's place meanwhile, or the disk is gone
    }
    throw say("articula.msg.not-pinned", {{"why", said}});
  }
}

namespace {

// The numbers of a results file, by way of a copy of it at `scratch`: Paperboat reads nothing below .paperboat.
json numbers_of(const std::string& pbr, const fs::path& scratch) {
  const Scratch csv{scratch}, copy{fs::path(scratch).replace_extension(".pbr")};
  write_file(copy.file, pbr);
  paperboat_json(
      "pbr export " + quoted_folder(copy.file.string()) + " --as csv --out " + quoted_folder(csv.file.string()),
      "pbr export");
  return read_csv(csv.file);
}

}  // namespace

json Pins::read(const fs::path& file, const fs::path& scratch) const {
  try {
    const files::Beneath pinned = at(file);
    if (pinned.what() != What::file) throw say("articula.msg.no-file", {{"path", in_folder(file)}});
    return numbers_of(pinned.whole(), scratch);
  } catch (const std::exception& e) {
    throw say("articula.msg.pin-unread", {{"path", in_folder(file)}, {"why", why(e)}});
  }
}

json Pins::read_held(const fs::path& pbr, const fs::path& scratch) {
  try {
    return numbers_of(read_whole(pbr), scratch);
  } catch (const std::exception& e) {
    throw say("articula.msg.pin-unread", {{"path", pbr.filename().string()}, {"why", why(e)}});
  }
}

void Pins::follow(const fs::path& file, const std::string& in_folder, const std::string& model) const {
  const files::Beneath toml = at(file).beside(file.stem().string() + ".toml");
  if (toml.what() != What::file) return;
  json about = to_json(toml::parse(toml.whole()));
  if (about.value("model", "") == model && about.value("file", "") == in_folder) return;  // it says so: as it is
  about["model"] = model, about["file"] = in_folder;
  toml.put(as_text(about));
}

bool Pins::take(const fs::path& file, const fs::path& to) const {
  try {
    const files::Beneath pbr = at(file);
    if (pbr.what() == What::nothing) return false;
    write_file(fs::path(to).replace_extension(".pbr"), pbr.whole());
    const files::Beneath toml = pbr.beside(file.stem().string() + ".toml");
    if (toml.what() != What::nothing) write_file(fs::path(to).replace_extension(".toml"), toml.whole());
    else fs::remove(fs::path(to).replace_extension(".toml"));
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
    for (const char* ending : {".pbr", ".toml"}) {
      const fs::path held = fs::path(from).replace_extension(ending);
      if (std::string_view(ending) == ".toml" && !fs::exists(held)) continue;  // it had none
      const files::Beneath one = folder.in(name + ending);
      if (!one.put(read_whole(held), {.only_new = true}))
        throw say("articula.msg.already-exists", {{"path", in_folder(one.at())}});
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
    std::optional<std::string> about;
    if (toml.what() == What::file) {
      about = toml.whole();
      if (!toml.remove()) refuse("it can't be deleted");
    }
    if (pbr.what() == What::file && !pbr.remove()) {
      if (about) toml.put(*about, {.only_new = true});  // both, or neither
      refuse("it can't be deleted");
    }
  } catch (const Said&) {
    throw;
  } catch (const std::exception& e) {
    refuse(why(e));
  }
}

}  // namespace articula

#include "run_file.hpp"

#include <algorithm>
#include <cmath>
#include <ctime>
#include <set>

#include <paperboat/pbr/service_writer.hpp>

#include "ops.hpp"

namespace articula {

namespace {

namespace pbr = paperboat::pbr;
namespace fs = std::filesystem;
using json = nlohmann::json;
using V = pbr::Value;

constexpr std::size_t kBlock = std::size_t{1} << 19;  // numbers held at a time

std::string utc(std::int64_t ms) {
  const std::time_t seconds = static_cast<std::time_t>(ms / 1000);
  std::tm tm{};
#ifdef _WIN32
  gmtime_s(&tm, &seconds);
#else
  gmtime_r(&seconds, &tm);
#endif
  char text[32];
  std::strftime(text, sizeof text, "%Y-%m-%dT%H:%M:%SZ", &tm);
  return text;
}

V table_of(std::initializer_list<std::pair<const char*, V>> keys) {
  V out;
  for (const auto& [key, value] : keys) out.set(key, value);
  return out;
}

// A setting of the setup, as the manifest writes it.
std::optional<V> value_of(const json& v) {
  if (v.is_boolean()) return V(v.get<bool>());
  if (v.is_number_integer()) return V(v.get<std::int64_t>());
  if (v.is_number()) return V(v.get<double>());
  if (v.is_string()) return V(v.get<std::string>());
  if (v.is_array()) {
    std::vector<V> items;
    for (const json& one : v)
      if (auto item = value_of(one)) items.push_back(std::move(*item));
    return V::array(std::move(items));
  }
  return std::nullopt;
}

// A signal's id holds no bracket, and `t` is the table's time: each variable's id, in order. Its own name stays its name.
std::vector<std::string> ids_of(const json& names) {
  std::vector<std::string> ids{"t"};
  std::set<std::string> taken{"t"};
  for (const json& name : names) {
    std::string base = name.get<std::string>();
    std::ranges::replace(base, '[', '(');
    std::ranges::replace(base, ']', ')');
    std::string id = base;
    for (int n = 2; !taken.insert(id).second; ++n) id = base + "_" + std::to_string(n);
    ids.push_back(std::move(id));
  }
  return ids;
}

pbr::Parameter parameter(const char* kind, const std::string& name, const json& value, const json& facts_text,
                         const std::string& unit) {
  pbr::Parameter p{.kind = kind, .name = name};
  if (value.is_boolean()) p.value = value.get<bool>(), p.type = "bool";
  else if (value.is_number()) p.value = value.get<double>(), p.type = "f64";
  else if (value.is_string()) p.value = value.get<std::string>(), p.type = "text";
  if (!unit.empty()) p.unit = unit;
  if (const auto d = facts_text.find(name); d != facts_text.end()) p.description = d->get<std::string>();
  return p;
}

V manifest_of(const RunFile& f, const std::vector<std::string>& ids) {
  const json& head = f.head;
  const bool failed = head.contains("failure");
  const bool stopped = failed && head["failure"].value("kind", "") == "stopped";
  V run = table_of({{"id", V("run-" + std::to_string(f.at))},
                    {"status", V(stopped  ? "stopped"
                                 : failed ? "failed"
                                          : "finished")},
                    {"started", V::datetime(utc(f.at))},
                    {"finished", V::datetime(utc(f.at + f.ms))},
                    {"start", V(f.start)},
                    {"stop", V(f.stop)}});
  // every setting of the setup, the solver and its tolerance under the names the format has for them
  V solver;
  for (const auto& [key, value] : f.setup.items()) {
    if (key == "model" || key == "from" || key == "start" || key == "stop" || key == "vars") continue;
    if (const auto v = value_of(value)) solver.set(key == "method" ? "name" : key == "tolerance" ? "rtol" : key, *v);
  }
  if (head.contains("over") && !head["over"].empty()) {
    std::vector<V> over;
    for (const auto& [name, _] : head["over"].items()) over.emplace_back(name);
    solver.set("overridden", V::array(std::move(over)));
  }
  std::set<std::string> discrete;
  for (const json& name : f.facts.discrete) discrete.insert(name.get<std::string>());
  const json names = head.value("names", json::array()), units = head.value("units", json::object());
  std::vector<V> signals;
  for (std::size_t i = 0; i < names.size(); ++i) {
    const std::string name = names[i].get<std::string>();
    V signal = table_of({{"id", V(ids[i + 1])}, {"table", V("main")}});
    // the kit makes its tree of the path, else of the id: said only where the two differ, as an array's elements
    if (ids[i + 1] != name) signal.set("name", V(name)), signal.set("path", V(name));
    if (const auto u = units.find(name); u != units.end()) signal.set("unit", V(u->get<std::string>()));
    if (const auto d = f.facts.descriptions.find(name); d != f.facts.descriptions.end())
      signal.set("description", V(d->get<std::string>()));
    if (discrete.contains(name)) signal.set("interpolation", V("hold"));
    signals.push_back(std::move(signal));
  }
  V results = table_of({{"model", V(f.model)}, {"run", run}, {"solver", solver}});
  if (!signals.empty()) results.set("signal", V::array(std::move(signals)));
  V manifest = table_of({{"title", V(f.model)},
                         {"created", V::datetime(utc(f.at))},
                         {"origin", table_of({{"app", V("articula")}, {"app_version", V(ARTICULA_VERSION)}})},
                         {"results", results}});
  std::vector<V> components;
  for (const auto& [name, version] : f.facts.components)
    components.push_back(table_of(
        {{"kind", V(name == "OpenModelica" ? "runtime" : "library")}, {"name", V(name)}, {"version", V(version)}}));
  if (!components.empty()) manifest.set("component", V::array(std::move(components)));
  // A manifest is 16 MiB at most (container.md), and the writer adds its parts and the sources: of a model with very many
  // variables the descriptions give way.
  const std::size_t room = pbr::kManifestLimit - (std::size_t{64} << 10) - f.facts.sources.size() * 512;
  if (!names.empty() && pbr::dump_manifest(manifest).size() > room)
    for (V& signal : manifest.find("results")->find("signal")->items()) signal.erase("description");
  // said before a row is written, of which there may be millions (paperboat#1157)
  if (!names.empty() && pbr::dump_manifest(manifest).size() > room)
    throw pbr::Error(std::to_string(names.size()) + " variables are more than a results file holds");
  return manifest;
}

// What omc said: while it translated, and while it ran.
std::vector<pbr::LogLine> log_of(const json& head) {
  std::vector<pbr::LogLine> out;
  for (const auto& [key, source] : {std::pair{"messages", "omc"}, std::pair{"said", "simulation"}})
    if (const auto all = head.find(key); all != head.end())
      for (const json& one : *all) {
        pbr::LogLine line{.source = source, .text = one.value("text", "")};
        if (const std::string level = one.value("level", ""); !level.empty()) line.level = level;
        out.push_back(std::move(line));
      }
  if (head.contains("failure"))
    out.push_back({.level = "error", .source = "simulation", .text = head["failure"].value("text", "")});
  return out;
}

}  // namespace

pbr::Value results_manifest(const RunFile& run) {
  return manifest_of(run, ids_of(run.head.value("names", json::array())));
}

bool fill_results(pbr::RunWriter& w, const RunFile& run, const std::string& own, const Values& values,
                  const std::function<bool()>& cancelled) {
  const json names = run.head.value("names", json::array());
  const std::vector<std::string> ids = ids_of(names);
  w.add(kRunPart, own, "application/json", "extension");
  for (const auto& [path, text] : run.facts.sources) w.source(path, text, {}, "model");
  const json parameters = run.head.value("parameters", json::object()), units = run.head.value("units", json::object());
  std::vector<pbr::Parameter> rows;
  for (const auto& [name, one] : parameters.items())
    rows.push_back(
        parameter("parameter", name, one.value("value", json()), run.facts.descriptions, one.value("unit", "")));
  for (const auto& [name, value] : run.facts.initials.items())
    rows.push_back(parameter("initial", name, value, run.facts.descriptions, units.value(name, "")));
  // what drove the model's inputs, as it was asked
  const json inputs = run.setup.value("inputs", json::object());
  for (const auto& [name, one] : inputs.items())
    rows.push_back({.kind = "setting", .name = "input." + name, .value = one.dump(), .type = "text"});
  if (!rows.empty()) w.parameters(rows);
  if (const auto log = log_of(run.head); !log.empty()) w.log(log);
  if (!names.empty()) {
    auto& table = w.open_table("main", ids);
    const std::size_t width = ids.size(), block = std::max<std::size_t>(1, kBlock / width);
    std::vector<double> held(block * width);
    std::vector<pbr::Datum> row(width);
    for (std::size_t from = 0; from < values.rows && !cancelled(); from += block) {
      const std::size_t count = std::min(block, values.rows - from);
      for (std::size_t c = 0; c < width; ++c) values.read(c, from, count, held.data() + c * block);
      for (std::size_t r = 0; r < count; ++r) {
        for (std::size_t c = 0; c < width; ++c) {
          const double v = held[c * block + r];
          if (std::isfinite(v)) row[c] = v;
          else row[c] = std::monostate{};  // no number: a gap
        }
        table.append(row);
      }
    }
  }
  return !cancelled();
}

std::uintmax_t run_file_estimate(std::size_t rows, std::size_t columns) {
  return std::uintmax_t{18} * rows * (columns + 1);  // a number's digits and its comma
}

std::optional<fs::path> write_run_file(const pbr::Client& service, const std::string& spool, const std::string& group,
                                       const RunFile& run, const Values& values,
                                       const std::function<bool()>& cancelled) {
  // the server keeps the number of its runs itself (kept.hpp): the service's own is as high as it goes
  pbr::ServiceWriter w(service, {.spool = spool, .name = run.model, .keep = 1000, .group = group},
                       results_manifest(run));
  // given up, or failed on the way: nothing of it stays, which would be read as a run that stopped
  struct Unless {
    pbr::ServiceWriter* made;
    ~Unless() {
      if (made) try {
          made->abort();
        } catch (const std::exception&) {  // the service is gone, and tells of it on the next write
        }
    }
  } unfinished{&w};
  if (!fill_results(w, run, run.head.dump(-1, ' ', false, json::error_handler_t::replace), values, cancelled))
    return std::nullopt;
  w.close(pbr::Form::folder);
  unfinished.made = nullptr;
  return paperboat_home() / "cache" / "pbr" / "spool" / spool / w.path();
}

}  // namespace articula

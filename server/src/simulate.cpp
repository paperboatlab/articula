// Simulate: build the model once, run it with its inputs and overrides, read its results and why a run failed, Cancel;
// the MultiBody shapes.

#include "columns.hpp"
#include "ops.hpp"
#include "rig.hpp"
#include "shared.hpp"
#include "partial.hpp"
#include "run_log.hpp"
#include "shape_files.hpp"
#include "state.hpp"

#include "common.hpp"
#include "articula/posix.hpp"
#include "articula/guard.hpp"
#include "articula/write.hpp"

namespace articula {

// A variable that OpenModelica made for itself ($cse9, $DER.x, der($STATESET1.x)): a $ outside a quoted name, which
// nobody can write.
bool omc_own(std::string_view name) {
  bool quoted = false;
  for (std::size_t i = 0; i < name.size(); ++i)
    if (quoted && name[i] == '\\') ++i;
    else if (name[i] == '\'') quoted = !quoted;
    else if (!quoted && name[i] == '$') return true;
  return false;
}

namespace {

// A run as a page hears it: without those. The run's own files keep them.
void for_the_page(json& run) {
  if (const auto names = run.find("names"); names != run.end())
    for (auto it = names->begin(); it != names->end();)
      it = omc_own(it->get_ref<const std::string&>()) ? names->erase(it) : std::next(it);
  for (const char* key : {"series", "units"})
    if (const auto all = run.find(key); all != run.end())
      for (auto it = all->begin(); it != all->end();) it = omc_own(it.key()) ? all->erase(it) : std::next(it);
}

// A CSV header's cells: quoted ones may hold commas ("R.T[1,1]").
std::vector<std::string> csv_cells(const std::string& line) {
  std::vector<std::string> out(1);
  bool quoted = false;
  for (const char c : line) {
    if (c == '"') quoted = !quoted;
    else if (c == ',' && !quoted) out.emplace_back();
    else if (c != '\r') out.back() += c;
  }
  return out;
}

// One CSV row of numbers; NaN and infinity become null (JSON has neither).
std::vector<json> numbers(const std::string& line) {
  std::vector<json> out;
  std::stringstream row(line);
  for (std::string cell; std::getline(row, cell, ',');) {
    const double v = std::strtod(cell.c_str(), nullptr);
    out.push_back(std::isfinite(v) ? json(v) : json());
  }
  return out;
}

/// The attributes of one tag of omc's XML, as they are written there.
std::map<std::string_view, std::string_view> attributes(std::string_view tag) {
  std::map<std::string_view, std::string_view> out;
  for (std::size_t at = tag.find_first_of(" \n"); at != std::string_view::npos;) {
    const auto name = tag.find_first_not_of(" \n", at);
    const auto open = tag.find('"', at);
    if (open == std::string_view::npos) break;
    const auto close = tag.find('"', open + 1);
    if (close == std::string_view::npos) break;
    out[tag.substr(name, tag.find_first_of(" =", name) - name)] = tag.substr(open + 1, close - open - 1);
    at = close + 1;
  }
  return out;
}

std::string unescaped(std::string_view text) {
  std::string out(text);
  static const std::pair<std::string_view, std::string_view> entities[] = {
      {"&#39;", "'"}, {"&#34;", "\""}, {"&lt;", "<"}, {"&gt;", ">"}, {"&amp;", "&"}};
  for (const auto& [entity, c] : entities)
    for (std::size_t i = 0; (i = out.find(entity, i)) != std::string::npos; ++i) out.replace(i, entity.size(), c);
  return out;
}

/**
 * Puts right what a run's columns, read from omc's .mat, lack or have wrong. <model>_init.xml, which the build writes
 * next to the file, says what each variable is.
 * - The file lists a variable that is another name of a parameter with the parameters (#548): with u held at 1,
 *   `y = k * u` is k to omc. It gets a column.
 * - The file has a row for each Boolean that is the opposite of another, but omc 1.27 doesn't write those of a
 *   parameter's opposites, so they and the ones after them are read from a wrong row (#555). An opposite is 1 minus
 *   the Boolean it is the opposite of, which is in the file, whatever the variable filter says.
 */
Values complete(Omc& omc, const std::string& mat, std::vector<std::string>& names, Values raw) {
  if (names.empty()) return raw;
  std::map<std::string, std::size_t> column;  // each variable's, by its name as the file writes it
  for (std::size_t i = 0; i < names.size(); ++i) column.emplace(names[i], i);
  std::set<std::string> left;
  const std::string all =
      trim(omc.call("readSimulationResultVars(" + quote(mat) + ", readParameters=true, openmodelicaStyle=true)"));
  if (all.starts_with('{') && all.ends_with('}'))
    for (const auto& cell : csv_cells(all.substr(1, all.size() - 2)))
      if (!column.contains(trim(cell))) left.insert(trim(cell));

  struct Constant {
    std::string name, cref;  // the variable, and what its value is read from
    bool opposite;
  };
  std::vector<Constant> constants;
  std::vector<std::pair<std::size_t, std::size_t>> opposites;  // columns: an opposite, and what it is the opposite of
  const auto written = [](std::string cref) {
    std::erase(cref, ' ');
    return cref;
  };
  std::ifstream file(mat.substr(0, mat.size() - 8) + "_init.xml");
  const std::string xml((std::istreambuf_iterator<char>(file)), {});
  for (std::size_t at = 0; (at = xml.find("<ScalarVariable\n", at)) != std::string::npos;) {
    const auto end = xml.find('>', at);
    auto tag = attributes(std::string_view(xml).substr(at, end - at));
    at = end;
    if (tag["variability"] == "parameter") continue;
    const std::string cref = unescaped(tag["name"]), name = written(cref);
    const auto own = column.find(name);
    if (own == column.end() && !left.contains(name)) continue;
    if (tag["classType"] == "bAli" && tag["alias"] == "negatedAlias") {
      const std::string root = unescaped(tag["aliasVariable"]);
      const auto of = column.find(written(root));
      if (own != column.end() && of != column.end()) opposites.emplace_back(own->second, of->second);
      else constants.push_back({name, root, true});
    } else if (own == column.end()) constants.push_back({name, cref, false});
  }

  if (opposites.empty() && constants.empty()) return raw;
  struct Source {
    enum Kind { kRaw, kOpposite, kConstant } kind = kRaw;
    std::size_t col = 0;
    double value = 0.0;
  };
  std::vector<Source> sources(names.size());
  for (std::size_t i = 0; i < sources.size(); ++i) sources[i] = {.kind = Source::kRaw, .col = i};
  for (const auto& [to, from] : opposites) sources[to] = {.kind = Source::kOpposite, .col = from};
  if (!constants.empty()) {
    std::string asked;
    for (const auto& c : constants)
      asked += (asked.empty() ? "val(" : ", val(") + c.cref + ", 0.0, " + quote(mat) + ")";
    const std::string values = trim(omc.call("{" + asked + "}"));
    auto row = numbers(values.substr(std::min<std::size_t>(1, values.size())));
    const bool read = row.size() == constants.size();
    row.resize(constants.size());
    for (std::size_t i = 0; i < row.size(); ++i) {
      const auto& [name, cref, opposite] = constants[i];
      // a value omc doesn't tell is none, rather than a wrong one
      const json value = !read ? json() : opposite && row[i].is_number() ? json(1 - row[i].get<double>()) : row[i];
      const double v = value.is_number() ? value.get<double>() : std::nan("");
      if (const auto own = column.find(name); own != column.end())
        sources[own->second] = {.kind = Source::kConstant, .value = v};
      else if (read) {
        names.push_back(name);
        sources.push_back({.kind = Source::kConstant, .value = v});
      }
    }
  }
  const std::size_t rows = raw.rows;
  return {rows, [read = std::move(raw.read), sources = std::move(sources)](std::size_t col, std::size_t from,
                                                                           std::size_t count, double* to) {
            const Source& s = sources[col];
            if (s.kind == Source::kConstant) {
              std::fill_n(to, count, s.value);
              return;
            }
            read(s.col, from, count, to);
            if (s.kind == Source::kOpposite)
              for (std::size_t i = 0; i < count; ++i) to[i] = std::isfinite(to[i]) ? 1.0 - to[i] : std::nan("");
          }};
}

/**
 * Which of a run's variables the setup's variable filter keeps, as omc reads one: the whole name matches, and all do
 * when it is no regular expression; and the time. omc also writes what a kept variable is another name of.
 */
std::vector<bool> kept(Omc& omc, const std::string& filter, const std::vector<std::string>& names) {
  std::string list = quote("");  // matches whenever the filter can be read
  for (const auto& name : names) list += ", " + quote(name);
  const std::string said =
      omc.call("{regexBool(name, " + quote("^(" + filter + ")$|^$") + ") for name in {" + list + "}}");
  const auto cells = csv_cells(said.substr(std::min<std::size_t>(1, said.size())));
  std::vector<bool> out(names.size(), true);
  if (cells.size() == names.size() + 1 && trim(cells[0]).starts_with("true"))
    for (std::size_t i = 0; i < names.size(); ++i)
      // a name in quotes is listed without its spaces: as omc filtered it
      out[i] = names[i] == "time" || names[i].find('\'') != std::string::npos || trim(cells[i + 1]).starts_with("true");
  return out;
}

// A test stimulus for a top-level input, as Modelica: {kind: constant|step|ramp|sine, k, t0, f}.
std::string stimulus(const json& s, bool boolean) {
  const auto num = [&](const char* key, double fallback) {
    const double v = s.contains(key) && s[key].is_number() ? s[key].get<double>() : fallback;
    if (!std::isfinite(v)) throw say("articula.msg.stimulus-number", {{"name", key}});
    std::ostringstream out;
    out.precision(17);
    out << v;
    return "(" + out.str() + ")";
  };
  const std::string kind = s.value("kind", "constant");
  const std::string k = num("k", 0), t0 = num("t0", 0);
  if (boolean) return kind == "constant" ? (s.value("k", 0.0) != 0 ? "true" : "false") : "time >= " + t0;
  if (kind == "constant") return k;
  if (kind == "step") return "if time >= " + t0 + " then " + k + " else 0";
  if (kind == "ramp") return "if time >= " + t0 + " then " + k + " * (time - " + t0 + ") else 0";
  if (kind == "sine") return k + " * sin(2 * 3.141592653589793 * " + num("f", 1) + " * time)";
  throw say("articula.msg.bad-request", {{"why", "stimulus is constant, step, ramp or sine, not " + kind}});
}

// An input of the model as it is built: one for each element of an array and each field of a record.
struct Input {
  std::string name;     // u, x[2], p.a
  std::string base;     // u, x, p: a stimulus is set for this
  std::string type;     // Real, Integer or Boolean, which take a stimulus; "" for any other
  std::string value;    // what it is held at without one; "" for one the model gives a value
  bool as_omc = false;  // omc holds it there by itself, in a run of the model alone
};

// Whether a variable of `cls`, its own or a base's, may be an input. Most models have none, and this is quick to ask;
// which of them are inputs, only the model as it is built says.
bool may_have_inputs(Omc& omc, const std::string& cls, std::set<std::string>& seen) {
  for (const auto& c : parse_value(omc.call("getComponents(" + cls + ")")).items) {
    if (c.size() < 11 || c[3].atom == "protected") continue;
    if (c[10].atom == "input") return true;
    if (seen.insert(c[0].atom).second && omc.call("isConnector(" + c[0].atom + ")") == "true") return true;
  }
  for (const auto& base : parse_value(omc.call("getInheritedClasses(" + cls + ")")).items)
    if (!base.atom.empty() && seen.insert(base.atom).second && may_have_inputs(omc, base.atom, seen)) return true;
  return false;
}

// Where what starts at `i` of Modelica text ends: a string, a 'quoted name', a bracket with all in it, or a character.
std::size_t past(std::string_view text, std::size_t i) {
  const char c = text[i++];
  if (c == '"' || c == '\'') {
    while (i < text.size() && text[i] != c) i += text[i] == '\\' ? 2U : 1U;
    ++i;
  } else if (c == '(' || c == '[' || c == '{') {
    while (i < text.size() && text[i] != ')' && text[i] != ']' && text[i] != '}') i = past(text, i);
    ++i;
  }
  return std::min(i, text.size());
}

// `text` from `at` up to the first of `ends` outside strings, names and brackets, or to its end.
std::string_view up_to(std::string_view text, std::size_t at, std::string_view ends) {
  std::size_t end = at;
  while (end < text.size() && ends.find(text[end]) == std::string_view::npos) end = past(text, end);
  return text.substr(at, end - at);
}

struct Declared {
  std::string name, type, start;
  bool valued;  // the model gives it a value
};

// The inputs in `flat`, the model as instantiateModel prints it: `  input Real x[2](unit = "V", start = 5.0) = 3.0;`
// for each. The model is the last class there, after the functions it calls; its equations start at column 0.
std::vector<Declared> declared_inputs(std::string_view flat) {
  std::vector<Declared> out;
  const std::size_t last = flat.rfind("\nclass ");
  constexpr std::string_view lead = "  input ";
  for (std::size_t i = last == std::string_view::npos ? 0 : last + 1; i < flat.size(); i = past(flat, i)) {
    if (flat[i] != '\n') continue;
    if (i + 1 < flat.size() && flat[i + 1] != ' ') break;
    if (flat.substr(i + 1, lead.size()) != lead) continue;
    const std::string_view line = up_to(flat, i + 1 + lead.size(), ";");
    const std::string_view type = up_to(line, 0, " "), name = up_to(line, std::min(type.size() + 1, line.size()), " (");
    std::size_t at = std::min(type.size() + 1 + name.size(), line.size());
    std::string start;
    if (at < line.size() && line[at] == '(') {
      const std::size_t end = past(line, at);
      for (++at; at < end;) {
        const std::string_view one = up_to(line.substr(0, end - 1), at, ",");
        if (const auto attribute = split_named(one); attribute && attribute->first == "start")
          start = attribute->second;
        at += one.size() + 1;
      }
      at = end;
    }
    out.push_back({std::string(name), std::string(type), start, trim(line.substr(at)).starts_with("=")});
  }
  return out;
}

// The elements of a class in getModelInstance's JSON.
const json& elements_of(const json& cls) {
  static const json none = json::array();
  const auto at = cls.find("elements");
  return at == cls.end() || !at->is_array() ? none : *at;
}

// The type of the component `name` (x[2], p.a) of a class there, its own or a base's; null when it has none.
const json* type_of(const json& cls, std::string_view name) {
  const std::string_view first = up_to(name, 0, "[.");
  for (const json& e : elements_of(cls)) {
    if (e.value("$kind", "") == "component" && e.value("name", "") == first && e.contains("type")) {
      const std::string_view rest = up_to(name, first.size(), ".");
      return first.size() + rest.size() == name.size()
                 ? &e["type"]
                 : type_of(e["type"], name.substr(first.size() + rest.size() + 1));
    }
    if (e.value("$kind", "") == "extends" && e.contains("baseClass"))
      if (const json* type = type_of(e["baseClass"], name)) return type;
  }
  return nullptr;
}

// The enumeration that a type there is in the end: DigitalInput is Logic.
std::string enumeration_name(const json& type) {
  for (const json& e : elements_of(type))
    if (e.value("$kind", "") == "extends" && e.contains("baseClass") && e["baseClass"].is_object())
      return enumeration_name(e["baseClass"]);
  return type.value("name", "");
}

// Whether the component `name` of a class there can't be given another value: it is declared final, or a part or a base
// is modified with one that is. `over`: the modifiers around the class.
bool is_final(const json& cls, std::string_view name, const std::vector<const json*>& over = {}) {
  const std::string first(up_to(name, 0, "[."));
  std::vector<const json*> inner;
  for (const json* m : over) {
    if (!m->is_object() || !m->contains(first)) continue;
    const json& own = m->at(first);
    if (own.is_object() && own.value("final", false)) return true;
    inner.push_back(&own);
  }
  for (const json& e : elements_of(cls)) {
    if (e.value("$kind", "") == "component" && e.value("name", "") == first) {
      if (e.value("prefixes", json::object()).value("final", false)) return true;
      if (e.contains("modifiers")) inner.push_back(&e["modifiers"]);
      const std::string_view rest = up_to(name, first.size(), ".");
      return first.size() + rest.size() < name.size() && e.contains("type") &&
             is_final(e["type"], name.substr(first.size() + rest.size() + 1), inner);
    }
    if (e.value("$kind", "") == "extends" && e.contains("baseClass")) {
      auto with = over;
      if (e.contains("modifiers")) with.push_back(&e["modifiers"]);
      if (is_final(e["baseClass"], name, with)) return true;
    }
  }
  return false;
}

// The start values of `inputs` as numbers, true, false or an enumeration's value: omc works out what is calculated from
// parameters, in a class that extends the model and has it evaluate them. Only right after a call that evaluated the
// model, with omc kept since (Omc::alone).
std::vector<Declared> with_starts_evaluated(Omc& omc, const std::string& model, std::vector<Declared> inputs) {
  std::string asked;
  for (std::size_t n = 0; n < inputs.size(); ++n) {
    const Declared& i = inputs[n];
    if (i.start.empty() || i.start == "true" || i.start == "false" || parse_num(i.start)) continue;
    const bool enumeration = i.type.starts_with("enumeration(");
    asked += "  parameter " + (enumeration ? "Integer" : i.type) + " ArticulaStart" + std::to_string(n) + " = " +
             (enumeration ? "Integer(" + i.start + ")" : i.start) + " annotation(Evaluate = true);\n";
  }
  if (asked.empty()) return inputs;
  // that call was judged (guard.hpp), and these are the model's own words; judged by itself, their class would be code
  // that nobody has allowed
  const AskedToRun judged;
  const std::string name = "ArticulaStartValues";
  const Omc::Undo drop(omc, "deleteClass(" + name + ")");
  if (omc.call("loadString(" + quote("model " + name + "\n  extends " + model + ";\n" + asked + "end " + name + ";\n") +
               ")") != "true")
    return inputs;
  auto evaluated = declared_inputs(text_of(omc.call("instantiateModel(" + name + ")", std::chrono::minutes(2))));
  return evaluated.size() == inputs.size() ? evaluated : inputs;
}

// The model's top-level inputs, each held at its start value, else at 0. In a run of the model alone omc does so too, but
// drops the value the model gives one, and a start value it has to calculate runs at 0 or stops the run.
std::vector<Input> top_inputs(Omc& omc, const std::string& model) {
  std::vector<Input> out;
  std::set<std::string> seen;
  if (!may_have_inputs(omc, model, seen)) return out;
  const auto alone = omc.alone();
  const auto written = declared_inputs(text_of(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2))));
  const auto declared = with_starts_evaluated(omc, model, written);
  json instance;
  for (std::size_t n = 0; n < declared.size(); ++n) {
    const Declared& i = declared[n];
    if (i.type == "Clock") continue;
    Input input{
        .name = i.name, .base = std::string(up_to(i.name, 0, "[.")), .type = "", .value = i.start, .as_omc = true};
    if (i.type == "String") {
      if (i.start.empty()) input.value = "\"\"";
    } else if (i.type.starts_with("enumeration(")) {
      // 0, where omc holds one without a start value, is none of its values: at its '0', else its first. The flat model
      // leaves out which enumeration it is.
      if (i.start.empty()) {
        if (instance.is_null())
          instance = json::parse(text_of(omc.call("getModelInstance(" + model + ")")), nullptr, false);
        const json* type = type_of(instance, i.name);
        if (!type) continue;
        const std::string_view values = std::string_view(i.type).substr(12);
        const auto zero = values.find("'0'");
        input.value =
            enumeration_name(*type) + "." + std::string(up_to(values, zero == std::string_view::npos ? 0 : zero, ",)"));
        input.as_omc = false;
      }
    } else {
      input.type = i.type;
      if (i.start.empty()) input.value = i.type == "Boolean" ? "false" : "0";
    }
    if (i.start != written[n].start) input.as_omc = false;
    if (i.valued) input.value.clear(), input.as_omc = false;
    out.push_back(std::move(input));
  }
  omc.errors();  // the run says them again
  return out;
}

// --- a run's processes -------------------------------------------------------------------------
// omc compiles a model (make, gcc, ld) and runs its executable in its own work folder. Natively
// and in podman on Linux these show among the user's processes (/proc; libproc on macOS): how
// Simulate tells compiling from simulating, and how Cancel stops them. A podman machine's processes
// are in its VM, not here. A run's own are those omc started that work in this session's work folder
// itself (posix::processes_in): every container calls its work folder the same, and a shell of the
// user's may sit in this one (articula#425). omc and a container's init are left alone.

struct RunProc {
  int pid;
  bool simulator;  // the model's executable (in the work folder), not the compiler
};

std::vector<RunProc> run_processes(const Omc& omc) {
  std::vector<RunProc> out;
#ifndef _WIN32
  static const std::set<std::string> keep = {"omc",    "catatonit", "tini", "docker-init",
                                             "conmon", "podman",    "sh",   "bash"};
  for (const auto& p : posix::processes_in(omc.workdir()))
    if (!keep.contains(p.name) && posix::started_by(p, "omc")) out.push_back({p.pid, p.exe.starts_with(p.cwd + "/")});
#else
  (void)omc;
#endif
  return out;
}

}  // namespace

/** Ends `work` (Stops), a simulation or an export: what it has going in omc's work folder is stopped until its call of
    omc is through (make starts the next step), and its next call isn't made. No other call begins while a stop is on its
    way (Omc::ending), so nothing of the next run is stopped (articula#415), nor what another person has omc do, for which
    this work waits. With no work: whatever omc is at that no person can stop by itself, for a second.
    In a container that is paperboatd's job alone (runtime.cancel), and nothing is signalled here; natively, and with a
    paperboatd that can't, the run's own processes are ended here. When none shows (Windows, a podman machine whose
    paperboatd can't, or omc itself is busy), end omc's session instead. */
json op_cancel(Omc& omc, std::optional<std::stop_source> work) {
  if (work) work->request_stop();
  const std::stop_token token = work ? work->get_token() : std::stop_token();
  int stopped = 0;
  // paperboatd is asked until it can't (it lacks runtime.cancel, or didn't answer in time: up to 5 s), then no more
  bool ask = omc.mode() != "native";
  bool stays = false;  // something of the work was stopped, and omc is still at it
#ifndef _WIN32
  // a second, and for a work something of which was stopped, five: what is still at it then ends with the session
  bool going = true;
  for (int i = 0; going && i < (work && stopped ? 50 : 10); ++i) {
    going = omc.ending(token, [&] {
      const int n = ask ? omc.cancel_run() : -1;
      if (n >= 0) {
        stopped += n;
      } else {
        ask = false;
        for (const auto& p : run_processes(omc)) stopped += ::kill(p.pid, SIGTERM) == 0;
      }
    });
    if (going) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }
  stays = work && going;
#else
  if (ask) omc.ending(token, [&] { stopped += std::max(0, omc.cancel_run()); });
#endif
  if (stopped == 0 || stays) omc.ending(token, [&] { omc.cancel(); });
  return json{{"stopped", stopped}};
}

namespace {

/** An attribute of an XML tag as omc writes one, name = "x"; "" for none. */
std::string attribute(std::string_view tag, std::string_view key) {
  constexpr std::string_view space = " \t\r\n";
  for (auto at = tag.find(key); at != std::string_view::npos; at = tag.find(key, at + key.size())) {
    if (at == 0 || space.find(tag[at - 1]) == std::string_view::npos) continue;
    auto k = tag.find_first_not_of(space, at + key.size());
    if (k == std::string_view::npos || tag[k] != '=') continue;
    k = tag.find_first_not_of(space, k + 1);
    if (k != std::string_view::npos && tag[k] == '"') return std::string(up_to(tag, k + 1, "\""));
  }
  return "";
}

/** A shell word for omc's system(): single-quoted. */
std::string sh_word(const std::string& s) {
  std::string out = "'";
  for (const char c : s) out += c == '\'' ? std::string("'\\''") : std::string(1, c);
  return out + "'";
}

}  // namespace

std::vector<std::string> names_in(std::string_view list) {
  std::vector<std::string> out(1);
  int depth = 0;
  for (const char c : list) {
    depth += c == '[' || c == '(' ? 1 : c == ']' || c == ')' ? -1 : 0;
    if (c == ',' && depth == 0) out.emplace_back();
    else if (c != ' ') out.back() += c;
  }
  std::erase(out, "");
  return out;
}

std::string override_list(const json& given, const std::string& prefix) {
  static const std::regex name(R"([A-Za-z_]([A-Za-z0-9_.]|\[[A-Za-z0-9_.,]+\])*)"),
      number(R"([-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)");
  std::string out;
  for (const auto& [k, v] : given.items()) {
    const std::string value = v.is_string() ? v.get<std::string>() : v.is_number() ? v.dump() : "";
    if (!std::regex_match(k, name)) throw say("articula.msg.not-parameter", {{"name", k}});
    if (!std::regex_match(value, number)) throw say("articula.msg.needs-number", {{"name", k}});
    out += (out.empty() ? "" : ",") + prefix + k + "=" + value;
  }
  return out;
}

std::string RunFlags::text() const {
  std::vector<std::string> all{"-s=" + method};
  if (!set.empty()) all.push_back("-override=" + set);
  all.insert(all.end(), more.begin(), more.end());
  std::string out;
  for (const auto& flag : all) {
    const bool plain =
        flag.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.,:+-=[]") ==
        std::string::npos;
    out += (out.empty() ? "" : " ") + (plain ? flag : sh_word(flag));
  }
  return out;
}

RunFlags own_flags(Omc& omc, const std::string& model, json& given) {
  // the fixed-step methods as GBODE names them (solver.ts): since 1.27 omc has the last three only there
  static const std::map<std::string, std::string> gbm{
      {"rungekutta", "rungekutta"}, {"heun", "heun"}, {"impeuler", "impl_euler"}, {"trapezoid", "trapezoid"}};
  const std::string of = "(" + model + ", \"__OpenModelica_simulationFlags\"";
  RunFlags out{.set = override_list(given)};
  std::map<std::string, std::string> own;
  if (const std::string named = omc.call("getAnnotationNamedModifiers" + of + ")"); !trim(named).empty())
    for (const auto& flag : parse_value(named).items)
      own[flag.atom] = text_of(omc.call("getAnnotationModifierValue" + of + ", " + quote(flag.atom) + ")"));
  if (const auto s = own.extract("s"); s && gbm.contains(s.mapped())) {
    out.method = "gbode";
    own["gbm"] = gbm.at(s.mapped());
    own["gbctrl"] = "const";
  } else if (s) {
    out.method = s.mapped();
  }
  if (const auto kept = own.extract("override"); kept) {
    std::map<std::string, std::string> values;
    for (const std::string& part : names_in(kept.mapped()))
      if (const auto eq = part.find('='); eq != std::string::npos)
        values[trim(part.substr(0, eq))] = trim(part.substr(eq + 1));
    for (const auto& [name, value] : values) {
      if (given.contains(name)) continue;
      out.set += (out.set.empty() ? "" : ",") + name + "=" + value;
      given[name] = value;
    }
  }
  for (const auto& [name, value] : own) out.more.push_back("-" + name + (value == "()" ? "" : "=" + value));
  return out;
}

// Judged by the build's own list (<model>_init.xml, which its executable reads to start), not by what the run prints:
// omc runs on without a value it doesn't take, with a line in a log nobody reads (articula#633).
json untaken(Omc& omc, const std::string& model, const fs::path& init, const std::string& prefix, const json& given,
             Sizes* sizes) {
  json out = json::array();
  if (given.empty()) return out;
  std::ifstream f(init, std::ios::binary);
  const std::string text((std::istreambuf_iterator<char>(f)), {});
  std::map<std::string, std::string_view> listed;  // the given names that are there, each with its entry
  std::set<std::string> arrays;                    // those that are there only as p[1], p[2]
  bool any = false;
  constexpr std::string_view close = "</ScalarVariable>";
  for (std::size_t at = 0; (at = text.find("<ScalarVariable", at)) != std::string::npos;) {
    const auto end = std::min(text.find(close, at), text.size());
    const std::string_view entry = std::string_view(text).substr(at, end - at);
    at = end;
    any = true;
    std::string name = attribute(entry, "name");
    if (!name.starts_with(prefix)) continue;
    name.erase(0, prefix.size());
    if (given.contains(name)) listed[name] = entry;
    else if (name.erase(std::min(name.rfind('['), name.size())); given.contains(name)) arrays.insert(name);
  }
  if (!any) throw say("articula.msg.simulation-failed", {{"why", "the build's list of parameters can't be read"}});
  json instance;
  const auto final_in_model = [&](const std::string& name) {
    if (instance.is_null()) {
      instance = json::parse(text_of(omc.call("getModelInstance(" + model + ")")), nullptr, false);
      omc.errors();  // the build said them
    }
    return is_final(instance, name);
  };
  for (const auto& [name, value] : given.items()) {
    std::string why;
    if (const auto it = listed.find(name); it == listed.end()) {
      why = arrays.contains(name) ? "it is an array: set its values one by one, as " + name + "[1]"
                                  : "the model has no parameter of this name";
    } else {
      const std::string_view entry = it->second, start = entry.substr(std::min(entry.find('<', 1), entry.size()));
      const std::optional<double> v =
          value.is_number() ? std::optional(value.get<double>()) : parse_num(value.get<std::string>());
      const bool truth = start.starts_with("<Boolean"), whole = start.starts_with("<Integer");
      // omc reads any number as false, and cuts the fraction off a whole number's: a run with a value nobody gave
      const auto of_kind = [&] {
        const double number = v.value_or(0);
        if (truth ? number != 0 : whole && number != std::trunc(number))
          throw say("articula.msg.value-kind",
                    {{"name", name},
                     {"kind", truth ? "true or false" : "a whole number"},
                     {"value", value.is_string() ? value.get<std::string>() : value.dump()}});
      };
      if (attribute(entry, "isValueChangeable") == "true") {
        of_kind();
        continue;
      }
      if (attribute(entry, "variability") != "parameter") why = "it is a variable, not a parameter";
      else if (final_in_model(name)) why = "it is final";
      else if (attribute(start, "fixed") == "false" || attribute(start, "start").empty())
        why = "it is worked out from other values";
      // a modification gives it to another build: not one element of an array, nor what the model keeps to itself
      else if (sizes && name.find('[') == std::string::npos && attribute(entry, "isProtected") != "true" &&
               (truth || (v && std::isfinite(*v) && (whole || start.starts_with("<Real"))))) {
        of_kind();
        const std::string was(attribute(start, "start"));
        const auto number = parse_num(was);
        std::ostringstream is;
        is.precision(17);
        if (truth) is << (value == "true" ? "true" : "false");
        else is << *v;
        sizes->insert_or_assign(name, Size{is.str(), truth ? json(was == "true") : number ? json(*number) : json(was)});
        continue;
      } else {
        why = "it is fixed when the model is built, as what sets a size is";
      }
    }
    out.push_back({{"name", name}, {"value", value}, {"why", why}});
  }
  return out;
}

namespace {

// The harness has the model's x as m.x and its der(x) as der(m.x): the model's own name; `cell` as it is without `prefix`.
std::string unprefixed(const std::string& cell, const std::string& prefix) {
  for (const std::string& from : {prefix, "der(" + prefix})
    if (!prefix.empty() && cell.starts_with(from))
      return (from.size() > prefix.size() ? "der(" : "") + cell.substr(from.size());
  return cell;
}

// What a build's list (<model>_init.xml) says: the parameters that a run may set, {name: {value, unit?}}, those in
// `sizes`, which this build was given, among them; and the units of the variables, {name: unit}. `fixed`: the model's own
// numeric parameters that are fixed in this build, {name: value}.
std::pair<json, json> listed_in(const fs::path& init, const std::string& prefix, RunFacts& facts, const Sizes& sizes,
                                json& fixed) {
  json parameters = json::object(), units = json::object();
  std::ifstream f(init, std::ios::binary);
  const std::string text((std::istreambuf_iterator<char>(f)), {});
  constexpr std::string_view close = "</ScalarVariable>";
  for (std::size_t at = 0; (at = text.find("<ScalarVariable", at)) != std::string::npos;) {
    const auto end = std::min(text.find(close, at), text.size());
    const std::string_view entry = std::string_view(text).substr(at, end - at);
    at = end;
    const std::string variability(attribute(entry, "variability"));
    const bool parameter = variability == "parameter";
    const std::string written_name = unescaped(attribute(entry, "name")), name = unprefixed(written_name, prefix);
    if (!prefix.empty() && name == written_name) continue;  // the harness's own
    const std::string_view start = entry.substr(std::min(entry.find('<', 1), entry.size()));
    const std::string written = unescaped(attribute(start, "start")), unit = unescaped(attribute(start, "unit"));
    // what a results file says of each (the library's rule for its own import of this file)
    if (const std::string says = unescaped(attribute(entry, "description")); !says.empty())
      facts.descriptions[name] = says;
    if (variability == "discrete") facts.discrete.push_back(name);
    if (parameter && attribute(entry, "isValueChangeable") != "true") {
      if (const auto v = parse_num(written);
          v && attribute(start, "fixed") != "false" && name.find_first_of(".[") == std::string::npos)
        fixed[name] = *v;
      if (!sizes.contains(name)) continue;
    }
    if (!parameter) {
      if (!unit.empty()) units[name] = unit;
      if (attribute(start, "fixed") == "true") {
        if (start.starts_with("<Boolean")) facts.initials[name] = written == "true";
        else if (const auto v = parse_num(written)) facts.initials[name] = *v;
      }
      continue;
    }
    json one = json::object();
    if (start.starts_with("<Boolean")) one["value"] = written == "true";
    else if (const auto v = parse_num(written)) one["value"] = *v;
    else one["value"] = written;
    if (!unit.empty()) one["unit"] = unit;
    parameters[name] = std::move(one);
  }
  return {std::move(parameters), std::move(units)};
}

}  // namespace

json taken(json given, const json& left) {
  for (const auto& one : left) given.erase(one["name"].get<std::string>());
  return given;
}

/** What a build compiled: the text of every class omc has that isn't an installed library's (the model, the
    classes it uses from the workspace, a package of them), so an edit anywhere in them, an equation too,
    makes the build stale (articula#109's review). A number: only compared. */
/** Where omc finds installed libraries (its library path, as the host has it: yours, in every workspace, and a
    workspace's from before; natively also the system's): a file in one is a library's, never the user's. */
std::vector<std::string> libraries_dirs(Omc& omc) {
  std::vector<std::string> dirs;
#ifdef _WIN32
  const char sep = ';';
#else
  const char sep = ':';
#endif
  std::stringstream path(text_of(omc.call("getModelicaPath()")));
  for (std::string d; std::getline(path, d, sep);)
    if (!d.empty()) dirs.push_back(d.ends_with('/') ? d : d + "/");
  return dirs;
}

namespace {

bool in_library(Omc& omc, const std::string& file) {
  return std::ranges::any_of(libraries_dirs(omc), [&](const std::string& d) { return file.starts_with(d); });
}

std::string build_fingerprint(Omc& omc) {
  const std::vector<std::string> libraries = libraries_dirs(omc);
  std::string all;
  for (const auto& c : parse_value(omc.call("getClassNames()")).items) {
    // rebuilt from the run's inputs and sizes, which the signature has, and a rig's class from the model (RigClass)
    if (c.atom.starts_with("ArticulaSimHarness") || c.atom.starts_with("ArticulaSimSizes") ||
        c.atom.ends_with("__articula_rig"))
      continue;
    const std::string source = text_of(omc.call("getSourceFile(" + c.atom + ")"));
    if (std::ranges::any_of(libraries, [&](const std::string& d) { return source.starts_with(d); })) continue;
    // with its file: another file's class may read the same
    all += c.atom + "\n" + source + "\n" + omc.call("list(" + c.atom + ")") + "\n";
  }
  return std::to_string(std::hash<std::string>{}(all));
}

/** Which version of `model` a run is of: a number for its flat text, which stays when a block is only moved. Worked out
    again once the code changed (`fingerprint`). */
std::string version_of(Omc& omc, const std::string& model, const std::string& fingerprint) {
  auto& simulate = server_state().simulate;
  {
    const std::lock_guard lock(simulate.built_mutex);
    if (const auto it = simulate.versions.find(model); it != simulate.versions.end() && it->second.first == fingerprint)
      return it->second.second;
  }
  const std::string flat = text_of(omc.call("instantiateModel(" + model + ")", Omc::kToItsEnd));
  omc.errors();  // the build said them
  std::string version = std::to_string(std::hash<std::string>{}(flat));
  const std::lock_guard lock(simulate.built_mutex);
  simulate.versions[model] = {fingerprint, version};
  return version;
}

// OpenModelica and the libraries it has loaded, with their versions: what a results file says made a run.
std::vector<std::pair<std::string, std::string>> made_with(Omc& omc) {
  std::string version = text_of(omc.call("getVersion()"));
  if (version.starts_with("OpenModelica ")) version.erase(0, 13);
  std::vector<std::pair<std::string, std::string>> out{{"OpenModelica", std::move(version)}};
  for (const OmValue& library : parse_value(omc.call("getLoadedLibraries()")).items)
    if (library.is_list && library.size() && !library[0].atom.empty())
      if (std::string of = text_of(omc.call("getVersion(" + library[0].atom + ")")); !of.empty())
        out.emplace_back(library[0].atom, std::move(of));
  return out;
}

// The model's own files, by their paths in the open folder: its class's file, or all of its package's when that is a
// folder. A library's are none of the folder's: the library is named instead.
std::vector<std::pair<std::string, std::string>> files_of(Omc& omc, const std::string& model) {
  const auto& shared = server_state().shared;
  const fs::path root = shared ? shared->root : current_place().root;
  const fs::path file = text_of(omc.call("getSourceFile(" + model.substr(0, model.find('.')) + ")"));
  std::vector<std::pair<std::string, std::string>> out;
  if (root.empty() || file.empty()) return out;
  std::error_code ec;
  std::vector<fs::path> files;
  if (file.filename() != "package.mo") files.push_back(file);
  else
    for (fs::recursive_directory_iterator at(file.parent_path(), ec), end; !ec && at != end; at.increment(ec))
      if (at->path().filename().string().starts_with(".")) at.disable_recursion_pending();
      else if (at->path().extension() == ".mo" && at->is_regular_file(ec)) files.push_back(at->path());
  std::ranges::sort(files);
  std::uintmax_t left = std::uintmax_t{8} << 20;  // as much as a results file copies
  for (const fs::path& one : files) {
    const std::string in = real_path(one).lexically_relative(real_path(root)).generic_string();
    const std::uintmax_t bytes = fs::file_size(one, ec);
    if (in.empty() || in.starts_with("..") || ec || bytes > left) continue;
    std::ifstream read(one, std::ios::binary);
    out.emplace_back(in, std::string(std::istreambuf_iterator<char>(read), {}));
    left -= bytes;
  }
  return out;
}

// The time a line names: "at time 0.6", "at time=0.372", "at time: 1.002".
std::optional<double> time_in(const std::string& text) {
  static const std::regex at(R"(at time[ :=]*([0-9][0-9.eE+-]*))");
  std::smatch m;
  if (!std::regex_search(text, m, at)) return std::nullopt;
  return std::strtod(m[1].str().c_str(), nullptr);
}

}  // namespace

/** A run that built but stopped (articula#124), from omc's log: what kind ("assert", "init" or "other"), when, its
    own words, where in the model, the assert's condition; and the log, folded under the card. Lines are
    `STREAM | level | text`, continued as `| | | text`. */
json run_failure(const std::string& log) {
  json f{{"kind", "other"}, {"log", trim(log)}};
  // `cause`: what a fault of the numbers says of itself, at the debug level, with no assert of the model's
  std::string error, cause;
  std::optional<double> ended;
  bool asserted = false;
  std::istringstream in(log);
  for (std::string line; std::getline(in, line);) {
    const auto bar = line.rfind("| ");
    const std::string text = trim(bar == std::string::npos ? line : line.substr(bar + 2));
    const std::string head = line.substr(0, line.find('|'));
    const bool is_error = line.find("| error") != std::string::npos;
    if (const auto at = text.find('['); at != std::string::npos && !f.contains("file")) {
      // [/w/Tank.mo:7:3-7:60:writable]
      // from the end: the path may hold a '-' or a ':'; then file:line:col-line:col:writable
      std::string inside = text.substr(at + 1, text.find(']', at) - at - 1);
      inside = inside.substr(0, inside.rfind(':'));
      const auto dash = inside.rfind('-');
      const std::string start = inside.substr(0, dash);
      const auto c2 = start.rfind(':'), c1 = start.rfind(':', c2 - 1);
      if (dash != std::string::npos && c1 != std::string::npos && c2 != std::string::npos) {
        try {
          f["line"] = std::stoi(start.substr(c1 + 1, c2 - c1 - 1)), f["column"] = std::stoi(start.substr(c2 + 1));
          f["file"] = start.substr(0, c1);
        } catch (const std::exception&) {  // not a location
        }
      }
    }
    // "…has been violated at time 0.6", or "…violated during initialization at time 0" (a parameter's check)
    if (const auto v = text.find("has been violated"); v != std::string::npos) {
      asserted = true;
      f["kind"] = text.find("during initialization", v) != std::string::npos ? "init" : "assert";
      if (const auto t = text.find("at time ", v); t != std::string::npos)
        f["time"] = std::strtod(text.c_str() + t + 8, nullptr);
    }
    if (const auto arrow = text.find("-->"); arrow != std::string::npos && asserted) {
      std::string cond = trim(text.substr(0, arrow)), said = trim(text.substr(arrow + 3));
      while (cond.size() > 1 && cond.front() == '(' && cond.back() == ')') cond = cond.substr(1, cond.size() - 2);
      if (said.size() > 1 && said.front() == '"' && said.back() == '"') said = said.substr(1, said.size() - 2);
      f["condition"] = cond, f["text"] = said;
    }
    if (is_error && error.empty() && !text.empty() && text.front() != '[')
      error = text;  // a location alone isn't the words
    if (is_error && head.find("LOG_INIT") != std::string::npos) f["kind"] = "init";
    if (head.starts_with("LOG_ASSERT") && line.find("| debug") != std::string::npos && !text.empty())
      cause = std::regex_replace(text, std::regex(R"(^\S+\.c:\d+: )"), "");  // omc's C file is no place of the model's
    if (text.starts_with("Simulation terminated by an assert at time")) ended = time_in(text);
  }
  if (!asserted && !cause.empty()) {
    f["kind"] = log.find("at initialization") != std::string::npos ? "init" : "assert";
    if (const auto t = ended ? ended : time_in(cause)) f["time"] = *t;
  }
  if (!asserted && error.find("initialization") != std::string::npos) f["kind"] = "init";
  // "No event found, but assert was triggered" says what omc did next, not why
  if (!f.contains("text")) {
    const bool why = !error.empty() && !(error.starts_with("No event found") && !cause.empty());
    f["text"] = why ? error : !cause.empty() ? cause : trim(log.substr(0, log.find('\n')));
  }
  return f;
}

namespace {

/** A run's failure, with `readonly` when its line is in an installed library's file (the MSL's): the page doesn't open
    that as the user's model. omc marks such a file :writable when the library was copied in, so its place says it. */
json failure_of(Omc& omc, const std::string& log) {
  json f = run_failure(log);
  if (f.contains("file") && in_library(omc, f["file"].get<std::string>())) f["readonly"] = true;
  return f;
}

/** Whether Re-simulate can run `model`'s last build: built, and nothing it compiled has changed since. */
bool build_fresh(Omc& omc, const std::string& model) {
  std::string fingerprint;
  {
    auto& simulate = server_state().simulate;
    std::lock_guard lock(simulate.built_mutex);
    const auto it = simulate.built.find(model);
    if (it == simulate.built.end()) return false;
    fingerprint = it->second.fingerprint;
  }
  return build_fingerprint(omc) == fingerprint;
}

}  // namespace

json op_build_fresh(Omc& omc, const json& in) { return json{{"fresh", build_fresh(omc, user_model(in))}}; }

namespace {

// The class whose inputs a run of `model` can drive: with a board, what Export › Station makes of it (rig.hpp), where
// each wired pin is an input, held at -1 as open. Where export refuses the rig, the model as it is.
struct Wired {
  Rig rig;
  std::optional<RigClass> made;
  std::string of, refused;  // `refused`: why export won't make a station of it
  Wired(Omc& omc, const std::string& model) : of(model) {
    try {
      rig = rig_of(omc, model);
      if (!rig.board) return;
      made.emplace(omc, rig, model);
      of = made->around(model);
    } catch (const GenerateError& e) {
      refused = e.what();
    }
  }
};

}  // namespace

/** What a run holds each Real, Integer and Boolean input at while no stimulus is set, for its row: {"u": [5]}, an array's
    elements in order, 1 for true; with a board, the pins its station gets as inputs (`pins`) and as outputs (`outs`),
    their `units` where they have one, or `refused`, why it gets none. `parts`: the settings its station has from what
    the model sets on its parts (part_settings).
    Worked out once for the code as omc holds it: a large model takes omc seconds, and each window that shows the rows
    asks. */
json op_inputs(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const auto alone = omc.alone();
  omc.judge();  // an answer kept from who may run the code is for no one else
  const std::string state = std::to_string(server_state().workspace.opened) + " " + build_fingerprint(omc);
  auto& simulate = server_state().simulate;
  {
    const std::lock_guard lock(simulate.held_mutex);
    if (const auto it = simulate.held.find(model); it != simulate.held.end() && it->second.first == state)
      return it->second.second;
  }
  json held = json::object();
  const Wired wired(omc, model);
  for (const auto& i : top_inputs(omc, wired.of)) {
    const auto v = i.value == "true" ? 1.0 : i.value == "false" ? 0.0 : parse_num(i.value);
    if (!i.type.empty() && v) held[i.base].push_back(*v);
  }
  json reply{{"inputs", held}};
  if (wired.made) {
    // in the board's order, the model's own inputs and outputs not among them
    for (const std::string& port : wired.rig.variables)
      reply[wired.rig.inputs.contains(port) ? "pins" : "outs"].push_back(port);
  }
  if (!wired.refused.empty()) reply["refused"] = wired.refused;
  try {
    if (json parts = part_settings(omc, model); !parts.empty()) reply["parts"] = std::move(parts);
  } catch (const Said&) {}  // code that may not run here: no station is exported either, and the rest is answered
  if (!held.empty() || reply.contains("parts")) {  // none may be for want of a library, which is no part of the state
    const std::lock_guard lock(simulate.held_mutex);
    simulate.held[model] = {state, reply};
  }
  return reply;
}

namespace {

// `gone`: whoever asked for it is, so what a stopped one has calculated isn't read. Below.
struct Simulated {
  json result;
  Values values;
  RunFacts facts = {};  // what a results file of it holds beside
};
// `known`: the sizes that a build of this run has shown to need another one.
Simulated simulate_run(Omc& omc, const json& in, RunLog& log, const std::atomic<bool>& gone, Stops::Going& going,
                       std::optional<bool>& stopped, const Sizes& known = {});

// The time that the run which goes has reached, by the result it writes.
std::optional<double> reached_now() {
  auto& simulate = server_state().simulate;
  fs::path file;
  {
    const std::lock_guard lock(simulate.writing_mutex);
    file = simulate.writing;
  }
  return file.empty() ? std::nullopt : reached(file);
}

// While a run writes `result`.
struct Writing {
  explicit Writing(const fs::path& result) { set(result); }
  ~Writing() { set({}); }
  Writing(const Writing&) = delete;
  Writing& operator=(const Writing&) = delete;

 private:
  static void set(const fs::path& result) {
    auto& simulate = server_state().simulate;
    const std::lock_guard lock(simulate.writing_mutex);
    simulate.writing = result;
  }
};

}  // namespace

json op_runs(const json&, const Session& session) { return server_state().kept.lists(session.person); }

json op_run_result(Omc& omc, const json& in, const Session& session) {
  // `wait`: for a run whose results file is still being written, as a Board's card that is kept does
  json out =
      server_state().kept.result(in.value("file", ""), in.value("run", 0), session.person, in.value("vars", json()),
                                 in.value("points", 0), in.value("about", false), in.value("wait", false));
  // a run that is read waits for no other that is simulated
  if (out.contains("shapes")) give_shape_files(omc, out["shapes"], false);
  for_the_page(out);
  return out;
}

json op_runs_remove(const json& in) {
  return {{"lost", server_state().kept.remove(in.value("file", ""), in.value("runs", std::vector<int>{}),
                                              in.value("back", false))}};
}

json op_run_pin(const json& in) {
  if (const fs::path root = workspace_root(); !root.empty()) refuse_in_example(root);
  server_state().kept.pin(in.value("file", ""), in.value("run", 0), in.value("pinned", true));
  return json::object();
}

namespace {

// What the Text view saved while a run held omc (save_typed, #1064) is the window's own typing: code that was allowed
// as the run began stays allowed with it, as after any other save of theirs. Made and gone while omc is held.
class CarriesTyped {
 public:
  explicit CarriesTyped(Omc& omc) : omc_(omc) {
    take();
    before_ = omc.may_carry(true);
  }
  ~CarriesTyped() {
    const auto typed = take();
    if (!before_ || typed.size() != 1) return;
    const auto& [file, text] = *typed.begin();
    try {
      if (read_whole(file) == text) omc_.carry(*before_, file);  // not where somebody else wrote it since
    } catch (const std::exception&) {                            // not kept: it asks
    }
  }
  CarriesTyped(const CarriesTyped&) = delete;
  CarriesTyped& operator=(const CarriesTyped&) = delete;

 private:
  static std::map<fs::path, std::string> take() {
    const std::lock_guard lock(server_state().typed.mutex);
    return std::exchange(server_state().typed.files, {});
  }
  Omc& omc_;
  std::optional<Omc::Before> before_;
};

}  // namespace

json op_simulate(Omc& omc, const json& in, const Session& session) {
  auto& runs = server_state().runs;
  const std::string model = user_model(in), from = in.value("from", "");
  // a shared hub's: one at a time, and seen by everyone (runs.hpp); none, 0, on the desktop
  const int shared = server_state().shared ? runs.begin(session.person, model, in.value("stop", 1.0), from) : 0;
  auto& kept = server_state().kept;
  const Kept::Began began = kept.began();
  const json job = in.value("job", json());
  Stops::Going going(server_state().stops, session.person,
                     job.is_string() ? std::optional(job.get<std::string>()) : std::nullopt, false);
  std::atomic<bool> gone = false;   // its page
  std::atomic<bool> begun = false;  // a shared hub's: its turn has come
  std::optional<bool> stopped;      // whether a Stop came while it ran; none while it isn't over
  RunLog log;
  json messages = json::array();  // what the program said, for the window's Messages
  // While omc works, say whether it compiles or simulates, up to which time, and what the program says (progress pushes
  // for this request).
  std::jthread watch([&](std::stop_token stop) {
    if (!session.push) return;
    std::string said;
    std::optional<double> at;
    const auto news = [&] {
      json now = log.news();
      if (now.empty()) return;
      for (json& one : now) {
        one["text"] = omc.host_path(one["text"]);
        messages.push_back(one);
      }
      if (messages.size() > 200) messages.erase(messages.begin(), messages.end() - 200);  // as many as the page keeps
      session.push(wire(json{{"op", "progress"},
                             {"id", in.value("id", json())},
                             {"stage", going.is_over() ? "reading" : "simulating"},  // once over, it stays so
                             {"fraction", 0},
                             {"said", std::move(now)}}));
    };
    for (int turn = 1; !stop.stop_requested(); ++turn) {
      // Its page was closed or loaded again: nobody can see this run any more, nor stop it, and a new page would wait
      // for it (articula#415). It ends, and nothing of it is read. A shared hub's goes on, as the others watch it.
      if (!shared && session.there && turn % 7 == 0 && !session.there()) {
        gone = true;
        op_cancel(omc, going.stop());
        return;
      }
      // A shared hub's ends, as by Stop, with the sign-in of who started it: they signed out, were taken out or may not
      // run code any more. The front is asked about once a second.
      if (shared && begun && turn % 7 == 0 && !going.stopped() && !may_go_on(*server_state().shared, session.person) &&
          server_state().stops.stop(going.stop()))
        op_cancel(omc, going.stop());
      const auto procs = run_processes(omc);
      const bool simulator = std::ranges::any_of(procs, &RunProc::simulator);
      // the time twice a second; rows in the file are a simulation also where no process shows (a podman machine)
      const auto time = turn % 3 == 0 || simulator != (said == "simulating") ? reached_now() : at;
      const std::string stage = going.is_over()     ? "reading"
                                : simulator || time ? "simulating"
                                : procs.empty()     ? said
                                                    : "compiling";
      if (!stage.empty() && (stage != said || time != at)) {
        json push{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", stage}, {"fraction", 0}};
        if (time) push["time"] = *time;
        session.push(wire(push));
        runs.stage(shared, stage, time);
        said = stage, at = time;
      }
      news();
      std::this_thread::sleep_for(std::chrono::milliseconds(150));
    }
    news();  // what it wrote last, before the run is answered
  });
  try {
    std::chrono::steady_clock::time_point since;
    std::chrono::system_clock::time_point at;
    Simulated sim = [&] {
      // omc holds one class of a name: none of another file comes in from here to the run's end
      const auto alone = omc.alone();
      if (shared) {  // its turn: the hub's files as they are now, and whoever asked to run them has allowed them
        // they may have signed out or lost the right to run while it waited: then it doesn't start
        if (!still_may_run(*server_state().shared, session.person)) throw say("articula.msg.needs-run");
        begun = true;
        omc.read_again();
        if (!from.empty() && !class_is_from(omc, model, from)) load_file(omc, from);
        load_named(omc);
        refuse_unread(omc, model);
        omc.allow_code();
      } else if (!from.empty()) {
        refuse_other_file(omc, in);  // the page has it read again, with what isn't saved of it
      }
      since = std::chrono::steady_clock::now(), at = std::chrono::system_clock::now();
      // the model's files as the run reads it: a save made meanwhile (#1064) is none of the run's
      auto sources = files_of(omc, model);
      std::optional<CarriesTyped> carries;
      if (!shared) carries.emplace(omc);
      Simulated run = simulate_run(omc, in, log, gone, going, stopped);
      run.facts.sources = std::move(sources);
      return run;
    }();
    json& result = sim.result;
    watch.request_stop();
    watch.join();
    // Cancel keeps omc's session (a container's runtime.cancel): omc then answers normally that the run it killed
    // "failed", and that is not a failure the user should read (#394). What it had calculated is a run that was stopped.
    const bool cancelled = stopped.value_or(false) && result.contains("failure");
    if (cancelled) {
      if (result["t"].empty()) throw say("articula.msg.cancelled");
      result["failure"] = {{"kind", "stopped"}, {"time", result["t"].back()}, {"text", "stopped"}};
    }
    // a run that came to a stop by itself has its whole log in `failure`
    if (!messages.empty() && (cancelled || !result.contains("failure"))) result["said"] = messages;
    const auto ms = [](auto t) { return std::chrono::duration_cast<std::chrono::milliseconds>(t).count(); };
    json setup = in;
    for (const char* key : {"id", "op", "workspace", "job", "overrides", "hand", "rerun"}) setup.erase(key);
    const Kept::About about{.model = model,
                            .file = from,
                            .who = session.person,
                            .start = in.value("start", 0.0),
                            .stop = in.value("stop", 1.0),
                            .at = ms(at.time_since_epoch()),
                            .ms = ms(std::chrono::steady_clock::now() - since),
                            .setup = setup.dump(),
                            .unchanged = !result.value("rebuilt", true) && result.contains("unused"),
                            .hand = in.value("hand", std::vector<std::string>{})};
    if (json row = kept.add(began, about, result, &sim.values, std::move(sim.facts)); !row.is_null())
      result["kept"] = std::move(row);
    for_the_page(result);
    runs.end(shared, cancelled ? "cancelled" : "done");
    return result;
  } catch (const std::exception& e) {
    if (going.stopped()) {
      runs.end(shared, "cancelled");
      throw say("articula.msg.cancelled");
    }
    runs.end(shared, "failed", e.what());
    throw;
  }
}

namespace {

Simulated simulate_run(Omc& omc, const json& in, RunLog& run_log, const std::atomic<bool>& gone, Stops::Going& going,
                       std::optional<bool>& stopped, const Sizes& known) {
  const std::string model = user_model(in);
  const double stop = in.value("stop", 1.0);
  if (!(stop > 0.0) || !std::isfinite(stop)) throw say("articula.msg.stop-time");
  // The solver settings (Studio's Simulate ▸ solver): omc's method, its tolerance, the output
  // intervals and the start time. The page sends the other fixed-step methods as GBODE's (solver.ts).
  static const std::set<std::string> methods = {"dassl", "ida", "cvode", "euler", "gbode"};
  const std::string method = in.value("method", "dassl");
  if (!methods.contains(method)) throw say("articula.msg.no-solver", {{"name", method}});
  const double tolerance = in.value("tolerance", 1e-6), start = in.value("start", 0.0);
  const int intervals = in.value("intervals", 500);
  if (!(tolerance > 0.0) || !(tolerance < 1.0)) throw say("articula.msg.tolerance");
  if (intervals < 1 || intervals > 1000000) throw say("articula.msg.intervals");
  if (!(start < stop) || !std::isfinite(start)) throw say("articula.msg.start-time");
  // Simulation setup ▸ Output and Simulation flags (articula#111): the result's format and filter, and the run's flags
  const std::string format = in.value("format", "mat"), wanted = in.value("filter", "");
  if (format != "mat" && format != "csv") throw say("articula.msg.bad-request", {{"why", "the result is mat or csv"}});
  RunFlags flags{.method = method};
  if (in.value("protected", false)) flags.more.push_back("-emit_protected");
  if (!in.value("equidistant", true)) flags.more.push_back("-noEquidistantTimeGrid");
  if (!in.value("events", true)) flags.more.push_back("-noEventEmit");
  if (const std::string iim = in.value("iim", ""); !iim.empty()) {
    if (iim != "symbolic" && iim != "none")
      throw say("articula.msg.bad-request", {{"why", "the initialization is symbolic or none"}});
    flags.more.push_back("-iim=" + iim);
  }
  if (const json lv = in.value("lv", json::array()); !lv.empty()) {
    std::string list;
    for (const auto& l : lv) {
      const std::string name = l.is_string() ? l.get<std::string>() : "";
      if (name.size() < 5 || !name.starts_with("LOG_") ||
          name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZ_") != std::string::npos)
        throw say("articula.msg.not-log-stream", {{"name", name}});
      list += (list.empty() ? "" : ",") + name;
    }
    flags.more.push_back("-lv=" + list);
  }
  // any other flag, as -name or -name=value: a word omc's shell can't take for anything else
  for (std::istringstream more(in.value("flags", "")); !more.eof();) {
    std::string flag;
    more >> flag;
    if (flag.empty()) continue;
    const auto eq = flag.find('=');
    const std::string name = flag.substr(1, eq == std::string::npos ? std::string::npos : eq - 1);
    if (name == "r" || name == "override" || name == "s") throw say("articula.msg.flag-own", {{"flag", flag}});
    if (flag[0] != '-' || name.empty() || !std::isalpha(static_cast<unsigned char>(name[0])) ||
        name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_") !=
            std::string::npos ||
        (eq != std::string::npos &&
         flag.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.,:+-=", eq) !=
             std::string::npos))
      throw say("articula.msg.not-flag", {{"flag", flag}});
    // omc takes each flag once: one that is there already (a fixed-step solver's -gbm) stops the run with its whole usage
    if (std::ranges::any_of(flags.more, [&](const auto& f) { return f.substr(1, f.find('=') - 1) == name; }))
      throw say("articula.msg.flag-own", {{"flag", flag}});
    flags.more.push_back(flag);
  }

  // Top-level inputs have nothing driving them on their own: simulate a harness that holds the model as `m` and feeds
  // each input its stimulus, else what it is held at, then name things as the model does. None where omc runs the model
  // right by itself.
  const json overrides = in.value("overrides", json::object());
  if (!overrides.is_object()) throw say("articula.msg.bad-request", {{"why", "overrides are {name: number}"}});
  const bool rerun = in.value("rerun", false);

  // The model's last build, while it is of the code as it is.
  Built last;
  if (rerun || !overrides.empty()) {
    {
      auto& simulate = server_state().simulate;
      const std::lock_guard lock(simulate.built_mutex);
      if (const auto it = simulate.built.find(model); it != simulate.built.end()) last = it->second;
    }
    const auto cut = last.result.rfind("_res.");
    const bool current = cut != std::string::npos && fs::exists(last.result.substr(0, cut)) &&
                         build_fingerprint(omc) == last.fingerprint;
    if (!current) last = {};
  }
  const fs::path last_exe = last.result.substr(0, last.result.rfind("_res."));

  // A value that sets a size takes a build of its own (articula#636): the run is of a class that extends the model with
  // it. The last build's list says which values do; with no such list the first build's says it, below.
  Sizes sizes = known;
  if (sizes.empty() && !overrides.empty() && !last.result.empty()) {
    untaken(omc, model, last_exe.string() + "_init.xml", last.prefix, overrides, &sizes);
    for (auto& [name, size] : sizes)
      if (const auto it = last.sizes.find(name); it != last.sizes.end()) size.own = it->second.own;
  }
  // a name of the model's own, so that no other model's build takes its place
  const std::string of_model = std::to_string(std::hash<std::string>{}(model));
  std::string of = model, with;
  for (const auto& [name, size] : sizes) with += (with.empty() ? "" : ", ") + name + " = " + size.is;
  if (!sizes.empty()) {
    of = "ArticulaSimSizes" + of_model;
    omc.call("deleteClass(" + of + ")");
    if (omc.call("loadString(" + quote("model " + of + "\n  extends " + model + "(" + with + ");\nend " + of + ";\n") +
                 ")") != "true")
      throw say("articula.msg.simulation-failed", {{"why", omc.errors()}});
  }
  const Omc::Undo unsize(omc, sizes.empty() ? "" : "deleteClass(" + of + ")");

  const json given = in.value("inputs", json::object());
  auto inputs = top_inputs(omc, of);
  // a stimulus for what isn't the model's input is for a board's pin: the run is of the model as the pins are inputs
  std::optional<Wired> wired;
  for (const auto& [name, stimulus_of] : given.items())
    if (std::ranges::none_of(inputs, [&](const Input& i) { return i.base == name; })) {
      wired.emplace(omc, of);
      inputs = top_inputs(omc, wired->of);
      break;
    }
  if (std::ranges::all_of(inputs, [&](const Input& i) { return i.as_omc && !given.contains(i.base); })) inputs.clear();
  const std::string harness = "ArticulaSimHarness" + of_model;
  const std::string prefix = inputs.empty() ? "" : "m.";
  if (!inputs.empty()) {
    std::string text = "model " + harness + "\n  " + (wired ? wired->of : of) + " m;\nequation\n";
    for (const auto& i : inputs)
      if (!i.value.empty())
        text += "  m." + i.name + " = " +
                (i.type.empty() || !given.contains(i.base) ? i.value : stimulus(given[i.base], i.type == "Boolean")) +
                ";\n";
    omc.call("deleteClass(" + harness + ")");
    if (omc.call("loadString(" + quote(text + "end " + harness + ";\n") + ")") != "true")
      throw say("articula.msg.harness-failed", {{"omc", omc.errors()}});
  }
  const Omc::Undo drop(omc, inputs.empty() ? "" : "deleteClass(" + harness + ")");

  std::string filter;
  for (const auto& v : in.value("vars", json::array())) {
    const std::string name = prefix + v.get<std::string>();
    if (name.empty() ||
        name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.[](),") !=
            std::string::npos)
      throw say("articula.msg.not-variable", {{"name", name}});
    std::string re;
    for (const char c : name)
      re += (std::string_view(".[]()").find(c) != std::string_view::npos ? "\\" : "") + std::string(1, c);
    filter += (filter.empty() ? "" : "|") + re;
  }
  // .mat, as it alone keeps parameters: a shape's sizes are often parameters, read back with val().
  // -d=visxml writes <model>_visual.xml next to it: the MultiBody shapes and what drives them.
  omc.call("setCommandLineOptions(\"-d=visxml\")");
  const auto num = [](double v) {
    std::ostringstream o;
    o.precision(17);
    o << v;
    return o.str();
  };
  // what a build depends on beyond the parameters, the times and the solver (which -override and -s set)
  // the times, the intervals and the tolerance too: the runtime takes none of them as -override (articula#130)
  const std::string signature = given.dump() + "\n" + filter + "\n" + format + "\n" + wanted + "\n" + num(start) + " " +
                                num(stop) + " " + std::to_string(intervals) + " " + num(tolerance) + "\n" + with;
  // the values that the executable is started with: a size is in its code
  json started = overrides;
  for (const auto& [name, size] : sizes) started.erase(name);
  // a file of the build, beside its executable
  const auto built_as = [&](const char* end) {
    return fs::path(text_of(omc.call("cd()"))) / ((inputs.empty() ? of : harness) + end);
  };
  // What the run before wrote goes first: a run that stops before it writes anything would give those curves as its own.
  const auto starts_clean = [](fs::path result) {
    std::error_code ec;
    for (const char* end : {".mat", ".csv"}) fs::remove(result.replace_extension(end), ec);
  };
  std::string mat, answer;
  fs::path init;                // the build's list of variables
  std::string fingerprint;      // the code it was made of
  std::string failed;           // the log of a run that built but stopped (articula#124): read what it wrote, say why
  json unused = json::array();  // the overrides the run went without, and why
  bool rebuilt = true;
  // a model edited since its build (an equation, a class it uses) is built again: the old executable would run the old model
  if (rerun && !last.result.empty() && last.signature == signature) {
    // the built executable again, in its folder, with the run's own settings and the overrides
    const fs::path& exe = last_exe;
    init = exe.string() + "_init.xml";
    unused = untaken(omc, model, init, last.prefix, started);
    flags.set = override_list(taken(started, unused), last.prefix);
    const std::string log = exe.string() + ".rerun.log";
    run_log.starts(log);
    const std::string cmd = "cd " + sh_word(exe.parent_path().string()) + " && " +
                            sh_word("./" + exe.filename().string()) + " " + flags.text() +
                            " -r=" + sh_word(last.result) + " > " + sh_word(log) + " 2>&1";
    omc.call("closeSimulationResultFile()");  // omc keeps a result it read open
    starts_clean(last.result);
    const Writing writing(last.result);
    const std::string code = text_of(omc.call("system(" + quote(cmd) + ")", Omc::kToItsEnd));
    if (code != "0") {
      std::ifstream f(log);
      std::string text((std::istreambuf_iterator<char>(f)), {});
      failed = text.empty() ? "exit " + code
                            : omc.host_path(text);  // the executable wrote the container's paths (/work/project/…)
    }
    answer = "resultFile = \"" + last.result + "\"";
    mat = last.result;
    fingerprint = last.fingerprint;
    rebuilt = false;
  }
  if (rebuilt) {
    std::string expr = "simulate(" + (inputs.empty() ? of : harness) + ", startTime=" + num(start) +
                       ", stopTime=" + num(stop) + ", numberOfIntervals=" + std::to_string(intervals) + ", method=\"" +
                       method + "\", tolerance=" + num(tolerance);
    // a filtered run is plain CSV: just those variables, no shapes
    if (!filter.empty()) expr += ", outputFormat=\"csv\", variableFilter=" + quote(filter);
    else if (format == "csv" || !wanted.empty()) {
      // The harness has x as m.x, and der(x) as der(m.x) (#554): all of those are written, and `kept` picks. A filter
      // with an anchor, which would not be at a name's end there, has it all written.
      std::string written = wanted;
      if (!wanted.empty() && !prefix.empty())
        written = wanted.find_first_of("^$") != std::string::npos ? "" : "m\\.(" + wanted + ")|der\\(m\\..*\\)";
      expr += ", outputFormat=" + quote(format) + (written.empty() ? "" : ", variableFilter=" + quote(written));
    }
    flags.set = override_list(started, prefix);
    expr += ", simflags=" + quote(flags.text());
    const bool csv = !filter.empty() || format == "csv";
    const fs::path partial = built_as(csv ? "_res.csv" : "_res.mat");
    run_log.starts(built_as(".log"));
    starts_clean(partial);
    init = built_as("_init.xml");
    // a build of other sizes or settings writes over the one before, to its end or not: that one isn't run again
    {
      auto& simulate = server_state().simulate;
      const std::lock_guard lock(simulate.built_mutex);
      if (const auto it = simulate.built.find(model); it != simulate.built.end() && it->second.signature != signature)
        simulate.built.erase(it);
    }
    {
      const Writing writing(partial);
      answer = omc.call(expr + ")", Omc::kToItsEnd);
    }
    const auto at = answer.find("resultFile = \"");
    if (at != std::string::npos) mat = answer.substr(at + 14, answer.find('"', at + 14) - at - 14);
    // built, but the run stopped: omc names no result, yet the executable wrote one up to the stop
    if (const auto m = answer.find("messages = \"Simulation execution failed"); mat.empty() && m != std::string::npos) {
      failed = answer.substr(m + 12, answer.find("\",\n", m) - m - 12);
      for (std::size_t q; (q = failed.find("\\\"")) != std::string::npos;) failed.replace(q, 2, "\"");
      if (fs::exists(partial)) mat = partial.string();
    }
    // the build's list shows a value that sets a size: once more, with it
    if (!started.empty() && (!mat.empty() || !failed.empty()) && !going.stopped()) {
      Sizes found = sizes;
      untaken(omc, model, init, prefix, started, &found);
      if (found.size() > sizes.size()) {
        omc.messages();  // the next build says them again
        return simulate_run(omc, in, run_log, gone, going, stopped, found);
      }
    }
  }
  // The run is over: a person's Stop changes nothing of it from here on. What one that was stopped before wrote is read
  // all the same, unless nobody is there for it.
  stopped = going.over();
  std::optional<Omc::Rest> rest;
  if (!gone) rest.emplace();
  if (!failed.empty() && !mat.empty()) finish(mat);  // one that was killed left it open
  // the scopes read CSV: the run's variables (parameters can't be CSV columns)
  const bool csv_out = mat.ends_with(".csv");
  const std::string file = mat.empty() || csv_out ? mat : mat.substr(0, mat.size() - 4) + ".csv";
  std::vector<OmcMessage> told;
  if (!mat.empty() && !csv_out) {
    // The file of a run that stopped may be empty, or end anywhere: what omc says of that is no fault of the model. What
    // it said of the model is taken before.
    if (!failed.empty()) told = omc.messages();
    const bool read =
        omc.call("filterSimulationResults(" + quote(mat) + ", " + quote(file) + ", readSimulationResultVars(" +
                     quote(mat) + ", readParameters=false, openmodelicaStyle=true))",
                 Omc::kToItsEnd) == "true";
    if (!read && failed.empty()) throw say("articula.msg.result-unreadable", {{"omc", omc.errors()}});
    if (!read) omc.call("getErrorString()");
  }
  std::ifstream csv(file, std::ios::binary);
  std::string header;
  // what omc said while it translated (articula#153): an initialization or a start value it assumed, for Messages; and
  // the overrides the run went without; then the parameters as it ran, and which of them the model has otherwise
  RunFacts facts;
  const auto said = [&](json out) {
    if (rebuilt) {
      std::ranges::move(omc.messages(), std::back_inserter(told));
      if (json m = messages_json(told); !m.empty()) out["messages"] = std::move(m);
      if (!started.empty()) unused = untaken(omc, model, init, prefix, started);
      if (fingerprint.empty()) fingerprint = build_fingerprint(omc);
    }
    out["version"] = version_of(omc, model, fingerprint);
    facts.components = made_with(omc);
    omc.errors();  // nothing of these is the run's to say
    if (!unused.empty()) out["unused"] = unused;
    json fixed = json::object();
    auto [parameters, units] = listed_in(init, prefix, facts, sizes, fixed);
    json over = json::object();
    const json took = taken(overrides, unused);
    for (const auto& [name, value] : took.items()) {
      if (!parameters.contains(name)) {  // where a variable starts
        over[name] = value;
        continue;
      }
      json& shown = parameters[name]["value"];
      const json now = shown.is_boolean() ? json(value == "true" || (value.is_number() && value != 0)) : value;
      const auto size = sizes.find(name);  // this build's value is the given one: the model's own is kept beside
      if ((size == sizes.end() ? shown : size->second.own) != now) over[name] = shown = now;
    }
    // those that a change of takes a build, for the page to say so: not the final ones
    if (!fixed.empty()) {
      Sizes would;
      untaken(omc, model, init, prefix, fixed, &would);
      for (const auto& [name, size] : would) out["builds"].push_back(name);
    }
    out["parameters"] = std::move(parameters);
    out["units"] = std::move(units);
    out["over"] = std::move(over);
    return out;
  };
  if (!failed.empty() &&
      (file.empty() || !std::getline(csv, header)))  // stopped before it wrote a row: nothing to plot
    return {said(json{{"t", json::array()},
                      {"series", json::object()},
                      {"names", json::array()},
                      {"rebuilt", rebuilt},
                      {"failure", failure_of(omc, failed)}}),
            {},
            std::move(facts)};
  if (file.empty() || (failed.empty() && !std::getline(csv, header))) {
    const auto m = answer.find("messages = \"");
    std::string why = m == std::string::npos ? "" : answer.substr(m + 12, answer.find("\",\n", m) - m - 12);
    // "Failed to build model: X" says nothing; omc's first Error line says why
    const std::string errors = omc.errors();
    const auto e = errors.find("Error: ");
    const std::string cause = e == std::string::npos ? "" : errors.substr(e + 7, errors.find('\n', e) - e - 7);
    throw say("articula.msg.simulation-failed", {{"why", trim(!cause.empty() ? cause : why.empty() ? errors : why)}});
  }
  const auto unprefix = [&](const std::string& cell) { return unprefixed(cell, prefix); };
  auto names = csv_cells(header);
  const fs::path scratch_dir = paperboat_home() / "cache" / "articula" / "runs";
  std::error_code ec;
  fs::create_directories(scratch_dir, ec);
  static std::atomic<std::uint64_t> reads{0};
#ifdef _WIN32
  const int pid = win32::current_pid();
#else
  const int pid = static_cast<int>(::getpid());
#endif
  const fs::path scratch = scratch_dir / ("read-" + std::to_string(pid) + "-" + std::to_string(reads++) + ".values");
  Values full = read_values(csv, names.size(), scratch);
  if (!csv_out) full = complete(omc, mat, names, std::move(full));
  for (auto& name : names) name = unprefix(name);
  const auto shown = wanted.empty() ? std::vector<bool>(names.size(), true) : kept(omc, wanted, names);
  std::vector<std::size_t> which{0};
  json all = json::array();
  std::set<std::string> all_names;
  for (std::size_t i = 1; i < names.size(); ++i) {
    if (!shown[i]) continue;
    which.push_back(i);
    all.push_back(names[i]);
    all_names.insert(names[i]);
  }
  Values values = names.empty() ? Values{} : only_columns(std::move(full), std::move(which));
  const std::vector<std::size_t> some = page_rows(values.rows);
  json series = json::object();
  for (std::size_t i = 0; i < all.size(); ++i)
    series[all[i].get_ref<const std::string&>()] = picked(values, i + 1, some);
  json out{{"t", names.empty() ? json::array() : picked(values, 0, some)},
           {"series", std::move(series)},
           {"names", std::move(all)},
           {"rebuilt", rebuilt}};
  if (!some.empty()) out["rows"] = values.rows;
  if (!failed.empty()) out["failure"] = failure_of(omc, failed);
  if (rebuilt) {
    fingerprint = build_fingerprint(omc);
    std::lock_guard lock(server_state().simulate.built_mutex);
    server_state().simulate.built[model] = {mat, prefix, signature, fingerprint, sizes};
  }
  // A filtered run lacks what the shapes read: shapes only for a full one (and one that ran to its end).
  if (filter.empty() && wanted.empty() && !csv_out && failed.empty()) {
    std::ifstream xml(mat.substr(0, mat.size() - 8) + "_visual.xml");
    std::stringstream text;
    text << xml.rdbuf();
    out["shapes"] = visual_shapes(text.str(), [&](const std::string& cref) -> json {
      const std::string name = unprefix(cref);
      if (all_names.contains(name)) return name;
      const double v = std::strtod(text_of(omc.call("val(" + cref + ", 0.0, " + quote(mat) + ")")).c_str(), nullptr);
      return std::isfinite(v) ? json(v) : json(0.0);
    });
    // the harness's m.world is the model's world
    for (auto& sh : out["shapes"]) sh["ident"] = unprefix(sh["ident"].get<std::string>());
    give_shape_files(omc, out["shapes"]);
  }
  return {said(std::move(out)), std::move(values), std::move(facts)};
}

}  // namespace

SetRun simulate_as_set(Omc& omc, const std::string& model) {
  json in{{"model", model}};
  // The experiment it names, as the page reads it (solver.ts, readSetup): {startTime, stopTime, tolerance,
  // numberOfIntervals, interval}, the annotation's, else omc's own. What it doesn't name is as in any new window.
  const std::string of = "(" + model + ", \"experiment\")";
  std::set<std::string> named;
  if (const std::string all = omc.call("getAnnotationNamedModifiers" + of); !trim(all).empty())
    for (const auto& one : parse_value(all).items) named.insert(one.atom);
  if (!named.empty()) {
    const OmValue options = parse_value(omc.call("getSimulationOptions(" + model + ")"));
    const auto number = [&](std::size_t i) { return std::stod(options[i].atom); };
    if (named.contains("StartTime")) in["start"] = number(0);
    if (named.contains("StopTime")) in["stop"] = number(1);
    if (named.contains("Tolerance")) in["tolerance"] = number(2);
    if ((named.contains("Interval") || named.contains("NumberOfIntervals")) && number(3) >= 1)
      in["intervals"] = static_cast<int>(number(3));
  }
  json given = json::object();
  const RunFlags flags = own_flags(omc, model, given);
  in["method"] = flags.method;
  in["overrides"] = given;
  std::string more;
  for (const std::string& flag : flags.more)
    // which variables are written is a setting of the run, not a flag of the program (".*": all of them, no filter)
    if (flag.starts_with("-variableFilter=")) {
      if (const std::string filter = flag.substr(flag.find('=') + 1); filter != ".*") in["filter"] = filter;
    } else {
      more += (more.empty() ? "" : " ") + flag;
    }
  in["flags"] = more;
  RunLog log;
  const std::atomic<bool> gone = false;
  std::optional<bool> stopped;
  Stops::Going going(server_state().stops, {}, std::nullopt, false);
  const auto alone = omc.alone();  // omc holds one class of a name: none of another file comes in during the run
  Simulated run = simulate_run(omc, in, log, gone, going, stopped);
  return {std::move(run.result), std::move(run.values)};
}

nlohmann::json visual_shapes(const std::string& xml, const std::function<json(const std::string&)>& resolve) {
  // ponytail: a scan for omc's fixed layout, not an XML parser; fine for what omc writes
  const auto inner = [](const std::string& text, const std::string& tag, std::size_t from = 0) -> std::string {
    const auto a = text.find("<" + tag + ">", from);
    if (a == std::string::npos) return "";
    const auto b = text.find("</" + tag + ">", a);
    return text.substr(a + tag.size() + 2, b - a - tag.size() - 2);
  };
  // a field's values in order: <exp>1.0</exp> a number, <cref>x</cref> what resolve says
  const auto values = [&](const std::string& field) {
    json out = json::array();
    for (std::size_t i = 0; (i = field.find('<', i)) != std::string::npos;) {
      const bool cref = field.compare(i, 6, "<cref>") == 0;
      if (!cref && field.compare(i, 5, "<exp>") != 0) {
        ++i;
        continue;
      }
      const auto a = i + (cref ? 6 : 5), b = field.find('<', a);
      const std::string v = trim(field.substr(a, b - a));
      out.push_back(cref ? resolve(v) : json(std::strtod(v.c_str(), nullptr)));
      i = b + 1;
    }
    return out;
  };
  json shapes = json::array();
  for (std::size_t at = 0; (at = xml.find("<shape>", at)) != std::string::npos;) {
    const auto end = xml.find("</shape>", at);
    const std::string s = xml.substr(at, end - at);
    json shape{{"ident", trim(inner(s, "ident"))}, {"type", trim(inner(s, "type"))}};
    for (const char* v : {"T", "r", "r_shape", "lengthDir", "widthDir", "color"}) shape[v] = values(inner(s, v));
    for (const char* v : {"length", "width", "height", "extra"}) {
      const json one = values(inner(s, v));
      shape[v] = one.empty() ? json(0.0) : one[0];
    }
    shapes.push_back(shape);
    at = end;
  }
  return shapes;
}

}  // namespace articula

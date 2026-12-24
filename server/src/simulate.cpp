// Simulate: build the model once, run it with its inputs and overrides, read its results and why a run failed, Cancel;
// the MultiBody shapes.

#include "ops.hpp"
#include "state.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <fstream>
#include <future>
#include <iostream>
#include <map>
#include <mutex>
#include <optional>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <string_view>
#include <thread>
#include <vector>

#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstring>

#ifdef _WIN32
#define NOMINMAX  // windows.h's min/max macros would break std::max
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>  // before anything pulls in windows.h
#include <ws2tcpip.h>

#include <array>
#include <cstdio>

#include "articula/win32.hpp"
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

#include "articula/posix.hpp"
#endif

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "text.hpp"

namespace articula {

namespace {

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

struct Input {
  bool boolean = false;
  std::string held;      // an enumeration's value it is held at (a Digital signal's '0'); a stimulus drives the others
  std::size_t dims = 0;  // of an array
  bool own = true;       // the model's, not a base's
};

// Adds the inputs `cls` has, its bases' too: a RealInput or other ...Input connector, or `input Real u`. True when each
// is `model`'s own Real, Integer or Boolean: all there is to know about them.
bool list_inputs(Omc& omc, const std::string& cls, const std::string& model, std::set<std::string>& visited,
                 std::map<std::string, Input>& out) {
  if (!visited.insert(cls).second) return true;
  static const std::set<std::string> simple = {"Real",      "Integer",      "Boolean",
                                               "RealInput", "IntegerInput", "BooleanInput"};
  bool plain = true;
  for (const auto& c : parse_value(omc.call("getComponents(" + cls + ")")).items) {
    if (c.size() < 12 || c[3].atom == "protected") continue;
    const std::string type = c[0].atom, name = type.substr(type.rfind('.') + 1);
    if (!name.ends_with("Input") && c[10].atom != "input") continue;
    out[c[1].atom] = {name == "BooleanInput" || type == "Boolean", "", c[11].size(), cls == model};
    plain = plain && cls == model && simple.contains(name) && c[11].size() == 0;
  }
  for (const auto& base : parse_value(omc.call("getInheritedClasses(" + cls + ")")).items)
    if (!base.atom.empty()) plain = list_inputs(omc, base.atom, model, visited, out) && plain;
  return plain;
}

// The elements of a class in getModelInstance's JSON.
const json& elements_of(const json& cls) {
  static const json none = json::array();
  const auto at = cls.find("elements");
  return at == cls.end() || !at->is_array() ? none : *at;
}

// The component `name` of a class there, its own or a base's; null when it has none. `started`: it has a start value.
const json* component_of(const json& cls, const std::string& name, bool& started) {
  const json::json_pointer modifiers("/modifiers");
  for (const json& e : elements_of(cls)) {
    if (e.value("$kind", "") == "component" && e.value("name", "") == name) {
      started = e.contains(modifiers / "start");
      return &e;
    }
    if (e.value("$kind", "") == "extends" && e.contains("baseClass"))
      if (const json* c = component_of(e["baseClass"], name, started)) {
        started = started || e.contains(modifiers / name / "start");
        return c;
      }
  }
  return nullptr;
}

// What a type there is in the end: Real, Integer, Boolean, String, or an enumeration's literal to hold it at: its '0',
// else its first. "" for a record or a connector of several variables.
std::string basic_type(const json& type, std::string literal = "") {
  if (type.is_string()) return type.get<std::string>();
  for (const json& e : elements_of(type))
    if (e.value("$kind", "") == "component")
      if (const std::string name = e.value("name", ""); literal.empty() || name == "'0'") literal = name;
  for (const json& e : elements_of(type))
    if (e.value("$kind", "") == "extends" && e.contains("baseClass"))
      return e["baseClass"] == "enumeration" ? type.value("name", "") + "." + literal
                                             : basic_type(e["baseClass"], literal);
  return "";
}

// The model's top-level inputs that nothing in it drives, `given` those with a stimulus. None where omc runs the model
// right by itself: it holds an input at its start value, else at 0.
std::map<std::string, Input> top_inputs(Omc& omc, const std::string& model, const json& given) {
  std::map<std::string, Input> out;
  std::set<std::string> visited;
  if (list_inputs(omc, model, model, visited, out)) return out;
  // one from a base may be switched off or given a value by `extends`, and a type may be of any kind: omc says
  const std::string said = omc.call("getModelInstance(" + model + ")");
  if (trim(said).empty()) return {};  // a model omc can't instantiate: the run says why
  const json instance = json::parse(text_of(said), nullptr, false);
  bool drive = false;
  std::erase_if(out, [&](auto& entry) {
    bool started = false;
    const json* c = component_of(instance, entry.first, started);
    if (!c || !c->contains("type") || c->value("condition", json()) == false) return true;
    if (c->contains("value")) return drive = true;  // omc drops the value of an input of the model it runs
    const json& type = (*c)["type"];
    // a variable of a type that is only named ...Input
    if (c->value(json::json_pointer("/prefixes/direction"), "") != "input" &&
        !(type.is_object() && type.value("restriction", "") == "connector"))
      return true;
    const std::string basic = basic_type(type);
    if (basic.empty() || basic == "String" || basic == "Clock") return true;
    entry.second.boolean = basic == "Boolean";
    entry.second.dims = c->value(json::json_pointer("/dims/typed"), json::array()).size();
    const bool number = basic == "Real" || basic == "Integer" || basic == "Boolean";
    if (!number) entry.second.held = basic;
    // 0, where omc holds an enumeration without a start value, is none of its values
    drive = drive || (number ? entry.second.own || given.contains(entry.first) : !started);
    return false;
  });
  if (!drive) out.clear();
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

/** Cancel: stop whatever the run has going in omc's work folder, for a second (make starts the next step), or until the
    next run starts, whose compiler is none of this Cancel's (articula#415): the next run waits while a stop is on its
    way (paperboatd takes a while to answer). In a container that is paperboatd's job alone (runtime.cancel), and nothing
    is signalled here; natively, and with a paperboatd that can't, the run's own processes are ended here. When none
    shows (Windows, a podman machine whose paperboatd can't, or omc itself is busy), end omc's session instead. */
json op_cancel(Omc& omc) {
  server_state().simulate.cancelled = true;
  const auto superseded = [run = server_state().simulate.run.load()] { return server_state().simulate.run != run; };
  int stopped = 0;
  // paperboatd is asked until it can't (it lacks runtime.cancel, or didn't answer in time: up to 5 s), then no more
  bool ask = omc.mode() != "native";
#ifndef _WIN32
  for (int i = 0; i < 10; ++i) {
    {
      const std::lock_guard stopping(server_state().simulate.stopping);
      if (superseded()) break;
      const int n = ask ? omc.cancel_run() : -1;
      if (n >= 0) {
        stopped += n;
      } else {
        ask = false;
        for (const auto& p : run_processes(omc)) stopped += ::kill(p.pid, SIGTERM) == 0;
      }
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
  }
#endif
  const std::lock_guard stopping(server_state().simulate.stopping);
#ifdef _WIN32
  if (ask && !superseded()) stopped += std::max(0, omc.cancel_run());
#endif
  if (stopped == 0 && !superseded()) omc.cancel();
  return json{{"stopped", stopped}};
}

namespace {

/** "-override=a=1,b=2" from {"a": 1, "b": 2}: names as Modelica writes them, finite numbers only. */
std::string override_flag(const json& overrides, const std::string& prefix) {
  std::string out;
  const auto num = [](double v) {
    std::ostringstream o;
    o.precision(17);
    o << v;
    return o.str();
  };
  for (const auto& [name, value] : overrides.items()) {
    if (name.empty() || !(std::isalpha(static_cast<unsigned char>(name[0])) || name[0] == '_') ||
        name.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.[]") !=
            std::string::npos)
      throw say("articula.msg.not-parameter", {{"name", name}});
    if (!value.is_number() || !std::isfinite(value.get<double>()))
      throw say("articula.msg.needs-number", {{"name", name}});
    out += (out.empty() ? "" : ",") + prefix + name + "=" + num(value.get<double>());
  }
  return out.empty() ? "" : "-override=" + out;
}

}  // namespace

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
    if (c.atom == "ArticulaSimHarness") continue;  // rebuilt from the run's inputs, which the signature has
    const std::string source = text_of(omc.call("getSourceFile(" + c.atom + ")"));
    if (std::ranges::any_of(libraries, [&](const std::string& d) { return source.starts_with(d); })) continue;
    all += c.atom + "\n" + omc.call("list(" + c.atom + ")") + "\n";
  }
  return std::to_string(std::hash<std::string>{}(all));
}

/** A run that built but stopped (articula#124), from omc's log: what kind ("assert", "init" or "other"), when, its
    own words, where in the model, the assert's condition; and the log, folded under the card. Lines are
    `STREAM | level | text`, continued as `| | | text`. */
json run_failure(const std::string& log) {
  json f{{"kind", "other"}, {"log", trim(log)}};
  std::string error;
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
  }
  if (!asserted && error.find("initialization") != std::string::npos) f["kind"] = "init";
  if (!f.contains("text")) f["text"] = error.empty() ? trim(log.substr(0, log.find('\n'))) : error;
  return f;
}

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

/** A shell word for omc's system(): single-quoted. */
std::string sh_word(const std::string& s) {
  std::string out = "'";
  for (const char c : s) out += c == '\'' ? std::string("'\\''") : std::string(1, c);
  return out + "'";
}

json simulate_run(Omc& omc, const json& in);  // below

}  // namespace

json op_run_result(const json& in) { return server_state().runs.result(in.value("run", 0)); }

json op_simulate(Omc& omc, const json& in, const Session& session) {
  auto& runs = server_state().runs;
  // a shared hub's: one at a time, and seen by everyone (runs.hpp); none, 0, on the desktop
  const int shared = server_state().shared ? runs.begin(session.person, user_model(in), in.value("stop", 1.0)) : 0;
  {
    const std::lock_guard stopping(server_state().simulate.stopping);
    ++server_state().simulate.run;
    server_state().simulate.cancelled = false;
  }
  // While omc works, say whether it compiles or simulates (progress pushes for this request).
  std::jthread watch([&](std::stop_token stop) {
    if (!session.push) return;
    std::string said;
    while (!stop.stop_requested()) {
      const auto procs = run_processes(omc);
      const std::string stage = std::any_of(procs.begin(), procs.end(), [](const RunProc& p) { return p.simulator; })
                                    ? "simulating"
                                : procs.empty() ? said
                                                : "compiling";
      if (!stage.empty() && stage != said) {
        session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", stage}, {"fraction", 0}}));
        runs.stage(shared, stage);
        said = stage;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(150));
    }
  });
  try {
    if (shared) {  // its turn: the hub's files as they are now, and whoever asked to run them has allowed them
      omc.read_again();
      omc.allow_code();
    }
    json result = simulate_run(omc, in);
    // Cancel keeps omc's session (a container's runtime.cancel): omc then answers normally that the run it killed
    // "failed", and that is not a failure the user should read (#394)
    if (server_state().simulate.cancelled && result.contains("failure")) throw say("articula.msg.cancelled");
    runs.end(shared, "done", result);
    return result;
  } catch (const std::exception& e) {
    if (server_state().simulate.cancelled) {
      runs.end(shared, "cancelled");
      throw say("articula.msg.cancelled");
    }
    runs.end(shared, "failed", nullptr, e.what());
    throw;
  }
}

namespace {

json simulate_run(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const double stop = in.value("stop", 1.0);
  if (!(stop > 0.0) || !std::isfinite(stop)) throw say("articula.msg.stop-time");
  // The solver settings (Studio's Simulate ▸ solver): omc's method, its tolerance, the output
  // intervals and the start time.
  static const std::set<std::string> methods = {"dassl",      "ida",      "cvode",     "euler", "heun",
                                                "rungekutta", "impeuler", "trapezoid", "gbode"};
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
  std::vector<std::string> run_flags;
  if (in.value("protected", false)) run_flags.push_back("-emit_protected");
  if (!in.value("equidistant", true)) run_flags.push_back("-noEquidistantTimeGrid");
  if (!in.value("events", true)) run_flags.push_back("-noEventEmit");
  if (const std::string iim = in.value("iim", ""); !iim.empty()) {
    if (iim != "symbolic" && iim != "none")
      throw say("articula.msg.bad-request", {{"why", "the initialization is symbolic or none"}});
    run_flags.push_back("-iim=" + iim);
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
    run_flags.push_back("-lv=" + list);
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
    run_flags.push_back(flag);
  }
  const auto joined = [&](std::string first) {
    for (const auto& f : run_flags) first += (first.empty() ? "" : " ") + f;
    return first;
  };

  // Top-level inputs have nothing driving them on their own: simulate a harness that holds the
  // model as `m` and feeds each input its stimulus (0 unless given), then name things as the model does.
  const json given = in.value("inputs", json::object());
  const auto inputs = top_inputs(omc, model, given);
  const std::string harness = "ArticulaSimHarness";
  const std::string prefix = inputs.empty() ? "" : "m.";
  if (!inputs.empty()) {
    std::string text = "model " + harness + "\n  " + model + " m;\nequation\n";
    for (const auto& [name, input] : inputs) {
      std::string value = input.held;
      if (value.empty()) value = stimulus(given.contains(name) ? given[name] : json::object(), input.boolean);
      if (input.dims) {
        value = "fill(" + value;
        for (std::size_t d = 1; d <= input.dims; ++d) value += ", size(m." + name + ", " + std::to_string(d) + ")";
        value += ")";
      }
      text += "  m." + name + " = " + value + ";\n";
    }
    omc.call("deleteClass(" + harness + ")");
    if (omc.call("loadString(" + quote(text + "end " + harness + ";\n") + ")") != "true")
      throw say("articula.msg.harness-failed", {{"omc", omc.errors()}});
  }
  struct Drop {
    Omc& omc;
    std::string cls;
    ~Drop() {
      if (!cls.empty()) omc.call("deleteClass(" + cls + ")");
    }
  } drop{omc, inputs.empty() ? "" : harness};

  std::string filter;
  const json overrides = in.value("overrides", json::object());
  if (!overrides.is_object()) throw say("articula.msg.bad-request", {{"why", "overrides are {name: number}"}});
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
                                num(stop) + " " + std::to_string(intervals) + " " + num(tolerance);
  std::string mat, answer;
  std::string failed;  // the log of a run that built but stopped (articula#124): read what it wrote, say why
  bool rebuilt = true;
  if (in.value("rerun", false)) {
    Built last;
    {
      auto& simulate = server_state().simulate;
      std::lock_guard lock(simulate.built_mutex);
      if (const auto it = simulate.built.find(model); it != simulate.built.end() && it->second.signature == signature)
        last = it->second;
    }
    const auto cut = last.result.rfind("_res.");
    const fs::path exe = cut == std::string::npos ? fs::path() : fs::path(last.result.substr(0, cut));
    // a model edited since its build (an equation, a class it uses) is built again: the old executable would run the old model
    if (!last.result.empty() && fs::exists(exe) && build_fingerprint(omc) == last.fingerprint) {
      // the built executable again, in its folder, with the run's own settings and the overrides
      const std::string flags = override_flag(overrides, last.prefix);
      const std::string log = exe.string() + ".rerun.log";
      std::string cmd = "cd " + sh_word(exe.parent_path().string()) + " && " + sh_word("./" + exe.filename().string()) +
                        " " + sh_word("-s=" + method);
      if (!flags.empty()) cmd += " " + sh_word(flags);
      for (const auto& f : run_flags) cmd += " " + sh_word(f);
      cmd += " -r=" + sh_word(last.result) + " > " + sh_word(log) + " 2>&1";
      const std::string code = text_of(omc.call("system(" + quote(cmd) + ")", std::chrono::minutes(5)));
      if (code != "0") {
        std::ifstream f(log);
        std::string text((std::istreambuf_iterator<char>(f)), {});
        failed = text.empty() ? "exit " + code
                              : omc.host_path(text);  // the executable wrote the container's paths (/work/project/…)
      }
      omc.call("closeSimulationResultFile()");  // omc keeps a result it read open: the run just wrote it again
      answer = "resultFile = \"" + last.result + "\"";
      mat = last.result;
      rebuilt = false;
    }
  }
  if (rebuilt) {
    std::string expr = "simulate(" + (inputs.empty() ? model : harness) + ", startTime=" + num(start) +
                       ", stopTime=" + num(stop) + ", numberOfIntervals=" + std::to_string(intervals) + ", method=\"" +
                       method + "\", tolerance=" + num(tolerance);
    // a filtered run is plain CSV: just those variables, no shapes
    if (!filter.empty()) expr += ", outputFormat=\"csv\", variableFilter=" + quote(filter);
    else if (format == "csv" || !wanted.empty())
      expr += ", outputFormat=" + quote(format) + (wanted.empty() ? "" : ", variableFilter=" + quote(wanted));
    if (const std::string flags = joined(override_flag(overrides, prefix)); !flags.empty())
      expr += ", simflags=" + quote(flags);
    answer = omc.call(expr + ")", std::chrono::minutes(5));
    const auto at = answer.find("resultFile = \"");
    if (at != std::string::npos) mat = answer.substr(at + 14, answer.find('"', at + 14) - at - 14);
    // built, but the run stopped: omc names no result, yet the executable wrote one up to the stop
    if (const auto m = answer.find("messages = \"Simulation execution failed"); mat.empty() && m != std::string::npos) {
      failed = answer.substr(m + 12, answer.find("\",\n", m) - m - 12);
      for (std::size_t q; (q = failed.find("\\\"")) != std::string::npos;) failed.replace(q, 2, "\"");
      const bool csv = !filter.empty() || format == "csv";
      const fs::path partial =
          fs::path(text_of(omc.call("cd()"))) / ((inputs.empty() ? model : harness) + (csv ? "_res.csv" : "_res.mat"));
      if (fs::exists(partial)) mat = partial.string();
    }
  }
  // the scopes read CSV: the run's variables (parameters can't be CSV columns)
  const bool csv_out = mat.ends_with(".csv");
  const std::string file = mat.empty() || csv_out ? mat : mat.substr(0, mat.size() - 4) + ".csv";
  if (!mat.empty() && !csv_out &&
      omc.call("filterSimulationResults(" + quote(mat) + ", " + quote(file) + ", readSimulationResultVars(" +
                   quote(mat) + ", readParameters=false, openmodelicaStyle=true))",
               std::chrono::minutes(1)) != "true" &&
      failed.empty())
    throw say("articula.msg.result-unreadable", {{"omc", omc.errors()}});
  std::ifstream csv(file);
  std::string header;
  // what omc said while it translated (articula#153): an initialization or a start value it assumed, for Messages
  const auto said = [&](json out) {
    if (rebuilt)
      if (json m = messages_json(omc.messages()); !m.empty()) out["messages"] = std::move(m);
    return out;
  };
  if (!failed.empty() &&
      (file.empty() || !std::getline(csv, header)))  // stopped before it wrote a row: nothing to plot
    return said(json{{"t", json::array()},
                     {"series", json::object()},
                     {"names", json::array()},
                     {"rebuilt", rebuilt},
                     {"failure", failure_of(omc, failed)}});
  if (file.empty() || (failed.empty() && !std::getline(csv, header))) {
    const auto m = answer.find("messages = \"");
    std::string why = m == std::string::npos ? "" : answer.substr(m + 12, answer.find("\",\n", m) - m - 12);
    // "Failed to build model: X" says nothing; omc's first Error line says why
    const std::string errors = omc.errors();
    const auto e = errors.find("Error: ");
    const std::string cause = e == std::string::npos ? "" : errors.substr(e + 7, errors.find('\n', e) - e - 7);
    throw say("articula.msg.simulation-failed", {{"why", trim(!cause.empty() ? cause : why.empty() ? errors : why)}});
  }
  // the harness's m.x is the model's x, der(m.x) its der(x)
  const auto unprefix = [&](std::string cell) {
    for (const std::string& from : {prefix, "der(" + prefix})
      if (!prefix.empty() && cell.starts_with(from))
        return (from.size() > prefix.size() ? "der(" : "") + cell.substr(from.size());
    return cell;
  };
  json names = json::array();
  std::vector<std::vector<json>> columns;
  for (const auto& cell : csv_cells(header)) names.push_back(unprefix(cell));
  columns.resize(names.size());
  for (std::string line; std::getline(csv, line);) {
    const auto row = numbers(line);
    for (std::size_t i = 0; i < columns.size() && i < row.size(); ++i) columns[i].push_back(row[i]);
  }
  json series = json::object();
  json all = json::array();
  for (std::size_t i = 1; i < names.size(); ++i) {
    series[names[i].get<std::string>()] = columns[i];
    all.push_back(names[i]);
  }
  json out{{"t", columns.empty() ? std::vector<json>{} : columns[0]},
           {"series", series},
           {"names", all},
           {"rebuilt", rebuilt}};
  if (!failed.empty()) out["failure"] = failure_of(omc, failed);
  if (rebuilt) {
    const std::string fingerprint = build_fingerprint(omc);
    std::lock_guard lock(server_state().simulate.built_mutex);
    server_state().simulate.built[model] = {mat, prefix, signature, fingerprint};
  }
  // A filtered run lacks what the shapes read: shapes only for a full one (and one that ran to its end).
  if (filter.empty() && wanted.empty() && !csv_out && failed.empty()) {
    std::ifstream xml(mat.substr(0, mat.size() - 8) + "_visual.xml");
    std::stringstream text;
    text << xml.rdbuf();
    out["shapes"] = visual_shapes(text.str(), [&](const std::string& cref) -> json {
      const std::string name = unprefix(cref);
      if (series.contains(name)) return name;
      const double v = std::strtod(text_of(omc.call("val(" + cref + ", 0.0, " + quote(mat) + ")")).c_str(), nullptr);
      return std::isfinite(v) ? json(v) : json(0.0);
    });
    // the harness's m.world is the model's world
    for (auto& sh : out["shapes"]) sh["ident"] = unprefix(sh["ident"].get<std::string>());
  }
  return said(std::move(out));
}

}  // namespace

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

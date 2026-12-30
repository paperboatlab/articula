// Export: a station served and stopped, Export as ▸ (transfer_export: station, linear, FMU, flat, equations, results),
// export --from-pst.

#include "columns.hpp"
#include "ops.hpp"
#include "state.hpp"
#include "temp_dir.hpp"

#include <memory>

#include "common.hpp"
#include "articula/write.hpp"

namespace articula {

namespace {

constexpr const char* kExportFolder = "articula-export";  // -XXXXXX, under the temp folder

// "status": building (not listening yet), running, or exited (with the log's tail). `offset`
// asks for the log from that byte on: the console streams a long build instead of re-reading it.
json serve_status(int port, std::size_t offset) {
  auto& served = server_state().served;
  std::lock_guard lock(served.mutex);
  const auto it = served.stations.find(port);
  if (it == served.stations.end()) throw say("articula.msg.no-station", {{"port", std::to_string(port)}});
  const pid_t pid = it->second.pid;
  const fs::path log = it->second.log;
  ServedStation exited;  // its log is read here for the last time, and then it goes
  std::string state = listening(port) ? "running" : "building";
#ifdef _WIN32
  if (!win32::running(pid)) {
    win32::wait(pid);
#else
  int st = 0;
  if (waitpid(pid, &st, WNOHANG) == pid) {
#endif
    state = "exited";
    exited = std::move(it->second);
    served.stations.erase(it);
  }
  std::error_code ec;
  const auto size = fs::file_size(log, ec);
  std::string chunk;
  std::size_t at = offset;
  if (!ec) {
    // the first call (offset 0) shows the last 64 KiB, not a whole old log
    if (at == 0 && size > 64 * 1024) at = size - 64 * 1024;
    if (at > size) at = 0;
    if (at < size) {
      std::ifstream f(log, std::ios::binary);
      f.seekg(static_cast<std::streamoff>(at));
      chunk.resize(static_cast<std::size_t>(size - at));
      f.read(chunk.data(), static_cast<std::streamsize>(chunk.size()));
      chunk.resize(static_cast<std::size_t>(f.gcount()));
      at += chunk.size();
    }
  }
  json out{{"port", port}, {"name", log.stem().string()}, {"state", state}, {"log", chunk},
           {"offset", at}, {"tail", log_tail(log)}};
  // While it builds, paperboat says how far (pb#332): stage (prepare, configure, compile, waiting),
  // elapsed seconds, and a failure's one-line error. Absent with a paperboat older than `status`.
  if (state == "building") {
    try {
      for (const auto& b :
           json::parse(paperboat_output("status " + std::to_string(port) + " --json")).value("stations", json::array()))
        if (b.value("port", 0) == port && b.value("state", "") != "running") {
          for (const char* key : {"stage", "elapsed", "error"})
            if (b.contains(key)) out[key] = b[key];
          if (b.value("state", "") == "failed") out["failed"] = true;
        }
    } catch (...) {}
  }
  return out;
}

// "stop": end the session it was started in (Simplicial's `run` and the station under it).
json serve_stop(int port) {
  auto& served = server_state().served;
  std::lock_guard lock(served.mutex);
  if (const auto it = served.stations.find(port); it != served.stations.end()) {
#ifdef _WIN32
    win32::kill_tree(it->second.pid);  // its job: the build or station it started too
    win32::wait(it->second.pid);
#else
    kill(-it->second.pid, SIGTERM);
    waitpid(it->second.pid, nullptr, 0);
#endif
    served.stations.erase(it);
  }
  return json{{"port", port}, {"state", "stopped"}};
}

// Where a station of `model` is made: in `at`, a folder of its export's own that goes with it. An export so finds nothing
// of an earlier one's (generate keeps a station's descriptor), and no other user of the computer reads it.
fs::path station_folder(const TempDir& at, const std::string& model) {
  if (at.path.empty())
    throw say("articula.msg.cannot-write",
              {{"path", fs::temp_directory_path().string()}, {"why", std::strerror(errno)}});
  std::string name = model.substr(model.rfind('.') == std::string::npos ? 0 : model.rfind('.') + 1);
  for (auto& c : name)
    if (!std::isalnum(static_cast<unsigned char>(c))) c = '_';
  return at.path / name;
}

// The station of in's model, generated in `dir`: generate's answer.
json make_station(Omc& omc, const json& in, const Session& session, const fs::path& dir) {
  const std::string restriction = text_of(omc.call("getClassRestriction(" + user_model(in) + ")"));
  if (restriction != "model" && restriction != "block") throw say("articula.msg.station-model-only");
  json g = in;
  g["out"] = dir.string();
  g["dry"] = false;
  std::error_code ec;
  fs::remove_all(dir / "meshes", ec);  // an earlier export's: one the model no longer draws isn't packed
  json out = op_generate(omc, g, session);
  if (session.push)
    session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", "build"}, {"fraction", 0.8}}));
  return out;
}

// The station made in `dir`, its module built and the two packed beside it: generate's answer with the package,
// `pst_path`.
json pack_station(Omc& omc, const json& in, const Session& session, const fs::path& dir) {
  json out = make_station(omc, in, session, dir);
  if (session.done_with_omc) session.done_with_omc();  // the build below takes long: the others go on
  const auto tell = [&](const std::string& line) {
    if (session.push && !line.empty()) session.push(wire(json{{"op", "log"}, {"level", "info"}, {"text", line}}));
  };
  // the station module for Julix (simplicial#256), built in Paperboat's build image (paperboat#300); pack packs it
  tell("building the station module (station.wasm)…");
  const ModuleBuild module = build_station_module(dir, dir.string() + ".module.log", tell, session.stop);
  // a station runs from its module everywhere (paperboat#301): without one there is no .pst, and the export says why
  if (!module.built) throw say("articula.msg.station-not-packed", {{"why", module.note}});
  out["module"] = true;
  const fs::path pst = dir.string() + ".pst", log = dir.string() + ".log";
  const int code = run_paperboat_streaming(
      {"pack", dir.string(), "--out", pst.string(), "--json-stream"}, log,
      [&](const std::string& line) {
        // its JSON-stream lines are progress, not prose: show the readable milestones only
        try {
          const json e = json::parse(line);
          if (e.value("event", "") == "progress") {
            const int files = e.value("files", 0), total = e.value("total", 0);
            if (total > 0 && (files == total || files % std::max(1, total / 10) == 0))
              tell("packing " + std::to_string(files) + "/" + std::to_string(total) + " files…");
          } else if (e.value("event", "") == "result") {
            if (e.value("ok", false))
              tell("packed " + e.value("name", std::string("station")) + " · " + std::to_string(e.value("files", 0)) +
                   " files");
          } else {
            tell(line);
          }
        } catch (const std::exception&) {
          tell(line);
        }
      },
      session.stop);
  if (code != 0) throw paperboat_failed("pack", code, log, false);
  out["pst_path"] = pst.string();
  return out;
}

}  // namespace

// The run notch's station: mode "serve" starts it on the given port if free, else a free one, and returns at once (poll
// "status": it builds first, minutes); "stop" ends one.
json op_export(Omc& omc, const json& in, const Session& session) {
  const std::string mode = in.value("mode", "");
  if (mode == "status") return serve_status(in.value("port", 0), static_cast<std::size_t>(in.value("offset", 0)));
  if (mode == "stop") return serve_stop(in.value("port", 0));
  if (mode != "serve") throw say("articula.msg.bad-request", {{"why", "export mode is serve, status or stop"}});
  auto at = std::make_unique<TempDir>(kExportFolder);
  const fs::path dir = station_folder(*at, user_model(in)), log = dir.string() + ".log";
  json out = make_station(omc, in, session, dir);
  // a restart asks for the port it just left, so a paperboat tab on it reconnects
  const int want = in.value("port", 0);
  const int port = want > 0 && !listening(want) ? want : free_port();
  const pid_t pid = spawn_paperboat({"run", dir.string(), "--port", std::to_string(port), "--verbose", "--time"}, log);
  {
    std::lock_guard lock(server_state().served.mutex);
    server_state().served.stations[port] = {pid, log, std::move(at)};
  }
  out["name"] = dir.filename().string();
  out["state"] = "building";
  out["port"] = port;
  out["log"] = log.string();
  return out;
}

void leave_stations() {
  auto& served = server_state().served;
  std::lock_guard lock(served.mutex);
  for (auto& [port, one] : served.stations) {
#ifdef _WIN32
    const bool runs = win32::running(one.pid);
#else
    const bool runs = waitpid(one.pid, nullptr, WNOHANG) == 0;
#endif
    if (runs) one.at->path.clear();
  }
  served.stations.clear();
}

// ── Export as ▸ (the kit's TransferDialog; plans/2026-11-27_10-55_articula_export_import.md): writes into the workspace.

namespace {

std::string slurp(const fs::path& p) {
  std::ifstream f(p, std::ios::binary);
  if (!f) throw say("articula.msg.no-file", {{"path", p.string()}});
  return {std::istreambuf_iterator<char>(f), {}};
}

// omc's linearize at the operating point, its model written in `lang` (julia, python, matlab, modelica): the file, and
// the values of the point and of the model's own setup that omc didn't take (untaken).
std::pair<fs::path, json> linearize(Omc& omc, const std::string& model, const json& in, const std::string& lang) {
  static const std::map<std::string, std::string> ext{
      {"julia", "jl"}, {"python", "py"}, {"matlab", "m"}, {"modelica", "mo"}};
  if (!ext.contains(lang))
    throw say("articula.msg.bad-request", {{"why", "the language is julia, python, matlab or modelica, not " + lang}});
  const double at = in.value("at", 0.0);
  json set = in.value("set", json::object());
  const std::string flags = own_flags(omc, model, set).text();
  const auto alone = omc.alone();  // the option is omc's, for every call
  const Omc::Undo option(omc, "setCommandLineOptions(\"--linearizationDumpLanguage=modelica\")");
  omc.call("setCommandLineOptions(\"--linearizationDumpLanguage=" + lang + "\")");
  const fs::path file = fs::path(omc.workdir()) / ("linearized_model." + ext.at(lang));
  std::error_code ec;
  fs::remove(file, ec);
  const std::string said = omc.call(
      "linearize(" + model + ", startTime=0, stopTime=" + std::to_string(at) + ", simflags=" + quote(flags) + ")",
      Omc::kToItsEnd);
  if (!fs::is_regular_file(file)) throw say("articula.msg.linearize-failed", {{"omc", omc.errors()}, {"said", said}});
  return {file, untaken(omc, model, fs::path(omc.workdir()) / (model + "_init.xml"), "", set)};
}

// The julia dump's matrices and names (`local A = [0 1; …]`, `inputVars = ["u"]`).
struct Linear {
  std::vector<std::vector<double>> A, B, C, D;
  std::vector<std::string> states, inputs, outputs;
};

Linear read_linear(const std::string& text) {
  const auto block = [&](const std::string& key) -> std::string {
    const std::size_t at = text.find("local " + key + " = [");
    if (at == std::string::npos) return "";
    const std::size_t open = text.find('[', at), close = text.find(']', open);
    return text.substr(open + 1, close - open - 1);
  };
  const auto matrix = [&](const std::string& key) {
    std::vector<std::vector<double>> rows;
    std::stringstream all(block(key));
    for (std::string row; std::getline(all, row, ';');) {
      std::stringstream cells(row);
      std::vector<double> r;
      for (std::string c; cells >> c;) r.push_back(std::stod(c));
      if (!r.empty()) rows.push_back(r);
    }
    return rows;
  };
  const auto names = [&](const std::string& key) {
    std::vector<std::string> out;
    const std::size_t at = text.find(key);  // `inputVars  = ["u"]`: the spaces vary
    if (at == std::string::npos) return out;
    const std::size_t open = text.find('[', at);
    const std::string list = text.substr(open, text.find(']', open) - open);
    static const std::regex quoted("\"([^\"]*)\"");
    for (std::sregex_iterator i(list.begin(), list.end(), quoted), e; i != e; ++i) out.push_back((*i)[1]);
    return out;
  };
  return {matrix("A"),        matrix("B"),        matrix("C"),        matrix("D"),
          names("stateVars"), names("inputVars"), names("outputVars")};
}

std::string ident(std::string s) {
  for (auto& c : s)
    if (!std::isalnum(static_cast<unsigned char>(c)) && c != '_') c = '_';
  return s.empty() || std::isdigit(static_cast<unsigned char>(s[0])) ? "v" + s : s;
}

// The linear model as a Modelica class the generator turns into a station: x the states' deviation from the
// operating point, one RealInput per input, one RealOutput per output (deviations too).
std::string linear_class(const Linear& l, const std::string& name, const std::string& comment) {
  const std::size_t n = l.A.size(), m = l.inputs.size(), p = l.outputs.size();
  if (!n || !m || !p)
    throw say("articula.msg.linear-sizes",
              {{"states", std::to_string(n)}, {"inputs", std::to_string(m)}, {"outputs", std::to_string(p)}});
  const auto mat = [](const std::vector<std::vector<double>>& M, std::size_t r, std::size_t c) {
    std::ostringstream o;
    o.precision(17);
    o << "[";
    for (std::size_t i = 0; i < r; ++i) {
      for (std::size_t j = 0; j < c; ++j) o << (j ? ", " : "") << (i < M.size() && j < M[i].size() ? M[i][j] : 0.0);
      if (i + 1 < r) o << "; ";
    }
    return o.str() + "]";
  };
  std::ostringstream o;
  std::vector<std::string> ins, outs;
  for (const auto& u : l.inputs) ins.push_back(ident(u));
  for (const auto& y : l.outputs) outs.push_back(ident(y));
  const auto list = [](const std::vector<std::string>& v) {
    std::string s;
    for (const auto& x : v) s += (s.empty() ? "" : ", ") + x;
    return "{" + s + "}";
  };
  std::string states;
  for (const auto& x : l.states) states += (states.empty() ? "" : ", ") + x;
  o << "model " << name << " " << quote(comment) << "\n"
    << "  parameter Real A[" << n << ", " << n << "] = " << mat(l.A, n, n) << ";\n"
    << "  parameter Real B[" << n << ", " << m << "] = " << mat(l.B, n, m) << ";\n"
    << "  parameter Real C[" << p << ", " << n << "] = " << mat(l.C, p, n) << ";\n"
    << "  parameter Real D[" << p << ", " << m << "] = " << mat(l.D, p, m) << ";\n"
    << "  Real x[" << n << "](each start = 0, each fixed = true) " << quote("from the operating point: " + states)
    << ";\n";
  for (const auto& u : ins)
    o << "  Modelica.Blocks.Interfaces.RealInput " << u << " \"from its value at the operating point\";\n";
  for (const auto& y : outs)
    o << "  Modelica.Blocks.Interfaces.RealOutput " << y << " \"from its value at the operating point\";\n";
  o << "equation\n  der(x) = A * x + B * " << list(ins) << ";\n  " << list(outs) << " = C * x + D * " << list(ins)
    << ";\nend " << name << ";\n";
  return o.str();
}

// The first link on the way to `file` or in its place, by its path from the folder or hub (`rel` is the file's own);
// "" when there is none.
std::string linked(const files::Beneath& file, const std::string& rel) {
  try {
    return file.what() == files::Beneath::What::link ? rel : "";
  } catch (const files::Refused& no) {
    return no.path;
  }
}

// The folders on the way to `file`, made before it is worked out: those that were made for it go again while empty.
// `beneath`: the file, where it is inside the open folder or hub.
class MadeFolders {
 public:
  MadeFolders(const fs::path& file, const std::optional<files::Beneath>& beneath) : folder_(file.parent_path()) {
    for (fs::path at = folder_; !at.empty() && !fs::exists(at); at = at.parent_path()) ++made_;
    if (!beneath) {
      fs::create_directories(folder_);
      return;
    }
    try {
      beneath->make_parents();
    } catch (const std::runtime_error&) {
      refuse_write(file);
    }
  }
  ~MadeFolders() {
    std::error_code ec;
    for (; made_ && fs::is_empty(folder_, ec) && !ec && fs::remove(folder_, ec); --made_)
      folder_ = folder_.parent_path();
  }
  MadeFolders(const MadeFolders&) = delete;
  MadeFolders& operator=(const MadeFolders&) = delete;

 private:
  fs::path folder_;
  int made_ = 0;
};

}  // namespace

// Export as ▸ one kind, into `root` (the workspace; the CLI: the current folder). See server.hpp.
nlohmann::json transfer_export(Omc& omc, const nlohmann::json& in, const fs::path& root, bool confined,
                               const Session& session) {
  const std::string kind = in.value("kind", "");
  const std::string model = user_model(in);
  const std::string rel = in.value("out", "");
  if (rel.empty()) throw say("articula.msg.bad-request", {{"why", "an export needs out: where it goes"}});
  // relative to the workspace, or (outside a hub) anywhere: an absolute path or ~/…
  const fs::path given = rel == "~" || rel.starts_with("~/") ? fs::path(home_dir() + rel.substr(1)) : fs::path(rel);
  const fs::path out = (given.is_absolute() ? given : root / given).lexically_normal();
  if (confined && !inside(out, root)) throw say("articula.msg.export-in-hub", {{"path", rel}});
  refuse_in_example(out);
  static const std::set<std::string> kinds{"station", "linear",    "linear-station", "fmu",
                                           "flat",    "equations", "results"};
  if (!kinds.contains(kind))
    throw say("articula.msg.bad-request",
              {{"why", "export as " + kind + ": unknown kind"}});  // before making any folder
  const auto shown = [&] { return inside(out, root) ? out.lexically_relative(root).generic_string() : out.string(); };
  // Inside the open folder or hub everything is looked at, made and written beneath it, as Boards and pins are: through
  // no link. Outside it (a path the person typed) as they typed it.
  std::optional<files::Beneath> beneath;
  if (inside(out, root) && fs::is_directory(root)) {
    if (!out.has_filename() || shown() == ".")
      throw say("articula.msg.cannot-write", {{"path", rel}, {"why", "it isn't a regular file"}});
    beneath = files::Beneath::under(root, shown());
    if (const std::string link = linked(*beneath, shown()); !link.empty())
      throw say("articula.msg.export-linked", {{"path", link}});
  }
  // a file there already: say so and write nothing, unless the caller asked (and so the user agreed) to replace it
  if (!in.value("replace", false) && (beneath ? beneath->what() != files::Beneath::What::nothing : fs::exists(out)))
    return {{"exists", shown()}};
  const MadeFolders folders(out, beneath);
  const auto stage = [&](const char* s) {
    if (session.push)
      session.push(wire(json{{"op", "progress"}, {"id", in.value("id", json())}, {"stage", s}, {"fraction", 0}}));
  };
  // written whole, at the end (write_file), and not once it was stopped: a file there before is as it was
  const auto write = [&](const std::string& bytes) {
    if (session.stop.stop_requested()) throw say("articula.msg.export-stopped");
    if (beneath) write_file(*beneath, bytes);
    else write_file(out, bytes);
  };
  const auto copy = [&](const fs::path& from) { write(read_whole(from)); };
  json notes = json::array();
  const auto went_without = [&](const json& left) {
    for (const auto& one : left)
      notes.push_back(one["name"].get<std::string>() + "=" +
                      (one["value"].is_string() ? one["value"].get<std::string>() : one["value"].dump()) +
                      " was not used: " + one["why"].get<std::string>());
  };
  if (kind == "station") {
    const TempDir own(kExportFolder);
    const json r = pack_station(omc, in, session, station_folder(own, model));
    copy(r.at("pst_path").get<std::string>());
    notes.push_back(r.value("reason", ""));
    for (const auto& one : r.at("left_out")) notes.push_back(one);
    notes.push_back("with its station module (station.wasm)");
  } else if (kind == "linear") {
    stage("linearizing");
    const auto [file, left] = linearize(omc, model, in, in.value("lang", "julia"));
    copy(file);
    went_without(left);
  } else if (kind == "linear-station") {
    stage("linearizing");
    const auto [linearized, left] = linearize(omc, model, in, "julia");
    const Linear l = read_linear(slurp(linearized));
    went_without(left);
    std::string stem = model.substr(model.rfind('.') == std::string::npos ? 0 : model.rfind('.') + 1) + "Linear";
    const std::string at = override_list(taken(in.value("set", json::object()), left));
    const std::string comment = model + " linearised at " + (at.empty() ? "its start" : at) + " (Articula)";
    const fs::path file = fs::path(omc.workdir()) / (stem + ".mo");
    std::ofstream(file) << linear_class(l, stem, comment);
    const Omc::Undo drop(omc, "deleteClass(" + stem + ")");
    {
      const auto turn = omc.alone();  // a refusal's reason is read by a second call
      if (omc.call("loadFile(" + quote(omc.omc_path(file.string())) + ")") != "true")
        throw say("articula.msg.linear-load", {{"omc", omc.errors()}});
    }
    json g = in;
    g["model"] = stem;
    g["source"] = file.string();
    // the exact matrices, so the station gives them (Model::linear()) over the ports and states it names
    json ins = json::array(), outs = json::array(), states = json::array();
    for (const auto& u : l.inputs) ins.push_back(ident(u));
    for (const auto& y : l.outputs) outs.push_back(ident(y));
    for (std::size_t k = 0; k < l.A.size(); ++k)
      states.push_back(k < l.states.size() ? l.states[k] : "x[" + std::to_string(k + 1) + "]");
    g["linear"] = {{"states", states}, {"inputs", ins}, {"outputs", outs}, {"A", l.A},
                   {"B", l.B},         {"C", l.C},      {"D", l.D}};
    const TempDir own(kExportFolder);
    const json r = pack_station(omc, g, session, station_folder(own, stem));
    copy(r.at("pst_path").get<std::string>());
    notes.push_back("with its station module (station.wasm)");
    notes.push_back(std::to_string(l.A.size()) + " states, inputs and outputs from the operating point");
  } else if (kind == "fmu") {
    stage("building the FMU");
    const std::string version = in.value("fmi", "2.0"), type = in.value("fmuType", "cs"),
                      solver = in.value("fmu_solver", "cvode");
    if (version != "2.0")
      throw say("articula.msg.bad-request",
                {{"why", "OpenModelica can't make an FMU for FMI " + version + ": it makes them for FMI 2.0"}});
    if (type != "cs" && type != "me") throw say("articula.msg.bad-request", {{"why", "the FMU is cs or me"}});
    if (solver != "cvode" && solver != "euler")
      throw say("articula.msg.bad-request", {{"why", "the FMU solver is cvode or euler"}});
    const auto alone = omc.alone();  // the option is omc's, for every call
    const Omc::Undo option(omc, "setCommandLineOptions(\"--fmiFlags=\")");
    if (type == "cs") omc.call("setCommandLineOptions(\"--fmiFlags=s:" + solver + "\")");
    // Built under the model's name: omc's C sources include one another by the name as an identifier, and make takes a
    // name with a space for two, so the file's own name, which a person chooses, isn't one to build under (#655).
    const OmValue built =
        parse_value(omc.call("buildModelFMU(" + model + ", version=" + quote(version) + ", fmuType=" + quote(type) +
                                 ", fileNamePrefix=" + quote(ident(model)) + ", platforms={\"static\"})",
                             Omc::kToItsEnd));
    if (!fs::is_regular_file(built.atom))
      throw say("articula.msg.omc-failed", {{"call", "buildModelFMU"}, {"omc", omc.errors()}});
    copy(built.atom);
  } else if (kind == "flat") {
    stage("flattening");
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    const std::string text = text_of(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2)));
    if (text.empty()) throw say("articula.msg.omc-failed", {{"call", "instantiateModel"}, {"omc", omc.errors()}});
    write(text);
  } else if (kind == "equations") {
    stage("flattening");
    const std::string level = in.value("stage", "backEnd");
    if (level != "flat" && level != "optimiser" && level != "backEnd")
      throw say("articula.msg.bad-request", {{"why", "the stage is flat, optimiser or backEnd"}});
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    const OmValue dump = parse_value(omc.call("dumpXMLDAE(" + model + ", translationLevel=" + quote(level) +
                                                  ", addMathMLCode=" + (in.value("mathml", false) ? "true" : "false") +
                                                  ", addSolvingInfo=" + (in.value("solving", true) ? "true" : "false") +
                                                  ", fileNamePrefix=" + quote(out.stem().string()) + ")",
                                              std::chrono::minutes(5)));
    if (!dump.is_list || dump.size() < 2 || dump[0].atom != "true")
      throw say("articula.msg.omc-failed", {{"call", "dumpXMLDAE"}, {"omc", omc.errors()}});
    copy(dump[1].atom);
  } else if (kind == "results") {
    if (!in.contains("run") || !in["run"].is_number_integer()) throw say("articula.msg.no-results");
    if (session.stop.stop_requested()) throw say("articula.msg.export-stopped");
    const std::string of = in.value("source", "").empty() ? model : in["source"].get<std::string>();
    // a block at a time from the run's results file; the person's Stop, and the server's end, stop it on either side
    const Kept::Table table = server_state().kept.table(
        of, in["run"].get<int>(), [](const std::string& name) { return !omc_own(name); }, session.stop);
    // beside the file under a name of its own, written as it is made (it may be large), then over the file
    static std::atomic<std::uint64_t> parts{0};
    const std::string name = out.filename().string() + ".part-" + std::to_string(parts++);
    struct Part {
      fs::path file;
      std::optional<files::Beneath> beneath;
      bool keep = false;
      ~Part() {
        std::error_code ec;
        try {
          if (!keep && beneath) beneath->remove();
          else if (!keep) fs::remove(file, ec);
        } catch (const std::runtime_error&) {}  // a link is on the way to it: it stays
      }
    } part{out.parent_path() / name, beneath ? std::optional(beneath->beside(name)) : std::nullopt};
    std::ofstream file;
    try {
      file = part.beneath ? part.beneath->write() : std::ofstream(part.file, std::ios::binary | std::ios::trunc);
    } catch (const std::runtime_error&) {
      refuse_write(out);
    }
    // headed as the kit's Export CSV heads them, and Paperboat's: `t (s)`, then `name (unit)` (articula#341)
    std::vector<std::string> head{"t (s)"};
    for (std::size_t i = 1; i < table.names.size(); ++i)
      head.push_back(table.units[i].empty() ? table.names[i] : table.names[i] + " (" + table.units[i] + ")");
    const std::size_t written = write_csv(file, head, table.next, session.stop);
    file.close();
    if (!file) throw say("articula.msg.cannot-write", {{"path", out.filename().string()}, {"why", "the disk is full"}});
    if (session.stop.stop_requested()) throw say("articula.msg.export-stopped");
    if (written != table.rows) throw say("articula.msg.run-gone");  // its file has fewer
    if (part.beneath) {
      try {
        part.beneath->rename(*beneath);
      } catch (const std::runtime_error&) {
        refuse_write(out);
      }
    } else {
      std::error_code ec;
      fs::rename(part.file, out, ec);
      if (ec) throw say("articula.msg.cannot-write", {{"path", out.filename().string()}, {"why", ec.message()}});
    }
    part.keep = true;
  } else {
    throw say("articula.msg.bad-request", {{"why", "export as " + kind + ": unknown kind"}});
  }
  return {{"path", shown()}, {"bytes", beneath ? beneath->bytes() : fs::file_size(out)}, {"notes", notes}};
}

fs::path keep_old(const fs::path& pst) {
  // never over one kept before (QA 0.4.0 B2): the first, <name>.old.pst, is the original; the later ones are numbered
  const std::string stem = pst.stem().string();
  fs::path old = pst.parent_path() / (stem + ".old.pst");
  for (int n = 2; fs::exists(old); ++n) old = pst.parent_path() / (stem + ".old-" + std::to_string(n) + ".pst");
  write_file(old, read_whole(pst));  // a copy: the new package is then written over it, or it stays as it was
  return old;
}

namespace {

// Whether a file can be made in `dir`: asked before the export and the module build, not after (QA 0.4.0 N3).
void writable_or_throw(const fs::path& dir) {
  if (!fs::is_directory(dir)) return;  // made later, with the package
  const fs::path probe =
      dir / (".articula-write-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
  std::ofstream f(probe, std::ios::binary);
  if (!f) throw say("articula.msg.pst-unwritable", {{"dir", dir.string()}, {"why", std::strerror(errno)}});
  f.close();
  std::error_code ec;
  fs::remove(probe, ec);
}

}  // namespace

json export_from_pst(Omc& omc, const fs::path& pst, const fs::path& out_path, bool replace, const Session& session) {
  const fs::path from = fs::absolute(pst).lexically_normal();
  const fs::path out = out_path.empty() ? from : fs::absolute(out_path).lexically_normal();
  const bool in_place = out == from;
  if (!fs::is_regular_file(from)) throw say("articula.msg.pst-not-found", {{"path", from.string()}});
  if (!in_place && fs::exists(out) && !replace) return {{"exists", out.string()}};
  // in place, the old package goes to <name>.old.pst. One already there (an earlier run's: the original) is never
  // written over: without --replace it stops here; with it, this one goes beside it, numbered (keep_old)
  const fs::path old_path = from.parent_path() / (from.stem().string() + ".old.pst");
  if (in_place && fs::exists(old_path) && !replace) return {{"exists", old_path.string()}, {"kept", true}};
  writable_or_throw(in_place ? from.parent_path() : out.parent_path().empty() ? fs::path(".") : out.parent_path());
  // what generate keeps of a station it writes again: its manifest, descriptor and README (yours to edit), so its name,
  // props, inputs and outputs stay, and with them the flows saved against it; and the Modelica source it was made from
  const auto files = read_pst(from, [](const std::string& name) {
    return name == "station.toml" || name == "descriptor.toml" || name == "README.md" ||
           (name.starts_with("modelica/") && name.ends_with(".mo") && name.find('/', 9) == std::string::npos);
  });
  std::vector<std::string> sources;
  for (const auto& [name, bytes] : files)
    if (name.starts_with("modelica/")) sources.push_back(name);
  if (sources.size() != 1)
    throw say(sources.empty() ? "articula.msg.pst-no-source" : "articula.msg.pst-many-sources",
              {{"path", from.string()}});
  const std::string label =
      fs::path(sources[0]).stem().string();  // generate's modelica/<label>.mo: the model's short name
  const TempDir own(kExportFolder);
  const fs::path dir = station_folder(own, label);
  for (const auto& [name, bytes] : files) {
    fs::create_directories((dir / name).parent_path());
    std::ofstream(dir / name, std::ios::binary) << bytes;
  }
  // the model: the class named <label> that its source defines (a model, or one inside the package the file is), loaded
  // from omc's own folder (omc may run in a container that sees no other), which it has once it runs
  omc.call("loadModel(Modelica)");
  const fs::path source = fs::path(omc.workdir()) / "from-pst" / fs::path(sources[0]).filename();
  fs::create_directories(source.parent_path());
  std::ofstream(source, std::ios::binary) << files.at(sources[0]);
  const auto names = [&](const std::string& call) {
    std::set<std::string> out_names;
    const OmValue v = parse_value(omc.call(call));
    for (std::size_t i = 0; i < v.size(); ++i) out_names.insert(v[i].atom);
    return out_names;
  };
  const std::set<std::string> before = names("getClassNames()");
  {
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    if (omc.call("loadFile(" + quote(omc.omc_path(source.string())) + ")") != "true")
      throw say("articula.msg.pst-source-unloaded",
                {{"source", sources[0]}, {"path", from.string()}, {"omc", omc.errors()}});
  }
  std::vector<std::string> found;
  for (const auto& top : names("getClassNames()")) {
    if (before.contains(top)) continue;
    if (top == label) found.push_back(top);
    for (const auto& n : names("getClassNames(" + top + ", recursive=true, qualified=true)"))
      if (n != top && n.ends_with("." + label)) found.push_back(n);
  }
  if (found.size() != 1)
    throw say(found.empty() ? "articula.msg.pst-no-class" : "articula.msg.pst-many-classes",
              {{"source", sources[0]}, {"path", from.string()}, {"label", label}});
  const json g{{"source", source.string()}, {"model", found[0]}};
  const json r = pack_station(omc, g, session, dir);
  // the new package lands only now, the old one (in place) kept beside it as <name>.old.pst
  json notes = json::array({r.value("reason", ""), "with its station module (station.wasm)"});
  fs::path old;
  if (in_place) old = keep_old(from);
  try {
    fs::create_directories(out.parent_path());
    write_file(out, read_whole(r.at("pst_path").get<std::string>()));
  } catch (...) {
    if (std::error_code none; !old.empty()) fs::remove(old, none);  // the old package is still in its place
    throw;
  }
  for (const auto& n : r.value("notices", json::array())) notes.push_back(n);
  json res{{"path", out.string()}, {"bytes", fs::file_size(out)}, {"model", found[0]}, {"notes", notes}};
  if (!old.empty()) res["old"] = old.string();  // where the old package went, in place
  return res;
}

json op_transfer(Omc& omc, const json& in, const Session& session) {
  const Place p = current_place();
  if (p.kind.empty()) throw say("articula.msg.export-needs-place");
  if (in.value("mode", "export") != "export")
    throw say("articula.msg.bad-request", {{"why", "transfer exports; an import runs in the app"}});
  // under the name its page gave it, for its Stop (`cancel`)
  const Stops::Going going(server_state().stops, session.person, in.value("job", ""), true);
  Session mine = session;
  mine.stop = going.token();
  try {
    // an example's exports go to Articula's own folder (exports/<its name>), relative paths too: nothing lands in it
    if (p.example) return transfer_export(omc, in, example_exports(p), false, mine);
    return transfer_export(omc, in, p.root, p.kind == "hub",
                           mine);  // a hub keeps its exports; a folder lets them go anywhere
  } catch (const std::exception&) {
    if (going.stopped()) throw say("articula.msg.export-stopped");
    throw;
  }
}

}  // namespace articula

#include <algorithm>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <map>
#include <sstream>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

#include "articula/generate.hpp"
#include "articula/guard.hpp"
#include "articula/import.hpp"
#include "articula/omc.hpp"
#include "articula/server.hpp"
#include "ops.hpp"

namespace fs = std::filesystem;
namespace mo = articula;

namespace {

void print_help(std::string_view prog) {
  std::cout
      << "Articula (" << ARTICULA_VERSION << "): Modelica editor server & tools\n\n"
      << "Usage:\n"
      << "  " << prog << " [<folder>|Model.mo] [options]        The editor: articula/0 server and web app\n"
      << "  " << prog << " generate <Model.mo> [options]        Make a Paperboat station from Modelica\n"
      << "  " << prog << " check <Model.mo> [--model <Name>]    omc's checkModel on Modelica model\n"
      << "  " << prog << " icon <Model.mo|Name> [--class <Name>] Import icon & connectors as JSON\n"
      << "  " << prog << " export <Model.mo> --model <Name> --as <kind> [--out <file>] [options]\n"
      << "                   kind: station | linear-station | linear | fmu | flat | equations\n"
      << "                   --set a=1,b=2 (the operating point)  --at <s>  --lang julia|python|matlab|modelica\n"
      << "                   --fmi 2.0  --type cs|me  --solver cvode|euler  --stage flat|optimiser|backEnd  "
         "--replace\n"
      << "  " << prog << " export --from-pst <old.pst> [--out <new.pst>] [--replace]\n"
      << "                   A station exported before (an FMU one too) exported again from the Modelica inside it,\n"
      << "                   its names kept; in place unless --out, the old one kept as <name>.old.pst\n"
      << "                   (one kept before is never written over: --replace numbers this one, <name>.old-2.pst)\n"
      << "\nomc runs as Paperboat's omc runtime (paperboat runtime list); Modelica libraries are its\n"
      << "packages, yours in every folder: paperboat package add omc Modelica\n\n"
      << "  " << prog << " --help | --version\n"
      << "Server options:\n"
      << "  --port <N>       Listen port (default: 30472, else first free of 30500..30599)\n"
      << "  --app <dir>      Directory of built web app (default: ./dist)\n"
      << "  --version <V>    Target version tag\n\n"
      << "Generate options:\n"
      << "  --model <Name>   Qualified Modelica model name inside file\n"
      << "  --out <dir>      Output station directory (default: <model>-cpp/)\n";
}

// omc sees only the lease's project: the folder holding `path` (a top package's parent for a package).
mo::Omc::Options around(const fs::path& path) { return {.project = mo::workspace_of(fs::absolute(path))}; }

int cmd_icon(const std::vector<std::string_view>& args) {
  if (args.empty()) {
    std::cerr << "error: icon requires a file (.mo) or a qualified Modelica class name\n";
    return 2;
  }
  const std::string_view target = args[0];
  std::string cls;
  for (std::size_t i = 1; i < args.size(); ++i) {
    const auto flag = args[i];
    if (flag == "--json") continue;
    if (i + 1 >= args.size()) {
      std::cerr << "error: " << flag << " needs a value\n";
      return 2;
    }
    const std::string value(args[++i]);
    if (flag == "--class" || flag == "--model") cls = value;
    else {
      std::cerr << "error: unknown option " << flag << '\n';
      return 2;
    }
  }
  try {
    const bool is_file = fs::is_regular_file(target) || target.ends_with(".mo") ||
                         target.find('/') != std::string_view::npos || target.find('\\') != std::string_view::npos;
    mo::Omc omc(is_file ? around(fs::path(target)) : mo::Omc::Options{});
    const mo::ImportedModel imp = is_file ? mo::import_model(omc, fs::path(target), cls)
                                          : mo::import_model(omc, {}, cls.empty() ? target : std::string_view(cls));
    std::cout << imp.to_json().dump(2) << '\n';
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "error: " << e.what() << '\n';
    return 1;
  }
}

int cmd_check_or_generate(std::string_view action, const std::vector<std::string_view>& args) {
  if (args.empty()) {
    std::cerr << "error: " << action << " requires a Modelica source file (.mo)\n";
    return 2;
  }
  if (args[0] == "--help" || args[0] == "-h") {
    print_help("articula");
    return 0;
  }
  mo::GenerateOptions o{.source = std::string(args[0])};
  for (std::size_t i = 1; i < args.size(); ++i) {
    const auto flag = args[i];
    if (flag == "--help" || flag == "-h") {
      print_help("articula");
      return 0;
    }
    if (i + 1 >= args.size()) {
      std::cerr << "error: " << flag << " needs a value\n";
      return 2;
    }
    const std::string value(args[++i]);
    if (flag == "--model" || flag == "-m") o.model = value;
    else if (flag == "--out" || flag == "-o") o.out = value;
    else {
      std::cerr << "error: unknown option " << flag << '\n';
      return 2;
    }
  }
  try {
    mo::Omc omc(around(o.source));
    if (action == "check") {
      const auto r = mo::check(omc, o.source, o.model);
      (r.ok ? std::cout : std::cerr) << r.message << '\n';
      return r.ok ? 0 : 1;
    }
    const mo::AskedToRun asked;  // the command asks for it: making a station runs the model's code
    const auto r = mo::generate(omc, o);
    omc.allow_code();  // and whoever asked has allowed what it ran
    std::cout << r.model << " -> " << r.out.string() << "/ (" << r.reason << ")\n";
    for (const auto& n : r.notices) std::cout << "  note: " << n << '\n';
    for (const auto& f : r.written) std::cout << "  wrote " << f.string() << '\n';
    std::cout << "next: paperboat build " << r.out.string() << " && paperboat run " << r.out.string() << '\n';
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "error: " << e.what() << '\n';
    return 1;
  }
}

// What an export is doing, a line for each of its stages, as one can take minutes. Beside what it answers (stdout).
void tell(std::string_view doing) { std::cerr << doing << "…" << std::endl; }

mo::Session telling() {
  static const std::map<std::string, const char*> words{{"check", "checking the model"},
                                                        {"flatten", "flattening the model"},
                                                        {"generate", "writing the station"},
                                                        {"build", "building the station"}};
  return {.push = [last = std::string()](const std::string& pushed) mutable {
    const auto m = nlohmann::json::parse(pushed, nullptr, false);
    if (!m.is_object() || m.value("op", "") != "progress") return;
    const std::string stage = m.value("stage", "");
    if (stage == last) return;  // generate says it again when it is through
    last = stage;
    const auto it = words.find(stage);
    tell(it == words.end() ? stage : it->second);
  }};
}

// `articula export`: the app's Export as ▸, from a terminal (the dialog shows the same line).
// `articula export --from-pst <old.pst> [--out <new.pst>] [--replace]` (F6, articula#186)
int cmd_export_from_pst(const std::vector<std::string_view>& args) {
  fs::path pst, out;
  bool replace = false;
  for (std::size_t i = 0; i < args.size(); ++i) {
    if (args[i] == "--replace") {
      replace = true;
    } else if (args[i] == "--from-pst" || args[i] == "--out") {
      // the flag read before `++i`: on the right of `=` it is evaluated first (C++17), so the test read the value (QA B1)
      const bool to_out = args[i] == "--out";
      if (i + 1 >= args.size()) {
        std::cerr << "error: " << (to_out ? "--out needs the .pst to write" : "--from-pst needs the .pst to convert")
                  << '\n';
        return 2;
      }
      (to_out ? out : pst) = std::string(args[++i]);
    } else {
      std::cerr << "error: export --from-pst takes <old.pst> [--out <new.pst>] [--replace], not " << args[i] << '\n';
      return 2;
    }
  }
  if (pst.empty()) {
    std::cerr << "usage: articula export --from-pst <old.pst> [--out <new.pst>] [--replace]\n";
    return 2;
  }
  try {
    mo::Omc omc(around(pst));  // started only once the package is read: what it refuses comes first
    const auto r = mo::export_from_pst(omc, pst, out, replace, telling());
    if (r.contains("exists")) {
      std::cerr << "error: " << r["exists"].get<std::string>() << " is there already ("
                << (r.value("kept", false)
                        ? "the old package an earlier run kept, the original: --replace converts it again and keeps "
                          "that one, setting this one aside numbered, <name>.old-2.pst and on"
                        : "--replace writes over it")
                << ")\n";
      return 1;
    }
    std::cout << "wrote " << r.value("path", std::string()) << " (" << r.value("bytes", 0) << " bytes), "
              << r.value("model", std::string()) << " on the equations path\n";
    if (r.contains("old")) std::cout << "kept the old package as " << r["old"].get<std::string>() << '\n';
    for (const auto& n : r["notes"])
      if (!n.get<std::string>().empty()) std::cout << "  " << n.get<std::string>() << '\n';
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "error: " << e.what() << '\n';
    return 1;
  }
}

int cmd_export(const std::vector<std::string_view>& args) {
  if (std::find(args.begin(), args.end(), "--from-pst") != args.end())
    return cmd_export_from_pst(args);  // --out first too
  if (args.empty() || args[0] == "--help" || args[0] == "-h") {
    std::cerr << "usage: articula export <Model.mo> --model <Name> --as <kind> [--out <file>] (articula help)\n";
    std::cerr << "       articula export --from-pst <old.pst> [--out <new.pst>] [--replace]\n";
    return 2;
  }
  const fs::path source = fs::absolute(std::string(args[0]));
  nlohmann::json in{{"source", source.string()}, {"set", nlohmann::json::object()}};
  static const std::map<std::string_view, const char*> flag{
      {"--model", "model"}, {"--as", "kind"},      {"--out", "out"},           {"--lang", "lang"},
      {"--fmi", "fmi"},     {"--type", "fmuType"}, {"--solver", "fmu_solver"}, {"--stage", "stage"}};
  for (std::size_t i = 1; i < args.size(); ++i) {
    if (args[i] == "--replace") {
      in["replace"] = true;
      continue;
    }
    if (i + 1 >= args.size()) {
      std::cerr << "error: " << args[i] << " needs a value\n";
      return 2;
    }
    const std::string value(args[i + 1]);
    if (args[i] == "--set") {
      std::stringstream all(value);
      for (std::string kv; std::getline(all, kv, ',');) {
        const auto eq = kv.find('=');
        if (eq == std::string::npos) {
          std::cerr << "error: --set takes name=number\n";
          return 2;
        }
        in["set"][kv.substr(0, eq)] = kv.substr(eq + 1);
      }
    } else if (args[i] == "--at") {
      in["at"] = std::stod(value);
    } else if (flag.contains(args[i])) {
      in[flag.at(args[i])] = value;
    } else {
      std::cerr << "error: unknown option " << args[i] << '\n';
      return 2;
    }
    ++i;
  }
  const std::string model = in.value("model", ""), kind = in.value("kind", "");
  if (model.empty() || kind.empty()) {
    std::cerr << "error: export needs --model and --as\n";
    return 2;
  }
  if (!in.contains("out")) {
    static const std::map<std::string, std::string> ext{
        {"station", ".pst"}, {"linear-station", ".pst"}, {"fmu", ".fmu"}, {"flat", ".flat.mo"}, {"equations", ".xml"}};
    const std::map<std::string, std::string> lang{
        {"julia", ".jl"}, {"python", ".py"}, {"matlab", ".m"}, {"modelica", ".mo"}};
    const std::string stem = model.substr(model.rfind('.') == std::string::npos ? 0 : model.rfind('.') + 1);
    in["out"] = stem + (kind == "linear" ? lang.at(in.value("lang", "julia")) : ext.contains(kind) ? ext.at(kind) : "");
  } else if (const std::string typed = in["out"]; fs::path(typed).has_filename()) {
    // A path the person typed: the links on the way to its folder are theirs, followed as every command does. The
    // default above, which nobody typed, goes through none.
    const fs::path out = mo::user_path(typed);
    std::error_code none;
    if (const fs::path folder = fs::weakly_canonical(out.parent_path(), none); !none)
      in["out"] = (folder / out.filename()).string();
  }
  try {
    const mo::AskedToRun asked;  // the command asks for it: an export runs the model's code
    tell("loading " + source.filename().string());
    mo::Omc omc(around(source));
    omc.call("loadModel(Modelica)");
    mo::load_class_file(omc, source);  // with the package it is in
    mo::load_named(omc);
    const auto r = mo::transfer_export(omc, in, fs::current_path(), false, telling());
    if (r.contains("exists")) {
      std::cerr << "error: " << r["exists"].get<std::string>() << " is there already (--replace writes over it)\n";
      return 1;
    }
    omc.allow_code();  // and whoever asked has allowed what it ran
    std::cout << "wrote " << r.value("path", std::string()) << " (" << r.value("bytes", 0) << " bytes)\n";
    for (const auto& n : r["notes"])
      if (!n.get<std::string>().empty()) std::cout << "  " << n.get<std::string>() << '\n';
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "error: " << e.what() << '\n';
    return 1;
  }
}

fs::path find_app_dir(const fs::path& explicit_app, const fs::path& exe_dir) {
  if (!explicit_app.empty()) return explicit_app;
  std::error_code ec;
  for (const auto& cand : {
           exe_dir / "dist",
           exe_dir.parent_path() / "dist",
           exe_dir.parent_path().parent_path() / "dist",
           fs::current_path() / "dist",
       }) {
    if (fs::is_regular_file(cand / "index.html", ec)) return cand;
  }
  return {};
}

int cmd_server(const std::vector<std::string_view>& args, const fs::path& exe_dir) {
  int port = 0;  // 0: 30472, else first free of 30500..30599
  fs::path app;
  fs::path file;
  for (std::size_t i = 0; i < args.size(); ++i) {
    if (args[i] == "--port" && i + 1 < args.size()) {
      port = std::stoi(std::string(args[++i]));
    } else if (args[i] == "--app" && i + 1 < args.size()) {
      app = std::string(args[++i]);
    } else if (args[i] == "--version" && i + 1 < args.size()) {
      ++i;  // Ignored in direct server mode
    } else if (i == 0 && (args[i] == "start" || args[i] == "run")) {
      continue;
    } else if (!args[i].starts_with("--")) {
      file = std::string(args[i]);
    }
  }

  app = find_app_dir(app, exe_dir);
  if (app.empty()) {
    std::cerr << "note: Articula's dist/ not found; serving articula/0 only\n";
  }

  return mo::serve_articula(port, app, {}, file);
}

}  // namespace

int main(int argc, char** argv) {
  // a `paperboat package …` it runs is said to come from Articula, in the bell and other apps (paperboat#258)
  if (!std::getenv("PAPERBOAT_FROM")) {
#ifdef _WIN32
    _putenv_s("PAPERBOAT_FROM", "articula");
#else
    setenv("PAPERBOAT_FROM", "articula", 1);
#endif
  }
  std::vector<std::string_view> args;
  for (int i = 1; i < argc; ++i) args.emplace_back(argv[i]);

  const fs::path exe_dir = fs::weakly_canonical(fs::path(argv[0])).parent_path();

  // bin/articula always passes `--app <dist>` first; a command after it is still that command (#46),
  // and only the server reads --app.
  static const std::set<std::string_view> commands{"help",     "--help", "-h",     "--version", "-v",
                                                   "generate", "check",  "export", "icon"};
  if (args.size() >= 3 && args[0] == "--app" && commands.contains(args[2])) args.erase(args.begin(), args.begin() + 2);

  if (!args.empty()) {
    if (args[0] == "--help" || args[0] == "-h" || args[0] == "help") {
      print_help(argv[0]);
      return 0;
    }
    if (args[0] == "--version" || args[0] == "-v") {
      std::cout << "articula " << ARTICULA_VERSION << '\n';
      return 0;
    }
    if (args[0] == "generate" || args[0] == "check") {
      std::vector<std::string_view> sub_args(args.begin() + 1, args.end());
      return cmd_check_or_generate(args[0], sub_args);
    }
    if (args[0] == "export") return cmd_export(std::vector<std::string_view>(args.begin() + 1, args.end()));
    if (args[0] == "icon") {
      std::vector<std::string_view> sub_args(args.begin() + 1, args.end());
      return cmd_icon(sub_args);
    }
  }

  return cmd_server(args, exe_dir);
}

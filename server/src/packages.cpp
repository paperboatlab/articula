// Libraries through `paperboat package`: the Libraries panel, what a model uses, check and install, Make a package.

#include "articula/guard.hpp"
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
#include <iterator>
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
#endif

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "articula/splice.hpp"
#include "text.hpp"

namespace articula {

std::vector<std::pair<std::string, std::string>> uses_in(const std::string& text) {
  std::vector<std::pair<std::string, std::string>> out;
  if (text.find("uses") == std::string::npos) return out;
  const auto lexed = lex(text);
  if (!lexed) return out;
  const std::vector<Token>& code = lexed->code;
  for (std::size_t i = 0; i + 1 < code.size(); ++i) {
    if (code[i].text != "uses" || code[i + 1].text != "(") continue;
    const std::size_t end = closing(code, i + 1);
    int depth = 0;
    for (std::size_t at = i + 2; at < end; ++at) {
      const std::string_view word = code[at].text;
      if (word == "(") ++depth;
      else if (word == ")") --depth;
      else if (depth == 0 && word_byte(word.front())) out.emplace_back(word, "");
      else if (depth == 1 && word == "version" && !out.empty() && at + 2 < end && code[at + 1].text == "=")
        if (const std::string_view v = code[at + 2].text; v.size() > 1 && v.front() == '"')
          out.back().second = v.substr(1, v.size() - 2);
    }
    i = end;
  }
  return out;
}

bool comes_with_omc(const std::string& library) {
  static const std::set<std::string> own = {"Modelica", "ModelicaServices", "Complex", "ModelicaReference"};
  return own.contains(library);
}

std::vector<std::string> newest_first(std::vector<std::string> vs) {
  std::ranges::stable_sort(vs, [](const std::string& a, const std::string& b) {
    // a release, then a build of one to come (a "-" after its numbers: 4.2.0-dev, 2.1.2-master), then a branch (master);
    // "+" is a release's own (4.1.0+maint.om)
    const auto rank = [](const std::string& v) {
      if (v.empty() || !std::isdigit(static_cast<unsigned char>(v[0]))) return 2;
      return v.find('-') == std::string::npos ? 0 : 1;
    };
    if (rank(a) != rank(b)) return rank(a) < rank(b);
    // Newest first, numbers compared as numbers (12.0.0 after 9.1.3).
    std::size_t i = 0, j = 0;
    while (i < a.size() && j < b.size()) {
      if (std::isdigit(static_cast<unsigned char>(a[i])) && std::isdigit(static_cast<unsigned char>(b[j]))) {
        std::size_t ei = i, ej = j;
        while (ei < a.size() && std::isdigit(static_cast<unsigned char>(a[ei]))) ++ei;
        while (ej < b.size() && std::isdigit(static_cast<unsigned char>(b[ej]))) ++ej;
        const unsigned long x = std::stoul(a.substr(i, ei - i)), y = std::stoul(b.substr(j, ej - j));
        if (x != y) return x > y;
        i = ei, j = ej;
      } else {
        if (a[i] != b[j]) return a[i] > b[j];
        ++i, ++j;
      }
    }
    return a.size() > b.size();
  });
  return vs;
}

std::vector<std::string> library_upgrades(const json& installed, const json& index) {
  std::vector<std::string> out;
  for (const auto& lib : installed) {
    const std::string name = lib.value("name", "");
    const auto in = std::ranges::find_if(index, [&](const json& l) { return l.value("name", "") == name; });
    if (in == index.end() || !in->contains("versions") || (*in)["versions"].empty()) continue;
    const std::string newest = (*in)["versions"][0];  // the index's, newest first
    const auto& have = lib["versions"];
    if (std::ranges::find(have, json(newest)) == have.end()) out.push_back(name + "@" + newest);
  }
  return out;
}

namespace {

// The package index omc keeps with your libraries (updatePackageIndex), as omc sees it: in a container your libraries'
// volume, /work/user; natively your own ~/.openmodelica, where they are.
std::string user_index(Omc& omc) {
  const std::string home = text_of(omc.call("getHomeDirectoryPath()"));  // the session first: where it runs
  return (omc.mode() == "native" ? home : std::string("/work/user")) + "/.openmodelica/libraries/index.json";
}

// The libraries panel: your Modelica libraries, in every workspace (the owner, 2026-12-06), through paperboat's packages
// (`paperboat package list|add omc`, its user scope): what it installs is recorded as `paperboat package` and `addon`
// install, and every workspace's omc reads it. The index is OpenModelica's own (updatePackageIndex, in a short omc for
// you with the network for that step).
// status: omc's version and your libraries with their versions; index: the OpenModelica package index (its
// index.json); install: one library at one version; upgrade: each of yours to its newest version in the index.

}  // namespace

// The Modelica libraries a package owns, each with its package: `paperboat addon list modelica-library --json`'s rows
// with an owner (`loose` or none: added by hand). None when it can't be read (an older paperboat): nothing refused.
std::map<std::string, std::string> owned_libraries() {
  std::map<std::string, std::string> out;
  const json rows = json::parse(paperboat_output("addon list modelica-library --json"), nullptr, false);
  if (!rows.is_array()) return out;
  for (const auto& r : rows) {
    if (!r.is_object() || r.value("kind", "") != "modelica-library") continue;
    std::string owner;
    if (const auto o = r.find("owners"); o != r.end() && o->is_array() && !o->empty() && o->front().is_string())
      owner = o->front();
    else if (const std::string one = r.value("owner", ""); one != "loose") owner = one;
    if (!owner.empty()) out.emplace(r.value("name", ""), owner);
  }
  return out;
}

json op_packages(Omc& omc, const json& in) {
  const std::string action = in.value("action", "status");
  const auto quoted = [](const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
      if (c == '"' || c == '\\') out += '\\';
      out += c;
    }
    return out + "\"";
  };
  if (action == "status") {
    std::map<std::string, std::vector<std::string>> by_name;
    for (const auto& [name, version] : user_libraries()) by_name[name].push_back(version);
    json libraries = json::array();
    for (const auto& [name, versions] : by_name) libraries.push_back({{"name", name}, {"versions", versions}});
    return {{"version", omc.version()}, {"path", "yours, in every workspace"}, {"libraries", libraries}};
  }
  // what needs the network runs in an omc of its own, the network allowed for that step
  const auto online = [&](const std::string& mos, const std::string& what) {
    const auto [code, log] = omc.script(mos + "\nprint(getErrorString());", true, std::chrono::minutes(10), true);
    if (code != 0)
      throw say(
          "articula.msg.library-failed",
          {{"what", what}, {"said", log.empty() ? "" : ": " + log.substr(log.size() > 800 ? log.size() - 800 : 0)}});
  };
  // paperboat package add omc <spec>, for you
  const auto add = [](const std::string& spec) {
    const auto [code, log] = paperboat_package({"add", "omc", spec});
    if (code != 0)
      throw say("articula.msg.library-failed",
                {{"what", "install " + spec},
                 {"said", log.empty() ? "" : ": " + log.substr(log.size() > 800 ? log.size() - 800 : 0)}});
  };
  if (action == "index") {
    if (in.value("refresh", true))
      online("if not updatePackageIndex() then exit(1); end if;", "update the package index");
    const std::string text = text_of(omc.call("readFile(" + quoted(user_index(omc)) + ")"));
    const json index = json::parse(text, nullptr, false);
    if (index.is_discarded() || !index.contains("libs")) throw say("articula.msg.index-unreadable");
    json out = json::array();
    for (const auto& [name, lib] : index.at("libs").items()) {
      json versions = json::array();
      if (lib.contains("versions") && lib.at("versions").is_object())
        for (const auto& [v, _] : lib.at("versions").items()) versions.push_back(v);
      // Newest first, as the panel lists them: a release ahead of a build (4.2.0-dev) and a branch (master)
      const std::vector<std::string> vs = newest_first(versions.get<std::vector<std::string>>());
      out.push_back({{"name", name}, {"repo", lib.value("git", "")}, {"versions", vs}});
    }
    return {{"libraries", out}};
  }
  const std::string name = in.value("name", "");
  // A library a package owns changes with that package (articula#239): Switch to refuses it, Upgrade all leaves it.
  const auto refuse_owned = [](const std::string& library) {
    const std::map<std::string, std::string> owned = owned_libraries();
    if (const auto o = owned.find(library); o != owned.end())
      throw say("articula.msg.library-of-package", {{"library", library}, {"package", o->second}});
  };
  if (action == "install") {
    if (name.empty() ||
        name.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_") != std::string::npos)
      throw say("articula.msg.bad-request", {{"why", "install: a library name, like Buildings"}});
    const std::string version = in.value("version", "");
    if (version.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.+-") !=
        std::string::npos)
      throw say("articula.msg.bad-request", {{"why", "install: a version, like 10.0.0"}});
    refuse_owned(name);
    add(version.empty() ? name : name + "@" + version);
    return op_packages(omc, {{"action", "status"}});
  }
  // The first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4): what to ask, and the answer
  if (action == "msl-offer") {
    const MslOffer o = msl_offer();
    json adds = json::array();
    for (const auto& [what, lib] : o.adds) adds.push_back({{"what", what}, {"name", lib}});
    return {{"offer", o.offer}, {"package", o.package}, {"version", o.version}, {"adds", adds}, {"yours", o.yours}};
  }
  if (action == "msl-answer") {  // Not now or Keep mine; Install and Replace are package_install's
    msl_decline(in.value("answer", ""));
    return {{"declined", true}};
  }
  if (action == "upgrade") {
    const json yours = op_packages(omc, {{"action", "status"}})["libraries"];
    json index;
    try {
      index = op_packages(omc, {{"action", "index"}, {"refresh", false}})["libraries"];
    } catch (const std::exception&) {  // none read yet: fetch it
      index = op_packages(omc, {{"action", "index"}})["libraries"];
    }
    const std::map<std::string, std::string> owned = owned_libraries();
    for (const auto& spec : library_upgrades(yours, index))
      if (!owned.contains(spec.substr(0, spec.find('@')))) add(spec);
    return op_packages(omc, {{"action", "status"}});
  }
  throw say("articula.msg.bad-request", {{"why", "packages: unknown action \"" + action + "\""}});
}

// ── What a model needs (paperboat#259, P7, articula#204): its uses() asked of `paperboat package check`, the one
// version rule every app shares; what the kit's NeedsNotice offers installed with `paperboat package install`.

// A model's uses(): each library its top-level class names, with the version it asks for (omc's getUses) and, when
// this session has that library loaded, the version loaded (`have`: what omc has that Paperboat may not know, such as
// its own Modelica). `[{name, version, have?}]`.
json op_uses(Omc& omc, const json& in) {
  static const std::regex name(R"([A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*)");
  const std::string model = in.value("model", "");
  const std::vector<std::string> parts = parts_of(model);
  if (parts.empty() || model.starts_with('.')) throw say("articula.msg.bad-request", {{"why", "uses: which model?"}});
  const std::string& top = parts.front();
  std::set<std::string> loaded;
  for (const auto& v : parse_value(omc.call("getClassNames()")).items) loaded.insert(v.atom);
  json out = json::array();
  for (const auto& u : parse_value(omc.call("getUses(" + top + ")")).items) {
    if (!u.is_list || u.size() == 0 || !std::regex_match(u[0].atom, name)) continue;
    json one{{"name", u[0].atom}, {"version", u.size() > 1 ? u[1].atom : ""}};
    if (loaded.contains(u[0].atom))
      if (const std::string have = text_of(omc.call("getVersion(" + u[0].atom + ")")); !have.empty())
        one["have"] = have;
    out.push_back(one);
  }
  return out;
}

namespace {

// Why the CLI refused, in its own words: with --json the `error` of its answer, every line of it, else what it said.
std::string why_refused(const json& answer, const std::string& said) {
  if (answer.is_object() && answer.contains("error") && answer["error"].is_string()) return answer["error"];
  return said;
}

}  // namespace

// `paperboat package check --needs <needs> --json`: a row per need, as the CLI answers; its words when it refuses.
json op_package_check(const json& in) {
  const json needs = in.value("needs", json());
  if (!needs.is_array()) throw say("articula.msg.bad-request", {{"why", "package_check: the needs, a list"}});
  const fs::path log = private_file("check");
  std::vector<std::string> said_lines;
  const int code = run_paperboat_streaming({"package", "check", "--needs", needs.dump(), "--json"}, log,
                                           [&](const std::string& line) { said_lines.push_back(line); });
  const std::string said = log_tail(log, 6);
  std::error_code ec;
  fs::remove(log, ec);
  const json rows = json_at_end(said_lines);
  if (code != 0 || !rows.is_array())
    throw say("articula.msg.paperboat-said",
              {{"why", said.empty() ? "can't run " + paperboat_bin() : why_refused(rows, said)}});
  return rows;
}

namespace {

// `paperboat <args>` as an install job, named `package` (and `version`): the one already at work for them, else a new one.
json start_install(const std::vector<std::string>& args, const std::string& package, const std::string& version) {
  auto& packages = server_state().packages;
  std::lock_guard lock(packages.jobs_mutex);
  for (const auto& [id, j] : packages.jobs)
    if (j.package == package && j.version == version && j.state == "working") return {{"job", id}};
  const int id = packages.next_job++;
  packages.jobs[id] = PackageJob{package, version, "working", "", ""};
  while (packages.jobs.size() > 32) packages.jobs.erase(packages.jobs.begin());
  std::thread([args, id, &packages] {
    const auto set = [&](auto&& change) {
      std::lock_guard l(packages.jobs_mutex);
      if (const auto it = packages.jobs.find(id); it != packages.jobs.end()) change(it->second);
    };
    try {
      const fs::path log = private_file("install");
      std::vector<std::string> lines;
      const int code = run_paperboat_streaming(args, log, [&](const std::string& raw) {
        std::string t = raw;
        while (!t.empty() && (t.back() == '\r' || t.back() == ' ')) t.pop_back();
        if (t.empty()) return;
        lines.push_back(t);
        // its --json answer, pretty-printed, is read whole at the end, never shown as its latest line
        if (t.front() == '{' || t.front() == '}' || t.front() == '[' || t.front() == ']' || t.front() == ' ') return;
        set([&](PackageJob& j) { j.line = t; });
      });
      std::error_code ec;
      fs::remove(log, ec);
      // all it said: the page picks the line that says why (the kit's firstLine)
      std::string said;
      for (const std::string& l : lines) said += l + "\n";
      const json answer = json_at_end(lines);
      set([&](PackageJob& j) {
        if (answer.is_object() && answer.contains("installed") && answer["installed"].is_array())
          j.installed = static_cast<int>(answer["installed"].size());
        if (code == 0) return void(j.state = "done");
        j.state = "failed";
        j.error = code == 127    ? "can't run " + paperboat_bin() + "\n"
                  : said.empty() ? "paperboat package install failed\n"
                                 : why_refused(answer, said);
      });
    } catch (const std::exception& e) {
      set([&](PackageJob& j) { j.state = "failed", j.error = std::string("the install stopped: ") + e.what(); });
    }
  }).detach();
  return {{"job", id}};
}

}  // namespace

json op_package_install(const json& in) {
  const std::string package = in.value("package", ""), version = in.value("version", "");
  const auto word = [](const std::string& w, const char* also) {
    return !w.empty() && w.size() <= 128 && w.front() != '-' && std::ranges::all_of(w, [&](char c) {
      return std::isalnum(static_cast<unsigned char>(c)) || std::strchr(also, c);
    });
  };
  if (!word(package, "-_") || !word(version, ".-+"))
    throw say("articula.msg.bad-request", {{"why", "package_install: which package, at which version?"}});
  // replace: a library of yours in the package's way goes and the package's takes its place (paperboat#453; the first
  // run's offer of the Modelica Standard Library, paperboat's QA of P8, B4)
  if (in.value("replace", false))
    return start_install({"package", "install", package + "@" + version, "--replace"}, package, version);
  return start_install({"package", "install", package + "@" + version}, package, version);
}

json op_package_install_state(const json& in) {
  auto& jobs = server_state().packages.jobs;
  std::lock_guard lock(server_state().packages.jobs_mutex);
  const int job = in.contains("job") && in["job"].is_number_integer() ? in["job"].get<int>() : 0;
  const auto it = jobs.find(job);
  if (it == jobs.end()) throw say("articula.msg.bad-request", {{"why", "no install " + std::to_string(job)}});
  const PackageJob& j = it->second;
  json out = {{"package", j.package}, {"version", j.version}, {"state", j.state}, {"line", j.line}, {"error", j.error}};
  if (j.installed >= 0)
    out["installed"] = j.installed;  // for the made toast (QA E): what it put in, never the dry run's count
  return out;
}

// Find in Packages… (a need no index has): the Paperboat Launcher on its Packages page; or on Apps, where Ctrl K's app
// that isn't installed is.
json op_open_packages(const json& in) {
  const std::string page = in.value("page", "packages");
  if (page != "packages" && page != "apps")
    throw say("articula.msg.bad-request", {{"why", "open_packages: packages or apps"}});
  const fs::path log = private_file("launcher");
  const int code = run_paperboat({"launcher", "--page", page}, log, {}, std::chrono::seconds(20));
  std::ifstream f(log);
  const std::string why((std::istreambuf_iterator<char>(f)), {});
  f.close();
  std::error_code ec;
  fs::remove(log, ec);
  if (code != 0) throw say("articula.msg.paperboat-said", {{"why", why.empty() ? "paperboat launcher failed" : why}});
  return json::object();
}

namespace {

// ── Make a package from these… (paperboat#259, P7, articula#204): the kit's MakePackage over `paperboat package make`.

// A folder the user gave (a made package, where a .pbpkg goes): a full path (~ is home), never an option.
std::optional<fs::path> given_folder(const std::string& typed) {
  if (typed.empty() || typed.front() == '-' || typed.size() > 4096) return std::nullopt;
  if (!typed.starts_with("~") && !fs::path(typed).is_absolute()) return std::nullopt;
  return user_path(typed);
}

fs::path made_key(const fs::path& p) {
  std::error_code ec;
  const fs::path c = fs::weakly_canonical(p, ec);
  return ec ? p.lexically_normal() : c;
}

bool is_package(const std::optional<fs::path>& p) {
  std::error_code ec;
  if (!p || !fs::is_regular_file(*p / "paperboat-package.toml", ec)) return false;
  std::lock_guard lock(server_state().packages.made_mutex);
  return server_state().packages.made.contains(made_key(*p));
}

// The libraries these models use and omc doesn't bring, once each at its version, with the files that use it. A model in
// a package's folder uses what its outermost package.mo says. The version as the page's libRange gives it: with three
// numbers, and one that isn't numbers (trunk) none.
json needs_of(const std::vector<fs::path>& models, const fs::path& root) {
  static const std::regex numbers(R"((\d+)(?:\.(\d+))?(?:\.(\d+))?([-+].*)?)");
  const auto text_of_file = [](const fs::path& file) {
    std::ifstream in(file, std::ios::binary);
    return std::string(std::istreambuf_iterator<char>(in), {});
  };
  json out = json::array();
  for (const fs::path& model : models) {
    if (model.extension() != ".mo") continue;
    fs::path top = model;
    std::error_code ec;
    for (fs::path dir = model.parent_path(); inside(dir, root) && fs::is_regular_file(dir / "package.mo", ec);
         dir = dir.parent_path())
      top = dir / "package.mo";
    auto uses = uses_in(text_of_file(model));
    if (top != model) std::ranges::move(uses_in(text_of_file(top)), std::back_inserter(uses));
    for (const auto& [library, version] : uses) {
      if (comes_with_omc(library)) continue;
      std::smatch m;  // the match goes as deep as the text is long: a very long one is no version
      const std::string range =
          version.size() < 100 && std::regex_match(version, m, numbers)
              ? m.str(1) + "." + (m[2].matched ? m.str(2) : "0") + "." + (m[3].matched ? m.str(3) : "0") + m.str(4)
              : "";
      const auto same = std::ranges::find_if(
          out, [&](const json& need) { return need["name"] == library && need["range"] == range; });
      if (same == out.end())
        out.push_back({{"kind", "modelica-library"}, {"name", library}, {"range", range}, {"files", {model.string()}}});
      else if (json& files = (*same)["files"]; files.back() != model.string()) files.push_back(model.string());
    }
  }
  return out;
}

// {name, files: [paths in the folder or hub], dry?, to? (the folder it goes in; none in a hub: its packages/), license?}:
// `paperboat package make <name> <files> [--dry-run] [--to <to> | --hub <hub>] [--license <licence>] [--needs <needs>]
// --json`, its JSON and `needs`, the libraries the models use. Only the workspace's own files; nothing is written into an
// example.
// The name taken (articula#225): the dry run's `installed` is the package of that name you have already, or null, which
// the kit's MakePackage warns of, never refuses.

}  // namespace

json op_package_make(const json& in) {
  static const std::regex name_rule("[a-z0-9][a-z0-9-]{0,63}"), licence_rule("[A-Za-z0-9(][A-Za-z0-9.+() -]{0,127}");
  const std::string name = in.value("name", ""), licence = in.value("license", ""), to = in.value("to", "");
  const bool dry = in.value("dry", false);
  if (!std::regex_match(name, name_rule)) throw say("articula.msg.make-package-name");
  if (!licence.empty() && !std::regex_match(licence, licence_rule)) throw say("articula.msg.licence");
  const Place now = current_place();
  const json files = in.value("files", json::array());
  if (now.kind.empty() || !files.is_array() || files.empty() || files.size() > 500)
    throw say("articula.msg.bad-request", {{"why", "which files of the folder?"}});
  const fs::path root = real_path(now.root);
  std::vector<std::string> args = {"package", "make", name};
  std::vector<fs::path> models;
  for (const auto& f : files) {
    const std::string given = f.is_string() ? f.get<std::string>() : f.dump();
    std::error_code ec;
    const fs::path at =
        f.is_string() ? real_path(fs::path(given).is_absolute() ? fs::path(given) : now.root / given) : fs::path();
    if (at.empty() || !inside(at, root) || !fs::is_regular_file(at, ec))
      throw say("articula.msg.not-in-folder", {{"path", given}});
    args.push_back(at.string());
    models.push_back(at);
  }
  if (dry) args.push_back("--dry-run");
  if (!to.empty()) {
    const auto out = given_folder(to);
    if (!out) throw say("articula.msg.bad-request", {{"why", "where: a folder's full path"}});
    if (!dry) refuse_in_example(*out);
    args.insert(args.end(), {"--to", out->string()});
  } else if (now.kind == "hub") {
    if (!dry && now.example)
      throw say("articula.msg.example-read-only",
                {{"name", now.example->name.empty() ? now.example->root.filename().string() : now.example->name}});
    args.insert(args.end(), {"--hub", now.root.string()});
  } else if (!dry) {
    throw say("articula.msg.bad-request", {{"why", "where: the folder to make it in"}});
  }
  if (!dry && !licence.empty()) args.insert(args.end(), {"--license", licence});
  args.push_back("--json");
  std::string said;
  json out;
  const auto ask = [&](const std::vector<std::string>& with) {
    const fs::path log = private_file("make");
    std::vector<std::string> lines;
    const int code = run_paperboat_streaming(with, log, [&](const std::string& line) { lines.push_back(line); });
    said = log_tail(log, 6);
    std::error_code ec;
    fs::remove(log, ec);
    out = json_at_end(lines);
    return code;
  };
  json needs = needs_of(models, root);
  std::vector<std::string> told = args;
  if (!needs.empty()) {
    json asked = needs;
    for (json& need : asked) need.erase("files");
    told.insert(told.end(), {"--needs", asked.dump()});
  }
  int code = ask(told);
  // a Paperboat before 0.17.0 takes no --needs, and makes the package without
  if (code != 0 && told != args && out.is_object() && out.contains("msg") && out["msg"] == "paperboat.msg.unknown-flag")
    code = ask(args);
  if (code != 0 || !out.is_object()) {
    // its words: its answer's, else from the CLI's own "paperboat: …" on
    if (const auto at = said.find("paperboat:"); at != std::string::npos) said = said.substr(at);
    throw say("articula.msg.paperboat-said",
              {{"why", said.empty() ? "can't run " + paperboat_bin() : why_refused(out, said)}});
  }
  if (!dry && out.contains("folder") && out["folder"].is_string()) {
    std::lock_guard lock(server_state().packages.made_mutex);
    server_state().packages.made.insert(made_key(out["folder"].get<std::string>()));
  }
  out["needs"] = std::move(needs);
  return out;
}

// Install it for me now: `package install --from <folder>` (`--hub <hub>` when it was made in the hub's packages/), in
// the background as any install.
json op_package_install_made(const json& in) {
  const auto from = given_folder(in.value("folder", ""));
  if (!is_package(from)) throw say("articula.msg.not-made-here");
  const Place now = current_place();
  std::vector<std::string> args = {"package", "install", "--from", from->string()};
  if (now.kind == "hub" && inside(*from, now.root / "packages")) args.insert(args.end(), {"--hub", now.root.string()});
  args.push_back("--json");  // its answer says what it put in
  return start_install(args, from->filename().string(), "");
}

// Save as .pbpkg…: `paperboat package pack <folder> --to <to>`, the CLI's line.
json op_package_pack(const json& in) {
  const auto from = given_folder(in.value("folder", "")), to = given_folder(in.value("to", ""));
  if (!is_package(from)) throw say("articula.msg.not-made-here");  // as Install it for me now says
  if (!to) throw say("articula.msg.not-a-folder", {{"path", in.value("to", "")}});
  const fs::path log = private_file("pack");
  const int code =
      run_paperboat({"package", "pack", from->string(), "--to", to->string()}, log, {}, std::chrono::minutes(2));
  const std::string said = log_tail(log, 6);
  std::error_code ec;
  fs::remove(log, ec);
  if (code != 0)
    throw say("articula.msg.paperboat-said", {{"why", said.empty() ? "can't run " + paperboat_bin() : said}});
  std::string line = said;
  while (!line.empty() && (line.back() == '\n' || line.back() == ' ')) line.pop_back();
  return {{"line", line.substr(line.rfind('\n') == std::string::npos ? 0 : line.rfind('\n') + 1)}};
}

}  // namespace articula

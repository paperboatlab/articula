// Examples: where paperboat keeps them, which folder is one (read-only in place), and the example ops.

#include "ops.hpp"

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
#endif

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "text.hpp"

namespace articula {

// ── Examples are read-only (paperboat#75, #91): one opened in place is run as it is, never changed; its Copy is
// the user's to change. Which folders are examples is the platform's word, not the page's URL: the server
// `paperboat example open` started has PAPERBOAT_EXAMPLE=<id> (its folder is that example), and every entry of
// `paperboat example list --json` names the `root` the examples are in, so a folder opened later (Open folder)
// is one when it lies in a root. A write is refused here whichever way it came (an op, an export, an open that
// would make a file), and omc's lease is `readonly`, so paperboatd refuses what a model's code writes there.

// GitHub's cached copy of the examples: the banner says so (and an older paperboat's examples are there).
fs::path examples_cache() { return paperboat_home() / "cache" / "examples"; }

namespace {

// The example this server was started on (PAPERBOAT_EXAMPLE, paperboat#91): its id and the folder it opened.
std::optional<ExampleAt> launched_example;

std::mutex examples_mutex;

std::optional<Examples> examples_known;

}  // namespace

// The examples, read once and again when the workspace switches (`refresh`).
Examples example_folders(bool refresh) {
  std::lock_guard lock(examples_mutex);
  if (examples_known && !refresh) return *examples_known;
  Examples out;
  bool rooted = false;  // paperboat 0.2.0-beta.9 and later name each one's root
  try {
    const json list = json::parse(paperboat_output("example list --json"));
    if (list.is_array())
      for (const json& x : list) {
        if (!x.is_object()) continue;
        if (x.contains("path") && x["path"].is_string() && !x["path"].get<std::string>().empty())
          out.listed.push_back(
              {real_path(x["path"].get<std::string>()), x.value("id", ""), x.value("name", x.value("id", ""))});
        if (x.contains("root") && x["root"].is_string() && !x["root"].get<std::string>().empty()) {
          rooted = true;
          const fs::path root = real_path(x["root"].get<std::string>());
          if (std::ranges::find(out.roots, root) == out.roots.end()) out.roots.push_back(root);
        }
      }
  } catch (const json::exception&) {
    // no paperboat: only the fallback below
  }
  if (!rooted) {  // an older paperboat, or none: where it keeps them (its checkout, GitHub's copy)
    if (const char* dir = std::getenv("PAPERBOAT_EXAMPLES_DIR"); dir && *dir) out.roots.push_back(real_path(dir));
    out.roots.push_back(real_path(examples_cache()));
  }
  examples_known = out;
  return out;
}

// The example `path` is in (or is), else none.
std::optional<ExampleAt> example_at(const fs::path& path) {
  if (path.empty()) return std::nullopt;
  const fs::path p = real_path(path);
  if (launched_example && at_or_inside(p, launched_example->root)) return launched_example;
  const Examples known = example_folders();
  for (const ExampleAt& x : known.listed)
    if (at_or_inside(p, x.root)) return x;
  for (const fs::path& root : known.roots)
    if (at_or_inside(p, root))
      return ExampleAt{p, "", ""};  // in a root, though no example's own folder: no id, no Copy
  return std::nullopt;
}

namespace {

// PAPERBOAT_EXAMPLE (paperboat#91): `example open <id>` started this server on `folder`, that example.
void launched_on(const fs::path& folder) {
  launched_example.reset();
  const char* id = std::getenv("PAPERBOAT_EXAMPLE");
  if (!id || !*id || folder.empty()) return;
  ExampleAt x{real_path(folder), id, ""};
  for (const ExampleAt& l : example_folders().listed)
    if (l.id == x.id) x.name = l.name;  // its name as the list has it, else its folder's
  launched_example = x;
}

}  // namespace

// Throws when `path` lies in an example: nothing there is written, made, moved or removed.
void refuse_in_example(const fs::path& path) {
  if (const auto x = example_at(path))
    throw say("articula.msg.example-read-only", {{"name", x->name.empty() ? x->root.filename().string() : x->name}});
}

// The examples (paperboat#72): paperboat-examples' `modelica/` group, `[{id, name, description, path, …}]`
// for Ctrl K's Open example: <name>; [] without paperboat or when it fails (Articula works without it).
// With the examples of packages you don't have (--index, paperboat#296: source "index", package, version, index,
// install); a paperboat without --index answers an error, and its list without them is read instead.
json op_examples() {
  for (const char* args : {"example list --app articula --index --json", "example list --app articula --json"}) {
    const json list = json::parse(paperboat_output(args), nullptr, /*allow_exceptions=*/false);
    if (list.is_array()) return list;
  }
  return json::array();
}

namespace {

// An example id goes through a shell (paperboat_output): plain path words only, never an option. It is `example`, never
// `id`, the message's own (articula#236).
std::string example_id(const json& in) {
  const std::string id = in.value("example", "");
  if (id.empty() || id[0] == '-' ||
      id.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._/-") != std::string::npos)
    throw say("articula.msg.no-example", {{"id", id}});
  return id;
}

}  // namespace

// Open example (paperboat#75): `paperboat example open <id> [--to <folder>]` opens it where it is (its
// examples checkout or GitHub's cached copy) in a new window, whose banner offers to copy it into `to`,
// the folder it was opened from; its entry, or why not.
// One of a package you don't have (paperboat#296): {error, install} ({package, version, command}), not thrown, so the
// page offers to install it (the kit's ExampleOffer).
json op_example_open(const json& in) {
  const std::string id = example_id(in);
  const std::string to = in.value("to", "");
  const std::string args = "example open " + id + (to.empty() ? "" : " --to " + quoted_folder(to));
  const json said = json::parse(paperboat_output(args + " --json"), nullptr, /*allow_exceptions=*/false);
  if (!said.is_object()) throw say("articula.msg.paperboat-missing", {{"what", "example open"}});
  if (said.contains("error")) {
    if (said.contains("install") && said["install"].is_object())
      return {{"error", said["error"]}, {"install", said["install"]}};
    throw say("articula.msg.paperboat-said",
              {{"why", said["error"].is_string() ? said["error"].get<std::string>() : wire(said["error"])}});
  }
  return said;
}

// What installing an example's package would add (`paperboat package install <name> --dry-run`), for the offer. The
// name goes through a shell: a package's name only.
json op_package_plan(const json& in) {
  static const std::regex kName("[a-z0-9][a-z0-9-]{0,63}");
  const std::string name = in.value("package", "");
  if (!std::regex_match(name, kName))
    throw say("articula.msg.bad-request", {{"why", "package_plan: no package named"}});
  return paperboat_json("package install " + name + " --dry-run", "package install");
}

// The banner's Copy: `paperboat example copy <id> --to <folder> --open` copies it into <folder>/<its
// folder name> (refused when that is there already) and opens the copy in a new window; its entry, or why not.
json op_example_copy(const json& in) {
  const std::string id = example_id(in);
  if (const std::string to = in.value("to", ""); !to.empty()) refuse_in_example(user_path(to));
  return paperboat_json("example copy " + id + " --to " + quoted_folder(in.value("to", "")) + " --open",
                        "example copy");
}

void note_launched_example(const fs::path& folder) { launched_on(folder); }

}  // namespace articula

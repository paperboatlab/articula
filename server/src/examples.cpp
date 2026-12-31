// Examples: where paperboat keeps them, which folder is one (read-only in place), and the example ops.

#include "ops.hpp"
#include "state.hpp"

#include "common.hpp"

namespace articula {

// ── Examples are read-only (paperboat#75, #91): one opened in place is run as it is, never changed; its Copy is
// the user's to change. Which folders are examples is the platform's word, not the page's URL: the server
// `paperboat example open` started has PAPERBOAT_EXAMPLE=<id> (its folder is that example), and every entry of
// `paperboat example list --json` names the `root` the examples are in, so a folder opened later (Open folder)
// is one when it lies in a root. A write is refused here whichever way it came (an op, an export, an open that
// would make a file), and omc's lease is `readonly`, so paperboatd refuses what a model's code writes there.

// GitHub's cached copy of the examples (an older paperboat's examples are there).
fs::path examples_cache() { return paperboat_home() / "cache" / "examples"; }

// The examples, read once and again when the workspace switches (`refresh`).
Examples example_folders(bool refresh) {
  auto& examples = server_state().examples;
  std::lock_guard lock(examples.mutex);
  if (examples.known && !refresh) return *examples.known;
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
  examples.known = out;
  return out;
}

// The example `path` is in (or is), else none.
std::optional<ExampleAt> example_at(const fs::path& path) {
  if (path.empty()) return std::nullopt;
  const fs::path p = real_path(path);
  if (const auto& launched = server_state().examples.launched; launched && at_or_inside(p, launched->root))
    return launched;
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
  server_state().examples.launched.reset();
  const char* id = std::getenv("PAPERBOAT_EXAMPLE");
  if (!id || !*id || folder.empty()) return;
  ExampleAt x{real_path(folder), id, ""};
  for (const ExampleAt& l : example_folders().listed)
    if (l.id == x.id) x.name = l.name;  // its name as the list has it, else its folder's
  server_state().examples.launched = x;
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
// page offers to install it (the kit's ExampleOffer); one that needs a newer Articula: {error, needs_app}, its AppOffer.
json op_example_open(const json& in) {
  const std::string id = example_id(in);
  const std::string to = in.value("to", "");
  const std::string args = "example open " + id + (to.empty() ? "" : " --to " + quoted_folder(to));
  const json said = json::parse(paperboat_output(args + " --json"), nullptr, /*allow_exceptions=*/false);
  if (!said.is_object()) throw say("articula.msg.paperboat-missing", {{"what", "example open"}});
  if (said.contains("error")) {
    for (const char* offered : {"install", "needs_app"})
      if (said.contains(offered) && said[offered].is_object())
        return {{"error", said["error"]}, {offered, said[offered]}};
    throw say("articula.msg.paperboat-said",
              {{"why", said["error"].is_string() ? said["error"].get<std::string>() : wire(said["error"])}});
  }
  return said;
}

namespace {

bool unknown_reopen_flag(const json& doc, const std::string& text) {
  if (doc.is_object() && doc.value("msg", json()) == "paperboat.msg.unknown-flag") return true;
  if (doc.is_object() && doc.contains("error") && doc["error"].is_string()) {
    const std::string& e = doc["error"].get_ref<const std::string&>();
    if (e.find("--reopen") != std::string::npos && e.find("unknown") != std::string::npos) return true;
  }
  return text.find("--reopen") != std::string::npos && text.find("unknown") != std::string::npos;
}

std::pair<int, std::string> run_paperboat_text(const std::vector<std::string>& args,
                                               std::chrono::milliseconds timeout) {
  const fs::path log = private_file("reopen");
  const int code = run_paperboat(args, log, {}, timeout);
  std::ifstream f(log);
  std::string text((std::istreambuf_iterator<char>(f)), {});
  f.close();
  std::error_code ec;
  fs::remove(log, ec);
  return {code, text};
}

}  // namespace

// What installing a package would add and update (`paperboat package install <name>[@<version>] [--reopen] --dry-run`),
// for the offers. With `reopen`, an older Paperboat that doesn't know `--reopen` is asked again without it (so the
// answer has no `ends`, and the page opens the Launcher instead).
json op_package_plan(const json& in) {
  static const std::regex kName("[a-z0-9][a-z0-9-]{0,63}"), kVersion("[0-9][0-9A-Za-z.+-]{0,63}");
  const std::string name = in.value("package", ""), version = in.value("version", "");
  if (!std::regex_match(name, kName) || (!version.empty() && !std::regex_match(version, kVersion)))
    throw say("articula.msg.bad-request", {{"why", "package_plan: no package named"}});
  const std::string what = version.empty() ? name : name + "@" + version;
  const bool reopen = in.value("reopen", false);
  if (!reopen) return paperboat_json("package install " + what + " --dry-run", "package install");
  const auto run_plan = [&](bool with_reopen) {
    std::vector<std::string> args = {"package", "install", what};
    if (with_reopen) args.push_back("--reopen");
    args.insert(args.end(), {"--dry-run", "--json"});
    return run_paperboat_text(args, std::chrono::seconds(120));
  };
  auto [code, text] = run_plan(true);
  json doc = json::parse(text, nullptr, /*allow_exceptions=*/false);
  if (code != 0 && unknown_reopen_flag(doc, text)) {
    const auto retried = run_plan(false);
    code = retried.first;
    text = retried.second;
    doc = json::parse(text, nullptr, /*allow_exceptions=*/false);
  }
  if (!doc.is_object()) throw say("articula.msg.paperboat-missing", {{"what", "package install"}});
  if (code != 0 || doc.contains("error")) {
    const std::string why = doc.contains("error") && doc["error"].is_string() ? doc["error"].get<std::string>() : text;
    throw say("articula.msg.paperboat-said", {{"why", why.empty() ? "paperboat package install failed" : why}});
  }
  return doc;
}

// Dry run or run of updating or installing an app while it is open (`paperboat app update|install <app> --reopen`).
json op_app_reopen(const json& in) {
  static const std::regex kApp("[a-z0-9][a-z0-9-]{0,63}");
  const std::string action = in.value("action", "");
  const std::string app = in.value("app", "");
  const std::string example = in.value("example", "");
  const bool dry = in.value("dry", false);
  if ((action != "update" && action != "install") || !std::regex_match(app, kApp))
    throw say("articula.msg.bad-request", {{"why", "app_reopen: action (update or install) and app"}});
  if (!example.empty() &&
      (example.front() == '-' || std::ranges::any_of(example, [](unsigned char c) { return c < 0x20 || c == 0x7f; })))
    throw say("articula.msg.bad-request", {{"why", "app_reopen: an example id"}});
  std::vector<std::string> args = {"app", action, app, "--reopen"};
  if (dry) {
    args.push_back("--dry-run");
  } else if (!example.empty()) {
    args.push_back("--example");
    args.push_back(example);
  }
  args.push_back("--json");
  auto [code, text] = run_paperboat_text(args, std::chrono::seconds(dry ? 60 : 120));
  const json doc = json::parse(text, nullptr, /*allow_exceptions=*/false);
  if (code == 0 && doc.is_object() && !doc.contains("error")) return doc;
  std::string why =
      doc.is_object() && doc.contains("error") && doc["error"].is_string() ? doc["error"].get<std::string>() : text;
  while (!why.empty() && std::isspace(static_cast<unsigned char>(why.back()))) why.pop_back();
  throw say("articula.msg.paperboat-said",
            {{"why", why.empty() ? "paperboat app " + action + " " + app + " failed" : why}});
}

// The banner's Copy: `paperboat example copy <id> --to <folder> --open` copies it into <folder>/<its
// folder name> (refused when that is there already) and opens the copy in a new window; its entry, or why not.
// A shared hub's server opens no window on the host's computer.
json op_example_copy(const json& in) {
  const std::string id = example_id(in);
  if (const std::string to = in.value("to", ""); !to.empty()) refuse_in_example(user_path(to));
  return paperboat_json(
      "example copy " + id + " --to " + quoted_folder(in.value("to", "")) + (server_state().shared ? "" : " --open"),
      "example copy");
}

void note_launched_example(const fs::path& folder) { launched_on(folder); }

}  // namespace articula

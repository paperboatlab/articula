// What a guest of a shared hub may do (shared.hpp): a row for every op of the server, and the files a guest may name.

#include "shared.hpp"

#include <algorithm>
#include <cstdlib>
#include <map>

namespace articula {

namespace {

// ── Files a guest names ──

// The hub's file or folder `given` names, as an op will read it: absolute, or (`relative`: the op takes it so) from the
// hub's folder. None when it is outside the hub, has a `..`, is or passes a link, or is hidden (.paperboat, .git).
std::optional<fs::path> in_hub(const Shared& shared, const std::string& given, bool relative = false) {
  const fs::path named(given);
  if (given.empty() || given.starts_with('~') || given.find('\0') != std::string::npos ||
      (!relative && !named.is_absolute()) ||
      std::any_of(named.begin(), named.end(), [](const fs::path& part) { return part == ".."; }))
    return std::nullopt;
  fs::path at = (shared.root / named).lexically_normal();
  if (!at.has_filename()) at = at.parent_path();
  const fs::path rel = at.lexically_relative(shared.root);
  std::error_code ec;
  if (rel.empty() || std::any_of(rel.begin(), rel.end(),
                                 [](const fs::path& part) { return part != "." && part.string().starts_with('.'); }))
    return std::nullopt;
  if (fs::weakly_canonical(at, ec) != at || ec) return std::nullopt;
  return at;
}

fs::path hub_path(const Shared& shared, const std::string& given, bool relative = false) {
  if (const auto at = in_hub(shared, given, relative)) return *at;
  throw say("articula.msg.outside-workspace", {{"path", given}, {"root", shared.root.string()}});
}

fs::path hub_model(const Shared& shared, const std::string& given, bool relative = false) {
  const fs::path at = hub_path(shared, given, relative);
  if (at.extension() != ".mo") throw say("articula.msg.not-mo", {{"name", at.filename().string()}});
  return at;
}

// ── The table ──

// A row: throws the refusal; true when the op can write a .mo file of the hub.
using Rule = bool (*)(const Shared&, const json&);

bool reads(const Shared&, const json&) { return false; }
bool writes(const Shared&, const json&) { return true; }
bool host(const Shared&, const json&) { throw say("articula.msg.host-only"); }
bool use_draw(const Shared&, const json&) { throw say("articula.msg.use-draw"); }

bool runs(const Shared& shared, const json&) {
  if (!shared.run) throw say("articula.msg.needs-run");
  return false;
}

// A file that isn't there yet (a new model), or one dropped on the window, is written.
bool open_rule(const Shared& shared, const json& in) {
  const auto file = in.find("file");
  if (file == in.end() || !file->is_string() || file->get_ref<const std::string&>().empty())
    return in.contains("content");
  const fs::path at = hub_model(shared, file->get<std::string>(), true);
  return in.contains("content") || !fs::exists(at);
}

// Outside the hub, op_read_file reads an installed library's file and nothing else.
bool read_file_rule(const Shared& shared, const json& in) {
  const std::string file = in.value("file", "");
  const fs::path named = fs::path(file).lexically_normal(), rel = named.lexically_relative(shared.root);
  if (!named.is_absolute() || (!rel.empty() && *rel.begin() != "..")) hub_path(shared, file);
  return false;
}

bool read_data_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("file", ""), true);
  return false;
}

bool git_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("root", ""));
  return false;
}

// Track 5's op: it writes nothing.
bool draw_rule(const Shared& shared, const json& in) {
  hub_model(shared, in.value("path", ""));
  return false;
}

// create, duplicate, rename, delete: a class's file.
bool class_rule(const Shared& shared, const json& in) {
  hub_model(shared, in.value("file", ""));
  return true;
}

bool move_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("targetDir", ""));
  return class_rule(shared, in);
}

bool new_package_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("parent", ""));
  return true;
}

bool delete_package_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("dir", ""));
  return true;
}

bool example_copy_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("to", ""));
  return true;
}

// The status of the libraries; installing, upgrading and the index are the host's.
bool packages_rule(const Shared& shared, const json& in) {
  if (in.value("action", "status") != "status") host(shared, in);
  return false;
}

// Making and packing copy and archive files: nothing is built from Modelica ones. Another kind of file may be something
// that has to be built (a toolkit, a runtime), which takes the host's permission to run code.
bool package_make_rule(const Shared& shared, const json& in) {
  for (const json& f : in.value("files", json::array()))
    if (hub_path(shared, f.is_string() ? f.get<std::string>() : "", true).extension() != ".mo") runs(shared, in);
  if (const std::string to = in.value("to", ""); !to.empty()) hub_path(shared, to);
  return !in.value("dry", false);
}

bool package_pack_rule(const Shared& shared, const json& in) {
  hub_path(shared, in.value("folder", ""));
  hub_path(shared, in.value("to", ""));
  return false;
}

// A station's folder holds a copy of the .mo.
bool generate_rule(const Shared& shared, const json& in) {
  runs(shared, in);
  if (in.value("dry", false)) return false;
  hub_path(shared, in.value("out", ""));
  return true;
}

bool transfer_rule(const Shared& shared, const json& in) {
  runs(shared, in);
  return hub_path(shared, in.value("out", ""), true).extension() == ".mo";
}

const std::map<std::string, Rule>& rules() {
  static const std::map<std::string, Rule> table = [] {
    // the ops that name files, or are more than one thing
    std::map<std::string, Rule> rows = {{"create_class", class_rule},
                                        {"delete_class", class_rule},
                                        {"delete_package", delete_package_rule},
                                        {"draw", draw_rule},
                                        {"duplicate_class", class_rule},
                                        {"example_copy", example_copy_rule},
                                        {"generate", generate_rule},
                                        {"git", git_rule},
                                        {"move_class", move_rule},
                                        {"new_package", new_package_rule},
                                        {"open", open_rule},
                                        {"package_make", package_make_rule},
                                        {"package_pack", package_pack_rule},
                                        {"packages", packages_rule},
                                        {"read_data", read_data_rule},
                                        {"read_file", read_file_rule},
                                        {"rename_class", class_rule},
                                        {"transfer", transfer_rule},
                                        {"trash_restore", writes}};
    // trash_delete and trash_empty only take from the trash
    for (const char* op :
         {"about", "build_fresh", "cancel", "config", "diagram", "examples", "get_messages", "icon", "parse_text",
          "recent", "settings", "trash_delete", "trash_empty", "trash_list", "tree", "uses", "workspace"})
      rows.emplace(op, reads);
    for (const char* op : {"check_model", "export", "instantiate_model", "simulate"}) rows.emplace(op, runs);
    for (const char* op : {"add_graphic", "omc", "order_icon", "save", "set_icon"}) rows.emplace(op, use_draw);
    for (const char* op : {"app_open",
                           "apps",
                           "close_workspace",
                           "connect",
                           "example_open",
                           "hub_files",
                           "hub_new",
                           "hub_open_malachite",
                           "hubs",
                           "make_machine",
                           "manage_runtimes",
                           "open_folder",
                           "open_packages",
                           "open_simplicial",
                           "package_check",
                           "package_install",
                           "package_install_made",
                           "package_install_state",
                           "package_plan",
                           "recent_forget",
                           "sessions",
                           "settings_write"})
      rows.emplace(op, host);
    return rows;
  }();
  return table;
}

}  // namespace

std::optional<Shared> shared_from_env(const fs::path& root) {
  const auto env = [](const char* name) {
    const char* v = std::getenv(name);
    return std::string(v ? v : "");
  };
  const std::string token = env("ARTICULA_SHARED_TOKEN");
  if (token.empty()) return std::nullopt;
  return Shared{token, env("ARTICULA_SHARED_RUN") == "1", env("ARTICULA_HOLD_URL"), real_path(root)};
}

bool token_matches(const Shared& shared, std::string_view given) {
  if (shared.token.empty()) return false;
  unsigned differs = given.size() != shared.token.size();
  for (std::size_t i = 0; i < given.size(); ++i)
    differs |= static_cast<unsigned char>(given[i] ^ shared.token[i % shared.token.size()]);
  return differs == 0;
}

bool guest_op(const Shared& shared, const json& request) {
  const auto row = rules().find(request.value("op", ""));
  return row == rules().end() ? host(shared, request) : row->second(shared, request);
}

std::vector<std::string> guest_rows() {
  std::vector<std::string> out;
  for (const auto& [op, rule] : rules()) out.push_back(op);
  return out;
}

void guest_http(const Shared& shared, std::string_view method, std::string_view path, const std::string& name) {
  if (path == "/api/screenshot" && (method == "GET" || method == "POST")) return;
  if (path == "/api/file" && method == "GET") return void(hub_path(shared, name, true));
  if ((method != "GET" && method != "HEAD") || path.starts_with("/api/")) throw say("articula.msg.host-only");
}

json guest_result(const Shared& shared, const std::string& op, json result) {
  if (op != "recent") return result;
  json kept = json::array();
  for (const json& entry : result.value("recent", json::array()))
    if (in_hub(shared, entry.value("path", ""))) kept.push_back(entry);
  return {{"version", result.value("version", 1)}, {"recent", kept}};
}

}  // namespace articula

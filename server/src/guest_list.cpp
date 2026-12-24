#include "guest_list.hpp"

#include <fstream>
#include <iterator>
#include <vector>

#include <toml++/toml.hpp>

#include "articula/splice.hpp"

namespace articula {

namespace {

std::string word(const json& row, const char* key) {
  const auto it = row.find(key);
  return it != row.end() && it->is_string() ? it->get<std::string>() : std::string();
}

bool same_folder(const fs::path& a, const fs::path& b) {
  std::error_code ec;
  return !a.empty() && !b.empty() && fs::equivalent(a, b, ec) && !ec;
}

std::string read_file(const fs::path& file) {
  std::ifstream in(file, std::ios::binary);
  return {std::istreambuf_iterator<char>(in), {}};
}

// What `uses(Buildings(version = "10.0.0"), Modelica)` names in a model file's text.
void add_uses(const std::string& text, std::set<std::string>& out) {
  if (text.find("uses") == std::string::npos) return;
  const auto lexed = lex(text);
  if (!lexed) return;
  const std::vector<Token>& code = lexed->code;
  for (std::size_t i = 0; i + 1 < code.size(); ++i) {
    if (code[i].text != "uses" || code[i + 1].text != "(") continue;
    const std::size_t end = closing(code, i + 1);
    int depth = 0;
    for (std::size_t at = i + 2; at < end; ++at) {
      if (code[at].text == "(") ++depth;
      else if (code[at].text == ")") --depth;
      else if (depth == 0 && word_byte(code[at].text.front())) out.emplace(code[at].text);
    }
    i = end;
  }
}

}  // namespace

GuestList::GuestList(const json& rows, const fs::path& hub) : told_(rows.is_array()) {
  if (!told_) return;
  std::set<std::string> host_packages, host_libraries;  // names something of the host's own has too: never told
  for (const json& row : rows) {
    if (!row.is_object()) continue;
    const std::string id = word(row, "id"), kind = word(row, "kind"), from = word(row, "from");
    const std::string name = id.substr(id.find_last_of(":/") + 1), package = word(row, "package");
    const bool known = from == "paperboat" || (from == "hub" && same_folder(word(row, "hub"), hub));
    if (!package.empty()) (known ? packages_ : host_packages).insert(package);
    if (kind == "modelica-library") {
      (known ? libraries_ : host_libraries).insert(name);
      brought_by_.emplace(name, package);
    }
    if (known && kind == "example") examples_.insert(id.substr(id.find(':') + 1));
    if (known && kind == "runtime") runtimes_.insert(name);
  }
  for (const std::string& name : host_packages) packages_.erase(name);
  for (const std::string& name : host_libraries) libraries_.erase(name);
}

GuestList GuestList::ask(const fs::path& hub) {
  return {json::parse(paperboat_output("list --json"), nullptr, /*allow_exceptions=*/false), hub};
}

std::set<std::string> GuestList::packages_of(const std::string& library) const {
  std::set<std::string> out;
  const auto [from, to] = brought_by_.equal_range(library);
  for (auto it = from; it != to; ++it) out.insert(it->second);
  return out;
}

std::set<std::string> packages_asked_for(const fs::path& hub) {
  std::set<std::string> out;
  try {
    const toml::table read = toml::parse(read_file(hub / ".paperboat" / "hub.toml"));
    if (const toml::table* packages = read["packages"].as_table())
      for (const auto& [name, asked] : *packages) out.emplace(name.str());
  } catch (const toml::parse_error&) {
    // it asks for nothing that can be read
  }
  return out;
}

std::set<std::string> libraries_used(const fs::path& hub) {
  std::set<std::string> out;
  std::vector<fs::path> folders{hub};
  while (!folders.empty()) {
    const fs::path dir = std::move(folders.back());
    folders.pop_back();
    std::error_code ec;
    // a package in a folder says it in its package.mo, whatever its other files are
    if (fs::is_regular_file(dir / "package.mo", ec)) {
      add_uses(read_file(dir / "package.mo"), out);
      continue;
    }
    for (const auto& entry : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
      std::error_code one;
      if (entry.path().filename().string().starts_with('.') || entry.is_symlink(one)) continue;
      if (entry.is_directory(one)) folders.push_back(entry.path());
      else if (entry.path().extension() == ".mo") add_uses(read_file(entry.path()), out);
    }
  }
  return out;
}

}  // namespace articula

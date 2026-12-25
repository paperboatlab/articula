#include "guest_list.hpp"

#include <fstream>
#include <iterator>
#include <vector>

#include <toml++/toml.hpp>

namespace articula {

namespace {

std::string word(const json& row, const char* key) {
  const auto it = row.find(key);
  return it != row.end() && it->is_string() ? it->get<std::string>() : std::string();
}

std::string read_file(const fs::path& file) {
  std::ifstream in(file, std::ios::binary);
  return {std::istreambuf_iterator<char>(in), {}};
}

void add_uses(const std::string& text, std::set<std::string>& out) {
  for (const auto& [library, version] : uses_in(text)) out.insert(library);
}

}  // namespace

GuestList::GuestList(const json& rows) : told_(rows.is_array()) {
  if (!told_) return;
  for (const json& row : rows) {
    const std::string id = word(row, "id"), kind = word(row, "kind"), name = id.substr(id.find_last_of(":/") + 1);
    if (const std::string package = word(row, "package"); !package.empty()) packages_.insert(package);
    if (kind == "modelica-library") libraries_.insert(name);
    if (kind == "example") examples_.insert(id.substr(id.find(':') + 1));
    if (kind == "runtime") runtimes_.insert(name);
  }
}

GuestList GuestList::ask(const fs::path& hub) {
  const std::string said = paperboat_output("list --guest " + quoted_folder(hub.string()) + " --json");
  return GuestList(json::parse(said, nullptr, /*allow_exceptions=*/false));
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

// The files a run's MultiBody shapes are drawn from: a shape whose shapeType is the address of a mesh
// (`modelica://Lib/Resources/arm.stl`), where that is on this computer, and the files such a mesh names itself.

#include <algorithm>
#include <array>
#include <cctype>
#include <cstdint>
#include <functional>
#include <iterator>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "shape_files.hpp"
#include "shared.hpp"
#include "state.hpp"

namespace articula {

namespace {

std::string lower(std::string text) {
  std::ranges::transform(text, text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return text;
}

std::string ending(const std::string& name) { return lower(fs::path(name).extension().string()); }

// The files the kit reads as a mesh, and of these the ones that name files beside them.
bool mesh(const std::string& name) {
  static constexpr std::array<std::string_view, 5> kinds = {".stl", ".obj", ".ply", ".glb", ".gltf"};
  return std::ranges::find(kinds, ending(name)) != kinds.end();
}
bool names_others(const std::string& name) {
  const std::string kind = ending(name);
  return kind == ".obj" || kind == ".gltf" || kind == ".glb";
}
bool picture(const std::string& name) {
  static constexpr std::array<std::string_view, 7> kinds = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif"};
  return std::ranges::find(kinds, ending(name)) != kinds.end();
}

std::string in_order(const std::string& name) { return fs::path(name).lexically_normal().generic_string(); }

std::string_view trimmed(std::string_view text) {
  const auto space = [](char c) { return std::isspace(static_cast<unsigned char>(c)) != 0; };
  while (!text.empty() && space(text.front())) text.remove_prefix(1);
  while (!text.empty() && space(text.back())) text.remove_suffix(1);
  return text;
}

// `written`, as the file `of` names it, from the mesh's folder, as the kit asks for it (besideName of its
// stage/mesh/names.ts); none for an address, a path from the root or one that leads out.
std::optional<std::string> beside(const std::string& of, std::string_view written) {
  std::string name(trimmed(written));
  std::ranges::replace(name, '\\', '/');  // an OBJ made on Windows
  if (name.empty() || name.front() == '/' || name.find(':') != std::string::npos ||
      std::ranges::any_of(name, [](unsigned char c) { return c < 0x20 || c == 0x7f; }))
    return std::nullopt;
  std::string whole = in_order((fs::path(of).parent_path() / name).generic_string());
  if (whole.starts_with("..") || whole.ends_with('/') || whole == ".") return std::nullopt;
  return whole;
}

// What follows `word` in each line of `text` that begins with it (blanks before it aside).
std::vector<std::string_view> after_word(std::string_view text, std::string_view word, bool any_case = false) {
  std::vector<std::string_view> found;
  while (!text.empty()) {
    const auto end = text.find('\n');
    const std::string_view line = trimmed(text.substr(0, end));
    text.remove_prefix(end == std::string_view::npos ? text.size() : end + 1);
    if (line.size() <= word.size() || (line[word.size()] != ' ' && line[word.size()] != '\t')) continue;
    const std::string_view begins = line.substr(0, word.size());
    if (begins == word || (any_case && lower(std::string(begins)) == word))
      found.push_back(trimmed(line.substr(word.size())));
  }
  return found;
}

// A map's file, without the options before it, each with that many numbers.
std::string map_file(std::string_view map) {
  std::istringstream in{std::string(map)};
  std::vector<std::string> words;
  for (std::string word; in >> word;) words.push_back(word);
  for (const auto& [option, numbers] :
       {std::pair{"-bm", 1}, std::pair{"-mm", 2}, std::pair{"-s", 3}, std::pair{"-o", 3}}) {
    const auto at = std::ranges::find(words, option);
    if (at != words.end()) words.erase(at, at + std::min<std::ptrdiff_t>(1 + numbers, words.end() - at));
  }
  std::string file;
  for (const auto& word : words) file += (file.empty() ? "" : " ") + word;
  return file;
}

// A glTF's text, or a GLB's, whose first piece is it.
std::string_view gltf_text(std::string_view bytes) {
  if (!bytes.starts_with("glTF")) return bytes;
  if (bytes.size() < 20) return {};
  std::uint32_t size = 0;
  for (std::size_t i = 0; i < 4; ++i) size |= std::uint32_t{static_cast<unsigned char>(bytes[12 + i])} << (8 * i);
  return bytes.substr(20, size);
}

// The addresses in `list` ("buffers" or "images") of a glTF or a GLB.
std::vector<std::string> gltf_names(std::string_view bytes, const char* list) {
  std::vector<std::string> found;
  const json gltf = json::parse(gltf_text(bytes), nullptr, /*allow_exceptions=*/false);
  if (!gltf.is_object()) return found;
  if (const auto all = gltf.find(list); all != gltf.end() && all->is_array())
    for (const auto& one : *all)
      if (one.is_object() && one.contains("uri") && one["uri"].is_string())
        found.push_back(unescape(one["uri"].get<std::string>()));  // it writes "my%20arm.bin"
  return found;
}

// The files the mesh file `name` is drawn with, `read` giving a file's bytes ("" for none): materials, pictures and data
// in the mesh's own folder or one in it. Whatever else it names is not a page's to read.
std::set<std::string> named_by(const std::string& name, const std::function<std::string(const std::string&)>& read) {
  const std::string folder = fs::path(name).parent_path().generic_string();
  std::set<std::string> found;
  const auto add = [&](const std::string& of, std::string_view written, bool right_kind(const std::string&)) {
    auto file = beside(of, written);
    if (!file || !right_kind(*file) || !(folder.empty() || file->starts_with(folder + "/"))) return std::string();
    found.insert(*file);
    return *file;
  };
  const std::string bytes = read(name);
  if (ending(name) != ".obj") {
    for (const auto& uri : gltf_names(bytes, "buffers"))
      add(name, uri, [](const std::string& file) { return ending(file) == ".bin"; });
    for (const auto& uri : gltf_names(bytes, "images")) add(name, uri, picture);
    return found;
  }
  for (const auto library : after_word(bytes, "mtllib")) {
    const std::string materials = add(name, library, [](const std::string& file) { return ending(file) == ".mtl"; });
    if (materials.empty()) continue;
    const std::string text = read(materials);
    for (const auto map : after_word(text, "map_kd", /*any_case=*/true)) add(materials, map_file(map), picture);
  }
  return found;
}

// Where the mesh at `address` is, as omc and the library mean it.
fs::path place_of(Omc& omc, const std::string& address) {
  if (address.starts_with("modelica://")) {
    const std::string at = text_of(omc.call("uriToFilename(" + quote(address) + ")"));
    if (at.empty()) omc.errors();  // that it found none: said by who asked
    return at;
  }
  // loadResource's answer, where omc has the file; or one written out
  return omc.host_path(address.starts_with("file://") ? unescape(address.substr(7)) : address);
}

// The kinds of picture that a documentation page shows, by the end of their names, and what each is served as.
const std::map<std::string, std::string, std::less<>> kPictureTypes = {
    {".png", "image/png"}, {".jpg", "image/jpeg"},  {".jpeg", "image/jpeg"},   {".gif", "image/gif"},
    {".bmp", "image/bmp"}, {".webp", "image/webp"}, {".svg", "image/svg+xml"},
};
constexpr std::uint64_t kPictureMost = 20 << 20;

}  // namespace

ShapeIn shape_in(const std::string& type) {
  if (mesh(type)) return ShapeIn::mesh;
  return type.find("://") != std::string::npos || fs::path(type).has_extension() ? ShapeIn::other_file : ShapeIn::none;
}

fs::path shape_file(Omc& omc, const std::string& address) {
  const fs::path at = place_of(omc, address);
  std::error_code ec;
  if (at.empty() || !at.is_absolute() || !fs::is_regular_file(at, ec)) throw NotDrawn("no file is there");
  const auto& shared = server_state().shared;
  if (!shared) return at;
  // A guest writes models of the hub, and so any address: only what the hub and the installed libraries have is theirs.
  const fs::path real = real_path(at);
  if (at_or_inside(real, shared->root)) return real;
  for (const std::string& dir : libraries_dirs(omc))
    if (at_or_inside(real, real_path(dir))) return real;
  throw NotDrawn("it is neither in the hub nor in an installed library");
}

std::set<std::string> files_beside(const fs::path& mesh) {
  return named_by(mesh.filename().string(), [&](const std::string& file) -> std::string {
    try {
      return files::Beneath::under(mesh.parent_path(), file).whole(kMeshMost);
    } catch (const std::runtime_error&) {
      return "";
    }
  });
}

std::string mesh_bytes(const fs::path& mesh, const std::string& file) {
  const bool itself = file == mesh.filename().string();
  // your own model may name a link; what a mesh names, and all of a hub, is opened through none
  if (itself && !server_state().shared) return files::Beneath::to_read(mesh).whole(kMeshMost);
  if (!itself && !files_beside(mesh).contains(file)) throw NotDrawn("the mesh doesn't name it");
  return files::Beneath::under(mesh.parent_path(), file).whole(kMeshMost);
}

bool mesh_has_colours(const fs::path& mesh) {
  const std::string name = mesh.filename().string(), text = mesh_bytes(mesh, name);
  const std::string kind = ending(name);
  if (kind == ".stl") return std::string_view(text).substr(0, 80).find("COLOR=") != std::string_view::npos;
  if (kind == ".ply") {
    const auto properties = after_word(std::string_view(text).substr(0, text.find("end_header")), "property");
    return std::ranges::any_of(properties,
                               [](std::string_view p) { return p.ends_with(" red") || p.ends_with(" diffuse_red"); });
  }
  if (kind == ".obj") {
    if (!after_word(text, "usemtl").empty() && std::ranges::any_of(files_beside(mesh), [&](const std::string& file) {
          std::error_code ec;
          return ending(file) == ".mtl" && fs::is_regular_file(mesh.parent_path() / file, ec);
        }))
      return true;
    const auto corners = after_word(text, "v");  // x y z, then a colour where the file gives one
    std::istringstream first{std::string(corners.empty() ? std::string_view() : corners.front())};
    return std::distance(std::istream_iterator<std::string>(first), {}) >= 6;
  }
  const json gltf = json::parse(gltf_text(text), nullptr, /*allow_exceptions=*/false);
  return gltf.is_object() && (!gltf.value("materials", json::array()).empty() ||
                              gltf.value("meshes", json::array()).dump().find("\"COLOR_0\"") != std::string::npos);
}

void give_shape_files(Omc& omc, json& shapes, bool wait) {
  auto& kept = server_state().simulate;
  std::unique_lock<std::recursive_timed_mutex> ours;
  if (!wait) ours = omc.if_free();
  for (json& shape : shapes) {
    const std::string address = shape.value("type", "");
    const ShapeIn in = shape_in(address);
    if (shape.contains("box")) continue;
    if (in == ShapeIn::other_file) shape["box"] = kOtherFile;
    // a kept run's has its name or its reason already; a pinned one's comes without
    if (in != ShapeIn::mesh || shape.contains("file") || shape.contains("why")) continue;
    if (!wait && !ours && (address.starts_with("modelica://") || server_state().shared)) continue;
    try {
      const fs::path at = shape_file(omc, address);
      std::lock_guard lock(kept.shape_mutex);
      const auto n = std::ranges::find(kept.shape_files, at) - kept.shape_files.begin();
      if (n == std::ssize(kept.shape_files)) kept.shape_files.push_back(at);
      shape["file"] = std::to_string(n) + "/" + at.filename().string();
    } catch (const std::runtime_error& e) {
      shape["why"] = e.what();
    }
  }
}

std::string shape_bytes(const std::string& name) {
  const auto cut = name.find('/');
  const std::string number = name.substr(0, cut), file = cut == std::string::npos ? "" : name.substr(cut + 1);
  fs::path mesh;
  {
    auto& kept = server_state().simulate;
    std::lock_guard lock(kept.shape_mutex);
    const bool digits = !number.empty() && number.size() < 9 &&
                        std::ranges::all_of(number, [](unsigned char c) { return std::isdigit(c) != 0; });
    const std::size_t n = digits ? std::stoul(number) : kept.shape_files.size();
    if (n < kept.shape_files.size()) mesh = kept.shape_files[n];
  }
  try {
    if (!mesh.empty()) return mesh_bytes(mesh, file);
  } catch (const std::runtime_error&) {}
  throw say("articula.msg.no-file", {{"path", file}});
}

std::optional<LibraryPicture> library_picture(Omc& omc, const std::string& address) {
  constexpr std::string_view scheme = "modelica://";
  // no longer than a path can be; it goes to omc, its class's name into an expression
  if (address.size() > 4096 || lower(address.substr(0, scheme.size())) != scheme) return std::nullopt;
  const auto slash = address.find('/', scheme.size());
  if (slash == std::string::npos) return std::nullopt;
  const std::string cls = address.substr(scheme.size(), slash - scheme.size());
  const auto named = [](unsigned char c) { return std::isalnum(c) != 0 || c == '_' || c == '.'; };
  if (cls.empty() || !std::ranges::all_of(cls, named) || !kPictureTypes.contains(ending(address))) return std::nullopt;
  const auto turn = omc.alone();  // what omc says of a name it finds no file for is read by a second call
  // the library is the class's first name and its folder that of the file it is in, which omc has of a loaded one only
  const fs::path package = text_of(omc.call("getSourceFile(" + cls.substr(0, cls.find('.')) + ")"));
  if (!package.is_absolute()) return std::nullopt;
  // the scheme may be written "Modelica://"; place_of and omc know the small one
  const fs::path at = place_of(omc, std::string(scheme) + address.substr(scheme.size()));
  std::error_code ec;
  if (!at.is_absolute() || !fs::is_regular_file(at, ec)) return std::nullopt;
  // where both really are: a link may stay in the library, none may lead out of it, and to a picture only. Nothing of a
  // hidden folder (the hub's .paperboat with its trash, .git), which a guest reads no file of either
  const fs::path library = real_path(package.parent_path()), file = real_path(at);
  const fs::path below = file.lexically_relative(library);
  const auto type = kPictureTypes.find(ending(file.string()));
  const auto hidden = [](const fs::path& part) { return part.string().starts_with('.'); };  // ".." among them
  if (below.empty() || std::ranges::any_of(below, hidden) || type == kPictureTypes.end()) return std::nullopt;
  if (const auto& shared = server_state().shared) {  // a guest hears of the hub and the installed libraries only
    const auto holds = [&](const std::string& dir) { return at_or_inside(library, real_path(dir)); };
    if (!at_or_inside(library, shared->root) && !std::ranges::any_of(libraries_dirs(omc), holds)) return std::nullopt;
  }
  try {
    return LibraryPicture{files::Beneath::under(library, below.generic_string()).whole(kPictureMost), type->second};
  } catch (const std::runtime_error&) {
    return std::nullopt;
  }
}

}  // namespace articula

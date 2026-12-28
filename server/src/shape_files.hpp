#pragma once

// The meshes a run's MultiBody shapes are drawn from, and the files such a mesh names itself; and the pictures that a
// library's documentation shows (shape_files.cpp).

#include <cstdint>
#include <filesystem>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>

#include <nlohmann/json.hpp>

#include "articula/omc.hpp"

namespace articula {

// What a shape's shapeType is: one of the library's own shapes, a mesh's address, or another file's, as the DXF files of
// the Standard Library's robot, for which its box stands.
enum class ShapeIn { none, mesh, other_file };
ShapeIn shape_in(const std::string& type);
inline constexpr const char* kOtherFile = "it is no 3D file of a kind shown here (STL, OBJ, PLY, GLB or glTF)";
// Why a shape isn't drawn from its file: the {why} of articula.msg.shape-not-drawn.
struct NotDrawn : std::runtime_error {
  using std::runtime_error::runtime_error;
};
// The mesh at a shape's address, on this computer. Throws why there is none to draw, in a few words.
std::filesystem::path shape_file(Omc& omc, const std::string& address);
// The materials, pictures and data the mesh is drawn with, from its folder and all in it.
std::set<std::string> files_beside(const std::filesystem::path& mesh);
// The largest mesh the page's kit draws (its MESH_LIMITS), and one byte more, so that a larger one reads as too large.
inline constexpr std::uint64_t kMeshMost = 200'000'001;
// The bytes, that many at most, of a mesh, or of a file it names itself: `file` is its name from the mesh's folder.
std::string mesh_bytes(const std::filesystem::path& mesh, const std::string& file);
// Whether a mesh has colours of its own, as the kit reads it: a shape's colour is for one that has none.
bool mesh_has_colours(const std::filesystem::path& mesh);
// A run's shapes that are meshes get `file`, what GET /api/shape-file gives the page the bytes by, or `why` there is
// none; one that is another file `box`, why its box stands for it; one that has a `box` stays so. Not `wait`ing: while
// omc is at another's work, what only omc can find is left as it is, and drawn as its box this once.
void give_shape_files(Omc& omc, nlohmann::json& shapes, bool wait = true);
// The bytes of a mesh of a run, or of a file it names, by the name give_shape_files gave it.
std::string shape_bytes(const std::string& name);

// A picture that a library's documentation names by its modelica:// address (articula#866), and what it is served as.
// None where the address is no picture's, where its file is not below the folder of the library it names, or, in a shared
// hub, where that library is neither the hub's nor installed.
struct LibraryPicture {
  std::string bytes, type;
};
std::optional<LibraryPicture> library_picture(Omc& omc, const std::string& address);

}  // namespace articula

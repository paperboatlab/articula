#pragma once

// The meshes a run's MultiBody shapes are drawn from, and the files such a mesh names itself (shape_files.cpp).

#include <filesystem>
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
// A run's shapes that are meshes get `file`, what GET /api/shape-file gives the page the bytes by, or `why` there is
// none; one that is another file `box`, why its box stands for it.
void give_shape_files(Omc& omc, nlohmann::json& shapes);
// The bytes of a mesh of a run, or of a file it names, by the name give_shape_files gave it.
std::string shape_bytes(const std::string& name);

}  // namespace articula

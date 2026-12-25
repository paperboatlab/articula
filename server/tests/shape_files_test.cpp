// The meshes a run's MultiBody shapes are drawn from: where a shape's address leads, what the page gets of it, and what a
// guest of a shared hub doesn't.
#include "support.hpp"

#include "../src/shape_files.hpp"
#include "../src/shared.hpp"
#include "../src/state.hpp"

namespace {

// A folder with a mesh that has its colours in a file beside it, a picture beneath, and a file nothing names.
struct Lab {
  fs::path base = fs::temp_directory_path() / ("articula-shapes-" + std::to_string(mo::free_port()));
  fs::path dir;
  Lab() {
    fs::create_directories(base / "Lab" / "Resources" / "skins");
    dir = fs::canonical(base) / "Lab";
    put("Resources/arm.stl", "solid arm");
    put("Resources/cap.obj", "mtllib cap.mtl\nmtllib ../secret.mtl\nv 0 0 0\n");
    put("Resources/cap.mtl", "newmtl skin\nmap_Kd skins/skin.png\n");
    put("Resources/skins/skin.png", "a picture");
    put("Resources/other.png", "another");
    put("secret.mtl", "newmtl secret\n");
    put("drawing.dxf", "0");
  }
  ~Lab() {
    mo::server_state().shared.reset();
    fs::remove_all(base);
  }
  void put(const std::string& name, const std::string& text) const { std::ofstream(dir / name) << text; }
  std::string address(const std::string& name) const { return "file://" + (dir / name).string(); }
};

// A run's shapes, one of each type.
json shapes_of(const std::vector<std::string>& types) {
  json out = json::array();
  for (const auto& type : types) out.push_back({{"ident", "body"}, {"type", type}});
  return out;
}

std::string bytes_of(const std::string& name) {
  try {
    return mo::shape_bytes(name);
  } catch (const mo::Said& e) {
    return e.id;
  }
}

}  // namespace

TEST_CASE("a shape that is a file has what the page asks for it by, or why it isn't drawn", "[shapes]") {
  const Lab lab;
  mo::Omc omc(in_tmp());
  json shapes = shapes_of({"box", lab.address("Resources/arm.stl"), (lab.dir / "Resources/cap.obj").string(),
                           lab.address("Resources/lost.stl"), lab.address("drawing.dxf"), "arm.stl"});
  mo::give_shape_files(omc, shapes);
  CHECK_FALSE(shapes[0].contains("file"));
  CHECK_FALSE(shapes[0].contains("why"));
  CHECK_FALSE(shapes[0].contains("box"));
  CHECK(shapes[3]["why"] == "no file is there");
  CHECK(shapes[4]["box"] == "it is no 3D file of a kind shown here (STL, OBJ, PLY, GLB or glTF)");  // its box is drawn
  CHECK_FALSE(shapes[4].contains("why"));
  CHECK(shapes[5]["why"] == "no file is there");  // a name with no place

  const std::string arm = shapes[1]["file"], cap = shapes[2]["file"];
  CHECK(arm.ends_with("/arm.stl"));
  CHECK(bytes_of(arm) == "solid arm");
  CHECK(bytes_of(cap).starts_with("mtllib"));
  // the same file again, in the next run, has the same name
  json again = shapes_of({lab.address("Resources/arm.stl")});
  mo::give_shape_files(omc, again);
  CHECK(again[0]["file"] == arm);

  // what the mesh names itself, in its folder and beneath it, and nothing else
  const std::string at = cap.substr(0, cap.find('/') + 1);
  CHECK(bytes_of(at + "cap.mtl").starts_with("newmtl skin"));
  CHECK(bytes_of(at + "skins/skin.png") == "a picture");
  for (const char* no : {"other.png", "../secret.mtl", "arm.stl", "skins", "", "/etc/hostname"})
    CHECK(bytes_of(at + no) == "articula.msg.no-file");
  for (const char* no : {"", "arm.stl", "999999/arm.stl", "-1/arm.stl", "x/arm.stl"})
    CHECK(bytes_of(no) == "articula.msg.no-file");
}

TEST_CASE("a guest's model draws a mesh of the hub, and none of the host's", "[shapes][shared]") {
  const Lab lab;
  fs::create_directories(lab.base / "private");
  std::ofstream(lab.base / "private" / "part.stl") << "solid part";
  fs::create_symlink(fs::canonical(lab.base) / "private" / "part.stl", lab.dir / "Resources" / "link.stl");
  mo::server_state().shared = mo::Shared{"token", true, "", lab.dir};
  mo::Omc omc(in_tmp());
  json hub = shapes_of({lab.address("Resources/arm.stl")});
  mo::give_shape_files(omc, hub);
  CHECK(bytes_of(hub[0].value("file", "")) == "solid arm");

  // swapped for a link after the run: opened through none
  fs::remove(lab.dir / "Resources" / "arm.stl");
  fs::create_symlink(fs::canonical(lab.base) / "private" / "part.stl", lab.dir / "Resources" / "arm.stl");
  CHECK(bytes_of(hub[0]["file"]) == "articula.msg.no-file");

  if (!have_omc()) SKIP("omc not installed");  // its library path is what else a guest's mesh may be in
  json host = shapes_of({"file://" + (fs::canonical(lab.base) / "private/part.stl").string(),
                         lab.address("Resources/link.stl"), lab.address("Resources/../../private/part.stl")});
  mo::give_shape_files(omc, host);
  for (const auto& shape : host) {
    CHECK_FALSE(shape.contains("file"));
    CHECK(shape["why"] == "it is neither in the hub nor in an installed library");
  }
}

TEST_CASE("a MultiBody model's shape from a file of its package comes with its run", "[shapes][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  const Lab lab;
  lab.put("package.mo", R"(package Lab
  model Rig
    inner Modelica.Mechanics.MultiBody.World world(animateWorld = false, animateGravity = false);
    Modelica.Mechanics.MultiBody.Joints.Revolute joint(phi(start = -0.5, fixed = true), w(start = 0, fixed = true));
    Modelica.Mechanics.MultiBody.Parts.BodyShape arm(r = {1, 0, 0}, r_CM = {0.5, 0, 0}, m = 1, animateSphere = false,
      shapeType = "modelica://Lab/Resources/arm.stl", extra = 1, length = 0.001, width = 0.001, height = 0.001);
    Modelica.Mechanics.MultiBody.Parts.FixedTranslation cap(r = {0.1, 0, 0},
      shapeType = Modelica.Utilities.Files.loadResource("modelica://Lab/Resources/cap.obj"));
    Modelica.Mechanics.MultiBody.Parts.FixedTranslation lost(r = {0.1, 0, 0},
      shapeType = "modelica://Lab/Resources/lost.stl");
  equation
    connect(world.frame_b, joint.frame_a);
    connect(joint.frame_b, arm.frame_a);
    connect(arm.frame_b, cap.frame_a);
    connect(cap.frame_b, lost.frame_a);
  end Rig;
end Lab;
)");
  mo::Omc omc({.project = lab.dir});
  REQUIRE(op(omc, {{"op", "open"}, {"file", (lab.dir / "package.mo").string()}})["ok"] == true);
  const json sim = op(omc, {{"op", "simulate"}, {"model", "Lab.Rig"}, {"stop", 0.1}});
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  std::map<std::string, json> by;
  for (const auto& shape : sim["result"]["shapes"]) by[shape["ident"]] = shape;
  std::string names;
  for (const auto& [name, shape] : by) names += name + " " + shape["type"].get<std::string>() + "\n";
  INFO(names);
  REQUIRE(by.contains("arm.shape1"));
  CHECK(by["arm.shape1"]["extra"] == 1.0);
  CHECK(bytes_of(by["arm.shape1"].value("file", "")) == "solid arm");
  REQUIRE(by.contains("cap.shape"));
  CHECK(bytes_of(by["cap.shape"].value("file", "")).starts_with("mtllib"));
  REQUIRE(by.contains("lost.shape"));
  CHECK(by["lost.shape"]["why"] == "no file is there");
}

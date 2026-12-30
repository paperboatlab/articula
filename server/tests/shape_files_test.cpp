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

TEST_CASE("a guest's model draws a mesh of the hub, and none of the host's", "[shapes][shared][omc]") {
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
  const json opened = op(omc, {{"op", "open"}, {"file", (lab.dir / "package.mo").string()}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  const json sim = op(omc, {{"op", "simulate"}, {"model", "Lab.Rig"}, {"stop", 0.1}});
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  std::map<std::string, json> by;
  for (const auto& shape : sim["result"]["shapes"]) by[shape["ident"]] = shape;
  std::string names;
  for (const auto& [name, shape] : by) names += name + " " + shape["type"].get<std::string>() + "\n";
  INFO(names);
  REQUIRE(by.contains("arm.shape1"));
  // a value that is a variable of the run comes by its name, for the page to read in the series
  const json& extra = by["arm.shape1"]["extra"];
  CHECK((extra.is_string() ? sim["result"]["series"][extra.get<std::string>()][0] : extra) == 1.0);
  CHECK(bytes_of(by["arm.shape1"].value("file", "")) == "solid arm");
  REQUIRE(by.contains("cap.shape"));
  CHECK(bytes_of(by["cap.shape"].value("file", "")).starts_with("mtllib"));
  REQUIRE(by.contains("lost.shape"));
  CHECK(by["lost.shape"]["why"] == "no file is there");
}

TEST_CASE("a mesh's own colours are told from a file that has none", "[shapes]") {
  const Lab lab;
  const auto coloured = [&](const std::string& name, const std::string& text) {
    lab.put(name, text);
    return mo::mesh_has_colours(lab.dir / name);
  };
  CHECK_FALSE(coloured("a.stl", "solid a\nendsolid a\n"));
  CHECK(coloured("b.stl", "COLOR=abcd" + std::string(74, ' ')));
  CHECK_FALSE(coloured("a.ply", "ply\nformat ascii 1.0\nproperty float x\nend_header\n1 red\n"));
  CHECK(coloured("b.ply", "ply\nformat ascii 1.0\nproperty uchar red\nend_header\n"));
  CHECK_FALSE(coloured("a.obj", "v 0 0 0\nf 1 1 1\n"));
  CHECK(coloured("b.obj", "v 0 0 0 1 0.5 0\nf 1 1 1\n"));
  CHECK_FALSE(coloured("c.obj", "mtllib lost.mtl\nusemtl skin\nv 0 0 0\n"));  // its colours aren't there
  lab.put("d.mtl", "newmtl skin\nKd 1 0 0\n");
  CHECK(coloured("d.obj", "mtllib d.mtl\nusemtl skin\nv 0 0 0\n"));
  CHECK_FALSE(coloured("a.gltf", R"({"asset": {"version": "2.0"}, "meshes": [{"primitives": [{"attributes": {}}]}]})"));
  CHECK(coloured("b.gltf", R"({"asset": {"version": "2.0"}, "materials": [{}]})"));
  CHECK(coloured("c.gltf", R"({"meshes": [{"primitives": [{"attributes": {"COLOR_0": 1}}]}]})"));
}

// The station of a model with meshes has them in its own folder: with what they name, a name that is taken in a folder
// of its own; what isn't there stops the export, and a kind the page doesn't draw stays a box.
TEST_CASE("an exported station has its meshes with it, and one that isn't there stops the export", "[shapes][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  const Lab lab;
  fs::create_directories(lab.dir / "Resources" / "left");
  lab.put("Resources/left/Arm.stl", "solid left");
  const auto model = [&](const std::string& name, const std::string& shapes) {
    lab.put(name + ".mo", "model " + name + R"(
  Real x(start = 1, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y;
)" + shapes + R"(
equation
  der(x) = -x;
  y = x;
end )" + name + ";\n");
    return lab.dir / (name + ".mo");
  };
  const auto shape = [&](const std::string& name, const std::string& address, const std::string& more = "") {
    return "  Modelica.Mechanics.MultiBody.Visualizers.Advanced.Shape " + name + "(shapeType = \"" + address +
           "\", r = {x, 0, 0}, length = 0.002, width = 0.003, height = 0.004" + more + ");\n";
  };
  mo::Omc omc({.project = lab.dir});
  const fs::path out = lab.base / "station";
  const auto r =
      mo::generate(omc, {.source = model("Rig", shape("arm", lab.address("Resources/arm.stl"), ", extra = 1") +
                                                    shape("again", lab.address("Resources/arm.stl")) +
                                                    shape("left", lab.address("Resources/left/Arm.stl")) +
                                                    shape("cap", lab.address("Resources/cap.obj")) +
                                                    shape("part", lab.address("drawing.dxf"))),
                         .model = "Rig",
                         .out = out});
  CHECK(read_text(out / "meshes" / "arm.stl") == "solid arm");
  CHECK(read_text(out / "meshes" / "2" / "Arm.stl") == "solid left");
  CHECK(read_text(out / "meshes" / "cap.obj").starts_with("mtllib"));
  CHECK(read_text(out / "meshes" / "cap.mtl").starts_with("newmtl"));
  CHECK(read_text(out / "meshes" / "skins" / "skin.png") == "a picture");
  CHECK_FALSE(fs::exists(out / "secret.mtl"));  // beside the mesh's folder: not its own
  CHECK_FALSE(fs::exists(out / "meshes" / "other.png"));

  const std::string code = read_text(out / "domain" / "model.cpp");
  INFO(code);
  // the three sizes scale a mesh whose `extra` says so (3); another's numbers are metres as they are (4)
  CHECK(code.find("Look{\"arm\", 3, \"color arm\", \"meshes/arm.stl\"}") != std::string::npos);
  CHECK(code.find("Look{\"again\", 4, \"color again\", \"meshes/arm.stl\"}") != std::string::npos);
  CHECK(code.find("Look{\"left\", 4, \"color left\", \"meshes/2/Arm.stl\"}") != std::string::npos);
  CHECK(code.find("Look{\"part\", 0, \"color part\"}") != std::string::npos);
  // every mesh keeps its sizes, which frame the camera
  const json numbers = json::parse(read_text(out / "model.json"))["numbers"];
  CHECK(numbers["color arm"] == 0xff0000);
  for (const char* name : {"arm", "again", "part"}) {
    CHECK(numbers[std::string("shape ") + name + " 21"] == 0.002);
    CHECK(numbers[std::string("shape ") + name + " 22"] == 0.003);
    CHECK(numbers[std::string("shape ") + name + " 23"] == 0.004);
  }
  CHECK(std::ranges::any_of(r.notices, [](const std::string& n) { return n.starts_with("part is drawn as a box"); }));

  const std::string lost = lab.address("Resources/lost.stl");
  const fs::path nowhere = lab.base / "nowhere";
  CHECK_THROWS_WITH(mo::generate(omc, {.source = model("Bare", shape("gone", lost)), .model = "Bare", .out = nowhere}),
                    "gone isn't drawn from " + lost + ": no file is there");
  CHECK_FALSE(fs::exists(nowhere));
}

TEST_CASE("a picture a library's documentation names is served from the library's folder and nowhere else",
          "[shapes][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path base = fs::temp_directory_path() / ("articula-pictures-" + std::to_string(mo::free_port()));
  fs::create_directories(base / "Lab" / "Resources" / "Images");
  fs::create_directories(base / "Lab" / "Parts");
  fs::create_directories(base / "private");
  const fs::path dir = fs::canonical(base) / "Lab", outside = fs::canonical(base) / "private";
  std::ofstream(dir / "package.mo") << "package Lab\nend Lab;\n";
  std::ofstream(dir / "Parts" / "package.mo") << "within Lab;\npackage Parts\nend Parts;\n";
  std::ofstream(dir / "Resources" / "Images" / "rig.png") << "a picture";
  std::ofstream(dir / "Resources" / "Images" / "two words.svg") << "<svg/>";
  std::ofstream(dir / "Resources" / "notes.txt") << "notes";
  std::ofstream(outside / "secret.png") << "the host's";
  fs::create_directories(dir / ".trash");
  std::ofstream(dir / ".trash" / "old.png") << "thrown away";
  fs::create_symlink(dir / ".trash" / "old.png", dir / "Resources" / "Images" / "kept.png");
  fs::create_symlink(outside / "secret.png", dir / "Resources" / "Images" / "out.png");
  fs::create_symlink(dir / "Resources" / "Images" / "rig.png", dir / "Resources" / "Images" / "again.png");
  fs::create_symlink(dir / "Resources" / "notes.txt", dir / "Resources" / "Images" / "notes.png");
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(\"" + (dir / "package.mo").string() + "\")") == "true");
  const auto got = [&](const std::string& address) {
    const auto picture = mo::library_picture(omc, address);
    return picture ? picture->type + " " + picture->bytes : std::string("none");
  };

  CHECK(got("modelica://Lab/Resources/Images/rig.png") == "image/png a picture");
  CHECK(got("Modelica://Lab/Resources/Images/rig.png") == "image/png a picture");
  CHECK(got("modelica://Lab.Parts/../Resources/Images/rig.png") == "image/png a picture");  // from a class in it
  CHECK(got("modelica://Lab/Resources/Images/two%20words.svg") == "image/svg+xml <svg/>");
  CHECK(got("modelica://Lab/Resources/Images/two words.svg") == "image/svg+xml <svg/>");
  CHECK(got("modelica://Lab/Resources/Images/again.png") == "image/png a picture");  // a link that stays in it

  for (const char* refused : {"modelica://Lab/Resources/notes.txt", "modelica://Lab/Resources/Images/notes.png",
                              "modelica://Lab/Resources/Images/none.png", "modelica://Lab/Resources/Images/out.png",
                              "modelica://Lab/../private/secret.png", "modelica://Lab/%2e%2e/private/secret.png",
                              "modelica://Lab.Parts/../../private/secret.png", "modelica://Lab/.trash/old.png",
                              "modelica://Lab/Resources/Images/kept.png", "modelica://Nowhere/Resources/Images/rig.png",
                              "modelica://Lab\") ; system(\"/rig.png", "modelica://Lab", "modelica:///etc/passwd.png",
                              "file:///etc/passwd.png"}) {
    INFO(refused);
    CHECK(got(refused) == "none");
  }
  CHECK(got("modelica://Lab/Resources/Images/" + std::string(5000, 'a') + ".png") == "none");

  // a guest of a hub elsewhere: nothing of a folder that is neither the hub's nor installed; the hub's own, yes
  mo::server_state().shared = mo::Shared{"token", true, "", outside};
  CHECK(got("modelica://Lab/Resources/Images/rig.png") == "none");
  mo::server_state().shared = mo::Shared{"token", true, "", fs::canonical(base)};
  CHECK(got("modelica://Lab/Resources/Images/rig.png") == "image/png a picture");
  // and one that is installed, wherever the hub is
  mo::server_state().shared = mo::Shared{"token", true, "", outside};
  REQUIRE(omc.call("setModelicaPath(\"" + fs::canonical(base).string() + "\")") == "true");
  CHECK(got("modelica://Lab/Resources/Images/rig.png") == "image/png a picture");
  mo::server_state().shared.reset();
  fs::remove_all(base);
}

// The parts a search finds outside the Standard Library, read from their text: the class listing, and the ops over handle.
#include "support.hpp"

#include "../src/ops.hpp"
#include "articula/screen.hpp"

namespace {

void write(const fs::path& file, const std::string& text) {
  fs::create_directories(file.parent_path());
  std::ofstream(file) << text;
}

json ask(mo::Omc& omc, json request) {
  request["id"] = 1;
  const json said = json::parse(mo::handle(omc, request.dump()));
  INFO(said.dump().substr(0, 600));
  REQUIRE(said["ok"] == true);
  return said["result"];
}

// The names of the parts that a list of [name, description] has.
std::vector<std::string> names(const json& parts) {
  std::vector<std::string> out;
  for (const json& part : parts) out.push_back(part[0]);
  return out;
}

// A tank that extends a base with its own icon, in a package of `lib`.
void library(const fs::path& root, const std::string& lib) {
  write(root / "package.mo", "within ;\npackage " + lib + "\nend " + lib + ";\n");
  write(root / "Parts" / "package.mo", "within " + lib + ";\npackage Parts\nend Parts;\n");
  write(root / "Parts" / "Tank.mo", "within " + lib + R"(.Parts;
model Tank "A tank " + "of water"  // what it says of itself
  extends Interfaces.Base;
  annotation (Icon(graphics={
        Rectangle(extent={{-50,-50},{50,50}}, lineColor={0,0,255}),
        Text(extent={{-100,90},{100,60}}, textString="%name")}));
end Tank;
)");
  write(root / "Interfaces.mo", "within " + lib + R"(;
package Interfaces
  partial model Base
    annotation (Icon(coordinateSystem(extent={{-100,-100},{100,100}}), graphics={Ellipse(extent={{-80,-80},{80,80}})}));
  end Base;
end Interfaces;
)");
  write(root / "Examples" / "Demo.mo", "within " + lib + ".Examples;\nmodel Demo end Demo;\n");
}

}  // namespace

TEST_CASE("a class in a protected section is listed as hidden, and so is what it holds", "[articula][screen]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-hidden-" + std::to_string(getpid()));
  fs::remove_all(dir);
  write(dir / "package.mo", R"(within ;
package P
  model Shown end Shown;
protected
  package Inner
    model Deep end Deep;
  end Inner;
  type Kept = Real;
end P;
)");
  write(dir / "Later.mo", R"(within P;
model Later
protected
  model Own end Own;
public
  model Open end Open;
end Later;
)");
  std::map<std::string, bool> hidden;
  for (const mo::screen::Listed& one : mo::screen::listed({dir / "package.mo", dir / "Later.mo"}))
    hidden.emplace(one.name, one.hidden);
  CHECK(hidden == std::map<std::string, bool>{{"P", false},
                                              {"P.Shown", false},
                                              {"P.Inner", true},
                                              {"P.Inner.Deep", true},
                                              {"P.Kept", true},
                                              // a file of its own, though the package's own file ends protected
                                              {"P.Later", false},
                                              {"P.Later.Own", true},
                                              {"P.Later.Open", false}});
  fs::remove_all(dir);
}

TEST_CASE("the classes a file declares are listed with their kind, sentence, bases and parts' types",
          "[articula][screen]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-listed-" + std::to_string(getpid()));
  fs::remove_all(dir);
  write(dir / "P.mo", R"(within ;
package P "a \"box\""
  connector C = input Real "a signal";
  partial model Base
  end Base;
  model M "one, " + "two"
    extends Base;
    Inner a[2];
    P.Inner b "not this";
    model Inner end Inner;
  end M;
  function f end f;
end P;
)");
  std::map<std::string, mo::screen::Listed> by;
  for (const mo::screen::Listed& one : mo::screen::listed({dir / "P.mo"})) by.emplace(one.name, one);
  REQUIRE(by.size() == 6);
  CHECK(by.at("P").kind == "package");
  CHECK(by.at("P").says == "a \"box\"");
  CHECK(by.at("P").top);
  CHECK(by.at("P.C").kind == "connector");
  CHECK(by.at("P.C").says == "a signal");
  CHECK(by.at("P.M").kind == "model");
  CHECK(by.at("P.M").says == "one, two");
  CHECK(by.at("P.M").packaged);
  CHECK(by.at("P.M").bases == std::vector<std::string>{"P.Base"});
  CHECK(by.at("P.M").types == std::vector<std::string>{"P.M.Inner", "P.Inner"});  // `P.Inner` is none: as written
  CHECK_FALSE(by.at("P.M.Inner").packaged);
  CHECK(by.at("P.f").kind == "function");
  fs::remove_all(dir);
}

TEST_CASE("a guest is drawn an unread class's icon only of a library that was in its list", "[articula]") {
  const json drawn{{"art", json::array()}, {"of", "Told"}};
  CHECK(mo::guest_icon(drawn) == json::object());
  mo::told_guests(json::array({json{{"name", "Told"}}}));
  CHECK(mo::guest_icon(drawn) == json{{"art", json::array()}});
  CHECK(mo::guest_icon(json{{"art", 1}}) == json{{"art", 1}});  // the folder's, and omc's own
}

TEST_CASE("a search's parts of the installed libraries and of the folder, their icons and their loading",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-found-" + std::to_string(getpid()));
  fs::remove_all(dir);
  library(dir / "libs" / "Lib 2.0.0", "Lib");
  library(dir / "libs" / "Lib 1.0.0", "Lib");
  write(dir / "libs" / "Lib 1.0.0" / "Parts" / "Old.mo", "within Lib.Parts;\nmodel Old end Old;\n");
  write(dir / "project" / "Loose.mo", R"(model Loose "Holds a rig"
  Mine.Parts.Tank tank;
  annotation (Icon(graphics={Line(points={{-60,0},{60,0}})}));
end Loose;
)");
  write(dir / "project" / "Plain.mo", "model Plain\nend Plain;\n");
  library(dir / "project" / "Mine", "Mine");
  mo::Omc omc(mo::Omc::Options{.project = dir / "project"});
  ask(omc, {{"op", "open_folder"}, {"path", (dir / "project").string()}});
  omc.call("setModelicaPath(\"" + (dir / "libs").generic_string() + "\")");

  // of a library the newest version, or the one asked for
  const auto lib = [&](json versions) {
    const json said = ask(omc, {{"op", "library_parts"}, {"versions", versions}});
    for (const json& one : said["libraries"])
      if (one["name"] == "Lib") return one;
    return json();
  };
  json got = lib(json::object());
  CHECK(got["version"] == "2.0.0");
  CHECK(names(got["parts"]) == std::vector<std::string>{"Lib.Interfaces.Base", "Lib.Parts.Tank"});
  CHECK(got["parts"][1][1] == "A tank of water");
  got = lib({{"Lib", "1.0.0"}});
  CHECK(got["version"] == "1.0.0");
  const std::vector<std::string> older = names(got["parts"]);
  CHECK(std::ranges::find(older, "Lib.Parts.Old") != older.end());
  lib(json::object());  // the newest one's icons are the ones drawn

  // the folder's: each with the others of the folder that it holds
  const json folder = ask(omc, {{"op", "folder_parts"}});
  CHECK(names(folder["parts"]) ==
        std::vector<std::string>{"Loose", "Mine.Examples.Demo", "Mine.Interfaces.Base", "Mine.Parts.Tank", "Plain"});
  CHECK(folder["holds"] == json{{"Loose", {"Mine.Parts.Tank"}}, {"Mine.Parts.Tank", {"Mine.Interfaces.Base"}}});

  // an icon that omc hasn't read is drawn from the text: its base's first, and omc reads nothing for it
  const json unread = ask(omc, {{"op", "icon"}, {"class", "Lib.Parts.Tank"}});
  CHECK(unread["of"] == "Lib");
  REQUIRE(unread["art"].size() == 2);
  CHECK(unread["art"][0]["g"][0]["t"] == "Ellipse");
  CHECK(unread["icon"]["g"].size() == 2);  // the shapes: `%name` is the canvas's to write
  CHECK(omc.call("getClassNames()").find("Lib") == std::string::npos);
  const json mine = ask(omc, {{"op", "icon"}, {"class", "Mine.Parts.Tank"}});
  CHECK(omc.call("getClassNames()").find("Mine") == std::string::npos);

  // a part of the folder is loaded when it is placed, and then drawn as before by omc
  ask(omc, {{"op", "load_part"}, {"class", "Mine.Parts.Tank"}});
  CHECK(omc.call("getClassNames()").find("Mine") != std::string::npos);
  const json read = ask(omc, {{"op", "icon"}, {"class", "Mine.Parts.Tank"}});
  json drawn = mine["art"];  // the text names no line colour where omc says black; the page draws both black
  for (json& layer : drawn)
    for (json& one : layer["g"])
      if (one.contains("lineColor") && one["lineColor"].is_null()) one["lineColor"] = json::array({0, 0, 0});
  CHECK(read["art"] == drawn);
  CHECK(read["icon"] == mine["icon"]);

  // what Files does to the folder is in the next list
  fs::rename(dir / "project" / "Plain.mo", dir / "project" / "Bare.mo");
  write(dir / "project" / "Bare.mo", "model Bare\nend Bare;\n");
  const std::vector<std::string> now = names(ask(omc, {{"op", "folder_parts"}})["parts"]);
  CHECK(std::ranges::find(now, "Bare") != now.end());
  CHECK(std::ranges::find(now, "Plain") == now.end());
  // a part is loaded only of the folder that is open
  ask(omc, {{"op", "close_workspace"}});
  const json gone =
      json::parse(mo::handle(omc, json{{"id", 1}, {"op", "load_part"}, {"class", "Mine.Parts.Tank"}}.dump()));
  CHECK(gone["ok"] == false);
  fs::remove_all(dir);
}

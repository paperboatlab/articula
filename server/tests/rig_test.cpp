// A rig: a board's pins wired to a model. The parts Articula brings for one (server/modelica/PaperboatHardware), and the
// part it makes of an installed board's file (rig.cpp).
#include "../src/rig.hpp"
#include "support.hpp"

namespace {

// What a variable is at a time of the last simulation
double at(mo::Omc& omc, const std::string& variable, double time) {
  return std::stod(omc.call("val(" + variable + ", " + std::to_string(time) + ")"));
}

// A board's file as a toolkit brings it, with what Articula reads of it
constexpr std::string_view kBoard = R"(name = "Rover Mk2"
short = "Mk2"
volts = 3.3
bits = 12
amps = 0.008

[pins]
digital = ["D1", "D2"]
analog = ["IN1"]
pwm = ["D2"]

[picture]
size = [300, 200]
shapes = [{ rect = [0, 0, 300, 200], look = "board" }]
pins = [{ pin = "D1", at = [40, 8] }, { pin = "D2", text = "2", at = [60, 8] }, { pin = "IN1", at = [8, 60] },
        { pin = "GND", at = [200, 192] }, { pin = "3V3", at = [220, 192] }]
)";

// A Paperboat folder with a toolkit of two boards, the second without volts, bits and amps
struct Toolkits {
  fs::path home = fs::temp_directory_path() / "articula-rig-board-test";
  Toolkits() {
    fs::remove_all(home);
    const fs::path rover = home / "toolkits" / "rover";
    fs::create_directories(rover / "targets");
    std::ofstream(rover / "toolkit.toml") << "name = \"rover\"\n";
    std::ofstream(rover / "targets" / "mk2.toml") << kBoard;
    std::ofstream(rover / "targets" / "old-one.toml") << "name = \"Rover\"\n[pins]\ndigital = [\"D1\"]\n";
  }
  ~Toolkits() { fs::remove_all(home); }
};

}  // namespace

TEST_CASE("a board's file becomes its part, or says why not", "[rig]") {
  const Toolkits installed;
  // a second package: a board of the same name as the first's, one that the library's parts have the name of, and one
  // more
  const fs::path zed = installed.home / "toolkits" / "zed";
  fs::create_directories(zed / "targets");
  std::ofstream(zed / "toolkit.toml") << "name = \"zed\"\n";
  std::ofstream(zed / "targets" / "copy.toml") << kBoard;
  std::ofstream(zed / "targets" / "parts.toml") << "name = \"Parts\"\n";
  std::string uno(kBoard);
  uno.replace(uno.find("Rover Mk2"), 9, "Arduino Uno R3");
  uno.replace(uno.find("\"Mk2\""), 5, "\"Uno R3\"");
  std::ofstream(zed / "targets" / "uno-r3.toml") << uno;
  const mo::BoardLibrary boards = mo::board_library(installed.home / "toolkits");
  CHECK(boards.notes ==
        std::vector<std::string>{"No part for Rover (rover/old-one): its board file gives no volts, bits and amps",
                                 "No part for Rover Mk2 (zed/copy): rover/mk2 has the part RoverMk2 already",
                                 "No part for Parts (zed/parts): a board can't be called Parts"});
  std::map<std::string, std::string> files(boards.files.begin(), boards.files.end());
  REQUIRE(files.size() == 2);
  CHECK(files.contains("Parts.mo"));
  const std::string& library = files.at("package.mo");
  // each board is a class of the library itself, after its own name, whatever package brings it
  CHECK(library.find("model RoverMk2 \"Rover Mk2\"") != std::string::npos);
  CHECK(library.find("model ArduinoUnoR3 \"Arduino Uno R3\"") != std::string::npos);
  CHECK(library.find("model Rover \"") == std::string::npos);
  CHECK(library.find("defaultComponentName = \"uno\"") != std::string::npos);
  // D1 at (40, 8) of 300x200, the longer side made 200: (-73, 61)
  CHECK(library.find("PositivePin D1 annotation(Placement(transformation(extent = {{-76, 58}, {-70, 64}})))") !=
        std::string::npos);
  // the supply, where the picture prints 3V3
  CHECK(library.find("PositivePin V3_3 \"The board's supply\" annotation(Placement(transformation(extent = "
                     "{{44, -64}, {50, -58}})))") != std::string::npos);
  // its picture for the diagram, with the supply's pin under the connector's name
  REQUIRE(boards.pictures.size() == 2);
  CHECK(boards.pictures.contains("PaperboatHardware.ArduinoUnoR3"));
  const nlohmann::json& picture = boards.pictures.at("PaperboatHardware.RoverMk2");
  CHECK(picture.at("shapes").size() == 1);
  CHECK(picture.at("pins").back() == nlohmann::json{{"pin", "V3_3"}, {"text", "3V3"}, {"at", {220, 192}}});

  // a toolkit still being installed, and one without boards: nothing
  std::ofstream(installed.home / "toolkits" / "rover" / ".installing") << "";
  std::ofstream(zed / ".installing") << "";
  CHECK(mo::board_library(installed.home / "toolkits").files.empty());
  CHECK(mo::board_library(installed.home / "none").files.empty());
}

TEST_CASE("a model that names an installed board loads as omc starts, with its pins", "[rig]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  { mo::Omc(in_tmp()).call("getVersion()"); }  // paperboatd runs, with its own folder
  const Toolkits installed;
  const SetEnv home("PAPERBOAT_HOME", installed.home.string());
  std::ofstream(installed.home / "Wired.mo") << R"(model Wired
  PaperboatHardware.RoverMk2 board(pinD1(drive = 1));
  Modelica.Electrical.Analog.Basic.Resistor load(R = 100), sensor(R = 1000);
  Modelica.Electrical.Analog.Basic.Ground ground;
equation
  connect(board.D1, load.p);
  connect(load.n, board.GND);
  connect(board.V3_3, sensor.p);
  connect(sensor.n, board.GND);
  connect(board.GND, ground.p);
end Wired;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(" + mo::quote((installed.home / "Wired.mo").string()) + ")") == "true");
  const std::string run = omc.call("simulate(Wired, stopTime = 1)");
  INFO(run << omc.call("getErrorString()"));
  REQUIRE(run.find("The simulation finished successfully") != std::string::npos);
  // 3.3 V behind 0.1 x 3.3 V / 8 mA inside the pin
  CHECK(at(omc, "board.D1.v", 0.5) == Catch::Approx(3.3 * 100 / (100 + 0.1 * 3.3 / 0.008)));
  CHECK(at(omc, "board.V3_3.v", 0.5) == Catch::Approx(3.3));
  CHECK(at(omc, "board.D2.v", 0.5) == Catch::Approx(0.0).margin(1e-9));
  // a new one on a diagram is called after the board
  CHECK(op(omc, {{"op", "icon"}, {"class", "PaperboatHardware.RoverMk2"}})["result"]["named"] == "mk2");
}

TEST_CASE("a toolkit installed, updated or removed while omc runs: the boards' library follows", "[rig]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  { mo::Omc(in_tmp()).call("getVersion()"); }
  const Toolkits installed;
  const fs::path toolkits = installed.home / "toolkits", aside = installed.home / "aside",
                 mk2 = toolkits / "rover" / "targets" / "mk2.toml";
  fs::rename(toolkits, aside);
  const SetEnv home("PAPERBOAT_HOME", installed.home.string());
  std::ofstream(installed.home / "Wired.mo") << "model Wired\n  PaperboatHardware.RoverMk2 board;\nend Wired;\n";
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(" + mo::quote((installed.home / "Wired.mo").string()) + ")") == "true");
  const auto flat = [&] { return omc.call("instantiateModel(Wired)", std::chrono::minutes(2)); };
  CHECK_FALSE(omc.renew_boards());  // nothing new

  fs::rename(aside, toolkits);  // installed: a model that was open gets its part
  CHECK(omc.renew_boards());
  CHECK(flat().find("board.D2.v") != std::string::npos);
  CHECK_FALSE(omc.renew_boards());

  std::string newer(kBoard);  // a newer toolkit: a pin more
  newer.replace(newer.find("\"D2\"]"), 5, "\"D2\", \"D9\"]");
  newer.insert(newer.find("{ pin = \"GND\""), "{ pin = \"D9\", at = [80, 8] }, ");
  std::ofstream(mk2) << newer;
  CHECK(omc.renew_boards());
  CHECK(flat().find("board.D9.v") != std::string::npos);
  CHECK(flat().find("board.D2.v") != std::string::npos);

  fs::remove_all(toolkits / "rover");  // removed
  CHECK(omc.renew_boards());
  CHECK(omc.call("getClassNames()").find("PaperboatHardware") == std::string::npos);
  CHECK(omc.call("getClassNames()").find("Wired") != std::string::npos);  // the model stays as it was
}

TEST_CASE("a board's pin, and what is wired to pins", "[rig]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  const fs::path dir = fs::temp_directory_path() / "articula-rig-parts-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  fs::copy(fs::path(ARTICULA_MODELICA) / "PaperboatHardware", dir / "PaperboatHardware", fs::copy_options::recursive);
  std::ofstream(dir / "Bench.mo") << R"(model Bench
  PaperboatHardware.Parts.Pin driven(drive = 1), pulled(drive = -2), open_, one(drive = 0.6), back(drive = 0.6);
  PaperboatHardware.Parts.Pin below(drive = -0.2), button(drive = -2);
  // a button from a pin to ground, pressed from 1 s to 2 s
  Modelica.Electrical.Analog.Ideal.IdealClosingSwitch press(Goff = 1e-9);
  Modelica.Blocks.Sources.BooleanPulse finger(width = 25, period = 4, startTime = 1);
  PaperboatHardware.Parts.Pin switched(drive = if time < 1 then 0.5 elseif time < 2 then -1 else 1);
  Modelica.Electrical.Analog.Basic.Resistor load(R = 100), loadSwitched(R = 100), likePullUp(R = 35000);
  PaperboatHardware.Parts.Driver forth, reverse;  // each with one input that nothing is wired to
  PaperboatHardware.Parts.Encoder encoder;
  Modelica.Mechanics.Rotational.Sources.ConstantSpeed turning(w_fixed = 3);
  PaperboatHardware.Parts.Servo servo(angle = if time < 1 then -1 elseif time < 2 then 30 else -1);
  Modelica.Mechanics.Rotational.Components.Inertia arm(J = 0.001);
  PaperboatHardware.Parts.DistanceSensor sensor;
  Modelica.Mechanics.Translational.Sources.Speed push;
  Modelica.Blocks.Sources.Constant metresPerSecond(k = 0.2);
  Modelica.Electrical.Analog.Basic.Ground ground;
equation
  connect(driven.p, load.p);
  connect(below.n, ground.p);
  connect(button.n, ground.p);
  connect(button.p, press.p);
  connect(press.n, ground.p);
  connect(finger.y, press.control);
  connect(switched.p, loadSwitched.p);
  connect(pulled.p, likePullUp.p);
  connect(load.n, ground.p);
  connect(loadSwitched.n, ground.p);
  connect(likePullUp.n, ground.p);
  connect(one.p, forth.in1);
  connect(back.p, reverse.in2);
  connect(forth.GND, ground.p);
  connect(reverse.GND, ground.p);
  connect(driven.n, ground.p);
  connect(pulled.n, ground.p);
  connect(open_.n, ground.p);
  connect(switched.n, ground.p);
  connect(one.n, ground.p);
  connect(back.n, ground.p);
  connect(turning.flange, encoder.flange);
  connect(servo.flange, arm.flange_a);
  connect(push.flange, sensor.flange);
  connect(metresPerSecond.y, push.v_ref);
end Bench;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(" + mo::quote((dir / "PaperboatHardware" / "package.mo").string()) + ")") == "true");
  REQUIRE(omc.call("loadFile(" + mo::quote((dir / "Bench.mo").string()) + ")") == "true");
  const std::string run = omc.call("simulate(Bench, stopTime = 4, numberOfIntervals = 400)");
  INFO(run << omc.call("getErrorString()"));
  REQUIRE(run.find("The simulation finished successfully") != std::string::npos);

  // the pin: 25 Ω inside when driven (100 Ω holds it at 4 V), 35 kΩ to 5 V with its pull-up, nothing when open
  CHECK(at(omc, "driven.p.v", 0.5) == Catch::Approx(4.0));
  CHECK(at(omc, "pulled.p.v", 0.5) == Catch::Approx(2.5));
  CHECK(at(omc, "open_.p.v", 0.5) == Catch::Approx(0.0).margin(1e-9));
  CHECK(at(omc, "below.p.v", 0.5) == Catch::Approx(0.0).margin(1e-9));  // any drive below 0 but -2 is open
  CHECK(at(omc, "button.p.v", 0.5) == Catch::Approx(5.0).epsilon(0.001));
  CHECK(at(omc, "button.p.v", 1.5) == Catch::Approx(0.0).margin(0.01));
  CHECK(at(omc, "button.p.v", 2.5) == Catch::Approx(5.0).epsilon(0.001));
  CHECK(at(omc, "switched.p.v", 0.5) == Catch::Approx(2.0));
  CHECK(at(omc, "switched.p.v", 1.5) == Catch::Approx(0.0).margin(1e-9));
  CHECK(at(omc, "switched.p.v", 2.5) == Catch::Approx(4.0));
  // the driver: 12 V x the pin's share, either way round
  CHECK(at(omc, "forth.out1.v", 0.5) == Catch::Approx(7.2).epsilon(0.001));
  CHECK(at(omc, "forth.out2.v", 0.5) == Catch::Approx(0.0).margin(1e-9));
  CHECK(at(omc, "reverse.out1.v", 0.5) == Catch::Approx(0.0).margin(1e-9));
  CHECK(at(omc, "reverse.out2.v", 0.5) == Catch::Approx(7.2).epsilon(0.001));
  CHECK(at(omc, "encoder.speed", 0.5) == Catch::Approx(3.0));
  // the servo starts at 90°, goes to 30° and stays there when its pin goes open
  CHECK(at(omc, "arm.phi", 0.9) == Catch::Approx(std::numbers::pi / 2));
  CHECK(std::abs(at(omc, "arm.w", 1.05)) <= 10.5);
  CHECK(at(omc, "arm.phi", 1.9) == Catch::Approx(std::numbers::pi / 6));
  CHECK(at(omc, "arm.phi", 3.9) == Catch::Approx(std::numbers::pi / 6));
  CHECK(at(omc, "sensor.distance", 4.0) == Catch::Approx(0.8));
  fs::remove_all(dir);
}

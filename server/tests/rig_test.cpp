// A rig: a board's pins wired to a model. The parts Articula brings for one (server/modelica/PaperboatBoards).
#include "support.hpp"

namespace {

// What a variable is at a time of the last simulation
double at(mo::Omc& omc, const std::string& variable, double time) {
  return std::stod(omc.call("val(" + variable + ", " + std::to_string(time) + ")"));
}

}  // namespace

TEST_CASE("a board's pin, and what is wired to pins", "[rig]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  const fs::path dir = fs::temp_directory_path() / "articula-rig-parts-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  fs::copy(fs::path(ARTICULA_MODELICA) / "PaperboatBoards", dir / "PaperboatBoards", fs::copy_options::recursive);
  std::ofstream(dir / "Bench.mo") << R"(model Bench
  PaperboatBoards.Parts.Pin driven(drive = 1), pulled(drive = -2), open_, one(drive = 0.6), back(drive = 0.6);
  PaperboatBoards.Parts.Pin below(drive = -0.2), button(drive = -2);
  // a button from a pin to ground, pressed from 1 s to 2 s
  Modelica.Electrical.Analog.Ideal.IdealClosingSwitch press(Goff = 1e-9);
  Modelica.Blocks.Sources.BooleanPulse finger(width = 25, period = 4, startTime = 1);
  PaperboatBoards.Parts.Pin switched(drive = if time < 1 then 0.5 elseif time < 2 then -1 else 1);
  Modelica.Electrical.Analog.Basic.Resistor load(R = 100), loadSwitched(R = 100), likePullUp(R = 35000);
  PaperboatBoards.Parts.Driver forth, reverse;  // each with one input that nothing is wired to
  PaperboatBoards.Parts.Encoder encoder;
  Modelica.Mechanics.Rotational.Sources.ConstantSpeed turning(w_fixed = 3);
  PaperboatBoards.Parts.Servo servo(angle = if time < 1 then -1 elseif time < 2 then 30 else -1);
  Modelica.Mechanics.Rotational.Components.Inertia arm(J = 0.001);
  PaperboatBoards.Parts.DistanceSensor sensor;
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
  REQUIRE(omc.call("loadFile(" + mo::quote((dir / "PaperboatBoards" / "package.mo").string()) + ")") == "true");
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

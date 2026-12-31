// A model's ops over handle: icon, generate, simulate, check, the flat model, shapes, graphics.
#include "results_files.hpp"
#include "support.hpp"

#include <regex>

#include "../src/stops.hpp"
#include "../src/state.hpp"
#include "articula/posix.hpp"

TEST_CASE("icon, generate (dry, with progress) and simulate answer over handle", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Decay.mo";
  std::ofstream(file) << R"(model Decay
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Decay;
)";
  mo::Omc omc(in_tmp());
  std::vector<json> pushed;
  const mo::Session session{[&](const std::string& text) { pushed.push_back(json::parse(text)); }, file};

  const json opened = op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session);
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["model"] == "Decay");
  // the open says its steps for the splash: omc's session, (the MSL when not loaded yet,) the file
  REQUIRE(pushed.size() >= 2);
  CHECK(pushed.front()["id"] == 1);
  CHECK(pushed.front()["stage"] == "omc");
  CHECK(pushed.back()["stage"] == "file");
  pushed.clear();

  const json icon =
      op(omc, {{"id", 2}, {"op", "icon"}, {"class", "Modelica.Electrical.Analog.Basic.Resistor"}}, session);
  REQUIRE(icon["ok"] == true);
  CHECK(icon["result"]["icon"]["ports"].size() == 3);  // p, n and the conditional heatPort
  CHECK(icon["result"]["connectors"].contains("Modelica.Electrical.Analog.Interfaces.PositivePin"));
  CHECK(op(omc, {{"id", 3}, {"op", "icon"}, {"class", "Modelica.Electrical.Analog.Basic.Resistor"}}, session) ==
        json{{"id", 3}, {"ok", true}, {"result", icon["result"]}});  // the cached answer is the same
  // and kept on disk for the next launch (#97)
  if (const char* home = std::getenv("PAPERBOAT_HOME")) {
    bool kept = false;  // in its MSL's and build's file
    for (const auto& e : fs::directory_iterator(fs::path(home) / "cache" / "articula"))
      kept = kept ||
             (e.path().filename().string().starts_with("icons-4.") &&
              read_text(e.path()).find(R"("class":"Modelica.Electrical.Analog.Basic.Resistor")") != std::string::npos);
    CHECK(kept);
  }

  const json dry =
      op(omc, {{"id", 4}, {"op", "generate"}, {"source", file.string()}, {"model", "Decay"}, {"dry", true}}, session);
  INFO(dry.dump());
  REQUIRE(dry["ok"] == true);
  CHECK(dry["result"]["path"] == "ode");
  CHECK(dry["result"]["files"].contains("domain/model.cpp"));
  CHECK_FALSE(fs::exists("decay-cpp"));
  CHECK_FALSE(fs::exists(dir / "decay-cpp"));
  REQUIRE_FALSE(pushed.empty());
  CHECK(pushed.front()["op"] == "progress");
  CHECK(pushed.front()["id"] == 4);
  CHECK(pushed.back()["stage"] == "generate");
  CHECK(pushed.back()["fraction"] == 1);

  const json sim =
      op(omc, {{"id", 5}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"vars", {"x"}}}, session);
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  const auto& t = sim["result"]["t"];
  const auto& x = sim["result"]["series"]["x"];
  REQUIRE(t.size() == x.size());
  CHECK(t.size() > 100);
  CHECK(x.front().get<double>() == Catch::Approx(1.0));
  CHECK(x.back().get<double>() == Catch::Approx(std::exp(-2.0)).epsilon(0.01));  // x' = -2x
  CHECK(sim["result"]["series"].size() == 1);
  CHECK(sim["result"]["rebuilt"] == true);

  // Re-simulate (#109): the built executable again with -override, no compile; the model's k stays 2
  const json again = op(omc,
                        {{"id", 51},
                         {"op", "simulate"},
                         {"model", "Decay"},
                         {"stop", 1.0},
                         {"vars", {"x"}},
                         {"rerun", true},
                         {"overrides", {{"k", 1.0}}}},
                        session);
  INFO(again.dump());
  REQUIRE(again["ok"] == true);
  CHECK(again["result"]["rebuilt"] == false);
  CHECK(again["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-1.0)).epsilon(0.01));
  CHECK(mo::parse_value(
            op(omc, {{"id", 52}, {"op", "omc"}, {"expr", "getParameterValue(Decay, \"k\")"}}, session)["result"]
                .get<std::string>())
            .atom == "2");
  // the stop time (start, intervals, tolerance) can't be overridden at run time (#130): a rerun with another one builds again
  const json longer =
      op(omc, {{"id", 58}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 2.0}, {"vars", {"x"}}, {"rerun", true}},
         session);
  INFO(longer.dump());
  REQUIRE(longer["ok"] == true);
  CHECK(longer["result"]["rebuilt"] == true);
  CHECK(longer["result"]["t"].back().get<double>() == Catch::Approx(2.0));
  CHECK(longer["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-4.0)).epsilon(0.02));
  const json again2 =
      op(omc, {{"id", 59}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 2.0}, {"vars", {"x"}}, {"rerun", true}},
         session);
  CHECK(again2["result"]["rebuilt"] == false);  // the same setup: the build again
  CHECK(again2["result"]["t"].back().get<double>() == Catch::Approx(2.0));
  const std::string version = again["result"]["kept"]["version"];
  CHECK(longer["result"]["kept"]["version"] == version);  // built again, of the same model
  CHECK(again2["result"]["kept"]["version"] == version);
  // an equation edited since the build (#109's review): not fresh, and a rerun builds again, never the old executable
  CHECK(op(omc, {{"id", 60}, {"op", "build_fresh"}, {"model", "Decay"}}, session)["result"]["fresh"] == true);
  REQUIRE(omc.call(R"(loadString("model Decay
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x / 10;
end Decay;"))") == "true");
  CHECK(op(omc, {{"id", 61}, {"op", "build_fresh"}, {"model", "Decay"}}, session)["result"]["fresh"] == false);
  const json edited = op(omc,
                         {{"id", 62},
                          {"op", "simulate"},
                          {"model", "Decay"},
                          {"stop", 1.0},
                          {"vars", {"x"}},
                          {"rerun", true},
                          {"overrides", {{"k", 1.0}}}},
                         session);
  INFO(edited.dump());
  REQUIRE(edited["ok"] == true);
  CHECK(edited["result"]["rebuilt"] == true);
  CHECK(edited["result"]["kept"]["version"] != version);
  CHECK(edited["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-0.1)).epsilon(0.01));
  CHECK(op(omc, {{"id", 63}, {"op", "build_fresh"}, {"model", "Decay"}}, session)["result"]["fresh"] == true);
  REQUIRE(omc.call(R"(loadString("model Decay
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
  annotation(Diagram(graphics = {Text(extent = {{0, 0}, {10, 10}}, textString = \"moved\")}));
end Decay;"))") == "true");
  CHECK(op(omc, {{"id", 64}, {"op", "build_fresh"}, {"model", "Nope"}}, session)["result"]["fresh"] == false);
  // a rebuild takes the overrides too; a bad name or value is refused before omc
  const json built = op(
      omc,
      {{"id", 53}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"vars", {"x"}}, {"overrides", {{"k", 3.0}}}},
      session);
  REQUIRE(built["ok"] == true);
  CHECK(built["result"]["rebuilt"] == true);
  CHECK(built["result"]["kept"]["version"] ==
        version);  // the equation is back, and the drawing is no part of the model
  CHECK(built["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-3.0)).epsilon(0.02));
  CHECK(op(omc, {{"id", 54}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"overrides", {{"k;rm", 1.0}}}},
           session)["error"]
            .get<std::string>()
            .find("not a parameter name") != std::string::npos);
  CHECK(op(omc, {{"id", 55}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"overrides", {{"k", "x"}}}},
           session)["error"]
            .get<std::string>()
            .find("needs a number") != std::string::npos);

  // A run that builds but stops (#124): no raw log thrown, a failure that says when, why and where, and what it wrote
  std::ofstream(dir / "Tank.mo") << R"(model Tank
  parameter Real q = 1;
  parameter Real hmax = 0.6 "The rim";
  Real h(start = 0, fixed = true);
equation
  der(h) = q;
  assert(h < hmax, "the tank overflowed: h went past hmax");
end Tank;
)";
  REQUIRE(op(omc, {{"id", 70}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote((dir / "Tank.mo").string()) + ")"}},
             session)["ok"] == true);
  const json tank = op(omc, {{"id", 71}, {"op", "simulate"}, {"model", "Tank"}, {"stop", 1.0}}, session);
  INFO(tank.dump());
  REQUIRE(tank["ok"] == true);
  const json& stop = tank["result"]["failure"];
  CHECK(stop["kind"] == "assert");
  CHECK(stop["time"].get<double>() == Catch::Approx(0.6));
  CHECK(stop["text"] == "the tank overflowed: h went past hmax");
  CHECK(stop["condition"] == "h < hmax");
  CHECK(stop["line"] == 7);
  CHECK(stop["column"] == 3);
  CHECK(stop["file"].get<std::string>().ends_with("Tank.mo"));
  CHECK(stop["log"].get<std::string>().find("LOG_ASSERT") != std::string::npos);
  REQUIRE_FALSE(tank["result"]["series"]["h"].empty());  // the partial result, up to the stop
  CHECK(tank["result"]["t"].back().get<double>() == Catch::Approx(0.6).margin(0.01));
  // the same through Re-simulate: a lower rim stops it sooner; a higher one runs to the end
  const json lower = op(omc,
                        {{"id", 72},
                         {"op", "simulate"},
                         {"model", "Tank"},
                         {"stop", 1.0},
                         {"rerun", true},
                         {"overrides", {{"hmax", 0.3}}}},
                        session);
  INFO(lower.dump());
  REQUIRE(lower["ok"] == true);
  CHECK(lower["result"]["rebuilt"] == false);
  CHECK(lower["result"]["failure"]["time"].get<double>() == Catch::Approx(0.3));
  CHECK(lower["result"]["failure"]["file"] ==
        (dir / "Tank.mo").string());  // the host's path, not the container's (#126 review)
  const json higher = op(omc,
                         {{"id", 73},
                          {"op", "simulate"},
                          {"model", "Tank"},
                          {"stop", 1.0},
                          {"rerun", true},
                          {"overrides", {{"hmax", 2.0}}}},
                         session);
  REQUIRE(higher["ok"] == true);
  CHECK_FALSE(higher["result"].contains("failure"));
  CHECK(higher["result"]["t"].back().get<double>() == Catch::Approx(1.0));

  // an assert at initialization (#126 review): a parameter's check in the user's model, and one in the MSL (a Limiter's); loaded after the reruns above, as a new class makes their build stale
  std::ofstream(dir / "Checks.mo") << R"(model InitAssert
  parameter Real hmax = -1;
  Real h(start = 0, fixed = true);
equation
  der(h) = 1;
  assert(hmax > 0, "the rim must be above 0");
end InitAssert;
model Lim
  Modelica.Blocks.Nonlinear.Limiter limiter(uMax = 1, uMin = 2);
  Modelica.Blocks.Sources.Sine sine;
equation
  connect(sine.y, limiter.u);
end Lim;
)";
  REQUIRE(op(omc, {{"id", 74}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote((dir / "Checks.mo").string()) + ")"}},
             session)["ok"] == true);
  const json init = op(omc, {{"id", 75}, {"op", "simulate"}, {"model", "InitAssert"}, {"stop", 1.0}}, session);
  INFO(init.dump());
  REQUIRE(init["ok"] == true);
  CHECK(init["result"]["failure"]["kind"] == "init");
  CHECK(init["result"]["failure"]["text"] == "the rim must be above 0");
  CHECK(init["result"]["failure"]["condition"] == "hmax > 0.0");
  CHECK(init["result"]["failure"]["line"] == 6);
  CHECK(init["result"]["failure"]["file"].get<std::string>().ends_with("Checks.mo"));
  const json lim = op(omc, {{"id", 76}, {"op", "simulate"}, {"model", "Lim"}, {"stop", 1.0}}, session);
  INFO(lim.dump());
  REQUIRE(lim["ok"] == true);
  CHECK(lim["result"]["failure"]["kind"] == "init");
  CHECK(lim["result"]["failure"]["text"].get<std::string>().starts_with("Limiter: Limits must be consistent"));
  CHECK(lim["result"]["failure"]["file"].get<std::string>().ends_with("Blocks/Nonlinear.mo"));
  CHECK(lim["result"]["failure"]["readonly"] == true);

  // Simulation setup (#111): a csv result with the user's filter, the run's flags; a word that isn't a flag is refused
  const json setup = op(omc,
                        {{"id", 56},
                         {"op", "simulate"},
                         {"model", "Decay"},
                         {"stop", 1.0},
                         {"format", "csv"},
                         {"filter", "x"},
                         {"protected", true},
                         {"equidistant", false},
                         {"iim", "symbolic"},
                         {"lv", {"LOG_STATS"}},
                         {"flags", "-noEventEmit"}},
                        session);
  INFO(setup.dump());
  REQUIRE(setup["ok"] == true);
  CHECK(setup["result"]["names"] == json::array({"x"}));
  CHECK(setup["result"]["series"]["x"].back().get<double>() == Catch::Approx(std::exp(-2.0)).epsilon(0.01));
  for (const auto& [bad, why] :
       std::vector<std::pair<json, std::string>>{{{{"flags", "-lv=LOG_STATS;rm"}}, "not a simulation flag"},
                                                 {{{"flags", "-r=/etc/x"}}, "the setup's own"},
                                                 {{{"lv", {"LOG_STATS,rm"}}}, "not a log stream"},
                                                 {{{"iim", "x"}}, "symbolic or none"},
                                                 {{{"format", "plt"}}, "mat or csv"}}) {
    json in = {{"id", 57}, {"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}};
    in.update(bad);
    CHECK(op(omc, in, session)["error"].get<std::string>().find(why) != std::string::npos);
  }

  // A top-level input is driven by its stimulus (0 unless given); names stay the model's own.
  std::ofstream(dir / "Lag.mo") << R"(model Lag
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real x(start = 0, fixed = true);
equation
  der(x) = u - x;
  y = x;
end Lag;
)";
  REQUIRE(op(omc, {{"id", 6}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote((dir / "Lag.mo").string()) + ")"}},
             session)["ok"] == true);
  const json lag = op(omc,
                      {{"id", 7},
                       {"op", "simulate"},
                       {"model", "Lag"},
                       {"stop", 2.0},
                       {"vars", {"u", "y"}},
                       {"inputs", {{"u", {{"kind", "step"}, {"k", 3.0}, {"t0", 1.0}}}}}},
                      session);
  INFO(lag.dump());
  REQUIRE(lag["ok"] == true);
  const auto& u = lag["result"]["series"]["u"];
  REQUIRE_FALSE(u.empty());
  CHECK(u.front().get<double>() == 0.0);
  CHECK(u.back().get<double>() == Catch::Approx(3.0));
  CHECK(lag["result"]["series"]["y"].back().get<double>() == Catch::Approx(3.0 * (1 - std::exp(-1.0))).epsilon(0.01));
  CHECK(op(omc, {{"id", 8}, {"op", "omc"}, {"expr", "getClassNames()"}}, session)["result"].get<std::string>().find(
            "ArticulaSimHarness") == std::string::npos);  // the harness is gone
  CHECK(op(omc,
           {{"id", 9}, {"op", "simulate"}, {"model", "Lag"}, {"stop", 1.0}, {"inputs", {{"u", {{"kind", "noise"}}}}}},
           session)["error"]
            .get<std::string>()
            .find("constant, step, ramp or sine") != std::string::npos);

  // Generate builds what is on screen: an unsaved edit is exported and survives, the file is not reloaded.
  REQUIRE(op(omc, {{"id", 10}, {"op", "omc"}, {"expr", "setParameterValue(Decay, k, 5)"}}, session)["ok"] == true);
  const json live =
      op(omc, {{"id", 11}, {"op", "generate"}, {"source", file.string()}, {"model", "Decay"}, {"dry", true}}, session);
  INFO(live.dump());
  REQUIRE(live["ok"] == true);
  CHECK(live["result"]["files"]["modelica/Decay.mo"].get<std::string>().find("k = 5") != std::string::npos);
  CHECK(op(omc, {{"id", 12}, {"op", "omc"}, {"expr", "list(Decay)"}}, session)["result"].get<std::string>().find(
            "k = 5") != std::string::npos);

  fs::remove_all(dir);
}

TEST_CASE("the icon of a class whose part others look for by its name says that name (#643)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-inner-" + std::to_string(getpid()));
  fs::create_directories(dir);
  const fs::path file = dir / "Lab.mo";
  std::ofstream(file) << R"(package Lab
  model Sky annotation(defaultComponentName = "sky", defaultComponentPrefixes = "inner"); end Sky;
  model Valve annotation(defaultComponentName = "valve"); end Valve;
end Lab;
)";
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto inner = [&](const char* cls) {
    const json said = op(omc, {{"id", 2}, {"op", "icon"}, {"class", cls}}, session);
    INFO(said.dump().substr(0, 400));
    REQUIRE(said["ok"] == true);
    return said["result"].value("inner", "none");
  };
  CHECK(inner("Lab.Sky") == "sky");
  CHECK(inner("Lab.Valve") == "none");
  CHECK(inner("Modelica.Mechanics.MultiBody.World") == "world");
  CHECK(inner("Modelica.Fluid.System") == "system");
  CHECK(inner("Modelica.StateGraph.StateGraphRoot") == "stateGraphRoot");
  CHECK(inner("Modelica.Blocks.Noise.GlobalSeed") == "globalSeed");
  CHECK(inner("Modelica.Electrical.Analog.Basic.Resistor") == "none");
  fs::remove_all(dir);
}

TEST_CASE("the parts of a package: a model with a class inside of it is one, a package isn't (#640)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-parts-" + std::to_string(getpid()));
  fs::create_directories(dir);
  const fs::path file = dir / "Lab.mo";
  std::ofstream(file) << R"(package Lab
  model World
    function pull end pull;
    model Arrow end Arrow;
  end World;
  package Rigs
    model Swing end Swing;
  end Rigs;
end Lab;
)";
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  const auto parts = [&](json of) {
    of.update({{"id", 1}, {"op", "parts"}});
    const json said = op(omc, of, session);
    INFO(said.dump().substr(0, 400));
    REQUIRE(said["ok"] == true);
    return said["result"]["names"];
  };
  // the library isn't read for a question that doesn't ask for it
  CHECK(parts({{"package", "Modelica"}}) == json::array());
  const json msl = parts({{"package", "Modelica"}, {"load", true}});
  const auto found = [&](const char* name) { return std::ranges::find(msl, json(name)) != msl.end(); };
  for (const char* part : {"Modelica.Mechanics.MultiBody.World", "Modelica.Fluid.Pipes.DynamicPipe",
                           "Modelica.Mechanics.Translational.Components.MassWithStopAndFriction",
                           "Modelica.Electrical.Analog.Basic.Resistor"}) {
    INFO(part);
    CHECK(found(part));
  }
  for (const char* none :
       {"Modelica", "Modelica.Mechanics.MultiBody", "Modelica.Fluid.Pipes.DynamicPipe.HeatTransfer"}) {
    INFO(none);
    CHECK_FALSE(found(none));
  }
  CHECK(parts({{"package", "Modelica"}}) == msl);

  REQUIRE(op(omc, {{"id", 2}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  CHECK(parts({{"package", "Lab"}}) == json{"Lab.World", "Lab.Rigs.Swing"});
  CHECK(op(omc, {{"id", 3}, {"op", "parts"}, {"package", "Lab)"}}, session)["msg"] == "articula.msg.bad-request");
  fs::remove_all(dir);
}

TEST_CASE("opening a class inside a package loads the package chain", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-package-open";
  fs::remove_all(dir);
  fs::create_directories(dir / "Pkg" / "Sub");
  std::ofstream(dir / "Pkg" / "package.mo") << "package Pkg\nend Pkg;\n";
  std::ofstream(dir / "Pkg" / "package.order") << "Sub\n";
  std::ofstream(dir / "Pkg" / "Sub" / "package.mo") << "within Pkg;\npackage Sub\nend Sub;\n";
  std::ofstream(dir / "Pkg" / "Sub" / "package.order") << "B\n";
  std::ofstream(dir / "Pkg" / "Sub" / "B.mo")
      << "within Pkg.Sub;\nmodel B\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend B;\n";

  mo::Omc omc(in_tmp());
  const json opened = op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Pkg" / "Sub" / "B.mo").string()}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["model"] == "Pkg.Sub.B");

  fs::remove_all(dir);
}

TEST_CASE("a class in another file of the folder is found, and only what is named is read", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path top = fs::temp_directory_path() / "articula-named", dir = top / "Plant";
  fs::remove_all(top);
  fs::create_directories(dir / "parts");
  const auto put = [](const fs::path& file, const std::string& text) { std::ofstream(file) << text; };
  put(dir / "Filling.mo",
      "model Filling // Other fills nothing\n  Tank tank(area = 2);\n  Real Broken = 1, Away = 2, Twice = "
      "3;\nequation\n"
      "  tank.inflow = Broken + Away + Twice;\nend Filling;\n");
  put(dir / "Tank.mo",
      "model Tank\n  parameter Real area = 1;\n  Flow inflow;\n  Level level(start = 0, fixed = true);\nequation\n"
      "  area*der(level) = inflow;\nend Tank;\n");
  put(dir / "Units.mo", "type Level = Real(unit = \"m\");\ntype Flow = Real(unit = \"m3/s\");\n");  // of another name
  put(dir / "Other.mo", "model Other\nend Other;\n");
  put(dir / "Broken.mo", "model Broken\n  Real x\nend Broken;\n");
  put(top / "Away.mo", "model Away\nend Away;\n");
  fs::create_symlink(top / "Away.mo", dir / "Away.mo");
  put(dir / "parts" / "Twice.mo", "model Twice\nend Twice;\n");
  put(dir / "parts" / "Again.mo", "model Twice\nend Twice;\n");

  mo::Omc omc(in_tmp());
  // The open folder is the server's, so a test before may have left one. Where that holds `dir`, opening a file there
  // keeps it, and all of it is searched, whatever `Pump.mo` lies in it.
  REQUIRE(op(omc, {{"op", "close_workspace"}})["ok"] == true);
  const auto open = [&](const char* file) {
    const json r = op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / file).string()}});
    INFO(r.dump());
    REQUIRE(r["ok"] == true);
  };
  const auto check = [&](const char* model) {
    return op(omc, {{"id", 2}, {"op", "check_model"}, {"model", model}})["result"];
  };
  const auto classes = [&] {
    std::set<std::string> out;
    for (const auto& c : mo::parse_value(omc.call("getClassNames()")).items) out.insert(c.atom);
    return out;
  };
  open("Filling.mo");
  const std::set<std::string> held = classes();
  CHECK(held.contains("Tank"));
  CHECK(held.contains("Level"));  // which Tank names
  for (const char* none : {"Other", "Broken", "Away", "Twice"}) CHECK_FALSE(held.contains(none));
  json said = check("Filling");
  INFO(said.dump());
  CHECK(said["messages"].empty());
  CHECK(said["equations"] == said["unknowns"]);
  CHECK(said["equations"] > 0);

  // what a window changed of it and didn't save goes before the file
  REQUIRE(op(omc, {{"id", 3}, {"op", "omc"}, {"expr", "setParameterValue(Tank, area, 5)"}})["ok"] == true);
  open("Filling.mo");
  check("Filling");
  CHECK(omc.call("getParameterValue(Tank, \"area\")") == "\"5\"");

  // a file that comes into the folder later, as another program writes it
  put(dir / "Rig.mo", "model Rig\n  Pump pump;\nend Rig;\n");
  open("Rig.mo");
  said = check("Rig");
  INFO(said.dump());
  REQUIRE_FALSE(said["messages"].empty());
  put(dir / "Pump.mo", "model Pump\n  Real speed = 1;\nend Pump;\n");
  said = check("Rig");
  INFO(said.dump());
  CHECK(said["messages"].empty());
  CHECK(said["equations"] == 1);
  fs::remove_all(top);
}

// Another program's file in a package that omc has read: the package's name is known by then, so nothing looks for it.
TEST_CASE("a class that comes into a package after it was read is found", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path top = fs::temp_directory_path() / "articula-newcomer", dir = top / "Lab";
  fs::remove_all(top);
  fs::create_directories(dir / "Parts");
  const auto put = [](const fs::path& file, const std::string& text) { std::ofstream(file) << text; };
  put(dir / "package.mo", "package Lab\nend Lab;\n");
  put(dir / "package.order", "Robot\nMotor\nParts\n");
  put(dir / "Robot.mo", "within Lab;\nmodel Robot\n  extends Arm;\n  Parts.Gear gear;\nend Robot;\n");
  put(dir / "Rig.mo", "within Lab;\nmodel Rig\n  Tools.Hand hand;\nend Rig;\n");
  put(dir / "Motor.mo", "within Lab;\nmodel Motor\n  parameter Real k = 1;\nend Motor;\n");
  put(dir / "Parts" / "package.mo", "within Lab;\npackage Parts\nend Parts;\n");

  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "close_workspace"}})["ok"] == true);  // one that a test before left
  const auto check = [&](const char* model) {
    return op(omc, {{"id", 2}, {"op", "check_model"}, {"model", model}})["result"]["messages"];
  };
  const json opened = op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Robot.mo").string()}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(check("Lab.Robot").dump().find("Base class Arm not found") != std::string::npos);
  // what a window changed and didn't save stays
  REQUIRE(op(omc, {{"id", 3}, {"op", "omc"}, {"expr", "setParameterValue(Lab.Motor, k, 5)"}})["ok"] == true);
  const auto motor = [&] { return omc.call("getParameterValue(Lab.Motor, \"k\")"); };

  put(dir / "Arm.mo", "within Lab;\nmodel Arm\n  Real x = 1;\nend Arm;\n");
  put(dir / "Motor copy.mo", "within Lab;\nmodel Motor\n  parameter Real k = 7;\nend Motor;\n");  // somebody's own
  put(dir / "Parts" / "Gear.mo", "within Lab.Parts;\nmodel Gear\n  Real n = 2;\nend Gear;\n");
  json said = check("Lab.Robot");
  INFO(said.dump());
  CHECK(said.empty());
  CHECK(motor() == "\"5\"");

  // a package of its own comes in with all of Lab, so once nothing there is unsaved
  fs::remove(dir / "Motor copy.mo");  // omc reads no package with a file of another name than its class
  fs::create_directories(dir / "Tools");
  put(dir / "Tools" / "package.mo", "within Lab;\npackage Tools\nend Tools;\n");
  put(dir / "Tools" / "Hand.mo", "within Lab.Tools;\nmodel Hand\n  Real y = 3;\nend Hand;\n");
  CHECK_FALSE(check("Lab.Rig").empty());
  CHECK(motor() == "\"5\"");
  REQUIRE(op(omc, {{"id", 4}, {"op", "save"}, {"model", "Lab.Motor"}, {"file", (dir / "Motor.mo").string()}})["ok"] ==
          true);
  said = check("Lab.Rig");
  INFO(said.dump());
  CHECK(said.empty());
  CHECK(motor() == "\"5\"");
  fs::remove_all(top);
}

TEST_CASE("check_model, messages and the flat model answer over handle", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-messages";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path good = dir / "Good.mo";
  std::ofstream(good) << R"(model Good
  parameter Real k = 2;
  Real x(start = 1, fixed = true);
equation
  der(x) = -k * x;
end Good;
)";
  const fs::path bad = dir / "Bad.mo";
  std::ofstream(bad) << R"(model Bad
  Real x;
equation
  x = "not a Real";
end Bad;
)";

  mo::Omc omc(in_tmp());
  std::vector<mo::OmcMessage> logged;
  omc.on_log([&](const mo::OmcMessage& message) { logged.push_back(message); });
  const mo::Session session{nullptr, good};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", good.string()}}, session)["ok"] == true);

  logged.clear();
  const json checked = op(omc, {{"id", 2}, {"op", "check_model"}, {"model", "Good"}});
  INFO(checked.dump());
  REQUIRE(checked["ok"] == true);
  CHECK(checked["result"]["equations"] == 1);
  CHECK(checked["result"]["unknowns"] == 1);
  CHECK(checked["result"]["messages"].empty());

  const json flat = op(omc, {{"id", 3}, {"op", "instantiate_model"}, {"model", "Good"}});
  INFO(flat.dump());
  REQUIRE(flat["ok"] == true);
  CHECK(flat["result"]["text"].get<std::string>().find("class Good") != std::string::npos);
  CHECK(flat["result"]["text"].get<std::string>().find("der(x)") != std::string::npos);

  // A model omc rejects still answers, with its message in the result and on the log.
  REQUIRE(op(omc, {{"id", 4}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote(bad.string()) + ")"}})["ok"] == true);
  logged.clear();
  const json broken = op(omc, {{"id", 5}, {"op", "check_model"}, {"model", "Bad"}});
  INFO(broken.dump());
  REQUIRE(broken["ok"] == true);
  CHECK(broken["result"]["equations"] == 0);
  REQUIRE_FALSE(broken["result"]["messages"].empty());
  CHECK(broken["result"]["messages"][0]["level"] == "error");
  CHECK(broken["result"]["messages"][0]["file"].get<std::string>().find("Bad.mo") != std::string::npos);
  CHECK(broken["result"]["messages"][0]["line"] == 4);
  REQUIRE_FALSE(logged.empty());
  CHECK(logged.front().level == "error");
  CHECK(logged.front().file.find("Bad.mo") != std::string::npos);

  // The client's read is the messages the last operation left, and it clears them.
  const json again = op(omc, {{"id", 6}, {"op", "omc"}, {"expr", "getErrorString()"}});
  CHECK(again["result"].get<std::string>().find("Bad.mo") != std::string::npos);
  CHECK(op(omc, {{"id", 7}, {"op", "omc"}, {"expr", "getErrorString()"}})["result"] == "");

  fs::remove_all(dir);
}

// omc's reason for a refusal is read by a second call. Another request that came in between read it instead, so that the
// check answered with none, or a later one with another's.
TEST_CASE("each check says its own reason while other requests go on beside it", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-squero-reasons";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // each of the two lacks a variable of its own
  for (const auto& [model, lacks] : {std::pair{"One", "yy"}, std::pair{"Two", "zz"}}) {
    const fs::path file = dir / (std::string(model) + ".mo");
    std::ofstream(file) << "model " << model << "\n  Real x;\nequation\n  x = " << lacks << ";\nend " << model << ";\n";
    REQUIRE(op(omc, {{"id", 1}, {"op", "omc"}, {"expr", "loadFile(" + mo::quote(file.string()) + ")"}})["ok"] == true);
  }

  // an answer's errors, where they aren't its own
  std::mutex mutex;
  std::vector<std::string> wrong;
  const auto ask = [&](const json& request, const std::string& own, const std::string& others) {
    const json answer = op(omc, request);
    std::string said;
    for (const json& message : answer["result"]["messages"])
      if (message["level"] == "error") said += message["text"].get<std::string>() + "\n";
    if (said.find(own) != std::string::npos && said.find(others) == std::string::npos) return;
    const std::lock_guard lock(mutex);
    wrong.push_back(request["op"].get<std::string>() + " of " + request.value("model", "a text") + ": " + said);
  };
  const json unparsed{{"id", 4}, {"op", "parse_text"}, {"text", "model Three Real w = ; end Three;"}};
  {
    std::jthread lookups([&](const std::stop_token& stop) {  // a request that ends reads what omc has said
      while (!stop.stop_requested()) op(omc, {{"id", 2}, {"op", "omc"}, {"expr", "getClassNames()"}});
    });
    std::jthread second([&](const std::stop_token& stop) {
      while (!stop.stop_requested()) {
        ask({{"id", 3}, {"op", "check_model"}, {"model", "Two"}}, "Variable zz not found", "yy");
        ask(unparsed, "near token", "not found");
      }
    });
    for (int round = 0; round < 40; ++round) {
      ask({{"id", 5}, {"op", "check_model"}, {"model", "One"}}, "Variable yy not found", "zz");
      ask({{"id", 6}, {"op", "instantiate_model"}, {"model", "One"}}, "Variable yy not found", "zz");
    }
  }
  INFO(wrong.size() << " answers without their own reason, the first: " << (wrong.empty() ? "" : wrong.front()));
  CHECK(wrong.empty());

  fs::remove_all(dir);
}

TEST_CASE("visual_shapes reads omc's _visual.xml", "[articula]") {
  const std::string xml = R"(<visualization>
  <shape>
      <ident>body.shape</ident>
      <type>box</type>
      <T><exp>1.0</exp><exp>0.0</exp><exp>0.0</exp><exp>0.0</exp><exp>1.0</exp><exp>0.0</exp><exp>0.0</exp><exp>0.0</exp><cref>body.R.T[3,3]</cref></T>
      <r><cref>body.r[1]</cref><exp>0.0</exp><exp>-1.5</exp></r>
      <r_shape><exp>0.0</exp><exp>0.0</exp><exp>0.0</exp></r_shape>
      <lengthDir><exp>1.0</exp><exp>0.0</exp><exp>0.0</exp></lengthDir>
      <widthDir><exp>0.0</exp><exp>1.0</exp><exp>0.0</exp></widthDir>
      <length><cref>body.length</cref></length>
      <width><exp>0.1</exp></width>
      <height><exp>0.1</exp></height>
      <extra><exp>0.0</exp></extra>
      <color><exp>255.0</exp><exp>0.0</exp><exp>0.0</exp></color>
  </shape>
</visualization>)";
  // a variable resolves to its series name, a parameter to its value
  const json shapes =
      articula::visual_shapes(xml, [](const std::string& c) { return c == "body.length" ? json(0.5) : json(c); });
  REQUIRE(shapes.size() == 1);
  CHECK(shapes[0]["ident"] == "body.shape");
  CHECK(shapes[0]["type"] == "box");
  CHECK(shapes[0]["T"].size() == 9);
  CHECK(shapes[0]["T"][8] == "body.R.T[3,3]");
  CHECK(shapes[0]["r"] == json({"body.r[1]", 0.0, -1.5}));
  CHECK(shapes[0]["length"] == 0.5);
  CHECK(shapes[0]["color"][0] == 255.0);
}
#ifndef _WIN32

TEST_CASE("a run says what omc said as it translated: a start value it assumed (articula#153)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-run-said-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Free.mo";
  std::ofstream(file) << "model Free\n  Real x;\nequation\n  der(x) = -x;\nend Free;\n";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json sim = op(omc, {{"op", "simulate"}, {"model", "Free"}, {"stop", 1.0}});
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  bool warned = false;
  for (const auto& m : sim["result"].value("messages", json::array()))
    warned = warned ||
             (m["level"] == "warning" && m["text"].get<std::string>().find("initial conditions") != std::string::npos);
  CHECK(warned);
  // the same build again (Re-simulate) translates nothing: it says nothing
  CHECK_FALSE(
      op(omc, {{"op", "simulate"}, {"model", "Free"}, {"stop", 1.0}, {"rerun", true}})["result"].contains("messages"));
  fs::remove_all(dir);
}

// A run that is refused at its start (here for a flag) leaves an empty file, or none: nothing of the run before is given
// as its own, and what omc says of such a file is no fault of the model.
TEST_CASE("a run that stops before it writes anything gives no curves, the ones of the run before least of all",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-run-own-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Free.mo";
  std::ofstream(file) << "model Free\n  parameter Real k = 1;\n  Real x;\nequation\n  der(x) = -k*x;\nend Free;\n";
  mo::Omc omc(in_tmp());
  std::vector<std::string> console;
  omc.on_log([&](const mo::OmcMessage& m) { console.push_back(m.text); });
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json good{{"op", "simulate"}, {"model", "Free"}, {"stop", 1.0}, {"method", "gbode"}};  // which reads -gbm
  for (const bool rerun : {false, true})
    for (const char* flags : {"-gbm=nothing", "-nosuch=1"}) {
      INFO(flags << (rerun ? ", what is built" : ""));
      REQUIRE(op(omc, good)["result"]["t"].size() > 1);
      console.clear();
      json asked = good;
      asked.update({{"rerun", rerun}, {"flags", flags}});
      const json refused = op(omc, asked);
      INFO(refused.dump());
      REQUIRE(refused["ok"] == true);
      const json& result = refused["result"];
      CHECK(result.contains("failure"));
      CHECK(result["rebuilt"] == !rerun);
      CHECK(result["t"].empty());
      CHECK(result["series"].empty());
      // what omc said of the model stays
      const std::string said = result.value("messages", json::array()).dump();
      CHECK((said.find("initial conditions") != std::string::npos) == !rerun);
      CHECK(said.find("simulation result") == std::string::npos);
      op(omc, good);
      for (const std::string& line : console)
        CHECK_THAT(line, !Catch::Matchers::ContainsSubstring("simulation result"));
    }
  fs::remove_all(dir);
}
#endif

// The last value of each of `vars` in a run of `model`, its inputs `given` a stimulus.
static std::vector<double> ends(mo::Omc& omc, const std::string& model, const std::vector<std::string>& vars,
                                const json& given = json::object()) {
  const json sim = op(omc, {{"op", "simulate"}, {"model", model}, {"stop", 1.0}, {"inputs", given}});
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  std::vector<double> out;
  for (const auto& v : vars) out.push_back(sim["result"]["series"].at(v).back().get<double>());
  return out;
}

TEST_CASE("an input of a base class, an array and a Digital signal are driven in a run (#507)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path file = fs::temp_directory_path() / "Driven.mo";
  std::ofstream(file) << R"(package Driven
  model Gate
    extends Modelica.Electrical.Digital.Basic.And;
  end Gate;
  block Levels "as Duplicate copies Converters.BooleanToLogic"
    import L = Modelica.Electrical.Digital.Interfaces.Logic;
    Modelica.Blocks.Interfaces.BooleanInput x[n];
    parameter Integer n(final min = 1) = 2;
    Modelica.Electrical.Digital.Interfaces.DigitalOutput y[n];
  equation
    for i in 1:n loop
      y[i] = if x[i] then L.'1' else L.'0';
    end for;
  end Levels;
  connector PairInput = input Real[2];
  type LevelInput = Real "no input, only named so";
  partial block Sum
    Modelica.Blocks.Interfaces.RealInput u;
    Modelica.Blocks.Interfaces.RealInput off if switched;
    Modelica.Blocks.Interfaces.RealInput w;
    PairInput pair;
    input Real z;
    parameter Boolean switched = false;
    LevelInput s;
  equation
    s = u + w + z + pair[1] + pair[2];
  end Sum;
  block Bound
    extends Sum(w = 3);
  end Bound;
  block Started
    extends Sum(u(start = 5));
  end Started;
  model Late
    extends Modelica.Electrical.Digital.Delay.TransportDelay(delayTime = 0.1);
  end Late;
  block Still
    extends Modelica.Blocks.Math.BooleanToReal;
  end Still;
end Driven;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  // Logic's '0' is its third value, '1' its fourth
  CHECK(ends(omc, "Driven.Gate", {"x[1]", "x[2]", "y"}) == std::vector<double>{3, 3, 3});
  CHECK(ends(omc, "Driven.Levels", {"x[1]", "x[2]", "y[1]", "y[2]"}) == std::vector<double>{0, 0, 3, 3});
  CHECK(ends(omc, "Driven.Levels", {"y[1]", "y[2]"}, {{"x", {{"kind", "constant"}, {"k", 1}}}}) ==
        std::vector<double>{4, 4});
  // what `extends` gives a value keeps it, and one that is switched off is left alone
  CHECK(ends(omc, "Driven.Bound", {"u", "w", "z", "s"}) == std::vector<double>{0, 3, 0, 3});
  // with nothing to drive, a run is omc's own: an input stays at its start value, and an output that stays 0 is listed
  CHECK(ends(omc, "Driven.Started", {"u", "s"}) == std::vector<double>{5, 5});
  CHECK(ends(omc, "Driven.Late", {"x", "y"}) == std::vector<double>{1, 1});  // 'U', the library's start value
  CHECK(ends(omc, "Driven.Still", {"u", "y"}) == std::vector<double>{0, 0});
  CHECK(ends(omc, "Driven.Still", {"u", "y"}, {{"u", {{"kind", "step"}, {"t0", 0.5}}}}) == std::vector<double>{1, 1});
  fs::remove(file);
}

TEST_CASE("a run leaves an input alone that is switched off, and drives every other kind of input (#547)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path file = fs::temp_directory_path() / "Switched.mo";
  std::ofstream(file) << R"(package Switched
  model Off
    parameter Boolean useV = false;
    Modelica.Blocks.Interfaces.RealInput v if useV;
    Modelica.Blocks.Interfaces.RealInput a[2] if useV;
    Modelica.Blocks.Interfaces.RealInput u;
    Modelica.Blocks.Math.Sum s(nin = 3) if useV;
    Real x(start = 1, fixed = true);
  equation
    connect(v, s.u[1]);
    connect(a, s.u[2:3]);
    der(x) = u;
  end Off;
  model On
    extends Off(useV = true);
  end On;
  connector Speed = input Real "not named as an input";
  record Pair
    Real a;
    Boolean b;
  end Pair;
  model Gate
    Modelica.Electrical.Digital.Interfaces.DigitalInput d;
    input Pair p;
    Speed w;
    input Real 'odd [name' "with (a bracket";
    Real y = 'odd [name' + w + p.a + (if p.b then 1 else 0);
  end Gate;
  model Inherited
    extends Gate;
  end Inherited;
end Switched;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json two = {{"kind", "constant"}, {"k", 2}};
  CHECK(ends(omc, "Switched.Off", {"u", "x"}) == std::vector<double>{0, 1});
  // a stimulus set while it was on doesn't hold back the run
  CHECK(ends(omc, "Switched.Off", {"u"}, {{"u", two}, {"v", two}}) == std::vector<double>{2});
  CHECK(ends(omc, "Switched.On", {"v", "a[1]", "a[2]", "s.y"}, {{"v", {{"kind", "step"}, {"k", 3}}}, {"a", two}}) ==
        std::vector<double>{3, 2, 2, 7});
  // a Digital signal has to be held at '0', its third value: then so are a record's fields and a connector of any name
  for (const std::string model : {"Switched.Gate", "Switched.Inherited"})
    CHECK(ends(omc, model, {"d", "p.a", "p.b", "w", "y"}) == std::vector<double>{3, 0, 0, 0, 0});
  fs::remove(file);
}

TEST_CASE("an input without a stimulus runs at its start value, and its row is told which (#546)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path file = fs::temp_directory_path() / "Starts.mo";
  std::ofstream(file) << R"(package Starts
  function twice
    input Real a;
    output Real b;
  algorithm
    b := 2 * a;
  end twice;
  model Own
    parameter Real k = 2;
    parameter Real j = k / 4;
    Modelica.Blocks.Interfaces.RealInput u(start = 5);
    Modelica.Blocks.Interfaces.RealInput par(start = k);
    Modelica.Blocks.Interfaces.RealInput calc(start = j);
    Modelica.Blocks.Interfaces.RealInput expr(start = twice(j) + hidden);
    Modelica.Blocks.Interfaces.RealInput v[3](start = {1, 2, k});
    Modelica.Blocks.Interfaces.BooleanInput on(start = k > 1);
    Modelica.Blocks.Interfaces.IntegerInput n(start = 3);
    Modelica.Electrical.Digital.Interfaces.DigitalInput d(start = Modelica.Electrical.Digital.Interfaces.Logic.'1');
    Modelica.Blocks.Interfaces.RealInput w;
    Real x(start = 0, fixed = true);
  protected
    parameter Real hidden = 9;
  equation
    der(x) = u;
  end Own;
  model Inherited
    extends Own(u(start = 3 * z), k = 4, w(start = 0.5));
    parameter Real z = 7;
  end Inherited;
end Starts;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const std::vector<std::string> all = {"u", "par", "calc", "expr", "v[1]", "v[2]", "v[3]", "on", "n", "d", "w"};
  const std::vector<double> own = {5, 2, 0.5, 10, 1, 2, 2, 1, 3, 4, 0},
                            inherited = {21, 4, 1, 11, 1, 2, 4, 1, 3, 4, 0.5};
  CHECK(ends(omc, "Starts.Own", all) == own);
  CHECK(ends(omc, "Starts.Inherited", all) == inherited);
  CHECK(ends(omc, "Starts.Own", {"x"})[0] == Catch::Approx(5));
  // one that is driven leaves the others at their start values, and a 0 somebody set is a 0
  auto driven = own;
  driven[0] = 0, driven[4] = driven[5] = driven[6] = 6;
  CHECK(ends(omc, "Starts.Own", all,
             {{"u", {{"kind", "constant"}, {"k", 0}}}, {"v", {{"kind", "constant"}, {"k", 6}}}}) == driven);
  const auto held = [&](const std::string& model) {
    return op(omc, {{"op", "inputs"}, {"model", model}})["result"]["inputs"];
  };
  CHECK(held("Starts.Own") == json{{"u", {5}},
                                   {"par", {2}},
                                   {"calc", {0.5}},
                                   {"expr", {10}},
                                   {"v", {1, 2, 2}},
                                   {"on", {1}},
                                   {"n", {3}},
                                   {"w", {0}}});
  CHECK(held("Starts.Inherited")["u"] == json{21});
  // the class that omc evaluates them in is gone again
  CHECK(omc.call("getClassNames()").find("Articula") == std::string::npos);
  fs::remove(file);
}

TEST_CASE("a run has the variables that stay at a parameter's value, and no parameter (#548)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path file = fs::temp_directory_path() / "Constants.mo";
  std::ofstream(file) << R"(package Constants
  model Amplifier "the issue's"
    parameter Real k = 2;
    Modelica.Blocks.Interfaces.RealInput u;
    Modelica.Blocks.Interfaces.RealOutput y;
    Real x(start = 1, fixed = true);
  equation
    y = k * u;
    der(x) = -x;
  end Amplifier;
  model Quiet "without an input"
    parameter Real k = 2;
    parameter Integer j = 3;
    parameter Boolean b = true;
    parameter Real given = 2 * k;
    Real same = k, below = -k, twice = given;
    Real 'its <own> name' = k;
    Integer count = -j;
    Boolean on = b;
    Modelica.Blocks.Sources.Constant c(k = 7);
    Real x(start = 1, fixed = true);
  equation
    der(x) = -x;
  end Quiet;
end Constants;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);

  json run{{"op", "simulate"},
           {"model", "Constants.Amplifier"},
           {"stop", 1.0},
           {"intervals", 10},
           {"inputs", {{"u", {{"kind", "constant"}, {"k", 1.0}}}}}};
  const auto held = [](const json& sim, const std::string& name, double value) {
    INFO(name << " of " << sim.dump().substr(0, 2000));
    const json& result = sim.at("result");
    const auto& names = result.at("names");
    CHECK(std::count(names.begin(), names.end(), name) == 1);
    CHECK(result.at("series").value(name, json()) == json(std::vector<double>(result.at("t").size(), value)));
  };
  json sim = op(omc, run);
  held(sim, "y", 2.0);
  CHECK_FALSE(sim["result"]["series"].contains("k"));
  run["overrides"] = {{"k", 5.0}};
  held(op(omc, run), "y", 5.0);
  run["overrides"] = {{"k", 6.0}};  // the built model again
  run["rerun"] = true;
  sim = op(omc, run);
  CHECK_FALSE(sim["result"]["rebuilt"].get<bool>());
  held(sim, "y", 6.0);

  json quiet{{"op", "simulate"}, {"model", "Constants.Quiet"}, {"start", 2.0}, {"stop", 3.0}};
  sim = op(omc, quiet);
  held(sim, "same", 2.0);
  held(sim, "below", -2.0);
  held(sim, "twice", 4.0);
  held(sim, "'its<own>name'", 2.0);  // omc's result file drops the spaces
  held(sim, "count", -3.0);
  held(sim, "on", 1.0);
  held(sim, "c.y", 7.0);
  for (const auto* parameter : {"k", "j", "b", "given", "c.k"})
    CHECK_FALSE(sim["result"]["series"].contains(parameter));
  quiet["filter"] = "x|same";  // only what the setup's filter lets through
  sim = op(omc, quiet);
  held(sim, "same", 2.0);
  CHECK(sim["result"]["names"] == json{"time", "x", "same"});
}

TEST_CASE("the opposite of a Boolean parameter has its value in a run, also in one of a changed parameter (#555)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path file = fs::temp_directory_path() / "Opposite.mo";
  std::ofstream(file) << R"(package Opposite
  model Negated
    parameter Boolean off = false, other = true;
    parameter Real k = 1;
    parameter Boolean big = k > 5;
    Boolean on = not off, no = not other, again = on, small = not big;
    Real used = if on then 1 else 0;
    Boolean late = time > 0.5, early = not late "of a variable, not of a parameter";
    Real x(start = 1, fixed = true);
  equation
    der(x) = -x;
  end Negated;
  model Driven
    extends Negated;
    Modelica.Blocks.Interfaces.RealInput u;
    Real y = u + time;
  end Driven;
end Opposite;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  // every value a variable has in the run
  const auto values = [](const json& result, const std::string& name) {
    const auto& names = result.at("names");
    CHECK(std::count(names.begin(), names.end(), name) == 1);
    const json series = result.at("series").value(name, json::array());
    return std::set<json>(series.begin(), series.end());
  };
  const auto runs = [&](const json& result, double small) {
    for (const auto* name : {"on", "again", "used"}) {
      INFO(name);
      CHECK(values(result, name) == std::set<json>{1.0});
    }
    CHECK(values(result, "small") == std::set<json>{small});
    CHECK(values(result, "no") == std::set<json>{0.0});
    const json &late = result["series"]["late"], &early = result["series"]["early"];
    for (std::size_t i = 0; i < late.size(); ++i) CHECK(early[i].get<double>() == 1 - late[i].get<double>());
    CHECK(late.front() == 0.0);
    CHECK(late.back() == 1.0);
    for (const auto* parameter : {"off", "other", "big"}) CHECK_FALSE(result["series"].contains(parameter));
  };
  for (const std::string model : {"Opposite.Negated", "Opposite.Driven"}) {
    INFO(model);
    json run{{"op", "simulate"}, {"model", model}, {"stop", 1.0}, {"intervals", 10}, {"inputs", json::object()}};
    if (model == "Opposite.Driven") run["inputs"] = {{"u", {{"kind", "constant"}, {"k", 2.0}}}};
    runs(op(omc, run)["result"], 1);
    run["rerun"] = true;
    run["overrides"] = {{"k", 9.0}};  // and so big
    const json again = op(omc, run)["result"];
    CHECK_FALSE(again["rebuilt"].get<bool>());
    runs(again, 0);
  }
  // kept alone by the variable filter
  const json kept = op(omc, {{"op", "simulate"}, {"model", "Opposite.Negated"}, {"stop", 1.0}, {"filter", "on|late"}});
  CHECK(values(kept["result"], "on") == std::set<json>{1.0});
  CHECK(values(kept["result"], "late") == std::set<json>{0.0, 1.0});
  // what a guest's window reads of a run it watched
  const ServerKeeps keeps;
  mo::server_state().shared = mo::Shared{"token", true, "", fs::canonical(fs::temp_directory_path())};
  const json own = op(omc, {{"op", "simulate"}, {"model", "Opposite.Negated"}, {"stop", 1.0}, {"intervals", 10}});
  const json watched = op(omc, {{"op", "run_result"},
                                {"file", "Opposite.Negated"},
                                {"run", own["result"]["kept"]["run"]},
                                {"wait", true},
                                {"about", true},
                                {"vars", own["result"]["names"]}});
  mo::server_state().shared.reset();
  CHECK(own["ok"] == true);
  CHECK(watched["result"]["t"] == own["result"]["t"]);
  CHECK(watched["result"]["series"] == own["result"]["series"]);
  runs(watched["result"], 1);
}

TEST_CASE("the variable filter keeps the same variables when an input has a value (#554)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path file = fs::temp_directory_path() / "Filtered.mo";
  std::ofstream(file) << R"(model Filtered
  parameter Real k = 2;
  Modelica.Blocks.Interfaces.RealInput u;
  Real y = k * u + time, same = k;
  Real x(start = 1, fixed = true), below = -x, xy[2] = {x + 1, y + 1};
  Boolean late = time > 0.5, early = not late;
equation
  der(x) = -x;
end Filtered;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
  const auto kept = [&](const std::string& filter, const std::string& format, const json& inputs) {
    json run{{"op", "simulate"}, {"model", "Filtered"}, {"stop", 1.0}, {"intervals", 10}, {"inputs", inputs}};
    run["filter"] = filter;
    run["format"] = format;
    const json result = op(omc, run).at("result");
    std::set<std::string> names;
    for (const auto& name : result.at("names"))
      if (name != "time") names.insert(name);
    std::set<std::string> series;
    for (const auto& [name, values] : result.at("series").items())
      if (name != "time") series.insert(name);
    CHECK(series == names);
    return names;
  };
  const json driven{{"u", {{"kind", "constant"}, {"k", 1.0}}}};
  using Names = std::set<std::string>;
  const std::vector<std::pair<std::string, Names>> filters{
      {"x|y", {"x", "y"}},
      {R"(y|der\(x\))", {"y", "der(x)"}},
      {"^x$", {"x"}},
      {R"([^u].*\[2\])", {"xy[2]"}},
      {"below|early|same", {"below", "early", "same"}},  // not the x that below is the opposite of
      {".*m.*", {"same"}},                               // nothing of the model that drives it
      {"none", {}},
  };
  for (const auto& [filter, names] : filters) {
    INFO(filter);
    CHECK(kept(filter, "mat", json::object()) == names);
    CHECK(kept(filter, "mat", driven) == names);
  }
  CHECK(kept("x|y", "csv", driven) == Names{"x", "y"});
  // no regular expression: omc keeps all
  CHECK(kept("(x", "mat", driven) == kept("", "mat", driven));
}

TEST_CASE("T, ▭, ╱ add a graphic where the page asks for it (gap 05)", "[articula]") {
  CHECK(mo::new_graphic("line", 0.4, -0.2) == "Line(points = {{0, 0}, {70, 0}})");
  CHECK(mo::new_graphic("text", 1, 2) == R"(Text(extent = {{1, 2}, {61, -8}}, textString = "A note"))");
  CHECK(mo::new_graphic("rect", 10.4, -20) == "Rectangle(extent = {{10, -20}, {70, -55}})");
  CHECK_THROWS(mo::new_graphic("system", 0, 0));
  CHECK(mo::new_graphic("line", 1e300, -1e300) ==
        "Line(points = {{10000, -10000}, {10070, -10000}})");  // held, not LONG_MIN
  // the page names a tool and a place, never Modelica: anything else is refused before omc
  mo::Omc never;
  CHECK(mo::handle(never,
                   R"({"id": 1, "op": "set_graphic", "model": "M", "graphic": {"tool": "system", "x": 0, "y": 0}})")
            .find("a text, a rect or a line") != std::string::npos);
  CHECK(mo::handle(never, R"j({"id": 1, "op": "set_graphic", "model": "M", "graphic": {"tool": "text", "x": "1)"}})j")
            .find("needs x and y") != std::string::npos);
}

// Cancel stops the model's executable and keeps omc's session (#390): omc then answers that the run failed, and
// that answer is not the user's (articula#394). The run says how far it is as it goes, and what it had calculated by then
// is kept, as a run that was stopped (articula#653).
TEST_CASE("a run that is stopped says how far it was and keeps what it calculated", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-cancelled-run-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Slow.mo";
  // a harmonic oscillator for far longer than a test waits
  std::ofstream(file) << "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Slow;\n";
  mo::Omc omc(in_tmp());
  std::mutex said;
  std::vector<json> pushed;
  const mo::Session session{[&](const std::string& text) {
                              std::lock_guard lock(said);
                              pushed.push_back(json::parse(text));
                            },
                            file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);

  const json slow{{"id", 2}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1e6}, {"intervals", 1000000}};
  // built, then the build again: each is stopped once it has said two times
  for (const bool rerun : {false, true}) {
    INFO("rerun " << rerun);
    {
      std::lock_guard lock(said);
      pushed.clear();
    }
    json asked = slow;
    asked["rerun"] = rerun;
    auto run = std::async(std::launch::async, [&] { return op(omc, asked, session); });
    std::vector<double> times;
    for (int i = 0; i < 1200 && times.size() < 2; ++i) {
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
      std::lock_guard lock(said);
      times.clear();
      for (const json& p : pushed)
        if (p.value("op", "") == "progress" && p.contains("time")) times.push_back(p["time"]);
    }
    REQUIRE(times.size() >= 2);
    CHECK(times[0] < times[1]);
    CHECK(op(omc, {{"id", 3}, {"op", "cancel"}})["ok"] == true);
    REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
    const json sim = run.get();
    REQUIRE(sim["ok"] == true);
    const json& result = sim["result"];
    CHECK(result["rebuilt"] == !rerun);
    CHECK(result["failure"]["kind"] == "stopped");
    CHECK(result["failure"]["time"] == result["t"].back());
    CHECK(result["t"].back() >= times[1]);
    CHECK(result["t"].back() < 1e6);
    CHECK(result["series"]["x"].size() == result["t"].size());
    CHECK(result["series"]["x"][0] == 1.0);
    CHECK(result["kept"]["failure"] == json{{"kind", "stopped"}, {"time", result["t"].back()}});
  }
  // the session is still there, with the model: the next run works
  const json next = op(omc, {{"id", 4}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1.0}}, session);
  CHECK(next["ok"] == true);
  CHECK(next["result"]["t"].back() == 1.0);
  CHECK_FALSE(next["result"].contains("failure"));
  fs::remove_all(dir);
}

TEST_CASE("what a run says is told while it goes, and with its result", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-run-says-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Heater.mo";
  // it switches at exactly 20 degrees, so from there on it doesn't get anywhere
  std::ofstream(file) << "model Heater\n  parameter Real C = 100, G = 1, P = 50;\n  Real T(start = 10, fixed = true);\n"
                         "equation\n  C*der(T) = (if T < 20 then P else 0) - G*(T - 5);\nend Heater;\n";
  mo::Omc omc(in_tmp());
  std::mutex said;
  std::vector<json> messages;
  const mo::Session session{[&](const std::string& text) {
                              std::lock_guard lock(said);
                              const json p = json::parse(text);
                              if (p.value("op", "") == "progress" && p.contains("said"))
                                for (const json& one : p["said"]) messages.push_back(one);
                            },
                            file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto chatters = [&] {
    std::lock_guard lock(said);
    return std::ranges::any_of(messages, [](const json& one) {
      const std::string text = one["text"];
      return text.starts_with("Chattering detected") && text.ends_with("The zero-crossing was: T < 20.0");
    });
  };

  auto run = std::async(std::launch::async, [&] {
    return op(omc, {{"id", 2}, {"op", "simulate"}, {"model", "Heater"}, {"stop", 60.0}}, session);
  });
  for (int i = 0; i < 1200 && !chatters(); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  CHECK(chatters());
  CHECK(run.wait_for(std::chrono::seconds(0)) != std::future_status::ready);  // told while it runs
  CHECK(op(omc, {{"id", 3}, {"op", "cancel"}})["ok"] == true);
  REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  const json stopped = run.get();
  INFO(stopped.dump().substr(0, 2000));
  CHECK(stopped["result"]["failure"]["kind"] == "stopped");
  CHECK(stopped["result"]["said"].dump().find("Chattering detected") != std::string::npos);

  // to where it is still well: nothing of the run before, nor that it went well
  messages.clear();
  const json next = op(omc, {{"id", 4}, {"op", "simulate"}, {"model", "Heater"}, {"stop", 10.0}}, session);
  INFO(next.dump());
  REQUIRE(next["ok"] == true);
  CHECK_FALSE(next["result"].contains("said"));
  CHECK(messages.empty());
  // what the solver counts, when asked for, again in the run of what is built
  for (const bool rerun : {false, true}) {
    const json counted = op(
        omc,
        {{"id", 5}, {"op", "simulate"}, {"model", "Heater"}, {"stop", 10.0}, {"rerun", rerun}, {"lv", {"LOG_STATS"}}},
        session);
    INFO(counted.dump());
    REQUIRE(counted["ok"] == true);
    CHECK(counted["result"].value("said", json::array()).dump().find("STATISTICS") != std::string::npos);
  }
  fs::remove_all(dir);
}

// The page takes the cancelled run's answer and may run again at once, while Cancel is still at work: what it stops
// is the run it was asked about, never the next one's compiler.
TEST_CASE("a run started right after a Cancel works (#415)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-run-after-cancel-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Slow.mo";
  std::ofstream(file) << "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Slow;\n";
  mo::Omc omc(in_tmp());
  std::atomic<bool> simulating = false;
  const mo::Session session{[&](const std::string& text) {
                              const json p = json::parse(text);
                              if (p.value("op", "") == "progress" && p["stage"] == "simulating") simulating = true;
                            },
                            file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);

  auto run = std::async(std::launch::async, [&] {
    return op(
        omc,
        {{"id", 2}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1e9}, {"intervals", 1000000}, {"tolerance", 1e-10}},
        session);
  });
  for (int i = 0; i < 1200 && !simulating; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(simulating);
  auto cancel = std::async(std::launch::async, [&] { return op(omc, {{"id", 3}, {"op", "cancel"}}); });
  REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  const json ended = run.get();  // stopped before its first row, or after some
  CHECK((ended.value("msg", "") == "articula.msg.cancelled" || ended["result"]["failure"]["kind"] == "stopped"));
  const json next = op(omc, {{"id", 4}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1.0}}, session);
  INFO(next.dump());
  CHECK(next["ok"] == true);
  CHECK_FALSE(next["result"].contains("failure"));
  CHECK(cancel.get()["ok"] == true);
  fs::remove_all(dir);
}

TEST_CASE("Stop names the run it means: one that waits behind a stopping one doesn't run", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-stop-by-name-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Slow.mo";
  std::ofstream(file) << "model Slow\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Slow;\n";
  mo::Omc omc(in_tmp());
  std::atomic<bool> simulating = false;
  const mo::Session session{[&](const std::string& text) {
                              const json p = json::parse(text);
                              if (p.value("op", "") == "progress" && p["stage"] == "simulating") simulating = true;
                            },
                            file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto simulate = [&](const char* job, double stop) {
    return op(omc, {{"id", 2}, {"op", "simulate"}, {"model", "Slow"}, {"stop", stop}, {"job", job}}, session);
  };

  // the page's Stop for a run that the server hasn't begun: it waits behind another on the page's connection
  CHECK(op(omc, {{"id", 3}, {"op", "cancel"}, {"job", "two"}})["ok"] == true);
  CHECK(simulate("two", 1.0).value("msg", "") == "articula.msg.cancelled");
  CHECK(simulate("three", 1.0)["ok"] == true);  // another one is not stopped

  // a Stop without a name, another window's in a shared hub, still stops the run that goes
  simulating = false;
  auto run = std::async(std::launch::async, [&] {
    return op(omc,
              {{"id", 4},
               {"op", "simulate"},
               {"model", "Slow"},
               {"stop", 1e9},
               {"intervals", 1000000},
               {"tolerance", 1e-10},
               {"job", "four"}},
              session);
  });
  for (int i = 0; i < 1200 && !simulating; ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(simulating);
  CHECK(op(omc, {{"id", 5}, {"op", "cancel"}})["ok"] == true);
  REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  const json ended = run.get();
  CHECK((ended.value("msg", "") == "articula.msg.cancelled" || ended["result"]["failure"]["kind"] == "stopped"));
  fs::remove_all(dir);
}

// The model's own program runs in omc's work folder: a linear model at a late operating point is simulated until there.
bool runs_a_model(const mo::Omc& omc) {
  return std::ranges::any_of(mo::posix::processes_in(omc.workdir()),
                             [](const auto& p) { return p.exe.starts_with(p.cwd + "/"); });
}

// Linearised at a late time, it is simulated until there, tick by tick: for far longer than a test waits.
constexpr const char* kNeverThere =
    "model Slow\n  Real x(start = 1, fixed = true);\n  discrete Integer n(start = 0, fixed = true);\n"
    "equation\n  der(x) = -x;\n  when sample(0, 0.01) then\n    n = pre(n) + 1;\n  end when;\nend Slow;\n";

TEST_CASE("a Stop after a run's end changes nothing: the run is kept and answered as it ran", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-stop-after-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Quick.mo";
  std::ofstream(file) << "model Quick\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Quick;\n";
  mo::Omc omc(in_tmp());
  std::mutex said;
  std::vector<std::string> stages;
  const mo::Session session{.push =
                                [&](const std::string& told) {
                                  const std::lock_guard lock(said);
                                  const std::string stage = json::parse(told).value("stage", "");
                                  // a last line of the program's, which the server hears only once the run is over
                                  if (stage == "reading" && std::ranges::find(stages, stage) == stages.end())
                                    std::ofstream(fs::path(omc.workdir()) / "Quick.log", std::ios::app)
                                        << "LOG_STATS        | info    | one more\n";
                                  stages.push_back(stage);
                                },
                            .file = file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  // many rows: they are read, and the model flattened, for a good while after its program ended
  auto run = std::async(std::launch::async, [&] {
    return op(omc,
              {{"id", 2}, {"op", "simulate"}, {"model", "Quick"}, {"stop", 1.0}, {"intervals", 200000}, {"job", "one"}},
              session);
  });
  // its result as the page reads it is written once the program has ended: what comes after is reading it
  const fs::path read = fs::path(omc.workdir()) / "Quick_res.csv";
  for (int i = 0;
       i < 60000 && !fs::exists(read) && run.wait_for(std::chrono::milliseconds(2)) != std::future_status::ready; ++i) {
  }
  REQUIRE(fs::exists(read));
  REQUIRE(run.wait_for(std::chrono::seconds(0)) == std::future_status::timeout);  // not answered yet
  CHECK(op(omc, {{"id", 3}, {"op", "cancel"}, {"job", "one"}})["ok"] == true);
  const json ended = run.get();
  INFO(ended.value("msg", ""));
  REQUIRE(ended["ok"] == true);
  CHECK_FALSE(ended["result"].contains("failure"));
  CHECK(ended["result"]["kept"]["run"] == 1);
  CHECK(ended["result"]["version"].is_string());
  // the page is told that there is nothing to stop, and stays told as it hears what the program wrote last
  const json heard = ended["result"].value("said", json::array());
  REQUIRE_FALSE(heard.empty());
  CHECK(heard.back()["text"] == "one more");
  const auto reading = std::ranges::find(stages, "reading");
  REQUIRE(reading != stages.end());
  CHECK(std::vector<std::string>(reading, stages.end()) ==
        std::vector<std::string>(static_cast<std::size_t>(stages.end() - reading), "reading"));
  fs::remove_all(dir);
}

TEST_CASE("a run that is over is no person's to stop, and the server's end still has it (#672)", "[articula]") {
  mo::Stops stops;
  const mo::Person ada{"a1", "Ada", 2};
  const mo::Stops::Going before(stops, ada, "zero", false);
  CHECK(stops.stop(before.stop()));
  mo::Stops::Going going(stops, ada, "one", false);
  CHECK_FALSE(going.over());
  CHECK_FALSE(stops.stop(going.stop()));
  CHECK_FALSE(going.stopped());
  CHECK(std::ranges::any_of(stops.end(), [&](const std::stop_source& one) { return one == going.stop(); }));
}

TEST_CASE("a finished run that is being read ends with its page, as any run does (#415)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-gone-read-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Long.mo";
  std::ofstream(file) << "model Long\n  Real x(start = 1, fixed = true);\n  Real y(start = 0, fixed = true);\n"
                         "equation\n  der(x) = y;\n  der(y) = -x;\nend Long;\n";
  mo::Omc omc(in_tmp());
  std::atomic<bool> there = true;
  const mo::Session session{.push = [](const std::string&) {}, .file = file, .there = [&] { return there.load(); }};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  auto run = std::async(std::launch::async, [&] {
    return op(omc, {{"id", 2}, {"op", "simulate"}, {"model", "Long"}, {"stop", 1.0}, {"intervals", 1000000}}, session);
  });
  // its result as the page reads it is written once the program has ended: what comes after is reading it
  const fs::path read = fs::path(omc.workdir()) / "Long_res.csv";
  for (int i = 0;
       i < 60000 && !fs::exists(read) && run.wait_for(std::chrono::milliseconds(2)) != std::future_status::ready; ++i) {
  }
  REQUIRE(fs::exists(read));
  const auto began = std::chrono::steady_clock::now();
  there = false;
  const json ended = run.get();
  INFO(ended.value("msg", "") << " after "
                              << std::chrono::duration<double>(std::chrono::steady_clock::now() - began).count()
                              << " s");
  CHECK(ended.value("msg", "") == "articula.msg.cancelled");
  fs::remove_all(dir);
}

TEST_CASE("an export is stopped by its name, and leaves nothing behind (#651)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-stopped-export-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Slow.mo", there = dir / "slow.jl";
  std::ofstream(file) << kNeverThere;
  std::ofstream(there) << "from before\n";
  mo::Omc omc(in_tmp());
  const mo::Session session{{}, file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"id", 2}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto exports = [&](const std::string& job, const std::string& out, double at) {
    return op(omc,
              {{"id", 3},
               {"op", "transfer"},
               {"kind", "linear"},
               {"model", "Slow"},
               {"out", out},
               {"at", at},
               {"replace", true},
               {"job", job}},
              session);
  };
  const auto stop = [&](const std::string& job) {
    return op(omc, {{"id", 4}, {"op", "cancel"}, {"job", job}})["result"]["stopped"].get<int>();
  };

  // over a file there already, and into a folder of its own
  for (const std::string out : {"slow.jl", "made/for/it/slow.jl"}) {
    INFO(out);
    auto running = std::async(std::launch::async, [&] { return exports("a", out, 1e9); });
    for (int i = 0; i < 1200 && !runs_a_model(omc); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
    REQUIRE(runs_a_model(omc));
    // neither another name nor the Stop of a simulation ends it
    CHECK(stop("b") == 0);
    CHECK(op(omc, {{"id", 5}, {"op", "cancel"}})["result"]["stopped"] == 0);
    CHECK(running.wait_for(std::chrono::seconds(1)) == std::future_status::timeout);
    CHECK(stop("a") > 0);
    REQUIRE(running.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
    CHECK(running.get().value("msg", "") == "articula.msg.export-stopped");
    CHECK_FALSE(runs_a_model(omc));
  }
  CHECK(read_text(there) == "from before\n");
  CHECK_FALSE(fs::exists(dir / "made"));

  // one stopped before it could begin never does
  CHECK(stop("c") == 0);
  CHECK(exports("c", "slow.jl", 1e9).value("msg", "") == "articula.msg.export-stopped");
  // the session is still there, as it was: the next export and the next run work
  const json next = exports("d", "slow.jl", 0);
  INFO(next.dump());
  CHECK(next["ok"] == true);
  CHECK_THAT(read_text(there), Catch::Matchers::ContainsSubstring("local A = "));
  CHECK(op(omc, {{"id", 6}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1.0}}, session)["ok"] == true);
  fs::remove_all(dir);
}

TEST_CASE("a run ends when the page that asked for it is gone (#415)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-page-gone-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Slow.mo";
  std::ofstream(file) << kNeverThere;
  mo::Omc omc(in_tmp());
  std::atomic<bool> there = true;
  const mo::Session session{.push = [](const std::string&) {}, .file = file, .there = [&] { return there.load(); }};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"id", 2}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  auto run = std::async(std::launch::async, [&] {
    return op(omc, {{"id", 3}, {"op", "simulate"}, {"model", "Slow"}, {"stop", 1e9}}, session);
  });
  for (int i = 0; i < 1200 && !runs_a_model(omc); ++i) std::this_thread::sleep_for(std::chrono::milliseconds(100));
  REQUIRE(runs_a_model(omc));
  CHECK(run.wait_for(std::chrono::seconds(3)) == std::future_status::timeout);  // while it is there, the run goes
  there = false;
  REQUIRE(run.wait_for(std::chrono::seconds(60)) == std::future_status::ready);
  CHECK(run.get().value("msg", "") == "articula.msg.cancelled");
  CHECK_FALSE(runs_a_model(omc));
  fs::remove_all(dir);
}

TEST_CASE("draw answers a live text with the diagram's edits in it, and writes nothing (#517)", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-draw-op-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Rig.mo";
  std::ofstream(file) << "model Rig\nend Rig;\n";  // the live text is ahead of the file
  mo::Omc omc(in_tmp());
  const auto draw = [&](const json& text, const json& edit, const char* model = "Rig") {
    return op(omc,
              {{"id", 1}, {"op", "draw"}, {"path", file.string()}, {"model", model}, {"text", text}, {"edit", edit}},
              mo::Session{{}, file});
  };
  const std::string live = "model Rig\r\n  Amp a; // Ben's\r\nend Rig;\r\n";
  const json made = draw(live, {{"exprs",
                                 {"setComponentModifierValue(Rig, a.k, $Code(=2))",
                                  "addComponent(b, Lab.Amp, Rig, annotate=Placement(visible=true, "
                                  "transformation=transformation(origin={0, 0})))"}}});
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(made["result"]["text"] ==
        "model Rig\r\n  Amp a(k = 2); // Ben's\r\n  Lab.Amp b annotation(\r\n    Placement("
        "visible = true, transformation(origin = {0, 0})));\r\nend Rig;\r\n");
  CHECK(read_text(file) == "model Rig\nend Rig;\n");

  // a graphic of the diagram's tools, and the icon as it was read and as it is drawn, with a pin's place
  const std::string icon =
      "model Rig\r\n  In u;\r\n  annotation(Icon(graphics = {\r\n    Rectangle(extent = {{-100, 100}, {100, -100}}), "
      "// "
      "the plate\r\n    Line(points = {{-80, 0}, {80, 0}})}));\r\nend Rig;\r\n";
  const json note = draw(icon, {{"graphics", {{{"tool", "rect"}, {"x", 10}, {"y", 20}}}}});
  INFO(note.dump());
  REQUIRE(note["ok"] == true);
  const std::string noted = note["result"]["text"];
  CHECK(noted.starts_with(icon.substr(0, icon.find("}));"))));
  CHECK(noted.find("Diagram(graphics = {Rectangle(") != std::string::npos);
  // … and one that is there moved with a part that goes
  const std::string was = "Rectangle(extent = {{10, 20}, {70, -15}})";
  const json together = draw(
      noted, {{"exprs", {"deleteComponent(u, Rig)"}}, {"graphics", {{{"at", 0}, {"was", was}, {"by", {-10, 0}}}}}});
  INFO(together.dump());
  REQUIRE(together["ok"] == true);
  CHECK(together["result"]["text"].get<std::string>().find("{{0, 20}, {60, -15}}") != std::string::npos);
  CHECK(together["result"]["text"].get<std::string>().find("In u") == std::string::npos);
  const json plate = {{"t", "rect"}, {"x", 0}, {"y", 0}, {"w", 100}, {"h", 100}};
  const json line = {{"t", "line"}, {"p", {{10, 50}, {90, 50}}}};
  json moved = {{"t", "line"}, {"p", {{10, 60}, {90, 60}}}, {"from", 1}}, stays = plate;
  stays["from"] = 0;
  const json drawing = {{"was", {{"g", {plate, line}}}}, {"now", {{"g", {stays, moved}}}}};
  const json both = draw(icon, {{"exprs",
                                 {"updateComponent(u, In, Rig, annotate=Placement(visible=true, "
                                  "transformation=transformation(origin={0, 0})))"}},
                                {"icon", drawing}});
  INFO(both.dump());
  REQUIRE(both["ok"] == true);
  std::string wants = icon;
  wants.replace(wants.find("{{-80, 0}, {80, 0}}"), 19, "{{-80, -20}, {80, -20}}");
  wants.replace(wants.find("In u"), 4,
                "In u annotation(\r\n    Placement(visible = true, transformation(origin = {0, 0})))");
  CHECK(both["result"]["text"] == wants);
  // somebody else has moved that line since
  std::string theirs = icon;
  theirs.replace(theirs.find("{{-80, 0}, {80, 0}}"), 19, "{{-80, 40}, {80, 40}}");
  CHECK(draw(theirs, {{"icon", drawing}})["msg"] == "articula.msg.draw-gone");
  for (const json& edit :
       {json{{"graphics", {{{"tool", "rect"}}}}}, json{{"graphics", {{{"at", 0}, {"was", was}}}}},
        json{{"icon", {{"was", {{"g", {plate}}}}}}}, json{{"icon", 1}},
        json{{"icon", {{"was", {{"g", {plate}}}}, {"now", {{"g", std::vector<json>(2001, plate)}}}}}}})
    CHECK(draw(noted, edit)["msg"] == "articula.msg.bad-request");

  const json one = {{"exprs", {"deleteComponent(a, Rig)"}}};
  CHECK(draw("model Rig\n  Amp a", one)["msg"] == "articula.msg.does-not-parse");
  CHECK(draw("model Rig\nend Rig;\n", one)["msg"] == "articula.msg.draw-gone");
  CHECK(draw(live, {{"exprs", {"loadFile(\"/etc/passwd\")"}}})["msg"] == "articula.msg.draw-refused");
  CHECK(draw(live, one, "Modelica.Blocks")["msg"] == "articula.msg.bad-request");
  for (const json& edit : {json(), json(1), json::object(), json{{"exprs", "deleteComponent(a, Rig)"}},
                           json{{"exprs", {1}}}, json{{"exprs", std::vector<std::string>(1001, "a")}}})
    CHECK(draw(live, edit)["msg"] == "articula.msg.bad-request");
  for (const json& text : {json(), json(1), json(std::string((std::size_t{8} << 20) + 1, ' '))})
    CHECK(draw(text, one)["msg"] == "articula.msg.bad-request");
  fs::remove_all(dir);
}

// omc runs on without an override that it doesn't take (#633): the run was named after a value it never had.
TEST_CASE("a run says which of its overrides OpenModelica left out", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-untaken-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Fall.mo";
  std::ofstream(file) << R"(model Fall
  model Arm
    parameter Real g = 1;
    parameter Real h = 1;
  end Arm;
  final parameter Real mass = 0.1;
  parameter Integer n = 2;
  parameter Real k = 1;
  parameter Real twice = 2 * k;
  parameter Real p[2] = {1, 2};
  parameter Integer whole = 2;
  parameter Boolean on = true;
  Arm arm(final g = 3);
  Real x(start = 1, fixed = true);
  Real y[n] = fill(x * twice * p[1] * arm.g * arm.h * whole, n);
equation
  der(x) = -mass * k * (if on then 1 else 2) * x;
end Fall;
model Driven
  input Real u(unit = "A");
  final parameter Real gain = 2;
  parameter Real k(unit = "N.m/A") = 1;
  Real y(unit = "N.m") = gain * k * u;
end Driven;
)";
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto run = [&](const std::string& model, const json& overrides, bool rerun) {
    json r = op(omc, {{"op", "simulate"}, {"model", model}, {"stop", 1.0}, {"overrides", overrides}, {"rerun", rerun}},
                session);
    INFO(r.dump().substr(0, 2000));
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const auto why = [](const json& result) {
    json out = json::object();
    for (const auto& one : result.value("unused", json::array())) out[one["name"].get<std::string>()] = one["why"];
    return out;
  };
  const auto end = [](const json& result, const char* name) { return result["series"][name].back().get<double>(); };

  const std::string is_final = "it is final", missing = "the model has no parameter of this name";
  const json given = {{"mass", 0.4}, {"n", 3},    {"masss", 0.4}, {"k", 2.0},   {"twice", 9},   {"p", 5},
                      {"p[1]", 5},   {"y[1]", 7}, {"arm.g", 5},   {"arm.h", 5}, {"stopTime", 9}};
  const json left = {{"mass", is_final},
                     {"arm.g", is_final},
                     {"masss", missing},
                     {"stopTime", missing},
                     {"twice", "it is worked out from other values"},
                     {"y[1]", "it is a variable, not a parameter"},
                     {"p", "it is an array: set its values one by one, as p[1]"}};
  // a build and the built model again: the same is left out, and the run has the model's values there, k's and p[1]'s its
  // own; n sets a size, so that the build is of a class that extends the model with it (#636)
  for (const bool rerun : {false, true}) {
    const json r = run("Fall", given, rerun);
    INFO("rerun " << rerun);
    CHECK(r["rebuilt"] == !rerun);
    CHECK(why(r) == left);
    CHECK(end(r, "x") == Catch::Approx(std::exp(-0.1 * 2)).epsilon(1e-4));
    CHECK(end(r, "y[2]") == Catch::Approx(std::exp(-0.1 * 2) * 4 * 5 * 3 * 5 * 2).epsilon(1e-4));
    CHECK(r["series"].contains("y[3]"));
    CHECK(r["builds"] == json{"n"});
    // the parameters it had, those that can be set, and which of them the model has otherwise
    CHECK(r["over"] == json{{"arm.h", 5}, {"k", 2.0}, {"n", 3}, {"p[1]", 5}});
    CHECK(r["parameters"] == json{{"arm.h", {{"value", 5}}},
                                  {"k", {{"value", 2.0}}},
                                  {"n", {{"value", 3}}},
                                  {"on", {{"value", true}}},
                                  {"p[1]", {{"value", 5}}},
                                  {"p[2]", {{"value", 2.0}}},
                                  {"whole", {{"value", 2.0}}}});
    CHECK(r["kept"]["over"] == r["over"]);
  }
  // the model's own value set again is no difference; a value a variable starts at is one
  CHECK(run("Fall", {{"k", 1.0}, {"x", 3}}, true)["over"] == json{{"x", 3}});
  CHECK(run("Fall", {{"mass", 0.4}}, true)["unused"] ==
        json::array({{{"name", "mass"}, {"value", 0.4}, {"why", is_final}}}));
  CHECK_FALSE(run("Fall", {{"k", 2.0}, {"x", 3}}, true).contains("unused"));
  CHECK_FALSE(run("Fall", json::object(), true).contains("unused"));

  // a number that omc reads as another value: no run is shown
  for (const auto& [name, value, says] : {std::tuple{"whole", 2.5, "whole takes a whole number, not 2.5"},
                                          {"on", 1.0, "on takes true or false, not 1.0"}})
    for (const bool rerun : {true, false}) {
      const json r = op(
          omc, {{"op", "simulate"}, {"model", "Fall"}, {"stop", 1.0}, {"overrides", {{name, value}}}, {"rerun", rerun}},
          session);
      INFO(r.dump().substr(0, 2000));
      CHECK(r["ok"] == false);
      CHECK(r.value("error", "") == says);
    }
  CHECK_FALSE(run("Fall", {{"whole", 3.0}}, true).contains("unused"));

  // a model with inputs runs in a harness, where its names have a prefix
  for (const bool rerun : {false, true}) {
    const json r = run("Driven", {{"gain", 5}, {"k", 3}, {"nope", 1}}, rerun);
    CHECK(why(r) == json{{"gain", is_final}, {"nope", missing}});
    CHECK(r["parameters"] == json{{"k", {{"value", 3}, {"unit", "N.m/A"}}}});
    CHECK(r["units"] == json{{"u", "A"}, {"y", "N.m"}});
    CHECK(r["over"] == json{{"k", 3}});
  }

  // an operating point: the linear model says it too
  const json lin = op(omc,
                      {{"op", "transfer"},
                       {"mode", "export"},
                       {"kind", "linear"},
                       {"model", "Fall"},
                       {"out", (dir / "Fall-lin.jl").string()},
                       {"set", {{"mass", "0.4"}, {"k", "2"}}}},
                      session);
  INFO(lin.dump());
  REQUIRE(lin["ok"] == true);
  CHECK(lin["result"]["notes"] == json{"mass=0.4 was not used: it is final"});
  const std::string text = read_text(dir / "Fall-lin.jl");
  CHECK(std::stod(text.substr(text.find("A = [") + 5)) == Catch::Approx(-0.2).epsilon(1e-4));
}

// A value that sets a size is given to another build, of a class that extends the model with it (#636): the built model
// takes no -override of one.
TEST_CASE("a run with another size builds again, and the built one is run again", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-sizes-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Plant.mo";
  const std::string text = R"(package Plant
  model Sizes
    parameter Integer n = 2;
    parameter Real k = 1;
    Real x[n](each start = 1, each fixed = true);
  equation
    assert(n < 4, "too many states");
    der(x) = -k * x;
  end Sizes;
  model Fed
    parameter Integer n = 2;
    input Real u;
    Real x[n](each start = 0, each fixed = true);
  equation
    der(x) = fill(u, n);
  end Fed;
end Plant;
)";
  std::ofstream(file) << text;
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto run = [&](const char* model, const json& overrides, bool rerun, const json& inputs = json::object()) {
    json r = op(omc,
                {{"op", "simulate"},
                 {"model", model},
                 {"stop", 1.0},
                 {"inputs", inputs},
                 {"overrides", overrides},
                 {"hand", json::array({"n"})},
                 {"rerun", rerun}},
                session);
    INFO(r.dump().substr(0, 2000));
    REQUIRE(r["ok"] == true);
    CHECK_FALSE(r["result"].contains("unused"));
    return r["result"];
  };
  const auto states = [](const json& result) {
    int n = 0;
    while (result["series"].contains("x[" + std::to_string(n + 1) + "]")) ++n;
    return n;
  };

  json r = run("Plant.Sizes", json::object(), false);
  CHECK(states(r) == 2);
  CHECK(r["builds"] == json{"n"});
  CHECK_FALSE(r["parameters"].contains("n"));
  r = run("Plant.Sizes", {{"n", 3}}, true);
  CHECK(states(r) == 3);
  CHECK(r["rebuilt"] == true);
  CHECK(r["over"] == json{{"n", 3}});
  CHECK(r["parameters"]["n"] == json{{"value", 3}});
  CHECK(r["kept"]["over"] == json{{"n", 3}});
  CHECK(r["kept"]["values"]["n"] == 3);
  // that build again: with the same size and another value nothing is compiled
  r = run("Plant.Sizes", {{"n", 3}, {"k", 2}}, true);
  CHECK(states(r) == 3);
  CHECK(r["rebuilt"] == false);
  CHECK(r["over"] == json{{"k", 2}, {"n", 3}});
  CHECK(r["series"]["x[3]"].back().get<double>() == Catch::Approx(std::exp(-2.0)).epsilon(1e-4));
  // one that comes to nothing has written over that build: it isn't run for the size it had
  op(omc, {{"op", "simulate"}, {"model", "Plant.Sizes"}, {"stop", 1.0}, {"overrides", {{"n", 4}}}, {"rerun", true}},
     session);
  r = run("Plant.Sizes", {{"n", 3}}, true);
  CHECK(states(r) == 3);
  CHECK(r["rebuilt"] == true);
  // the model's own value again takes its own build
  r = run("Plant.Sizes", json::object(), true);
  CHECK(states(r) == 2);
  CHECK(r["rebuilt"] == true);
  CHECK(r["over"] == json::object());
  // the first build of a model finds out, and builds once more
  const json u = {{"u", {{"kind", "constant"}, {"k", 2}}}};
  r = run("Plant.Fed", {{"n", 3}}, false, u);
  CHECK(states(r) == 3);
  CHECK(r["over"] == json{{"n", 3}});
  CHECK(r["series"]["x[3]"].back().get<double>() == Catch::Approx(2).epsilon(1e-4));
  r = run("Plant.Fed", {{"n", 3}}, true, u);
  CHECK(states(r) == 3);
  CHECK(r["rebuilt"] == false);
  CHECK(read_text(file) == text);
  fs::remove_all(dir);
}

// Two models with an input each are run as harnesses: the second one's build must not take the first one's place.
TEST_CASE("Re-simulate runs the model's own build after another model with inputs ran", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-harness-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Two.mo";
  std::ofstream(file) << R"(package Two
  model Once
    input Real u;
    parameter Real k = 1;
    output Real y;
  equation
    y = k * u;
  end Once;
  model Tenfold
    input Real u;
    parameter Real k = 1;
    output Real y;
  equation
    y = 10 * k * u;
  end Tenfold;
end Two;
)";
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const auto y = [&](const char* model, const json& overrides, bool rerun) {
    json r = op(omc,
                {{"op", "simulate"},
                 {"model", model},
                 {"stop", 1.0},
                 {"inputs", {{"u", {{"kind", "constant"}, {"k", 2}}}}},
                 {"overrides", overrides},
                 {"rerun", rerun}},
                session);
    INFO(r.dump().substr(0, 2000));
    REQUIRE(r["ok"] == true);
    CHECK(r["result"]["rebuilt"] == !rerun);
    return r["result"]["series"]["y"].back().get<double>();
  };
  CHECK(y("Two.Once", json::object(), false) == Catch::Approx(2));
  CHECK(y("Two.Tenfold", json::object(), false) == Catch::Approx(20));
  CHECK(y("Two.Once", {{"k", 3}}, true) == Catch::Approx(6));
  fs::remove_all(dir);
}

// The model's own setup, its __OpenModelica_simulationFlags (#646): omc stops at a fixed-step solver of a name it no
// longer has, and takes the annotation only when it is given no flags at all.
TEST_CASE("a model exports as a linear one with the setup that it keeps", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-own-flags-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Own.mo";
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  // at x, the linear model of der(x) = -k*x^2 has A = -2*k*x
  const auto linear = [&](const std::string& flags, const json& set, json* notes = nullptr) {
    std::ofstream(file) << "model Own\n  parameter Real k = 1;\n  parameter Boolean on = false;\n"
                           "  Real x(start = 2, fixed = true);\nequation\n  der(x) = if on then 0 else -k * x ^ 2;\n"
                        << (flags.empty() ? "" : "  annotation(__OpenModelica_simulationFlags(" + flags + "));\n")
                        << "end Own;\n";
    INFO(flags << " " << set.dump());
    REQUIRE(op(omc, {{"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
    const json r = op(omc,
                      {{"op", "transfer"},
                       {"mode", "export"},
                       {"kind", "linear"},
                       {"model", "Own"},
                       {"out", (dir / "Own-lin.jl").string()},
                       {"replace", true},
                       {"set", set}},
                      session);
    INFO(r.dump());
    REQUIRE(r["ok"] == true);
    if (notes) *notes = r["result"]["notes"];
    const std::string text = read_text(dir / "Own-lin.jl");
    return std::stod(text.substr(text.find("A = [") + 5));
  };
  const json none = json::object(), at = {{"x", "3"}};
  CHECK(linear("", none) == Catch::Approx(-4).epsilon(1e-4));
  for (const std::string solver : {"rungekutta", "heun", "impeuler", "trapezoid", "ida"})
    CHECK(linear("s = \"" + solver + "\"", none) == Catch::Approx(-4).epsilon(1e-4));
  // what OMEdit writes: a value that the shell must not read
  CHECK(linear(R"(lv = "LOG_STATS", outputFormat = "mat", s = "dassl", variableFilter = ".*")", none) ==
        Catch::Approx(-4).epsilon(1e-4));

  // its parameters count with an operating point as without one, whose values go before them
  json notes;
  const std::string five = R"~(s = "dassl", override = "k = 5, gone=1", noEventEmit = "()")~";
  CHECK(linear(five, none, &notes) == Catch::Approx(-20).epsilon(1e-4));
  CHECK(notes == json{"gone=1 was not used: the model has no parameter of this name"});
  CHECK(linear(five, {{"k", "2"}}) == Catch::Approx(-8).epsilon(1e-4));
  CHECK(linear(R"(override = "k=5")", at) == Catch::Approx(-30).epsilon(1e-4));
  CHECK(linear(R"(override = "on=true")", at) == Catch::Approx(0).margin(1e-9));
}

// A page's name of a class goes into a call to omc, so what is no Modelica name goes into none.
TEST_CASE("what is no Modelica name is refused before omc sees it, by every op", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  // the table of ops(), as server.cpp has it (as the guest's table is checked, shared_test.cpp)
  const std::string server = read_text(fs::path(ARTICULA_TEST_DATA) / ".." / ".." / "src" / "server.cpp");
  static const std::regex row(R"re(\{"([a-z_]+)", \{\.run)re");
  std::vector<std::string> table;
  for (std::sregex_iterator it(server.begin(), server.end(), row), end; it != end; ++it) table.push_back((*it)[1]);
  REQUIRE(table.size() > 60);  // the reading of server.cpp still finds them
  const std::set<std::string> take_a_class{"build_fresh", "catch_up", "check_model",       "components", "diagram",
                                           "draw",        "export",   "generate",          "icon",       "inputs",
                                           "parts",       "put_back", "instantiate_model", "save",       "set_graphic",
                                           "set_icon",    "simulate", "transfer",          "uses",       "set_diagram"};
  const SetEnv none("PAPERBOAT_BIN", "/nonexistent/paperboat");  // no op starts a program
  const fs::path dir = fs::temp_directory_path() / ("articula-names-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Names.mo";
  std::ofstream(file) << "package Names\n  model 'Odd name'\n    Real x = 1;\n  end 'Odd name';\nend Names;\n";
  mo::Omc omc(in_tmp());
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  // what a new session of omc would not have: a class that comes from no file
  REQUIRE(omc.call("loadString(\"model Marker end Marker;\")") == "true");
  const auto same_session = [&] { return omc.call("getClassRestriction(Marker)") == "\"model\""; };

  for (const std::string name : {"Plain,Acts", "Names) list(Names", "end", "Names.model", "A B", "'a\tb'", "'é'"}) {
    for (const std::string& each : table) {
      if (each == "close_workspace") continue;  // it takes no name, and ends the session itself
      json request{{"id", 2}, {"op", each}, {"mode", "serve"}, {"source", file.string()}, {"dry", true}};
      for (const char* key : {"model", "class", "package", "name", "newName", "within", "base"}) request[key] = name;
      const json said = op(omc, request, session);
      INFO(each << " " << name << " " << said.dump().substr(0, 300));
      if (take_a_class.contains(each)) CHECK(said.value("msg", "") == "articula.msg.bad-request");
      CHECK(said.value("msg", "") != "articula.msg.omc-restarts");
      REQUIRE(same_session());
    }
  }
  // the omc op: the class an edit names goes into calls of the server's own
  for (const std::string name : {"end", "Names.model", "A B", "'é'"}) {
    for (const std::string& expr : {"setParameterValue(" + name + ", k, 1)", "deleteComponent(x, " + name + ")",
                                    "setElementAnnotation(" + name + ".x, $Code(Dialog()))"}) {
      const json said = op(omc, {{"id", 3}, {"op", "omc"}, {"expr", expr}}, session);
      INFO(expr << " " << said.dump().substr(0, 300));
      CHECK(said.value("msg", "") == "articula.msg.bad-request");
      REQUIRE(same_session());
    }
    // a part asked for by a name that is none is omc's to answer, as it stands
    for (const std::string& expr :
         {"getElementAnnotation(" + name + ".x)", "getElementAnnotation(Names." + name + ")"}) {
      const json said = op(omc, {{"id", 4}, {"op", "omc"}, {"expr", expr}}, session);
      INFO(expr << " " << said.dump().substr(0, 300));
      CHECK(said.value("msg", "") != "articula.msg.omc-restarts");
      REQUIRE(same_session());
    }
  }
  // what is a name still gets through: a quoted one, and one from the top
  for (const json& request :
       {json{{"op", "components"}, {"class", "Names.'Odd name'"}},
        json{{"op", "diagram"}, {"class", "Names.'Odd name'"}}, json{{"op", "parts"}, {"package", "Names"}},
        json{{"op", "icon"}, {"class", ".Modelica.Blocks.Math.Gain"}}}) {
    const json said = op(omc, request, session);
    INFO(request.dump() << " " << said.dump().substr(0, 300));
    CHECK(said["ok"] == true);
  }
  // a file that can't be read, with a name of no class, is shown under one that is: the window's requests are taken
  const fs::path odd = dir / "2-my tank.mo";
  std::ofstream(odd) << "model Tank Real x = ; end Tank;\n";
  const json opened = op(omc, {{"id", 5}, {"op", "open"}, {"file", odd.string()}, {"unread", true}}, session);
  INFO(opened.dump().substr(0, 400));
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["model"] == "_2_my_tank");
  const json drawn =
      op(omc, {{"id", 6}, {"op", "draw"}, {"model", opened["result"]["model"]}, {"text", ""}, {"edit", json::object()}},
         session);
  CHECK(drawn["error"].get<std::string>().find("not a model Articula may edit") == std::string::npos);
  REQUIRE(same_session());
  fs::remove_all(dir);
}

// What a share's guest types is written into the file, as another program's work is, and the window reads it in its own
// time: a run or an export asked before it has must not give what was read earlier.
TEST_CASE("the window's server runs, and writes out, the files as they are by then", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir =
      fs::temp_directory_path() /
      ("articula-since-" + std::to_string(std::chrono::system_clock::now().time_since_epoch().count()));
  fs::create_directories(dir);
  const fs::path file = dir / "Ramp.mo", gain = dir / "Gain.mo", other = dir / "Other.mo";
  const auto write = [](const fs::path& at, const std::string& text) { std::ofstream(at) << text; };
  const auto ramp = [&](const std::string& more) {
    write(file, "model Ramp\n  parameter Real k = 1;\n  Gain g;\n  Real x(start = 0, fixed = true);\n" + more +
                    "equation\n  der(x) = k * g.y;\nend Ramp;\n");
  };
  ramp("");
  write(gain, "model Gain\n  Real y = 1;\nend Gain;\n");
  write(other, "model Other\n  Real z = 1;\nend Other;\n");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(op(omc, {{"id", 1}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"id", 2}, {"op", "open"}, {"file", other.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"id", 3}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
  const auto run = [&] {
    json reply = op(omc, {{"id", 4}, {"op", "simulate"}, {"model", "Ramp"}, {"from", file.string()}, {"stop", 1.0}});
    INFO(reply.dump());
    return reply;
  };
  const auto flat = [&] {
    return op(omc, {{"id", 5},
                    {"op", "transfer"},
                    {"mode", "export"},
                    {"kind", "flat"},
                    {"model", "Ramp"},
                    {"from", file.string()},
                    {"out", "Ramp.flat.mo"},
                    {"replace", true}});
  };

  // nobody asks to catch up: the file of the model, and one it names, are read all the same
  ramp("  Real twice = 2 * x;\n");
  json reply = run();
  REQUIRE(reply["ok"] == true);
  CHECK(reply["result"]["series"].contains("twice"));
  write(gain, "model Gain\n  Real y = 3;\nend Gain;\n");
  reply = run();
  REQUIRE(reply["ok"] == true);
  CHECK(reply["result"]["series"]["x"].back().get<double>() == Catch::Approx(3.0));
  ramp("  Real thrice = 3 * x;\n");
  reply = flat();
  REQUIRE(reply["ok"] == true);
  CHECK(read_text(dir / "Ramp.flat.mo").find("thrice") != std::string::npos);

  // half typed: said, and nothing runs or is written with the text read before
  ramp("  Real half = \n");
  reply = run();
  CHECK(reply["ok"] == false);
  CHECK(reply.value("msg", "") == "articula.msg.run-unreadable");
  CHECK(reply.value("error", "").find("Ramp.mo") != std::string::npos);
  CHECK(flat().value("msg", "") == "articula.msg.run-unreadable");
  ramp("");
  CHECK(run()["ok"] == true);
  write(gain, "model Gain\n  Real y = \nend Gain;\n");
  reply = run();
  CHECK(reply.value("msg", "") == "articula.msg.run-unreadable");
  CHECK(reply.value("error", "").find("Gain.mo") != std::string::npos);
  write(gain, "model Gain\n  Real y = 1;\nend Gain;\n");
  // one that the run doesn't read holds up nothing
  write(other, "model Other\n  Real z = \nend Other;\n");
  CHECK(run()["ok"] == true);

  // what the window holds unsaved is what runs, whatever the file says meanwhile
  REQUIRE(op(omc, {{"id", 6}, {"op", "omc"}, {"expr", "setParameterValue(Ramp, k, 5)"}})["ok"] == true);
  ramp("  Real later = x;\n");
  reply = run();
  REQUIRE(reply["ok"] == true);
  CHECK(reply["result"]["series"]["x"].back().get<double>() == Catch::Approx(5.0));
  CHECK_FALSE(reply["result"]["series"].contains("later"));

  op(omc, {{"id", 7}, {"op", "close_workspace"}});
  std::error_code ec;
  fs::remove_all(dir, ec);
}

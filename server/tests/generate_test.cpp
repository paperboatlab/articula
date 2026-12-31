// The station generator and export: expressions as C++, station names, .pst packages, the path choice, check.
#include "support.hpp"

#include "../src/ops.hpp"
#include "../src/run_flags.hpp"

TEST_CASE("a matrix's element is overridden by its name, comma and all", "[modelica]") {
  CHECK(mo::override_list({{"R[1,2]", 2}, {"k", "3"}}) == "R[1,2]=2,k=3");
  CHECK(mo::names_in("R[1,2]=2, k = 3") == std::vector<std::string>{"R[1,2]=2", "k=3"});
  CHECK_THROWS(mo::override_list({{"k,R[1]", 2}}));
}

TEST_CASE("Modelica expressions become C++", "[modelica]") {
  auto name = [](std::string_view n, bool der) { return (der ? "d_" : "") + std::string(n == "load.w" ? "w" : n); };
  CHECK(mo::to_cpp("1/2", name) == "(1.0 / 2.0)");  // Modelica's / is real division
  CHECK(mo::to_cpp("-a^2", name) == "(-std::pow(a, 2.0))");
  CHECK(mo::to_cpp("(-shaft.tau) / load.J", name) == "((-shaft.tau) / load.J)");
  CHECK(mo::to_cpp("1.0 / (x + -1.0)", name) == "(1.0 / (x + (-1.0)))");  // omc's unary minus after an operator
  CHECK(mo::to_cpp("a * -b ^ 2", name) == "(a * (-std::pow(b, 2.0)))");
  CHECK(mo::to_cpp("der(load.w) + time", name) == "(d_w + t)");
  CHECK(mo::to_cpp("if x > 0.5 then -x elseif x < 0 then 0 else 2.0 * x", name) ==
        "((x > 0.5) ? (-x) : ((x < 0.0) ? 0.0 : (2.0 * x)))");
  CHECK(mo::to_cpp("noEvent(abs(x)) + max(a, 1e-3)", name) == "(std::abs(x) + std::max(a, 1e-3))");
  CHECK(mo::to_cpp("t.y[1] * .5", name) == "(t.y[1] * 0.5)");
  CHECK_THROWS_AS(mo::to_cpp("pre(z) + 1", name), mo::GenerateError);
  CHECK_THROWS_AS(mo::to_cpp("a .+ b", name), mo::GenerateError);
}

// The stations shipped in examples/ as generate writes them: each announces its station.toml name as its engine
// (articula#180), and imports only packages Simplicial has.
TEST_CASE("the example stations announce their own names", "[modelica]") {
  const fs::path examples = fs::path(ARTICULA_TEST_DATA) / ".." / ".." / ".." / "examples";
  int stations = 0;
  for (const auto& entry : fs::directory_iterator(examples)) {
    if (!fs::is_regular_file(entry.path() / "station.toml")) continue;
    ++stations;
    INFO(entry.path().filename().string());
    const auto station = toml::parse_file((entry.path() / "station.toml").string());
    const auto name = station["station"]["name"].value<std::string>();
    REQUIRE(name);
    const std::string main = read_text(entry.path() / "main.cpp");
    // a generated station's main reads its name from model.json
    CHECK(main.find(".engine = about.name") != std::string::npos);
    CHECK(nlohmann::json::parse(read_text(entry.path() / "model.json"))["name"] == *name);
    CHECK(main.find(".engine = \"cpp-") == std::string::npos);
    const auto desc = toml::parse_file((entry.path() / "descriptor.toml").string());
    if (const auto* imports = desc["import"].as_array())
      for (const auto& p : *imports) CHECK(p.value<std::string>() != "control");  // continuous, since Simplicial 0.1
  }
  CHECK(stations > 0);
}

TEST_CASE("station names come from the class's short name", "[modelica]") {
  CHECK(mo::station_name("DCMotor") == "dc-motor");
  CHECK(mo::station_name("Modelica.Mechanics.Rotational.Components.Inertia") == "inertia");
  CHECK(mo::station_name("PIDController") == "pid-controller");
  CHECK(mo::station_name("mass_spring") == "mass-spring");
}

TEST_CASE("a station exported again loses the native line an FMU-path export wrote (#186)", "[modelica]") {
  const std::string toml = "# mine\n[station]\nformat = 0\nname = \"ends\"\nport = 51311 # my port\n";
  // Articula 0.2 and 0.3 wrote it under [station]; the user's lines stay
  CHECK(mo::without_native(
            "# mine\n[station]\nnative = \"Ends takes the FMU path, which can't be packed into a .pst\"\nformat = 0\n"
            "name = \"ends\"\nport = 51311 # my port\n") == toml);
  CHECK(mo::without_native(toml) == toml);
  CHECK(mo::without_native("[station]\nnative = \"a\"\nnative = \"b\"\nformat = 0") == "[station]\nformat = 0");
}

TEST_CASE("a .pst is read member by member, never outside itself (#186)", "[modelica]") {
  const fs::path dir = fs::temp_directory_path() / "articula-read-pst-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  write_pst(dir / "old.pst", {{"PACKAGE.json", "{}"},
                              {"station.toml", "[station]\n"},
                              {"modelica/Decay.mo", "model Decay end Decay;"},
                              {"fmu/Decay.fmu", std::string(1000, 'x')}});
  const auto all = mo::read_pst(dir / "old.pst", [](const std::string&) { return true; });
  CHECK(all.size() == 4);
  CHECK(all.at("modelica/Decay.mo") == "model Decay end Decay;");
  CHECK(all.at("fmu/Decay.fmu") == std::string(1000, 'x'));
  CHECK(mo::read_pst(dir / "old.pst", [](const std::string& n) { return n.ends_with(".mo"); }).size() == 1);
  write_pst(dir / "bare.pst", {{"station.toml", "[station]\n"}});
  CHECK_THROWS_WITH(mo::read_pst(dir / "bare.pst", [](const std::string&) { return true; }),
                    Catch::Matchers::EndsWith("isn't a station package (.pst): no PACKAGE.json"));
  write_pst(dir / "out.pst", {{"PACKAGE.json", "{}"}, {"modelica/../../x.mo", "x"}});
  CHECK_THROWS_WITH(mo::read_pst(dir / "out.pst", [](const std::string&) { return false; }),
                    Catch::Matchers::EndsWith("has a member outside the package (modelica/../../x.mo)"));
  std::ofstream(dir / "text.pst") << "not a zip";
  CHECK_THROWS_WITH(mo::read_pst(dir / "text.pst", [](const std::string&) { return true; }),
                    Catch::Matchers::EndsWith("isn't a station package (.pst): not a zip"));
  fs::remove_all(dir);
}

// export --from-pst (F6, #186): what it refuses before omc runs
TEST_CASE("export --from-pst refuses a package with no Modelica source, and another's file (#186)", "[modelica]") {
  const fs::path dir = fs::temp_directory_path() / "articula-from-pst-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc;  // never started
  write_pst(dir / "py.pst", {{"PACKAGE.json", "{}"}, {"station.toml", "[station]\n"}, {"domain/x.py", ""}});
  CHECK_THROWS_WITH(mo::export_from_pst(omc, dir / "py.pst"),
                    Catch::Matchers::EndsWith(
                        "py.pst carries no Modelica source (modelica/<Model>.mo): it wasn't exported by Articula"));
  write_pst(dir / "two.pst", {{"PACKAGE.json", "{}"}, {"modelica/A.mo", ""}, {"modelica/B.mo", ""}});
  CHECK_THROWS_WITH(mo::export_from_pst(omc, dir / "two.pst"),
                    Catch::Matchers::ContainsSubstring("more than one Modelica source"));
  CHECK_THROWS_WITH(mo::export_from_pst(omc, dir / "none.pst"), Catch::Matchers::EndsWith("none.pst: no such file"));
  // another file at --out: said, nothing written, unless --replace
  std::ofstream(dir / "new.pst") << "mine";
  CHECK(mo::export_from_pst(omc, dir / "py.pst", dir / "new.pst").value("exists", "") == (dir / "new.pst").string());
  CHECK(read_text(dir / "new.pst") == "mine");
  // in place, an earlier migration's <name>.old.pst: said, kept, unless --replace
  std::ofstream(dir / "py.old.pst") << "the first";
  CHECK(mo::export_from_pst(omc, dir / "py.pst").value("exists", "") == (dir / "py.old.pst").string());
  CHECK(read_text(dir / "py.old.pst") == "the first");
  CHECK(fs::exists(dir / "py.pst"));
  fs::remove_all(dir);
}

// QA 0.4.0 B2: a second conversion in place kept its old package over the first's, the original FMU one: a backup is
// never written over; the first stays <name>.old.pst, the later ones are numbered
TEST_CASE("export --from-pst in place never writes over an old package it kept", "[modelica]") {
  const fs::path dir = fs::temp_directory_path() / "articula-keep-old-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "M.pst") << "the original";
  CHECK(mo::keep_old(dir / "M.pst") == dir / "M.old.pst");
  std::ofstream(dir / "M.pst") << "the first conversion";
  CHECK(mo::keep_old(dir / "M.pst") == dir / "M.old-2.pst");
  std::ofstream(dir / "M.pst") << "the second";
  CHECK(mo::keep_old(dir / "M.pst") == dir / "M.old-3.pst");
  CHECK(read_text(dir / "M.old.pst") == "the original");
  CHECK(read_text(dir / "M.old-2.pst") == "the first conversion");
  CHECK(read_text(dir / "M.old-3.pst") == "the second");
  CHECK(read_text(dir / "M.pst") == "the second");  // a copy: the package is in place until the new one is
  fs::remove_all(dir);
}

TEST_CASE("a station keeps its model's asserts, and the export names the line of one it can't", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-asserts-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Tank.mo") << R"(model Tank "Water in a tank"
  parameter Real area = 1; parameter Real wide = 2 * area, deep = 3 * area;
  Real h(start = 1, fixed = true);
  input Real u;
  output Real y = h;
  Modelica.Electrical.Analog.Basic.Resistor r(R = 2) "a part with an assert of its own";
  Modelica.Electrical.Analog.Basic.Ground g;
  Modelica.Electrical.Analog.Sources.ConstantVoltage v(V = 1);
equation
  connect(v.p, r.p);
  connect(v.n, r.n);
  connect(g.p, v.n);
  wide*der(h) = u - h;
  assert(h < 2, "the tank overflows");
  assert(area > 0, "the area must be positive");
  assert(h > 0.1,
    "nearly empty: " + String(h), AssertionLevel.warning);
end Tank;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Tank.mo", .out = dir / "tank-cpp", .dry = true});
  const std::string& code = r.files.at("domain/model.cpp");
  INFO(code);
  CHECK(code.find("end_run(t, std::string(\"the tank overflows\"))") != std::string::npos);
  CHECK(code.find("throw std::runtime_error(std::string(\"the area must be positive\"))") != std::string::npos);
  CHECK(code.find("Temperature outside scope of model!") != std::string::npos);
  CHECK(code.find("nearly empty") == std::string::npos);
  // what an export says beside it: the parameters that are no props, and the check
  REQUIRE(r.left_out.size() == 2);
  CHECK(r.left_out[0] == "parameters deep, wide are computed, not props");
  CHECK(r.left_out[1].starts_with("the station doesn't check assert(h > 0.1, "));
  CHECK(r.left_out[1].ends_with(", line 16 of Tank.mo: a station shows no warnings"));
  for (const auto& one : r.left_out) CHECK(std::ranges::count(r.notices, one) == 1);
  fs::remove_all(dir);
}

TEST_CASE("generate picks the ODE path when it can and says why when it can't", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "paperboat-modelica-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  {
    std::ofstream(dir / "Damped.mo") << R"(partial model Damped
  parameter Real b = 1;
protected
  parameter Real c = 1;
end Damped;
)";
    std::ofstream(dir / "Decay.mo") << R"(model Decay "First-order decay with a probe"
  parameter Real k(unit = "1/s") = 2 "Rate";
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y(unit = "m");
  Real x(start = 1, fixed = true, unit = "m");
  Real rate = k * x annotation(__paperboat(probe = true)), twice = 2 * rate;  // the first of the two (#575)
  extends Damped;
protected
  parameter Real g = 1 "a private variable: computed inside, not a prop";
equation
  der(x) = u - k * g * b * c * x;
  y = x;
end Decay;
)";
    std::ofstream(dir / "Bounce.mo") << R"(model Bounce
  Real h(start = 1, fixed = true); Real v(start = 0, fixed = true);
equation
  der(h) = v; der(v) = -9.81;
  when h < 0 then reinit(v, -0.8 * pre(v)); end when;
end Bounce;
)";
  }
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Decay.mo", .out = dir / "decay-cpp"});
  CHECK(r.path == "ode");
  CHECK(r.name == "decay");
  const std::string domain = [&] {
    std::ifstream in(dir / "decay-cpp" / "domain" / "model.cpp");
    return std::string(std::istreambuf_iterator<char>(in), {});
  }();
  CHECK(domain.find("class Station final : public paperboat::NumericModel") != std::string::npos);
  // the values are model.json's, the code reads them by name
  const auto about = nlohmann::json::parse(read_text(dir / "decay-cpp" / "model.json"));
  CHECK(about["name"] == "decay");
  CHECK(about["numbers"]["prop k"] == 2.0);
  CHECK(about["numbers"]["prop x_start"] == 1.0);
  CHECK(about["numbers"]["g"] == 1.0);
  CHECK(domain.find(R"({.id = "k", .default_value = of("prop k"), .unit = "1/s"})") != std::string::npos);
  CHECK(domain.find(R"({.id = "x_start", .default_value = of("prop x_start"), .unit = "m"})") != std::string::npos);
  CHECK(domain.find(R"({.id = "g")") == std::string::npos);
  // of the class it extends: the public one is a prop, the private one isn't
  CHECK(domain.find(R"({.id = "b")") != std::string::npos);
  CHECK(domain.find(R"({.id = "c")") == std::string::npos);
  CHECK(domain.find(R"(p_.g = of("g");)") != std::string::npos);
  CHECK(domain.find(R"(.outputs = {{"y", "signal", "m"}, {"rate", "signal", ""}})") != std::string::npos);
  CHECK(domain.find(".view = {.icon = nlohmann::json::parse(") != std::string::npos);
  CHECK(about["connectors"].contains("RealInput"));
  CHECK(about["connectors"].contains("RealOutput"));
  CHECK(fs::is_regular_file(dir / "decay-cpp" / "descriptor.toml"));
  CHECK(fs::is_regular_file(dir / "decay-cpp" / "modelica" / "Decay.mo"));
  const auto desc = toml::parse_file((dir / "decay-cpp" / "descriptor.toml").string());
  const auto* conns = desc["connectors"].as_table();
  REQUIRE(conns != nullptr);
  CHECK(conns->contains("RealInput"));
  CHECK(conns->contains("RealOutput"));
  CHECK(desc["connectors"]["RealInput"]["handle"].value<std::string>() == "triangle");
  CHECK(desc["connectors"]["RealInput"]["kind"].value<std::string>() == "input");
  CHECK(desc["connectors"]["RealOutput"]["handle"].value<std::string>() == "circle");
  CHECK(desc["connectors"]["RealOutput"]["kind"].value<std::string>() == "output");
  // The engine the station announces is its station.toml name: Simplicial's page compares them when it opens a
  // saved flow, and a mismatch started copy after copy of the station (articula#180).
  const auto station = toml::parse_file((dir / "decay-cpp" / "station.toml").string());
  const auto name = station["station"]["name"].value<std::string>();
  REQUIRE(name == "decay");
  CHECK(read_text(dir / "decay-cpp" / "main.cpp").find("paperboat::main({.engine = about.name,") != std::string::npos);

  // a when-clause takes the ODE path (F3b, #183): its reinit, among omc's simple equations, from the flat model
  const auto bounce = mo::generate(omc, {.source = dir / "Bounce.mo", .out = dir / "bounce-cpp", .dry = true});
  CHECK(bounce.files.at("domain/model.cpp").find("xr[1] = ") != std::string::npos);
  CHECK(mo::check(omc, dir / "Bounce.mo", "Bounce").ok);
  fs::remove_all(dir);
}

TEST_CASE("check finds a class inside a package and loads no MSL it doesn't use (#47)", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-package-check-test";
  fs::remove_all(dir);
  fs::create_directories(dir / "Basics" / "Interfaces");
  std::ofstream(dir / "Basics" / "package.mo") << "package Basics\nend Basics;\n";
  std::ofstream(dir / "Basics" / "package.order") << "Interfaces\nTank\nLoop\n";
  std::ofstream(dir / "Basics" / "Interfaces" / "package.mo")
      << "within Basics;\npackage Interfaces\nend Interfaces;\n";
  std::ofstream(dir / "Basics" / "Interfaces" / "package.order") << "Port\n";
  std::ofstream(dir / "Basics" / "Interfaces" / "Port.mo")
      << "within Basics.Interfaces;\nconnector Port\n  Real p;\n  flow Real q;\nend Port;\n";
  std::ofstream(dir / "Basics" / "Tank.mo") << R"(within Basics;
model Tank
  parameter Real area = 2;
  Real h(start = 1, fixed = true);
  Interfaces.Port port;
equation
  area * der(h) = port.q;
  port.p = h;
end Tank;
)";
  std::ofstream(dir / "Basics" / "Loop.mo") << R"(within Basics;
model Loop
  Tank tank;
  Real inflow;
equation
  inflow = 0.5 * tank.port.p;
end Loop;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::check(omc, dir / "Basics" / "Loop.mo", "");
  INFO(r.message);
  CHECK(r.ok);
  CHECK(r.model == "Basics.Loop");
  CHECK(r.message.find("Modelica") == std::string::npos);
  CHECK(r.message.find("Curl") == std::string::npos);
  const auto names = mo::parse_value(omc.call("getClassNames()"));
  CHECK(
      std::none_of(names.items.begin(), names.items.end(), [](const mo::OmValue& v) { return v.atom == "Modelica"; }));
  CHECK(mo::check(omc, dir / "Basics" / "Tank.mo", "Basics.Tank").ok);
  CHECK(mo::import_model(omc, dir / "Basics" / "Tank.mo", "").to_json().is_object());  // `articula icon` too
  fs::remove_all(dir);
}

TEST_CASE("a parameter bound to a prop follows it, though omc folds the prop as structural (#179)", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-bound-param-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  // As MSL's LimPID: limiter.uMax = yMax = umax, and an if-equation checks a start value against yMax, so omc's
  // front end evaluates yMax as structural and folds umax with it. r decides a conditional component: it must
  // be evaluated, so it can't be a prop.
  const std::string source = R"(model Clamp
  parameter Real umax(unit = "V", min = 0) = 24 "Limit";
  parameter Real lim = umax "Bound to umax";
  parameter Real r = 2 "Decides the structure";
  input Real u;
  output Real y;
  Real x(start = 0, fixed = true);
  Real w = 1 if r > 1;
equation
  if lim < 0 then
    assert(false, "the limit is negative");
  end if;
  der(x) = u - x;
  y = lim * x;
end Clamp;
)";
  std::ofstream(dir / "Clamp.mo") << source;
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Clamp.mo", .out = dir / "clamp-cpp"});
  CHECK(r.path == "ode");
  const std::string domain = read_text(dir / "clamp-cpp" / "domain" / "model.cpp");
  INFO(domain);
  CHECK(domain.find(R"({.id = "umax", .default_value = of("prop umax"), .unit = "V"})") !=
        std::string::npos);  // modifiers kept
  CHECK(domain.find("p_.umax = get_or(in, \"umax\");") != std::string::npos);
  CHECK(domain.find("p_.lim = p_.umax;") != std::string::npos);  // not the folded 24.0
  CHECK(domain.find(R"({.id = "r")") == std::string::npos);
  const auto named = [&](std::string_view what) {
    return std::any_of(r.notices.begin(), r.notices.end(),
                       [&](const std::string& n) { return n.find(what) != std::string::npos; });
  };
  CHECK(named("parameter r = 2"));
  CHECK_FALSE(named("parameter umax"));
  // The model itself is as it was: in omc and on disk.
  CHECK(read_text(dir / "Clamp.mo") == source);
  CHECK(mo::parse_value(omc.call("list(Clamp)")).atom.find("Evaluate") == std::string::npos);
  const auto names = mo::parse_value(omc.call("getClassNames()"));
  CHECK(std::none_of(names.items.begin(), names.items.end(), [](const mo::OmValue& v) {
    return v.atom.find("Clamp") != std::string::npos && v.atom != "Clamp";
  }));
  fs::remove_all(dir);
}

// Export station shows, under its settings, what the inputs op says: the same parameters as the station it exports has.
TEST_CASE("inputs names the settings a model gets from its parts, as the station has them", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  const fs::path dir = fs::temp_directory_path() / "articula-part-settings-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  // Parts that set values of their own: a number, arrays, an expression omc folds, and LimPID's yMax, which is final
  // inside the limiter and so is no setting.
  std::ofstream(dir / "Rig.mo") << R"(model Rig
  Modelica.Electrical.Analog.Basic.Resistor motor(R = 8);
  Modelica.Blocks.Continuous.TransferFunction lag(b = {2}, a = {0.5, 1});
  Modelica.Blocks.Math.Gain amp(k = 2*3);
  Modelica.Blocks.Continuous.LimPID pid(k = 4, Ti = 0.5, yMax = 10,
    controllerType = Modelica.Blocks.Types.SimpleController.PI);
  Modelica.Electrical.Analog.Sources.SignalVoltage source;
  Modelica.Electrical.Analog.Basic.Ground ground;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  connect(pid.u_s, u);
  connect(pid.u_m, lag.y);
  connect(pid.y, amp.u);
  connect(amp.y, source.v);
  connect(source.p, motor.p);
  connect(motor.n, source.n);
  connect(source.n, ground.p);
  lag.u = motor.v;
  y = lag.y;
end Rig;
)";
  mo::Omc omc(in_tmp());
  mo::generate(omc, {.source = dir / "Rig.mo", .model = "Rig", .out = dir / "rig-cpp"});
  std::map<std::string, double> station;
  const auto written = nlohmann::json::parse(read_text(dir / "rig-cpp" / "model.json"));
  for (const auto& [key, value] : written.at("numbers").items())
    if (key.starts_with("prop ")) station[key.substr(5)] = value.get<double>();

  mo::load_file(omc, dir / "Rig.mo");
  const auto reply = mo::op_inputs(omc, {{"model", "Rig"}});
  std::map<std::string, double> listed;
  for (const auto& one : reply.at("parts")) {
    const std::string name = one.at("name");
    CHECK(one.at("part") == name.substr(0, name.find('.')));
    listed[name] = one.at("value").get<double>();
  }
  CHECK(listed == station);
  CHECK(station.size() == 7);
  CHECK(reply.at("parts").at(0).at("unit") == "Ohm");
  fs::remove_all(dir);
}

// An export omc stops in the middle (cancelled, timed out, shut down) once the copy exists: the copy's cleanup
// can't reach omc either, and must not end the server; the export fails with omc's reason (#179's review).
TEST_CASE("an export stopped after its unfolded copy exists fails cleanly", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-stopped-export-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Held.mo") << R"(model Held
  parameter Real umax = 24;
  parameter Real lim = umax;
  Real x(start = 0, fixed = true);
equation
  if lim < 0 then
    assert(false, "the limit is negative");
  end if;
  der(x) = lim - x;
end Held;
)";
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(" + mo::quote(fs::absolute(dir / "Held.mo").generic_string()) + ")") == "true");
  bool stopped = false;
  // Live: the export lists the class after "generate", so omc's next call is the one that fails.
  const auto stop = [&](std::string_view stage, double) {
    if (stage == "generate" && !stopped) stopped = true, omc.shutdown();
  };
  CHECK_THROWS_WITH(
      mo::generate(
          omc, {.source = dir / "Held.mo", .model = "Held", .out = dir / "held-cpp", .live = true, .progress = stop}),
      Catch::Matchers::ContainsSubstring("shutting down"));
  CHECK(stopped);
  fs::remove_all(dir);
}

// The station module through `paperboat module build` (paperboat#300): a stand-in paperboat (PAPERBOAT_BIN), as the
// real one needs podman and the build image.
TEST_CASE("an export builds the station module with paperboat module build, else says why", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-module-test";
  fs::remove_all(dir);
  const fs::path bin = dir / "paperboat", station = dir / "station", log = dir / "module.log",
                 calls = dir / "calls.txt";
  fs::create_directories(station);
  // PAPERBOAT_BIN as it was, back whatever happens (a failed REQUIRE included), so later tests don't see ours
  struct Env {
    std::optional<std::string> was =
        std::getenv("PAPERBOAT_BIN") ? std::optional<std::string>(std::getenv("PAPERBOAT_BIN")) : std::nullopt;
    ~Env() { was ? setenv("PAPERBOAT_BIN", was->c_str(), 1) : unsetenv("PAPERBOAT_BIN"); }
  } const env;
  const auto paperboat = [&](const std::string& body) {
    std::ofstream(bin) << "#!/usr/bin/env bash\necho \"$*\" >> " << calls.string() << "\n" << body;
    fs::permissions(bin, fs::perms::owner_all);
  };
  setenv("PAPERBOAT_BIN", bin.c_str(), 1);

  // built: in the image, by paperboat, where pack takes it; its output streamed
  paperboat(
      "mkdir -p \"$3/build-wasm\"\necho \"building $3's module in the build image…\" >&2\nprintf wasm > "
      "\"$3/build-wasm/station.wasm\"\n"
      "echo '{\"abi\": 1}' > \"$3/build-wasm/station.wasm.json\"\necho \"$3/build-wasm/station.wasm\"\n");
  std::vector<std::string> lines;
  mo::ModuleBuild b = mo::build_station_module(station, log, [&](const std::string& l) { lines.push_back(l); });
  CHECK(b.built);
  CHECK(b.note.empty());
  CHECK(read_text(calls) == "module build " + station.string() + "\n");  // no compiler, CMake or engine sources here
  CHECK(fs::exists(station / "build-wasm" / "station.wasm"));
  CHECK(std::find(lines.begin(), lines.end(), "building " + station.string() + "'s module in the build image…") !=
        lines.end());

  // no podman or docker: the note says what paperboat said, the cause and the fix
  paperboat(
      "echo \"paperboat: a station's module is built in Paperboat's build image, which needs podman or docker, and "
      "neither is "
      "here: install podman (podman.io), then try again\" >&2\nexit 1\n");
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note,
             Catch::Matchers::StartsWith("no station module: a station's module is built in Paperboat's build image"));
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("install podman"));
  CHECK_FALSE(fs::exists(station / "build-wasm"));  // the earlier module isn't packed as this export's

  // PAPERBOAT_BACKENDS leaves no backend it can use: paperboat's message is followed by the daemon's own line, and
  // the note is still paperboat's, not that last line
  paperboat(
      "printf '%s\\n%s\\n' \"paperboat: a station's module is built in Paperboat's build image, which needs podman or "
      "docker, and "
      "neither is here: install podman (podman.io), then try again\" '(runtime paperboat-runtime-wasm-build: no "
      "backend can run it)' >&2\n"
      "exit 1\n");
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note,
             Catch::Matchers::StartsWith("no station module: a station's module is built in Paperboat's build image"));
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("install podman"));

  // a failed build leaves nothing half-built
  paperboat(
      "mkdir -p \"$3/build-wasm\"\necho half > \"$3/build-wasm/station.wasm\"\necho 'paperboat: the module "
      "didn'\"'\"'t build (exit 1)' >&2\nexit 1\n");
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("didn't build"));
  CHECK_FALSE(fs::exists(station / "build-wasm"));

  // stopped (#651): it and what it started end at once, and nothing half-built is left
  paperboat("mkdir -p \"$3/build-wasm\"\necho half > \"$3/build-wasm/station.wasm\"\necho building\nsleep 60\n");
  std::stop_source stop;
  const auto began = std::chrono::steady_clock::now();
  b = mo::build_station_module(
      station, log, [&](const std::string& l) { l == "building" && stop.request_stop(); }, stop.get_token());
  CHECK_FALSE(b.built);
  CHECK(std::chrono::steady_clock::now() - began < std::chrono::seconds(20));
  CHECK_FALSE(fs::exists(station / "build-wasm"));

  // one that misses the first signal, as macOS lets a program that is being started, ends with a later one
  paperboat("trap 'trap - TERM' TERM\necho building\nfor i in $(seq 60); do sleep 1; done\n");
  std::stop_source again;
  const auto since = std::chrono::steady_clock::now();
  b = mo::build_station_module(
      station, log, [&](const std::string& l) { l == "building" && again.request_stop(); }, again.get_token());
  CHECK_FALSE(b.built);
  CHECK(std::chrono::steady_clock::now() - since < std::chrono::seconds(20));

  // no paperboat at all
  setenv("PAPERBOAT_BIN", (dir / "none").c_str(), 1);
  b = mo::build_station_module(station, log);
  CHECK_FALSE(b.built);
  CHECK_THAT(b.note, Catch::Matchers::ContainsSubstring("paperboat can't be run"));
  fs::remove_all(dir);
}

TEST_CASE("a station that is served has a folder of its own, which goes with it", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-served-test", where = dir / "where",
                 breaks = dir / "breaks";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "paperboat") << "#!/bin/sh\n[ \"$1\" = run ] || exit 1\nprintf %s \"$2\" > '" << where.string()
                                   << "'\n[ -e '" << breaks.string()
                                   << "' ] && { echo 'no such engine'; exit 3; }\nexec sleep 60\n";
  fs::permissions(dir / "paperboat", fs::perms::owner_all);
  const SetEnv bin("PAPERBOAT_BIN", (dir / "paperboat").string());
  const fs::path source = dir / "Decay.mo";
  std::ofstream(source) << "model Decay\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend Decay;\n";
  mo::Omc omc(in_tmp());
  REQUIRE(omc.call("loadFile(" + mo::quote(source.string()) + ")") == "true");
  const auto served = [&] {
    fs::remove(where);
    const json r =
        op(omc, {{"id", 1}, {"op", "export"}, {"mode", "serve"}, {"model", "Decay"}, {"source", source.string()}});
    INFO(r.dump());
    REQUIRE(r["ok"] == true);
    CHECK(r["result"]["name"] == "Decay");
    for (int i = 0; i < 200 && read_text(where).empty(); ++i)
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    return r["result"]["port"].get<int>();
  };
  const auto folder = [&] { return fs::path(read_text(where)); };

  const int first = served();
  const fs::path one = folder();
  CHECK(fs::exists(one / "descriptor.toml"));
  CHECK((fs::status(one.parent_path()).permissions() & (fs::perms::group_all | fs::perms::others_all)) ==
        fs::perms::none);
  const int second = served();
  CHECK(folder() != one);  // the same model once more: not into the first one's folder
  CHECK(op(omc, {{"id", 2}, {"op", "export"}, {"mode", "stop"}, {"port", first}})["ok"] == true);
  CHECK_FALSE(fs::exists(one.parent_path()));
  CHECK(fs::exists(folder()));
  CHECK(op(omc, {{"id", 3}, {"op", "export"}, {"mode", "stop"}, {"port", second}})["ok"] == true);
  CHECK_FALSE(fs::exists(folder().parent_path()));

  // one that ends by itself: its last words are read, and then its folder goes
  std::ofstream(breaks) << "";
  const int third = served();
  json last = json::object();
  for (int i = 0; i < 200 && last.value("state", "") != "exited"; ++i) {
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    last = op(omc, {{"id", 4}, {"op", "export"}, {"mode", "status"}, {"port", third}})["result"];
  }
  CHECK(last.value("tail", "") == "no such engine\n");
  CHECK_FALSE(fs::exists(folder().parent_path()));
  fs::remove_all(dir);
}

// generate keeps a station's descriptor, which is its owner's to change, and with it the starter's wires.
TEST_CASE("generate says which wires of a kept descriptor have no port any more", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-kept-wires-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  const auto notices = [&](const std::string& input) {
    std::ofstream(dir / "Tank.mo") << "model Tank\n  Real h(start = 1, fixed = true);\n  input Real " << input
                                   << ";\n  output Real y = h;\nequation\n  der(h) = " << input << " - h;\nend Tank;\n";
    std::string all;
    for (const auto& n : mo::generate(omc, {.source = dir / "Tank.mo", .model = "Tank", .out = dir / "tank"}).notices)
      all += n + "\n";
    return all;
  };
  CHECK_THAT(notices("u"), !Catch::Matchers::ContainsSubstring("wires"));
  CHECK_THAT(notices("u"), !Catch::Matchers::ContainsSubstring("wires"));  // kept, and right
  CHECK_THAT(notices("inflow"),
             Catch::Matchers::ContainsSubstring("descriptor.toml is kept as it was, and wires u, which"));
  fs::remove(dir / "tank" / "descriptor.toml");
  CHECK_THAT(notices("inflow"), !Catch::Matchers::ContainsSubstring("wires"));
  fs::remove_all(dir);
}

// There is no FMU path (F6, #186): a model the equations path can't take yet can't be a station yet, on Auto as on
// Equations, and nothing is written; a folder an FMU-path export wrote (Articula 0.2, 0.3: a `native` line in its
// station.toml, its FMU under fmu/) exported again on the equations path loses both, the user's own lines kept.
TEST_CASE("a model the equations path can't take isn't a station; an old FMU-path folder exported again (#186)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-no-fmu-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Ends.mo") << R"(model Ends
  Real x(start = 1, fixed = true);
equation
  der(x) = -x;
  when x < 0.5 then
    terminate("half way");
  end when;
end Ends;
)";
  std::ofstream(dir / "Decay.mo")
      << "model Decay\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\nend Decay;\n";
  mo::Omc omc(in_tmp());
  CHECK_THROWS_WITH(mo::generate(omc, {.source = dir / "Ends.mo", .model = "Ends", .out = dir / "ends"}),
                    Catch::Matchers::StartsWith("can't be a station yet: it calls terminate()"));
  CHECK_FALSE(fs::exists(dir / "ends"));
  // an FMU-path export's folder, from Articula 0.3
  fs::create_directories(dir / "decay" / "fmu");
  std::ofstream(dir / "decay" / "fmu" / "Decay.fmu") << "an FMU";
  std::ofstream(dir / "decay" / "station.toml")
      << "# mine\n[station]\nnative = \"Decay takes the FMU path, which can't be packed into a .pst\"\n"
         "format = 0\nname = \"decay\"\nversion = \"0.1.0\"\nengine = \">=0.1\"\nlanguage = \"cpp\"\n"
         "run = \"build/paperboat-decay\"\nport = 51399 # my port\ndescriptor = \"descriptor.toml\"\n";
  const auto r = mo::generate(omc, {.source = dir / "Decay.mo", .model = "Decay", .out = dir / "decay"});
  CHECK(r.path == "ode");
  const std::string toml = read_text(dir / "decay" / "station.toml");
  CHECK_THAT(toml, !Catch::Matchers::ContainsSubstring("native ="));
  CHECK_THAT(toml, Catch::Matchers::ContainsSubstring("port = 51399 # my port"));
  CHECK_FALSE(fs::exists(dir / "decay" / "fmu"));
  fs::remove_all(dir);
}

// Up to 0.12 the two files under domain/ had the station's name. Exporting again removes those an earlier export of this
// station wrote, and nothing else: least of all a copy of one that a person renamed and edited (#836's review).
TEST_CASE("exporting a station again removes only the files its earlier export wrote", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-old-files-test";
  fs::remove_all(dir);
  const fs::path domain = dir / "out" / "domain";
  fs::create_directories(domain);
  std::ofstream(dir / "Coasting.mo") << "model Coasting\n  Real x(start = 1, fixed = true);\n"
                                        "  output Real y = x;\nequation\n  der(x) = -x;\nend Coasting;\n";
  for (const char* name : {"coasting.hpp", "coasting.cpp", "coasting_mine.cpp", "gear.cpp"})
    std::ofstream(domain / name)
        << "// Generated by `articula generate` from modelica/Coasting.mo (path: ode).\n// edited since\n";
  mo::Omc omc(in_tmp());
  mo::generate(omc, {.source = dir / "Coasting.mo", .model = "Coasting", .out = dir / "out"});
  CHECK_FALSE(fs::exists(domain / "coasting.hpp"));
  CHECK_FALSE(fs::exists(domain / "coasting.cpp"));
  CHECK(fs::exists(domain / "coasting_mine.cpp"));
  CHECK(fs::exists(domain / "gear.cpp"));
  CHECK(fs::exists(domain / "model.cpp"));
  fs::remove_all(dir);
}

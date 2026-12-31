// The command line: export --from-pst's arguments, a command after --app.
#include "support.hpp"

#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
namespace {

// `articula <args>`, run in `cwd`: its exit code and what it said
std::pair<int, std::string> run(const std::string& args, const fs::path& cwd = fs::current_path()) {
  const std::string cmd = "cd '" + cwd.string() + "' && '" + ARTICULA_SERVER_BIN + "' " + args + " 2>&1";
  std::string out;
  FILE* p = popen(cmd.c_str(), "r");
  REQUIRE(p != nullptr);
  char buf[512];
  while (fgets(buf, sizeof buf, p)) out += buf;
  const int status = pclose(p);
  return {WIFEXITED(status) ? WEXITSTATUS(status) : -1, out};
}

}  // namespace

// QA 0.4.0 B1: `export --from-pst A --out B` read B as the package to convert (C++17 evaluates `++i` on the right of `=`
// first), so --out never worked and could convert another file in place. What it refuses comes before omc starts.
TEST_CASE("export --from-pst reads --from-pst and --out as named, in either order", "[cli]") {
  const fs::path dir = fs::temp_directory_path() / "articula-from-pst-cli-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  write_pst(dir / "A.pst", {{"PACKAGE.json", "{}"}, {"station.toml", "[station]\n"}, {"domain/x.py", ""}});
  std::ofstream(dir / "B.pst") << "mine";
  const std::string a = "'" + (dir / "A.pst").string() + "'", b = "'" + (dir / "B.pst").string() + "'";
  for (const std::string& args : {"export --from-pst " + a + " --out " + b, "export --out " + b + " --from-pst " + a}) {
    INFO(args);
    const auto [code, out] = run(args);
    CHECK(code == 1);
    CHECK_THAT(out, Catch::Matchers::ContainsSubstring((dir / "B.pst").string() + " is there already"));
    CHECK(read_text(dir / "B.pst") == "mine");
    CHECK_FALSE(fs::exists(dir / "B.old.pst"));
  }
  // A is the one read: its own refusal, and nothing written at --out
  const auto [code, out] = run("export --from-pst " + a + " --out '" + (dir / "New.pst").string() + "'");
  CHECK(code == 1);
  CHECK_THAT(out, Catch::Matchers::ContainsSubstring("A.pst carries no Modelica source"));
  CHECK_FALSE(fs::exists(dir / "New.pst"));
  // no file named (QA N4): said so
  const auto [none_code, none_out] = run("export --from-pst");
  CHECK(none_code == 2);
  CHECK_THAT(none_out, Catch::Matchers::ContainsSubstring("--from-pst needs the .pst to convert"));
  fs::remove_all(dir);
}

TEST_CASE("export --set takes a matrix's element by its name, comma and all", "[cli]") {
  const auto [code, said] = run("export M.mo --set 'R[1,2]=2,k=3'");
  CHECK(code == 2);
  CHECK_THAT(said, Catch::Matchers::ContainsSubstring("export needs --model and --as"));
}

TEST_CASE("generate and export have one way to a station, and no option that names it", "[cli]") {
  for (const char* args : {"generate Tank.mo --path ode", "export Tank.mo --model Tank --as station --path auto"}) {
    INFO(args);
    const auto [code, out] = run(args);
    CHECK(code == 2);
    CHECK_THAT(out, Catch::Matchers::ContainsSubstring("unknown option --path"));
  }
  CHECK_THAT(run("--help").second, !Catch::Matchers::ContainsSubstring("--path"));
}

// two files of one folder, and the Standard Library named only in the other one
TEST_CASE("check and export find a class in another file of the folder", "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-check-named";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Filling.mo") << "model Filling\n  Tank tank;\nend Filling;\n";
  std::ofstream(dir / "Tank.mo") << "model Tank\n  Real level(start = 1, fixed = true);\nequation\n"
                                    "  der(level) = -Modelica.Constants.pi*level;\nend Tank;\n";
  const auto run = [](const std::string& args) {
    const std::string cmd = std::string("'") + ARTICULA_SERVER_BIN + "' " + args + " 2>&1";
    std::string out;
    FILE* p = popen(cmd.c_str(), "r");
    REQUIRE(p != nullptr);
    char buf[512];
    while (fgets(buf, sizeof buf, p)) out += buf;
    const int status = pclose(p);
    return std::make_pair(WIFEXITED(status) ? WEXITSTATUS(status) : -1, out);
  };
  const auto [checked, said] = run("check '" + (dir / "Filling.mo").string() + "'");
  INFO(said);
  CHECK(checked == 0);
  CHECK(said.find("Check of Filling completed successfully") != std::string::npos);
  // and its export, as that of a model in a package that is a folder
  fs::create_directories(dir / "Lab");
  std::ofstream(dir / "Lab" / "package.mo") << "package Lab\nend Lab;\n";
  std::ofstream(dir / "Lab" / "Rig.mo") << "within Lab;\nmodel Rig\n  Tank tank;\nend Rig;\n";
  for (const auto& [file, model] :
       {std::pair{dir / "Filling.mo", "Filling"}, std::pair{dir / "Lab" / "Rig.mo", "Lab.Rig"}}) {
    const fs::path flat = dir / (std::string(model) + ".flat.mo");
    const auto [exported, words] =
        run("export '" + file.string() + "' --model " + model + " --as flat --out '" + flat.string() + "'");
    INFO(words);
    CHECK(exported == 0);
    std::ifstream in(flat);
    CHECK(std::string(std::istreambuf_iterator<char>(in), {}).find("tank.level") != std::string::npos);
  }
  fs::remove_all(dir);
}

// bin/articula runs `articula-server --app <dist> "$@"`: a command after --app is still the command.
TEST_CASE("a command after a leading --app runs the command, not the server (#46)", "[cli]") {
  const auto [v_code, v_out] = run("--app /nonexistent/dist --version");
  CHECK(v_code == 0);
  CHECK(v_out.starts_with("articula "));
  for (const char* command : {"check", "generate", "icon"}) {
    const auto [code, out] = run(std::string("--app /nonexistent/dist ") + command);
    INFO(command << ": " << out);
    CHECK(code == 2);
    CHECK(out.find("requires") != std::string::npos);
    CHECK(out.find("ws://") == std::string::npos);
  }
}

// #662: the source was put into a folder of omc's before omc had one, so into the folder the command ran in, where
// omc doesn't look. The stations are packed by a paperboat of the test's own, which keeps the equations as they come.
TEST_CASE("export --from-pst exports a station again from the Modelica inside it", "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-from-pst-real-test", cwd = dir / "cwd";
  fs::remove_all(dir);
  fs::create_directories(cwd);
  std::ofstream(dir / "paperboat")
      << "#!/bin/sh\ncase \"$1 $2\" in\n"
         "\"module build\") mkdir -p \"$3/build-wasm\"\n"
         "  : > \"$3/build-wasm/station.wasm\"; : > \"$3/build-wasm/station.wasm.json\" ;;\n"
         "pack*) cat \"$2\"/station.toml \"$2\"/domain/*.cpp > \"$4\" ;;\nesac\n";
  fs::permissions(dir / "paperboat", fs::perms::owner_all);
  const SetEnv packs("PAPERBOAT_BIN", (dir / "paperboat").string());
  const std::string station = "[station]\nname = \"my-tank\"\n";
  write_pst(dir / "tank.pst",
            {{"PACKAGE.json", "{}"},
             {"station.toml", station},
             {"modelica/Tank.mo",
              "package Lab\n  model Tank\n    Real h(start = 1, fixed = true);\n    output Real y = h;\n"
              "  equation\n    der(h) = -h;\n  end Tank;\nend Lab;\n"}});
  const std::string old = read_text(dir / "tank.pst");
  const auto [code, said] = run("export --from-pst ../tank.pst --out ../new.pst", cwd);
  INFO(said);
  CHECK(code == 0);
  CHECK_THAT(said, Catch::Matchers::ContainsSubstring("new.pst"));
  CHECK_THAT(said, Catch::Matchers::ContainsSubstring("Lab.Tank on the equations path"));
  CHECK_THAT(said, Catch::Matchers::StartsWith("checking the model…\nflattening the model…\nwriting the station…\n"
                                               "building the station…\n"));
  REQUIRE(fs::exists(dir / "new.pst"));
  CHECK_THAT(read_text(dir / "new.pst"), Catch::Matchers::StartsWith(station));  // its name stays
  CHECK_THAT(read_text(dir / "new.pst"), Catch::Matchers::ContainsSubstring("der_h"));
  CHECK(read_text(dir / "tank.pst") == old);
  CHECK(fs::is_empty(cwd));  // and nothing is left where it ran
  fs::remove_all(dir);
}

// Every export of a model's name worked in the same folder, where a station's descriptor stays as it is: after an input
// was renamed, the station still started with a wire to the old one.
TEST_CASE("an export as a station takes nothing from an earlier one", "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-export-apart-test", tmp = dir / "tmp";
  fs::remove_all(dir);
  fs::create_directories(tmp);
  const auto paperboat = [&](const std::string& pack) {
    std::ofstream(dir / "paperboat")
        << "#!/bin/sh\ncase \"$1 $2\" in\n"
           "\"module build\") mkdir -p \"$3/build-wasm\"\n"
           "  : > \"$3/build-wasm/station.wasm\"; : > \"$3/build-wasm/station.wasm.json\" ;;\n"
           "pack*) "
        << pack << " ;;\nesac\n";
    fs::permissions(dir / "paperboat", fs::perms::owner_all);
  };
  paperboat("{ ls -ld \"$2/..\"; cat \"$2/descriptor.toml\"; } > \"$4\"");
  const SetEnv bin("PAPERBOAT_BIN", (dir / "paperboat").string()), temp("TMPDIR", tmp.string());
  const auto exported = [&](const std::string& input) {
    std::ofstream(dir / "Tank.mo") << "model Tank\n  Real h(start = 1, fixed = true);\n  input Real " << input
                                   << ";\n  output Real y = h;\nequation\n  der(h) = " << input << " - h;\nend Tank;\n";
    return run("export Tank.mo --model Tank --as station --out tank.pst --replace", dir);
  };
  const auto left = [&] {
    return std::ranges::count_if(fs::directory_iterator(tmp), [](const fs::directory_entry& e) {
      return e.path().filename().string().starts_with("articula");
    });
  };
  const auto [code, said] = exported("u");
  INFO(said);
  CHECK(code == 0);
  REQUIRE(fs::exists(dir / "tank.pst"));
  CHECK_THAT(read_text(dir / "tank.pst"), Catch::Matchers::ContainsSubstring("[\"tank-1\", \"u\"]"));
  const auto [again, then] = exported("inflow");
  INFO(then);
  CHECK(again == 0);
  const std::string packed = read_text(dir / "tank.pst");
  CHECK_THAT(packed, Catch::Matchers::ContainsSubstring("[\"tank-1\", \"inflow\"]"));
  CHECK_THAT(packed, !Catch::Matchers::ContainsSubstring("\"u\""));
  CHECK_THAT(packed, Catch::Matchers::StartsWith("drwx------"));  // for its user alone
  CHECK(left() == 0);                                             // and it went with the export

  // one that fails leaves nothing either, and says what paperboat said without naming a file that is gone
  paperboat("echo 'no room left'; exit 3");
  const auto [failed, why] = exported("inflow");
  INFO(why);
  CHECK(failed == 1);
  CHECK_THAT(why, Catch::Matchers::ContainsSubstring("no room left"));
  CHECK_THAT(why, !Catch::Matchers::ContainsSubstring(tmp.string()));
  CHECK(left() == 0);
  CHECK(read_text(dir / "tank.pst") == packed);
  fs::remove_all(dir);
}

// The folder a command runs in is its open folder: each kind of export lands where it was named, and nothing that omc or
// a build writes lands beside it. The station's module is built and packed by a paperboat of the test's own.
TEST_CASE("every kind of export writes the file it names into the folder and nothing else", "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-export-kinds-test", project = dir / "project";
  fs::remove_all(dir);
  fs::create_directories(project);
  fs::create_directories(dir / "away");
  std::ofstream(dir / "paperboat")
      << "#!/bin/sh\ncase \"$1 $2\" in\n"
         "\"module build\") mkdir -p \"$3/build-wasm\"\n"
         "  : > \"$3/build-wasm/station.wasm\"; : > \"$3/build-wasm/station.wasm.json\" ;;\n"
         "pack*) echo packed > \"$4\" ;;\nesac\n";
  fs::permissions(dir / "paperboat", fs::perms::owner_all);
  const SetEnv paperboat("PAPERBOAT_BIN", (dir / "paperboat").string());
  std::ofstream(project / "Tank.mo") << "model Tank\n  Real h(start = 1, fixed = true);\n  input Real u;\n"
                                        "  output Real y = h;\nequation\n  der(h) = u - h;\nend Tank;\n";
  const std::vector<std::pair<std::string, std::string>> kinds{
      {"flat", "out/tank.flat.mo"}, {"equations", "out/tank.xml"}, {"linear", "out/tank.jl"},
      {"fmu", "out/tank.fmu"},      {"station", "out/tank.pst"},   {"linear-station", "out/linear.pst"}};
  std::set<std::string> expected{"Tank.mo"};
  for (const auto& [kind, out] : kinds) {
    const auto [code, said] = run("export Tank.mo --model Tank --as " + kind + " --out " + out, project);
    INFO(kind << ": " << said);
    CHECK(code == 0);
    expected.insert(out);
  }
  std::set<std::string> there;
  for (const auto& e : fs::recursive_directory_iterator(project))
    if (e.is_regular_file()) there.insert(e.path().lexically_relative(project).generic_string());
  CHECK(there == expected);

  // a link of the person's own on the way to a typed target is followed, as every command does
  fs::create_directory_symlink(dir / "away", project / "build");
  const auto [typed, followed] = run("export Tank.mo --model Tank --as flat --out build/tank.flat.mo", project);
  INFO(followed);
  CHECK(typed == 0);
  CHECK(fs::is_regular_file(dir / "away" / "tank.flat.mo"));
  // the default name, which nobody typed, goes through none
  std::ofstream(dir / "away" / "other") << "other";
  fs::create_symlink(dir / "away" / "other", project / "Tank.flat.mo");
  const auto [untyped, why] = run("export Tank.mo --model Tank --as flat --replace", project);
  INFO(why);
  CHECK(untyped == 1);
  CHECK_THAT(why, Catch::Matchers::ContainsSubstring("Tank.flat.mo is a link"));
  CHECK(read_text(dir / "away" / "other") == "other");
  fs::remove_all(dir);
}

TEST_CASE("export and check take the file of a class in a package, and check fails for too few equations or too many",
          "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-cli-package-test";
  fs::remove_all(dir);
  fs::create_directories(dir / "Tanks");
  std::ofstream(dir / "Tanks" / "package.mo") << "package Tanks end Tanks;\n";
  std::ofstream(dir / "Tanks" / "Part.mo")
      << "within Tanks;\nmodel Part\n  Real h(start = 1, fixed = true);\nequation\n  der(h) = -h;\nend Part;\n";
  std::ofstream(dir / "Tanks" / "Two.mo") << "within Tanks;\nmodel Two\n  Part a, b;\nend Two;\n";
  std::ofstream(dir / "Tanks" / "Short.mo") << "within Tanks;\nmodel Short\n  Part a;\n  Real x, y;\nequation\n"
                                               "  x = a.h;\nend Short;\n";
  const auto [flat, wrote] = run("export Tanks/Two.mo --model Tanks.Two --as flat --out two.mo", dir);
  INFO(wrote);
  CHECK(flat == 0);
  // what it is doing, while it does it
  CHECK_THAT(wrote, Catch::Matchers::StartsWith("loading Two.mo…\nflattening…\nwrote two.mo ("));
  REQUIRE(fs::exists(dir / "two.mo"));
  CHECK_THAT(read_text(dir / "two.mo"), Catch::Matchers::ContainsSubstring("der(b.h) = -b.h"));
  const auto [right, fine] = run("check Tanks/Two.mo", dir);
  INFO(fine);
  CHECK(right == 0);
  const auto [few, why] = run("check Tanks/Short.mo", dir);
  INFO(why);
  CHECK(few == 1);
  CHECK_THAT(why,
             Catch::Matchers::StartsWith("Tanks.Short can't be simulated: it has 2 equation(s) for 3 variable(s)"));
  std::ofstream(dir / "Tanks" / "Long.mo") << "within Tanks;\nmodel Long\n  Part a;\n  Real x;\nequation\n"
                                              "  x = a.h;\n  x = 2*a.h;\nend Long;\n";
  const auto [many, over] = run("check Tanks/Long.mo", dir);
  INFO(over);
  CHECK(many == 1);
  CHECK_THAT(over,
             Catch::Matchers::StartsWith("Tanks.Long can't be simulated: it has 3 equation(s) for 2 variable(s)"));
  // a mechanical part has fewer as well: the rest comes from what it is connected to
  std::ofstream(dir / "Hinge.mo")
      << "model Hinge\n  extends Modelica.Mechanics.MultiBody.Joints.Revolute;\nend Hinge;\n";
  const auto [part, hinge] = run("check Hinge.mo", dir);
  INFO(hinge);
  CHECK(part == 0);
  // and a composite step more: some are of the graph it is put into
  std::ofstream(dir / "Step.mo")
      << "model Step\n  extends Modelica.StateGraph.Examples.Utilities.MakeProduct;\nend Step;\n";
  const auto [inner, step] = run("check Step.mo", dir);
  INFO(step);
  CHECK(inner == 0);
  // a connector is no model: its counts say nothing
  std::ofstream(dir / "Port.mo") << "connector Port\n  Real v;\n  flow Real i;\nend Port;\n";
  const auto [plain, port] = run("check Port.mo", dir);
  INFO(port);
  CHECK(plain == 0);
  fs::remove_all(dir);
}

namespace {

// `articula simulate <args>` in `cwd`: its exit code, what it printed (the result) and what it said beside.
struct Simulated {
  int code;
  std::string out, said;
};
Simulated simulate(const std::string& args, const fs::path& cwd) {
  const fs::path beside = cwd / "said.txt";
  const std::string cmd =
      "cd '" + cwd.string() + "' && '" + ARTICULA_SERVER_BIN + "' simulate " + args + " 2>'" + beside.string() + "'";
  std::string out;
  FILE* p = popen(cmd.c_str(), "r");
  REQUIRE(p != nullptr);
  char buf[512];
  while (fgets(buf, sizeof buf, p)) out += buf;
  const int status = pclose(p);
  return {WIFEXITED(status) ? WEXITSTATUS(status) : -1, out, read_text(beside)};
}

}  // namespace

TEST_CASE("simulate refuses what it can't take before omc starts", "[cli]") {
  const fs::path dir = fs::temp_directory_path() / "articula-simulate-args-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  CHECK(simulate("", dir).code == 2);
  CHECK(simulate("Tank.mo --json --csv out.csv", dir).code == 2);
  CHECK_THAT(simulate("Tank.mo --plot x", dir).said, Catch::Matchers::ContainsSubstring("unknown option --plot"));
  const auto missing = simulate("Tank.mo", dir);
  CHECK(missing.code == 1);
  CHECK_THAT(missing.said, Catch::Matchers::ContainsSubstring("no such file"));
  CHECK(simulate(".", dir).code == 1);  // a folder that is no package, with no --model
  CHECK(missing.out.empty());
  fs::remove_all(dir);
}

// articula#45: the app's Simulate from a terminal, with the model's own setup
TEST_CASE("simulate runs a model as the app does: its experiment and solver, chosen variables as JSON or CSV",
          "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-simulate-cli-test";
  fs::remove_all(dir);
  fs::create_directories(dir / "Lab");
  std::ofstream(dir / "Decay.mo")
      << "model Decay\n  Real x(start = 1, fixed = true, unit = \"m\");\n  Real y = 2 * x;\nequation\n"
         "  der(x) = -x;\n"
         "  annotation(experiment(StopTime = 2, Interval = 0.5), __OpenModelica_simulationFlags(s = \"euler\"));\n"
         "end Decay;\n";
  // the experiment's times, and its solver: Euler's steps of 0.5 end at 0.5^4, an exact solver at exp(-2)
  const auto run = simulate("Decay.mo --vars x --json", dir);
  INFO(run.said << run.out);
  REQUIRE(run.code == 0);
  const auto got = nlohmann::json::parse(run.out);
  CHECK(got.size() == 2);
  // the end twice, as OpenModelica writes it and the app's Export has it
  CHECK(got.at("time") == nlohmann::json({0.0, 0.5, 1.0, 1.5, 2.0, 2.0}));
  CHECK(got.at("x") == nlohmann::json({1.0, 0.5, 0.25, 0.125, 0.0625, 0.0625}));

  // every variable without --vars; a CSV headed as the app's Export heads it
  const auto csv = simulate("Decay.mo --csv decay.csv", dir);
  INFO(csv.said);
  CHECK(csv.code == 0);
  CHECK(csv.out.empty());
  const std::string written = read_text(dir / "decay.csv");
  CHECK_THAT(written, Catch::Matchers::StartsWith("t (s),"));
  CHECK_THAT(written, Catch::Matchers::ContainsSubstring("x (m)"));
  CHECK_THAT(written, Catch::Matchers::ContainsSubstring(",y"));
  CHECK_THAT(written, Catch::Matchers::ContainsSubstring("der(x)"));

  const auto none = simulate("Decay.mo --vars z", dir);
  CHECK(none.code == 1);
  CHECK_THAT(none.said, Catch::Matchers::ContainsSubstring("the run has no variable z"));
  CHECK(none.out.empty());

  // a folder that is a package, and a model in it
  std::ofstream(dir / "Lab" / "package.mo")
      << "package Lab\n  model Ramp\n    Real h(start = 0, fixed = true);\n  equation\n    der(h) = 1;\n  end Ramp;\n"
         "end Lab;\n";
  CHECK(simulate("Lab", dir).code == 1);  // which one?
  const auto ramp = simulate("Lab --model Lab.Ramp --vars h", dir);
  INFO(ramp.said);
  CHECK(ramp.code == 0);
  const auto h = nlohmann::json::parse(ramp.out);
  CHECK(h.at("time").size() == 502);  // no experiment: a new window's 1 s in 500 intervals, and the end again
  CHECK(std::abs(h.at("h").back().get<double>() - 1.0) < 1e-6);
  fs::remove_all(dir);
}

TEST_CASE("simulate is not zero when the model doesn't translate or the run stops", "[cli][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-simulate-fail-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Broken.mo") << "model Broken\n  Real x;\nequation\n  der(x) = nothing;\nend Broken;\n";
  const auto broken = simulate("Broken.mo", dir);
  INFO(broken.said);
  CHECK(broken.code == 1);
  CHECK(broken.out.empty());
  CHECK_THAT(broken.said, Catch::Matchers::ContainsSubstring("nothing"));

  // what was computed up to the stop is printed
  std::ofstream(dir / "Stops.mo") << "model Stops\n  Real x(start = 0, fixed = true);\nequation\n  der(x) = 1;\n"
                                     "  assert(time < 0.5, \"too late\");\nend Stops;\n";
  const auto stops = simulate("Stops.mo --vars x", dir);
  INFO(stops.said);
  CHECK(stops.code == 1);
  CHECK_THAT(stops.said, Catch::Matchers::ContainsSubstring("the simulation stopped"));
  const auto got = nlohmann::json::parse(stops.out);
  CHECK(got.at("x").size() > 1);
  CHECK(got.at("time").back().get<double>() <= 0.5);
  fs::remove_all(dir);
}
#endif

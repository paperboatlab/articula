// The command line: export --from-pst's arguments, a command after --app.
#include "support.hpp"

#if defined(ARTICULA_SERVER_BIN) && !defined(_WIN32)
// QA 0.4.0 B1: `export --from-pst A --out B` read B as the package to convert (C++17 evaluates `++i` on the right of `=`
// first), so --out never worked and could convert another file in place. What it refuses comes before omc starts.
TEST_CASE("export --from-pst reads --from-pst and --out as named, in either order", "[cli]") {
  const auto run = [](const std::string& args) {
    const std::string cmd = std::string("'") + ARTICULA_SERVER_BIN + "' " + args + " 2>&1";
    std::string out;
    FILE* p = popen(cmd.c_str(), "r");
    REQUIRE(p != nullptr);
    char buf[512];
    while (fgets(buf, sizeof buf, p)) out += buf;
    const int status = pclose(p);
    return std::pair{WIFEXITED(status) ? WEXITSTATUS(status) : -1, out};
  };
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
  const auto run = [](const std::string& args) {
    const std::string cmd = std::string("'") + ARTICULA_SERVER_BIN + "' " + args + " 2>&1";
    std::string out;
    FILE* p = popen(cmd.c_str(), "r");
    REQUIRE(p != nullptr);
    char buf[512];
    while (fgets(buf, sizeof buf, p)) out += buf;
    const int status = pclose(p);
    return std::pair{WIFEXITED(status) ? WEXITSTATUS(status) : -1, out};
  };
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
#endif

// Examples: listed, opened, copied, and read-only in place.
#include "results_files.hpp"
#include "support.hpp"

#include "../src/state.hpp"

#ifndef _WIN32

TEST_CASE("examples: paperboat example list and open, [] without paperboat", "[articula]") {
  const Store store;
  mo::Omc omc;
  const json list = op(omc, {{"op", "examples"}})["result"];
  REQUIRE(list.size() == 1);
  CHECK(list[0]["name"] == "01 Decay");
  const json opened = op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}});
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["path"] == "/home/modelica/01-decay");
  const json missing = op(omc, {{"op", "example_open"}, {"example", "modelica/99-none"}});
  CHECK(missing["ok"] == false);
  CHECK(missing["error"] == "no example modelica/99-none");
  CHECK(op(omc, {{"op", "example_open"}, {"example", "x; rm -rf /"}})["ok"] == false);
  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "examples"}})["result"] == json::array());
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", "/work"}})["ok"] == false);
}

TEST_CASE("examples of packages you don't have: listed with --index, open says the install, the plan (paperboat#296)",
          "[articula]") {
  const Store store;
  mo::Omc omc;
  // a paperboat without --index: its list as before
  CHECK(op(omc, {{"op", "examples"}})["result"][0]["id"] == "modelica/01-decay");
  std::ofstream(store.home.parent_path() / "index-on") << "";
  const json list = op(omc, {{"op", "examples"}})["result"];
  REQUIRE(list.size() == 1);
  CHECK(list[0]["source"] == "index");
  CHECK(list[0]["package"] == "msl");
  const json opened = op(omc, {{"op", "example_open"}, {"example", "msl/lotka"}});
  REQUIRE(opened["ok"] == true);  // not a failure: the page offers the install
  CHECK(opened["result"]["install"]["package"] == "msl");
  CHECK(opened["result"]["install"]["version"] == "4.0.0");
  const json plan = op(omc, {{"op", "package_plan"}, {"package", "msl"}});
  REQUIRE(plan["ok"] == true);
  CHECK(plan["result"]["addons"][0]["kind"] == "modelica-library");
  for (const std::string bad : {"", "-x", "msl; id", "MSL", "a b"})  // through a shell: a package's name only
    CHECK(op(omc, {{"op", "package_plan"}, {"package", bad}})["ok"] == false);
  CHECK(
      op(omc, {{"op", "package_plan"}, {"package", "msl"}, {"version", "4.0.0"}})["result"]["app_updates"][0]["app"] ==
      "articula");
  CHECK(op(omc, {{"op", "package_plan"}, {"package", "msl"}, {"version", "1;id"}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_open"}, {"example", "msl/newer"}})["result"]["needs_app"]["action"] == "update");
  // the others still fail as they did
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/99-none"}})["error"] == "no example modelica/99-none");
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}})["result"]["session"] == "s1");
}

TEST_CASE("reopen: app_reopen, package_plan fallback on older Paperboat, and package_install --reopen", "[articula]") {
  const Store store;
  mo::Omc omc;
  const json dry = op(omc, {{"op", "app_reopen"}, {"action", "update"}, {"app", "articula"}, {"dry", true}});
  REQUIRE(dry["ok"] == true);
  CHECK(dry["result"]["ends"].size() == 1);
  const json ran =
      op(omc, {{"op", "app_reopen"}, {"action", "update"}, {"app", "articula"}, {"example", "modelica/01-decay"}});
  REQUIRE(ran["ok"] == true);
  CHECK(ran["result"]["handed"] == true);
  CHECK(op(omc, {{"op", "app_reopen"}, {"action", "remove"}, {"app", "articula"}})["ok"] == false);
  CHECK(op(omc, {{"op", "app_reopen"}, {"action", "update"}, {"app", "--bad"}})["ok"] == false);
  CHECK(op(omc, {{"op", "app_reopen"}, {"action", "update"}, {"app", "articula"}, {"example", "--bad"}})["ok"] ==
        false);

  const json plan = op(omc, {{"op", "package_plan"}, {"package", "msl"}, {"version", "4.0.0"}, {"reopen", true}});
  REQUIRE(plan["ok"] == true);
  CHECK(plan["result"]["ends"].size() == 1);

  const json inst = op(omc, {{"op", "package_install"}, {"package", "msl"}, {"version", "4.0.0"}, {"reopen", true}});
  REQUIRE(inst["ok"] == true);
  const int job = inst["result"]["job"].get<int>();
  for (int i = 0; i < 50; ++i) {
    const json st = op(omc, {{"op", "package_install_state"}, {"job", job}})["result"];
    if (st.value("state", "") != "running") {
      CHECK(st.value("state", "") == "done");
      break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }

  // older Paperboat: app_reopen fails, package_plan retries without --reopen (no ends)
  std::ofstream(store.home.parent_path() / "old-reopen") << "";
  CHECK(op(omc, {{"op", "app_reopen"}, {"action", "update"}, {"app", "articula"}, {"dry", true}})["ok"] == false);
  const json old_plan = op(omc, {{"op", "package_plan"}, {"package", "msl"}, {"version", "4.0.0"}, {"reopen", true}});
  REQUIRE(old_plan["ok"] == true);
  CHECK(old_plan["result"]["app_updates"].size() == 1);
  CHECK_FALSE(old_plan["result"].contains("ends"));
}

TEST_CASE("examples: open --to the current folder and the banner's copy, the folder one quoted argument (paperboat#75)",
          "[articula]") {
  const Store store;
  mo::Omc omc;
  const fs::path args_file = store.home.parent_path() / "example-args";
  const auto args = [&] {
    std::vector<std::string> out;
    std::ifstream in(args_file);
    for (std::string line; std::getline(in, line);) out.push_back(line);
    fs::remove(args_file);
    return out;
  };
  // a folder the shell would split, unquote or expand: a space, a ', $HOME, a backtick and $(…)
  const fs::path to = store.home.parent_path() / "it's my $HOME `id` $(echo x) work";
  fs::create_directories(to);
  const json opened = op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}, {"to", to.string()}});
  REQUIRE(opened["ok"] == true);
  CHECK(args() == std::vector<std::string>{"example", "open", "modelica/01-decay", "--to", to.string(), "--json"});

  const json copied = op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", to.string()}});
  REQUIRE(copied["ok"] == true);
  CHECK(copied["result"]["path"] == (to / "01-decay").string());
  CHECK(args() ==
        std::vector<std::string>{"example", "copy", "modelica/01-decay", "--to", to.string(), "--open", "--json"});
  CHECK(fs::is_directory(to / "01-decay"));
  // copied once: the CLI refuses the second, and its words reach the page
  const json again = op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", to.string()}});
  CHECK(again["ok"] == false);
  CHECK(again["error"] == (to / "01-decay").string() + " is there already; copy it to another folder");

  // never an option, never relative, never empty, and the id stays plain words: the CLI isn't run
  args();
  for (const std::string bad : {"", "work", "-rf", "--open", "./x"})
    CHECK(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", bad}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "--to"}, {"to", to.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_copy"}, {"example", "x;id"}, {"to", to.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "example_open"}, {"example", "modelica/01-decay"}, {"to", "-rf"}})["ok"] == false);
  CHECK_FALSE(fs::exists(args_file));
}

// Every file under `root` and its bytes: the same before and after means nothing was written, made or removed.
static std::map<std::string, std::string> snapshot(const fs::path& root) {
  std::map<std::string, std::string> out;
  for (const auto& e : fs::recursive_directory_iterator(root))
    out[fs::relative(e.path(), root).generic_string()] =
        e.is_regular_file() ? read_text(e.path()) : std::string("<dir>");
  return out;
}

TEST_CASE(
    "an example opened in place is read-only: every write is refused, a run leaves it byte for byte (paperboat#75)",
    "[articula]") {
  const Store store;
  mo::Omc omc;  // never started: each refusal comes before omc
  const fs::path ex = store.example, checkout = ex.parent_path().parent_path();
  // as paperboat-examples' modelica/ ones are: a model at the top, a package beside it (03-tank-loop's Basics)
  std::ofstream(ex / "Plant.mo") << "model Plant\n  Real x(start = 1);\nequation\n  der(x) = -x;\nend Plant;\n";
  fs::create_directories(ex / "Sub");
  std::ofstream(ex / "Sub" / "package.mo") << "package Sub\nend Sub;\n";
  std::ofstream(ex / "Sub" / "package.order") << "Tank\n";
  std::ofstream(ex / "Sub" / "Tank.mo") << "within Sub;\nmodel Tank\nend Tank;\n";
  std::ofstream(ex / "data.csv") << "time,u\n0,1\n";
  // a checkout as paperboat-examples is: committed, so `git status` says whether anything changed
  const std::string git = "git -C '" + checkout.string() + "' ";
  const bool have_git =
      std::system((git + "init -q && " + git + "add -A && " + git + "-c user.name=t -c user.email=t@t commit -qm ex")
                      .c_str()) == 0;
  const auto before = snapshot(ex);
  const fs::path exports = store.home.parent_path() / "articula-home";
  setenv("ARTICULA_WORKSPACE", exports.c_str(), 1);

  // opened in place (`paperboat example open` starts the server on its folder): the server knows it is one
  const json opened = op(omc, {{"op", "open_folder"}, {"path", ex.string()}});
  REQUIRE(opened["ok"] == true);
  CHECK(opened["result"]["root"] == ex.string());
  CHECK(opened["result"]["example"]["id"] == "modelica/01-decay");
  CHECK(opened["result"]["example"]["name"] == "01 Decay");
  CHECK(op(omc, {{"op", "workspace"}})["result"]["example"]["id"] == "modelica/01-decay");
  // …and it stays out of the recent list (its Copy is the user's)
  CHECK_FALSE(fs::exists(store.home / "recent.json"));

  const std::string plant = (ex / "Plant.mo").string();
  const auto refused = [&](const json& request) {
    const json r = op(omc, request);
    CHECK(r["ok"] == false);
    CHECK_THAT(r.value("error", ""), Catch::Matchers::ContainsSubstring("01 Decay is an example"));
  };
  refused({{"op", "create_class"}, {"file", (ex / "New.mo").string()}, {"name", "New"}, {"within", ""}});
  refused({{"op", "new_package"}, {"parent", ex.string()}, {"name", "More"}, {"within", ""}});
  refused({{"op", "create_class"}, {"file", (ex / "Sub" / "Pipe.mo").string()}, {"name", "Pipe"}, {"within", "Sub"}});
  refused({{"op", "duplicate_class"}, {"file", plant}, {"name", "Plant"}, {"newName", "Plant2"}, {"within", ""}});
  refused({{"op", "rename_class"}, {"file", plant}, {"name", "Plant"}, {"newName", "Tank"}, {"within", ""}});
  refused({{"op", "delete_class"}, {"file", plant}, {"name", "Plant"}});
  refused({{"op", "delete_package"}, {"dir", (ex / "Sub").string()}, {"root", ex.string()}});
  refused({{"op", "move_class"}, {"file", plant}, {"targetDir", (ex / "Sub").string()}, {"within", "Sub"}});
  refused({{"op", "save"}, {"model", "Plant"}, {"file", plant}, {"content", "model Plant end Plant;"}});
  refused({{"op", "save"}, {"model", "Plant"}, {"file", (ex / "Saved.mo").string()}});  // Save as into it
  refused(
      {{"op", "open"}, {"file", (ex / "Dropped.mo").string()}, {"content", "model Dropped end Dropped;"}});  // a drop
  refused({{"op", "open"}, {"file", "Fresh.mo"}, {"new", true}});  // New model: a bare name lands in the workspace
  refused({{"op", "generate"}, {"source", plant}, {"model", "Plant"}, {"out", (ex / "build").string()}});
  const ServerKeeps keeps;
  mo::server_state().kept.add(mo::server_state().kept.began(), {.model = "Plant"},
                              {{"t", {0.0}}, {"series", {{"x", {1.0}}}}, {"names", {"x"}}});
  refused({{"op", "transfer"},
           {"mode", "export"},
           {"kind", "results"},
           {"model", "Plant"},
           {"run", 1},
           {"out", plant},
           {"replace", true}});
  refused({{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", ex.string()}});
  // the canvas's edits, through the allow-list: none on an example's model
  refused({{"op", "omc"}, {"expr", "addComponent(r1, Modelica.Electrical.Analog.Basic.Resistor, Plant)"}});
  refused({{"op", "omc"}, {"expr", "setComponentModifierValue(Plant, x.start, $Code(=2))"}});
  refused({{"op", "omc"},
           {"expr", "updateComponent(r1, Modelica.Electrical.Analog.Basic.Resistor, Plant, annotate=Placement())"}});

  // an export from an example goes to Articula's own folder, exports/<its folder>: a relative path too
  const json exported = op(omc, {{"op", "transfer"},
                                 {"mode", "export"},
                                 {"kind", "results"},
                                 {"model", "Plant"},
                                 {"run", 1},
                                 {"out", "runs/plant.csv"}});
  REQUIRE(exported["ok"] == true);
  CHECK(read_text(exports / "exports" / "01-decay" / "runs" / "plant.csv") == "t (s),x\n0,1\n");
  CHECK(op(omc, {{"op", "workspace"}})["result"]["example"]["exports"] == (exports / "exports" / "01-decay").string());
  // reading it is fine
  CHECK(op(omc, {{"op", "read_file"}, {"file", plant}})["ok"] == true);
  CHECK(op(omc, {{"op", "read_data"}, {"file", "data.csv"}})["ok"] == true);
  CHECK(op(omc, {{"op", "tree"}})["ok"] == true);
  CHECK(op(omc, {{"op", "git"}, {"root", ex.string()}})["ok"] == true);

  // an example's hub (Malachite's) is no hub of the user's: not listed, not a hub to open
  const json hubs = op(omc, {{"op", "hubs"}})["result"];
  REQUIRE(hubs.size() == 1);
  CHECK(hubs[0]["id"] == "h1");
  CHECK(op(omc, {{"op", "connect"}, {"hub", "hx"}})["ok"] == false);
  const json lab = op(omc, {{"op", "open_folder"}, {"path", store.example_hub.string()}})["result"];
  CHECK(lab["kind"] == "folder");
  CHECK(lab["example"]["id"] == "hubs/lab");

  // the example is as it was, byte for byte, and git sees nothing
  CHECK(snapshot(ex) == before);
  if (have_git) {
    const fs::path status = store.home.parent_path() / "git-status";
    REQUIRE(std::system((git + "status --porcelain --untracked-files=all > '" + status.string() + "'").c_str()) == 0);
    CHECK(read_text(status).empty());
  }

  // its copy is the user's: a normal folder, written as any other, and recorded
  const fs::path mine = store.home.parent_path() / "mine";
  fs::create_directories(mine);
  REQUIRE(op(omc, {{"op", "example_copy"}, {"example", "modelica/01-decay"}, {"to", mine.string()}})["ok"] == true);
  fs::copy(ex, mine / "01-decay",
           fs::copy_options::recursive | fs::copy_options::overwrite_existing);  // what the CLI copies
  const json copy = op(omc, {{"op", "open_folder"}, {"path", (mine / "01-decay").string()}})["result"];
  CHECK_FALSE(copy.contains("example"));
  CHECK(op(omc, {{"op", "create_class"},
                 {"file", (mine / "01-decay" / "New.mo").string()},
                 {"name", "New"},
                 {"within", ""}})["ok"] == true);
  CHECK(op(omc, {{"op", "rename_class"},
                 {"file", (mine / "01-decay" / "Plant.mo").string()},
                 {"name", "Plant"},
                 {"newName", "Tank"},
                 {"within", ""}})["ok"] == true);
  CHECK(json::parse(read_text(store.home / "recent.json"))["recent"][0]["path"] == (mine / "01-decay").string());
  unsetenv("ARTICULA_WORKSPACE");
}

TEST_CASE("PAPERBOAT_EXAMPLE: the folder the server was started on is that example, listed or not (paperboat#91)",
          "[articula]") {
  const Store store;
  mo::Omc omc;  // never started
  // a folder no list names: `example open` told the server it is modelica/01-decay
  const fs::path folder = store.home.parent_path() / "opened-here";
  fs::create_directories(folder);
  setenv("PAPERBOAT_EXAMPLE", "modelica/01-decay", 1);
  mo::note_launched_example(folder);
  const json opened = op(omc, {{"op", "open_folder"}, {"path", folder.string()}})["result"];
  CHECK(opened["example"]["id"] == "modelica/01-decay");
  CHECK(opened["example"]["name"] == "01 Decay");  // the list's name for that id
  const json r =
      op(omc, {{"op", "create_class"}, {"file", (folder / "New.mo").string()}, {"name", "New"}, {"within", ""}});
  CHECK(r["ok"] == false);
  CHECK_THAT(r.value("error", ""), Catch::Matchers::ContainsSubstring("01 Decay is an example"));
  CHECK_FALSE(fs::exists(folder / "New.mo"));
  CHECK_FALSE(fs::exists(store.home / "recent.json"));
  // without it (a plain folder, or a copy `example copy --open` started): no example
  unsetenv("PAPERBOAT_EXAMPLE");
  mo::note_launched_example(folder);
  CHECK_FALSE(op(omc, {{"op", "open_folder"}, {"path", folder.string()}})["result"].contains("example"));
  CHECK(op(omc,
           {{"op", "create_class"}, {"file", (folder / "New.mo").string()}, {"name", "New"}, {"within", ""}})["ok"] ==
        true);
}

TEST_CASE(
    "example list's root: every folder in one is an example; the old markers only for a paperboat without it "
    "(paperboat#91)",
    "[articula]") {
  const Store store;
  mo::Omc omc;
  const fs::path base = store.home.parent_path(), root = base / "checkout", listed = root / "modelica" / "01-decay";
  const fs::path unlisted = root / "modelica" / "02-new",
                 cached = store.home / "cache" / "examples" / "modelica" / "01-decay";
  const fs::path dir = base / "examples-dir" / "modelica" / "01-decay";
  for (const auto& d : {listed, unlisted, cached, dir}) fs::create_directories(d);
  const fs::path bin = base / "paperboat-rooted";
  std::ofstream(bin) << "#!/bin/sh\n[ \"$*\" = \"example list --json\" ] && echo '[{\"id\": \"modelica/01-decay\", "
                        "\"app\": \"articula\", \"name\": \"01 Decay\", \"path\": \""
                     << listed.string() << "\", \"root\": \"" << root.string() << "\"}]'\n";
  fs::permissions(bin, fs::perms::owner_all);
  setenv("PAPERBOAT_BIN", bin.c_str(), 1);
  setenv("PAPERBOAT_EXAMPLES_DIR", (base / "examples-dir").c_str(), 1);
  const auto example_of = [&](const fs::path& p) {
    return op(omc, {{"op", "open_folder"}, {"path", p.string()}})["result"].value("example", json());
  };
  CHECK(example_of(listed)["id"] == "modelica/01-decay");
  CHECK(example_of(unlisted)["id"] == "");  // in the root, though no list names it: read-only, without a Copy
  CHECK(op(omc,
           {{"op", "create_class"}, {"file", (unlisted / "New.mo").string()}, {"name", "New"}, {"within", ""}})["ok"] ==
        false);
  CHECK(example_of(cached)
            .is_null());  // paperboat named the roots: its cache and $PAPERBOAT_EXAMPLES_DIR are no guess of Articula's
  CHECK(example_of(dir).is_null());
  // an older paperboat (no root): where it keeps them, as before
  setenv("PAPERBOAT_BIN", (base / "paperboat").c_str(), 1);
  CHECK(!example_of(cached).is_null());
  CHECK(!example_of(dir).is_null());
  CHECK(example_of(unlisted).is_null());
  unsetenv("PAPERBOAT_EXAMPLES_DIR");
}

TEST_CASE(
    "running an example in place (check, flatten, generate, simulate, export) writes nothing into it (paperboat#75)",
    "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path ex = store.example, checkout = ex.parent_path().parent_path();
  // paperboat-examples' modelica/01-decay, as it is
  std::ofstream(ex / "Decay.mo")
      << "model Decay \"Exponential decay\"\n  parameter Real k = 2;\n  Real x(start = 1, fixed = true);\n"
      << "equation\n  der(x) = -k * x;\n  annotation(experiment(StopTime = 1));\nend Decay;\n";
  std::ofstream(ex / "README.md") << "# 01 Decay\n";
  const std::string git = "git -C '" + checkout.string() + "' ";
  const bool have_git =
      std::system((git + "init -q && " + git + "add -A && " + git + "-c user.name=t -c user.email=t@t commit -qm ex")
                      .c_str()) == 0;
  const auto before = snapshot(ex);
  const fs::path exports = store.home.parent_path() / "articula-home";
  setenv("ARTICULA_WORKSPACE", exports.c_str(), 1);

  mo::Omc omc;
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", ex.string()}})["result"]["example"]["id"] == "modelica/01-decay");
  const std::string file = (ex / "Decay.mo").string();
  const json opened = op(omc, {{"op", "open"}, {"file", file}});
  INFO(opened.dump());
  REQUIRE(opened["ok"] == true);
  CHECK(op(omc, {{"op", "check_model"}, {"model", "Decay"}})["ok"] == true);
  CHECK(op(omc, {{"op", "instantiate_model"}, {"model", "Decay"}})["ok"] == true);
  CHECK(op(omc, {{"op", "generate"}, {"source", file}, {"model", "Decay"}, {"dry", true}})["ok"] == true);
  const json sim = op(omc, {{"op", "simulate"}, {"model", "Decay"}, {"stop", 1.0}, {"vars", {"x"}}});
  INFO(sim.dump());
  CHECK(sim["ok"] == true);
  const json flat =
      op(omc,
         {{"op", "transfer"}, {"mode", "export"}, {"kind", "flat"}, {"model", "Decay"}, {"out", "out/Decay-flat.mo"}});
  INFO(flat.dump());
  CHECK(flat["ok"] == true);
  CHECK(fs::is_regular_file(exports / "exports" / "01-decay" / "out" / "Decay-flat.mo"));
  // the edits a page could send, and a save: refused
  CHECK(op(omc, {{"op", "omc"}, {"expr", "setParameterValue(Decay, k, 5)"}})["ok"] == false);
  CHECK(op(omc, {{"op", "save"}, {"model", "Decay"}})["ok"] == false);

  CHECK(snapshot(ex) == before);
  if (have_git) {
    const fs::path status = store.home.parent_path() / "git-status";
    REQUIRE(std::system(
                (git + "status --porcelain --untracked-files=all --ignored > '" + status.string() + "'").c_str()) == 0);
    CHECK(read_text(status).empty());
  }
  unsetenv("ARTICULA_WORKSPACE");
}
#endif

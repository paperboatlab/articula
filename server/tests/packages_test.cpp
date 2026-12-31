// Libraries through paperboat package: the MSL offer, uses, check and install, make and pack, changes seen through paperboatd.
#include "support.hpp"

#ifndef _WIN32

// The Modelica Standard Library is installed on a yes only (the first run's question, a model's needs notice): a first
// model with none installs nothing.
TEST_CASE("a first model with no MSL installs nothing", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Store store;
  const fs::path listed = store.home.parent_path() / "libraries.json";
  std::ofstream(listed) << R"({"packages": []})";
  const SetEnv fake("FAKE_PACKAGES", listed.string());  // the Store's paperboat writes each `package` call down
  mo::Omc omc(in_tmp());
  CHECK(omc.call("loadModel(Modelica)") == "false");
  CHECK_FALSE(fs::exists(store.home.parent_path() / "package-args"));
}

// Paperboat's QA of P8 (B4), the owner's mockup (articula-msl-offer-p8-b4e1): Articula's first run offers the index's
// Modelica Standard Library. With none: Install (paperboat package install modelica-standard-library). With a Modelica of
// yours in its way (Articula 0.3.0 added 4.1.0 loose): Replace (… --replace, paperboat#453). What it adds is the install's
// dry run. Not now and Keep mine are kept and never asked again; with the package installed, nothing is asked.
TEST_CASE("the first run offers the index's Modelica Standard Library: install, or replace yours (QA P8 B4)",
          "[articula]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-msl-offer-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir / "home");
  const fs::path bin = dir / "paperboat", calls = dir / "calls", mode = dir / "mode";
  const auto plan = [](const std::string& state) {
    return nlohmann::json{{"dry_run", true},
                          {"ok", true},
                          {"package",
                           {{"name", "modelica-standard-library"},
                            {"version", "4.0.0"},
                            {"addons",
                             {{{"kind", "modelica-library"},
                               {"name", "Modelica"},
                               {"source", {{"type", "registry"}, {"version", "4.0.0+maint.om"}}}},
                              {{"kind", "example"}, {"name", "msl/01"}, {"source", {{"type", "path"}}}}}}}},
                          {"addons",
                           {{{"kind", "modelica-library"},
                             {"name", "Modelica"},
                             {"state", state},
                             {"handler", {{"by", "runtime omc"}, {"label", "Modelica library"}}}},
                            {{"kind", "example"}, {"name", "msl/01"}, {"state", "install"}, {"handler", nullptr}}}},
                          {"dependencies", nlohmann::json::array()},
                          {"problems", nlohmann::json::array()}}
        .dump(2);
  };
  std::ofstream(dir / "install.json") << plan("install");
  std::ofstream(dir / "replace.json") << plan("replace");
  std::ofstream(bin) << "#!/bin/sh\necho \"$*\" >> '" << calls.string() << "'\n"
                     << "m=$(cat '" << mode.string() << "')\n"
                     << "case \"$*\" in\n"
                     << "  'package list --json') [ \"$m\" = installed ] && echo '[{\"name\": "
                        "\"modelica-standard-library\", \"version\": \"4.0.0\"}]' || echo '[]';;\n"
                     << "  'package list omc --json') [ \"$m\" = replace ] && echo '{\"packages\": [{\"name\": "
                        "\"Modelica\", \"version\": \"4.1.0+maint.om\"}]}' || echo '{\"packages\": []}';;\n"
                     << "  'package install modelica-standard-library --replace --dry-run --json')\n"
                     << "    [ \"$m\" = none ] && echo 'paperboat: no package modelica-standard-library in the "
                        "indexes' >&2 && exit 2\n"
                     << "    echo 'paperboat: fetching the index' >&2; cat '" << dir.string() << "/'\"$m\".json;;\n"
                     << "esac\nexit 0\n";
  fs::permissions(bin, fs::perms::owner_all);
  const SetEnv paperboat("PAPERBOAT_BIN", bin.string());
  const SetEnv home("PAPERBOAT_HOME", (dir / "home").string());
  const auto said = [&] {
    std::vector<std::string> out;
    std::ifstream in(calls);
    for (std::string l; std::getline(in, l);) out.push_back(l);
    fs::remove(calls);
    return out;
  };
  mo::Omc omc;  // never started: none of these asks omc
  const auto offer = [&](const std::string& m) {
    std::ofstream(mode) << m;
    const json r = op(omc, {{"op", "packages"}, {"action", "msl-offer"}});
    INFO(r.dump());
    REQUIRE(r["ok"] == true);
    return r["result"];
  };
  const json adds = json::parse(R"([{"what": "Modelica library", "name": "Modelica 4.0.0+maint.om"}])");

  // none: Install, with what the package adds (its examples not listed)
  json o = offer("install");
  CHECK(o["offer"] == "install");
  CHECK(o["package"] == "modelica-standard-library");
  CHECK(o["version"] == "4.0.0");
  CHECK(o["adds"] == adds);
  CHECK(o["yours"] == "");
  CHECK(said() == std::vector<std::string>{"package list --json",
                                           "package install modelica-standard-library --replace --dry-run --json"});

  // a Modelica of yours in its way: Replace, naming yours
  o = offer("replace");
  CHECK(o["offer"] == "replace");
  CHECK(o["yours"] == "4.1.0+maint.om");
  CHECK(o["adds"] == adds);
  said();

  // the package installed, or indexes without it (an older paperboat): nothing to offer
  CHECK(offer("installed")["offer"] == "");
  CHECK(said() == std::vector<std::string>{"package list --json"});
  CHECK(offer("none")["offer"] == "");
  said();

  // Replace is the install every install is (package_install, in the background), with --replace
  const json started = op(
      omc,
      {{"op", "package_install"}, {"package", "modelica-standard-library"}, {"version", "4.0.0"}, {"replace", true}});
  REQUIRE(started["ok"] == true);
  for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
    if (op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"].value("state", "") !=
        "working")
      break;
  CHECK(said() == std::vector<std::string>{"package install modelica-standard-library@4.0.0 --replace"});

  // Not now and Keep mine are kept in Paperboat's home: never asked again, paperboat not even run; and a first model
  // doesn't install the library behind your back
  CHECK_FALSE(mo::msl_declined());
  CHECK(op(omc, {{"op", "packages"}, {"action", "msl-answer"}, {"answer", "not-now"}})["ok"] == true);
  CHECK(mo::msl_declined());
  CHECK(fs::exists(dir / "home" / "articula" / "msl-offer.txt"));
  CHECK(offer("install")["offer"] == "");
  CHECK(said().empty());
  fs::remove(dir / "home" / "articula" / "msl-offer.txt");
  CHECK(op(omc, {{"op", "packages"}, {"action", "msl-answer"}, {"answer", "keep-mine"}})["ok"] == true);
  CHECK(offer("replace")["offer"] == "");
  CHECK(op(omc, {{"op", "packages"}, {"action", "msl-answer"}, {"answer", "install"}})["ok"] ==
        false);  // only a no is an answer
  fs::remove_all(dir);
}
// A paperboatd started in a Store test is the Store's: on its own socket, with its home, and gone after it; the
// sandbox's socket and environment are as they were (a daemon left on them failed later tests and the next run).
TEST_CASE("a Store's paperboatd is its own and stops with it", "[omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const std::string outer_dir = std::getenv("PAPERBOAT_RUNTIME_DIR") ? std::getenv("PAPERBOAT_RUNTIME_DIR") : "";
  const std::string outer_home = std::getenv("PAPERBOAT_HOME") ? std::getenv("PAPERBOAT_HOME") : "";
  pid_t daemon = 0;
  {
    const Store store;
    CHECK(fs::path(std::getenv("PAPERBOAT_RUNTIME_DIR")) == store.socket.parent_path());
    mo::Omc omc(in_tmp());
    CHECK(!omc.call("getVersion()").empty());  // starts paperboatd, here on the Store's socket
    daemon = daemon_pid(store.socket);         // from its hello (control.md)
    REQUIRE(daemon > 0);
  }
  CHECK(::kill(daemon, 0) != 0);  // gone with the Store, not serving the next test from its deleted home
  CHECK((std::getenv("PAPERBOAT_RUNTIME_DIR") ? std::getenv("PAPERBOAT_RUNTIME_DIR") : "") == outer_dir);
  CHECK((std::getenv("PAPERBOAT_HOME") ? std::getenv("PAPERBOAT_HOME") : "") == outer_home);
}
#endif

// A model's uses() (paperboat#259, articula#204): each library with the version it asks for, and the version loaded
// when this session has it (omc's own Modelica, "" for one that names none); one it hasn't has no `have`, and the model
// opens either way.
TEST_CASE("uses: a model's libraries, each with its version and what is loaded", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const fs::path file = fs::temp_directory_path() / "articula-uses" / "UsesTwo.mo";
  fs::create_directories(file.parent_path());
  std::ofstream(file)
      << "model UsesTwo\n  Real x(start = 1);\nequation\n  der(x) = -x;\n"
      << "  annotation(uses(Modelica(version=\"4.0.0\"), NoSuchLibraryP7(version=\"10.0.0\")));\nend UsesTwo;\n";
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
  const json uses = op(omc, {{"id", 2}, {"op", "uses"}, {"model", "UsesTwo"}});
  INFO(uses.dump());
  REQUIRE(uses["ok"] == true);
  const json r = uses["result"];
  REQUIRE(r.size() == 2);
  CHECK(r[0]["name"] == "Modelica");
  CHECK(r[0]["version"] == "4.0.0");
  // the MSL, when this session has it (an open loads it when there is one): the version loaded
  if (const std::string msl = mo::parse_value(omc.call("getVersion(Modelica)")).atom; !msl.empty())
    CHECK(r[0]["have"] == msl);
  else CHECK_FALSE(r[0].contains("have"));
  CHECK(r[1] == json{{"name", "NoSuchLibraryP7"}, {"version", "10.0.0"}});
  // loaded, and with no version of its own: still said to be there, for a shared hub's guest
  REQUIRE(omc.call("loadString(" + mo::quote("package NoSuchLibraryP7 end NoSuchLibraryP7;") + ")") == "true");
  CHECK(op(omc, {{"id", 4}, {"op", "uses"}, {"model", "UsesTwo"}})["result"][1]["have"] == "");
  CHECK(op(omc, {{"id", 3}, {"op", "uses"}, {"model", "UsesTwo); system(\"x\""}})["ok"] == false);  // a name only
  fs::remove_all(file.parent_path());
}
#ifndef _WIN32

// What a model needs (paperboat#259, P7, articula#204): the page asks the CLI (`package check --needs`, the one version
// rule) and installs what it offers (`package install <package>@<version>`, in the background: a connection answers
// one op at a time); a refusal is the CLI's words; Find in Packages… is the Launcher on its Packages page.
TEST_CASE("package_check, package_install and open_packages: the CLI asked, its words when it refuses", "[articula]") {
  const Store store;
  mo::Omc omc;  // never started: none of these asks omc
  const fs::path dir = store.home.parent_path(), cli = dir / "needs-paperboat", said = dir / "needs-said";
  std::ofstream(cli)
      << "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " << said.string() << "\ncase \"$1 $2 $3\" in\n"
      << "  \"package check --needs\") echo 'reading the indexes' >&2; echo '['; echo '  "
         "{\"kind\":\"modelica-library\",\"name\":\"Buildings\",\"range\":\"10.0.0\","
      << "\"state\":\"missing\",\"have\":null,\"from\":null,\"install\":{\"package\":\"buildings\",\"version\":\"10.0."
         "0\",\"update\":false}}'; echo ']' ;;\n"
      << "  \"package install buildings@10.0.0\") echo 'installing buildings 10.0.0'; exit 0 ;;\n"
      << "  \"package install ibpsa@3.0.1\") echo 'resolving'; echo \"paperboat: ibpsa can't be installed: IBPSA 3.0.1 "
         "needs Modelica 4.1\" >&2; echo 'you have 4.0.0 (loose)' >&2; exit 1 ;;\n"
      << "  \"launcher --page packages\"|\"launcher --page apps\") exit 0 ;;\n"
      << "  *) exit 1 ;;\nesac\n";
  fs::permissions(cli, fs::perms::owner_all);
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);

  const json needs = json::array({{{"kind", "modelica-library"}, {"name", "Buildings"}, {"range", "10.0.0"}}});
  const json checked = op(omc, {{"op", "package_check"}, {"needs", needs}});
  INFO(checked.dump());
  REQUIRE(checked["ok"] == true);
  CHECK(checked["result"][0]["install"]["package"] == "buildings");
  CHECK(op(omc, {{"op", "package_check"}, {"needs", "Buildings"}})["ok"] == false);  // not a list: the CLI never asked

  const auto wait = [&](const json& started) {
    REQUIRE(started["ok"] == true);
    json state;
    for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
      if (state = op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"];
          state.value("state", "") != "working")
        break;
    return state;
  };
  const json done = wait(op(omc, {{"op", "package_install"}, {"package", "buildings"}, {"version", "10.0.0"}}));
  CHECK(done["state"] == "done");
  CHECK(done["line"] == "installing buildings 10.0.0");
  const json refused = wait(op(omc, {{"op", "package_install"}, {"package", "ibpsa"}, {"version", "3.0.1"}}));
  CHECK(refused["state"] == "failed");
  // all it said, its steps too: the page picks the line that says why
  CHECK(refused["error"] ==
        "resolving\npaperboat: ibpsa can't be installed: IBPSA 3.0.1 needs Modelica 4.1\nyou have 4.0.0 (loose)\n");
  // words that would be an option or a path: refused, and the CLI never asked
  CHECK(op(omc, {{"op", "package_install"}, {"package", "--from"}, {"version", "1.0.0"}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_install"}, {"package", "ibpsa"}, {"version", "../x"}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_install_state"}, {"job", 9999}})["ok"] == false);

  CHECK(op(omc, {{"op", "open_packages"}})["ok"] == true);
  CHECK(op(omc, {{"op", "open_packages"}, {"page", "apps"}})["ok"] == true);
  CHECK(op(omc, {{"op", "open_packages"}, {"page", "--project"}})["ok"] == false);
  std::ifstream in(said);
  std::vector<std::string> lines;
  for (std::string line; std::getline(in, line);) lines.push_back(line);
  CHECK(lines == std::vector<std::string>{"package check --needs " + needs.dump() + " --json",
                                          "package install buildings@10.0.0", "package install ibpsa@3.0.1",
                                          "launcher --page packages", "launcher --page apps"});

  setenv("PAPERBOAT_BIN", "/nonexistent/paperboat", 1);
  CHECK(op(omc, {{"op", "package_check"}, {"needs", needs}})["ok"] == false);
  CHECK(op(omc, {{"op", "open_packages"}})["ok"] == false);
}

// With a hub open the package is listed in it too (`package install --hub`), from Paperboat 0.19.1: before, that command
// refused the install.
TEST_CASE("package_install with a hub open passes the hub, from Paperboat 0.19.1", "[articula]") {
  const Store store;
  mo::Omc omc;  // never started
  setenv("PAPERBOAT_BIN", (store.home.parent_path() / "paperboat").c_str(), 1);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", store.hub.string()}})["result"]["kind"] == "hub");
  const fs::path dir = store.home.parent_path(), cli = dir / "hub-paperboat", said = dir / "hub-said",
                 version = dir / "hub-version";
  std::ofstream(cli) << "#!/bin/sh\n[ \"$1\" = --version ] && exec cat " << version.string()
                     << "\n[ \"$1\" = package ] && printf '%s\\n' \"$*\" >> " << said.string() << "\n";
  fs::permissions(cli, fs::perms::owner_all);
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);

  const auto install = [&](const char* is, json more) {
    std::ofstream(version) << "paperboat " << is << "\n";
    fs::remove(said);
    more.update({{"op", "package_install"}, {"package", "tanks"}, {"version", "1.0.0"}});
    const json started = op(omc, more);
    REQUIRE(started["ok"] == true);
    for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
      if (op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"].value("state", "") !=
          "working")
        break;
    std::ifstream in(said);
    std::string line;
    std::getline(in, line);
    return line;
  };
  const std::string plain = "package install tanks@1.0.0", hub = " --hub " + store.hub.string();
  CHECK(install("0.19.1", json::object()) == plain + hub);
  CHECK(install("0.20.0-dev", {{"replace", true}}) == plain + " --replace" + hub);
  CHECK(install("0.19.0", json::object()) == plain);
  CHECK(install("0.19.1", {{"hub", false}}) == plain);  // the first run's offer: for every workspace
}

// Make a package from these… (paperboat#259, P7, articula#204): the page names files of its folder or hub and the server
// runs `paperboat package make` on them, a dry run for what the dialog shows, then the make itself (into the hub's
// packages/ when it works in a hub, else a folder the user gave). Install it for me now is `package install --from` the
// made folder, in the background as any install; Save as .pbpkg… is `package pack`. A refusal is the CLI's words; only
// the workspace's own files.
TEST_CASE("package_make, package_install_made and package_pack: the CLI asked, the folder's own files only",
          "[articula]") {
  const Store store;
  mo::Omc omc;  // never started: none of these asks omc
  const fs::path dir = store.base / "make", lab = dir / "lab", out = dir / "out", made = out / "mytools",
                 unwell = out / "unwell";
  fs::remove_all(dir);
  fs::create_directories(lab / "P");
  fs::create_directories(made);
  fs::create_directories(unwell);
  std::ofstream(lab / "Valve.mo") << "model Valve\nend Valve;\n";
  std::ofstream(lab / "P" / "Tank Two.mo") << "within P;\nmodel TankTwo\nend TankTwo;\n";
  std::ofstream(dir / "Outside.mo") << "model Outside\nend Outside;\n";
  std::ofstream(lab / "Room.mo") << "model Room\n  annotation(uses(Modelica(version=\"4.0.0\"), "
                                    "Buildings(version = \"12.0\"), Fluids(version=\"trunk\")));\nend Room;\n";
  fs::create_directories(lab / "Q" / "Air");
  std::ofstream(lab / "Q" / "package.mo") << "package Q\n  annotation(uses(Buildings(version=\"12.0.0\")));\nend Q;\n";
  std::ofstream(lab / "Q" / "Air" / "package.mo") << "within Q;\npackage Air\nend Air;\n";
  std::ofstream(lab / "Q" / "Air" / "Duct.mo") << "within Q.Air;\nmodel Duct\nend Duct;\n";
  std::ofstream(made / "paperboat-package.toml") << "paperboat-package = 1\n";
  std::ofstream(unwell / "paperboat-package.toml") << "paperboat-package = 1\n";
  fs::create_directories(store.hub / "packages" / "hubtools");
  std::ofstream(store.hub / "packages" / "hubtools" / "paperboat-package.toml") << "paperboat-package = 1\n";
  std::ofstream(store.hub / "Pump.mo") << "model Pump\nend Pump;\n";
  const fs::path cli = store.home.parent_path() / "make-paperboat", said = store.home.parent_path() / "make-said";
  std::ofstream(cli)
      << "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " << said.string() << "\ncase \"$1 $2 $3\" in\n"
      << "  \"package make mytools\"|\"package make hubtools\") case \"$*\" in *--dry-run*) echo 'reading the kinds' "
         ">&2; "
      << "echo '{\"name\":\"mytools\",\"folder\":\"/x/mytools\",\"files\":[],\"addons\":[],\"installed\":null}' ;;\n"
      << "    *--hub*) echo '{\"name\":\"hubtools\",\"folder\":\"" << (store.hub / "packages" / "hubtools").string()
      << "\",\"files\":1,\"hub\":\"h\"}' ;;\n"
      << "    *) echo '{\"name\":\"mytools\",\"folder\":\"" << made.string()
      << "\",\"files\":1,\"hub\":null}' ;; esac ;;\n"
      // a refusal, as the CLI answers one with --json: on stdout, its lines whole
      << "  \"package make taken\") echo 'checking' >&2; printf '%s\\n' '{\"error\":\"a package folder taken is "
         "already "
         "there\\nmake it elsewhere\",\"msg\":null}'; exit 2 ;;\n"
      << "  \"package make needy\") echo '{\"name\":\"needy\",\"folder\":\"/x/needy\",\"files\":[],\"addons\":[],"
         "\"unpackaged\":[{\"kind\":\"modelica-library\",\"name\":\"Fluids\",\"why\":\"in no package\"}]}' ;;\n"
      // a Paperboat before 0.17.0
      << "  \"package make older\") case \"$*\" in *--needs*) echo '{\"error\":\"no --needs here\","
         "\"msg\":\"paperboat.msg.unknown-flag\"}'; exit 2 ;; esac;\n"
      << "    echo '{\"name\":\"older\",\"folder\":\"/x/older\",\"files\":[],\"addons\":[]}' ;;\n"
      << "  \"package make unwell\") echo '{\"name\":\"unwell\",\"folder\":\"" << unwell.string()
      << "\",\"files\":1,\"hub\":null}' ;;\n"
      << "  \"package make given\") echo 'reading the kinds' >&2; echo '{'; echo '  \"name\": \"given\",'; echo '  "
         "\"folder\": \"/x/given\",'; echo '  \"files\": [],'; echo '  \"addons\": [],'; echo '  \"installed\": "
         "{\"name\":\"given\",\"version\":\"2.0.0\",\"source\":\"index:paperboat-index\",\"hub\":null}'; echo '}' ;;\n"
      << "  \"package make control\") echo "
         "'{\"name\":\"control\",\"folder\":\"/x/"
         "control\",\"files\":[],\"addons\":[],\"installed\":{\"name\":\"control\","
         "\"version\":\"1.2.0\",\"source\":\"index:paperboat-index\",\"hub\":null}}' ;;\n"
      << "  \"package install --from\") case \"$4\" in */unwell) printf '%s\\n' '{\"error\":\"omc failed (exit "
         "1):\\nno such file\",\"msg\":null}'; exit 2 ;; esac;\n"
      << "    echo 'installing mytools 0.1.0' >&2; echo '{'; echo '  \"installed\": "
         "[{\"kind\":\"modelica-library\",\"name\":\"Mytools\"}],'; echo '  \"pending\": [],'; echo '  \"skipped\": "
         "[]'; echo '}' ;;\n"
      << "  \"package pack " << made.string() << "\") echo 'packed " << (dir / "mytools-0.1.0.pbpkg").string()
      << "' ;;\n"
      << "  *) exit 1 ;;\nesac\n";
  fs::permissions(cli, fs::perms::owner_all);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", lab.string()}})["ok"] == true);
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);  // after the folder opens: it asks the Store's for the hubs
  const std::string valve = (lab / "Valve.mo").string(), tank = (lab / "P" / "Tank Two.mo").string();

  // the dry run: what the dialog shows, the CLI's JSON as it is; a path in the folder or a full one
  const json dry =
      op(omc, {{"op", "package_make"}, {"name", "mytools"}, {"files", {valve, "P/Tank Two.mo"}}, {"dry", true}});
  INFO(dry.dump());
  REQUIRE(dry["ok"] == true);
  CHECK(dry["result"]["folder"] == "/x/mytools");
  // the name taken (articula#225): the dry run says the package of that name you have; none, null
  CHECK(dry["result"].contains("installed"));
  CHECK(dry["result"].value("installed", json(0)).is_null());
  const json control = op(omc, {{"op", "package_make"}, {"name", "control"}, {"files", {valve}}, {"dry", true}});
  REQUIRE(control["ok"] == true);
  CHECK(control["result"].value("installed", json()).is_object());
  CHECK((control["result"]["installed"].is_object() &&
         control["result"]["installed"].value("source", "") == "index:paperboat-index"));
  // an answer pretty-printed over many lines, as paperboat's --json is (QA A): the whole of it is read
  const json given = op(omc, {{"op", "package_make"}, {"name", "given"}, {"files", {valve}}, {"dry", true}});
  REQUIRE(given["ok"] == true);
  CHECK(given["result"].value("installed", json()) ==
        json{{"name", "given"}, {"version", "2.0.0"}, {"source", "index:paperboat-index"}, {"hub", nullptr}});
  // the libraries the models use, each once with the files that use it, and none that comes with omc: Paperboat is told,
  // and so is the dialog, with Paperboat's words on one that is in no package
  const std::string room = (lab / "Room.mo").string(), duct = (lab / "Q" / "Air" / "Duct.mo").string();
  const auto needing = [&](const std::string& name) {
    const json answer = op(omc, {{"op", "package_make"}, {"name", name}, {"files", {room, duct}}, {"dry", true}});
    INFO(answer.dump());
    REQUIRE(answer["ok"] == true);
    return answer["result"];
  };
  const json rows = {
      {{"kind", "modelica-library"}, {"name", "Buildings"}, {"range", "12.0.0"}, {"files", {room, duct}}},
      {{"kind", "modelica-library"}, {"name", "Fluids"}, {"range", ""}, {"files", {room}}}};
  const json needy = needing("needy");
  CHECK(needy.value("needs", json()) == rows);
  CHECK(needy.value("unpackaged", json()) ==
        json::array({{{"kind", "modelica-library"}, {"name", "Fluids"}, {"why", "in no package"}}}));
  // one that can't be told makes the package all the same
  const json older = needing("older");
  CHECK(older.value("folder", "") == "/x/older");
  CHECK(older.value("needs", json()) == rows);
  // the make: into the folder given, with the licence
  const json make = op(omc, {{"op", "package_make"},
                             {"name", "mytools"},
                             {"files", {valve}},
                             {"to", out.string()},
                             {"license", "CC-BY-4.0"}});
  REQUIRE(make["ok"] == true);
  CHECK(make["result"]["folder"] == made.string());
  // refused by the CLI: its words, every line
  const json taken = op(omc, {{"op", "package_make"}, {"name", "taken"}, {"files", {valve}}, {"to", out.string()}});
  CHECK(taken["ok"] == false);
  CHECK(taken["error"] == "a package folder taken is already there\nmake it elsewhere");
  // refused here, the CLI never asked: a file outside the folder or not there, a name that isn't a package's (or would be
  // an option), no files, no folder to make it in (not a hub), a licence or a folder that would be an option
  for (const json& bad : {json{{"name", "mytools"}, {"files", {(dir / "Outside.mo").string()}}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", {"../Outside.mo"}}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", {"Gone.mo"}}, {"dry", true}},
                          json{{"name", "--hub"}, {"files", {valve}}, {"dry", true}},
                          json{{"name", "My Tools"}, {"files", {valve}}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", json::array()}, {"dry", true}},
                          json{{"name", "mytools"}, {"files", {valve}}},
                          json{{"name", "mytools"}, {"files", {valve}}, {"to", out.string()}, {"license", "--hub"}},
                          json{{"name", "mytools"}, {"files", {valve}}, {"to", "--hub"}},
                          json{{"name", "mytools"}, {"files", {valve}}, {"to", "relative"}}}) {
    json ask = bad;
    ask["op"] = "package_make";
    INFO(bad.dump());
    CHECK(op(omc, ask)["ok"] == false);
  }

  // a package folder this server didn't make (another package of yours, say): never installed or packed from here
  const fs::path other = dir / "other";
  fs::create_directories(other);
  std::ofstream(other / "paperboat-package.toml") << "paperboat-package = 1\n";
  CHECK(op(omc, {{"op", "package_install_made"}, {"folder", other.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_pack"}, {"folder", other.string()}, {"to", dir.string()}})["error"] ==
        "not a package made here");  // as install says

  // Install it for me now: from the made folder, in the background as any install
  const auto installed = [&](const std::string& folder) {
    const json started = op(omc, {{"op", "package_install_made"}, {"folder", folder}});
    REQUIRE(started["ok"] == true);
    json now;
    for (int i = 0; i < 200; ++i, std::this_thread::sleep_for(std::chrono::milliseconds(50)))
      if (now = op(omc, {{"op", "package_install_state"}, {"job", started["result"]["job"]}})["result"];
          now.value("state", "") != "working")
        break;
    return now;
  };
  const json state = installed(made.string());
  CHECK(state["state"] == "done");
  // what it put in, from its --json answer (pretty-printed, read whole), for the toast (QA E); its line is what it said
  CHECK(state.value("installed", -1) == 1);
  CHECK(state["line"] == "installing mytools 0.1.0");
  // refused by the CLI: its words, every line
  CHECK(op(omc, {{"op", "package_make"}, {"name", "unwell"}, {"files", {valve}}, {"to", out.string()}})["ok"] == true);
  const json refused = installed(unwell.string());
  CHECK(refused["state"] == "failed");
  CHECK(refused["error"] == "omc failed (exit 1):\nno such file");
  CHECK(op(omc, {{"op", "package_install_made"}, {"folder", out.string()}})["ok"] == false);  // not a package's folder
  CHECK(op(omc, {{"op", "package_install_made"}, {"folder", "--from"}})["ok"] == false);

  // Save as .pbpkg…
  const json packed = op(omc, {{"op", "package_pack"}, {"folder", made.string()}, {"to", dir.string()}});
  REQUIRE(packed["ok"] == true);
  CHECK(packed["result"]["line"] == "packed " + (dir / "mytools-0.1.0.pbpkg").string());
  CHECK(op(omc, {{"op", "package_pack"}, {"folder", out.string()}, {"to", dir.string()}})["ok"] == false);
  CHECK(op(omc, {{"op", "package_pack"}, {"folder", made.string()}, {"to", "relative"}})["error"] ==
        "relative isn't a folder to save it in");

  // in a hub: made into its packages/ (--hub), and installed from there recorded as the hub's
  setenv("PAPERBOAT_BIN", (store.home.parent_path() / "paperboat").c_str(), 1);
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", store.hub.string()}})["result"]["kind"] == "hub");
  setenv("PAPERBOAT_BIN", cli.c_str(), 1);
  const std::string pump = (store.hub / "Pump.mo").string(), hubtools = (store.hub / "packages" / "hubtools").string();
  CHECK(op(omc, {{"op", "package_make"}, {"name", "hubtools"}, {"files", {pump}}, {"license", "CC-BY-4.0"}})["ok"] ==
        true);
  CHECK(installed(hubtools)["state"] == "done");

  const std::string needs = R"( --needs [{"kind":"modelica-library","name":"Buildings","range":"12.0.0"},)"
                            R"({"kind":"modelica-library","name":"Fluids","range":""}])";
  std::ifstream in(said);
  std::vector<std::string> lines;
  for (std::string line; std::getline(in, line);)
    if (line.starts_with("package ")) lines.push_back(line);
  CHECK(lines == std::vector<std::string>{
                     "package make mytools " + valve + " " + tank + " --dry-run --json",
                     "package make control " + valve + " --dry-run --json",
                     "package make given " + valve + " --dry-run --json",
                     "package make needy " + room + " " + duct + " --dry-run --json" + needs,
                     "package make older " + room + " " + duct + " --dry-run --json" + needs,
                     "package make older " + room + " " + duct + " --dry-run --json",
                     "package make mytools " + valve + " --to " + out.string() + " --license CC-BY-4.0 --json",
                     "package make taken " + valve + " --to " + out.string() + " --json",
                     "package install --from " + made.string() + " --json",
                     "package make unwell " + valve + " --to " + out.string() + " --json",
                     "package install --from " + unwell.string() + " --json",
                     "package pack " + made.string() + " --to " + dir.string(),
                     "package make hubtools " + pump + " --hub " + store.hub.string() + " --license CC-BY-4.0 --json",
                     "package install --from " + hubtools + " --hub " + store.hub.string() + " --json",
                 });
  fs::remove_all(dir);
}
#endif

// paperboat#258: a Modelica library installed, updated or removed anywhere reaches every page.
TEST_CASE("a package change: the libraries it changed, by whom; any other change is none of Articula's", "[packages]") {
  using nlohmann::json;
  const json changed = {
      {"event", "packages.changed"},
      {"kinds", {"julia-package", "modelica-library"}},
      {"from", "launcher"},
      {"added",
       {{{"kind", "julia-package"}, {"name", "ControlSystems"}, {"version", "1.10.2"}, {"owners", {"control"}}},
        {{"kind", "modelica-library"}, {"name", "Buildings"}, {"version", "10.0.0"}, {"owners", {"control"}}}}},
      {"removed", json::array()},
      {"packages", {{{"name", "control"}, {"version", "0.3.1"}, {"was", "0.3.0"}}}}};
  const auto c = articula::package_change(changed, {"modelica-library"});
  REQUIRE(c);
  CHECK(*c == json{{"added", {{{"name", "Buildings"}, {"version", "10.0.0"}}}},
                   {"removed", json::array()},
                   {"package", {{"name", "control"}, {"version", "0.3.1"}, {"was", "0.3.0"}}},
                   {"from", "launcher"}});
  CHECK_FALSE(articula::package_change(changed, {"toolkit"}));  // no kind of ours
  json julia_only = changed;
  julia_only["added"].erase(1);
  CHECK_FALSE(
      articula::package_change(julia_only, {"modelica-library"}));  // its kinds name ours, but none came or went
  CHECK_FALSE(articula::package_change({{"event", "packages.failed"}, {"package", "control"}, {"why", "x"}},
                                       {"modelica-library"}));
  CHECK_FALSE(articula::package_change({{"event", "runtime.exited"}}, {"modelica-library"}));
  ::setenv("PAPERBOAT_USES", "modelica-library,example", 1);
  CHECK(articula::used_kinds() == std::vector<std::string>{"modelica-library", "example"});
  ::unsetenv("PAPERBOAT_USES");
  CHECK(articula::used_kinds() == std::vector<std::string>{"modelica-library"});
}

TEST_CASE("an engine event: what the page says in words, and a lease's why_native; no other news", "[packages]") {
  using nlohmann::json;
  for (const char* name :
       {"engine.starting", "engine.started", "engine.start_failed", "engine.machine_missing", "engine.machine_made",
        "runtime.pulling", "runtime.pull_failed", "packages.native_only", "runtime.emulated"}) {
    const json e = {{"event", name}, {"engine", "podman"}};
    CHECK(articula::engine_event(e) == e);
  }
  const json native = {
      {"event", "runtime.started"}, {"runtime", "omc"}, {"owner", "articula"}, {"why_native", "no machine"}};
  CHECK(articula::engine_event(native) == native);
  const json plain = {{"event", "runtime.started"}, {"runtime", "omc"}, {"owner", "articula"}, {"why_native", ""}};
  CHECK_FALSE(articula::engine_event(plain));  // every start: no news
  CHECK_FALSE(articula::engine_event({{"event", "runtime.exited"}}));
  CHECK_FALSE(articula::engine_event({{"event", "packages.changed"}}));
  CHECK_FALSE(articula::engine_event(json::array()));
  CHECK_FALSE(articula::engine_event({{"event", 3}}));
}

TEST_CASE(
    "the server follows a running paperboatd: subscribes, passes each library change on, and says when it missed some",
    "[packages]") {
  using nlohmann::json;
  namespace fs = std::filesystem;
  const char* was = std::getenv("PAPERBOAT_RUNTIME_DIR");
  const std::string before = was ? was : "";
  const fs::path dir = fs::temp_directory_path() / ("articula-watch-" + std::to_string(::getpid()));
  fs::create_directories(dir);
  ::setenv("PAPERBOAT_RUNTIME_DIR", dir.c_str(), 1);
  // a paperboatd of the test's own: the socket, one subscriber, one event
  const int listener = ::socket(AF_UNIX, SOCK_STREAM, 0);
  sockaddr_un addr{};
  addr.sun_family = AF_UNIX;
  const std::string sock = (dir / "control.sock").string();
  std::memcpy(addr.sun_path, sock.c_str(), sock.size() + 1);
  REQUIRE(::bind(listener, reinterpret_cast<sockaddr*>(&addr), sizeof addr) == 0);
  REQUIRE(::listen(listener, 1) == 0);
  std::mutex m;
  std::vector<json> got, told;
  {
    articula::PackageWatch watch(
        [&](const json& c) {
          std::lock_guard l(m);
          got.push_back(c);
        },
        [&](const json& e) {
          std::lock_guard l(m);
          told.push_back(e);
        });
    const int fd = ::accept(listener, nullptr, nullptr);
    REQUIRE(fd >= 0);
    char buf[256] = {};
    const ssize_t n = ::recv(fd, buf, sizeof buf - 1, 0);
    CHECK(json::parse(std::string(buf, n > 0 ? static_cast<std::size_t>(n) : 0))["op"] == "subscribe");
    const std::string ok = "{\"id\":1,\"ok\":true,\"result\":{}}\n";
    const std::string event =
        json{{"event", "packages.changed"},
             {"kinds", {"modelica-library"}},
             {"from", "terminal"},
             {"added", {{{"kind", "modelica-library"}, {"name", "Buildings"}, {"version", "10.0.0"}}}},
             {"removed", json::array()},
             {"packages", {{{"name", "buildings"}, {"version", "10.0.0"}, {"was", ""}}}}}
            .dump() +
        "\n";
    ::send(fd, ok.data(), ok.size(), 0);
    ::send(fd, event.data(), event.size(), 0);
    for (int i = 0; i < 50; ++i) {
      {
        std::lock_guard l(m);
        if (!got.empty()) break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    {
      std::lock_guard l(m);
      CHECK(told.empty());  // it heard all there was
    }
    ::close(fd);
    // it went, and one runs again: the list may have changed meanwhile, so the page is told to ask
    const int again = ::accept(listener, nullptr, nullptr);
    REQUIRE(again >= 0);
    ::send(again, ok.data(), ok.size(), 0);
    for (int i = 0; i < 50; ++i) {
      {
        std::lock_guard l(m);
        if (!told.empty()) break;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(50));
    }
    ::close(again);
  }  // the watch stops with its owner
  ::close(listener);
  if (before.empty()) ::unsetenv("PAPERBOAT_RUNTIME_DIR");
  else ::setenv("PAPERBOAT_RUNTIME_DIR", before.c_str(), 1);
  std::lock_guard l(m);
  CHECK(told == std::vector<json>{json::object({{"event", "list.changed"}})});
  REQUIRE(got.size() == 1);
  CHECK(got[0]["added"] == json{{{"name", "Buildings"}, {"version", "10.0.0"}}});
  CHECK(got[0]["from"] == "terminal");
  fs::remove_all(dir);
}
#ifndef _WIN32
// Libraries are yours, in every workspace (the owner, 2026-12-06): the panel lists and installs them through paperboat's
// packages (`paperboat package list|add omc`), the user scope that `paperboat package` and `addon` use.
TEST_CASE("the Libraries panel lists and installs the user's libraries through paperboat package (user scope)",
          "[articula]") {
  const Store store;
  const fs::path listed = store.home.parent_path() / "listed.json", args = store.home.parent_path() / "package-args";
  std::ofstream(listed) << R"({"runtime": "omc", "scope": "user", "packages": [{"name": "Modelica", "version": "3.2.3"},
    {"name": "Buildings", "version": "10.0.0"}, {"name": "Modelica", "version": "4.1.0+maint.om"}], "note": ""})";
  const SetEnv fake("FAKE_PACKAGES", listed.string());
  mo::Omc omc;
  const json status = op(omc, {{"op", "packages"}, {"action", "status"}});
  INFO(status.dump());
  REQUIRE(status["ok"] == true);
  CHECK(status["result"]["libraries"] == json::parse(R"([{"name": "Buildings", "versions": ["10.0.0"]},
    {"name": "Modelica", "versions": ["3.2.3", "4.1.0+maint.om"]}])"));
  CHECK(status["result"]["path"] == "yours, in every workspace");
  CHECK_THAT(read_text(args), Catch::Matchers::ContainsSubstring("package list omc --json"));

  fs::remove(args);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "Buildings"}, {"version", "11.0.0"}})["ok"] ==
        true);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "ModelicaTest"}})["ok"] == true);
  const std::string added = read_text(args);
  CHECK_THAT(added, Catch::Matchers::ContainsSubstring("package add omc Buildings@11.0.0\n"));
  CHECK_THAT(added, Catch::Matchers::ContainsSubstring("package add omc ModelicaTest\n"));
  const json bad = op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "BadLib"}});
  CHECK(bad["ok"] == false);
  CHECK_THAT(bad["error"].get<std::string>(), Catch::Matchers::ContainsSubstring("BadLib can't go in"));
  // only a library's name and version reach the command line
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "x; rm"}})["ok"] == false);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "Buildings"}, {"version", "1 $(x)"}})["ok"] ==
        false);
}

// #239: a library a package owns changes with that package. Switch to refuses it, naming the package, and adds nothing;
// a library added by hand (loose) still switches.
TEST_CASE("Switch to refuses a library a package owns, naming the package (#239)", "[articula]") {
  const Store store;
  const fs::path listed = store.home.parent_path() / "listed.json", addons = store.home.parent_path() / "addons.json";
  const fs::path args = store.home.parent_path() / "package-args";
  std::ofstream(listed)
      << R"({"runtime": "omc", "scope": "user", "packages": [{"name": "SystemDynamics", "version": "2.1.2"},
    {"name": "Buildings", "version": "10.0.0"}], "note": ""})";
  // pretty-printed, as paperboat 0.3.1 writes it
  std::ofstream(addons)
      << json::parse(
             R"([{"kind": "modelica-library", "name": "SystemDynamics", "owner": "qa-sysdyn", "owners": ["qa-sysdyn"]},
    {"kind": "modelica-library", "name": "Buildings", "owner": "loose", "owners": []}])")
             .dump(2);
  const SetEnv fake("FAKE_PACKAGES", listed.string()), fake_addons("FAKE_ADDONS", addons.string());
  mo::Omc omc;
  const json refused =
      op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "SystemDynamics"}, {"version", "2.1.1"}});
  CHECK(refused["ok"] == false);
  CHECK(refused["error"] ==
        "SystemDynamics came with the package qa-sysdyn: it changes with that package "
        "(paperboat package update qa-sysdyn, or Packages in the Launcher)");
  const bool added = fs::exists(args) && read_text(args).find("package add") != std::string::npos;
  CHECK_FALSE(added);
  CHECK(op(omc, {{"op", "packages"}, {"action", "install"}, {"name", "Buildings"}, {"version", "11.0.0"}})["ok"] ==
        true);
  CHECK_THAT(read_text(args), Catch::Matchers::ContainsSubstring("package add omc Buildings@11.0.0\n"));
}

// QA on 0.3.1: the picker preselected Modelica 4.2.0-dev and SystemDynamics 2.1.2-master, the first of each.
TEST_CASE("an index library's versions: releases newest first, then builds of ones to come, then branches",
          "[articula]") {
  CHECK(mo::newest_first({"master", "4.2.0-dev", "3.2.3", "4.1.0+maint.om", "4.1.0", "12.0.0", "2.1.2-master",
                          "maint/4.1.x"}) == std::vector<std::string>{"12.0.0", "4.1.0+maint.om", "4.1.0", "3.2.3",
                                                                      "4.2.0-dev", "2.1.2-master", "master",
                                                                      "maint/4.1.x"});
}

TEST_CASE("Upgrade all installs each of your libraries' newest version in the index, if it isn't there", "[articula]") {
  const json installed =
      json::parse(R"([{"name": "Buildings", "versions": ["10.0.0"]}, {"name": "Gone", "versions": ["1.0"]},
    {"name": "Modelica", "versions": ["4.0.0", "4.1.0+maint.om"]}])");
  const json index = json::parse(R"([{"name": "Buildings", "repo": "", "versions": ["11.0.0", "10.0.0", "master"]},
    {"name": "Modelica", "repo": "", "versions": ["4.1.0+maint.om", "4.0.0"]}, {"name": "Other", "repo": "", "versions": ["2.0"]}])");
  CHECK(mo::library_upgrades(installed, index) == std::vector<std::string>{"Buildings@11.0.0"});
}
#endif

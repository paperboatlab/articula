// A folder's code that does more than compute and read is evaluated once this computer's user allowed it, for the code
// as it is: saves and runs of theirs keep it, a change from anywhere else asks again.
#include "support.hpp"

#include "articula/allow.hpp"
#include "articula/guard.hpp"
#include "articula/write.hpp"
#include "../src/state.hpp"

namespace allow = articula::allow;

namespace {

void put(const fs::path& file, const std::string& text) {
  fs::create_directories(file.parent_path());
  std::ofstream(file, std::ios::binary) << text;
}

// A folder no earlier run had: what is allowed is remembered by where and what the code is.
struct Fresh {
  fs::path dir;
  explicit Fresh(const std::string& name)
      : dir(fs::temp_directory_path() / ("articula-allow-" + name + "-" +
                                         std::to_string(std::chrono::system_clock::now().time_since_epoch().count()))) {
    fs::create_directories(dir);
  }
  ~Fresh() {
    std::error_code ec;
    fs::remove_all(dir, ec);
  }
  Fresh(const Fresh&) = delete;
  Fresh& operator=(const Fresh&) = delete;
};

// The server this process is while one lives: a shared hub's, its guests allowed to run code or not.
struct Serving {
  Serving(bool run, const fs::path& root) {
    mo::server_state().shared = mo::Shared{"token", run, "", fs::canonical(root)};
  }
  ~Serving() { mo::server_state().shared.reset(); }
  Serving(const Serving&) = delete;
  Serving& operator=(const Serving&) = delete;
};

// The Rig's package.mo, its function leaving the marker `mark`; `more`: what else the function's annotation says.
std::string rig(const std::string& mark, const std::string& more = "#include <stdlib.h>") {
  return "package Rig\n  function Read \"leaves a file in omc's folder\"\n    output Integer n;\n"
         "    external \"C\" n = system(\"touch " +
         mark + "\") annotation(IncludeDirectory=\"modelica://Rig/Impl\", Include=\"" + more +
         "\");\n  end Read;\n  model M\n    Real y[Read() + 1] = {1};\n  end M;\nend Rig;\n";
}

// A package whose function leaves a marker file in omc's folder (omc calls it as it reads the model: libc has it), with a
// header of its own beside it.
void a_rig(const fs::path& dir) {
  put(dir / "Rig" / "package.mo", R"(package Rig
  function Read "leaves a file in omc's folder"
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end Read;
  model M
    Real y[Read() + 1] = {1};
  end M;
end Rig;
)");
  put(dir / "Rig" / "Resources" / "Include" / "marker.h", "static int reading(void) { return 0; }\n");
}

json ask(mo::Omc& omc, json request) {
  static int id = 100;
  request["id"] = ++id;
  return op(omc, std::move(request));
}

json held(mo::Omc& omc) {
  const json reply = ask(omc, {{"op", "code"}});
  INFO(reply.dump());
  REQUIRE(reply["ok"] == true);
  return reply["result"];
}

json read_model(mo::Omc& omc, const std::string& model) {
  return ask(omc, {{"op", "omc"}, {"expr", "getModelInstance(" + model + ")"}});
}

void open(mo::Omc& omc, const fs::path& dir, const fs::path& file) {
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  REQUIRE(ask(omc, {{"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
}

// A write of the live text, as share/live.ts makes one: the server is told of it before the file changes. `run`:
// whether all that was typed into it is from people who may run code.
void typed(const fs::path& told, const fs::path& dir, const fs::path& file, const std::string& text, bool run = true) {
  std::ofstream(told, std::ios::app | std::ios::binary) << json{{"file", file.lexically_relative(dir).generic_string()},
                                                                {"from", allow::digest(file)},
                                                                {"to", allow::sha256(text)},
                                                                {"run", run}}
                                                               .dump()
                                                        << '\n';
  put(file, text);
}

// What a person of a shared hub asks, as the share's front says who: `may` run code, or only edit.
json asks(mo::Omc& omc, const std::string& name, bool may, json request) {
  static int id = 10000;
  request["id"] = ++id;
  return op(omc, std::move(request), mo::Session{.person = {name, name, 1, may}});
}

// A model whose function runs a program as omc reads it; `note` sets one such text apart from another.
std::string writing(const std::string& name, const std::string& note) {
  return "model " + name + " \"" + note +
         "\"\n  function f\n    output Integer n;\n"
         "    external \"C\" n = system(\"touch ran\") annotation(Include=\"#include <stdlib.h>\");\n"
         "  end f;\n  Real y[f() + 1] = {1};\nend " +
         name + ";\n";
}

}  // namespace

TEST_CASE("A digest is SHA-256", "[articula][allow]") {
  CHECK(allow::sha256("") == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  CHECK(allow::sha256("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  CHECK(allow::sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq") ==
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  CHECK(allow::sha256(std::string(1000000, 'a')) == "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
}

TEST_CASE("The code's name changes with what can run, and not with notes", "[articula][allow]") {
  const Fresh f("key");
  a_rig(f.dir);
  const auto name = [&] { return allow::key(f.dir, allow::contents(f.dir, {}), {}); };
  const std::string first = name();
  CHECK(name() == first);
  // notes, data, pictures and the other apps' documents, and what a system, Git or a hub keeps for itself
  for (const char* kept : {"notes.md", "runs/out.csv", "runs/out.mat", "plot.PNG", "study.jl", "hub/page.pbr",
                           ".DS_Store", ".git/hooks/sample.sh", ".articula/trash/1/Old.mo",
                           ".paperboat/history/pc.bundle", ".paperboat/log/pc/2026-12.jsonl"}) {
    INFO(kept);
    put(f.dir / kept, "not code");
    CHECK(name() == first);
  }
  // every other file counts, whatever its name
  for (const char* changed : {"Rig/package.mo", "Rig/Resources/Include/marker.h", "Rig/Resources/data.txt",
                              "shared/helper.c", "lib/libx.so.1", "Other.mo", "build.py", "stuff/helper.inl",
                              "stuff/tables.tpp", "stuff/symbols.def", "stuff/helper", "CMakeLists.txt"}) {
    INFO(changed);
    const std::string before = name();
    put(f.dir / changed, read_text(f.dir / changed) + "\n// changed");
    CHECK(name() != before);
  }
  // a linked folder is named by where it leads, and what lies behind it counts
  const Fresh away("away");
  put(away.dir / "x.c", "int x;");
  const std::string unlinked = name();
  fs::create_directory_symlink(away.dir, f.dir / "linked");
  const std::string linked = name();
  CHECK(linked != unlinked);
  put(away.dir / "x.c", "int x = 1;");
  CHECK(name() != linked);
  // links that lead back are walked once, and one to a folder that holds this one not at all
  fs::create_directory_symlink(f.dir, away.dir / "back");
  fs::create_directory_symlink("..", f.dir / "up");
  const std::string looped = name();
  CHECK(name() == looped);
  CHECK(allow::code_files(f.dir, {}).size() < 20);
}

TEST_CASE("What is allowed is kept outside the folder, and a shared hub writes none of it there", "[articula][allow]") {
  const Fresh f("store");
  const SetEnv home("PAPERBOAT_HOME", (f.dir / "home").string());
  CHECK_FALSE(allow::allowed("abc"));
  allow::allow("abc");
  CHECK(allow::allowed("abc"));
  CHECK(fs::exists(f.dir / "home" / "articula" / "allowed-code.txt"));
  {
    const Serving shared(true, f.dir);
    allow::allow("def");
    CHECK(allow::allowed("def"));  // for as long as the hub is shared
  }
  CHECK_FALSE(allow::allowed("def"));
  const Serving shared(false, f.dir);
  allow::allow("ghi");
  CHECK_FALSE(allow::allowed("ghi"));
}

// ── Against omc ─────────────────────────────────────────────────────────────

TEST_CASE("A folder's code is named, allowed once, and asked about again when it changes", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("rig");
  a_rig(f.dir);
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, f.dir / "Rig" / "package.mo");
  const fs::path marker = fs::path(omc.workdir()) / "ran";
  fs::remove(marker);

  CHECK(read_model(omc, "Rig.M").value("msg", "") == "articula.msg.code-not-run");
  CHECK_FALSE(fs::exists(marker));
  const json first = held(omc);
  CHECK(first["held"] == true);
  CHECK(first["file"] == "Rig/package.mo");
  CHECK(first["class"] == "Rig.Read");
  CHECK(first["changed"] == false);
  CHECK(first["shared"] == false);

  const json stale = ask(omc, {{"op", "allow_code"}, {"key", "not-the-key"}});
  CHECK(stale.value("msg", "") == "articula.msg.code-changed");
  CHECK(read_model(omc, "Rig.M")["ok"] == false);
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", first["key"]}})["ok"] == true);
  CHECK(held(omc)["held"] == false);
  CHECK(read_model(omc, "Rig.M")["ok"] == true);
  CHECK(fs::exists(marker));

  // the header changes, as a pull would: the Modelica is the same, and it asks
  put(f.dir / "Rig" / "Resources" / "Include" / "marker.h", "static int reading(void) { return 1; }  /* another */\n");
  CHECK(read_model(omc, "Rig.M").value("msg", "") == "articula.msg.code-not-run");
  const json again = held(omc);
  CHECK(again["key"] != first["key"]);
  CHECK(again["changed"] == true);
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", again["key"]}})["ok"] == true);

  // omc comes to hold more than the folder's files say (text with no file): it asks, and the folder hasn't changed
  REQUIRE(omc.call("loadString(" + mo::quote("model Extra end Extra;") + ")") == "true");
  const json more = held(omc);
  CHECK(more["held"] == true);
  CHECK(more["changed"] == false);
}

TEST_CASE("What this computer allowed holds for a shared hub's guests who may run code, and for no other",
          "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("guests");
  a_rig(f.dir);
  const fs::path file = f.dir / "Rig" / "package.mo";
  {
    mo::Omc omc(mo::Omc::Options{.project = f.dir});
    open(omc, f.dir, file);
    REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
  }
  for (const bool run : {true, false}) {
    INFO(run);
    const Serving serving(run, f.dir);
    mo::Omc omc(mo::Omc::Options{.project = f.dir});
    REQUIRE(omc.call("loadModel(Modelica)") == "true");
    REQUIRE(omc.call("loadFile(" + mo::quote(file.string()) + ")") == "true");
    const json reply = read_model(omc, "Rig.M");
    INFO(reply.dump().substr(0, 400));
    CHECK(reply["ok"] == run);
    if (!run) CHECK(reply.value("msg", "") == "articula.msg.needs-run");
    const json now = held(omc);
    CHECK(now["held"] == !run);
    CHECK(now["shared"] == true);
    CHECK(now["may_run"] == run);
    CHECK(now["changed"] == false);
    // a guest who may not run code gives nothing
    CHECK(ask(omc, {{"op", "allow_code"}, {"key", now["key"]}}).value("msg", "") ==
          (run ? "" : "articula.msg.needs-run"));
  }
}

TEST_CASE("The window's own saves keep what was allowed, and give nothing that wasn't", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("save");
  a_rig(f.dir);
  put(f.dir / "Plain.mo", "model Plain\n  Real y = time;\nend Plain;\n");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, f.dir / "Rig" / "package.mo");  // loaded, so what omc holds does more than compute
  REQUIRE(ask(omc, {{"op", "open"}, {"file", (f.dir / "Plain.mo").string()}})["ok"] == true);
  const auto save = [&](const std::string& comment) {
    const json reply = ask(omc, {{"op", "save"},
                                 {"model", "Plain"},
                                 {"file", (f.dir / "Plain.mo").string()},
                                 {"content", "model Plain \"" + comment + "\"\n  Real y = time;\nend Plain;\n"}});
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
  };

  save("not allowed yet");
  CHECK(held(omc)["held"] == true);
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
  save("allowed, and saved in the window");
  CHECK(held(omc)["held"] == false);
  const json made = ask(omc, {{"op", "create_class"}, {"name", "Another"}, {"file", (f.dir / "Another.mo").string()}});
  INFO(made.dump());
  REQUIRE(made["ok"] == true);
  CHECK(held(omc)["held"] == false);
  // and a class of theirs that goes to the trash
  const std::string another = (f.dir / "Another.mo").string();
  REQUIRE(ask(omc, {{"op", "open"}, {"file", another}})["ok"] == true);
  REQUIRE(ask(omc, {{"op", "delete_class"}, {"file", another}, {"name", "Another"}})["ok"] == true);
  CHECK(held(omc)["held"] == false);

  // a file dropped on the window comes from outside
  REQUIRE(ask(omc, {{"op", "open"},
                    {"file", (f.dir / "Dropped.mo").string()},
                    {"content", "model Dropped\nend Dropped;\n"}})["ok"] == true);
  CHECK(held(omc)["held"] == true);
  save("saved after the drop");
  CHECK(held(omc)["held"] == true);
}

TEST_CASE("Code the person writes in the window is theirs", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("own");
  put(f.dir / "Plain.mo", "model Plain\nend Plain;\n");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, f.dir / "Plain.mo");
  const std::string written =
      "model Plain\n  function f output Integer n; external \"C\" n = abs(-1); end f;\n  Real y[f()] = {1};\n"
      "end Plain;\n";
  REQUIRE(
      ask(omc,
          {{"op", "save"}, {"model", "Plain"}, {"file", (f.dir / "Plain.mo").string()}, {"content", written}})["ok"] ==
      true);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", (f.dir / "Plain.mo").string()}})["ok"] == true);
  CHECK(held(omc)["held"] == false);
  CHECK(read_model(omc, "Plain")["ok"] == true);
}

TEST_CASE("A run the person asks for allows the folder's code", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("run");
  a_rig(f.dir);
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, f.dir / "Rig" / "package.mo");
  CHECK(held(omc)["held"] == true);
  ask(omc, {{"op", "simulate"}, {"model", "Rig.M"}, {"stop", 1}});
  CHECK(held(omc)["held"] == false);
  CHECK(read_model(omc, "Rig.M")["ok"] == true);
  // asking after a served export runs nothing and allows nothing
  put(f.dir / "Rig" / "Resources" / "Include" / "marker.h", "static int reading(void) { return 2; }\n");
  ask(omc, {{"op", "export"}, {"mode", "status"}, {"port", 0}});
  CHECK(held(omc)["held"] == true);
}

// save_typed writes without omc while a run holds it (#1064): what is saved then is the window's own, as any save is.
TEST_CASE("Code allowed as a run began stays allowed with what is saved while it goes", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("saved-while-running");
  const fs::path file = f.dir / "Rig" / "package.mo";
  // a function that runs as omc reads the model, and one that makes the run last some seconds
  const std::string text = R"(package Rig
  function Read
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end Read;
  function busy
    input Real t;
    output Real y;
  protected
    Real s = 0;
  algorithm
    for i in 1:3000000 loop
      s := s + sin(i * t);
    end for;
    y := s * 1e-7;
  end busy;
  model M
    Real y[Read() + 1] = {1};
    Real x(start = 0, fixed = true);
  equation
    der(x) = busy(time) - x;
  end M;
end Rig;
)";
  put(file, text);
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  std::promise<void> began;
  std::atomic<bool> told = false, over = false;
  const mo::Session session{[&](const std::string& push) {
    const bool goes =
        push.find("\"compiling\"") != std::string::npos || push.find("\"simulating\"") != std::string::npos;
    if (goes && !told.exchange(true)) began.set_value();
  }};
  std::jthread run([&] {
    op(omc, {{"id", 1}, {"op", "simulate"}, {"model", "Rig.M"}, {"stop", 200.0}, {"intervals", 20}}, session);
    over = true;
  });
  REQUIRE(began.get_future().wait_for(std::chrono::minutes(5)) == std::future_status::ready);
  const json saved = ask(
      omc,
      {{"op", "save_typed"}, {"file", file.string()}, {"content", text + "// typed during the run\n"}, {"base", text}});
  CHECK_FALSE(over);
  REQUIRE(saved["result"]["written"] == true);
  run.join();
  CHECK(held(omc)["held"] == false);
  CHECK(read_model(omc, "Rig.M")["ok"] == true);
}

TEST_CASE("A file the code takes in by another name is part of it", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("included");
  put(f.dir / "Rig" / "package.mo", rig("ran", "#include <stdlib.h>\n#include \\\"read.inl\\\""));
  put(f.dir / "Rig" / "Impl" / "read.inl", "static int reading(void) { return 0; }\n");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, f.dir / "Rig" / "package.mo");
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
  CHECK(read_model(omc, "Rig.M")["ok"] == true);
  put(f.dir / "Rig" / "Impl" / "read.inl", "static int reading(void) { return 1; }  /* another */\n");
  CHECK(read_model(omc, "Rig.M").value("msg", "") == "articula.msg.code-not-run");
  CHECK(held(omc)["changed"] == true);
}

TEST_CASE("What is evaluated is what the files say, not what omc read earlier", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("earlier");
  const fs::path file = f.dir / "Rig" / "package.mo";
  const fs::path extra = f.dir / "Rig" / "Extra.mo";
  put(file, rig("allowed"));
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  const fs::path work = omc.workdir();
  for (const char* mark : {"allowed", "other", "extra"}) fs::remove(work / mark);
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);

  // omc reads another text, and the file is then as it was
  const auto other_then_back = [&] {
    put(file, rig("other"));
    REQUIRE(ask(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);
    CHECK(held(omc)["held"] == true);
    put(file, rig("allowed"));
  };
  other_then_back();
  CHECK(read_model(omc, "Rig.M")["ok"] == true);
  CHECK(fs::exists(work / "allowed"));
  CHECK_FALSE(fs::exists(work / "other"));

  // a save made while omc's text isn't the file's keeps nothing allowed
  other_then_back();
  json save{{"op", "save"}, {"model", "Rig"}, {"file", file.string()}};
  CHECK(ask(omc, save).value("msg", "") == "articula.msg.changed-on-disk");  // pressed, it asks first (#420)
  save["base"] = rig("allowed");                                             // and writes over what was asked about
  const json saved = ask(omc, save);
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(held(omc)["held"] == true);
  CHECK(read_model(omc, "Rig.M")["ok"] == false);
  CHECK_FALSE(fs::exists(work / "other"));

  // a class whose file is gone again goes from omc too
  put(file, rig("allowed"));
  put(extra,
      "within Rig;\nmodel Extra\n  function f\n    output Integer n;\n"
      "    external \"C\" n = system(\"touch extra\") annotation(Include=\"#include <stdlib.h>\");\n  end f;\n"
      "  Real y[f() + 1] = {1};\nend Extra;\n");
  REQUIRE(ask(omc, {{"op", "open"}, {"file", extra.string()}})["ok"] == true);
  CHECK(held(omc)["held"] == true);
  fs::remove(extra);
  CHECK(held(omc)["held"] == false);
  CHECK(omc.call("getClassNames(Rig)").find("Extra") == std::string::npos);
  read_model(omc, "Rig.Extra");
  CHECK_FALSE(fs::exists(work / "extra"));
}

namespace {

// Rig open on its Tank, the folder's code allowed, and a part and a value of y that nobody saved. Where another program
// gives y one too, they can't be put into its text (what can: "A save puts the window's edits into…").
struct Unsaved {
  Fresh f{"unsaved"};
  fs::path file = f.dir / "Rig" / "Tank.mo";
  std::string opened = "within Rig;\nmodel Tank\n  Real y = time;\nend Tank;\n";
  mo::Omc omc{mo::Omc::Options{.project = f.dir}};

  Unsaved() {
    a_rig(f.dir);
    put(file, opened);
    open(omc, f.dir, file);
    REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
    REQUIRE(read_model(omc, "Rig.Tank")["ok"] == true);
    const json added = ask(omc, {{"op", "omc"},
                                 {"model", "Rig.Tank"},
                                 {"from", file.string()},
                                 {"expr", "addComponent(part, Real, Rig.Tank)"}});
    INFO(added.dump());
    REQUIRE(added["ok"] == true);
    REQUIRE(ask(omc, {{"op", "omc"},
                      {"model", "Rig.Tank"},
                      {"from", file.string()},
                      {"expr", "setElementModifierValue(Rig.Tank, y, $Code(=5))"}})["ok"] == true);
  }
  json save(json more = json::object()) {
    more.update({{"op", "save"}, {"model", "Rig.Tank"}, {"file", file.string()}, {"from", file.string()}});
    return ask(omc, std::move(more));
  }
  // nothing is evaluated, nothing can be allowed, and the window still has its part
  void check_kept(bool gone) {
    CHECK(read_model(omc, "Rig.Tank").value("msg", "") == "articula.msg.code-not-run");
    const json now = held(omc);
    CHECK(now["held"] == true);
    CHECK(now["unsaved"] == true);
    CHECK(now["gone"] == gone);
    CHECK(now["file"] == "Rig/Tank.mo");
    CHECK(now["key"] == "");
    CHECK(omc.call("list(Rig.Tank)").find("part") != std::string::npos);
  }
};

}  // namespace

TEST_CASE("Unsaved changes stay when their file changes outside, and can be saved", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  Unsaved u;
  const std::string outside = "within Rig;\nmodel Tank\n  Real y = 2 * time;\nend Tank;\n";
  put(u.file, outside);
  u.check_kept(false);

  // text typed over what was opened is asked about, and nothing is written
  const std::string typed = "within Rig;\nmodel Tank\n  Real y = 3 * time;\nend Tank;\n";
  CHECK(u.save({{"content", typed}, {"base", u.opened}}).value("msg", "") == "articula.msg.changed-on-disk");
  CHECK(read_text(u.file) == outside);
  u.check_kept(false);

  // Save asks too (#420): nothing is written over what they haven't been asked about
  for (const json& more : {json::object(), json{{"base", u.opened}}}) {
    CHECK(u.save(more).value("msg", "") == "articula.msg.changed-on-disk");
    CHECK(read_text(u.file) == outside);
    u.check_kept(false);
  }
  // Keep mine writes the window's part over what they were asked about
  const json saved = u.save({{"base", outside}});
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(read_text(u.file).find("part") != std::string::npos);
  const json now = held(u.omc);
  CHECK(now["unsaved"] == false);
  CHECK(now["changed"] == true);  // the file changed outside, so it asks again, as for any change
  REQUIRE(ask(u.omc, {{"op", "allow_code"}, {"key", now["key"]}})["ok"] == true);
  CHECK(read_model(u.omc, "Rig.Tank")["ok"] == true);

  // and the typed text, made from what the file holds now
  REQUIRE(u.save({{"content", typed}, {"base", read_text(u.file)}})["ok"] == true);
  CHECK(read_text(u.file) == typed);
}

TEST_CASE("A save nobody asked for never writes over a change from outside", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  // a folder with nothing that acts: the line says it all the same
  const Fresh f("unasked");
  const fs::path file = f.dir / "Tank.mo";
  put(file, "model Tank\n  Real y = time;\nend Tank;\n");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  const auto add = [&](const std::string& part) {
    REQUIRE(ask(omc, {{"op", "omc"},
                      {"model", "Tank"},
                      {"from", file.string()},
                      {"expr", "addComponent(" + part + ", Real, Tank)"}})["ok"] == true);
    // a value another program changes too: can't be put into its text
    REQUIRE(ask(omc, {{"op", "omc"},
                      {"model", "Tank"},
                      {"from", file.string()},
                      {"expr", "setElementModifierValue(Tank, y, $Code(=5))"}})["ok"] == true);
  };
  const json save = {{"op", "save"}, {"model", "Tank"}, {"file", file.string()}, {"from", file.string()}};
  json unasked = save;
  unasked["unasked"] = true;
  add("first");

  const std::string outside = "model Tank\n  Real y = 2 * time;\nend Tank;\n";
  for (const bool gone : {false, true}) {
    INFO(gone);
    if (gone) fs::remove(file);
    else put(file, outside);
    CHECK(ask(omc, unasked).value("msg", "") == "articula.msg.changed-outside");
    CHECK(fs::exists(file) == !gone);
    if (!gone) CHECK(read_text(file) == outside);
    const json now = held(omc);
    CHECK(now["held"] == false);
    CHECK(now["unsaved"] == true);
    CHECK(now["gone"] == gone);
    CHECK(now["file"] == "Tank.mo");
    // nor does Save, until the person is asked (#420, #639)
    CHECK(ask(omc, save).value("msg", "") == (gone ? "articula.msg.file-removed" : "articula.msg.changed-on-disk"));
    CHECK(fs::exists(file) == !gone);
    if (!gone) CHECK(read_text(file) == outside);
  }

  // asked, it keeps the window's changes; then a save by itself writes over the file as it was last written
  json again = save;
  again["base"] = nullptr;
  REQUIRE(ask(omc, again)["ok"] == true);
  CHECK(read_text(file).find("first") != std::string::npos);
  CHECK(held(omc)["unsaved"] == false);
  add("second");
  const json by_itself = ask(omc, unasked);
  INFO(by_itself.dump());
  REQUIRE(by_itself["ok"] == true);
  CHECK(read_text(file).find("second") != std::string::npos);
}

TEST_CASE("A save puts the window's edits into what another program wrote meanwhile (#517)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("both");
  const fs::path file = f.dir / "Lab.mo";
  const auto lab = [](const std::string& typed) {
    return "package Lab\r\n  model Tank\r\n    parameter Real k = 1; // by hand\r\n" + typed +
           "  end Tank;\r\n  model Pump\r\n    Real y=time;\r\n  end Pump;\r\nend Lab;\r\n";
  };
  put(file, lab(""));
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  const auto edit = [&](const std::string& model, const std::string& expr) {
    REQUIRE(ask(omc, {{"op", "omc"}, {"model", model}, {"from", file.string()}, {"expr", expr}})["ok"] == true);
  };
  const auto save = [&](json more = json::object()) {
    more.update({{"op", "save"}, {"model", "Lab.Tank"}, {"file", file.string()}, {"from", file.string()}});
    return ask(omc, std::move(more));
  };

  // two windows' edits, of two classes of the file, and typing in it
  edit("Lab.Tank", "setElementModifierValue(Lab.Tank, k, $Code(=2))");
  edit("Lab.Pump", "addComponent(p, Real, Lab.Pump)");
  put(file, lab("    Real typed; // meanwhile\r\n"));
  const json saved = save();
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(saved["result"]["others"] == true);
  std::string both = lab("    Real typed; // meanwhile\r\n");
  both.replace(both.find("k = 1"), 5, "k = 2");
  const std::string now = read_text(file);
  CHECK(now.starts_with(both.substr(0, both.find("  model Pump"))));
  CHECK(now.find("    Real y=time;\r\n    Real p;\r\n") != std::string::npos);
  CHECK(omc.call("list(Lab.Tank)").find("typed") != std::string::npos);
  CHECK(held(omc)["unsaved"] == false);

  // a save by itself does, too; and nothing is left to put in twice
  edit("Lab.Tank", "deleteComponent(typed, Lab.Tank)");
  put(file, now + "// the end\r\n");
  REQUIRE(save({{"unasked", true}})["ok"] == true);
  CHECK(read_text(file).find("typed") == std::string::npos);
  CHECK(read_text(file).ends_with("end Lab;\r\n// the end\r\n"));

  // the icon drawn here, and typing there
  const json shape = {{"t", "rect"}, {"x", 20}, {"y", 20}, {"w", 60}, {"h", 60}};
  const json icon = {{"was", {{"g", json::array()}}}, {"now", {{"g", {shape}}}}};
  REQUIRE(ask(omc, {{"op", "set_icon"}, {"model", "Lab.Tank"}, {"from", file.string()}, {"icon", icon}})["ok"] == true);
  put(file, "// meanwhile\r\n" + read_text(file));
  CHECK(save()["result"]["others"] == true);
  CHECK(read_text(file).starts_with("// meanwhile\r\npackage Lab"));
  CHECK(read_text(file).find("Icon(graphics = {Rectangle(extent = {{-60, -60}, {60, 60}}") != std::string::npos);

  // a part moved here, and its name's line changed there: both. Moved there, too: it asks
  const auto move = [&](const std::string& to) {
    edit("Lab.Pump", "updateComponent(p, Real, Lab.Pump, annotate=Placement(visible=true, " + to + "))");
  };
  move("transformation(extent={{-10,-10},{10,10}})");
  REQUIRE(save()["ok"] == true);
  const std::string placed = read_text(file), extent = "{{-10, -10}, {10, 10}}";
  INFO(placed);
  const auto with = [&](const std::string& old, const std::string& text) {
    std::string out = placed;
    REQUIRE(out.find(old) != std::string::npos);
    return out.replace(out.find(old), old.size(), text);
  };
  move("transformation(extent={{10,-10},{30,10}})");
  put(file, with("Real p", "Real p(start = 4)"));
  REQUIRE(save()["ok"] == true);
  CHECK(read_text(file) == [&] {
    std::string out = with("Real p", "Real p(start = 4)");
    return out.replace(out.find(extent), extent.size(), "{{10, -10}, {30, 10}}");
  }());
  put(file, placed);
  REQUIRE(ask(omc, {{"op", "omc"}, {"model", "Lab.Pump"}, {"from", file.string()}, {"expr", "list(Lab.Pump)"}})["ok"] ==
          true);
  move("transformation(extent={{10,-10},{30,10}})");
  const std::string moved = with(extent, "{{-10, 10}, {10, 30}}");
  put(file, moved);
  CHECK(save().value("msg", "") == "articula.msg.changed-on-disk");
  CHECK(read_text(file) == moved);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", file.string()}})["ok"] == true);  // Load from disk

  // what it would change is changed there or gone, or the text is half typed: it asks, and writes nothing
  edit("Lab.Tank", "setElementModifierValue(Lab.Tank, k, $Code(=3))");
  std::string gone = lab("");
  gone.erase(gone.find("    parameter"), std::string("    parameter Real k = 1; // by hand\r\n").size());
  for (const std::string& other : {lab(""), gone, lab("    Real half")}) {
    put(file, other);
    CHECK(save().value("msg", "") == "articula.msg.changed-on-disk");
    CHECK(read_text(file) == other);
  }
}

TEST_CASE("A class is read again from its file when something else wrote it, unless a window has edits of it (#615)",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("follow");
  const fs::path file = f.dir / "Lab.mo";
  const auto lab = [](const std::string& typed, const std::string& name = "Tank") {
    return "package Lab\n  model " + name + "\n    parameter Real k = 1; // by hand\n" + typed + "  end " + name +
           ";\n  model Pump\n    Real y=time;\n  end Pump;\nend Lab;\n";
  };
  put(file, lab(""));
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  std::size_t said = 0;
  const auto state = [&] {
    const json reply = ask(omc, {{"op", "catch_up"}, {"model", "Lab.Tank"}, {"from", file.string()}});
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
    said = reply["result"]["messages"].size();
    return reply["result"].value("state", "");
  };
  const auto has = [&](const std::string& part) { return omc.call("list(Lab.Tank)").find(part) != std::string::npos; };
  const auto set_k = [&](const std::string& value) {
    REQUIRE(ask(omc, {{"op", "omc"},
                      {"model", "Lab.Tank"},
                      {"from", file.string()},
                      {"expr", "setElementModifierValue(Lab.Tank, k, $Code(=" + value + "))"}})["ok"] == true);
  };
  CHECK(state() == "same");
  put(file, lab("    Real one;\n"));
  CHECK(state() == "read");
  CHECK(has("one"));
  CHECK(state() == "same");

  // half typed: what omc has stays, until the text can be read
  put(file, lab("    Real one;\n    Real half"));
  CHECK(state() == "kept");
  CHECK(said > 0);
  CHECK(has("one"));
  put(file, lab("    Real one;\n    Real half;\n"));
  CHECK(state() == "read");
  CHECK(said == 0);
  CHECK(has("half"));

  // edits stay, and the file is read once every one of them is taken back
  set_k("2");
  put(file, lab("    Real two;\n"));
  CHECK(state() == "kept");
  CHECK(has("k = 2"));
  CHECK_FALSE(has("two"));
  CHECK(held(omc)["unsaved"] == true);
  set_k("1");
  CHECK(state() == "read");
  CHECK(has("two"));
  CHECK(held(omc)["unsaved"] == false);
  // and the next save puts in what was made since alone
  set_k("5");
  put(file, lab("    Real three;\n"));
  REQUIRE(ask(omc, {{"op", "save"}, {"model", "Lab.Tank"}, {"file", file.string()}, {"from", file.string()}})["ok"] ==
          true);
  std::string both = lab("    Real three;\n");
  CHECK(read_text(file) == both.replace(both.find("k = 1"), 5, "k = 5"));

  // another name for the class, and no file: the class stays as it was read
  put(file, lab("", "Vessel"));
  CHECK(state() == "gone");
  CHECK(has("k = 5"));
  fs::remove(file);
  CHECK(state() == "gone");
  CHECK(has("k = 5"));
  put(file, lab("    Real back;\n"));
  CHECK(state() == "read");
  CHECK(has("back"));
  // another page removed it, and omc has let its class go
  REQUIRE(ask(omc, {{"op", "delete_class"}, {"file", file.string()}, {"name", "Lab"}})["ok"] == true);
  held(omc);
  CHECK(state() == "gone");
}

TEST_CASE("An edit that was undone doesn't come back, and leaves the file to be followed (#624)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("undone");
  const fs::path file = f.dir / "Tank.mo";
  const auto tank = [](const std::string& k, const std::string& typed, const std::string& h = "h=2") {
    return "model Tank\n  parameter Real k = " + k + "; // by hand\n  parameter Real " + h + ";\n" + typed +
           "end Tank;\n";
  };
  put(file, tank("1", ""));
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  const json of = {{"model", "Tank"}, {"from", file.string()}};
  const auto run = [&](json request) {
    request.update(of);
    const json reply = ask(omc, request);
    INFO(request.dump() << " -> " << reply.dump());
    REQUIRE(reply["ok"] == true);
    return reply["result"];
  };
  const auto list = [&] { return mo::parse_value(omc.call("list(Tank)")).atom; };
  const auto set = [&](const std::string& name, const std::string& value) {
    const std::string call = "setElementModifierValue(Tank, " + name + ", $Code(=" + value + "))";
    run({{"op", "omc"}, {"expr", call}});
    return call;
  };
  const auto undo = [&](const std::string& was, const json& calls) {
    json back = {{"op", "put_back"}, {"was", was}, {"after", list()}, {"calls", calls}};
    back["parts"] = back["wires"] = json::array();
    CHECK(run(back)["own"] == true);
  };
  const std::string first = list();
  set("k", "3");
  undo(first, json::array());
  put(file, tank("1", "  Real one;\n"));
  CHECK(held(omc)["unsaved"] == false);
  CHECK(run({{"op", "catch_up"}})["state"] == "read");

  // of two edits one was undone: the other alone goes into what somebody else wrote
  const std::string call = set("h", "5"), second = list();
  set("k", "3");
  undo(second, json::array({call}));
  put(file, tank("1", "  Real one;\n  Real two;\n"));
  CHECK(held(omc)["unsaved"] == true);
  CHECK(run({{"op", "save"}, {"calls", json::array({call})}})["others"] == true);
  CHECK(read_text(file) == tank("1", "  Real one;\n  Real two;\n", "h=5"));
}

TEST_CASE("What is typed while omc reads a large file is no reason to ask at the next save (#615)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("typing");
  const fs::path file = f.dir / "Lab.mo";
  std::string rest;
  for (int i = 0; i < 4000; ++i) {
    const std::string name = "Part" + std::to_string(i);
    rest += "  model " + name +
            "\n    parameter Real a = 1 \"one\";\n    Real x = a * time;\n    Real y = 2 * x + a;\n  end " + name +
            ";\n";
  }
  const auto lab = [&](const std::string& typed) {
    return "package Lab\n  model Tank\n    parameter Real k = 1;\n  end Tank;\n" + rest + "end Lab;\n// " + typed +
           "\n";
  };
  put(file, lab(""));
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  put(file, lab("first"));
  std::string typed;
  std::atomic<bool> stop = false;
  std::jthread typing([&] {
    for (int i = 0; !stop; ++i) {
      std::this_thread::sleep_for(std::chrono::milliseconds(20));
      typed = std::to_string(i);
      mo::write_file(file, lab(typed));
    }
  });
  const json read = ask(omc, {{"op", "catch_up"}, {"model", "Lab.Tank"}, {"from", file.string()}});
  stop = true;
  typing.join();
  CHECK(read["result"].value("state", "") == "read");
  REQUIRE(ask(omc, {{"op", "omc"},
                    {"model", "Lab.Tank"},
                    {"from", file.string()},
                    {"expr", "setElementModifierValue(Lab.Tank, k, $Code(=2))"}})["ok"] == true);
  const json saved =
      ask(omc, {{"op", "save"}, {"model", "Lab.Tank"}, {"file", file.string()}, {"from", file.string()}});
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  std::string both = lab(typed);
  CHECK(read_text(file) == both.replace(both.find("k = 1"), 5, "k = 2"));
}

TEST_CASE("Unsaved changes stay when their file is deleted outside, and Save writes it back once asked",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  Unsaved u;
  fs::remove_all(u.file.parent_path());
  u.check_kept(true);
  // the diagram's changes and typed text alike: nobody said yet that the file is to be there again (#639)
  const std::string typed = "within Rig;\nmodel Tank\n  Real y = 3 * time;\nend Tank;\n";
  for (const json& more : {json::object(), json{{"content", typed}, {"base", u.opened}}}) {
    CHECK(u.save(more).value("msg", "") == "articula.msg.file-removed");
    CHECK_FALSE(fs::exists(u.file.parent_path()));
  }
  u.check_kept(true);
  const json saved = u.save({{"base", nullptr}});
  INFO(saved.dump());
  REQUIRE(saved["ok"] == true);
  CHECK(saved["result"]["made"] == true);
  REQUIRE(fs::exists(u.file));
  CHECK(read_text(u.file).find("part") != std::string::npos);
  CHECK(held(u.omc)["unsaved"] == false);
}

TEST_CASE("A class the window deletes goes, whatever of it was unsaved", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  Unsaved u;
  REQUIRE(ask(u.omc, {{"op", "delete_class"}, {"file", u.file.string()}, {"name", "Tank"}})["ok"] == true);
  const json now = held(u.omc);
  CHECK(now["unsaved"] == false);
  CHECK(u.omc.call("getClassNames(Rig)").find("Tank") == std::string::npos);
}

TEST_CASE("A restore from the trash keeps what was allowed, and gives nothing that wasn't", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("restore");
  const fs::path plain = f.dir / "Plain.mo", writes = f.dir / "Writes.mo";
  put(plain, "model Plain\n  Real y = time;\nend Plain;\n");
  put(writes,
      "model Writes\n  function f\n    output Integer n;\n"
      "    external \"C\" n = system(\"touch ran\") annotation(Include=\"#include <stdlib.h>\");\n"
      "  end f;\n  Real y[f() + 1] = {1};\nend Writes;\n");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, plain);
  const fs::path marker = fs::path(omc.workdir()) / "ran";
  fs::remove(marker);
  const auto trash_and_restore = [&](const fs::path& file) {
    const json gone = ask(omc, {{"op", "delete_class"}, {"file", file.string()}, {"name", file.stem().string()}});
    INFO(gone.dump());
    REQUIRE(gone["ok"] == true);
    REQUIRE(ask(omc, {{"op", "trash_restore"}, {"entry", gone["result"]["id"]}})["ok"] == true);
  };

  // nothing here was allowed: what comes back asks
  trash_and_restore(writes);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", writes.string()}})["ok"] == true);
  CHECK(held(omc)["held"] == true);
  CHECK(read_model(omc, "Writes").value("msg", "") == "articula.msg.code-not-run");
  CHECK_FALSE(fs::exists(marker));

  // allowed code stays allowed while a file of the folder goes and comes back
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
  trash_and_restore(plain);
  CHECK(held(omc)["held"] == false);
}

TEST_CASE("Inputs of allowed code are told their calculated start values, and no other code's are", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("inputs");
  const fs::path dir = fs::canonical(f.dir), file = dir / "Rig.mo";
  // `size`: the function runs as omc reads the model
  const auto code = [](const std::string& note) {
    return "package Rig \"" + note + R"("
  function Read
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end Read;
  model M
    parameter Integer size = Read() + 1;
    parameter Real k = 3;
    Modelica.Blocks.Interfaces.RealInput u(start = 2 * k);
    Modelica.Blocks.Interfaces.RealInput v(start = 5);
    Real y[size] = {time};
  end M;
end Rig;
)";
  };
  put(file, code("from outside"));
  mo::Omc omc(mo::Omc::Options{.project = dir});
  open(omc, dir, file);
  const fs::path marker = fs::path(omc.workdir()) / "ran";
  fs::remove(marker);
  const auto inputs = [&] { return ask(omc, {{"op", "inputs"}, {"model", "Rig.M"}}); };
  const auto refused = [&](const std::string& why) {
    const json reply = inputs();
    INFO(reply.dump());
    CHECK(reply.value("msg", "") == why);
    CHECK_FALSE(reply.contains("result"));
    CHECK_FALSE(fs::exists(marker));
  };
  const auto told = [&] {
    const json reply = inputs();
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
    CHECK(reply["result"]["inputs"] == json{{"u", {6}}, {"v", {5}}});
    // the same code asked about again is not evaluated again
    fs::remove(marker);
    CHECK(inputs()["result"] == reply["result"]);
    CHECK_FALSE(fs::exists(marker));
    // nothing more is held back after it, and its own class is gone
    CHECK(held(omc)["held"] == false);
    CHECK(read_model(omc, "Rig.M")["ok"] == true);
    CHECK(omc.call("getClassNames()").find("Articula") == std::string::npos);
    fs::remove(marker);
  };

  refused("articula.msg.code-not-run");
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
  told();
  put(file, code("changed outside"));
  refused("articula.msg.code-not-run");
  REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", held(omc)["key"]}})["ok"] == true);
  told();
  {
    const Serving serving(false, dir);  // what the host allowed isn't theirs
    refused("articula.msg.needs-run");
  }
  const Serving serving(true, dir);  // and holds for guests who may run it, until it changes
  told();
  put(file, code("changed outside again"));
  refused("articula.msg.code-not-run");
}

TEST_CASE("Two windows that ask for inputs at once are each told their own model's", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("at-once");
  const fs::path file = f.dir / "Two.mo";
  put(file, R"(package Two
  model A
    parameter Real k = 1;
    Modelica.Blocks.Interfaces.RealInput u(start = 2 * k);
  end A;
  model B
    extends A(k = 10);
  end B;
end Two;
)");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, file);
  const auto window = [&](const std::string& model) {
    return std::async(std::launch::async, [&omc, model] {
      std::set<std::string> told;
      for (int i = 0; i < 15; ++i)
        told.insert(op(omc, {{"id", 1}, {"op", "inputs"}, {"model", model}})["result"].dump());
      return told;
    });
  };
  auto a = window("Two.A"), b = window("Two.B");
  CHECK(a.get() == std::set<std::string>{R"({"inputs":{"u":[2.0]}})"});
  CHECK(b.get() == std::set<std::string>{R"({"inputs":{"u":[20.0]}})"});
}

TEST_CASE("A class the window takes away holds nothing back, and holds again once restored", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("gone");
  const fs::path plain = f.dir / "Plain.mo", made = f.dir / "Writes.mo";
  put(plain, "model Plain\n  Real y = time;\nend Plain;\n");
  put(f.dir / "Pack" / "package.mo", "package Pack\nend Pack;\n");
  mo::Omc omc(mo::Omc::Options{.project = f.dir});
  open(omc, f.dir, plain);
  const fs::path marker = fs::path(omc.workdir()) / "ran";
  fs::remove(marker);
  const auto checks = [&] { return ask(omc, {{"op", "check_model"}, {"model", "Plain"}}); };
  const auto refused = [&] {
    CHECK(held(omc)["held"] == true);
    CHECK(checks().value("msg", "") == "articula.msg.code-not-run");
  };
  const auto free = [&] {
    CHECK(held(omc)["held"] == false);
    const json reply = checks();
    INFO(reply.dump());
    CHECK(reply["ok"] == true);
    CHECK(read_model(omc, "Plain")["ok"] == true);
  };
  free();

  // code that came from outside, opened
  put(made,
      "model Writes\n  function f\n    output Integer n;\n"
      "    external \"C\" n = system(\"touch ran\") annotation(Include=\"#include <stdlib.h>\");\n"
      "  end f;\n  Real y[f() + 1] = {1};\nend Writes;\n");
  REQUIRE(ask(omc, {{"op", "open"}, {"file", made.string()}})["ok"] == true);
  refused();

  // a rename, then a move: the same code under another name still counts
  const json renamed =
      ask(omc, {{"op", "rename_class"}, {"file", made.string()}, {"name", "Writes"}, {"newName", "W"}});
  INFO(renamed.dump());
  REQUIRE(renamed["ok"] == true);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", renamed["result"]["file"]}})["ok"] == true);
  refused();
  const json moved = ask(omc, {{"op", "move_class"},
                               {"file", renamed["result"]["file"]},
                               {"targetDir", (f.dir / "Pack").string()},
                               {"within", "Pack"}});
  INFO(moved.dump());
  REQUIRE(moved["ok"] == true);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", moved["result"]["file"]}})["ok"] == true);
  refused();

  // to the trash: nothing of it is left to count; restored, it counts again
  const json gone = ask(omc, {{"op", "delete_class"}, {"file", moved["result"]["file"]}, {"name", "W"}});
  INFO(gone.dump());
  REQUIRE(gone["ok"] == true);
  free();
  REQUIRE(ask(omc, {{"op", "trash_restore"}, {"entry", gone["result"]["id"]}})["ok"] == true);
  REQUIRE(ask(omc, {{"op", "open"}, {"file", moved["result"]["file"]}})["ok"] == true);
  refused();
  CHECK_FALSE(fs::exists(marker));
}

TEST_CASE("A guest who may run code allows it for the share, and what is typed in the live text keeps it",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("share"), outside("share-told");
  const fs::path dir = fs::canonical(f.dir), writes = dir / "Writes.mo", plain = dir / "Plain.mo";
  const fs::path told = outside.dir / "writes";
  put(writes, writing("Writes", "from outside"));
  put(plain, "model Plain\n  Real y = time;\nend Plain;\n");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadFile(" + mo::quote(writes.string()) + ")") == "true");
  REQUIRE(omc.call("loadFile(" + mo::quote(plain.string()) + ")") == "true");
  std::string key;
  {
    const Serving serving(true, dir);
    mo::server_state().shared->live_writes = told.string();
    const json now = held(omc);
    CHECK(now["held"] == true);
    CHECK(now["may_run"] == true);
    key = now["key"];
    CHECK(read_model(omc, "Writes").value("msg", "") == "articula.msg.code-not-run");
    REQUIRE(ask(omc, {{"op", "allow_code"}, {"key", key}})["ok"] == true);
    CHECK(held(omc)["held"] == false);
    CHECK(read_model(omc, "Writes")["ok"] == true);

    // typed in the live text, a letter and then another: still allowed
    typed(told, dir, writes, writing("Writes", "typed"));
    typed(told, dir, writes, writing("Writes", "typed on"));
    CHECK(read_model(omc, "Writes")["ok"] == true);
    CHECK(held(omc)["held"] == false);

    // a change from outside asks again, also after more is typed over it
    put(writes, writing("Writes", "from outside again"));
    CHECK(held(omc)["held"] == true);
    typed(told, dir, writes, writing("Writes", "typed over it"));
    CHECK(held(omc)["held"] == true);
    CHECK(read_model(omc, "Writes").value("msg", "") == "articula.msg.code-not-run");
  }
  // nothing of it is on this computer: at the host's own desk it asks
  CHECK(held(omc)["held"] == true);
  CHECK_FALSE(allow::allowed(key));
}

TEST_CASE("Code first typed in the live text of a hub shared for running it is allowed as it is typed",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("typed"), outside("typed-told");
  const fs::path dir = fs::canonical(f.dir), plain = dir / "Plain.mo", told = outside.dir / "writes";
  put(plain, "model Plain\n  Real y = time;\nend Plain;\n");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadFile(" + mo::quote(plain.string()) + ")") == "true");
  const Serving serving(true, dir);
  mo::server_state().shared->live_writes = told.string();
  CHECK(held(omc)["held"] == false);
  typed(told, dir, plain, writing("Plain", "typed"));
  const json reply = read_model(omc, "Plain");
  INFO(reply.dump().substr(0, 400));
  CHECK(reply["ok"] == true);
  CHECK(held(omc)["held"] == false);
}

TEST_CASE("Each person of a shared hub runs code, allows it and is told so by their own right",
          "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const json code{{"op", "code"}};
  const json model{{"op", "omc"}, {"expr", "getModelInstance(Writes)"}};
  // the share's one word is read for nobody who has their own
  for (const bool word : {false, true}) {
    INFO(word);
    const Fresh f("each");  // a folder of its own: what was allowed in one stays allowed there
    const fs::path dir = fs::canonical(f.dir), writes = dir / "Writes.mo";
    put(writes, writing("Writes", "from outside"));
    mo::Omc omc(mo::Omc::Options{.project = dir});
    REQUIRE(omc.call("loadFile(" + mo::quote(writes.string()) + ")") == "true");
    const Serving serving(word, dir);
    CHECK(asks(omc, "Ada", true, {{"op", "about"}})["result"]["shared"]["execute"] == true);
    CHECK(asks(omc, "Ben", false, {{"op", "about"}})["result"]["shared"]["execute"] == false);
    CHECK(asks(omc, "Ada", true, code)["result"]["may_run"] == true);
    CHECK(asks(omc, "Ben", false, code)["result"]["may_run"] == false);
    const std::string key = asks(omc, "Ada", true, code)["result"]["key"];
    CHECK(asks(omc, "Ben", false, {{"op", "allow_code"}, {"key", key}}).value("msg", "") == "articula.msg.needs-run");
    CHECK(asks(omc, "Ada", true, model).value("msg", "") == "articula.msg.code-not-run");
    REQUIRE(asks(omc, "Ada", true, {{"op", "allow_code"}, {"key", key}})["ok"] == true);
    CHECK(asks(omc, "Ada", true, model)["ok"] == true);
    // what Ada allowed runs for Ada, never for Ben
    CHECK(asks(omc, "Ben", false, model).value("msg", "") == "articula.msg.needs-run");
    CHECK(asks(omc, "Ada", true, model)["ok"] == true);
    for (const char* op : {"simulate", "export", "runs_remove", "run_pin", "generate"})
      CHECK(asks(omc, "Ben", false, {{"op", op}, {"model", "Writes"}, {"file", writes.string()}}).value("msg", "") ==
            "articula.msg.needs-run");
    CHECK(asks(omc, "Ben", false, {{"op", "transfer"}, {"model", "Writes"}, {"out", (dir / "o.mo").string()}})
              .value("msg", "") == "articula.msg.needs-run");
    CHECK_FALSE(fs::exists(dir / "o.mo"));  // and nothing was written for them
  }
}

TEST_CASE("What somebody who may only edit types runs for nobody until somebody who may run code allows it",
          "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("theirs"), outside("theirs-told");
  const fs::path dir = fs::canonical(f.dir), writes = dir / "Writes.mo", told = outside.dir / "writes";
  put(writes, writing("Writes", "from outside"));
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadFile(" + mo::quote(writes.string()) + ")") == "true");
  const Serving serving(false, dir);
  mo::server_state().shared->live_writes = told.string();
  const json code{{"op", "code"}};
  const json model{{"op", "omc"}, {"expr", "getModelInstance(Writes)"}};
  const auto held_for_ada = [&] { return asks(omc, "Ada", true, code)["result"]["held"] == true; };
  const auto allow = [&] {
    const json key = asks(omc, "Ada", true, code)["result"]["key"];
    REQUIRE(asks(omc, "Ada", true, {{"op", "allow_code"}, {"key", key}})["ok"] == true);
  };
  allow();
  typed(told, dir, writes, writing("Writes", "Ada typed"));
  CHECK_FALSE(held_for_ada());

  typed(told, dir, writes, writing("Writes", "Ben typed"), false);
  CHECK(held_for_ada());
  CHECK(asks(omc, "Ada", true, model).value("msg", "") == "articula.msg.code-not-run");
  // nor after more is typed over it by somebody who may run code
  typed(told, dir, writes, writing("Writes", "Ada typed over Ben's"));
  CHECK(held_for_ada());
  allow();
  CHECK_FALSE(held_for_ada());
  typed(told, dir, writes, writing("Writes", "Ada typed on"));
  CHECK_FALSE(held_for_ada());

  // back at what was allowed, it is what was allowed
  typed(told, dir, writes, writing("Writes", "Ben again"), false);
  CHECK(held_for_ada());
  typed(told, dir, writes, writing("Writes", "Ada typed on"), false);
  CHECK_FALSE(held_for_ada());

  // a state typed on the way is no way back: what somebody who may only edit puts there is theirs
  typed(told, dir, writes, writing("Writes", "Ada, half"));
  typed(told, dir, writes, writing("Writes", "Ada, whole"));
  typed(told, dir, writes, writing("Writes", "Ada, half"), false);
  CHECK(held_for_ada());
}

TEST_CASE("Run and Export ask, too, about what somebody typed who may only edit", "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const Fresh f("press"), outside("press-told");
  const fs::path dir = fs::canonical(f.dir), writes = dir / "Writes.mo", told = outside.dir / "writes";
  put(writes, writing("Writes", "from outside"));
  put(dir / ".paperboat" / "hub.toml", "id = \"h_press\"\n");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  open(omc, dir, writes);  // as the host has it open, so that an export has a place to go
  const fs::path marker = fs::path(omc.workdir()) / "ran";
  const Serving serving(false, dir);
  mo::server_state().shared->live_writes = told.string();
  const json code{{"op", "code"}};
  const json simulate{{"op", "simulate"}, {"model", "Writes"}, {"stop", 1}};
  const json flat{{"op", "transfer"}, {"kind", "flat"}, {"model", "Writes"}, {"out", "flat.txt"}, {"replace", true}};
  const json station{{"op", "transfer"}, {"kind", "station"}, {"model", "Writes"}, {"out", "Writes.pst"}};
  const json served{{"op", "export"}, {"mode", "serve"}, {"model", "Writes"}};
  const auto allow = [&] {
    const json key = asks(omc, "Ada", true, code)["result"]["key"];
    REQUIRE(asks(omc, "Ada", true, {{"op", "allow_code"}, {"key", key}})["ok"] == true);
  };
  const auto said = [&](const json& request) { return asks(omc, "Ada", true, request).value("msg", ""); };
  allow();
  fs::remove(marker);

  typed(told, dir, writes, writing("Writes", "Ben typed"), false);
  for (const json& press : {simulate, flat, station, served}) {
    INFO(press.dump());
    CHECK(said(press) == "articula.msg.code-not-run");
  }
  CHECK_FALSE(fs::exists(marker));
  CHECK_FALSE(fs::exists(dir / "flat.txt"));
  CHECK_FALSE(fs::exists(dir / "Writes.pst"));
  // and the notice has what it shows: the file and the line
  const json notice = asks(omc, "Ada", true, code)["result"];
  CHECK(notice["held"] == true);
  CHECK(notice["file"] == "Writes.mo");
  CHECK(notice["line"].get<int>() > 0);

  allow();
  CHECK(asks(omc, "Ada", true, simulate)["ok"] == true);
  CHECK(fs::exists(marker));
  // what somebody who may run code types asks nothing
  typed(told, dir, writes, writing("Writes", "Ada typed"));
  CHECK(said(simulate) == "");

  // a note alone, into a hub that has allowed code: asked once, for each way to press
  const auto note = [&](const std::string& words) {
    typed(told, dir, writes, writing("Writes", "Ada typed") + "// " + words + "\n", false);
  };
  note("Ben, before a run");
  CHECK(said(simulate) == "articula.msg.code-not-run");
  allow();
  CHECK(said(simulate) == "");
  CHECK(said(simulate) == "");
  note("Ben, before an export");
  CHECK(said(flat) == "articula.msg.code-not-run");
  allow();
  CHECK(said(flat) == "");
  note("Ben, before a station");
  CHECK(said(station) == "articula.msg.code-not-run");
  allow();
  // no Paperboat here to build it with: it is past the question
  CHECK(said(station) != "articula.msg.code-not-run");

  // a press allows as before where the code isn't held: nothing in the folder would act
  typed(told, dir, writes, "model Writes\n  Real y = time;\nend Writes;\n", false);
  CHECK(said(simulate) == "");
}

TEST_CASE("A read of this computer's files that somebody who may only edit types is asked about",
          "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const std::string reads =
      "model Plain\n  parameter String s = Modelica.Utilities.Streams.readLine(\"/etc/hostname\", 1);\n"
      "  Real y = time;\nend Plain;\n";
  const json code{{"op", "code"}};
  // the same words, typed by somebody who may run code and then by somebody who may only edit
  for (const bool run : {true, false}) {
    INFO(run);
    const Fresh f("reads"), outside("reads-told");  // of its own: what one types stays allowed in its folder
    const fs::path dir = fs::canonical(f.dir), plain = dir / "Plain.mo", told = outside.dir / "writes";
    put(plain, "model Plain\n  Real y = time;\nend Plain;\n");
    mo::Omc omc(mo::Omc::Options{.project = dir});
    REQUIRE(omc.call("loadModel(Modelica)") == "true");
    REQUIRE(omc.call("loadFile(" + mo::quote(plain.string()) + ")") == "true");
    const Serving serving(false, dir);
    mo::server_state().shared->live_writes = told.string();
    CHECK(asks(omc, "Ada", true, code)["result"]["held"] == false);
    typed(told, dir, plain, reads, run);
    // of who may run code it computes and reads, as at their own desk
    CHECK(asks(omc, "Ada", true, code)["result"]["held"] == !run);
    CHECK(asks(omc, "Ada", true, {{"op", "omc"}, {"expr", "getModelInstance(Plain)"}}).value("msg", "") ==
          (run ? "" : "articula.msg.code-not-run"));
  }
}

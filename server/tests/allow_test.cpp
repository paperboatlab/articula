// A folder's code that does more than compute and read is evaluated once this computer's user allowed it, for the code
// as it is: saves and runs of theirs keep it, a change from anywhere else asks again.
#include "support.hpp"

#include "articula/allow.hpp"
#include "articula/guard.hpp"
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
  put(f.dir / "notes.md", "a note");
  put(f.dir / ".git" / "hooks" / "sample.sh", "echo");
  put(f.dir / ".articula" / "trash" / "1" / "Old.mo", "model Old end Old;");
  CHECK(name() == first);
  for (const char* changed : {"Rig/package.mo", "Rig/Resources/Include/marker.h", "Rig/Resources/data.txt",
                              "shared/helper.c", "lib/libx.so.1", "Other.mo", "build.py"}) {
    INFO(changed);
    const std::string before = name();
    put(f.dir / changed, read_text(f.dir / changed) + "\n// changed");
    CHECK(name() != before);
  }
  // a linked folder is named by where it leads
  const Fresh away("away");
  put(away.dir / "x.c", "int x;");
  const std::string unlinked = name();
  fs::create_directory_symlink(away.dir, f.dir / "linked");
  CHECK(name() != unlinked);
}

TEST_CASE("What is allowed is kept outside the folder, and a shared run keeps nothing", "[articula][allow]") {
  const Fresh f("store");
  const SetEnv home("PAPERBOAT_HOME", (f.dir / "home").string());
  CHECK_FALSE(allow::allowed("abc"));
  allow::allow("abc");
  CHECK(allow::allowed("abc"));
  CHECK(fs::exists(f.dir / "home" / "articula" / "allowed-code.txt"));
  const Serving shared(true, f.dir);
  allow::allow("def");
  CHECK_FALSE(allow::allowed("def"));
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
    CHECK(now["changed"] == false);
    // nobody who comes through the share gives it
    CHECK(ask(omc, {{"op", "allow_code"}, {"key", now["key"]}}).value("msg", "") == "articula.msg.host-only");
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

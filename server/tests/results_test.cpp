// /__paperboat/pbr/… (results.cpp): what the page, and a shared hub's guest, reach of the results files through
// Paperboat's results service. The service is the real one, $PBR_SERVICE (scripts/build-pbr-service.sh).
#include "support.hpp"

#ifndef _WIN32

#include <algorithm>

#include <paperboat/pbr/results.hpp>

#include "../src/kept.hpp"
#include "../src/results.hpp"
#include "../src/state.hpp"
#include "articula/posix.hpp"

namespace {

constexpr int kPort = 8123;  // the server's, which the page's requests name; nothing listens

void results_at(const fs::path& file, int rows = 3) {
  fs::create_directories(file.parent_path());
  paperboat::pbr::ResultsWriter w(file);
  auto& table = w.open_table("main", {"t", "x"});
  for (int i = 0; i < rows; ++i) table.append({i * 0.5, i / 3.0});
  w.close();
}

struct Reply {
  int status;
  std::string body;
};

// A page's requests, which the server has let through.
struct Asked {
  mo::Results results{kPort};
  std::string person = {};  // a guest's name
  Reply ask(const std::string& method, const std::string& route, const json& body = nullptr, const char* ours = "0") {
    ix::WebSocketHttpHeaders headers{{"Host", "127.0.0.1:" + std::to_string(kPort)},
                                     {"Content-Type", "application/json"}};
    if (ours) headers["Paperboat-Pbr"] = ours;
    const auto answer =
        results.answer(std::make_shared<ix::HttpRequest>("/__paperboat/pbr/" + route, method, "HTTP/1.1",
                                                         body.is_null() ? std::string() : body.dump(), headers),
                       person);
    Reply reply{answer->statusCode, answer->body};
    if (answer->stream) CHECK(answer->stream([&](const std::string& piece) { return reply.body += piece, true; }));
    return reply;
  }
  int title(const std::string& path) {
    return ask("PATCH", "file?path=" + path, {{"app", "articula"}, {"title", "A tank"}}).status;
  }
  // a file begun, and ended with nothing in it
  int write(const std::string& path) {
    const Reply made =
        ask("POST", "write", {{"kind", "results"}, {"path", path}, {"manifest", {{"origin", {{"app", "articula"}}}}}});
    if (made.status != 200) return made.status;
    return ask("POST", "write/" + json::parse(made.body).at("id").get<std::string>() + "/finish", json::object())
        .status;
  }
};

}  // namespace

TEST_CASE("without Paperboat's results service the page is told why", "[results]") {
  const Store store;
  const SetEnv none("PAPERBOATD", "/nonexistent/paperboatd");
  mo::Omc omc;
  Asked page;
  CHECK(page.ask("GET", "head?path=a.pbr").status == 404);  // the Start page: no folder
  REQUIRE(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == true);
  const Reply told = page.ask("GET", "head?path=a.pbr");
  CHECK(told.status == 502);
  CHECK(told.body.find("paperboatd") != std::string::npos);
  CHECK(page.ask("GET", "roots").status == 403);  // which folders the service has is not the page's to ask
  CHECK(page.ask("GET", "").status == 404);
}

TEST_CASE("the page reads and writes results files by Paperboat's service, in the folder that is open alone",
          "[results]") {
  const Store store;
  const Service service(store.socket.parent_path());
  const fs::path plain = store.base / "plain";
  results_at(store.hub / "runs" / "a.pbr", 100000);
  results_at(plain / "b.pbr");
  results_at(store.example / "c.pbr");
  mo::Omc omc;
  Asked page;
  REQUIRE(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == true);

  CHECK(json::parse(page.ask("GET", "head?path=runs/a.pbr").body).at("kind") == "results");
  // an answer in many pieces, whole
  const std::string rows = page.ask("GET", "results/rows?path=runs/a.pbr&table=main&as=csv").body;
  CHECK(std::ranges::count(rows, '\n') == 100001);
  CHECK(rows.ends_with("49999.5,33333\n"));
  CHECK(page.title("runs/a.pbr") == 200);
  CHECK(page.write("runs/new.pbr") == 200);
  CHECK(fs::exists(store.hub / "runs" / "new.pbr"));
  // no other folder's, however it is asked for, and nothing hidden
  CHECK(page.ask("GET", "head?path=b.pbr").status == 404);
  CHECK(page.ask("GET", "head?root=" + plain.string() + "&path=b.pbr").status == 404);
  CHECK(page.ask("GET", "head?path=../plain/b.pbr").status == 400);
  results_at(store.hub / ".paperboat" / "h.pbr");
  CHECK(page.ask("GET", "head?path=.paperboat/h.pbr").status == 400);
  // and a write is the page's own, with its header
  CHECK(page.ask("PATCH", "file?path=runs/a.pbr", {{"app", "x"}, {"title", "y"}}, nullptr).status == 403);

  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", plain.string()}})["ok"] == true);
  CHECK(page.ask("GET", "head?path=b.pbr").status == 200);
  CHECK(page.title("b.pbr") == 200);
  CHECK(page.ask("GET", "head?path=runs/a.pbr").status == 404);
  // an example is read, never written
  REQUIRE(op(omc, {{"op", "open_folder"}, {"path", store.example.string()}})["ok"] == true);
  CHECK(page.ask("GET", "head?path=c.pbr").status == 200);
  CHECK(page.title("c.pbr") == 403);
  CHECK(page.write("new.pbr") == 403);
}

TEST_CASE("a page reads this server's own kept runs by name, saves them, and reaches no others", "[results][shared]") {
  const Store store;
  const Service service(store.socket.parent_path());
  const paperboat::pbr::Client itself(store.socket.parent_path() / "pbr.sock");
  const std::string own = mo::run_spool(), other = "articula";
  // one kept run that is finished and one still being written in each place, as a server writes them
  const auto begin = [&](const std::string& spool) {
    const json run{{"kind", "results"},
                   {"spool", spool},
                   {"name", "secret"},
                   {"keep", 3},
                   {"manifest", {{"origin", {{"app", "articula"}}}}}};
    return json::parse(itself.take({"POST", "write", {}, {}, run.dump()}));
  };
  struct There {
    std::string run, at, writing;  // `at`: `run` as a query has it
  };
  const auto filled = [&](const std::string& spool) {
    const json kept = begin(spool);
    itself.take(
        {"POST", "write/" + kept.at("id").get<std::string>() + "/finish", {{"root", "spool:" + spool}}, {}, "{}"});
    There out{.run = kept.at("path").get<std::string>(), .at = {}, .writing = begin(spool).at("id").get<std::string>()};
    out.at = out.run;
    for (std::size_t space; (space = out.at.find(' ')) != std::string::npos;) out.at.replace(space, 1, "%20");
    return out;
  };
  const There mine = filled(own), others = filled(other);
  const auto there = [&](const std::string& spool, const There& one) {
    return itself.ask({"GET", "head", {{"root", "spool:" + spool}, {"path", one.run}}}).status;
  };
  REQUIRE(there(own, mine) == 200);
  REQUIRE(there(other, others) == 200);

  const auto saves = [&](const std::string& spool, const There& one, const std::string& to) {
    return json{{"app", "articula"},
                {"app_version", "1"},
                {"source", {{"spool", spool}, {"run", one.run}}},
                {"to", {{"path", to}}}};
  };
  const auto tries = [&](Asked& page, const std::string& saved) {
    const std::string root = "root=spool:" + own;
    // read by its name, and saved into the folder
    CHECK(page.ask("GET", "head?" + root + "&path=" + mine.at).status == 200);
    CHECK(page.ask("POST", "subset", saves(own, mine, saved)).status == 200);
    // never listed, changed, removed or added to
    CHECK(page.ask("GET", "find?" + root + "&deep=true").status == 403);
    CHECK(page.ask("GET", "events?" + root).status == 403);
    CHECK(page.ask("PATCH", "file?" + root + "&path=" + mine.at, {{"app", "x"}, {"title", "y"}}).status == 403);
    CHECK(page.ask("DELETE", "runs?" + root + "&path=" + mine.at).status == 403);
    CHECK(page.ask("POST", "write",
                   {{"kind", "results"},
                    {"spool", own},
                    {"name", "added"},
                    {"manifest", {{"origin", {{"app", "articula"}}}}}})
              .status == 403);
    // another server's or app's: a spool that the page names as its root is not heard, the root is the open folder's
    CHECK(page.ask("GET", "head?root=spool:" + other + "&path=" + others.at).status == 404);
    CHECK(page.ask("GET", "results/rows?root=spool:" + other + "&table=main&path=" + others.at).status == 404);
    const Reply found = page.ask("GET", "find?root=spool:" + other + "&deep=true");
    CHECK(found.status == 200);
    CHECK(found.body.find(others.run) == std::string::npos);
    CHECK(page.ask("DELETE", "runs?root=spool:" + other + "&path=" + others.at).status >= 400);
    // nor one that a request's body names
    for (const char* route : {"subset", "export"}) {
      INFO(route);
      CHECK(page.ask("POST", route, saves(other, others, "taken.pbr")).status == 403);
    }
    // and a write that is under way is its root's
    for (const There* one : {&mine, &others}) {
      CHECK(page.ask("POST", "write/" + one->writing + "/finish", json::object()).status == 404);
      CHECK(page.ask("DELETE", "write/" + one->writing).status == 404);
    }
  };

  mo::Omc omc;
  REQUIRE(op(omc, {{"op", "connect"}, {"hub", "h1"}})["ok"] == true);
  Asked host;
  tries(host, "host.pbr");
  CHECK(fs::exists(store.hub / "host.pbr"));
  // a hub of this case's own: what the server reads of a hub.toml it keeps by the hub's path
  const fs::path hub = fs::canonical(store.base) / "kept-runs-hub";
  fs::create_directories(hub / ".paperboat");
  std::ofstream(hub / ".paperboat" / "hub.toml") << "id = \"h1\"\n";  // a guest who may write
  mo::server_state().shared = mo::Shared{"token", false, "", hub};
  Asked ada{.person = "Ada"};
  tries(ada, "ada.pbr");
  mo::server_state().shared.reset();
  CHECK(fs::exists(hub / "ada.pbr"));
  CHECK(there(own, mine) == 200);
  CHECK(there(other, others) == 200);
  CHECK_FALSE(fs::exists(hub / "taken.pbr"));
  CHECK_FALSE(fs::exists(store.hub / "taken.pbr"));
}

TEST_CASE("a guest reads the hub's results files and writes them where they may write a model, under their own name",
          "[results][shared]") {
  const Store store;
  const Service service(store.socket.parent_path());
  struct Shared {
    explicit Shared(const fs::path& root) { mo::server_state().shared = mo::Shared{"token", false, "", root}; }
    ~Shared() { mo::server_state().shared.reset(); }
  };
  const fs::path hub = fs::canonical(store.hub);
  const Shared shared(hub);
  const auto toml = [&](const std::string& text) {
    fs::create_directories(hub / ".paperboat");
    std::ofstream(hub / ".paperboat" / "hub.toml") << text;
  };
  for (const char* file : {"runs/a.pbr", "packages/tanks/p.pbr", "own/pumps/q.pbr", "inner/r.pbr", "inner/runs/s.pbr"})
    results_at(hub / file);
  Asked ada{.person = "Ada"};

  // hub.toml says nothing yet: any folder might be a package's, so nothing is written
  toml("");
  CHECK(ada.ask("GET", "head?path=runs/a.pbr").status == 200);
  CHECK(ada.title("runs/a.pbr") == 403);
  CHECK(ada.write("runs/new.pbr") == 403);

  toml("id = \"h1\"\n[packages]\npumps = { path = \"own/pumps\" }\n");
  fs::create_directories(hub / "inner" / ".paperboat");
  std::ofstream(hub / "inner" / ".paperboat" / "hub.toml") << "id = \"h2\"\n";
  // a folder the server can't look into, a container's say, closes nothing but itself
  const struct Closed {
    fs::path dir;
    explicit Closed(fs::path at) : dir(std::move(at)) {
      fs::create_directories(dir / "deep");
      fs::permissions(dir, fs::perms::none);
    }
    ~Closed() { fs::permissions(dir, fs::perms::owner_all); }
  } closed(hub / "closed");
  CHECK(ada.title("runs/a.pbr") == 200);
  const json marks = json::parse(ada.ask("GET", "manifest?path=runs/a.pbr").body).at("edit");
  CHECK(marks.at(0).at("by").get<std::string>().starts_with("Ada@"));
  CHECK(ada.write("runs/ada.pbr") == 200);
  CHECK(ada.write("own/ada.pbr") == 200);  // beside a package
  CHECK(ada.write("closed/new.pbr") >= 400);
  for (const char* file : {"packages/tanks/p.pbr", "own/pumps/q.pbr", "inner/r.pbr", "inner/runs/s.pbr"}) {
    INFO(file);
    CHECK(ada.ask("GET", std::string("head?path=") + file).status == 200);
    CHECK(ada.title(file) == 403);
  }
  for (const char* file : {"packages/new.pbr", "Packages/tanks/new.pbr", "own/pumps/new.pbr", "inner/new.pbr"}) {
    INFO(file);
    CHECK(ada.write(file) == 403);
  }
  // over HTTP: these requests are a guest's to make, and no other of the server's
  CHECK_NOTHROW(mo::guest_http(*mo::server_state().shared, "PATCH", "/__paperboat/pbr/file"));
  CHECK_THROWS(mo::guest_http(*mo::server_state().shared, "PATCH", "/__paperboat/other"));
}

#endif

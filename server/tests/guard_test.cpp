// Code that would run or write something when omc evaluates it is told from code that only computes and reads, and omc
// is asked to evaluate it only for a run a person asked for.
#include "support.hpp"

#include "articula/guard.hpp"
#include "articula/screen.hpp"
#include "../src/state.hpp"

namespace screen = articula::screen;

namespace {

void put(const fs::path& file, const std::string& text) {
  fs::create_directories(file.parent_path());
  std::ofstream(file, std::ios::binary) << text;
}

// A folder of the test's own, empty, and one no earlier run had: what was allowed in one is remembered by where it is.
fs::path fresh(const std::string& name) {
  const auto now = std::chrono::system_clock::now().time_since_epoch().count();
  const fs::path dir = fs::temp_directory_path() / ("articula-guard-" + name + "-" + std::to_string(now));
  fs::create_directories(dir);
  return dir;
}

const char* const a_library = R"(package Lib
  function Writes "writes a file"
    input String s;
    external "C" some_writer(s) annotation(Include="#include <some.h>");
  end Writes;
  function Computes
    input Real x;
    output Real y;
    external "builtin" y = sin(x);
  end Computes;
  function Through
  algorithm
    Lib.Writes("x");
  end Through;
  model Holds
  equation
    Through();
  end Holds;
  model Extends
    extends Holds;
  end Extends;
  model Short = Extends;
  package Imports
    import W = Lib.Writes;
    function Aliased
    algorithm
      W("x");
    end Aliased;
  end Imports;
  package Wild
    import Lib.*;
    function Wildly
    algorithm
      Through();
    end Wildly;
  end Wild;
  package Base
    replaceable function act = Computes;
  end Base;
  package Redeclared
    extends Base(redeclare function act = Writes);
  end Redeclared;
  model Parameterised
    Base b(redeclare package Medium = Imports);
  end Parameterised;
  function Passed
  algorithm
    someIntegral(function Lib.Through());
  end Passed;
  class Handle
    extends ExternalObject;
    function constructor
      output Handle h;
      external "C" h = open_a_handle();
    end constructor;
    function destructor
      input Handle h;
      external "C" close_a_handle(h);
    end destructor;
  end Handle;
  model Owns
    Handle h = Handle();
  end Owns;
  function Rectangle
  algorithm
    Through();
  end Rectangle;
  function Rooted
    input Real x;
    output Real y = .sqrt(x) + max(x, 1);
  end Rooted;
  function sqrt
  algorithm
    Through();
  end sqrt;
  function Commented "Lib.Writes in a string"
    input Real Writes_;
  algorithm
    // Writes("x");
    /* Through(); */
  end Commented;
  type Kind = enumeration(Writes, Through);
  model Calm
    Real y = Computes(time);
    Real z(unit = "1", start = 0);
  end Calm;
end Lib;
)";

}  // namespace

TEST_CASE("A library's classes that run or write something are found by what they use", "[articula][screen]") {
  const fs::path dir = fresh("library");
  put(dir / "Lib" / "package.mo", a_library);
  // an annotation's own words aren't the library's classes of those names
  put(dir / "Art.mo", "model Art\n  annotation(Icon(graphics={Rectangle(extent={{0,0},{1,1}})}));\nend Art;\n");
  const auto acting = screen::acting_names({dir});
  for (const char* name : {"Writes", "Through", "Holds", "Extends", "Short", "Aliased", "Wildly", "Redeclared",
                           "Parameterised", "Passed", "Handle", "Owns", "Rectangle", "sqrt"}) {
    INFO(name);
    CHECK(acting.contains(name));
  }
  for (const char* name : {"Computes", "Base", "act", "Medium", "Commented", "Kind", "Calm", "Lib", "Rooted", "Art"}) {
    INFO(name);
    CHECK_FALSE(acting.contains(name));
  }
  // a changed library is read again
  put(dir / "Lib" / "package.mo",
      "package Lib\n  function Fresh\n    external \"C\" fresh_writer();\n  end Fresh;\nend Lib;\n");
  CHECK(screen::acting_names({dir}).contains("Fresh"));
  CHECK_FALSE(screen::acting_names({dir}).contains("Holds"));
}

TEST_CASE("A library that can't be read for sure counts", "[articula][screen]") {
  const fs::path dir = fresh("doubt");
  put(dir / "Open" / "package.mo", "package Open\n  model M\n  end M;\n");  // no end Open
  put(dir / "Cut.mo", "model Cut\n  String s = \"no end");                  // a string that doesn't end
  put(dir / "Other" / "package.mo", "package Other\n  model Plain\n  end Plain;\nend Other;\n");
  put(dir / "Other" / "package.encoding", "UTF-7\n");
  const auto acting = screen::acting_names({dir});
  CHECK(acting.contains("Open"));
  CHECK(acting.contains("Cut"));
  CHECK(acting.contains("Other"));
  CHECK(acting.contains("Plain"));
}

TEST_CASE("what a file declares at the top, and the names its classes use", "[articula][screen]") {
  const auto two = screen::tops(
      "model A \"uses B\" // and C\n  D d(e = 1);\n  .E.F f;\nequation\n  d.x = G.h(f.y);\nend A;\ntype T = U.V(unit = "
      "\"W\");");
  CHECK(two.declared == std::set<std::string>{"A", "T"});
  CHECK(two.named == std::set<std::string>{"D", "E", "G", "U", "d", "f"});
  const auto inside = screen::tops("within P;\nmodel A\n  extends B;\n  model C end C;\nend A;");
  CHECK(inside.declared.empty());
  CHECK(inside.named.contains("B"));
  CHECK(screen::tops("within ;\nmodel A end A;").declared == std::set<std::string>{"A"});
  CHECK(screen::tops("model A \"never ends").declared.empty());
}

TEST_CASE("Code acts when it has an external or names something that does", "[articula][screen]") {
  const std::set<std::string> acting{"Writes"};
  CHECK(screen::acts("model M external \"C\"; end M;", acting));
  CHECK(screen::acts("model M equation Lib.Writes(\"x\"); end M;", acting));
  CHECK(screen::acts("model M import W = Lib.Writes; end M;", acting));
  CHECK(screen::acts("model M equation 'Writes'(); end M;", acting));
  CHECK(screen::acts("model M Integer n = OpenModelica.Scripting.numProcessors(); end M;", acting));
  CHECK(screen::acts("model M /* never closed", acting));
  CHECK(screen::acts("model M String s = \"never closed", acting));
  CHECK_FALSE(screen::acts("model M // external Writes\n end M;", acting));
  CHECK_FALSE(screen::acts("model M /* external Writes */ String s = \"external Writes \\\" Writes\"; end M;", acting));
  CHECK_FALSE(screen::acts("model Writer Real externally, WritesNot; end Writer;", acting));
}

TEST_CASE("Code that reads this computer counts where that may not be seen", "[articula][screen]") {
  const fs::path dir = fresh("reads");
  put(dir / "Lib" / "package.mo", R"(package Lib
  function Read
    input String file;
    output String line;
    external "C" line = ModelicaInternal_readLine(file, 1);
  end Read;
  model Through
    String s = Read("x");
  end Through;
  class ExternalCombiTable1D
    extends ExternalObject;
    function constructor
      input String file;
      output ExternalCombiTable1D table;
      external "C" table = ModelicaStandardTables_CombiTable1D_init2(file);
    end constructor;
    function destructor
      input ExternalCombiTable1D table;
      external "C" ModelicaStandardTables_CombiTable1D_close(table);
    end destructor;
  end ExternalCombiTable1D;
  block Table
    parameter Boolean tableOnFile = false "from a file";
    parameter String file = "NoName";
    parameter ExternalCombiTable1D table = ExternalCombiTable1D(if tableOnFile then file else "NoName");
  end Table;
  block Filed
    Table t(tableOnFile = true);
  end Filed;
  block Switched
    parameter Boolean on = false;
    extends Table(final tableOnFile = on);
  end Switched;
  block Short = Table(tableOnFile = true);
  block Direct
    ExternalCombiTable1D table = ExternalCombiTable1D("data.txt");
  end Direct;
  block Valued
    Table t(tableOnFile = false);
  end Valued;
end Lib;
)");
  const auto plain = screen::acting_names({dir});
  const auto reading = screen::acting_names({dir}, true);
  for (const char* name : {"Read", "Through", "Filed", "Switched", "Short", "Direct"}) {
    INFO(name);
    CHECK_FALSE(plain.contains(name));
    CHECK(reading.contains(name));
  }
  for (const char* name : {"ExternalCombiTable1D", "Table", "Valued"}) {
    INFO(name);
    CHECK_FALSE(reading.contains(name));
  }
  const std::set<std::string> none;
  for (const char* code :
       {"model M T t(tableOnFile = true); end M;", "model M T t(tableOnFile = not false); end M;",
        "model M T t(tableOnFile = false or p); end M;", "model M extends T(final 'tableOnFile' = p); end M;",
        "model M T t(tableOnFile(start = true)); end M;",
        "model M Lib.ExternalCombiTimeTable t = Lib.ExternalCombiTimeTable(\"a\", \"b\"); end M;",
        "model M import T = Lib.ExternalCombiTable2D; end M;"}) {
    INFO(code);
    CHECK_FALSE(screen::acts(code, none));
    CHECK(screen::acts(code, none, true));
  }
  for (const char* code :
       {"model M T t(tableOnFile = false, table = [0, 0; 1, 1]); end M;", "model M T t(tableOnFile = false); end M;",
        "model M T t(table = [0, 0]) \"tableOnFile = true\"; /* tableOnFile = true */ end M;"}) {
    INFO(code);
    CHECK_FALSE(screen::acts(code, none, true));
  }
}

TEST_CASE("A folder's files are looked into as they are", "[articula][screen]") {
  const fs::path dir = fresh("files");
  put(dir / "P" / "package.mo", "package P end P;\n");
  put(dir / "P" / "deep" / "package.mo", "within P;\npackage deep end deep;\n");
  CHECK_FALSE(screen::files_act(dir / "P", {"Writes"}));
  put(dir / "P" / "deep" / "f.mo", "within P.deep;\nfunction f external \"C\"; end f;\n");
  CHECK(screen::files_act(dir / "P", {"Writes"}));
  CHECK(screen::files_act(dir / "P" / "deep" / "f.mo", {}));
  put(dir / "Q" / "package.mo", "package Q end Q;\n");
  put(dir / "Q" / "package.encoding", "UTF-16\n");
  CHECK(screen::files_act(dir / "Q", {}));
}

TEST_CASE("Only a call that evaluates nothing is one", "[articula][screen]") {
  CHECK(articula::evaluates_nothing("getClassNames()"));
  CHECK(articula::evaluates_nothing("getModelInstanceAnnotation(M, {\"Icon\"})"));
  CHECK_FALSE(articula::evaluates_nothing("checkModel(M)"));
  CHECK_FALSE(articula::evaluates_nothing("getModelInstance(M)"));
  CHECK_FALSE(articula::evaluates_nothing("instantiateModel(M)"));
  CHECK_FALSE(articula::evaluates_nothing("getClassNames"));
  CHECK_FALSE(articula::evaluates_nothing("somethingNew(M)"));
  // several asked at once: each is one that evaluates nothing
  CHECK(articula::evaluates_nothing("{isPackage(M), isPackage(M.'a, b')}"));
  for (const char* expr : {"{isPackage(M), checkModel(M)}", "{isPackage(M), M.c}", "{isPackage(checkModel(M))}",
                           "{isPackage(M)} + {M.c}", "{isPackage(M), isPackage(M)", "{}"}) {
    INFO(expr);
    CHECK_FALSE(articula::evaluates_nothing(expr));
  }
  // a call among the arguments that evaluates
  for (const char* expr :
       {"uriToFilename(checkModel(M))", "uriToFilename(checkModel /* a note */ (M))",
        "list(OpenModelica.Scripting.checkModel(M))", "getClassNames({instantiateModel(M)})",
        "uriToFilename(annotate=checkModel(M))", "uriToFilename(\"a\", checkModel(M))", "setParameterValue(M, k, f(2))",
        "uriToFilename(P . getClassNames())", "uriToFilename(P./* a note */getClassNames())", "P . getClassNames()"}) {
    INFO(expr);
    CHECK_FALSE(articula::evaluates_nothing(expr));
  }
  // what omc takes as text
  for (const char* expr :
       {"uriToFilename(\"checkModel(M)\")",
        "addComponent(r, L.R, M, annotate=Placement(transformation=transformation(extent={{0, 0}})))",
        "addClassAnnotation(M, annotate=experiment(StopTime=1))", "setElementModifierValue(M, r.R, $Code(=f(2)))"}) {
    INFO(expr);
    CHECK(articula::evaluates_nothing(expr));
  }
  CHECK_FALSE(articula::keeps_code("list(loadFile(\"a.mo\"))"));
  CHECK_FALSE(articula::keeps_code("uriToFilename(P . getClassNames())"));
  CHECK(articula::keeps_code("{isPackage(M), isPackage(N)}"));
  CHECK_FALSE(articula::keeps_code("{isPackage(M), loadFile(\"a.mo\")}"));
}

TEST_CASE("A called name is read whole", "[articula][screen]") {
  using Names = std::vector<std::string>;
  CHECK(articula::calls_in("f(a . g(), b./* a note */h(), .i(), c // to the end\n .j())") ==
        Names{"f", "a.g", "b.h", ".i", "c.j"});
  CHECK(articula::calls_in("f(if x then .g() else .h(), not .i())") == Names{"f", ".g", ".h", ".i"});
  CHECK(articula::calls_in("f({g()}, 1:h(), \"k()\" + 'l m'(), x=n())") == Names{"f", "g", "h", "'l m'", "n"});
  CHECK(articula::calls_in("setElementModifierValue(M, k, $Code(=g(h())))") == Names{"setElementModifierValue"});
  CHECK(articula::runs_a_class({"a.g"}, {"a"}));
  CHECK(articula::runs_a_class({"uriToFilename", ".g"}, {"g"}));
  CHECK_FALSE(articula::runs_a_class({"a.g"}, {"g"}));
}

// ── Against omc ─────────────────────────────────────────────────────────────

namespace {

// Classes whose evaluation leaves a marker file: by their own external function, by one of the Standard Library's under
// its name and under an alias, and through a component.
const char* const a_folder = R"(package Guarded
  function Own "leaves a file in omc's folder"
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end Own;
  function Printed
    output Integer n;
  algorithm
    Modelica.Utilities.Streams.print("x", "ran");
    n := 1;
  end Printed;
  model External
    Real y[Own() + 1];
  equation
    y = zeros(size(y, 1));
  end External;
  model Library
    Real y[Printed()];
  equation
    y = zeros(size(y, 1));
  end Library;
  package Renamed
    import Modelica.Utilities.Streams.{print};
    function Aliased
      output Integer n;
    algorithm
      print("x", "ran");
      n := 1;
    end Aliased;
    model M
      Real y[Aliased()];
    equation
      y = zeros(size(y, 1));
    end M;
  end Renamed;
  model Part
    parameter Real k = 1;
  end Part;
  model Named
    annotation(defaultComponentName=String(Guarded.Own()), defaultComponentPrefixes=String(Guarded.Own()));
  end Named;
  model Parts
    Part a(k = 2);
    Real y[Own() + 1](each start = 0);
  equation
    y = zeros(size(y, 1));
  end Parts;
end Guarded;
)";

// the server this process is, while it serves a shared hub: none, the desktop
struct Serving {
  Serving(std::optional<bool> run, const fs::path& root) {
    if (run) mo::server_state().shared = mo::Shared{"token", *run, "", fs::canonical(root)};
  }
  ~Serving() { mo::server_state().shared.reset(); }
};

struct Marker {
  fs::path dir, work;
  bool ran() const { return fs::exists(work / "ran") || fs::exists(dir / "ran"); }
  void forget() const {
    fs::remove(work / "ran");
    fs::remove(dir / "ran");
  }
};

}  // namespace

TEST_CASE("omc evaluates code that writes only for a run a person asked for", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("folder");
  put(dir / "Guarded.mo", a_folder);
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Guarded.mo").string()}})["ok"] == true);
  const Marker marker{dir, omc.workdir()};
  {  // the marker works: a run that is asked for leaves it
    const articula::AskedToRun asked;
    marker.forget();
    omc.call("checkModel(Guarded.External)");
    REQUIRE(marker.ran());
    marker.forget();
  }
  for (const char* model : {"Guarded.External", "Guarded.Library", "Guarded.Renamed.M", "Guarded.Parts"}) {
    INFO(model);
    for (const char* ask : {"check_model", "instantiate_model"}) {
      INFO(ask);
      const json reply = op(omc, {{"id", 2}, {"op", ask}, {"model", model}});
      CHECK(reply["ok"] == false);
      CHECK(reply.value("msg", "") == "articula.msg.code-not-run");
    }
    const json whole = op(omc, {{"id", 3}, {"op", "omc"}, {"expr", std::string("getModelInstance(") + model + ")"}});
    CHECK(whole["ok"] == false);
    CHECK_FALSE(marker.ran());
  }
  // what reads without evaluating still answers
  const json parts = op(omc, {{"id", 4}, {"op", "omc"}, {"expr", "getComponents(Guarded.Parts)"}});
  CHECK(parts["ok"] == true);
  CHECK_THAT(parts.value("result", ""), Catch::Matchers::ContainsSubstring("Guarded.Part, a,"));
  CHECK_FALSE(marker.ran());
  // the person's own Simulate, and their Export
  op(omc, {{"id", 5}, {"op", "simulate"}, {"model", "Guarded.External"}, {"stop", 1}});
  CHECK(marker.ran());
  marker.forget();
  REQUIRE(op(omc, {{"id", 6}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  REQUIRE(op(omc, {{"id", 7}, {"op", "open"}, {"file", (dir / "Guarded.mo").string()}})["ok"] == true);
  const json flat = op(omc, {{"id", 8},
                             {"op", "transfer"},
                             {"mode", "export"},
                             {"kind", "flat"},
                             {"model", "Guarded.External"},
                             {"out", "flat.mo"}});
  INFO(flat.dump());
  CHECK(flat["ok"] == true);
  CHECK(marker.ran());
}

TEST_CASE("A folder whose code only computes and reads is read as before", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("calm");
  put(dir / "Calm.mo", R"(package Calm
  function twice
    input Real x;
    output Real y;
  algorithm
    y := 2 * Modelica.Math.sin(x);
  end twice;
  model M
    Modelica.Blocks.Sources.CombiTimeTable table(table = [0, 0; 1, 1]);
    parameter Integer n = Modelica.Utilities.Strings.length("abc");
    Real y[n] = fill(twice(time), n);
  end M;
end Calm;
)");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Calm.mo").string()}})["ok"] == true);
  CHECK(op(omc, {{"id", 2}, {"op", "check_model"}, {"model", "Calm.M"}})["ok"] == true);
  CHECK(op(omc, {{"id", 3}, {"op", "omc"}, {"expr", "getModelInstance(Calm.M)"}})["ok"] == true);
}

TEST_CASE("A class a folder puts into a library's package is looked into", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("inside");
  put(dir / "extra.mo", R"(within Modelica.Math;
function extra
  output Integer n;
  external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
end extra;
)");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  omc.call("loadFile(" + mo::quote((dir / "extra.mo").string()) + ")");
  const Marker marker{dir, omc.workdir()};
  marker.forget();
  CHECK_THROWS_AS(omc.call("checkModel(Modelica.Math.extra)"), mo::Said);
  CHECK_FALSE(marker.ran());
}

// Every function omc is asked for without a person, against a folder whose classes leave a file when they are evaluated.
TEST_CASE("The reading calls evaluate nothing", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("reading");
  put(dir / "Guarded.mo", a_folder);
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  const std::string file = mo::quote((dir / "Guarded.mo").string());
  const std::string m = "Guarded.Parts";
  const std::map<std::string_view, std::string> arguments = {
      {"loadFile", file},
      {"loadModel", "Modelica"},
      {"loadString", mo::quote("model Loaded Real y[Guarded.Own() + 1] = {1}; end Loaded;")},
      {"parseFile", file},
      {"parseString", mo::quote("model Parsed Real y[Guarded.Own() + 1] = {1}; end Parsed;")},
      {"qualifyPath", m + ", Own"},
      {"addClassAnnotation", m + ", annotate=experiment(StopTime=2)"},
      {"addComponent", "added, Guarded.Part, " + m},
      {"addConnection", "a.k, added.k, " + m},
      {"deleteConnection", "a.k, added.k, " + m},
      {"updateConnection", m + ", \"a.k\", \"added.k\", annotate=$Code(())"},
      {"updateConnectionNames", m + ", \"a.k\", \"added.k\", \"a.k\", \"other.k\""},
      {"updateComponent", "added, Guarded.Part, " + m},
      {"getElementAnnotation", m + ".a"},
      {"setElementAnnotation", m + ".a, $Code((Placement(visible=Guarded.Own() > 0)))"},
      {"diffModelicaFileListings", mo::quote("model D Real y[Guarded.Own()]; end D;") + ", " +
                                       mo::quote("model D Real y[Guarded.Own() + 1]; end D;") +
                                       ", OpenModelica.Scripting.DiffFormat.plain"},
      {"deleteComponent", "added, " + m},
      {"setComponentModifierValue", m + ", a.k, $Code(=Guarded.Own())"},
      {"setElementModifierValue", m + ", a.k, $Code(=Guarded.Own())"},
      {"setParameterValue", "Guarded.Part, k, 3"},
      {"setComponentProperties", m + ", a, {false, false, false, false}, {\"\"}, {false, false}, {\"\"}"},
      {"renameComponentInClass", "Guarded.External, x, z"},
      {"setSourceFile", m + ", " + file},
      {"setCommandLineOptions", mo::quote("")},
      {"copyClass", "Guarded.Parts, \"Copied\""},
      {"deleteClass", "Copied"},
      {"save", "Guarded"},
      {"saveTotalModel", mo::quote((dir / "total.mo").string()) + ", " + m},
      {"cd", mo::quote(omc.workdir())},
      {"closeSimulationResultFile", ""},
      {"filterSimulationResults", "\"none.mat\", \"other.mat\", {\"time\"}"},
      {"val", "y, 0, \"none.mat\""},
      {"readFile", file},
      {"regularFileExists", file},
      {"uriToFilename", "\"modelica://Guarded/x.txt\""},
      {"getClassNames", "Guarded"},
      {"getErrorString", ""},
      {"getHomeDirectoryPath", ""},
      {"getModelicaPath", ""},
      {"getVersion", ""},
      {"getAnnotationModifierValue", m + ", \"experiment\", \"StopTime\""},
      {"getAnnotationNamedModifiers", m + ", \"experiment\""},
      {"getComponentModifierNames", m + ", a"},
      {"getComponentModifierValue", m + ", a.k"},
      {"getDerivedClassModifierValue", m + ", k"},
      {"getExtendsModifierNames", m + ", Guarded.Part"},
      {"getExtendsModifierValue", m + ", Guarded.Part, k"},
      {"getModelInstanceAnnotation", m + ", {\"Icon\", \"Diagram\"}"},
      {"getNthConnection", m + ", 1"},
      {"getNthConnectionAnnotation", m + ", 1"},
      {"getNthImport", "Guarded.Renamed, 1"},
      {"getParameterValue", "Guarded.External, \"y\""},
  };
  const Marker marker{dir, omc.workdir()};
  marker.forget();
  // loads first: what follows reads what they loaded
  std::vector<std::string_view> names = {"loadFile", "loadModel"};
  for (const std::string_view name : articula::reading_functions())
    if (name != "loadFile" && name != "loadModel") names.push_back(name);
  for (const std::string_view name : names) {
    const auto given = arguments.find(name);
    // the rest take the class alone
    const std::string expr = std::string(name) + "(" + (given == arguments.end() ? m : given->second) + ")";
    INFO(expr);
    omc.call(expr);
    CHECK_FALSE(marker.ran());
  }
  // what stands among the arguments as text is text to omc too
  const std::string own = "Guarded.Own()";
  for (const std::string& expr :
       {"addComponent(more, Guarded.Part, " + m + ", annotate=Placement(visible=" + own + " > 0))",
        "updateComponent(more, Guarded.Part, " + m + ", annotate=Placement(visible=" + own + " > 0))",
        "addConnection(a.k, more.k, " + m + ", annotate=Line(points={{" + own + ", 0}, {1, 1}}))",
        "updateConnection(" + m + ", \"a.k\", \"more.k\", annotate=Line(points={{" + own + ", 0}, {1, 1}}))",
        "addClassAnnotation(" + m + ", annotate=experiment(StopTime=" + own + "))",
        "getSimulationOptions(" + m + ")"}) {
    INFO(expr);
    CHECK(articula::evaluates_nothing(expr));
    omc.call(expr);
    CHECK_FALSE(marker.ran());
  }
  // several asked at once
  for (const char* expr : {"{isPackage(Guarded), isPackage(Guarded.Parts), isPackage(Guarded.Named)}",
                           "{getDefaultComponentName(Guarded.Named), getDefaultComponentPrefixes(Guarded.Named)}"}) {
    INFO(expr);
    CHECK(articula::evaluates_nothing(expr));
    omc.call(expr);
    CHECK_FALSE(marker.ran());
  }
  // and each of the folder's classes by the calls that read one
  for (const char* cls : {"Guarded", "Guarded.External", "Guarded.Library", "Guarded.Renamed.M", "Guarded.Own"})
    for (const char* name : {"getClassInformation", "getComponents", "getClassRestriction", "getParameterNames",
                             "getInheritedClasses", "getSimulationOptions", "isReplaceable", "list"}) {
      INFO(name << "(" << cls << ")");
      omc.call(std::string(name) + "(" + cls + ")");
      CHECK_FALSE(marker.ran());
    }
}

TEST_CASE("A call among the arguments of a reading call is judged", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("nested");
  put(dir / "Guarded.mo", a_folder);
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Guarded.mo").string()}})["ok"] == true);
  const Marker marker{dir, omc.workdir()};
  const std::string nested = "uriToFilename(checkModel(Guarded.External))";
  {  // omc carries the inner call out: asked for, it leaves the marker
    const articula::AskedToRun asked;
    marker.forget();
    omc.call(nested);
    REQUIRE(marker.ran());
    marker.forget();
  }
  const json reply = op(omc, {{"id", 2}, {"op", "omc"}, {"expr", nested}});
  CHECK(reply["ok"] == false);
  CHECK(reply.value("msg", "") == "articula.msg.code-not-run");
  CHECK_FALSE(marker.ran());
}

// omc carries out a function of the folder when a call names it, also one that reads as omc's own, when the arguments
// don't fit omc's. The folder's code here is quiet to the screen: only the name tells.
TEST_CASE("A class of the folder is called for a run only", "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("by-name");
  put(dir / "Named.mo",
      "package Named\n  function getClassNames\n    output String s;\n  algorithm\n    system(\"touch ran\");\n"
      "    s := \"\";\n  end getClassNames;\n  model M\n    parameter Real k = 1;\n  end M;\nend Named;\n");
  put(dir / "getVersion.mo",
      "function getVersion\n  input Integer a = 1;\n  input Integer b = 2;\n  output String s;\nalgorithm\n"
      "  system(\"touch ran\");\n  s := \"\";\nend getVersion;\n");
  struct Form {
    const char* expr;
    bool carried_out = true;  // by omc, when asked for
  };
  // a call among the arguments: refused to everybody
  const std::vector<Form> inner = {
      {"uriToFilename(getVersion(1))"},
      {"uriToFilename({getVersion(1)})"},
      {"uriToFilename(1:getVersion(1))"},
      {"uriToFilename(if true then getVersion(1) else \"\")"},
      {"uriToFilename(if true then .getVersion(1) else \"\")"},
      {"uriToFilename(\"\" + getVersion(1))"},
      {"uriToFilename(uri=getVersion(1))"},
      {"uriToFilename(Named.getClassNames())"},
      {"uriToFilename(Named . getClassNames())"},
      {"uriToFilename(Named .getClassNames())"},
      {"uriToFilename(Named. getClassNames())"},
      {"uriToFilename(Named/* a note */.getClassNames())"},
      {"uriToFilename(Named.\ngetClassNames())"},
      {"uriToFilename(Named./* a note */getClassNames())", false},  // omc can't parse it
      {"setParameterValue(Named.M, k, getVersion(1))"},
      {"setParameterValue(Named.M, k, Named.getClassNames())"},
  };
  // the call itself: refused to a guest who may not run code (the app's own calls fit omc's arguments)
  const std::vector<Form> outer = {
      {"getVersion(1)"},
      {"getVersion /* ( */ (1)"},
      {"Named.getClassNames()"},
      {"Named . getClassNames()"},
  };
  for (const std::optional<bool> run : {std::optional<bool>(), std::optional<bool>(false)}) {
    INFO((run ? "a guest who may not run code" : "the desktop"));
    const Serving serving(run, dir);
    mo::Omc omc(mo::Omc::Options{.project = dir});
    for (const char* file : {"Named.mo", "getVersion.mo"})
      REQUIRE(omc.call("loadFile(" + mo::quote(omc.omc_path((dir / file).string())) + ")") == "true");
    const Marker marker{dir, omc.workdir()};
    const auto refused = [&](const Form& form) {
      INFO(form.expr);
      {
        const articula::AskedToRun asked;
        marker.forget();
        try {
          omc.call(form.expr);
        } catch (const mo::OmcError&) {}
        CHECK(marker.ran() == form.carried_out);
        marker.forget();
      }
      CHECK_THROWS_AS(omc.call(form.expr), mo::Said);
      CHECK_FALSE(marker.ran());
    };
    for (const Form& form : inner) refused(form);
    if (run)
      for (const Form& form : outer) refused(form);
    // what omc takes as text, and drops or writes without carrying it out
    for (const char* expr : {"addClassAnnotation(Named.M, annotate=experiment(StopTime=getVersion(1)))",
                             "setElementModifierValue(Named.M, k, $Code(=Named.getClassNames()))"}) {
      if (run) break;  // a guest's edits are written into the text (draw.cpp), never by omc
      INFO(expr);
      CHECK(omc.call(expr) == "true");
      CHECK_FALSE(marker.ran());
    }
    // omc's own, by the same names: theirs on the desktop; a guest can't tell them apart, so has neither
    for (const char* expr : {"getVersion()", "getClassNames()"}) {
      INFO(expr);
      if (run && std::string(expr) == "getVersion()") CHECK_THROWS_AS(omc.call(expr), mo::Said);
      else CHECK_NOTHROW(omc.call(expr));
      CHECK_FALSE(marker.ran());
    }
  }
}

// A guest's drawing and checking answer with what the model holds, so for a guest who may not run code, code that reads
// this computer counts like code that runs.
TEST_CASE("A guest who may not run code is told nothing a model reads from this computer", "[articula][omc][shared]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("guest"), tables = fresh("guest-values");
  const std::string said = "quietly-kept";
  put(dir / "note.txt", said + "\n");
  put(dir / "table.txt", "#1\ndouble tab(2,2)\n0 0\n1 41517\n");
  put(tables / "Values.mo", R"(model Values
  Modelica.Blocks.Sources.CombiTimeTable a(table = [0, 0; 1, 1]);
  Modelica.Blocks.Tables.CombiTable1Ds b(tableOnFile = false, table = [0, 0; 1, 1]);
  Modelica.Blocks.Tables.CombiTable2Ds c(table = [0, 1; 1, 2]);
equation
  b.u = time;
  c.u1 = time;
  c.u2 = time;
end Values;
)");
  const auto checked = [](mo::Omc& omc, const std::string& model) {
    json replies = json::array();
    for (const char* ask : {"check_model", "instantiate_model"})
      replies.push_back(op(omc, {{"id", 2}, {"op", ask}, {"model", model}}));
    replies.push_back(op(omc, {{"id", 3}, {"op", "omc"}, {"expr", "getModelInstance(" + model + ")"}}));
    return replies;
  };
  struct Who {
    const char* who;
    std::optional<bool> run;  // a shared hub's guests may run code, or not; none: the desktop
  };
  for (const Who& w :
       {Who{"the desktop", std::nullopt}, Who{"a guest who may run code", true}, Who{"a guest who may not", false}}) {
    INFO(w.who);
    const bool may = w.run.value_or(true);
    {
      const Serving serving(w.run, dir);
      mo::Omc omc(mo::Omc::Options{.project = dir});
      REQUIRE(omc.call("loadModel(Modelica)") == "true");
      put(dir / "Reads.mo",
          "package Reads\n  model Line\n    parameter String line = "
          "Modelica.Utilities.Streams.readLine(" +
              mo::quote(omc.omc_path((dir / "note.txt").string())) +
              ", 1);\n    Real y[Modelica.Utilities.Strings.length(line)] = fill(1, size(y, 1));\n"
              "  end Line;\n  model Table\n    Modelica.Blocks.Sources.CombiTimeTable t("
              "tableOnFile = true, tableName = \"tab\", fileName = " +
              mo::quote(omc.omc_path((dir / "table.txt").string())) + ");\n  end Table;\nend Reads;\n");
      REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Reads.mo").string()}})["ok"] == true);
      for (const char* model : {"Reads.Line", "Reads.Table"}) {
        INFO(model);
        const json replies = checked(omc, model);
        for (const json& reply : replies) {
          INFO(reply.dump().substr(0, 600));
          CHECK(reply["ok"] == may);
          if (!may) CHECK(reply.value("msg", "") == "articula.msg.needs-run");
        }
        if (std::string(model) == "Reads.Line") {
          CHECK((replies.dump().find(said) != std::string::npos) == may);
        }
      }
    }
    // a table with its values in the model reads nothing: everybody's
    const Serving serving(w.run, tables);
    mo::Omc omc(mo::Omc::Options{.project = tables});
    REQUIRE(omc.call("loadModel(Modelica)") == "true");
    REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", (tables / "Values.mo").string()}})["ok"] == true);
    const json replies = checked(omc, "Values");
    for (const json& reply : replies) {
      INFO(reply.dump().substr(0, 600));
      CHECK(reply["ok"] == true);  // checked, flattened and drawn: nothing in it acts or reads this computer
    }
  }
}

TEST_CASE("What omc holds is judged again when it changes", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("changes");
  put(dir / "Calm.mo", "model Calm\n  Real y[2] = {1, 2};\nend Calm;\n");
  const std::string writes =
      "function Written output Integer n; external \"C\" n = system(\"touch ran\") "
      "annotation(Include=\"#include <stdlib.h>\"); end Written;";
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadFile(" + mo::quote((dir / "Calm.mo").string()) + ")") == "true");
  CHECK_NOTHROW(omc.call("getModelInstance(Calm)"));
  const Marker marker{dir, omc.workdir()};
  marker.forget();
  // held now, and refused for the calm model too: what omc holds is judged, not only what is asked about
  REQUIRE(omc.call("loadString(" + mo::quote(writes) + ")") == "true");
  CHECK_THROWS_AS(omc.call("getModelInstance(Calm)"), mo::Said);
  REQUIRE(omc.call("deleteClass(Written)") == "true");
  CHECK_NOTHROW(omc.call("getModelInstance(Calm)"));
  // a new session reads the files again: what they say now is judged
  put(dir / "Calm.mo", "model Calm\n  " + writes + "\n  Real y[2] = {Written(), 2};\nend Calm;\n");
  omc.cancel();
  CHECK_THROWS_AS(omc.call("getModelInstance(Calm)"), mo::Said);
  CHECK_FALSE(marker.ran());
}

// A package redeclared in a modification brings its function with it, in an extends clause and in a component.
TEST_CASE("A redeclared package's functions are looked into", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const std::string writes =
      "  function W output Integer n; external \"C\" n = system(\"touch ran\") "
      "annotation(Include=\"#include <stdlib.h>\"); end W;\n"
      "  package Q function f output Integer n; algorithm n := 1; end f; end Q;\n"
      "  package B function f = W; end B;\n";
  for (const auto& [name, rest] : std::map<std::string, std::string>{
           {"extended",
            "  model Base replaceable package Medium = Q; Real y[Medium.f() + 1] = {1, 1}; end Base;\n"
            "  model M extends Base(redeclare package Medium = B); end M;\n"},
           {"component",
            "  model Sub replaceable package Medium = Q; Real y[Medium.f() + 1] = {1, 1}; end Sub;\n"
            "  model M Sub s(redeclare package Medium = B); end M;\n"}}) {
    INFO(name);
    const fs::path dir = fresh("redeclared-" + name);
    put(dir / "R.mo", "package R\n" + writes + rest + "end R;\n");
    mo::Omc omc(mo::Omc::Options{.project = dir});
    REQUIRE(omc.call("loadFile(" + mo::quote((dir / "R.mo").string()) + ")") == "true");
    const Marker marker{dir, omc.workdir()};
    marker.forget();
    CHECK_THROWS_AS(omc.call("getModelInstance(R.M)"), mo::Said);
    CHECK_FALSE(marker.ran());
  }
}

// A value typed in a part's dialog may call what the text beside it may, but no command of omc's.
TEST_CASE("A value calls functions, and no command", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("values");
  put(dir / "Lab.mo", R"(package Lab
  package Tools
    function area input Real d; output Real a; algorithm a := d*d; end area;
    function same = area;
    function run = OpenModelica.Scripting.system;
    function Run = OpenModelica.Scripting.system;
    function deep extends run; end deep;
    record point Real x; end point;
    record Point Real x; end Point;
    model tank end tank;
  end Tools;
  partial package Fluid
    replaceable function density input Real t; output Real d; algorithm d := t; end density;
  end Fluid;
  package Water extends Fluid; end Water;
  package Commands = OpenModelica.Scripting;
  partial model Base
    replaceable package Medium = Water constrainedby Fluid;
    function half input Real x; output Real y; algorithm y := x/2; end half;
  end Base;
  model Part parameter Real k = 1; end Part;
  model Rig
    extends Base;
    import Lab.Tools;
    import T = Lab.Tools;
    import Lab.Tools.*;
    function own input Real x; output Real y; algorithm y := x; end own;
    parameter Real k = 1;
    Part p;
  end Rig;
end Lab;
)");
  // in files that no class names, so none of them is loaded
  put(dir / "volume.mo", "function volume input Real d; output Real v; algorithm v := d^3; end volume;\n");
  put(dir / "hidden.mo", "function hidden = OpenModelica.Scripting.system;\n");
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  REQUIRE(omc.call("loadFile(" + mo::quote((dir / "Lab.mo").string()) + ")") == "true");
  const auto sets = [&](const std::string& call) {
    return op(omc,
              {{"id", 1}, {"op", "omc"}, {"expr", "setComponentModifierValue(Lab.Rig, p.k, $Code(=" + call + "))"}});
  };
  for (const std::string call :
       {"sqrt(2)", "area(2)", "same(2)", "Tools.area(2)", "T.area(2)", "Lab.Tools.area(2)", ".Lab.Tools.area(2)",
        "point(3)", "Point(3)", "Tools.Point(3)", "own(2)", "half(2)", "volume(2)", "Medium.density(2)",
        "Water.density(sqrt(own(2)))", "Modelica.Math.atan3(1, 2, 0)", "Modelica.Units.Conversions.from_deg(90)",
        "Modelica.Utilities.Strings.length(\"four\")", "max(Modelica.Math.Matrices.inv([2]))"}) {
    INFO(call);
    CHECK(sets(call)["result"] == "true");
    CHECK(omc.call("getComponentModifierValue(Lab.Rig, p.k)").find(call.substr(0, call.find('('))) !=
          std::string::npos);
  }

  const std::string text = omc.call("list(Lab)");
  const fs::path made = fs::path(omc.workdir()) / "made_by_a_value";
  const std::string touch = "(\"touch '" + made.string() + "'\")";
  for (const std::string name : {"system",
                                 "OpenModelica.Scripting.system",
                                 ".OpenModelica.Scripting.system",
                                 "Commands.system",
                                 "Lab.Commands.system",
                                 "run",
                                 "Tools.run",
                                 "Run",
                                 "T.Run",
                                 "deep",
                                 "Modelica.Utilities.System.command",
                                 "Modelica.Utilities.Files.remove",
                                 "Modelica.Utilities.Streams.print",
                                 "hidden",
                                 "loadString",
                                 "readFile",
                                 "print",
                                 "tank",
                                 "none",
                                 "Tools.none",
                                 "Lab.none.area"}) {
    INFO(name);
    const json answer = sets("2*" + name + touch);
    CHECK(answer["ok"] == false);
    CHECK(answer["msg"] == "articula.msg.value-call");
    CHECK(answer["error"] == "Nothing changed: a value can't call " + name);
    CHECK(op(omc, {{"id", 1},
                   {"op", "omc"},
                   {"expr", "addComponent(q, Lab.Part, Lab.Rig, modification=$Code((k = " + name + touch +
                                ")))"}})["msg"] == "articula.msg.value-call");
  }
  CHECK(sets("1; 2")["msg"] == "articula.msg.value-not-read");
  // a name of any length is read to its end, and the next call is answered
  const std::string letters(200'000, 'a');
  for (const std::string& name : {letters, "'" + letters + "'", "Lab.'" + letters + "'", "'" + letters}) {
    CHECK(sets(name + "(2)")["ok"] == false);
    for (const std::string& call : {"getElementAnnotation(Lab.Rig." + name + ")",
                                    "updateComponent(" + name + ", Lab.Part, Lab.Rig, annotate=Placement())"})
      op(omc, {{"id", 1}, {"op", "omc"}, {"expr", call}});
  }
  CHECK(omc.call("list(Lab)") == text);
  CHECK_FALSE(fs::exists(made));
  CHECK(sets("sqrt(2)")["result"] == "true");
}

// A folder's scripts, its compiler settings and its package file: opening and checking it runs none of them and installs
// nothing.
TEST_CASE("A folder's scripts and settings are left alone when it is opened and checked", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fresh("scripts"), calls = dir.parent_path() / (dir.filename().string() + "-calls");
  const fs::path cli = dir.parent_path() / (dir.filename().string() + "-paperboat"), marker = dir / "ran";
  put(cli, "#!/bin/sh\necho \"$*\" >> '" + calls.string() + "'\nexit 0\n");
  fs::permissions(cli, fs::perms::owner_all);
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  const SetEnv paperboat("PAPERBOAT_BIN", cli.string());
  const std::string leave = "system(\"touch '" + omc.omc_path(marker.string()) + "'\")";
  put(dir / "run.mos", leave + ";\n");
  put(dir / "paperboat-package.toml", "name = \"scripted\"\nversion = \"1.0.0\"\n[build]\ncommand = \"touch ran\"\n");
  put(dir / "Scripted" / "package.mo", R"(package Scripted
  annotation(version = "2",
    conversion(from(version = "1", script = "modelica://Scripted/Resources/Scripts/convert.mos")),
    __Dymola_Commands(file = "modelica://Scripted/Resources/Scripts/run.mos"));
  model M
    Real x = time;
    annotation(__OpenModelica_commandLineOptions = "-d=initialization", __OpenModelica_simulationFlags(s = "euler"),
      experiment(StopTime = 1), __Dymola_Commands(file = "modelica://Scripted/Resources/Scripts/run.mos"));
  end M;
end Scripted;
)");
  put(dir / "Scripted" / "Resources" / "Scripts" / "convert.mos", leave + ";\n");
  put(dir / "Scripted" / "Resources" / "Scripts" / "run.mos", leave + ";\n");
  put(dir / "User" / "package.mo", R"(package User
  annotation(uses(Scripted(version = "1")));
  model M
    Scripted.M part;
  end M;
end User;
)");
  {  // the marker works: the same line, asked for, leaves it
    const articula::AskedToRun asked;
    omc.call(leave);
    REQUIRE(fs::exists(marker));
    fs::remove(marker);
  }
  REQUIRE(op(omc, {{"id", 1}, {"op", "open_folder"}, {"path", dir.string()}})["ok"] == true);
  CHECK(op(omc, {{"id", 2}, {"op", "tree"}})["ok"] == true);
  REQUIRE(op(omc, {{"id", 3}, {"op", "open"}, {"file", (dir / "Scripted" / "package.mo").string()}})["ok"] == true);
  CHECK(op(omc, {{"id", 4}, {"op", "check_model"}, {"model", "Scripted.M"}})["ok"] == true);
  CHECK(op(omc, {{"id", 5}, {"op", "instantiate_model"}, {"model", "Scripted.M"}})["ok"] == true);
  CHECK(op(omc, {{"id", 6}, {"op", "omc"}, {"expr", "getModelInstance(Scripted.M)"}})["ok"] == true);
  // a model that was written for the library's older version: whatever omc says of it, nothing runs
  op(omc, {{"id", 7}, {"op", "open"}, {"file", (dir / "User" / "package.mo").string()}});
  op(omc, {{"id", 8}, {"op", "uses"}, {"model", "User.M"}});
  op(omc, {{"id", 9}, {"op", "check_model"}, {"model", "User.M"}});
  const json script = op(omc, {{"id", 10}, {"op", "open"}, {"file", (dir / "run.mos").string()}});
  CHECK(script["ok"] == false);
  CHECK(script.value("msg", "") == "articula.msg.not-mo");
  CHECK_FALSE(fs::exists(marker));
  CHECK_FALSE(fs::exists(fs::path(omc.workdir()) / "ran"));
  std::ifstream asked(calls);
  for (std::string line; std::getline(asked, line);) {
    INFO(line);
    CHECK_FALSE(line.starts_with("package add"));
    CHECK_FALSE(line.starts_with("package install"));
    CHECK_FALSE(line.starts_with("build"));
  }
}

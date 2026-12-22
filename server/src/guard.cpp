// Which omc calls are made on code that would run or write something when evaluated (guard.hpp).

#include "articula/guard.hpp"

#include <algorithm>
#include <cctype>
#include <optional>

#include "articula/omc.hpp"
#include "articula/screen.hpp"
#include "ops.hpp"

namespace articula {

namespace {

namespace fs = std::filesystem;

thread_local int asked = 0;

// The function `expr` calls ("" when it is no call).
std::string_view called(std::string_view expr) {
  const std::size_t open = expr.find('(');
  if (open == std::string_view::npos) return {};
  std::string_view name = expr.substr(0, open);
  while (!name.empty() && std::isspace(static_cast<unsigned char>(name.front()))) name.remove_prefix(1);
  while (!name.empty() && std::isspace(static_cast<unsigned char>(name.back()))) name.remove_suffix(1);
  return name;
}

// The first string in `expr`, unescaped.
std::string first_string(std::string_view expr) {
  std::string out;
  std::size_t i = expr.find('"');
  for (++i; i > 0 && i < expr.size() && expr[i] != '"'; ++i) {
    if (expr[i] == '\\' && i + 1 < expr.size()) ++i;
    out += expr[i];
  }
  return out;
}

}  // namespace

AskedToRun::AskedToRun() { ++asked; }
AskedToRun::~AskedToRun() { --asked; }
bool asked_to_run() { return asked > 0; }

// The omc functions that evaluate nothing: each is run against a folder's code by a test (guard_test.cpp). A function
// that isn't here is taken to evaluate.
const std::set<std::string_view>& reading_functions() {
  static const std::set<std::string_view> names = {"addClassAnnotation",
                                                   "addComponent",
                                                   "addConnection",
                                                   "cd",
                                                   "closeSimulationResultFile",
                                                   "copyClass",
                                                   "deleteClass",
                                                   "deleteComponent",
                                                   "deleteConnection",
                                                   "filterSimulationResults",
                                                   "getAnnotationModifierValue",
                                                   "getAnnotationNamedModifiers",
                                                   "getClassComment",
                                                   "getClassInformation",
                                                   "getClassNames",
                                                   "getClassRestriction",
                                                   "getComponentAnnotations",
                                                   "getComponentModifierNames",
                                                   "getComponentModifierValue",
                                                   "getComponents",
                                                   "getConnectionCount",
                                                   "getDerivedClassModifierValue",
                                                   "getDocumentationAnnotation",
                                                   "getErrorString",
                                                   "getExtendsModifierNames",
                                                   "getExtendsModifierValue",
                                                   "getExternalFunctionSpecification",
                                                   "getHomeDirectoryPath",
                                                   "getImportCount",
                                                   "getInheritedClasses",
                                                   "getModelicaPath",
                                                   "getModelInstanceAnnotation",
                                                   "getNthComponentCondition",
                                                   "getNthConnection",
                                                   "getNthConnectionAnnotation",
                                                   "getNthImport",
                                                   "getParameterNames",
                                                   "getParameterValue",
                                                   "getSimulationOptions",
                                                   "getSourceFile",
                                                   "getUses",
                                                   "getVersion",
                                                   "isConnector",
                                                   "isPartial",
                                                   "list",
                                                   "loadFile",
                                                   "loadModel",
                                                   "loadString",
                                                   "parseFile",
                                                   "parseString",
                                                   "readFile",
                                                   "regularFileExists",
                                                   "save",
                                                   "saveTotalModel",
                                                   "setCommandLineOptions",
                                                   "setComponentModifierValue",
                                                   "setComponentProperties",
                                                   "setElementModifierValue",
                                                   "setParameterValue",
                                                   "setSourceFile",
                                                   "updateComponent",
                                                   "updateConnection",
                                                   "uriToFilename",
                                                   "val"};
  return names;
}

bool evaluates_nothing(std::string_view expr) { return reading_functions().contains(called(expr)); }

bool keeps_code(std::string_view expr) {
  static const std::set<std::string_view> answers = {"cd",
                                                     "checkModel",
                                                     "closeSimulationResultFile",
                                                     "dumpXMLDAE",
                                                     "filterSimulationResults",
                                                     "instantiateModel",
                                                     "list",
                                                     "parseFile",
                                                     "parseString",
                                                     "readFile",
                                                     "regularFileExists",
                                                     "save",
                                                     "saveTotalModel",
                                                     "setCommandLineOptions",
                                                     "uriToFilename",
                                                     "val"};
  const std::string_view name = called(expr);
  return name.starts_with("get") || name.starts_with("is") || answers.contains(name);
}

std::vector<fs::path> installed_libraries(Omc& omc, const fs::path& project, const std::vector<fs::path>& yours) {
  const std::string own = project.empty() ? std::string() : (fs::absolute(project) / "").string();
  std::vector<fs::path> libraries;
  for (const std::string& dir : libraries_dirs(omc)) {
    const bool folders = !own.empty() && dir.starts_with(own);
    const bool installs =
        std::ranges::any_of(yours, [&](const fs::path& y) { return !y.empty() && dir.starts_with((y / "").string()); });
    std::error_code ec;
    if ((folders && !installs) || !fs::is_directory(dir, ec)) continue;
    libraries.emplace_back(dir);
  }
  return libraries;
}

bool folder_acts(Omc& omc, const std::vector<fs::path>& libraries, const std::vector<std::string>& loaded,
                 std::optional<std::set<std::string>>& names) {
  const auto installed = [&](const std::string& file) {
    return std::ranges::any_of(libraries, [&](const fs::path& d) { return file.starts_with(d.string()); });
  };
  // read from the libraries only once there is code to hold against it
  const auto acting = [&]() -> const std::set<std::string>& {
    if (!names) names = screen::acting_names(libraries);
    return *names;
  };

  for (const OmValue& cls : parse_value(omc.call("getClassNames()")).items) {
    if (installed(parse_value(omc.call("getSourceFile(" + cls.atom + ")")).atom)) continue;
    if (screen::acts(parse_value(omc.call("list(" + cls.atom + ")")).atom, acting())) return true;
  }
  // the files too: a file of the folder can put a class into a library's package, which the listing above leaves out
  return std::ranges::any_of(loaded, [&](const std::string& expr) {
    if (!expr.starts_with("loadFile(")) return false;
    const fs::path file = first_string(expr);
    if (installed(file.string()) || !fs::exists(file)) return false;
    return screen::files_act(file.filename() == "package.mo" ? file.parent_path() : file, acting());
  });
}

}  // namespace articula

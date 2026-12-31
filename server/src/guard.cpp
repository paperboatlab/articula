// Which omc calls are made on code that would run or write something when evaluated (guard.hpp).

#include "articula/guard.hpp"

#include <algorithm>
#include <cctype>
#include <map>
#include <optional>

#include "articula/allow.hpp"
#include "articula/omc.hpp"
#include "articula/screen.hpp"
#include "articula/splice.hpp"
#include "articula/write.hpp"
#include "ops.hpp"
#include "shared.hpp"

namespace articula {

namespace {

namespace fs = std::filesystem;

thread_local int asked = 0;

}  // namespace

std::string_view called(std::string_view expr) {
  const std::size_t open = expr.find('(');
  if (open == std::string_view::npos) return {};
  std::string_view name = expr.substr(0, open);
  while (!name.empty() && std::isspace(static_cast<unsigned char>(name.front()))) name.remove_prefix(1);
  while (!name.empty() && std::isspace(static_cast<unsigned char>(name.back()))) name.remove_suffix(1);
  return name;
}

std::vector<std::string_view> between(std::string_view expr, std::size_t open, std::size_t* end) {
  std::vector<std::string_view> out;
  std::size_t start = open + 1;
  int depth = 0;
  if (end) *end = std::string_view::npos;
  for (std::size_t i = start; i < expr.size(); ++i) {
    const char c = expr[i];
    if (c == '"' || c == '\'') {
      for (++i; i < expr.size() && expr[i] != c; ++i)
        if (expr[i] == '\\') ++i;
    } else if (c == '(' || c == '{' || c == '[') {
      ++depth;
    } else if ((c == ')' || c == '}' || c == ']') && depth > 0) {
      --depth;
    } else if (depth == 0 && (c == ',' || c == ')' || c == '}' || c == ']')) {
      std::string_view one = expr.substr(start, i - start);
      while (!one.empty() && std::isspace(static_cast<unsigned char>(one.front()))) one.remove_prefix(1);
      while (!one.empty() && std::isspace(static_cast<unsigned char>(one.back()))) one.remove_suffix(1);
      out.push_back(one);
      start = i + 1;
      if (c == ',') continue;
      if (end) *end = start;
      break;
    }
  }
  return out;
}

namespace {

// Whether `expr` is one call, or a list that asks several at once (`{isPackage(A), isPackage(B)}`), and each function
// it has omc call is one that `fits`.
template <typename Fits>
bool only_calls(std::string_view expr, const Fits& fits) {
  const auto one = [&](std::string_view call) {
    return fits(called(call)) && std::ranges::all_of(calls_in(call), fits);
  };
  if (!expr.starts_with('{')) return one(expr);
  std::size_t end = 0;
  const std::vector<std::string_view> calls = between(expr, 0, &end);
  return end == expr.size() && std::ranges::all_of(calls, one);
}

}  // namespace

std::string first_string(std::string_view expr) {
  std::string out;
  std::size_t i = expr.find('"');
  for (++i; i > 0 && i < expr.size() && expr[i] != '"'; ++i) {
    if (expr[i] == '\\' && i + 1 < expr.size()) ++i;
    out += expr[i];
  }
  return out;
}

std::string edited_class(std::string_view expr) {
  // where each edit names its class, the first argument being 0
  static const std::map<std::string_view, std::size_t> edits = {
      {"addClassAnnotation", 0},        {"addComponent", 2},           {"addConnection", 2},
      {"deleteComponent", 1},           {"deleteConnection", 2},       {"renameComponentInClass", 0},
      {"setComponentModifierValue", 0}, {"setComponentProperties", 0}, {"setElementModifierValue", 0},
      {"setElementAnnotation", 0},      {"setParameterValue", 0},      {"updateComponent", 2},
      {"updateConnection", 0},          {"updateConnectionNames", 0}};
  const auto edit = edits.find(called(expr));
  if (edit == edits.end()) return "";
  const std::vector<std::string_view> given = between(expr, expr.find('('));
  if (given.size() <= edit->second) return "";
  std::string_view cls = given[edit->second];
  if (edit->first == "setElementAnnotation") cls = cls.substr(0, cls.rfind('.'));  // M.part: the class is M
  return std::string(cls);
}

AskedToRun::AskedToRun() { ++asked; }
AskedToRun::~AskedToRun() { --asked; }
bool asked_to_run() { return asked > 0; }

std::vector<std::string> calls_in(std::string_view expr) {
  const std::string_view outer = called(expr);
  const bool annotates = outer == "addComponent" || outer == "updateComponent" || outer == "addConnection" ||
                         outer == "updateConnection" || outer == "addClassAnnotation";
  const auto part = [](char c) {
    return std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '.' || c == '$';
  };
  // past the string or quoted name that starts at `i`
  const auto past = [&](std::size_t i) {
    for (const char quote = expr[i++]; i < expr.size() && expr[i] != quote; ++i)
      if (expr[i] == '\\') ++i;
    return std::min(i + 1, expr.size());
  };
  std::vector<std::string> calls;
  std::string name;         // the name just before: `a . /* */ b` is `a.b`, as omc reads it
  int depth = 0, code = 0;  // code: the depth a $Code(…) ends at, 0 outside one
  bool annotation = false;  // in an `annotate=…` argument
  for (std::size_t i = 0; i < expr.size();) {
    const char c = expr[i], next = i + 1 < expr.size() ? expr[i + 1] : '\0';
    if (std::isspace(static_cast<unsigned char>(c))) {
      ++i;
    } else if (c == '/' && next == '/') {
      i = std::min(expr.find_first_of("\r\n", i), expr.size());
    } else if (c == '/' && next == '*') {
      const std::size_t end = expr.find("*/", i + 2);
      i = end == std::string_view::npos ? expr.size() : end + 2;
    } else if (c == '"') {
      i = past(i);
      name.clear();
    } else if (c == '\'' || part(c)) {
      const std::size_t start = i;
      while (i < expr.size() && (expr[i] == '\'' || part(expr[i]))) i = expr[i] == '\'' ? past(i) : i + 1;
      const std::string_view word = expr.substr(start, i - start);
      // a keyword is no name: in `then .f` the call is .f
      static const std::set<std::string_view> words = {"and", "else", "elseif", "for", "if", "in", "not", "or", "then"};
      if (words.contains(name) || (!name.ends_with('.') && !word.starts_with('.'))) name.clear();
      name += word;
    } else {
      if (c == '(') {
        if (depth > 0 && name == "$Code") {
          if (code == 0) code = depth;
        } else if (!name.empty() && code == 0 && !annotation) {
          calls.push_back(name);
        }
        ++depth;
      } else if (c == '{' || c == '[') {
        ++depth;
      } else if (c == ')' || c == '}' || c == ']') {
        if (--depth <= code) code = 0;
      } else if (c == ',' && depth == 1) {
        annotation = false;
      } else if (c == '=' && next != '=' && depth == 1 && annotates && name == "annotate") {
        annotation = true;
      }
      name.clear();
      ++i;
    }
  }
  return calls;
}

bool runs_a_class(const std::vector<std::string>& calls, const std::set<std::string>& classes) {
  return std::ranges::any_of(calls, [&](std::string_view name) {
    if (name.starts_with('.')) name.remove_prefix(1);  // from the top
    return classes.contains(std::string(name.substr(0, name.find('.'))));
  });
}

std::vector<std::string> parts_of(std::string_view name) {
  const auto quotable = [](char c) { return c >= ' ' && c <= '~' && c != '`'; };
  std::vector<std::string> out;
  for (std::size_t i = 0; i < name.size();) {
    if (name[i] == '.') ++i;
    else if (!out.empty()) return {};
    const std::size_t from = i;
    if (i < name.size() && name[i] == '\'') {
      for (++i; i < name.size() && name[i] != '\''; ++i) {
        if (name[i] == '\\') ++i;
        if (i >= name.size() || !quotable(name[i])) return {};
      }
      if (i >= name.size() || i == from + 1) return {};  // it never ends, or nothing is in it
      ++i;
    } else {
      while (i < name.size() && word_byte(name[i])) ++i;
      if (i == from || std::isdigit(static_cast<unsigned char>(name[from])) || keyword(name.substr(from, i - from)))
        return {};
    }
    out.emplace_back(name.substr(from, i - from));
  }
  return out;
}

namespace {

// The classes omc holds, looked up by their names.
class Classes {
 public:
  explicit Classes(Omc& omc) : omc_(omc) {
    for (const OmValue& cls : parse_value(omc.call("getClassNames()")).items) tops_.insert(cls.atom);
  }

  bool holds(const std::string& cls) const { return tops_.contains(cls.substr(0, cls.find('.'))); }

  // "function", "record", …; "" when omc holds no such class: its own commands, `OpenModelica.Scripting.…`, are none
  std::string kind(const std::string& cls) {
    return holds(cls) ? text_of(omc_.call("getClassRestriction(" + cls + ")")) : "";
  }

  // What `cls` extends or stands for.
  std::vector<std::string> bases(const std::string& cls) {
    std::vector<std::string> out;
    for (const OmValue& base : parse_value(omc_.call("getInheritedClasses(" + cls + ")")).items)
      out.push_back(base.atom);
    return out;
  }

  // The class `name` in `cls`, its own or an inherited one; "" when there is none.
  std::string member(const std::string& cls, const std::string& name) {
    std::set<std::string> seen;
    for (std::vector<std::string> todo = {cls}; !todo.empty();) {
      const std::string at = todo.back();
      todo.pop_back();
      if (!holds(at) || !seen.insert(at).second) continue;
      if (!kind(at + "." + name).empty()) return at + "." + name;
      for (const std::string& base : bases(at)) todo.push_back(base);
    }
    return "";
  }

  // The class that `name`, written in the class `in`, is.
  std::string meant(const std::string& in, const std::vector<std::string>& name, bool from_top) {
    std::string at;
    for (std::vector<std::string> around = parts_of(in); at.empty() && !around.empty() && !from_top;
         around.pop_back()) {
      std::string scope;
      for (const std::string& part : around) scope += (scope.empty() ? "" : ".") + part;
      at = member(scope, name.front());
    }
    // an import's, else a class at the top
    if (at.empty()) at = from_top ? name.front() : text_of(omc_.call("qualifyPath(" + in + ", " + name.front() + ")"));
    if (kind(at).empty()) return "";
    for (std::size_t i = 1; i < name.size() && !at.empty(); ++i) at = member(at, name[i]);
    return at;
  }

 private:
  Omc& omc_;
  std::set<std::string> tops_;
};

}  // namespace

std::optional<bool> may_call(Omc& omc, const std::string& model, std::string_view name) {
  const std::vector<std::string> parts = parts_of(name);
  if (parts.empty()) return std::nullopt;
  Classes held(omc);
  const std::string cls = held.meant(model, parts, name.starts_with('.'));
  if (cls.empty()) return std::nullopt;
  const std::string kind = held.kind(cls);
  if (!kind.ends_with("function") && !kind.ends_with("record")) return std::nullopt;
  // what it stands for is a function omc holds too: `function run = OpenModelica.Scripting.system` is none
  std::set<std::string> seen;
  for (std::vector<std::string> todo = {cls}; !todo.empty();) {
    const std::string at = todo.back();
    todo.pop_back();
    if (!seen.insert(at).second || screen::builtin(at)) continue;
    if (!held.holds(at) || omc.library_acts(at)) return false;
    for (const std::string& base : held.bases(at)) todo.push_back(base);
  }
  return true;
}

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
                                                   "diffModelicaFileListings",
                                                   "filterSimulationResults",
                                                   "getAnnotationModifierValue",
                                                   "getAnnotationNamedModifiers",
                                                   "getClassComment",
                                                   "getClassInformation",
                                                   "getClassNames",
                                                   "getClassRestriction",
                                                   "getComponentModifierNames",
                                                   "getComponentModifierValue",
                                                   "getComponents",
                                                   "getConnectionCount",
                                                   "getDefaultComponentName",
                                                   "getDefaultComponentPrefixes",
                                                   "getDerivedClassModifierValue",
                                                   "getDocumentationAnnotation",
                                                   "getElementAnnotation",
                                                   "getErrorString",
                                                   "getExtendsModifierNames",
                                                   "getExtendsModifierValue",
                                                   "getExternalFunctionSpecification",
                                                   "getHomeDirectoryPath",
                                                   "getImportCount",
                                                   "getInheritedClasses",
                                                   "getModelicaPath",
                                                   "getModelInstanceAnnotation",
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
                                                   "isPackage",
                                                   "isPartial",
                                                   "isReplaceable",
                                                   "list",
                                                   "loadFile",
                                                   "loadModel",
                                                   "loadString",
                                                   "parseFile",
                                                   "parseString",
                                                   "qualifyPath",
                                                   "readFile",
                                                   "regularFileExists",
                                                   "renameComponentInClass",
                                                   "save",
                                                   "saveTotalModel",
                                                   "setCommandLineOptions",
                                                   "setComponentModifierValue",
                                                   "setComponentProperties",
                                                   "setElementAnnotation",
                                                   "setElementModifierValue",
                                                   "setParameterValue",
                                                   "setSourceFile",
                                                   "updateComponent",
                                                   "updateConnection",
                                                   "updateConnectionNames",
                                                   "uriToFilename",
                                                   "val"};
  return names;
}

bool evaluates_nothing(std::string_view expr) {
  return only_calls(expr, [](std::string_view name) { return reading_functions().contains(name); });
}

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
  return only_calls(expr, [&](std::string_view name) {
    const bool plain = name.find_first_of(". /") == std::string_view::npos;  // omc's own, not a class's
    return plain && (name.starts_with("get") || name.starts_with("is") || answers.contains(name));
  });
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
                 std::optional<std::set<std::string>>& names, bool reading) {
  const auto installed = [&](const std::string& file) {
    return std::ranges::any_of(libraries, [&](const fs::path& d) { return file.starts_with(d.string()); });
  };
  // read from the libraries only once there is code to hold against it
  const auto acting = [&]() -> const std::set<std::string>& {
    if (!names) names = screen::acting_names(libraries, reading);
    return *names;
  };

  for (const OmValue& cls : parse_value(omc.call("getClassNames()")).items) {
    if (installed(parse_value(omc.call("getSourceFile(" + cls.atom + ")")).atom)) continue;
    if (screen::acts(parse_value(omc.call("list(" + cls.atom + ")")).atom, acting(), reading)) return true;
  }
  // the files too: a file of the folder can put a class into a library's package, which the listing above leaves out
  return std::ranges::any_of(loaded, [&](const std::string& expr) {
    if (!expr.starts_with("loadFile(")) return false;
    const fs::path file = first_string(expr);
    if (installed(file.string()) || !fs::exists(file)) return false;
    return screen::files_act(file.filename() == "package.mo" ? file.parent_path() : file, acting(), reading);
  });
}

FolderCode folder_code(Omc& omc, const fs::path& project, const std::vector<fs::path>& libraries,
                       const std::vector<std::string>& loaded) {
  FolderCode out;
  const std::string own = project.empty() ? std::string() : (fs::weakly_canonical(project) / "").string();
  const auto installed = [&](const std::string& file) {
    return std::ranges::any_of(libraries, [&](const fs::path& d) { return file.starts_with(d.string()); });
  };
  const auto add = [&](const fs::path& file) {
    if (installed(file.string()) || !fs::exists(file)) return;
    const fs::path whole = file.filename() == "package.mo" ? file.parent_path() : file;
    // what lies in the folder is read there
    if (!own.empty() && (fs::weakly_canonical(whole) / "").string().starts_with(own)) return;
    if (std::ranges::find(out.outside, whole) == out.outside.end()) out.outside.push_back(whole);
  };
  for (const OmValue& cls : parse_value(omc.call("getClassNames()")).items) {
    const std::string source = parse_value(omc.call("getSourceFile(" + cls.atom + ")")).atom;
    if (installed(source)) continue;
    if (fs::is_regular_file(source)) add(source);
    else out.unsaved.push_back(parse_value(omc.call("list(" + cls.atom + ")")).atom);
  }
  for (const std::string& expr : loaded)
    if (expr.starts_with("loadFile(")) add(first_string(expr));
  return out;
}

bool files_would_act(const fs::path& project, const FolderCode& code, const std::set<std::string>& acting,
                     bool reading) {
  return std::ranges::any_of(allow::code_files(project, code.outside),
                             [&](const fs::path& file) {
                               return file.extension() == ".mo" && screen::files_act(file, acting, reading);
                             }) ||
         std::ranges::any_of(code.unsaved,
                             [&](const std::string& text) { return screen::acts(text, acting, reading); });
}

CodeAt code_at(const fs::path& project, const FolderCode& code, const std::set<std::string>& acting, bool reading) {
  std::optional<CodeAt> first;
  for (const fs::path& file : allow::code_files(project, code.outside)) {
    if (file.extension() != ".mo" || !screen::files_act(file, acting, reading)) continue;
    const auto found = screen::holder(read_whole(file), acting, reading);
    if (found && found->external) return {file, found->cls, found->line};
    if (!first) first = CodeAt{file, found ? found->cls : "", found ? found->line : 0};
  }
  if (first) return *first;
  for (const std::string& text : code.unsaved)
    if (const auto found = screen::holder(text, acting, reading)) return {{}, found->cls};
  return {};
}

json op_code(Omc& omc) {
  const Omc::Held held = omc.held_code();
  const Place place = current_place();
  // said from the folder's root, when it is in it
  const fs::path within = place.root.empty() ? fs::path() : held.file.lexically_relative(place.root);
  const bool inside = !within.empty() && *within.begin() != "..";
  const fs::path& file = inside ? within : held.file;
  // a guest opens nothing outside the hub
  const fs::path path = inside || !shared_server() ? held.file : fs::path();
  return {{"held", held.held},       {"key", held.key},
          {"file", file.string()},   {"class", held.cls},
          {"changed", held.changed}, {"shared", shared_server()},
          {"path", path.string()},   {"line", held.line},
          {"inside", inside},        {"may_run", !guests_may_not_run()},
          {"unsaved", held.unsaved}, {"gone", held.gone}};
}

json op_allow_code(Omc& omc, const json& in) {
  if (!omc.allow_code(in.value("key", ""))) throw say("articula.msg.code-changed");
  return json::object();
}

}  // namespace articula

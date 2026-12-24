// Ops on the open model: load it, check it, its messages, its icon and diagram, a graphic added, generate a station;
// the MSL icon cache.

#include "ops.hpp"
#include "state.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <fstream>
#include <future>
#include <iostream>
#include <map>
#include <mutex>
#include <optional>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <string_view>
#include <thread>
#include <vector>

#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstring>

#ifdef _WIN32
#define NOMINMAX  // windows.h's min/max macros would break std::max
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>  // before anything pulls in windows.h
#include <ws2tcpip.h>

#include <array>
#include <cstdio>

#include "articula/win32.hpp"
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

#include "articula/draw.hpp"
#include "articula/generate.hpp"
#include "articula/guard.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "articula/write.hpp"
#include "text.hpp"

namespace articula {

// --- Studio's own ops ---

std::string text_of(const std::string& omc_answer) { return parse_value(omc_answer).atom; }

namespace {

bool is_msl(const std::string& model) { return model == "Modelica" || model.starts_with("Modelica."); }

}  // namespace

// A user model, never the library: Studio edits only the user's file.
std::string user_model(const json& in) {
  std::string model = in.value("model", "");
  if (model.empty() || is_msl(model) || model.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "not a model Studio may edit: " + model}});
  return model;
}

// A page's edit or save of a class names the file the page read it from (`from`). omc holds one class of a name, and
// another window may have loaded another file's since: then nothing is done, rather than written into that file.
void refuse_other_file(Omc& omc, const json& in) {
  const std::string model = user_model(in), from = in.value("from", "");
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  std::error_code ec;
  if (source.empty() || fs::weakly_canonical(source, ec) != fs::weakly_canonical(from, ec))
    throw say("articula.msg.other-file", {{"model", model}, {"file", from}});
}

namespace {

void ensure_library(Omc& omc, const std::string& cls, const Stage& stage = {}) {
  const std::string top = cls.substr(0, cls.find('.'));
  for (const auto& v : parse_value(omc.call("getClassNames()")).items)
    if (v.atom == top) return;
  if (stage) stage("library");
  if (top == "Modelica") omc.call("loadModel(Modelica)");
}

}  // namespace

// The class `file` defines, once loaded.
std::string load_file(Omc& omc, const fs::path& file, const Stage& stage) {
  if (stage) stage("omc");  // the first call starts omc's session
  ensure_library(omc, "Modelica", stage);
  if (stage) stage("file");
  load_class_file(omc, fs::absolute(file));
  if (std::string found = class_in_file(omc, file); !found.empty()) return found;
  throw say("articula.msg.no-class", {{"file", file.string()}});
}

json messages_json(const std::vector<OmcMessage>& messages) {
  json out = json::array();
  for (const auto& message : messages) {
    json one{{"level", message.level}, {"text", message.text}};
    if (!message.file.empty()) one["file"] = message.file;
    if (message.line > 0) one["line"] = message.line;
    if (message.column > 0) one["column"] = message.column;
    out.push_back(std::move(one));
  }
  return out;
}

namespace {

// The balance from checkModel's prose: "Class M has 2 equation(s) and 2 variable(s)."
std::pair<int, int> balance_of(const std::string& text) {
  static const std::regex re(R"((\d+)\s+equation(?:s|\(s\))?\s+and\s+(\d+)\s+(?:variable|unknown)(?:s|\(s\))?)",
                             std::regex::icase);
  std::smatch match;
  if (std::regex_search(text, match, re)) return {std::stoi(match[1]), std::stoi(match[2])};
  return {0, 0};
}

}  // namespace

json op_check_model(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const std::string reply = text_of(omc.call("checkModel(" + model + ")"));
  const auto [equations, unknowns] = balance_of(reply);
  return {
      {"reply", reply}, {"equations", equations}, {"unknowns", unknowns}, {"messages", messages_json(omc.messages())}};
}

json op_instantiate_model(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const std::string text = text_of(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2)));
  return {{"model", model}, {"text", text}, {"messages", messages_json(omc.messages())}};
}

// The Text view's check on a pause (gap 09): the text parsed, never loaded (parseString), and what omc said about it,
// by line. `file` names it in omc's words (the model's .mo), so a message points at the right place.
json op_parse_text(Omc& omc, const json& in) {
  if (!in.contains("text") || !in["text"].is_string())
    throw say("articula.msg.bad-request", {{"why", "parse_text needs the text"}});
  omc.call("parseString(" + quote(in["text"].get<std::string>()) + ", " + quote(in.value("file", "<text>")) + ")");
  return {{"messages", messages_json(omc.messages())}};
}

json op_get_messages(Omc& omc) {
  std::vector<OmcMessage> messages = omc.last_messages();
  if (messages.empty()) messages = omc.messages();
  return {{"messages", messages_json(messages)}};
}

json op_icon(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (cls.empty() || cls.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "icon needs a class name"}});
  static std::mutex cache_mutex;
  static std::map<std::string, json> cache;  // this MSL's classes: they never change under Studio
  static fs::path disk;                      // the file `cache` was read from, and is kept in (#97)
  static unsigned seen = ~0u;                // the workspaces opened when `cache` was chosen
  if (is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    if (seen == server_state().workspace.opened)
      if (const auto it = cache.find(cls); it != cache.end()) return it->second;
  }
  ensure_library(omc, cls);
  if (const fs::path dir = paperboat_home() / "cache" / "articula"; is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    if (seen != server_state().workspace.opened ||
        disk.parent_path() != dir) {  // omc never waits on this lock, so asking it here is safe
      seen = server_state().workspace.opened;
      // shortcut: the build's date and time stand for the importer's version; a dev build of icon.cpp alone keeps the old file
      const std::string key = parse_value(omc.call("getVersion(Modelica)")).atom + " · " + __DATE__ + " " + __TIME__;
      std::string name = "icons-" + key + ".jsonl";  // a file per MSL and build: two of either never write one file
      for (char& c : name)
        if (!std::isalnum(static_cast<unsigned char>(c)) && c != '.' && c != '-') c = '_';
      if (dir / name != disk) cache = read_icon_cache(dir / name, key), disk = dir / name;
      if (const auto it = cache.find(cls); it != cache.end()) return it->second;
    }
  }
  const ImportedModel imp = import_class(omc, cls);
  json out = imp.to_json();
  out["art"] = imp.art;
  if (!imp.bases.empty() && !is_msl(cls)) out["bases"] = imp.bases;
  if (is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    cache[cls] = out;
    add_icon_cache(disk, cls, out);
  }
  return out;
}

// The model's own Diagram(graphics), as `icon` gives a class's Icon: layers the page draws under the parts (gap 05)
json op_diagram(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (cls.empty() || cls.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "diagram needs a class name"}});
  return json{{"art", icon_art({parse_value(class_graphics(omc, cls, "Diagram"))})}};
}

// What the class says of each of its components: its annotation, and the condition of its `if`.
json op_components(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (cls.empty() || cls.find_first_of(" ;(){}\"") != std::string::npos)
    throw say("articula.msg.bad-request", {{"why", "components needs a class name"}});
  json out = json::array();
  for (const Declared& c : declared_in(omc, cls))
    out.push_back({{"name", c.name}, {"condition", c.condition}, {"annotation", c.annotation}});
  return out;
}

namespace {

// A string or a comment at i: the index after it, else i.
std::size_t skip_text(std::string_view s, std::size_t i) {
  if (s[i] == '"') {
    for (++i; i < s.size() && s[i] != '"'; ++i)
      if (s[i] == '\\') ++i;
    return std::min(i + 1, s.size());
  }
  if (s.compare(i, 2, "//") == 0) return std::min(s.find('\n', i), s.size());
  if (s.compare(i, 2, "/*") == 0) return std::min(s.find("*/", i + 2), s.size() - 2) + 2;
  return i;
}

// The bracket closing the one at `open`, or npos.
std::size_t closing(std::string_view s, std::size_t open) {
  int depth = 0;
  for (std::size_t i = open; i < s.size();) {
    if (const std::size_t j = skip_text(s, i); j != i) {
      i = j;
      continue;
    }
    if (s[i] == '(' || s[i] == '{' || s[i] == '[') ++depth;
    else if ((s[i] == ')' || s[i] == '}' || s[i] == ']') && --depth == 0) return i;
    ++i;
  }
  return std::string_view::npos;
}

// Where `word` stands outside brackets in s[from, to), followed by `then` (past spaces and a `=`): {word, its bracket}.
// `last`: the last such, else the first.
std::pair<std::size_t, std::size_t> named(std::string_view s, std::size_t from, std::size_t to, std::string_view word,
                                          char then, bool last = false) {
  std::pair<std::size_t, std::size_t> found{std::string_view::npos, std::string_view::npos};
  int depth = 0;
  for (std::size_t i = from; i < to;) {
    if (const std::size_t j = skip_text(s, i); j != i) {
      i = j;
      continue;
    }
    const char c = s[i];
    if (c == '(' || c == '{' || c == '[') ++depth;
    else if (c == ')' || c == '}' || c == ']') --depth;
    else if (depth == 0 && s.compare(i, word.size(), word) == 0 &&
             (i == 0 || !(std::isalnum(static_cast<unsigned char>(s[i - 1])) || s[i - 1] == '_'))) {
      std::size_t k = i + word.size();
      while (k < to && (std::isspace(static_cast<unsigned char>(s[k])) || (then == '{' && s[k] == '='))) ++k;
      if (k < to && s[k] == then) {
        found = {i, k};
        if (!last) return found;
      }
    }
    ++i;
  }
  return found;
}

std::string listing(Omc& omc, const std::string& model) { return text_of(omc.call("list(" + model + ")")); }

// What puts a listing of `model` back in its package
std::string within(const std::string& model) {
  const std::size_t dot = model.rfind('.');
  return dot == std::string::npos ? "" : "within " + model.substr(0, dot) + ";\n";
}

// omc sets the later lines of a comment or a description further in each time it lists them: `text`, a listing, with
// each line as far out as `again`, the listing of what `text` was read as, has put it in.
std::string set_out(const std::string& text, const std::string& again) {
  const auto blank = [](const std::string& line) { return std::min(line.find_first_not_of(' '), line.size()); };
  std::istringstream lines(text), later(again);
  std::string out;
  for (std::string line, one; std::getline(lines, line); out += line + "\n") {
    if (blank(line) == line.size()) continue;
    while (std::getline(later, one) && blank(one) == one.size()) {}
    const std::size_t was = blank(line), is = blank(one);
    if (is > was && line.substr(was) == one.substr(is)) line.erase(0, std::min(was, is - was));
  }
  return out;
}

}  // namespace

std::optional<std::string> file_with(const std::string& source, const std::string& model, const json& calls) {
  return calls.is_array() ? text_with(read_whole(source), model, calls) : std::nullopt;
}

std::optional<std::string> text_with(std::string text, const std::string& model, const json& calls) {
  try {
    text = drawn(text, model, {});
    for (const json& call : calls)
      text = call.is_string() ? drawn(text, model, {call})
                              : put_back(text, within(model) + call.at("was").get<std::string>(), model,
                                         call.at("parts").get<std::vector<std::string>>(),
                                         call.at("wires").get<std::vector<std::pair<std::string, std::string>>>());
    return text;
  } catch (const Said&) {  // it can't be done in the text
  } catch (const json::exception&) {}
  return std::nullopt;
}

bool hold(Omc& omc, const std::string& cls, const std::string& text, const std::optional<std::string>& file) {
  const std::string source = text_of(omc.call("getSourceFile(" + cls + ")"));
  const auto load = [&](const std::string& what) {
    if (omc.call("loadString(" + quote(what) + ", " + quote(source) + ", \"UTF-8\", false)") != "true")
      throw say("articula.msg.draw-failed", {{"omc", omc.errors()}});
    omc.holds_unsaved(source);
    return listing(omc, cls);
  };
  const auto load_text = [&] {
    if (const std::string again = load(within(cls) + text); again != text) load(within(cls) + set_out(text, again));
  };
  if (file) {
    try {
      if (load(alone(as_read(as_utf8(*file)), cls)) == text) return true;
    } catch (const Said&) {}  // the class isn't in it
  }
  if (listing(omc, cls) != text) load_text();
  return false;
}

// One of the page's calls to omc. A part that is moved keeps what else its annotation says (#533), where omc's own
// updateComponent writes the annotation anew. A move or a Delete is made in the class's text where omc has no call for
// it: a Placement after `constrainedby` is the part's (#539), and omc says there is none; a Delete that omc's call leaves
// undone (goes_in_text); and in a class that goes back to `public` its calls would move the other parts' declarations
// too (#545). So is a parameter made private or public: omc's call takes the other names of its statement along and
// leaves them there as well, and drops `final`, `inner` and `outer` (#591). And a new name: omc's call leaves the old
// one in modifiers, `x(start = k)`, and in the icon's texts (#592).
std::string page_call(Omc& omc, const std::string& expr) {
  static const std::regex moves(R"(^\s*updateComponent\(\s*(\w+)\s*,[^,]*,\s*([\w.]+)\s*,)");
  static const std::regex deletes(R"(^\s*delete(Component|Connection)\()");
  static const std::regex written(R"(^\s*(setComponentProperties|renameComponentInClass)\()");
  static const std::regex asks(R"(^\s*getElementAnnotation\(\s*([\w.]+)\.(\w+)\s*\)\s*$)");
  const auto in_text = [&](const std::string& model, const std::string& text) -> std::string {
    const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
    hold(omc, model, text.substr(within(model).size()), file_with(source, model, json::array({expr})));
    return "true";
  };
  std::smatch m;
  if (std::regex_search(expr, written)) {
    const std::string model = edited_class(expr);
    return in_text(model, drawn(within(model) + listing(omc, model), model, {expr}));
  }
  if (std::regex_search(expr, m, deletes)) {
    const std::string model = edited_class(expr);
    std::string text;
    try {
      const std::string was = within(model) + listing(omc, model);
      if (goes_in_text(was, model, expr) || (m[1] == "Component" && goes_public(was, model)))
        text = drawn(was, model, {expr});
    } catch (const Said&) {}  // text that isn't read here
    return text.empty() ? omc.call(expr) : in_text(model, text);
  }
  const bool move = std::regex_search(expr, m, moves);
  if (!move && !std::regex_search(expr, m, asks)) return omc.call(expr);
  const std::string part = m[move ? 1 : 2], model = m[move ? 2 : 1], of = model + "." + part;
  const std::string answer = omc.call("getElementAnnotation(" + of + ")"), now = text_of(answer);
  if (now.empty()) return move ? omc.call(expr) : answer;  // no component of the class's own: omc says so
  std::string after, text;
  try {
    const std::string was = within(model) + listing(omc, model);
    if (now.find("Placement") == std::string::npos) after = place_after(was, model, part);
    if (move && (!after.empty() || goes_public(was, model))) text = drawn(was, model, {expr});
  } catch (const Said&) {}  // text that isn't read here
  if (!move) return after.empty() ? answer : quote(after);
  if (text.empty()) return omc.call("setElementAnnotation(" + of + ", $Code(" + placed(now, expr) + "))");
  return in_text(model, text);
}

// Ctrl Z after a Delete (#538): the components `parts` and the connections `wires` of `was`, the class's text before
// it, back as the statements they were, where omc's calls would make new ones of what the canvas knows. `after` is the
// text the Delete left: where it is still that, the class is `was` again. `calls`: the edits the class then has that
// its file hasn't. `own` in the answer: the file's own text with those edits says all of it.
json op_put_back(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  std::vector<std::string> parts;
  std::vector<std::pair<std::string, std::string>> wires;
  try {
    in.at("parts").get_to(parts);
    in.at("wires").get_to(wires);
    in.at("was").get_ref<const std::string&>();
  } catch (const json::exception&) {
    throw say("articula.msg.bad-request", {{"why", "put_back needs was, parts and wires"}});
  }
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  refuse_in_example(source);
  const std::string now = listing(omc, model), was = in["was"], name = short_name(model);
  const bool same = in.contains("after") && in["after"] == now;
  const std::string text = same ? alone(was, name) : put_back(now, was, name, parts, wires);
  const bool own = hold(omc, model, text, file_with(source, model, in.value("calls", json())));
  omc.made(source, {model, {{"was", was}, {"parts", parts}, {"wires", wires}}});
  return {{"own", own}};
}

// T, ▭, ╱ on the canvas (gap 05): a graphic on the model's Diagram. addClassAnnotation replaces the Diagram and keeps the
// class's other annotations, so the Diagram goes back as its source has it (the class's text from omc) with the graphic
// added: what it had keeps its words. The page sends a tool and a place; the Modelica is the server's.
json op_add_graphic(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  if (!in.contains("x") || !in["x"].is_number() || !in.contains("y") || !in["y"].is_number())
    throw say("articula.msg.bad-request", {{"why", "add_graphic needs x and y"}});
  const std::string graphic = new_graphic(in.value("tool", ""), in["x"].get<double>(), in["y"].get<double>());
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  refuse_in_example(source);
  const std::string diagram = diagram_with(text_of(omc.call("list(" + model + ")")), graphic);
  if (omc.call("addClassAnnotation(" + model + ", annotate=" + diagram + ")") != "true")
    throw say("articula.msg.draw-failed", {{"omc", omc.errors()}});
  omc.made(source, {model, nullptr});
  return json::object();
}

// The diagram's edits in the text a page has of a model's file: a shared hub's live text, which the page then changes by
// what differs (#517). Nothing is read, loaded or written, so a guest may ask it.
json op_draw(const json& in) {
  constexpr std::size_t most = std::size_t{8} << 20;  // of a live text (collab's LIMIT)
  const std::string model = user_model(in);
  try {
    std::string text = in.at("text");
    const json& edit = in.at("edit");
    const json exprs = edit.value("exprs", json::array());
    if (text.size() > most) throw say("articula.msg.bad-request", {{"why", "the text is too long to draw in"}});
    if (exprs.size() > 1000 || !(edit.contains("exprs") || edit.contains("graphic") || edit.contains("icon")))
      throw say("articula.msg.bad-request", {{"why", "draw needs an edit: exprs, graphic or icon"}});
    text = drawn(text, model, exprs.get<std::vector<std::string>>());
    if (edit.contains("graphic")) {
      const json& g = edit["graphic"];
      text = with_graphic(text, model, "Diagram", new_graphic(g.at("tool"), g.at("x"), g.at("y")));
    }
    if (edit.contains("icon")) {
      const json& icon = edit["icon"];
      IconEdit change{.was = icon.at("was"), .now = icon.at("now"), .bases = icon.value("bases", json::array())};
      if (change.was.at("g").size() > 2000 || change.now.at("g").size() > 2000)
        throw say("articula.msg.bad-request", {{"why", "the icon has too many shapes to draw"}});
      const auto side = icon.value("extent", std::array<double, 4>{-100, -100, 100, 100});
      change.extent = {side[0], side[1], side[2], side[3]};
      text = with_icon(text, model, change);
    }
    return {{"text", text}};
  } catch (const json::exception&) {
    throw say("articula.msg.bad-request", {{"why", "draw needs a text and an edit of it"}});
  }
}

json op_set_icon(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  if (!in.contains("icon") || !in["icon"].is_object())
    throw say("articula.msg.bad-request", {{"why", "set_icon needs an icon"}});
  icon_annotation(in["icon"]);  // refuse a bad icon before asking omc
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  refuse_in_example(source);  // set_icon is saved next
  const std::string icon = icon_annotation(in["icon"], icon_as_written(omc, model));
  if (omc.call("addClassAnnotation(" + model + ", annotate=" + icon + ")") != "true")
    throw say("articula.msg.icon-failed", {{"omc", omc.errors()}});
  omc.made(source, {model, nullptr});
  return json::object();
}

json op_generate(Omc& omc, const json& in, const Session& session) {
  GenerateOptions o{.source = in.value("source", ""),
                    .model = in.value("model", ""),
                    .out = in.value("out", ""),
                    .path = in.value("path", "auto"),
                    .dry = in.value("dry", false),
                    .live = true};
  if (const json l = in.value("linear", json()); l.is_object()) {  // a linear station: Model::linear()'s matrices
    using M = std::vector<std::vector<double>>;
    using N = std::vector<std::string>;
    o.linear = LinearSpec{.states = l.value("states", N{}),
                          .inputs = l.value("inputs", N{}),
                          .outputs = l.value("outputs", N{}),
                          .A = l.value("A", M{}),
                          .B = l.value("B", M{}),
                          .C = l.value("C", M{}),
                          .D = l.value("D", M{})};
  }
  if (o.source.empty()) throw say("articula.msg.bad-request", {{"why", "generate needs a source .mo"}});
  if (!o.dry && o.out.empty()) throw say("articula.msg.bad-request", {{"why", "generate needs an out folder"}});
  if (!o.dry) refuse_in_example(o.out);
  const json id = in.value("id", json());
  if (session.push)
    o.progress = [&](std::string_view stage, double fraction) {
      session.push(wire(json{{"op", "progress"}, {"id", id}, {"stage", stage}, {"fraction", fraction}}));
    };
  const GenerateResult r = generate(omc, o);
  json out{{"model", r.model}, {"path", r.path}, {"reason", r.reason}, {"out", r.out.string()}, {"notices", r.notices}};
  if (o.dry) out["files"] = r.files;
  return out;
}

std::string new_graphic(const std::string& tool, double x, double y) {
  // a place on the diagram, held to a hundred times the default coordinate system ({-100, 100}): 1e300 would round
  // to LONG_MIN; nobody draws that far out
  constexpr double far = 10000;
  const long a = std::lround(std::clamp(x, -far, far)), b = std::lround(std::clamp(y, -far, far));
  const auto n = [](long v) { return std::to_string(v); };
  if (tool == "text")
    return "Text(extent = {{" + n(a) + ", " + n(b) + "}, {" + n(a + 60) + ", " + n(b - 10) +
           "}}, textString = \"A note\")";
  if (tool == "rect")
    return "Rectangle(extent = {{" + n(a) + ", " + n(b) + "}, {" + n(a + 60) + ", " + n(b - 35) + "}})";
  if (tool == "line") return "Line(points = {{" + n(a) + ", " + n(b) + "}, {" + n(a + 70) + ", " + n(b) + "}})";
  throw say("articula.msg.bad-request", {{"why", "add_graphic draws a text, a rect or a line"}});
}

std::string diagram_with(std::string_view cls, const std::string& graphic) {
  constexpr auto none = std::string_view::npos;
  const auto [ann, a_open] =
      named(cls, 0, cls.size(), "annotation", '(', true);  // the class's own: the last outside brackets
  const std::size_t a_close = ann == none ? none : closing(cls, a_open);
  const auto [d, d_open] = a_close == none ? std::pair{none, none} : named(cls, a_open + 1, a_close, "Diagram", '(');
  if (d == none) return "Diagram(graphics = {" + graphic + "})";
  const std::size_t d_close = closing(cls, d_open);
  if (d_close == none) throw say("articula.msg.diagram-annotation");
  const auto [g, g_open] = named(cls, d_open + 1, d_close, "graphics", '{');
  const auto blank = [&](std::size_t from, std::size_t to) {
    return cls.substr(from, to - from).find_first_not_of(" \t\r\n") == none;
  };
  if (g == none)
    return std::string(cls.substr(d, d_close - d)) + (blank(d_open + 1, d_close) ? "" : ", ") + "graphics = {" +
           graphic + "})";
  const std::size_t g_close = closing(cls, g_open);
  if (g_close == none || g_close > d_close) throw say("articula.msg.diagram-graphics");
  return std::string(cls.substr(d, g_close - d)) + (blank(g_open + 1, g_close) ? "" : ", ") + graphic +
         std::string(cls.substr(g_close, d_close + 1 - g_close));
}

std::map<std::string, json> read_icon_cache(const fs::path& file, const std::string& key) {
  std::map<std::string, json> out;
  std::error_code ec;
  std::ifstream in(file);
  std::string line;
  if (in && std::getline(in, line)) {
    if (const json head = json::parse(line, nullptr, false); head.is_object() && head.value("key", json()) == key) {
      while (std::getline(in, line))
        if (const json e = json::parse(line, nullptr, false);
            e.is_object() && e.contains("class") && e["class"].is_string() && e.contains("icon"))
          out[e["class"].get<std::string>()] = e["icon"];
      fs::last_write_time(file, fs::file_time_type::clock::now(), ec);  // used: what the pruning below goes by
      return out;
    }
  }
  in.close();
  fs::create_directories(file.parent_path(), ec);
  std::ofstream(file, std::ios::binary | std::ios::trunc) << json{{"key", key}}.dump() << '\n';
  // a new file: the ones beside it unused for 30 days (an old MSL's, an old build's) go
  for (const auto& e : fs::directory_iterator(file.parent_path(), ec)) {
    const std::string n = e.path().filename().string();
    if (e.path() != file && n.starts_with("icons-") && n.ends_with(".jsonl") &&
        fs::last_write_time(e.path(), ec) < fs::file_time_type::clock::now() - std::chrono::hours(24 * 30))
      fs::remove(e.path(), ec);
  }
  return out;
}

void add_icon_cache(const fs::path& file, const std::string& cls, const json& icon) {
  if (file.empty()) return;
  const std::string line = json{{"class", cls}, {"icon", icon}}.dump() + "\n";
  std::ofstream(file, std::ios::binary | std::ios::app).write(line.data(), static_cast<std::streamsize>(line.size()));
}

}  // namespace articula

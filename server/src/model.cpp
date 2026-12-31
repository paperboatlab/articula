// Ops on the open model: load it, check it, its messages, its icon and diagram, a graphic added, generate a station;
// the MSL icon cache.

#include "ops.hpp"
#include "rig.hpp"
#include "state.hpp"

#include <array>
#include <deque>

#include "common.hpp"
#include "articula/allow.hpp"
#include "articula/draw.hpp"
#include "articula/guard.hpp"
#include "articula/splice.hpp"
#include "articula/write.hpp"

namespace articula {

// --- Studio's own ops ---

std::string text_of(const std::string& omc_answer) { return parse_value(omc_answer).atom; }

namespace {

bool is_msl(const std::string& model) { return model == "Modelica" || model.starts_with("Modelica."); }

}  // namespace

// A user model, never the library: Studio edits only the user's file.
std::string user_model(const json& in) {
  std::string model = in.value("model", "");
  if (parts_of(model).empty() || model.starts_with('.') || is_msl(model))  // `.Modelica.X` is the library's too
    throw say("articula.msg.bad-request", {{"why", "not a model Articula may edit: " + model}});
  return model;
}

// A page's edit or save of a class names the file the page read it from (`from`). omc holds one class of a name, and
// another window may have loaded another file's since: then nothing is done, rather than written into that file.
void refuse_other_file(Omc& omc, const json& in) {
  const std::string model = user_model(in), from = in.value("from", "");
  if (!class_is_from(omc, model, from)) throw say("articula.msg.other-file", {{"model", model}, {"file", from}});
}

void load_own_file(Omc& omc, const json& in) {
  const fs::path from = in.value("from", "");
  std::error_code ec;
  if (class_is_from(omc, user_model(in), from) || !fs::is_regular_file(from, ec)) return;
  load_class_file(omc, from);
  omc.errors();  // what omc says of it is no answer to this request
  omc.clear_messages();
}

bool class_is_from(Omc& omc, const std::string& model, const fs::path& file) {
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  std::error_code ec;
  return !source.empty() && fs::weakly_canonical(source, ec) == fs::weakly_canonical(file, ec);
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
  load_named(omc);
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
  // What omc says is read by a second call: no other request's call, or its reading, comes between the two, and nothing
  // that an earlier one left unread is taken for this one's.
  const auto turn = omc.alone();
  omc.errors();
  const std::string reply = text_of(omc.call("checkModel(" + model + ")"));
  const auto [equations, unknowns] = balance_of(reply);
  return {
      {"reply", reply}, {"equations", equations}, {"unknowns", unknowns}, {"messages", messages_json(omc.messages())}};
}

json op_instantiate_model(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  const auto turn = omc.alone();  // what omc says of this one, and nothing else (op_check_model)
  omc.errors();
  const std::string text = text_of(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2)));
  return {{"model", model}, {"text", text}, {"messages", messages_json(omc.messages())}};
}

// The Text view's check on a pause (gap 09): the text parsed, never loaded (parseString), and what omc said about it,
// by line. `file` names it in omc's words (the model's .mo), so a message points at the right place.
json op_parse_text(Omc& omc, const json& in) {
  if (!in.contains("text") || !in["text"].is_string())
    throw say("articula.msg.bad-request", {{"why", "parse_text needs the text"}});
  const auto turn = omc.alone();  // what omc says of this one, and nothing else (op_check_model)
  omc.errors();
  omc.call("parseString(" + quote(in["text"].get<std::string>()) + ", " + quote(in.value("file", "<text>")) + ")");
  return {{"messages", messages_json(omc.messages())}};
}

json op_icon(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (parts_of(cls).empty()) throw say("articula.msg.bad-request", {{"why", "icon needs a class name"}});
  static std::mutex cache_mutex;
  static std::map<std::string, json> cache;  // this MSL's classes: they never change under Studio
  static fs::path disk;                      // the file `cache` was read from, and is kept in (#97)
  static unsigned seen = ~0u;                // the workspaces opened when `cache` was chosen
  if (is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    if (seen == server_state().workspace.opened)
      if (const auto it = cache.find(cls); it != cache.end()) return it->second;
  } else if (std::optional<json> unread = unread_icon(omc, cls)) {
    return *std::move(unread);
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
  if (cls.starts_with("PaperboatHardware.")) {  // a board's part is drawn from its picture
    const BoardLibrary boards = installed_boards();
    if (boards.pictures.contains(cls)) out["picture"] = boards.pictures.at(cls);
    if (boards.kinds.contains(cls)) out["kinds"] = boards.kinds.at(cls);  // its card lists what a pin can do
    // a new one is called after the board, "uno", not by a letter and a number
    if (const std::string named = text_of(omc.call("getDefaultComponentName(" + cls + ")")); !named.empty())
      out["named"] = named;
  }
  if (!imp.bases.empty() && !is_msl(cls)) out["bases"] = imp.bases;
  // a part that others look for by a name, as those of MultiBody look for a `world`: that name (#643)
  if (text_of(omc.call("getDefaultComponentPrefixes(" + cls + ")")).find("inner") != std::string::npos)
    out["inner"] = text_of(omc.call("getDefaultComponentName(" + cls + ")"));
  if (is_msl(cls)) {
    std::lock_guard lock(cache_mutex);
    cache[cls] = out;
    add_icon_cache(disk, cls, out);
  }
  return out;
}

namespace {

// What omc's function `fn` answers for each of `names`, all in one call; none of them where it doesn't answer for each.
std::vector<std::string> each(Omc& omc, const std::string& fn, const std::vector<std::string>& names) {
  std::string ask;
  for (const auto& name : names) ask += (ask.empty() ? "{" : ", ") + fn + "(" + name + ")";
  std::vector<std::string> out;
  if (!names.empty())
    if (const OmValue got = parse_value(omc.call(ask + "}")); got.items.size() == names.size())
      for (const auto& one : got.items) out.push_back(one.atom);
  return out;
}

// The connectors among `classes` that are in an Interfaces package, are not partial and are no example's: the page places
// those as parts, and keeps the rest of such a package to be opened (#170).
json interface_connectors(Omc& omc, const json& classes) {
  std::vector<std::string> inside, connectors;
  for (const auto& one : classes)
    if (const std::string name = one;
        name.find(".Interfaces.") != std::string::npos && name.find(".Examples.") == std::string::npos)
      inside.push_back(name);
  const std::vector<std::string> restrictions = each(omc, "getClassRestriction", inside);
  for (std::size_t i = 0; i < restrictions.size(); ++i)
    if (restrictions[i].ends_with("connector")) connectors.push_back(inside[i]);
  json out = json::array();
  const std::vector<std::string> partial = each(omc, "isPartial", connectors);
  for (std::size_t i = 0; i < partial.size(); ++i)
    if (partial[i] != "true") out.push_back(connectors[i]);
  return out;
}

}  // namespace

// The classes of a package at every depth, for a search of parts: no packages, and none that a part keeps inside of it. A
// class with others inside may be a part (World has a function, #640): omc says of all of them in one call which are
// packages. `load`: the Modelica Standard Library is read first, where it isn't yet. `connectors`: for that library, those
// of them that are placed from its Interfaces packages.
json op_parts(Omc& omc, const json& in) {
  const std::string pkg = in.value("package", "");
  if (parts_of(pkg).empty()) throw say("articula.msg.bad-request", {{"why", "parts needs a package's name"}});
  if (in.value("load", false)) ensure_library(omc, pkg);
  // the MSL's are kept until another one is loaded: it never changes under Studio
  static std::mutex kept_mutex;
  static std::string kept_of;
  static json kept;
  std::string of;
  if (pkg == "Modelica") {
    of = omc.call("getSourceFile(Modelica)") + omc.call("getVersion(Modelica)");
    std::lock_guard lock(kept_mutex);
    if (of == kept_of) return kept;
  }
  std::vector<std::string> names;
  for (const auto& v : parse_value(omc.call("getClassNames(" + pkg + ", recursive=true)")).items)
    names.push_back(v.atom);
  const auto around = [](const std::string& name) { return name.substr(0, name.rfind('.')); };
  const std::set<std::string> all(names.begin(), names.end());
  std::set<std::string> packages;  // those with classes inside, until omc says which are none
  for (const auto& name : names)
    if (all.contains(around(name))) packages.insert(around(name));
  const std::vector<std::string> inside(packages.begin(), packages.end());
  const std::vector<std::string> is = each(omc, "isPackage", inside);
  for (std::size_t i = 0; i < is.size(); ++i)
    if (is[i] == "false") packages.erase(inside[i]);
  packages.insert(pkg);
  json parts = json::array();
  for (const auto& name : names)
    if (!packages.contains(name) && packages.contains(around(name))) parts.push_back(name);
  json out = {{"names", std::move(parts)}};
  if (pkg == "Modelica") out["connectors"] = interface_connectors(omc, out["names"]);
  if (!of.empty() && !names.empty()) {
    std::lock_guard lock(kept_mutex);
    kept_of = of;
    kept = out;
  }
  return out;
}

namespace {

std::string listing(Omc& omc, const std::string& model) { return text_of(omc.call("list(" + model + ")")); }

// What puts a listing of `model` back in its package
std::string within(const std::string& model) {
  const std::size_t dot = model.rfind('.');
  return dot == std::string::npos ? "" : "within " + model.substr(0, dot) + ";\n";
}

}  // namespace

// The model's own Diagram(graphics), as `icon` gives a class's Icon: layers the page draws under the parts (gap 05).
// `words`: each graphic's, by the place `at` that it has in `art`; left out where they can't be changed one by one.
json op_diagram(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (parts_of(cls).empty()) throw say("articula.msg.bad-request", {{"why", "diagram needs a class name"}});
  json out{{"art", icon_art({parse_value(class_graphics(omc, cls, "Diagram"))}, true)}};
  // their words, for an edit of one: where the text has them one by one, as omc counts them
  if (out["art"].empty()) return out;
  std::vector<std::string> words;
  try {
    words = diagram_words(within(cls) + listing(omc, cls), cls);
  } catch (const Said&) {}
  if (words.size() == out["art"][0]["of"]) out["words"] = words;
  return out;
}

// What the class says of each of its components: its annotation, and the condition of its `if`.
json op_components(Omc& omc, const json& in) {
  const std::string cls = in.value("class", "");
  if (parts_of(cls).empty()) throw say("articula.msg.bad-request", {{"why", "components needs a class name"}});
  json out = json::array();
  for (const Declared& c : declared_in(omc, cls))
    out.push_back({{"name", c.name}, {"condition", c.condition}, {"annotation", c.annotation}});
  return out;
}

namespace {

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

namespace {

// The words of a new graphic on the diagram, `{tool, x, y}`. The page sends a tool and a place; the Modelica is the
// server's.
std::string graphic_of(const json& g) {
  if (!g.contains("x") || !g["x"].is_number() || !g.contains("y") || !g["y"].is_number())
    throw say("articula.msg.bad-request", {{"why", "a graphic needs x and y"}});
  return new_graphic(g.value("tool", ""), g["x"].get<double>(), g["y"].get<double>());
}

// `text` with a graphic on the diagram of its class `model`: a new one, over what it has, or a change of one of them.
std::string graphic_in(const std::string& text, const std::string& model, const json& graphic) {
  return graphic.contains("tool") ? with_graphic(text, model, "Diagram", graphic_of(graphic))
                                  : with_drawing(text, model, graphic);
}

// `text` with the icon of its class `model` as the page drew it, `{was, now, bases, extent, old}`; `gone` gets the words
// of the shapes that have others now.
std::string icon_in(const std::string& text, const std::string& model, const json& icon, json& gone) {
  IconEdit change{.was = icon.at("was"),
                  .now = icon.at("now"),
                  .bases = icon.value("bases", json::array()),
                  .old = icon.value("old", std::vector<std::string>{})};
  if (change.was.at("g").size() > 2000 || change.now.at("g").size() > 2000 || change.old.size() > 200)
    throw say("articula.msg.bad-request", {{"why", "the icon has too many shapes to draw"}});
  const auto side = icon.value("extent", std::array<double, 4>{-100, -100, 100, 100});
  change.extent = {side[0], side[1], side[2], side[3]};
  return with_icon(text, model, change, &gone);
}

// The texts kept_text keeps, the last one last, by their digest
std::mutex kept_mutex;
std::deque<std::pair<std::string, std::string>> kept;

std::string kept_as(const std::string& name) {
  const std::lock_guard lock(kept_mutex);
  const auto one = std::ranges::find(kept, name, &std::pair<std::string, std::string>::first);
  if (one == kept.end()) throw say("articula.msg.draw-refused", {{"why", "that save is too long ago"}});
  return one->second;
}

// `text` with one edit of the page's: its call to omc, what put_back was given, an undo of what was saved, a graphic or
// an icon it drew.
std::string with_call(const std::string& text, const std::string& model, const json& call, json& gone) {
  if (call.is_string()) return drawn(text, model, {call});
  if (call.contains("on")) {
    const auto now = text_with(kept_as(call["on"]), model, call.at("calls"));
    if (!now) throw say("articula.msg.draw-refused", {{"why", "the text before that save doesn't take it"}});
    return carried(text, kept_as(call.at("file")), *now);
  }
  if (call.contains("graphic")) return graphic_in(text, model, call["graphic"]);
  if (call.contains("icon")) return icon_in(text, model, call["icon"], gone);
  if (call.contains("diagram")) {
    const json& edit = call["diagram"];
    std::string out = drawn(text, model, edit.at("exprs").get<std::vector<std::string>>(), {});
    for (const json& graphic : edit.at("graphics")) out = graphic_in(out, model, graphic);
    return out;
  }
  // the class as omc listed it: no text of the file's says that
  if (call.at("parts").empty() && call.at("wires").empty())
    throw say("articula.msg.draw-refused", {{"why", "an undo that the file's text doesn't know"}});
  return put_back(text, within(model) + call.at("was").get<std::string>(), model,
                  call.at("parts").get<std::vector<std::string>>(),
                  call.at("wires").get<std::vector<std::pair<std::string, std::string>>>());
}

}  // namespace

std::string kept_text(std::string text) {
  constexpr std::size_t most = 100, bytes = std::size_t{64} << 20;
  std::string name = allow::sha256(text);
  const std::lock_guard lock(kept_mutex);
  std::erase_if(kept, [&](const auto& one) { return one.first == name; });
  kept.emplace_back(name, std::move(text));
  std::size_t all = 0;
  for (const auto& one : kept) all += one.second.size();
  for (; kept.size() > 2 && (kept.size() > most || all > bytes); kept.pop_front()) all -= kept.front().second.size();
  return name;
}

std::optional<std::string> file_with(const std::string& source, const std::string& model, const json& calls) {
  try {
    return text_with(read_whole(source), model, calls);
  } catch (const Said&) {}  // the file is gone
  return std::nullopt;
}

std::optional<std::string> text_with(std::string text, const std::string& model, const json& calls) {
  if (!calls.is_array()) return std::nullopt;
  json gone = json::array();
  try {
    text = drawn(text, model, {});
    for (const json& call : calls) text = with_call(text, model, call, gone);
    return text;
  } catch (const Said&) {  // it can't be done in the text
  } catch (const json::exception&) {}
  return std::nullopt;
}

namespace {

// The text of the file `source` as omc read it, or as the last save left it, and as the file has it where that isn't
// known
std::string text_read(Omc& omc, const std::string& source) {
  std::string text = omc.edits(source).text;
  return text.empty() ? read_whole(source) : text;
}

// That text with `edits`, each of its class
std::optional<std::string> read_with(Omc& omc, const std::string& source, const std::vector<Omc::Edit>& edits) {
  std::optional<std::string> text;
  try {
    text = text_read(omc, source);
  } catch (const Said&) {}  // the file is gone
  for (const auto& [cls, call] : edits)
    if (text) text = text_with(std::move(*text), cls, json::array({call}));
  return text;
}

// Makes omc's class `cls`, of the file `source`, what `text` says. Answers its listing.
std::string load(Omc& omc, const std::string& cls, const std::string& source, const std::string& text) {
  const auto turn = omc.alone();  // a refusal's reason is read by a second call
  if (omc.call("loadString(" + quote(text) + ", " + quote(source) + ", \"UTF-8\", false)") != "true")
    throw say("articula.msg.draw-failed", {{"omc", omc.errors()}});
  omc.holds_unsaved(source);
  return listing(omc, cls);
}

}  // namespace

bool hold(Omc& omc, const std::string& cls, const std::string& text, const std::optional<std::string>& file) {
  const std::string source = text_of(omc.call("getSourceFile(" + cls + ")"));
  const auto load_text = [&] {
    if (const std::string again = load(omc, cls, source, within(cls) + text); again != text)
      load(omc, cls, source, within(cls) + set_out(text, again));
  };
  if (file) {
    try {
      if (same_but_comments(load(omc, cls, source, alone(as_read(as_utf8(*file)), cls)), text)) return true;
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
// one in modifiers, `x(start = k)`, and in the icon's texts (#592). And a wire's end moved to another port: omc's call
// keeps its Line, which was drawn to the port left. And a wire's corners: omc's call drops its colour.
std::string page_call(Omc& omc, const std::string& expr) {
  const std::string_view call = called(expr);
  const auto in_text = [&](const std::string& model, const std::string& text) -> std::string {
    const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
    std::vector<Omc::Edit> edits = omc.edits(source).made;
    edits.push_back({model, expr});
    hold(omc, model, text.substr(within(model).size()), read_with(omc, source, edits));
    return "true";
  };
  if (call == "setComponentProperties" || call == "renameComponentInClass" || call == "updateConnectionNames" ||
      call == "updateConnection") {
    const std::string model = edited_class(expr);
    return in_text(model, drawn(within(model) + listing(omc, model), model, {expr}));
  }
  if (call == "deleteComponent" || call == "deleteConnection") {
    const std::string model = edited_class(expr);
    std::string text;
    try {
      const std::string was = within(model) + listing(omc, model);
      if (goes_in_text(was, model, expr) || (call == "deleteComponent" && goes_public(was, model)))
        text = drawn(was, model, {expr});
    } catch (const Said&) {}  // text that isn't read here
    return text.empty() ? omc.call(expr) : in_text(model, text);
  }
  const bool move = call == "updateComponent";
  if (!move && call != "getElementAnnotation") return omc.call(expr);
  std::size_t end = 0;
  const std::vector<std::string_view> given = between(expr, expr.find('('), &end);
  std::string part, model;
  if (move && given.size() > 3) part = given[0], model = given[2];
  if (!move && given.size() == 1 && expr.find_first_not_of(" \t\r\n", end) == std::string::npos)
    if (const std::size_t dot = given[0].rfind('.'); dot != std::string_view::npos)
      part = given[0].substr(dot + 1), model = given[0].substr(0, dot);
  const auto dotted = [](char c) { return c == '.' || word_byte(c); };
  const std::string of = model + "." + part;
  if (part.empty() || model.empty() || !std::ranges::all_of(part, word_byte) || !std::ranges::all_of(model, dotted) ||
      parts_of(of).empty())  // `of` is a name in the call below
    return omc.call(expr);
  const std::string answer = omc.call("getElementAnnotation(" + of + ")"), now = text_of(answer);
  if (now.empty()) return move ? omc.call(expr) : answer;  // no component of the class's own: omc says so
  // a part with a place of its own: the class needn't be listed to say it, which Arrange asks of each part it moves
  if (!move && now.find("Placement") != std::string::npos) return answer;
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
// its file hasn't. `own` in the answer: the file's own text with those edits says all of it, and they are what a save
// writes.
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
  const json calls = in.value("calls", json());
  std::vector<Omc::Edit> left;
  if (calls.is_array())
    for (const json& call : calls) left.push_back({model, call});
  const bool own = hold(omc, model, text, calls.is_array() ? read_with(omc, source, left) : std::nullopt);
  if (own) omc.left(source, model, left);
  else omc.made(source, {model, {{"was", was}, {"parts", parts}, {"wires", wires}}});
  return {{"own", own}};
}

namespace {

// An edit that omc has no call for, a graphic or an icon the page drew: made in the file's own text, which omc then
// loads, where that text with `calls`, what the class has that the file hasn't, says what omc holds; else in omc's
// listing. Nothing else in the class changes, nor in its file when it is saved (#433). Answers the words that are gone.
json made_in_text(Omc& omc, const std::string& model, const json& call, const json& calls) {
  const std::string source = text_of(omc.call("getSourceFile(" + model + ")"));
  refuse_in_example(source);
  json gone = json::array();
  const auto file = source.empty() ? std::nullopt : file_with(source, model, calls);
  const std::string now = listing(omc, model);
  if (file && hold(omc, model, now, file)) {
    load(omc, model, source, alone(as_read(as_utf8(with_call(*file, model, call, gone))), model));
  } else {
    const std::string text = with_call(within(model) + now, model, call, gone);
    hold(omc, model, text.substr(within(model).size()), std::nullopt);
  }
  omc.made(source, {model, call});
  return gone;
}

}  // namespace

// T, ▭, ╱ on the canvas (gap 05): `graphic`, a new one on the model's Diagram, over what it has, `{tool, x, y}`; or a
// change of one of them, as with_drawing takes it.
json op_set_graphic(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  try {
    const json& graphic = in.at("graphic");
    if (graphic.contains("tool")) graphic_of(graphic);  // refuse a bad one before asking omc
    made_in_text(omc, model, {{"graphic", graphic}}, in.value("calls", json()));
    return json::object();
  } catch (const json::exception&) {
    throw say("articula.msg.bad-request", {{"why", "set_graphic needs a new graphic, or a change of one"}});
  }
}

// Arrange: the parts it moved, the wires it routed and the model's own drawings, written into the class in one go. A
// call of omc's for each would read and load the class again every time.
json op_set_diagram(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  try {
    made_in_text(omc, model, {{"diagram", in.at("diagram")}}, in.value("calls", json()));
    return json::object();
  } catch (const json::exception&) {
    throw say("articula.msg.bad-request", {{"why", "set_diagram needs a diagram with exprs and graphics"}});
  }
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
    const json graphics = edit.value("graphics", json::array());
    if (exprs.size() + graphics.size() > 1000 ||
        !(edit.contains("exprs") || edit.contains("graphics") || edit.contains("icon")))
      throw say("articula.msg.bad-request", {{"why", "draw needs an edit: exprs, graphics or icon"}});
    const json free = edit.value("free", json::array());
    text = drawn(text, model, exprs.get<std::vector<std::string>>(), free.get<std::vector<std::string>>());
    json gone = json::array();
    for (const json& graphic : graphics) text = graphic_in(text, model, graphic);
    if (edit.contains("icon")) text = icon_in(text, model, edit["icon"], gone);
    return {{"text", text}, {"gone", gone}};
  } catch (const json::exception&) {
    throw say("articula.msg.bad-request", {{"why", "draw needs a text and an edit of it"}});
  }
}

// The icon the page drew (#433): each shape that changed is written in its own place, and what the drawing doesn't say
// stays: comments, flags, a `%name`, colours that are no token's.
json op_set_icon(Omc& omc, const json& in) {
  const std::string model = user_model(in);
  try {
    return {{"gone", made_in_text(omc, model, {{"icon", in.at("icon")}}, in.value("calls", json()))}};
  } catch (const json::exception&) {
    throw say("articula.msg.bad-request", {{"why", "set_icon needs an icon as it was and as it is now"}});
  }
}

json op_generate(Omc& omc, const json& in, const Session& session) {
  GenerateOptions o{.source = in.value("source", ""),
                    .model = in.value("model", ""),
                    .out = in.value("out", ""),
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
  if (!o.model.empty() && parts_of(o.model).empty())
    throw say("articula.msg.bad-request", {{"why", "generate: not a class's name"}});
  if (o.source.empty()) throw say("articula.msg.bad-request", {{"why", "generate needs a source .mo"}});
  if (!o.dry && o.out.empty()) throw say("articula.msg.bad-request", {{"why", "generate needs an out folder"}});
  if (!o.dry) refuse_in_example(o.out);
  const json id = in.value("id", json());
  if (session.push)
    o.progress = [&](std::string_view stage, double fraction) {
      session.push(wire(json{{"op", "progress"}, {"id", id}, {"stage", stage}, {"fraction", fraction}}));
    };
  const GenerateResult r = generate(omc, o);
  json out{{"model", r.model},      {"path", r.path},       {"reason", r.reason},
           {"out", r.out.string()}, {"notices", r.notices}, {"left_out", r.left_out}};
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
  throw say("articula.msg.bad-request", {{"why", "a graphic is a text, a rect or a line"}});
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

// A rig: a board's pins wired to a model. The library of boards (rig.hpp). A board is made from the file that Simplicial
// reads, `targets/<name>.toml` of an installed toolkit (Simplicial's docs/technical/boards.md says that Articula reads it).

#include "rig.hpp"

#include <algorithm>
#include <charconv>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <functional>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string_view>
#include <system_error>

#include <nlohmann/json.hpp>
#include <toml++/toml.hpp>

#include "articula/generate.hpp"
#include "articula/omc.hpp"
#include "boards_library.hpp"  // written by the build from server/modelica
#include "ops.hpp"

namespace articula {

namespace {

// What a class or a component may be called in Modelica
bool modelica_name(std::string_view s) {
  static const std::set<std::string_view> words = {
      "algorithm", "and",        "annotation",    "block",        "break",     "class",
      "connect",   "connector",  "constant",      "der",          "discrete",  "each",
      "else",      "elseif",     "elsewhen",      "encapsulated", "end",       "extends",
      "external",  "false",      "final",         "flow",         "for",       "function",
      "if",        "import",     "impure",        "in",           "initial",   "inner",
      "input",     "loop",       "model",         "not",          "operator",  "or",
      "outer",     "output",     "package",       "parameter",    "partial",   "public",
      "pure",      "record",     "return",        "stream",       "then",      "time",
      "true",      "type",       "when",          "while",        "within",    "enumeration",
      "equation",  "expandable", "constrainedby", "protected",    "redeclare", "replaceable",
      "Real",      "Integer",    "Boolean",       "String"};
  const auto letter = [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; };
  return !s.empty() && letter(s.front()) &&
         std::ranges::all_of(s, [&](char c) { return letter(c) || (c >= '0' && c <= '9'); }) && !words.contains(s);
}

bool latin(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
bool digit(char c) { return c >= '0' && c <= '9'; }

// A board's class, after its name: its words with a capital, every other sign dropped ("Arduino Uno R3" →
// ArduinoUnoR3). Not after the package that brings it: a model keeps this name.
std::string class_of(std::string_view title) {
  std::string out;
  bool word = false;  // inside one
  for (const char c : title) {
    if (latin(c) || digit(c)) out += !word && c >= 'a' && c <= 'z' ? static_cast<char>(c - 'a' + 'A') : c;
    word = latin(c) || digit(c);
  }
  return out;
}

// What a new part of a board is called in a diagram: the first word of its short name, "Uno R3" → uno. "" where that
// can't be a component's name.
std::string part_name(std::string_view title) {
  std::string out;
  for (const char c : title) {
    if (latin(c) || digit(c)) out += c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c;
    else if (!out.empty()) break;
  }
  return modelica_name(out) ? out : "";
}

std::string number(double v) {
  char buffer[32];
  return std::string(buffer, std::to_chars(buffer, buffer + sizeof buffer, v).ptr);
}

struct At {
  double x = 0, y = 0;
};

std::string placed(At at) {
  const auto n = [](double v) { return std::to_string(std::lround(v)); };
  return " annotation(Placement(transformation(extent = {{" + n(at.x - 3) + ", " + n(at.y - 3) + "}, {" + n(at.x + 3) +
         ", " + n(at.y + 3) + "}})));\n";
}

struct Board {
  std::string model;  // its part, or "" with why it has none
  std::string why;
  nlohmann::json picture;  // as the diagram draws it, or null: then the part is a plain plate
  nlohmann::json kinds;    // by a pin: what it can do
};

// Whether a board prints `text` at its supply of `volts`: 5V, 3.3V or 3V3.
bool prints_supply(const std::string& text, double volts) {
  std::string v = number(volts);
  if (text == v + "V") return true;
  std::ranges::replace(v, '.', 'V');
  return v.find('V') != std::string::npos && text == v;
}

// Whether `v` is `n` numbers.
bool numbers(const nlohmann::json& v, std::size_t n) {
  return v.is_array() && v.size() == n && std::ranges::all_of(v, [](const auto& x) { return x.is_number(); });
}

// A board's [picture] as the diagram draws it, by the kit's Pinout: the file's own, with the supply's pin under its
// connector's name. Null where Pinout could not draw it.
nlohmann::json drawn_picture(const toml::table& picture, const std::string& supply, double volts) {
  std::ostringstream text;
  text << toml::json_formatter{picture};
  nlohmann::json out = nlohmann::json::parse(text.str(), nullptr, /*allow_exceptions=*/false);
  const auto at = [](const nlohmann::json& in, const char* key) {
    return in.is_object() && in.contains(key) ? in.at(key) : nlohmann::json();
  };
  const auto shape = [&](const nlohmann::json& s) {
    return at(s, "look").is_string() && (at(s, "path").is_string() || numbers(at(s, "rect"), 4) ||
                                         (at(s, "text").is_string() && numbers(at(s, "at"), 2)));
  };
  const auto pin = [&](const nlohmann::json& p) {
    return at(p, "pin").is_string() && numbers(at(p, "at"), 2) && (!p.contains("text") || p.at("text").is_string());
  };
  const nlohmann::json shapes = at(out, "shapes"), pins = at(out, "pins");
  if (!numbers(at(out, "size"), 2) || !shapes.is_array() || !std::ranges::all_of(shapes, shape) || !pins.is_array() ||
      !std::ranges::all_of(pins, pin) || (out.contains("light") && !numbers(out.at("light"), 2)))
    return nullptr;
  for (nlohmann::json& p : out.at("pins"))
    if (prints_supply(p.value("text", p.value("pin", "")), volts)) {
      if (!p.contains("text")) p["text"] = p.at("pin");
      p["pin"] = supply;
    }
  return out;
}

Board board_of(const toml::table& file, const std::string& cls, const std::string& title) {
  const auto volts = file["volts"].value<double>(), amps = file["amps"].value<double>();
  const auto bits = file["bits"].value_exact<std::int64_t>();
  if (!volts || !bits || !amps || !(*volts > 0 && *bits > 0 && *amps > 0))
    return {.why = "its board file gives no volts, bits and amps"};

  const std::string supply = "V" + [&] {
    std::string v = number(*volts);
    std::ranges::replace(v, '.', '_');
    return v;
  }();
  std::vector<std::string> pins, digital;
  std::set<std::string> analog, pwm;
  std::set<std::string> names = {"volts", "bits", "amps", "supply", "GND", supply};
  std::set<std::string> listed;
  for (const std::string_view list : {"digital", "analog", "pwm", "interrupt"})
    if (const toml::array* of = file["pins"][list].as_array())
      for (const toml::node& item : *of) {
        const auto pin = item.value_exact<std::string>();
        if (pin && list == "analog") analog.insert(*pin);
        if (pin && list == "pwm") pwm.insert(*pin);
        if (!pin || !listed.insert(*pin).second) continue;
        // the part has a connector of the pin's name and the pin's model, "pin" and its name
        if (!modelica_name(*pin) || !names.insert(*pin).second || !names.insert("pin" + *pin).second)
          return {.why = "a model can't have a pin called \"" + *pin + "\""};
        pins.push_back(*pin);
        if (list == "digital") digital.push_back(*pin);
      }
  if (pins.empty()) return {.why = "its board file names no pins"};

  // Where each connector is: as in the board's picture, its longer side 200 wide. Without one, the digital pins go
  // along the top, the others along the bottom.
  double width = 200, height = 120;
  std::map<std::string, At> at;
  const toml::array* size = file["picture"]["size"].as_array();
  const auto w = size && size->size() == 2 ? (*size)[0].value<double>() : std::nullopt;
  const auto h = size && size->size() == 2 ? (*size)[1].value<double>() : std::nullopt;
  if (w && h && *w > 0 && *h > 0) {
    const double scale = 200 / std::max(*w, *h);
    width = *w * scale, height = *h * scale;
    if (const toml::array* places = file["picture"]["pins"].as_array())
      for (const toml::node& item : *places) {
        const toml::table* place = item.as_table();
        if (!place) continue;
        const auto pin = (*place)["pin"].value_exact<std::string>();
        const toml::array* xy = (*place)["at"].as_array();
        if (!pin || !xy || xy->size() != 2) continue;
        const auto x = (*xy)[0].value<double>(), y = (*xy)[1].value<double>();
        if (!x || !y) continue;
        const At here{(*x - *w / 2) * scale, (*h / 2 - *y) * scale};
        at.emplace(*pin, here);  // a name's first place
        if (prints_supply((*place)["text"].value_or(*pin), *volts)) at.emplace(supply, here);
      }
  }
  // the picture is drawn only where every connector has a pin to sit on
  nlohmann::json picture;
  if (std::ranges::all_of(pins, [&](const std::string& p) { return at.contains(p); }) && at.contains("GND") &&
      at.contains(supply))
    if (const toml::table* of = file["picture"].as_table()) picture = drawn_picture(*of, supply, *volts);
  const auto row = [&](const std::vector<std::string>& of, double y) {
    for (std::size_t i = 0; i < of.size(); ++i)
      at.emplace(of[i], At{-width / 2 + width * (static_cast<double>(i) + 0.5) / static_cast<double>(of.size()), y});
  };
  std::vector<std::string> others;
  std::ranges::copy_if(pins, std::back_inserter(others),
                       [&](const std::string& p) { return std::ranges::find(digital, p) == digital.end(); });
  row(digital, height / 2 - 4);
  row(others, -height / 2 + 4);
  at.emplace("GND", At{-width / 2 + 4, 0});
  at.emplace(supply, At{-width / 2 + 4, 16});

  // what each pin can do, by the file's lists, as a program for the board is held to them
  nlohmann::json kinds = nlohmann::json::object();
  for (const std::string& pin : pins) {
    nlohmann::json can = nlohmann::json::array();
    if (analog.contains(pin)) can.push_back("analog_in");
    if (pwm.contains(pin)) can.push_back("pwm_out");
    if (std::ranges::find(digital, pin) != digital.end())
      for (const char* kind : {"digital_out", "digital_in", "pullup_in"}) can.push_back(kind);
    if (!can.empty()) kinds[pin] = std::move(can);
  }

  std::string out = "  model " + cls + " " + quote(title) + "\n";
  out += "    final parameter Modelica.Units.SI.Voltage volts = " + number(*volts) + " \"Of a pin that is on\";\n";
  out += "    final parameter Integer bits = " + std::to_string(*bits) + " \"Of an analog reading\";\n";
  out += "    final parameter Modelica.Units.SI.Current amps = " + number(*amps) + " \"That a pin can give\";\n";
  const std::string positive = "    Modelica.Electrical.Analog.Interfaces.PositivePin ";
  for (const std::string& pin : pins) out += positive + pin + placed(at.at(pin));
  out += "    Modelica.Electrical.Analog.Interfaces.NegativePin GND" + placed(at.at("GND"));
  out += positive + supply + " \"The board's supply\"" + placed(at.at(supply));
  // a PWM pin switches as often as the board file's pwm_hz says; without it, it gives the mean
  const auto switching = [&](const std::string& pin) {
    const auto hz = file["pwm_hz"][pin].value<double>();
    return hz && *hz > 0 ? ", hz = " + number(*hz) : std::string();
  };
  // what a pin does where the model doesn't say: an analog pin reads, a PWM pin drives, another reads a level
  for (const std::string& pin : pins)
    out += "    Pin pin" + pin + "(volts = volts, amps = amps, kind = Kind." +
           (analog.contains(pin) ? "analog_in"
            : pwm.contains(pin)  ? "pwm_out"
                                 : "digital_in") +
           switching(pin) + ");\n";
  out += "  protected\n    Modelica.Electrical.Analog.Sources.ConstantVoltage supply(V = volts);\n  equation\n";
  for (const std::string& pin : pins)
    out += "    connect(pin" + pin + ".p, " + pin + ");\n    connect(pin" + pin + ".n, GND);\n";
  out += "    connect(supply.p, " + supply + ");\n    connect(supply.n, GND);\n";
  const std::string x = std::to_string(std::lround(width / 2)), y = std::to_string(std::lround(height / 2));
  const std::string called = file["short"].value_or(title), named = part_name(called);
  out += "    annotation(" + (named.empty() ? "" : "defaultComponentName = " + quote(named) + ", ") +
         "Icon(graphics = {Rectangle(extent = {{-" + x + ", " + y + "}, {" + x + ", -" + y +
         "}}), Text(extent = {{-60, 12}, {60, -12}}, textString = " + quote(called) + ")}));\n";
  out += "  end " + cls + ";\n";
  return {.model = std::move(out), .picture = std::move(picture), .kinds = std::move(kinds)};
}

// What a component is in a rig.
enum class Part { other, board, driver, encoder, servo, sensor };

// The elements of a class in getModelInstance's JSON.
const nlohmann::json& elements(const nlohmann::json& cls) {
  static const nlohmann::json none = nlohmann::json::array();
  const auto at = cls.find("elements");
  return at == cls.end() || !at->is_array() ? none : *at;
}

// The class that an `extends` of them takes, or nothing.
const nlohmann::json* base_of(const nlohmann::json& element) {
  if (element.value("$kind", "") != "extends") return nullptr;
  const auto base = element.find("baseClass");
  return base != element.end() && base->is_object() ? &*base : nullptr;
}

// By the class's name, or else a base's: somebody's own servo that extends Articula's is one.
Part part_of(const nlohmann::json& cls) {
  const std::string name = cls.value("name", "");
  if (name == "PaperboatHardware.Parts.Driver") return Part::driver;
  if (name == "PaperboatHardware.Parts.Encoder") return Part::encoder;
  if (name == "PaperboatHardware.Parts.Servo") return Part::servo;
  if (name == "PaperboatHardware.Parts.DistanceSensor") return Part::sensor;
  if (name.starts_with("PaperboatHardware.") && !name.starts_with("PaperboatHardware.Parts.") &&
      name != "PaperboatHardware.Pin")
    return Part::board;
  for (const nlohmann::json& e : elements(cls))
    if (const nlohmann::json* base = base_of(e))
      if (const Part part = part_of(*base); part != Part::other) return part;
  return Part::other;
}

// Whether the modifiers of an element give a driver's `logic`.
bool gives_logic(const nlohmann::json& element) {
  const auto given = element.find("modifiers");
  return given != element.end() && given->is_object() && given->contains("logic");
}

struct Parts {
  std::vector<std::pair<std::string, Part>> found;  // the rig's parts, in the model's order
  std::set<std::string> names;                      // of every component of the model
  std::set<std::string> logic;                      // drivers whose logic the model gives
};

void find_parts(const nlohmann::json& cls, const std::string& within, Parts& out) {
  for (const nlohmann::json& e : elements(cls)) {
    if (const nlohmann::json* base = base_of(e)) {
      if (const auto given = e.find("modifiers"); given != e.end() && given->is_object())
        for (const auto& [component, its] : given->items())
          if (its.is_object() && its.contains("logic")) out.logic.insert(within + component);
      find_parts(*base, within, out);
      continue;
    }
    if (e.value("$kind", "") != "component") continue;
    const std::string name = within + e.value("name", "");
    if (within.empty()) out.names.insert(name);
    const auto type = e.find("type");
    if (type == e.end() || !type->is_object()) continue;
    const Part part = part_of(*type);
    if (part == Part::other) {
      find_parts(*type, name + ".", out);
      continue;
    }
    if (!within.empty())
      throw GenerateError(name + " is inside " + within.substr(0, within.size() - 1) +
                          ": put a station's board, and what is wired to its pins, into the model itself");
    if (part == Part::driver &&
        (gives_logic(e) || std::ranges::any_of(elements(*type), [](const auto& of) { return gives_logic(of); })))
      out.logic.insert(name);
    out.found.emplace_back(name, part);
  }
}

// The pins of the board `board`, in its order, as the flat model declares them: `  Real uno.pinD2.drive …`.
std::vector<std::string> pins_of(std::string_view flat, const std::string& board) {
  std::vector<std::string> out;
  const std::string lead = "\n  Real " + board + ".pin";
  for (std::size_t at = flat.find(lead); at != std::string_view::npos; at = flat.find(lead, at + 1)) {
    const std::size_t from = at + lead.size(), to = flat.find('.', from);
    if (to != std::string_view::npos && flat.substr(to).starts_with(".drive"))
      out.emplace_back(flat.substr(from, to - from));
  }
  return out;
}

// What the flat model says `pin` of `board` does, by `parameter enumeration(…) uno.pinD3.kind = …Kind.pwm_out "…"`. A
// station's port says it, so it is one of Kind's own, not a value that is worked out.
std::string kind_of(std::string_view flat, const std::string& board, const std::string& pin) {
  const std::string lead = " " + board + ".pin" + pin + ".kind = PaperboatHardware.Kind.";
  const std::size_t at = flat.find(lead);
  if (at == std::string_view::npos)
    throw GenerateError("pin " + pin + " of " + board + ": set its kind to one of PaperboatHardware.Kind's own");
  const std::size_t from = at + lead.size();
  return std::string(flat.substr(from, flat.find_first_of(" ;", from) - from));
}

// Whether the flat model has a pin switch: `  final parameter Real uno.pinD3.hz(…) = 490.196 "…"`, 0 where none does.
bool pin_switches(std::string_view flat, const std::string& pin) {
  const std::size_t at = flat.find("parameter Real " + pin + ".hz(");
  if (at == std::string_view::npos) return false;
  const std::string_view line = flat.substr(at, flat.find('\n', at) - at);
  return line.find(") = 0.0 ") == std::string_view::npos;
}

// The text that the flat model gives the String parameter `name`: `  parameter String encoder.a = "D2" …`.
std::optional<std::string> text_of_parameter(std::string_view flat, const std::string& name) {
  const std::string lead = "String " + name + " = \"";
  const std::size_t at = flat.find(lead);
  if (at == std::string_view::npos) return std::nullopt;
  const std::size_t from = at + lead.size(), to = flat.find('"', from);
  return std::string(flat.substr(from, to - from));
}

// The entries of `folder` that `keep` takes, by name.
std::vector<fs::path> entries(const fs::path& folder, const std::function<bool(const fs::path&)>& keep) {
  std::vector<fs::path> out;
  std::error_code ec;
  for (fs::directory_iterator it(folder, ec), end; !ec && it != end; it.increment(ec))
    if (keep(it->path())) out.push_back(it->path());
  std::ranges::sort(out);
  return out;
}

}  // namespace

BoardLibrary board_library(const fs::path& toolkits) {
  BoardLibrary out;
  std::string models;
  std::map<std::string, std::string> taken;  // a part's class → the board that has it
  // as Simplicial takes them: a toolkit whose install is done
  const auto installed = [](const fs::path& dir) {
    std::error_code ec;
    return fs::is_regular_file(dir / "toolkit.toml", ec) && !fs::exists(dir / ".installing", ec);
  };
  for (const fs::path& toolkit : entries(toolkits, installed))
    for (const fs::path& file :
         entries(toolkit / "targets", [](const fs::path& f) { return f.extension() == ".toml"; })) {
      const std::string id = toolkit.filename().string() + "/" + file.stem().string();
      std::ifstream in(file, std::ios::binary);
      const std::string text{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
      toml::table board;
      try {
        board = toml::parse(text);
      } catch (const toml::parse_error&) {
        out.notes.push_back("No part for the board " + id + ": its board file is not valid TOML");
        continue;
      }
      const std::string title = board["name"].value_or(id);
      const std::string cls = class_of(title);
      const auto first = taken.find(cls);  // of two boards of one name, the first package's has the part
      const Board made = !modelica_name(cls) ? Board{.why = "no class can be named after it"}
                         : cls == "Parts" || cls == "Pin" || cls == "Kind"
                             ? Board{.why = "a board can't be called " + cls}
                         : first != taken.end() ? Board{.why = first->second + " has the part " + cls + " already"}
                                                : board_of(board, cls, title);
      if (made.model.empty()) {
        out.notes.push_back("No part for " + title + " (" + id + "): " + made.why);
        continue;
      }
      taken.emplace(cls, id);
      if (!made.picture.is_null()) out.pictures.emplace("PaperboatHardware." + cls, made.picture);
      out.kinds.emplace("PaperboatHardware." + cls, made.kinds);
      models += made.model;
    }
  if (!models.empty()) {
    std::string package(kBoardsPackage);  // the boards go into the library's own file, before what it hides
    package.insert(package.find("\nprotected\n") + 1, models);
    out.files.emplace_back("package.mo", std::move(package));
    out.files.emplace_back("Parts.mo", std::string(kBoardsParts));
  }
  return out;
}

BoardLibrary installed_boards() { return board_library(paperboat_home() / "toolkits"); }

std::string Rig::text(const std::string& name, const std::string& base) const {
  return "model " + name + "\n  extends " + base + (modifiers.empty() ? "" : "(" + modifiers + ")") + ";\n" +
         declarations + (equations.empty() ? "" : "equation\n" + equations) + "end " + name + ";\n";
}

Rig rig_of(Omc& omc, const std::string& model) {
  // without a board's library there is no board: nothing to ask of a model
  const OmValue classes = parse_value(omc.call("getClassNames()"));
  if (std::ranges::none_of(classes.items, [](const OmValue& c) { return c.atom == "PaperboatHardware"; })) return {};
  const auto instance = nlohmann::json::parse(parse_value(omc.call("getModelInstance(" + model + ")")).atom, nullptr,
                                              /*allow_exceptions=*/false);
  if (!instance.is_object()) throw GenerateError("omc can't say what " + model + " is made of: " + omc.errors());
  Parts parts;
  find_parts(instance, "", parts);
  std::vector<std::string> boards;
  for (const auto& [name, part] : parts.found)
    if (part == Part::board) boards.push_back(name);
  Rig rig;
  if (boards.empty()) return rig;
  if (boards.size() > 1)
    throw GenerateError("the model has two boards, " + boards[0] + " and " + boards[1] +
                        ": a station runs one. Take one out.");
  const std::string& board = boards.front();
  const std::string flat =
      "\n" + parse_value(omc.call("instantiateModel(" + model + ")", std::chrono::minutes(2))).atom + "\n";
  const std::vector<std::string> pins = pins_of(flat, board);
  if (pins.empty()) return rig;  // a board that a condition takes out
  rig.board = true;

  // What the parts' cards say of the pins: the port that a pin gets, and what part named it
  struct Card {
    std::string part, unit, value;  // value: the variable it gives; "" for an input, which the part takes
  };
  std::map<std::string, Card> cards;  // by the pin whose name the port has
  std::map<std::string, std::string> used;
  std::map<std::string, std::vector<std::string>> modified;  // by component
  for (const auto& [name, part] : parts.found) {
    const auto pin_at = [&](const char* setting) -> std::optional<std::string> {
      const std::string at = name + "." + setting;
      if (flat.find("String " + at + " ") == std::string::npos) return std::nullopt;  // a part a condition takes out
      const auto pin = text_of_parameter(flat, at);
      if (!pin) throw GenerateError(name + ": give " + setting + " as a pin's name in quotes, as \"D2\"");
      if (std::ranges::find(pins, *pin) == pins.end())
        throw GenerateError(name + " names the pin \"" + *pin + "\", which " + board + " doesn't have");
      if (const auto [it, fresh] = used.emplace(*pin, name); !fresh)
        throw GenerateError("pin " + *pin + " is set in " + (it->second == name ? "" : it->second + " and in ") + name +
                            (it->second == name ? " twice" : "") + ": a pin does one thing");
      return pin;
    };
    if (part == Part::encoder) {
      const auto a = pin_at("a"), b = pin_at("b");
      if (a && b) cards.emplace(*a, Card{name, "rad/s", name + ".speed"});
    } else if (part == Part::sensor) {
      const auto trigger = pin_at("trigger"), echo = pin_at("echo");
      if (trigger && echo) cards.emplace(*trigger, Card{name, "m", name + ".distance"});
    } else if (part == Part::servo) {
      if (const auto pin = pin_at("pin")) {
        cards.emplace(*pin, Card{name, "deg", ""});
        modified[name].push_back("angle = " + *pin);
      }
    } else if (part == Part::driver && !parts.logic.contains(name)) {
      modified[name].push_back("logic = " + board + ".volts");  // full at what the board's pins give
    }
  }

  const auto port = [&](const std::string& variable, const std::string& pin) {
    if (parts.names.contains(variable))
      throw GenerateError("the model has " + variable + " already, and a station names a port after pin " + pin +
                          ": rename it");
    rig.variables.push_back(variable);
  };
  const auto input = [&](const std::string& pin, const std::string& unit, int start) {
    port(pin, pin);
    rig.declarations += "  input Real " + pin + (unit.empty() ? "(" : "(unit = \"" + unit + "\", ") +
                        "start = " + std::to_string(start) + ");\n";
    rig.inputs.insert(pin);
    if (!unit.empty()) rig.units.emplace(pin, unit);
  };
  const auto output = [&](const std::string& pin, const std::string& unit, const std::string& value) {
    port(pin, pin);
    rig.declarations += "  output Real " + pin + (unit.empty() ? "" : "(unit = \"" + unit + "\")") + ";\n";
    rig.equations += "  " + pin + " = " + value + ";\n";
  };
  for (const std::string& pin : pins) {
    // omc says of a pin that nothing is wired to that no current flows into it
    const bool wired = flat.find("\n  " + board + "." + pin + ".i = 0.0;") == std::string::npos;
    if (wired && used.contains(pin))
      throw GenerateError("pin " + pin + " is wired and also set in " + used.at(pin) + ": use it one way");
    std::string drive, kind;
    if (wired) {
      // one port, the way the pin goes: what the flow drives it with, or what the board reads there
      kind = kind_of(flat, board, pin);
      if (kind == "pwm_out" || kind == "digital_out") {
        input(pin, "", 0);  // low while nothing drives it
        drive =
            kind == "pwm_out" ? "noEvent(max(0.0, " + pin + "))" : "noEvent(if " + pin + " > 0.5 then 1.0 else 0.0)";
      } else {
        if (kind == "pullup_in") drive = "-2";
        const std::string voltage = board + "." + pin + ".v - " + board + ".GND.v", volts = board + ".volts",
                          steps = "2^" + board + ".bits";
        output(pin, "",
               kind == "analog_in" ? "noEvent(min(floor(max(0.0, " + voltage + ")/" + volts + "*" + steps + "), " +
                                         steps + " - 1)/(" + steps + " - 1))"
                                   : "noEvent(if " + voltage + " > " + volts + "/2 then 1.0 else 0.0)");
      }
      rig.pins.emplace(pin, kind);
    } else if (const auto card = cards.find(pin); card != cards.end()) {
      if (card->second.value.empty()) {
        input(pin, card->second.unit, -1);
        rig.open.insert(pin);
      } else {
        output(pin, card->second.unit, card->second.value);
      }
    }
    std::string set = drive.empty() ? "" : "drive = " + drive;
    // only a PWM output switches: each other pin would keep a period for nobody
    if (kind != "pwm_out" && pin_switches(flat, board + ".pin" + pin))
      set += (set.empty() ? "" : ", ") + std::string("hz = 0");
    if (!set.empty()) modified[board].push_back("pin" + pin + "(" + set + ")");
  }
  std::ranges::stable_partition(rig.variables, [&](const std::string& v) { return rig.pins.contains(v); });
  for (const auto& [component, its] : modified) {
    std::string all;
    for (const std::string& one : its) all += (all.empty() ? "" : ", ") + one;
    rig.modifiers += (rig.modifiers.empty() ? "" : ", ") + component + "(" + all + ")";
  }
  return rig;
}

RigClass::RigClass(Omc& omc, const Rig& rig, const std::string& model)
    : omc_(omc), rig_(rig), name_(model.substr(model.rfind('.') + 1) + "__articula_rig") {}

std::string RigClass::around(const std::string& base) {
  if (!rig_.board) return base;
  if (made_) omc_.call("deleteClass(" + name_ + ")");
  if (omc_.call("loadString(" + quote(rig_.text(name_, base)) + ")") != "true")
    throw GenerateError("omc can't wire the board's ports to the model: " + omc_.errors());
  made_ = true;
  return name_;
}

// Never throws: it runs while an export that omc stopped unwinds (as Unfolded's in generate.cpp).
RigClass::~RigClass() {
  if (!made_) return;
  { const Omc::Undo made(omc_, "deleteClass(" + name_ + ")"); }
  try {
    omc_.errors();
  } catch (const std::exception&) {}
}

std::string with_board_hint(std::string said) {
  if (said.find("PaperboatHardware.") != std::string::npos && said.find("not found") != std::string::npos)
    said +=
        "\nA board comes with its toolkit: install the package that has it. Its board file gives volts, bits and amps.";
  return said;
}

}  // namespace articula

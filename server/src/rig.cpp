// A rig: a board's pins wired to a model. The library of boards (rig.hpp). A board is made from the file that Simplicial
// reads, `targets/<name>.toml` of an installed toolkit (Simplicial's docs/technical/boards.md says that Articula reads it).

#include "rig.hpp"

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string_view>
#include <system_error>

#include <toml++/toml.hpp>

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
      "equation",  "expandable", "constrainedby", "protected",    "redeclare", "replaceable"};
  const auto letter = [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; };
  return !s.empty() && letter(s.front()) &&
         std::ranges::all_of(s, [&](char c) { return letter(c) || (c >= '0' && c <= '9'); }) && !words.contains(s);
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
  std::set<std::string> names = {"volts", "bits", "amps", "supply", "GND", supply};
  std::set<std::string> listed;
  for (const std::string_view list : {"digital", "analog", "pwm", "interrupt"})
    if (const toml::array* of = file["pins"][list].as_array())
      for (const toml::node& item : *of) {
        const auto pin = item.value_exact<std::string>();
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

  std::string out = "  model " + cls + " " + quote(title) + "\n";
  out += "    final parameter Modelica.Units.SI.Voltage volts = " + number(*volts) + " \"Of a pin that is on\";\n";
  out += "    final parameter Integer bits = " + std::to_string(*bits) + " \"Of an analog reading\";\n";
  out += "    final parameter Modelica.Units.SI.Current amps = " + number(*amps) + " \"That a pin can give\";\n";
  const std::string positive = "    Modelica.Electrical.Analog.Interfaces.PositivePin ";
  for (const std::string& pin : pins) out += positive + pin + placed(at.at(pin));
  out += "    Modelica.Electrical.Analog.Interfaces.NegativePin GND" + placed(at.at("GND"));
  out += positive + supply + " \"The board's supply\"" + placed(at.at(supply));
  for (const std::string& pin : pins)
    out += "    PaperboatBoards.Parts.Pin pin" + pin + "(volts = volts, amps = amps);\n";
  out += "  protected\n    Modelica.Electrical.Analog.Sources.ConstantVoltage supply(V = volts);\n  equation\n";
  for (const std::string& pin : pins)
    out += "    connect(pin" + pin + ".p, " + pin + ");\n    connect(pin" + pin + ".n, GND);\n";
  out += "    connect(supply.p, " + supply + ");\n    connect(supply.n, GND);\n";
  const std::string x = std::to_string(std::lround(width / 2)), y = std::to_string(std::lround(height / 2));
  out += "    annotation(Icon(graphics = {Rectangle(extent = {{-" + x + ", " + y + "}, {" + x + ", -" + y +
         "}}), Text(extent = {{-60, 12}, {60, -12}}, textString = " + quote(file["short"].value_or(title)) + ")}));\n";
  out += "  end " + cls + ";\n";
  return {.model = std::move(out), .picture = std::move(picture)};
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
  std::set<std::string> taken = {"Parts"};
  // as Simplicial takes them: a toolkit whose install is done
  const auto installed = [](const fs::path& dir) {
    std::error_code ec;
    return fs::is_regular_file(dir / "toolkit.toml", ec) && !fs::exists(dir / ".installing", ec);
  };
  for (const fs::path& toolkit : entries(toolkits, installed)) {
    std::string package = toolkit.filename().string();
    std::ranges::replace(package, '-', '_');
    if (!modelica_name(package) || !taken.insert(package).second) continue;
    std::string models;
    std::set<std::string> classes;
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
      std::string cls = file.stem().string();
      std::ranges::replace(cls, '-', '_');
      const Board made = !modelica_name(cls) || !classes.insert(cls).second
                             ? Board{.why = "a model can't be called \"" + cls + "\""}
                             : board_of(board, cls, title);
      if (made.model.empty()) out.notes.push_back("No part for " + title + " (" + id + "): " + made.why);
      if (!made.picture.is_null()) out.pictures.emplace("PaperboatBoards." + package + "." + cls, made.picture);
      models += made.model;
    }
    if (models.empty()) continue;
    out.files.emplace_back(package + ".mo", "within PaperboatBoards;\npackage " + package + " \"Boards of " +
                                                toolkit.filename().string() + "\"\n" + models + "end " + package +
                                                ";\n");
  }
  if (!out.files.empty()) {
    out.files.emplace_back("package.mo", std::string(kBoardsPackage));
    out.files.emplace_back("Parts.mo", std::string(kBoardsParts));
  }
  return out;
}

BoardLibrary installed_boards() { return board_library(paperboat_home() / "toolkits"); }

}  // namespace articula

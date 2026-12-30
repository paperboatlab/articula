// An IconDef written into the class's own Icon(graphics) (articula/0 `set_icon`), the inverse of quantise_icon in
// icon.cpp. Every token becomes one fixed Modelica value, chosen so the importer reads it back as the same token (the
// icon goldens round-trip); what the person didn't change stays as the class has it, and a base's shape stays the base's.

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <functional>
#include <initializer_list>
#include <numbers>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "articula/draw.hpp"
#include "articula/import.hpp"
#include "articula/said.hpp"
#include "articula/splice.hpp"

namespace articula {
namespace {

using nlohmann::json;

std::string num(double v) {
  if (std::abs(v - std::round(v)) < 1e-9) return std::to_string(static_cast<long long>(std::llround(v)));
  std::string s = std::to_string(v);
  while (s.back() == '0') s.pop_back();
  return s;
}

// The Modelica value for one of the style tokens; throws on an unknown token.
std::string pick(const json& prim, const char* key, std::initializer_list<std::pair<const char*, const char*>> table,
                 const char* fallback) {
  const std::string token = prim.value(key, std::string(fallback));
  for (const auto& [name, value] : table)
    if (token == name) return value;
  throw OmcError(std::string("icon: unknown ") + key + " \"" + token + "\"");
}

struct Frame {
  double x1, y1, w, h;  // Modelica extent
  std::string x(double u) const { return num(x1 + u / 100.0 * w); }
  std::string y(double u) const { return num(y1 + h - u / 100.0 * h); }  // icon y runs down
  std::string pt(const json& p) const { return "{" + x(p.at(0).get<double>()) + ", " + y(p.at(1).get<double>()) + "}"; }
  std::string box(const json& g) const {
    const double ux = g.at("x"), uy = g.at("y"), uw = g.at("w"), uh = g.at("h");
    return "extent={" + pt({ux, uy + uh}) + ", " + pt({ux + uw, uy}) + "}";
  }
};

std::string color(const std::string& stroke) {
  if (stroke == "ink") return "{0, 0, 0}";
  if (stroke == "muted") return "{160, 160, 160}";
  if (stroke == "signal") return "{0, 0, 0}";  // live-state colour never goes into a model
  if (stroke == "electrical") return "{37, 99, 235}";
  if (stroke == "translational") return "{21, 128, 61}";
  if (stroke == "thermal") return "{185, 28, 28}";
  if (stroke == "fluid") return "{2, 132, 199}";
  if (stroke == "magnetic") return "{194, 65, 12}";
  if (stroke == "rotational") return "{107, 114, 128}";
  throw OmcError("icon: unknown stroke \"" + stroke + "\"");
}

// A graphic as two are compared: as the page sends one nobody touched. It may name a default token, makes a flat shape
// 5 wide or high, and rounds an arc's angles (sanitizePrim in src/icon/look.ts).
json plain(json g) {
  for (const char* key : {"written", "from"}) g.erase(key);
  for (const auto& [key, token] : std::initializer_list<std::pair<const char*, const char*>>{
           {"stroke", "ink"}, {"weight", "normal"}, {"dash", "solid"}, {"fill", "none"}, {"font", "sans"}})
    if (g.value(key, "") == token) g.erase(key);
  for (const char* side : {"w", "h"})
    if (g.contains(side)) g[side] = std::max(5.0, g[side].get<double>());
  for (const char* angle : {"a0", "a1"})
    if (g.contains(angle)) g[angle] = std::floor(g[angle].get<double>() + 0.5);
  return g;
}

// The colour `before` had for `key`, if the graphic keeps that token; else the token's own.
std::string kept(const json& g, const json& before, const char* key, const char* fallback, std::string colour) {
  if (!before.is_object() || before.value(key, std::string(fallback)) != g.value(key, std::string(fallback)) ||
      !before.at("written").contains(key))
    return colour;
  const json& rgb = before.at("written").at(key);
  return "{" + rgb.at(0).dump() + ", " + rgb.at(1).dump() + ", " + rgb.at(2).dump() + "}";
}

// The plate the icon `icon` is drawn on
Frame plate(const json& icon) {
  const int w = icon.value("w", 1);
  const int h = icon.value("h", 1);
  if ((w != 1 && w != 2) || (h != 1 && h != 2) || (w == 2 && h == 2))
    throw OmcError("icon: size must be 1x1, 2x1 or 1x2");
  return {-100.0 * w, -100.0 * h, 200.0 * w, 200.0 * h};
}

std::string weight_of(const json& g) {
  return pick(g, "weight", {{"thin", "0.1"}, {"normal", "0.25"}, {"wire", "0.5"}}, "normal");
}

std::string pattern_of(const json& g) {
  return pick(g, "dash",
              {{"solid", "LinePattern.Solid"},
               {"axis", "LinePattern.Dash"},
               {"dash", "LinePattern.Dash"},
               {"dot", "LinePattern.Dot"},
               {"dashdot", "LinePattern.DashDot"}},
              "solid");
}

std::string fill_of(const json& g) {
  return pick(g, "fill",
              {{"none", "{255, 255, 255}"},
               {"ink", "{0, 0, 0}"},
               {"raised", "{255, 255, 255}"},
               {"sunken", "{192, 192, 192}"},
               {"electrical", "{37, 99, 235}"},
               {"translational", "{21, 128, 61}"},
               {"thermal", "{185, 28, 28}"},
               {"fluid", "{2, 132, 199}"},
               {"magnetic", "{194, 65, 12}"},
               {"rotational", "{107, 114, 128}"}},
              "none");
}

// The importer reads a radius as a share of the extent's width: >= 5% is md, any other > 0 is sm.
std::string radius_of(const json& g, const Frame& f) {
  const std::string corner = g.value("corner", "0");
  if (corner != "0" && corner != "sm" && corner != "md") throw OmcError("icon: unknown corner \"" + corner + "\"");
  return num(corner == "md" ? 0.06 * f.w : corner == "sm" ? 0.02 * f.w : 0.0);
}

// {param} → %param, a literal % → %%
std::string string_of(const json& g) {
  std::string s;
  for (const char c : g.at("s").get<std::string>()) {
    if (c == '%') s += "%%";
    else if (c == '{') s += '%';
    else if (c != '}') s += c;
  }
  return quote(s);
}

std::string font_of(const json& g) {
  return quote(pick(g, "font", {{"sans", "Arial"}, {"mono", "Courier New"}}, "sans"));
}

// The shape `g` as a graphic of the frame `f`. The colours it keeps of `before`, which it came from, stay as they are.
std::string graphic(const json& g, const json& before, const Frame& f) {
  const std::string t = g.value("t", "");
  const std::string stroke = kept(g, before, "stroke", "ink", color(g.value("stroke", "ink")));
  const std::string weight = weight_of(g), pattern = pattern_of(g);
  const std::string fill = g.value("fill", "none") == "none" ? "FillPattern.None" : "FillPattern.Solid";
  const std::string style = "lineColor=" + stroke + ", fillColor=" + kept(g, before, "fill", "none", fill_of(g)) +
                            ", pattern=" + pattern + ", fillPattern=" + fill + ", lineThickness=" + weight;
  const auto points = [&] {
    std::string out;
    for (const json& p : g.at("p")) out += (out.empty() ? "" : ", ") + f.pt(p);
    return "points={" + out + "}";
  };
  if (t == "line")
    return "Line(" + points() + ", color=" + stroke + ", pattern=" + pattern + ", thickness=" + weight + ")";
  if (t == "poly") return "Polygon(" + points() + ", " + style + ")";
  if (t == "rect") return "Rectangle(" + f.box(g) + ", " + style + ", radius=" + radius_of(g, f) + ")";
  if (t == "ellipse") return "Ellipse(" + f.box(g) + ", " + style + ")";
  if (t == "arc")
    return "Ellipse(" + f.box(g) + ", lineColor=" + stroke + ", pattern=" + pattern +
           ", fillPattern=FillPattern.None, lineThickness=" + weight + ", startAngle=" + num(g.at("a0").get<double>()) +
           ", endAngle=" + num(g.at("a1").get<double>()) + ", closure=EllipseClosure.None)";
  if (t == "text") {
    const double x = g.at("x"), y = g.at("y");
    return "Text(extent={" + f.pt({x - 40.0, y + 10.0}) + ", " + f.pt({x + 40.0, y - 10.0}) +
           "}, textString=" + string_of(g) + ", fontSize=" + num(g.value("size", 12.0)) + ", textColor=" + stroke +
           ", fontName=" + font_of(g) + ")";
  }
  throw OmcError("icon: unknown primitive \"" + t + "\"");
}

// --- a drawing put into the text its class has: only the words of the shapes that changed change ---

constexpr std::size_t none = std::string::npos;

using Range = Graphic::Range;

std::string_view cut(std::string_view text, Range r) { return text.substr(r.begin, r.end - r.begin); }

// The extent an icon's shapes are measured by, whichever way round it is written
Frame frame(const IconExtent& e) {
  const double w = std::abs(e.x2 - e.x1), h = std::abs(e.y2 - e.y1);
  return {std::min(e.x1, e.x2), std::min(e.y1, e.y2), w > 1e-6 ? w : 200.0, h > 1e-6 ? h : 200.0};
}

// The named arguments of an item of the text, `Line(points = {…}, color = {…})`, each by its value's words. Of a
// `DynamicSelect(shown, live)` that is what is shown.
struct Item {
  std::string text;

  std::optional<Range> value(std::string_view name) const {
    const std::vector<Token> code = lex(text).value_or(Lexed{}).code;
    for (std::size_t i = 2, close = closing(code, 1); i < close; ++i) {
      const std::size_t from = i + 2;
      const bool here = code[i].text == name && from < close && code[i + 1].text == "=";
      i = past(code, i, close);
      if (!here || from >= i) continue;
      if (code[from].text != "DynamicSelect" || code[from + 1].text != "(") return range(code, from, i);
      return range(code, from + 2, past(code, from + 2, closing(code, from + 1)));
    }
    return std::nullopt;
  }
  void set(const std::string& name, const std::string& to) {
    if (const auto at = value(name)) text.replace(at->begin, at->end - at->begin, to);
    else text.insert(text.rfind(')'), (blank() ? ", " : "") + name + (tight() ? "=" : " = ") + to);
  }
  // The numbers of the value `{{a, b}, {c, d}}`, one after the other
  std::vector<Range> numbers(std::string_view name) const {
    std::vector<Range> out;
    const auto at = value(name);
    if (!at || text[at->begin] != '{') return out;
    const std::vector<Token> code = lex(text).value_or(Lexed{}).code;
    std::size_t first = none;
    for (std::size_t i = 0; i < code.size() && code[i].at < at->end; ++i) {
      if (code[i].at < at->begin) continue;
      const std::string_view w = code[i].text;
      if (w != "{" && w != "}" && w != ",") first = std::min(first, i);
      else if (first != none) out.push_back(range(code, first, i)), first = none;
    }
    return out;
  }
  double number(Range r) const { return std::strtod(std::string(cut(text, r)).c_str(), nullptr); }

 private:
  static std::size_t past(const std::vector<Token>& code, std::size_t i, std::size_t close) {
    for (; i < close && code[i].text != ","; ++i)
      if (code[i].text == "(" || code[i].text == "{" || code[i].text == "[") i = closing(code, i);
    return std::min(i, close);
  }
  static Range range(const std::vector<Token>& code, std::size_t from, std::size_t to) {
    return {code[from].at, code[to - 1].at + code[to - 1].text.size()};
  }
  bool blank() const { return text[text.find_last_not_of(" \t\r\n", text.rfind(')') - 1)] != '('; }
  bool tight() const {  // no `=` of its code stands after a blank
    return std::ranges::none_of(lex(text).value_or(Lexed{}).code,
                                [&](const Token& w) { return w.text == "=" && text[w.at - 1] == ' '; });
  }
};

// A graphic as omc writes one: a space on each side of `=`
std::string spaced(std::string_view graphic) {
  std::string out;
  std::size_t done = 0;
  for (const Token& word : lex(graphic).value_or(Lexed{}).code)
    if (word.text == "=") {
      out.append(graphic.substr(done, word.at - done)).append(" = ");
      done = word.at + 1;
    }
  return out.append(graphic.substr(done));
}

// An annotation of `extent` with items of the text as its graphics, as omc answers it; an item that is no code is left
// out. No extent: the one it takes from the icon under it.
OmValue annotated(const std::vector<std::string_view>& items, const std::optional<IconExtent>& extent) {
  OmValue list, icon;
  list.is_list = icon.is_list = true;
  for (const std::string_view item : items) {
    const std::optional<Lexed> read = lex(item);
    if (!read || read->code.empty()) continue;
    std::string code(item);  // omc's answers have no comments
    for (const Token& comment : read->comments)
      std::ranges::fill_n(code.begin() + comment.at, comment.text.size(), ' ');
    Item all{code};  // omc says a fill's colour where the text doesn't
    if (read->code.front().text != "Line" && !all.value("fillColor")) all.set("fillColor", "{0, 0, 0}");
    OmValue one;
    one.atom = all.text;
    list.items.push_back(std::move(one));
  }
  for (std::size_t i = 0; i < 4; ++i) {
    OmValue v;
    v.atom = extent ? num(std::array{extent->x1, extent->y1, extent->x2, extent->y2}[i]) : "-";
    icon.items.push_back(v);
  }
  icon.items.resize(8);
  icon.items.push_back(std::move(list));
  return icon;
}

// The shape an item of the text draws, as the page has it, with the colours it is written with; null where it draws none
json shape_of(std::string_view item, const IconExtent& extent) {
  ImportNotice unused;
  try {
    json shapes = quantise_icon({annotated({item}, extent)}, {}, unused, nullptr, true).at("g");
    if (shapes.size() != 1) return nullptr;
    shapes[0].erase("layer");
    return shapes[0];
  } catch (const OmcAnswerError&) {  // written in a way the reader doesn't take
    return nullptr;
  }
}

// How far the shape goes along x or y, as the page counts it: 0 to 100 in steps of 5
double step(double share) { return std::clamp(std::round(share * 20.0) * 5.0, 0.0, 100.0); }

// The item's points or corners where `now` has them. A number stays as it is written unless its own place changed, and
// then it changes by as much as that did.
void put_in_place(Item& item, const json& was, const json& now, const Frame& f) {
  const std::vector<Range> numbers = item.numbers(was.contains("p") ? "points" : "extent"),
                           origin = item.numbers("origin");
  if (numbers.size() < 2 || numbers.size() % 2 != 0) return;
  const bool text = was.value("t", "") == "text", has_origin = origin.size() == 2;
  const auto turn = item.value("rotation");
  const double angle = (turn ? item.number(*turn) : 0.0) * std::numbers::pi / 180.0;
  const double c = std::cos(angle), s = std::sin(angle);
  const double ox = has_origin ? item.number(origin[0]) : 0.0, oy = has_origin ? item.number(origin[1]) : 0.0;
  struct Point {
    double x, y;          // in the icon's own units
    double u = 0, v = 0;  // as the page counts, from the plate's upper left corner
    double to_u = 0, to_v = 0;
  };
  std::vector<Point> points;
  for (std::size_t i = 0; i < numbers.size(); i += 2) {
    const double x = item.number(numbers[i]), y = item.number(numbers[i + 1]);
    points.push_back({ox + x * c - y * s, oy + x * s + y * c});
  }
  if (text) points = {{(points[0].x + points.back().x) / 2, (points[0].y + points.back().y) / 2}};  // its middle
  for (Point& p : points) p.u = step((p.x - f.x1) / f.w), p.v = step((f.y1 + f.h - p.y) / f.h);
  if (was.contains("p")) {  // a point at the step of the one before is the same point; a closed shape's last its first
    const json &from = was["p"], &to = now.at("p");
    if (from.size() != to.size()) return;
    std::size_t at = 0;
    for (Point& p : points) {
      const auto is = [&](std::size_t n) { return n < from.size() && from[n][0] == p.u && from[n][1] == p.v; };
      if (!is(at)) at = is(at + 1) ? at + 1 : 0;
      p.to_u = to[at][0].get<double>(), p.to_v = to[at][1].get<double>();
    }
  } else {
    const auto side = [](const json& g, const char* key) { return g.value(key, 0.0); };
    for (Point& p : points) {
      p.to_u = side(now, "x") + (p.u == side(was, "x") ? 0 : side(now, "w"));
      p.to_v = side(now, "y") + (p.v == side(was, "y") ? 0 : side(now, "h"));
    }
  }
  // how far one goes: as many units as steps, or all the way where the shape stood past the plate's edge
  const auto far = [](double from, double to, double at, double size) {
    if (from == to) return 0.0;
    const double by = (to - from) / 100.0 * size;
    return step((at + by) / size) == to ? by : to / 100.0 * size - at;
  };
  const bool whole = std::ranges::all_of(points, [&](const Point& p) {
    return p.to_u - p.u == points[0].to_u - points[0].u && p.to_v - p.v == points[0].to_v - points[0].v;
  });
  std::vector<std::pair<Range, double>> written;
  const auto add = [&](Range r, double by) {
    if (std::abs(by) > 1e-9) written.emplace_back(r, item.number(r) + by);
  };
  for (std::size_t i = 0; i < numbers.size(); i += 2) {
    const Point& p = points[whole ? 0 : i / 2];
    const double dx = far(p.u, p.to_u, p.x - f.x1, f.w), dy = -far(p.v, p.to_v, f.y1 + f.h - p.y, f.h);
    if (whole && has_origin) {  // it moves with its origin
      add(origin[0], dx), add(origin[1], dy);
      break;
    }
    add(numbers[i], dx * c + dy * s), add(numbers[i + 1], dy * c - dx * s);
  }
  std::ranges::sort(written, std::greater{}, [](const auto& one) { return one.first.begin; });
  for (const auto& [r, to] : written) item.text.replace(r.begin, r.end - r.begin, num(to));
}

// `item`, which draws `was`, drawing `now`: what they have in common stays as it is written
std::string redrawn(std::string_view text, const json& was, const json& now, const IconExtent& extent) {
  const Frame f = frame(extent);
  if (!was.is_object()) return spaced(graphic(now, nullptr, f));  // it draws nothing on this plate
  Item item{std::string(text)};
  const std::string t = was.value("t", "");
  const auto differs = [&](const char* key, const json& fallback) {
    return was.value(key, fallback) != now.value(key, fallback);
  };
  const auto unlined = [&] {  // drawn without its line: a filled shape
    const auto at = item.value("pattern");
    return at && cut(item.text, *at).ends_with("None");
  };
  const bool line = differs("stroke", "ink") || differs("weight", "normal") || differs("dash", "solid");
  const bool lines = t != "text" && line && unlined();  // now with one
  if (differs("stroke", "ink") || lines)
    item.set(t == "line"                                                            ? "color"
             : t != "text" || (!item.value("textColor") && item.value("lineColor")) ? "lineColor"
                                                                                    : "textColor",
             color(now.value("stroke", "ink")));
  if (t != "text" && (differs("weight", "normal") || lines))
    item.set(t == "line" ? "thickness" : "lineThickness", weight_of(now));
  if (t != "text" && (differs("dash", "solid") || lines)) item.set("pattern", pattern_of(now));
  if (t != "text" && t != "line" && differs("fill", "none")) {
    if (now.value("fill", "none") == "none") {
      item.set("fillPattern", "FillPattern.None");
    } else {
      item.set("fillColor", fill_of(now));
      if (was.value("fill", "none") == "none") item.set("fillPattern", "FillPattern.Solid");
    }
  }
  if (t == "rect" && differs("corner", "0")) item.set("radius", radius_of(now, f));
  if (t == "arc") {
    const auto turn = item.value("rotation");
    const double rotated = turn ? item.number(*turn) : 0.0;
    if (differs("a0", 0.0)) item.set("startAngle", num(now.at("a0").get<double>() - rotated));
    if (differs("a1", 0.0)) item.set("endAngle", num(now.at("a1").get<double>() - rotated));
  }
  if (t == "text") {
    if (differs("s", "")) item.set("textString", string_of(now));
    if (differs("size", 12)) item.set("fontSize", num(now.value("size", 12.0)));
    if (differs("font", "sans")) item.set("fontName", font_of(now));
  }
  put_in_place(item, was, now, f);

  const auto as_read = [&](json g) {
    if (t == "text")
      for (const char* key : {"weight", "dash", "fill"}) g.erase(key);
    return plain(g);
  };
  json reads = shape_of(item.text, extent);
  if (reads.is_object() && !line && unlined()) reads["stroke"] = now.value("stroke", "ink");  // it follows the fill
  if (reads.is_object() && as_read(reads) == as_read(now)) return item.text;
  return spaced(graphic(now, was, f));
}

// The words of `old` that draw `now`: a shape brought back to what it was is written as it was. For a shape that is
// written `item`, only words it came from by what the page has changed since: another shape may have drawn the same.
std::optional<std::string> brought_back(const std::vector<std::string>& old, const json& now,
                                        const std::optional<std::string>& item, const IconExtent& extent) {
  std::vector<json> draws;
  for (const std::string& words : old) {
    const std::vector<Token> code = lex(words).value_or(Lexed{}).code;
    const bool one = code.size() > 2 && code[1].text == "(" && closing(code, 1) + 1 == code.size() &&
                     code.back().at + 1 == words.size();
    draws.push_back(one ? shape_of(words, extent) : json());
  }
  const auto same = [&](std::size_t k) { return draws[k].is_object() && plain(draws[k]) == plain(now); };
  std::vector<std::size_t> last(old.size());  // the last ones first
  for (std::size_t k = 0; k < last.size(); ++k) last[k] = last.size() - 1 - k;
  if (std::ranges::none_of(last, same)) return std::nullopt;
  if (!item) return old[*std::ranges::find_if(last, same)];
  std::vector<std::string> back{*item};  // each made of a later one
  for (std::size_t i = 0; i < back.size(); ++i) {
    const json from = shape_of(back[i], extent);
    for (const std::size_t k : last) {
      if (!from.is_object() || !draws[k].is_object() || draws[k]["t"] != from["t"] ||
          std::ranges::find(back, old[k]) != back.end() || redrawn(old[k], draws[k], from, extent) != back[i])
        continue;
      if (same(k)) return old[k];
      back.push_back(old[k]);
    }
  }
  return std::nullopt;
}

// Whether only blanks stand before `at` on its line
bool starts_line(std::string_view text, std::size_t at) {
  const std::size_t before = at == 0 ? none : text.find_last_not_of(" \t", at - 1);
  return before == none || text[before] == '\n';
}

// A line's end as the text has them, and the blank the line of `at` begins with
std::string next_line(std::string_view text, std::size_t at) {
  const std::size_t line = at == 0 ? 0 : text.rfind('\n', at - 1) + 1;  // npos + 1: the first line
  return (text.find("\r\n") != none ? "\r\n" : "\n") +
         std::string(text.substr(line, text.find_first_not_of(" \t", line) - line));
}

// The graphics of one layer of the class's own annotation, Icon or Diagram, where they stand in the text
std::vector<Graphic> items_of(std::string_view text, std::string_view model, const std::string& layer) {
  const auto list = noted_at(text, model, {layer, "graphics"});
  if (!list) return {};
  if (text[list->first] != '{') throw say("articula.msg.draw-refused", {{"why", "the graphics are no list"}});
  return list_items(text, list->first).value_or(std::vector<Graphic>{});
}

// The text with `item` as the one at `at` of them
std::string with_item(const std::string& text, std::string_view model, const std::string& layer, std::size_t at,
                      const std::string& item) {
  const std::vector<Graphic> items = items_of(text, model, layer);
  if (items.empty()) return noted(text, model, {layer, "graphics"}, "graphics = {" + item + "}");
  std::string out = text;
  if (at < items.size()) {
    const std::size_t from = items[at].lead.begin;
    return out.insert(from, item + "," + (starts_line(text, from) ? next_line(text, from) : " "));
  }
  const Graphic& last = items.back();
  const bool line = starts_line(text, last.lead.begin) || cut(text, last.trail).find("//") != none;
  out.insert(last.trail.end, (line ? next_line(text, last.lead.begin) : " ") + item);
  return out.insert(last.code.end, ",");
}

// The first byte from `at` that is neither blank nor in a `/*` comment
std::size_t past_block_comments(std::string_view text, std::size_t at) {
  for (;;) {
    at = std::min(text.find_first_not_of(" \t", at), text.size());
    if (text.substr(at, 2) != "/*") return at;
    const std::size_t close = text.find("*/", at + 2);
    if (close == std::string_view::npos) return at;
    at = close + 2;
  }
}

// The text without the item `at` of the layer's; the comments beside it stay
std::string without_item(std::string text, std::string_view model, const std::string& layer, std::size_t at) {
  const std::vector<Graphic> items = items_of(text, model, layer);
  if (items.size() == 1) return unnoted(text, model, {layer, "graphics"});  // omc loads no `graphics={}` (#72)
  const Graphic& item = items[at];
  const bool last = at + 1 == items.size();
  std::size_t from = item.code.begin, to = last ? item.code.end : item.trail.begin;  // with its comma
  const std::size_t next = std::min(text.find_first_not_of(" \t", to), text.size());
  if (!starts_line(text, from)) {
    if (last) from = text.find_last_not_of(" \t", from - 1) + 1;
    else to = next;
  } else if (next == text.size() || text[next] == '\n' || text[next] == '\r') {  // it has its line to itself
    from = from == 0 ? 0 : text.rfind('\n', from - 1) + 1;
    to = std::min(text.find('\n', to), text.size() - 1) + 1;
  } else if (!last) {
    to = next;
  } else if (const auto& [begin, end] = items[at - 1].trail;  // the comma of the one before and its comment
             std::string_view(text).substr(past_block_comments(text, to), 1) == "}" &&
             text.find_last_not_of(" \t\r\n", from - 1) == end - 1 &&
             (end == begin || text.compare(text.find_first_not_of(" \t", begin), 2, "/*") == 0)) {
    from = end;  // the list's brace goes back up to it (#622); not past a `//` comment, which would take it in
  } else {
    to = next;
  }
  text.erase(from, to - from);
  if (last) text.erase(items[at - 1].trail.begin - 1, 1);  // the comma of the one before
  return text;
}

// Whether two items of a text are one graphic, each written its way: by their code, else by what they draw
bool same_graphic(std::string_view a, std::string_view b) {
  const auto code = [](std::string_view item) {
    std::vector<std::string_view> out;
    for (const Token& word : lex(item).value_or(Lexed{}).code) out.push_back(word.text);
    return out;
  };
  if (code(a) == code(b)) return true;
  const auto art = [](std::string_view item) -> json {
    try {
      return icon_art({annotated({item}, IconExtent{})});
    } catch (const OmcAnswerError&) {  // written in a way the reader doesn't take
      return json::array();
    }
  };
  const json drawn = art(a);
  return !drawn.empty() && drawn == art(b);
}

// `words`, when they are one graphic and nothing else
std::string one_graphic(const std::string& words) {
  const std::vector<Token> code = lex(words).value_or(Lexed{}).code;
  static const std::set<std::string_view> kinds = {"Line", "Polygon", "Rectangle", "Ellipse", "Text", "Bitmap"};
  if (code.size() < 3 || !kinds.contains(code[0].text) || code[1].text != "(" || closing(code, 1) + 1 != code.size())
    throw say("articula.msg.bad-request",
              {{"why", "a graphic is a Line, Polygon, Rectangle, Ellipse, Text or Bitmap"}});
  return words;
}

// The numbers of the item's value `name`; none where one of them is anything but a number
std::vector<Range> plain_numbers(const Item& item, std::string_view name) {
  std::vector<Range> numbers = item.numbers(name);
  const auto is_number = [&](Range r) {
    const std::string word(cut(item.text, r));
    char* end = nullptr;
    std::strtod(word.c_str(), &end);
    return end == word.c_str() + word.size();
  };
  return std::ranges::all_of(numbers, is_number) ? numbers : std::vector<Range>{};
}

const char* points_of(const Item& item) { return item.value("points") ? "points" : "extent"; }

Said an_expression(const std::string& what) {
  return say("articula.msg.draw-refused", {{"why", "its " + what + " is an expression: change it in the text"}});
}

void move_by(Item& item, double dx, double dy) {
  std::vector<Range> numbers = plain_numbers(item, "origin");
  if (item.value("origin")) {
    if (numbers.size() != 2) throw an_expression("origin");
  } else {
    numbers = plain_numbers(item, points_of(item));
    // turned, it turns about its origin; and what is no plain number is moved by one too
    if (numbers.empty() || numbers.size() % 2 != 0 || item.value("rotation"))
      return item.set("origin", "{" + num(dx) + ", " + num(dy) + "}");
  }
  for (std::size_t i = numbers.size(); i-- > 0;)  // the last one first
    if (const double by = i % 2 == 0 ? dx : dy; std::abs(by) > 1e-9)
      item.text.replace(numbers[i].begin, numbers[i].end - numbers[i].begin, num(item.number(numbers[i]) + by));
}

void put_points(Item& item, const std::vector<std::array<double, 2>>& points) {
  const char* name = points_of(item);
  if (!item.value(name)) {
    std::string all;
    for (const auto& [x, y] : points) all += (all.empty() ? "{" : ", {") + num(x) + ", " + num(y) + "}";
    return item.set(name, "{" + all + "}");
  }
  const std::vector<Range> numbers = plain_numbers(item, name);
  if (numbers.size() != points.size() * 2) throw an_expression("size");
  for (std::size_t i = numbers.size(); i-- > 0;)
    if (const double to = points[i / 2][i % 2]; std::abs(item.number(numbers[i]) - to) > 1e-9)
      item.text.replace(numbers[i].begin, numbers[i].end - numbers[i].begin, num(to));
}

void put_text(Item& item, const std::string& says) {
  if (const auto was = item.value("textString"))
    if (const std::vector<Token> code = lex(cut(item.text, *was)).value_or(Lexed{}).code;
        code.size() != 1 || code[0].text.front() != '"')
      throw an_expression("text");
  item.set("textString", quote(says));
}

// The item, saying `words`: what they have in common with it stays as it is written
void reword(Item& item, const std::string& words) {
  const std::vector<Token> old = lex(item.text).value_or(Lexed{}).code, now = lex(words).value_or(Lexed{}).code;
  std::size_t begin = 0, end = 0;  // the words that stay, from the first on and from the last back
  const std::size_t most = std::min(old.size(), now.size());
  while (begin < most && old[begin].text == now[begin].text) ++begin;
  while (end < most - begin && old[old.size() - 1 - end].text == now[now.size() - 1 - end].text) ++end;
  if (end == 0) {
    if (begin < most || old.size() != now.size()) item.text = words;
    return;
  }
  const auto between = [&](const std::vector<Token>& all, bool to_next) {
    const Token &last = all[all.size() - 1 - end], &next = all[all.size() - end];
    return Range{all[begin].at, to_next ? next.at : last.at + last.text.size()};
  };
  const bool none_there = begin + end == old.size() || begin + end == now.size();
  const Range from = between(old, none_there);
  item.text.replace(from.begin, from.end - from.begin, cut(words, between(now, none_there)));
}

}  // namespace

std::optional<OmValue> text_icon(std::string_view text, std::string_view cls) {
  const auto graphics = noted_at(text, cls, {"Icon", "graphics"});
  const auto system = noted_at(text, cls, {"Icon", "coordinateSystem", "extent"});
  if (!graphics && !system) return std::nullopt;
  const auto part = [&](const std::pair<std::size_t, std::size_t>& at) {
    return text.substr(at.first, at.second - at.first);
  };
  std::optional<IconExtent> extent;
  if (system) {
    const OmValue points = parse_value(part(*system));
    if (points.is_list && points.size() == 2 && points[0].size() == 2 && points[1].size() == 2) {
      const auto number = [](const OmValue& v) { return std::strtod(v.atom.c_str(), nullptr); };
      extent = IconExtent{.x1 = number(points[0][0]),
                          .y1 = number(points[0][1]),
                          .x2 = number(points[1][0]),
                          .y2 = number(points[1][1])};
    }
  }
  std::vector<std::string_view> items;
  if (graphics && text[graphics->first] == '{')
    if (const auto list = list_items(text, graphics->first))
      for (const Graphic& one : *list) {
        const std::string_view item = part({one.code.begin, one.code.end});
        ImportNotice unused;
        try {
          quantise_icon({annotated({item}, extent)}, {}, unused);
          items.push_back(item);
        } catch (const std::exception&) {  // one written in a way the reader doesn't take
        }
      }
  return annotated(items, extent);
}

std::vector<std::string> diagram_words(std::string_view text, std::string_view model) {
  std::vector<std::string> out;
  for (const Graphic& item : items_of(text, model, "Diagram")) out.emplace_back(cut(text, item.code));
  return out;
}

std::string with_drawing(std::string_view given, std::string_view model, const json& change) {
  const std::string layer = "Diagram";
  std::string text(given);
  const auto at = change.at("at").get<std::size_t>();
  const json now = change.contains("now") ? change["now"] : json();
  if (change.at("was").is_null()) return with_item(text, model, layer, at, one_graphic(now.get<std::string>()));

  const auto was = change["was"].get<std::string>();
  const std::vector<Graphic> items = items_of(text, model, layer);
  const auto far = [&](std::size_t i) { return i > at ? i - at : at - i; };
  std::size_t here = none;  // others may have put some before it since, or taken some away
  for (std::size_t i = 0; i < items.size(); ++i)
    if ((here == none || far(i) < far(here)) && same_graphic(cut(text, items[i].code), was)) here = i;
  if (here == none) throw say("articula.msg.draw-gone", {{"name", "that drawing"}});
  if (change.contains("now") && now.is_null()) return without_item(text, model, layer, here);

  const Range code = items[here].code;
  Item item{std::string(cut(text, code))};
  // held to a hundred times the default coordinate system, as new_graphic holds a place
  const auto held = [](std::array<double, 2> p) {
    for (double& v : p) v = std::clamp(v, -10000.0, 10000.0);
    return p;
  };
  if (change.contains("now")) {
    reword(item, one_graphic(now.get<std::string>()));
  } else if (change.contains("by")) {
    const auto [dx, dy] = held(change["by"].get<std::array<double, 2>>());
    move_by(item, dx, dy);
  } else if (change.contains("points")) {
    auto points = change["points"].get<std::vector<std::array<double, 2>>>();
    if (points.size() < 2 || points.size() > 2000)
      throw say("articula.msg.bad-request", {{"why", "a graphic has two points or more"}});
    std::ranges::transform(points, points.begin(), held);
    put_points(item, points);
  } else {
    put_text(item, change.at("text").get<std::string>());
  }
  return text.replace(code.begin, code.end - code.begin, item.text);
}

std::string with_graphic(std::string_view text, std::string_view model, const std::string& layer,
                         const std::string& graphic) {
  return with_item(std::string(text), model, layer, none, graphic);
}

std::string with_icon(std::string_view given, std::string_view model, const IconEdit& edit, json* gone) {
  const auto changed_since = [] {
    return say("articula.msg.draw-gone", {{"name", "that shape"}});
  };  // by somebody else
  const json &was = edit.was.at("g"), &now = edit.now.at("g");
  const std::size_t bases = edit.bases.size();
  if (bases > was.size()) throw OmcError("icon: more shapes of a base than shapes");
  std::string text(given);
  IconExtent extent = edit.extent;
  const auto read_extent = [&] {
    const auto at = noted_at(text, model, {"Icon", "coordinateSystem", "extent"});
    if (!at) return;
    const Item item{"E(extent=" + text.substr(at->first, at->second - at->first) + ")"};
    if (const std::vector<Range> n = item.numbers("extent"); n.size() == 4)
      extent = {item.number(n[0]), item.number(n[1]), item.number(n[2]), item.number(n[3])};
  };
  const auto shapes = [&] {  // what each item of the text draws
    std::vector<json> out;
    for (const Graphic& item : items_of(text, model, "Icon")) out.push_back(shape_of(cut(text, item.code), extent));
    return out;
  };
  read_extent();
  std::vector<json> drawn = shapes();

  // The item that draws each of the class's own shapes in `was`: they stand in that order, and the text may have lost
  // some of them since, or got others
  std::vector<std::size_t> item_of(was.size(), none);
  {
    std::vector<json> a, b;
    for (std::size_t j = bases; j < was.size(); ++j) a.push_back(plain(was[j]));
    for (const json& g : drawn) b.push_back(g.is_null() ? json() : plain(g));
    std::vector<std::vector<int>> same(a.size() + 1, std::vector<int>(b.size() + 1));
    for (std::size_t i = a.size(); i-- > 0;)
      for (std::size_t k = b.size(); k-- > 0;)
        same[i][k] = a[i] == b[k] ? same[i + 1][k + 1] + 1 : std::max(same[i + 1][k], same[i][k + 1]);
    for (std::size_t i = 0, k = 0; i < a.size() && k < b.size();) {
      if (a[i] == b[k]) item_of[bases + i++] = k++;
      else if (same[i + 1][k] >= same[i][k + 1]) ++i;
      else ++k;
    }
  }

  const Frame before = plate(edit.was), after = plate(edit.now);
  if (before.w != after.w || before.h != after.h) {
    extent = {after.x1, after.y1, after.x1 + after.w, after.y1 + after.h};
    text = noted(text, model, {"Icon", "coordinateSystem", "extent"},
                 "extent = {{" + num(extent.x1) + ", " + num(extent.y1) + "}, {" + num(extent.x2) + ", " +
                     num(extent.y2) + "}}");
    drawn = shapes();  // each is somewhere else on this plate
  }

  struct Shape {
    json now, was;
    std::size_t item;  // none: a new one
  };
  std::vector<Shape> drawing;
  std::vector<bool> stays(was.size());
  std::size_t base = 0;
  for (const json& g : now) {
    const json from = g.value("from", json());
    const std::size_t j = from.is_number_unsigned() ? from.get<std::size_t>() : none;
    if (j >= was.size() || stays[j]) {
      drawing.push_back({g, nullptr, none});
      continue;
    }
    const bool same = plain(g) == plain(was[j]);
    json old = was[j];
    old["written"] = j < bases ? edit.bases[j] : json::object();
    if (j < bases) {
      // a base's shapes are drawn first, in their order: one that is now over a shape written here is written too
      if (same && drawing.empty() && j >= base) base = j + 1;
      else drawing.push_back({g, old, none});
      continue;
    }
    stays[j] = true;
    if (item_of[j] != none) drawing.push_back({g, drawn[item_of[j]], item_of[j]});
    else if (!same) throw changed_since();
  }

  std::vector<std::size_t> there(drawn.size(), none);  // which of `drawing` each item is; none: not the page's
  for (std::size_t n = 0; n < drawing.size(); ++n)
    if (drawing[n].item != none) there[drawing[n].item] = n;
  {
    const std::vector<Graphic> items = items_of(text, model, "Icon");
    for (std::size_t i = items.size(); i-- > 0;) {
      if (there[i] == none) continue;
      const Shape& shape = drawing[there[i]];
      if (shape.was.is_object() && plain(shape.was) == plain(shape.now)) continue;
      const std::string words(cut(text, items[i].code));
      const auto again = brought_back(edit.old, shape.now, words, extent);
      text.replace(items[i].code.begin, words.size(), again ? *again : redrawn(words, shape.was, shape.now, extent));
      if (gone) gone->push_back(words);
    }
  }
  for (std::size_t j = was.size(); j-- > bases;) {
    if (stays[j]) continue;
    if (item_of[j] == none) throw changed_since();
    if (gone) gone->push_back(cut(text, items_of(text, model, "Icon")[item_of[j]].code));
    text = without_item(text, model, "Icon", item_of[j]);
    there.erase(there.begin() + static_cast<std::ptrdiff_t>(item_of[j]));
  }
  std::vector<std::size_t> from(there.size()), places, order;
  for (std::size_t i = 0; i < there.size(); ++i) {
    from[i] = i;
    if (there[i] != none) places.push_back(i), order.push_back(there[i]);
  }
  std::ranges::sort(order);
  for (std::size_t i = 0; i < places.size(); ++i)
    from[places[i]] = static_cast<std::size_t>(std::ranges::find(there, order[i]) - there.begin());
  if (!std::ranges::is_sorted(from)) text = reordered(text, items_of(text, model, "Icon"), from);
  for (std::size_t i = 0; i < places.size(); ++i) there[places[i]] = order[i];
  for (std::size_t n = 0; n < drawing.size(); ++n) {
    if (drawing[n].item != none) continue;
    const auto next = n == 0 ? std::ranges::find_if(there, [](std::size_t one) { return one != none; })
                             : std::next(std::ranges::find(there, n - 1));
    const auto again = brought_back(edit.old, drawing[n].now, std::nullopt, extent);
    text = with_item(text, model, "Icon", static_cast<std::size_t>(next - there.begin()),
                     again ? *again : spaced(graphic(drawing[n].now, drawing[n].was, frame(extent))));
    there.insert(next, n);
  }
  return text;
}

}  // namespace articula

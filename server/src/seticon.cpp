// IconDef → Modelica Icon(graphics) (articula/0 `set_icon`), the inverse of quantise_icon in icon.cpp.
// Every token becomes one fixed Modelica value, chosen so the importer reads it back as the same
// token (the icon goldens round-trip); a colour the person didn't change stays as the class had it, and a base's shape
// they didn't change stays the base's.
// The one lossy corner: text holding {param} comes back mono, as the importer always draws parameter text.

#include <algorithm>
#include <cmath>
#include <initializer_list>
#include <string>
#include <utility>
#include <vector>

#include "articula/import.hpp"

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
  for (const char* key : {"written", "inherited", "place"}) g.erase(key);
  for (const auto& [key, token] : std::initializer_list<std::pair<const char*, const char*>>{
           {"stroke", "ink"}, {"weight", "normal"}, {"dash", "solid"}, {"fill", "none"}, {"font", "sans"}})
    if (g.value(key, "") == token) g.erase(key);
  for (const char* side : {"w", "h"})
    if (g.contains(side)) g[side] = std::max(5.0, g[side].get<double>());
  for (const char* angle : {"a0", "a1"})
    if (g.contains(angle)) g[angle] = std::floor(g[angle].get<double>() + 0.5);
  return g;
}

// For each graphic of `now`, the one of `was` it came from: itself unchanged, else the same shape restyled, else one of
// the same kind and colours, moved or resized; with its `place` there. Null for a new one.
std::vector<json> came_from(const json& now, const json& was) {
  const auto shape = [](const json& g) {
    json out = plain(g);
    for (const char* key : {"stroke", "fill", "weight", "dash"}) out.erase(key);
    return out;
  };
  const auto look = [](const json& g) {
    return json{g.value("t", ""), g.value("stroke", "ink"), g.value("fill", "none")};
  };
  std::vector<json> out(now.size());
  std::vector<bool> used(was.size());
  const auto match = [&](const auto& key) {
    for (std::size_t i = 0; i < now.size(); ++i)
      for (std::size_t j = 0; out[i].is_null() && j < was.size(); ++j)
        if (!used[j] && key(now[i]) == key(was[j])) {
          out[i] = was[j];
          out[i]["place"] = j;
          used[j] = true;
        }
  };
  match(plain);
  match(shape);
  match(look);
  return out;
}

// The colour `before` had for `key`, if the graphic keeps that token; else the token's own.
std::string kept(const json& g, const json& before, const char* key, const char* fallback, std::string colour) {
  if (!before.is_object() || before.value(key, std::string(fallback)) != g.value(key, std::string(fallback)) ||
      !before.at("written").contains(key))
    return colour;
  const json& rgb = before.at("written").at(key);
  return "{" + rgb.at(0).dump() + ", " + rgb.at(1).dump() + ", " + rgb.at(2).dump() + "}";
}

}  // namespace

std::string icon_annotation(const json& icon, const json& was) {
  const int w = icon.value("w", 1);
  const int h = icon.value("h", 1);
  if ((w != 1 && w != 2) || (h != 1 && h != 2) || (w == 2 && h == 2))
    throw OmcError("icon: size must be 1x1, 2x1 or 1x2");
  const Frame f{-100.0 * w, -100.0 * h, 200.0 * w, 200.0 * h};
  const double ext_w = f.w;

  std::string out = "Icon(coordinateSystem(extent={{" + num(f.x1) + ", " + num(f.y1) + "}, {" + num(f.x1 + f.w) + ", " +
                    num(f.y1 + f.h) + "}})";
  std::string
      graphics;  // an icon with nothing drawn has no `graphics`: omc won't load a model that says graphics={} (#72)
  bool first = true;
  std::size_t bases = 0;  // the place after the last shape left to a base
  const std::vector<json> before = came_from(icon.at("g"), was);
  for (std::size_t n = 0; n < before.size(); ++n) {
    const json& g = icon.at("g")[n];
    // a base's shapes are drawn first, in their order: one that is now over a shape written here is written too
    if (before[n].is_object() && before[n].value("inherited", false) && plain(g) == plain(before[n]) && first &&
        before[n]["place"] >= bases) {
      bases = before[n]["place"].get<std::size_t>() + 1;
      continue;
    }
    const std::string t = g.value("t", "");
    const std::string stroke = kept(g, before[n], "stroke", "ink", color(g.value("stroke", "ink")));
    const std::string weight = pick(g, "weight", {{"thin", "0.1"}, {"normal", "0.25"}, {"wire", "0.5"}}, "normal");
    const std::string pattern = pick(g, "dash",
                                     {{"solid", "LinePattern.Solid"},
                                      {"axis", "LinePattern.Dash"},
                                      {"dash", "LinePattern.Dash"},
                                      {"dot", "LinePattern.Dot"},
                                      {"dashdot", "LinePattern.DashDot"}},
                                     "solid");
    const std::string fill = pick(g, "fill",
                                  {{"none", "FillPattern.None"},
                                   {"ink", "FillPattern.Solid"},
                                   {"raised", "FillPattern.Solid"},
                                   {"sunken", "FillPattern.Solid"},
                                   {"electrical", "FillPattern.Solid"},
                                   {"translational", "FillPattern.Solid"},
                                   {"thermal", "FillPattern.Solid"},
                                   {"fluid", "FillPattern.Solid"},
                                   {"magnetic", "FillPattern.Solid"},
                                   {"rotational", "FillPattern.Solid"}},
                                  "none");
    const std::string token_fill = pick(g, "fill",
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
    const std::string fill_color = kept(g, before[n], "fill", "none", token_fill);
    const std::string style = "lineColor=" + stroke + ", fillColor=" + fill_color + ", pattern=" + pattern +
                              ", fillPattern=" + fill + ", lineThickness=" + weight;
    std::string item;
    if (t == "line") {
      item = "Line(points={";
      for (std::size_t i = 0; i < g.at("p").size(); ++i) item += (i ? ", " : "") + f.pt(g["p"][i]);
      item += "}, color=" + stroke + ", pattern=" + pattern + ", thickness=" + weight + ")";
    } else if (t == "poly") {
      item = "Polygon(points={";
      for (std::size_t i = 0; i < g.at("p").size(); ++i) item += (i ? ", " : "") + f.pt(g["p"][i]);
      item += "}, " + style + ")";
    } else if (t == "rect") {
      const std::string corner = g.value("corner", "0");
      if (corner != "0" && corner != "sm" && corner != "md") throw OmcError("icon: unknown corner \"" + corner + "\"");
      // The importer reads radius as a share of the extent width: >= 5% is md, any other > 0 is sm.
      const double radius = corner == "md" ? 0.06 * ext_w : corner == "sm" ? 0.02 * ext_w : 0.0;
      item = "Rectangle(" + f.box(g) + ", " + style + ", radius=" + num(radius) + ")";
    } else if (t == "ellipse") {
      item = "Ellipse(" + f.box(g) + ", " + style + ")";
    } else if (t == "arc") {
      item = "Ellipse(" + f.box(g) + ", lineColor=" + stroke + ", pattern=" + pattern +
             ", fillPattern=FillPattern.None, lineThickness=" + weight +
             ", startAngle=" + num(g.at("a0").get<double>()) + ", endAngle=" + num(g.at("a1").get<double>()) +
             ", closure=EllipseClosure.None)";
    } else if (t == "text") {
      std::string s;
      for (const char c : g.at("s").get<std::string>()) {  // {param} → %param, a literal % → %%
        if (c == '%') s += "%%";
        else if (c == '{') s += '%';
        else if (c != '}') s += c;
      }
      const double x = g.at("x"), y = g.at("y");
      const std::string font = pick(g, "font", {{"sans", "Arial"}, {"mono", "Courier New"}}, "sans");
      item = "Text(extent={" + f.pt({x - 40.0, y + 10.0}) + ", " + f.pt({x + 40.0, y - 10.0}) +
             "}, textString=" + quote(s) + ", fontSize=" + num(g.value("size", 12.0)) + ", textColor=" + stroke +
             ", fontName=" + quote(font) + ")";
    } else {
      throw OmcError("icon: unknown primitive \"" + t + "\"");
    }
    graphics += (first ? "" : ", ") + item;
    first = false;
  }
  return out + (first ? "" : ", graphics={" + graphics + "}") + ")";
}

}  // namespace articula

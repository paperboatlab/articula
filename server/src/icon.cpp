#include "articula/import.hpp"
#include "articula/write.hpp"
#include "text.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <cmath>
#include <cstdlib>
#include <fstream>
#include <numbers>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace articula {
namespace {

namespace fs = std::filesystem;

std::string serialise_value(const OmValue& v) {
  if (v.is_string) return quote(v.atom);
  if (!v.is_list) return v.atom;
  std::string out = "{";
  for (std::size_t i = 0; i < v.size(); ++i) {
    if (i > 0) out += ", ";
    out += serialise_value(v[i]);
  }
  out += "}";
  return out;
}

// Replaces any `DynamicSelect(staticVal, dynamicVal)` subtree with `staticVal` and sets `found`.
OmValue strip_dynamic_select(const OmValue& v, bool& found) {
  if (v.is_string) return v;
  if (v.is_list) {
    OmValue out;
    out.is_list = true;
    out.items.reserve(v.items.size());
    for (const auto& item : v.items) out.items.push_back(strip_dynamic_select(item, found));
    return out;
  }
  // Named argument `foo = DynamicSelect(a, b)`
  if (auto kv = split_named(v.atom)) {
    const OmValue rhs = parse_value(kv->second);
    bool rhs_found = false;
    const OmValue stripped_rhs = strip_dynamic_select(rhs, rhs_found);
    if (rhs_found) {
      found = true;
      OmValue out;
      out.atom = kv->first + " = " + serialise_value(stripped_rhs);
      return out;
    }
    return v;
  }
  if (auto call = parse_call(v.atom)) {
    if (call->first == "DynamicSelect" && call->second.size() >= 1) {
      found = true;
      return strip_dynamic_select(call->second[0], found);
    }
    bool inner_found = false;
    std::string rebuilt = call->first + "(";
    for (std::size_t i = 0; i < call->second.size(); ++i) {
      if (i > 0) rebuilt += ", ";
      const OmValue sub = strip_dynamic_select(call->second[i], inner_found);
      rebuilt += serialise_value(sub);
    }
    rebuilt += ")";
    if (inner_found) {
      found = true;
      OmValue out;
      out.atom = std::move(rebuilt);
      return out;
    }
  }
  return v;
}

struct Rgb {
  int r = 0;
  int g = 0;
  int b = 0;
  bool valid = false;
};

Rgb parse_rgb(const OmValue& v) {
  if (!v.is_list || v.size() < 3) return {};
  const auto r = parse_num(v[0].atom);
  const auto g = parse_num(v[1].atom);
  const auto b = parse_num(v[2].atom);
  if (!r || !g || !b) return {};
  if (*r < 0.0 || *g < 0.0 || *b < 0.0) return {};  // {-1, -1, -1} means inherit lineColor
  return {.r = static_cast<int>(std::llround(*r)),
          .g = static_cast<int>(std::llround(*g)),
          .b = static_cast<int>(std::llround(*b)),
          .valid = true};
}

// The design-system colours a Modelica icon may keep: the same six domain roles the canvas uses.
struct NamedColour {
  const char* token;
  int r;
  int g;
  int b;
};
constexpr NamedColour kColours[] = {
    {"electrical", 37, 99, 235}, {"translational", 21, 128, 61}, {"thermal", 185, 28, 28},
    {"fluid", 2, 132, 199},      {"magnetic", 194, 65, 12},      {"rotational", 107, 114, 128},
};

std::string nearest_colour(const Rgb& c) {
  int best = -1;
  const char* token = "ink";
  for (const auto& colour : kColours) {
    const int dr = c.r - colour.r;
    const int dg = c.g - colour.g;
    const int db = c.b - colour.b;
    const int d = dr * dr + dg * dg + db * db;
    if (best < 0 || d < best) {
      best = d;
      token = colour.token;
    }
  }
  return token;
}

// The role a colour is exactly: what set_icon writes for a role reads back as it, rotational's grey too (#447).
const char* role_of(const Rgb& c) {
  for (const auto& colour : kColours)
    if (c.r == colour.r && c.g == colour.g && c.b == colour.b) return colour.token;
  return nullptr;
}

// Never returns "signal" (reserved for live run state). A saturated colour keeps its domain role;
// greys still quantise to ink or muted.
std::string quantise_stroke(const Rgb& c) {
  if (!c.valid) return "ink";
  if (const char* role = role_of(c)) return role;
  const double lum =
      0.299 * static_cast<double>(c.r) + 0.587 * static_cast<double>(c.g) + 0.114 * static_cast<double>(c.b);
  const int max_c = std::max({c.r, c.g, c.b});
  const int min_c = std::min({c.r, c.g, c.b});
  const int chroma = max_c - min_c;
  if (chroma > 40) return nearest_colour(c);
  if ((chroma <= 30 && lum >= 100.0) || lum >= 180.0) return "muted";
  return "ink";
}

std::string quantise_fill(const Rgb& c, std::string_view pattern, ImportNotice& notice) {
  const std::string p = trim(pattern);
  if (p.empty() || p == "None" || p.ends_with(".None")) return "none";
  if (p != "Solid" && !p.ends_with(".Solid")) ++notice.simplified;
  if (!c.valid) return "raised";
  if (const char* role = role_of(c)) return role;
  const int max_c = std::max({c.r, c.g, c.b});
  const int min_c = std::min({c.r, c.g, c.b});
  if (max_c - min_c > 40) return nearest_colour(c);
  const double lum =
      0.299 * static_cast<double>(c.r) + 0.587 * static_cast<double>(c.g) + 0.114 * static_cast<double>(c.b);
  if (lum < 85.0) return "ink";
  if (lum >= 220.0) return "raised";
  return "sunken";
}

std::string quantise_weight(double thickness) {
  if (thickness >= 0.5) return "wire";
  if (thickness >= 0.25) return "normal";
  return "thin";
}

std::string quantise_dash(std::string_view pattern) {
  const std::string p = trim(pattern);
  if (p.find("DashDot") != std::string::npos) return "dashdot";
  if (p.find("Dash") != std::string::npos) return "dash";
  if (p.find("Dot") != std::string::npos) return "dot";
  return "solid";
}

bool is_line_none(std::string_view pattern) {
  const std::string p = trim(pattern);
  return p == "None" || p.ends_with(".None");
}

int snap5(double v) {
  const int s = static_cast<int>(std::llround(v / 5.0)) * 5;
  return std::clamp(s, 0, 100);
}

std::array<int, 2> map_point(double lx, double ly, double ox, double oy, double rot_deg, const IconExtent& ext) {
  const double rad = rot_deg * (std::numbers::pi / 180.0);
  const double c = std::cos(rad);
  const double s = std::sin(rad);
  const double wx = ox + lx * c - ly * s;
  const double wy = oy + lx * s + ly * c;

  const double ex1 = std::min(ext.x1, ext.x2);
  const double ex2 = std::max(ext.x1, ext.x2);
  const double ey1 = std::min(ext.y1, ext.y2);
  const double ey2 = std::max(ext.y1, ext.y2);
  const double w = (ex2 - ex1 > 1e-6) ? (ex2 - ex1) : 200.0;
  const double h = (ey2 - ey1 > 1e-6) ? (ey2 - ey1) : 200.0;

  const double ux = ((wx - ex1) / w) * 100.0;
  const double uy = ((ey2 - wy) / h) * 100.0;
  return {snap5(ux), snap5(uy)};
}

bool parse_vec2(const OmValue& v, double& x, double& y) {
  if (!v.is_list || v.size() < 2) return false;
  const auto px = parse_num(v[0].atom);
  const auto py = parse_num(v[1].atom);
  if (!px || !py) return false;
  x = *px;
  y = *py;
  return true;
}

bool parse_box(const OmValue& v, double& x1, double& y1, double& x2, double& y2) {
  if (!v.is_list || v.size() < 2) return false;
  return parse_vec2(v[0], x1, y1) && parse_vec2(v[1], x2, y2);
}

std::map<std::string, OmValue> named_args(const OmValue& args) {
  std::map<std::string, OmValue> out;
  for (const auto& item : args.items) {
    if (item.is_string) continue;
    if (auto kv = split_named(item.atom)) {
      try {
        out.emplace(kv->first, parse_value(kv->second));
      } catch (...) {}
    }
  }
  return out;
}

const OmValue* arg_at(const OmValue& args, const std::map<std::string, OmValue>& named, std::string_view key,
                      std::size_t pos) {
  if (auto it = named.find(std::string(key)); it != named.end()) return &it->second;
  if (pos < args.size() && (args[pos].is_string || !split_named(args[pos].atom))) return &args[pos];
  return nullptr;
}

std::string substitute_text_params(std::string_view raw, bool& has_param) {
  std::string out;
  for (std::size_t i = 0; i < raw.size(); ++i) {
    if (raw[i] == '%' && i + 1 < raw.size()) {
      if (raw[i + 1] == '%') {
        out += '%';
        ++i;
        continue;
      }
      if (std::isalpha(static_cast<unsigned char>(raw[i + 1])) || raw[i + 1] == '_') {
        std::size_t j = i + 1;
        while (j < raw.size() && (std::isalnum(static_cast<unsigned char>(raw[j])) || raw[j] == '_')) ++j;
        const std::string_view param = raw.substr(i + 1, j - (i + 1));
        out += '{';
        out += param;
        out += '}';
        has_param = true;
        i = j - 1;
        continue;
      }
    }
    out += raw[i];
  }
  return out;
}

// Whether the font `name` of a Text has letters of one width
bool is_mono(std::string_view name) {
  return std::ranges::any_of(std::array<std::string_view, 3>{"Mono", "mono", "Courier"},
                             [&](std::string_view part) { return name.find(part) != std::string_view::npos; });
}

double nearest_font_size(double modelica_pt, double box_h_100, bool has_param) {
  constexpr std::array<double, 5> kSizes = {12.0, 12.5, 13.0, 15.0, 30.0};
  double target = modelica_pt;
  if (target <= 0.0) {
    if (has_param) return 12.0;
    target = std::clamp(box_h_100 * 0.35, 12.0, 30.0);
  }
  double best = kSizes[0];
  double best_diff = std::abs(target - best);
  for (const double s : kSizes) {
    const double d = std::abs(target - s);
    if (d < best_diff) {
      best = s;
      best_diff = d;
    }
  }
  return best;
}

void attach_style(nlohmann::json& prim, const std::string& stroke, const std::string& weight, const std::string& dash,
                  const std::string& fill, bool allow_fill) {
  if (stroke != "ink") prim["stroke"] = stroke;
  if (weight != "normal") prim["weight"] = weight;
  if (dash != "solid") prim["dash"] = dash;
  if (allow_fill && fill != "none") prim["fill"] = fill;
}

IconExtent extract_extent(const OmValue& icon_anno, IconExtent fallback) {
  if (!icon_anno.is_list || icon_anno.size() < 4) return fallback;
  const auto x1 = parse_num(icon_anno[0].atom);
  const auto y1 = parse_num(icon_anno[1].atom);
  const auto x2 = parse_num(icon_anno[2].atom);
  const auto y2 = parse_num(icon_anno[3].atom);
  if (x1 && y1 && x2 && y2) return {.x1 = *x1, .y1 = *y1, .x2 = *x2, .y2 = *y2};
  return fallback;
}

const OmValue* extract_graphics_list(const OmValue& icon_anno) {
  if (!icon_anno.is_list) return nullptr;
  // class_graphics gives a 9-tuple with the graphics list at [8]; also accept a direct list of graphics.
  if (icon_anno.size() >= 9 && icon_anno[8].is_list) return &icon_anno[8];
  for (const auto& item : icon_anno.items) {
    if (!item.atom.empty() && parse_call(item.atom).has_value()) return &icon_anno;
  }
  return nullptr;
}

// One graphic record kept whole for `icon_art`: Modelica coordinates, RGB, enum names without
// their type ("FillPattern.Solid" -> "Solid"). A `visible` that is an expression is kept as text.
std::optional<nlohmann::json> art_graphic(const OmValue& raw_item) {
  bool had_dyn = false;
  const OmValue item = strip_dynamic_select(raw_item, had_dyn);
  auto call = parse_call(item.atom);
  if (!call) return std::nullopt;
  const std::string& kind = call->first;
  if (kind != "Line" && kind != "Polygon" && kind != "Rectangle" && kind != "Ellipse" && kind != "Text")
    return std::nullopt;
  const OmValue& args = call->second;
  const auto named = named_args(args);
  const auto at = [&](std::string_view key, std::size_t pos) { return arg_at(args, named, key, pos); };
  const auto en = [](const OmValue* v, std::string fallback) {
    if (!v) return fallback;
    const std::string t = trim(v->atom);
    const auto dot = t.rfind('.');
    return dot == std::string::npos ? t : t.substr(dot + 1);
  };
  const auto num = [&](std::string_view key, std::size_t pos, double fallback) {
    const OmValue* v = at(key, pos);
    return v ? parse_num(v->atom).value_or(fallback) : fallback;
  };
  const auto rgb = [&](std::string_view key, std::size_t pos) -> nlohmann::json {
    const OmValue* v = at(key, pos);
    const Rgb c = v ? parse_rgb(*v) : Rgb{};
    return c.valid ? nlohmann::json::array({c.r, c.g, c.b}) : nlohmann::json(nullptr);
  };
  const auto points = [&](std::string_view key, std::size_t pos) {
    nlohmann::json out = nlohmann::json::array();
    if (const OmValue* v = at(key, pos); v && v->is_list)
      for (const auto& pv : v->items) {
        double x = 0.0;
        double y = 0.0;
        if (parse_vec2(pv, x, y)) out.push_back({x, y});
      }
    return out;
  };
  const auto box = [&](std::string_view key, std::size_t pos) -> std::optional<nlohmann::json> {
    double x1 = 0.0, y1 = 0.0, x2 = 0.0, y2 = 0.0;
    const OmValue* v = at(key, pos);
    if (!v || !parse_box(*v, x1, y1, x2, y2)) return std::nullopt;
    return nlohmann::json::array({x1, y1, x2, y2});
  };

  nlohmann::json g = {{"t", kind}};
  if (const OmValue* vis = at("visible", 0)) {
    const std::string v = trim(vis->atom);
    if (v == "false") return std::nullopt;
    if (!v.empty() && v != "true") g["visible"] = v;
  }
  double ox = 0.0, oy = 0.0;
  if (const OmValue* o = at("origin", 1)) parse_vec2(*o, ox, oy);
  if (ox != 0.0 || oy != 0.0) g["origin"] = {ox, oy};
  if (const double rot = num("rotation", 2, 0.0); rot != 0.0) g["rotation"] = rot;

  if (kind == "Line") {
    g["points"] = points("points", 3);
    if (g["points"].size() < 2) return std::nullopt;
    g["color"] = rgb("color", 4);
    g["pattern"] = en(at("pattern", 5), "Solid");
    g["thickness"] = num("thickness", 6, 0.25);
    if (const OmValue* a = at("arrow", 7); a && a->is_list && a->size() == 2)
      g["arrow"] = {en(&(*a)[0], "None"), en(&(*a)[1], "None")};
    g["arrowSize"] = num("arrowSize", 8, 3.0);
    g["smooth"] = en(at("smooth", 9), "None");
    return g;
  }
  g["lineColor"] = rgb("lineColor", 3);
  g["fillColor"] = rgb("fillColor", 4);
  g["pattern"] = en(at("pattern", 5), "Solid");
  g["fillPattern"] = en(at("fillPattern", 6), "None");
  g["thickness"] = num("thickness", 7, 0.25);
  if (kind == "Polygon") {
    g["points"] = points("points", 8);
    if (g["points"].size() < 2) return std::nullopt;
    g["smooth"] = en(at("smooth", 9), "None");
  } else if (kind == "Rectangle") {
    const auto b = box("extent", 9);
    if (!b) return std::nullopt;
    g["extent"] = *b;
    g["radius"] = num("radius", 10, 0.0);
  } else if (kind == "Ellipse") {
    const auto b = box("extent", 8);
    if (!b) return std::nullopt;
    g["extent"] = *b;
    g["startAngle"] = num("startAngle", 9, 0.0);
    g["endAngle"] = num("endAngle", 10, 360.0);
    g["closure"] = en(at("closure", 11), "Chord");
  } else {  // Text
    const auto b = box("extent", 8);
    const OmValue* txt = at("textString", 9);
    if (!b || !txt) return std::nullopt;
    g["extent"] = *b;
    g["text"] = txt->is_string ? txt->atom : unquote_all(txt->atom);
    g["fontSize"] = num("fontSize", 10, 0.0);
    g["textColor"] = rgb("textColor", 11);
    if (const OmValue* font = at("fontName", 12); font && is_mono(font->atom)) g["font"] = "mono";
    g["align"] = en(at("horizontalAlignment", 14), "Center");
  }
  return g;
}

}  // namespace

nlohmann::json quantise_icon(const std::vector<OmValue>& icon_annotations, const std::vector<IconPort>& ports,
                             ImportNotice& notice, IconExtent* out_extent, bool as_written) {
  IconExtent final_ext{};
  for (const auto& anno : icon_annotations) final_ext = extract_extent(anno, final_ext);
  if (out_extent) *out_extent = final_ext;

  const double ext_w = std::abs(final_ext.x2 - final_ext.x1);
  const double ext_h = std::abs(final_ext.y2 - final_ext.y1);
  int plate_w = 1;
  int plate_h = 1;
  if (ext_h > 1e-6 && (ext_w / ext_h) >= 1.75 - 1e-9) {
    plate_w = 2;
    plate_h = 1;
  } else if (ext_w > 1e-6 && (ext_h / ext_w) >= 1.75 - 1e-9) {
    plate_w = 1;
    plate_h = 2;
  }

  nlohmann::json g = nlohmann::json::array();
  // `as_written` keeps beside each graphic the colours its tokens stand for and the annotation it is of, for with_icon.
  std::size_t layer = 0;
  const auto add = [&](nlohmann::json prim, const Rgb& line, const Rgb& fill) {
    if (as_written) {
      nlohmann::json written = nlohmann::json::object();
      if (line.valid && quantise_stroke(line) == prim.value("stroke", "ink"))
        written["stroke"] = {line.r, line.g, line.b};
      const std::string filled = prim.value("fill", "none");  // an unfilled graphic's fill colour shows nowhere
      ImportNotice unused;
      if (fill.valid && (filled == "none" || quantise_fill(fill, "Solid", unused) == filled))
        written["fill"] = {fill.r, fill.g, fill.b};
      prim["written"] = std::move(written);
      prim["layer"] = layer;
    }
    g.push_back(std::move(prim));
  };

  for (const auto& anno : icon_annotations) {
    layer = static_cast<std::size_t>(&anno - icon_annotations.data());
    const IconExtent ext = extract_extent(anno, final_ext);
    const double cur_ext_w = (std::abs(ext.x2 - ext.x1) > 1e-6) ? std::abs(ext.x2 - ext.x1) : 200.0;
    const OmValue* glist = extract_graphics_list(anno);
    if (!glist) continue;

    for (const auto& raw_item : glist->items) {
      bool had_dyn = false;
      const OmValue item = strip_dynamic_select(raw_item, had_dyn);
      if (had_dyn) {
        notice.dropped.push_back("DynamicSelect");
        ++notice.simplified;
      }

      auto call = parse_call(item.atom);
      if (!call) continue;
      const std::string& kind = call->first;
      const OmValue& args = call->second;

      if (kind == "Bitmap") {
        notice.dropped.push_back("Bitmap");
        ++notice.simplified;
        continue;
      }

      const auto named = named_args(args);
      if (const OmValue* vis = arg_at(args, named, "visible", 0)) {
        if (trim(vis->atom) == "false") continue;
      }

      double ox = 0.0;
      double oy = 0.0;
      if (const OmValue* orig = arg_at(args, named, "origin", 1)) parse_vec2(*orig, ox, oy);
      double rot = 0.0;
      if (const OmValue* r = arg_at(args, named, "rotation", 2)) rot = parse_num(r->atom).value_or(0.0);

      if (kind == "Line") {
        // Line(vis[0], orig[1], rot[2], points[3], color[4], pattern[5], thickness[6], arrow[7], arrowSize[8], smooth[9])
        const OmValue* pts = arg_at(args, named, "points", 3);
        if (!pts || !pts->is_list) continue;
        Rgb col{};
        if (const OmValue* c = arg_at(args, named, "color", 4)) col = parse_rgb(*c);
        std::string pat = "LinePattern.Solid";
        if (const OmValue* p = arg_at(args, named, "pattern", 5)) pat = p->atom;
        if (is_line_none(pat)) continue;
        double thick = 0.25;
        if (const OmValue* th = arg_at(args, named, "thickness", 6)) thick = parse_num(th->atom).value_or(0.25);
        if (const OmValue* sm = arg_at(args, named, "smooth", 9)) {
          if (sm->atom.find("Bezier") != std::string::npos) ++notice.simplified;
        }

        nlohmann::json p_arr = nlohmann::json::array();
        std::optional<std::array<int, 2>> prev;
        for (const auto& pv : pts->items) {
          double lx = 0.0;
          double ly = 0.0;
          if (!parse_vec2(pv, lx, ly)) continue;
          const auto mapped = map_point(lx, ly, ox, oy, rot, ext);
          if (!prev || *prev != mapped) {
            p_arr.push_back({mapped[0], mapped[1]});
            prev = mapped;
          }
        }
        if (p_arr.size() < 2) {
          if (pts->size() >= 2) ++notice.simplified;
          continue;
        }
        nlohmann::json prim = {{"t", "line"}, {"p", std::move(p_arr)}};
        attach_style(prim, quantise_stroke(col), quantise_weight(thick), quantise_dash(pat), "none", false);
        add(std::move(prim), col, {});
        continue;
      }

      // Shared style positions for Polygon / Rectangle / Ellipse / Text:
      // lineColor[3], fillColor[4], pattern[5], fillPattern[6], lineThickness[7]
      Rgb line_col{};
      if (const OmValue* lc = arg_at(args, named, "lineColor", 3)) line_col = parse_rgb(*lc);
      Rgb fill_col{};
      if (const OmValue* fc = arg_at(args, named, "fillColor", 4)) fill_col = parse_rgb(*fc);
      std::string line_pat = "LinePattern.Solid";
      if (const OmValue* lp = arg_at(args, named, "pattern", 5)) line_pat = lp->atom;
      std::string fill_pat = "FillPattern.None";
      if (const OmValue* fp = arg_at(args, named, "fillPattern", 6)) fill_pat = fp->atom;
      double thick = 0.25;
      if (const OmValue* th = arg_at(args, named, "lineThickness", 7)) thick = parse_num(th->atom).value_or(0.25);

      if (kind == "Polygon") {
        // Polygon(..., thickness[7], points[8], smooth[9])
        const OmValue* pts = arg_at(args, named, "points", 8);
        if (!pts || !pts->is_list) continue;
        if (const OmValue* sm = arg_at(args, named, "smooth", 9)) {
          if (sm->atom.find("Bezier") != std::string::npos) ++notice.simplified;
        }
        const std::string fill = quantise_fill(fill_col, fill_pat, notice);
        if (is_line_none(line_pat) && fill == "none") continue;
        const std::string stroke =
            is_line_none(line_pat) ? (fill == "ink" ? "ink" : "muted") : quantise_stroke(line_col);
        const std::string weight = is_line_none(line_pat) ? "thin" : quantise_weight(thick);

        std::vector<std::array<int, 2>> pts_vec;
        for (const auto& pv : pts->items) {
          double lx = 0.0;
          double ly = 0.0;
          if (!parse_vec2(pv, lx, ly)) continue;
          const auto mapped = map_point(lx, ly, ox, oy, rot, ext);
          if (pts_vec.empty() || pts_vec.back() != mapped) pts_vec.push_back(mapped);
        }
        if (pts_vec.size() >= 3 && pts_vec.back() == pts_vec.front()) pts_vec.pop_back();
        if (pts_vec.size() < 2) {
          if (pts->size() >= 2) ++notice.simplified;
          continue;
        }
        nlohmann::json p_arr = nlohmann::json::array();
        for (const auto& pt : pts_vec) p_arr.push_back({pt[0], pt[1]});
        nlohmann::json prim = {{"t", "poly"}, {"p", std::move(p_arr)}};
        attach_style(prim, stroke, weight, quantise_dash(line_pat), fill, true);
        add(std::move(prim), line_col, fill_col);
        continue;
      }

      if (kind == "Rectangle") {
        // Rectangle(..., thickness[7], borderPattern[8], extent[9], radius[10])
        const OmValue* box = arg_at(args, named, "extent", 9);
        double bx1 = 0.0;
        double by1 = 0.0;
        double bx2 = 0.0;
        double by2 = 0.0;
        if (!box || !parse_box(*box, bx1, by1, bx2, by2)) continue;
        if (const OmValue* bp = arg_at(args, named, "borderPattern", 8)) {
          const std::string bpat = trim(bp->atom);
          if (!bpat.empty() && bpat != "None" && !bpat.ends_with(".None")) ++notice.simplified;
        }
        double radius = 0.0;
        if (const OmValue* rad = arg_at(args, named, "radius", 10)) radius = parse_num(rad->atom).value_or(0.0);

        const std::string fill = quantise_fill(fill_col, fill_pat, notice);
        if (is_line_none(line_pat) && fill == "none") continue;
        const std::string stroke =
            is_line_none(line_pat) ? (fill == "ink" ? "ink" : "muted") : quantise_stroke(line_col);
        const std::string weight = is_line_none(line_pat) ? "thin" : quantise_weight(thick);

        const auto p0 = map_point(bx1, by1, ox, oy, rot, ext);
        const auto p1 = map_point(bx2, by2, ox, oy, rot, ext);
        const int rx = std::min(p0[0], p1[0]);
        const int ry = std::min(p0[1], p1[1]);
        const int rw = std::abs(p1[0] - p0[0]);
        const int rh = std::abs(p1[1] - p0[1]);
        if (rw == 0 && rh == 0) {
          ++notice.simplified;
          continue;
        }

        nlohmann::json prim = {{"t", "rect"}, {"x", rx}, {"y", ry}, {"w", rw}, {"h", rh}};
        const double scaled_r = (radius / cur_ext_w) * 100.0;
        if (scaled_r >= 5.0) prim["corner"] = "md";
        else if (scaled_r > 0.0) prim["corner"] = "sm";
        attach_style(prim, stroke, weight, quantise_dash(line_pat), fill, true);
        add(std::move(prim), line_col, fill_col);
        continue;
      }

      if (kind == "Ellipse") {
        // Ellipse(..., thickness[7], extent[8], startAngle[9], endAngle[10], closure[11])
        const OmValue* box = arg_at(args, named, "extent", 8);
        double bx1 = 0.0;
        double by1 = 0.0;
        double bx2 = 0.0;
        double by2 = 0.0;
        if (!box || !parse_box(*box, bx1, by1, bx2, by2)) continue;
        double a0 = 0.0;
        double a1 = 360.0;
        if (const OmValue* sa = arg_at(args, named, "startAngle", 9)) a0 = parse_num(sa->atom).value_or(0.0);
        if (const OmValue* ea = arg_at(args, named, "endAngle", 10)) a1 = parse_num(ea->atom).value_or(360.0);

        const std::string fill = quantise_fill(fill_col, fill_pat, notice);
        if (is_line_none(line_pat) && fill == "none") continue;
        const std::string stroke =
            is_line_none(line_pat) ? (fill == "ink" ? "ink" : "muted") : quantise_stroke(line_col);
        const std::string weight = is_line_none(line_pat) ? "thin" : quantise_weight(thick);

        const auto p0 = map_point(bx1, by1, ox, oy, rot, ext);
        const auto p1 = map_point(bx2, by2, ox, oy, rot, ext);
        int rx = std::min(p0[0], p1[0]);
        int ry = std::min(p0[1], p1[1]);
        int rw = std::abs(p1[0] - p0[0]);
        int rh = std::abs(p1[1] - p0[1]);
        if (rw == 0 && std::abs(bx2 - bx1) > 1e-6) {
          rw = 5;
          if (rx + rw > 100) rx = 95;
        }
        if (rh == 0 && std::abs(by2 - by1) > 1e-6) {
          rh = 5;
          if (ry + rh > 100) ry = 95;
        }
        if (rw == 0 && rh == 0) {
          ++notice.simplified;
          continue;
        }

        const bool full = std::abs(std::abs(a1 - a0) - 360.0) < 1e-3 || std::abs(a1 - a0) >= 360.0;
        nlohmann::json prim;
        if (full) {
          prim = {{"t", "ellipse"}, {"x", rx}, {"y", ry}, {"w", rw}, {"h", rh}};
          attach_style(prim, stroke, weight, quantise_dash(line_pat), fill, true);
        } else {
          prim = {{"t", "arc"}, {"x", rx}, {"y", ry}, {"w", rw}, {"h", rh}, {"a0", a0 + rot}, {"a1", a1 + rot}};
          attach_style(prim, stroke, weight, quantise_dash(line_pat), "none", false);
        }
        add(std::move(prim), line_col, fill_col);
        continue;
      }

      if (kind == "Text") {
        // Text(..., thickness[7], extent[8], textString[9], fontSize[10], textColor[11], fontName[12], ...)
        const OmValue* box = arg_at(args, named, "extent", 8);
        const OmValue* txt = arg_at(args, named, "textString", 9);
        double bx1 = 0.0;
        double by1 = 0.0;
        double bx2 = 0.0;
        double by2 = 0.0;
        if (!box || !txt || !parse_box(*box, bx1, by1, bx2, by2)) continue;

        const std::string raw_s = txt->is_string ? txt->atom : unquote_all(txt->atom);
        const std::string trimmed_s = trim(raw_s);
        // `%name` is the external instance label, already rendered by CompactBlock's plate caption.
        if (trimmed_s.empty() || trimmed_s == "%name") continue;

        bool has_param = false;
        const std::string s = substitute_text_params(raw_s, has_param);

        const auto center = map_point(0.5 * (bx1 + bx2), 0.5 * (by1 + by2), ox, oy, rot, ext);
        const double cur_ext_h = (std::abs(ext.y2 - ext.y1) > 1e-6) ? std::abs(ext.y2 - ext.y1) : 200.0;
        const double box_h_100 = (std::abs(by2 - by1) / cur_ext_h) * 100.0;

        double font_pt = 0.0;
        if (const OmValue* fs_arg = arg_at(args, named, "fontSize", 10))
          font_pt = parse_num(fs_arg->atom).value_or(0.0);
        const double tok_size = nearest_font_size(font_pt, box_h_100, has_param);

        Rgb txt_col{};
        if (const OmValue* tc = arg_at(args, named, "textColor", 11)) txt_col = parse_rgb(*tc);
        const std::string stroke = txt_col.valid ? quantise_stroke(txt_col) : quantise_stroke(line_col);

        std::string font = has_param ? "mono" : "sans";
        if (const OmValue* fn = arg_at(args, named, "fontName", 12)) {
          const std::string fname = fn->is_string ? fn->atom : unquote_all(fn->atom);
          if (!fname.empty()) font = is_mono(fname) ? "mono" : "sans";
        }

        nlohmann::json prim = {{"t", "text"}, {"x", center[0]}, {"y", center[1]}, {"s", s}};
        if (font != "sans") prim["font"] = font;
        if (std::abs(tok_size - std::round(tok_size)) < 1e-9) {
          const int int_size = static_cast<int>(std::llround(tok_size));
          if (int_size != 12) prim["size"] = int_size;
        } else {
          prim["size"] = tok_size;
        }
        if (stroke != "ink") prim["stroke"] = stroke;
        add(std::move(prim), txt_col.valid ? txt_col : line_col, {});
        continue;
      }

      // Unknown graphic record
      notice.dropped.push_back(kind);
      ++notice.simplified;
    }
  }

  nlohmann::json icon = nlohmann::json::object();
  if (plate_w != 1) icon["w"] = plate_w;
  if (plate_h != 1) icon["h"] = plate_h;
  icon["g"] = std::move(g);
  if (!ports.empty()) {
    nlohmann::json p_arr = nlohmann::json::array();
    for (const auto& p : ports) p_arr.push_back(to_json(p));
    icon["ports"] = std::move(p_arr);
  }
  return icon;
}

namespace {

std::set<std::string> loaded_top_classes(Omc& omc) {
  std::set<std::string> out;
  for (const auto& v : parse_value(omc.call("getClassNames()")).items) {
    if (!v.atom.empty()) out.insert(v.atom);
  }
  return out;
}

void ensure_msl_if_needed(Omc& omc, std::string_view text) {
  if (text.find("Modelica") == std::string_view::npos) return;
  if (!loaded_top_classes(omc).contains("Modelica")) {
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    if (trim(omc.call("loadModel(Modelica)")) != "true") {
      throw OmcError("loadModel(Modelica) failed: " + omc.errors());
    }
  }
}

// The icons `cls` draws, its bases' first. True when the last is its own.
bool collect_icon_hierarchy(Omc& omc, const std::string& cls, std::set<std::string>& visited,
                            std::vector<OmValue>& icons) {
  if (!visited.insert(cls).second) return false;
  const OmValue bases = parse_value(omc.call("getInheritedClasses(" + cls + ")"));
  for (const auto& b : bases.items) {
    if (b.atom.empty()) continue;
    std::string base = trim(b.atom);
    // Qualify relative base name if needed
    const std::string r = unquote_all(parse_value(omc.call("getClassRestriction(" + base + ")")).atom);
    if (r.empty() || r.find("Error") != std::string::npos) {
      std::string prefix = cls;
      while (!prefix.empty()) {
        const std::string cand = prefix + "." + base;
        const std::string cr = unquote_all(parse_value(omc.call("getClassRestriction(" + cand + ")")).atom);
        if (!cr.empty() && cr.find("Error") == std::string::npos) {
          base = cand;
          break;
        }
        const auto dot = prefix.rfind('.');
        if (dot == std::string::npos) break;
        prefix.erase(dot);
      }
    }
    collect_icon_hierarchy(omc, base, visited, icons);
  }
  const OmValue anno = parse_value(class_graphics(omc, cls, "Icon"));
  if (!anno.is_list || anno.items.empty()) return false;
  icons.push_back(anno);
  return true;
}

std::string sniff_first_class(const std::string& mo_text) {
  std::istringstream in(mo_text);
  std::string tok;
  while (in >> tok) {
    if (tok == "within") {
      std::getline(in, tok, ';');
      continue;
    }
    if (tok == "model" || tok == "block" || tok == "connector" || tok == "class") {
      std::string name;
      if (in >> name) {
        while (!name.empty() && !std::isalnum(static_cast<unsigned char>(name.back())) && name.back() != '_')
          name.pop_back();
        if (!name.empty()) return name;
      }
    }
  }
  return {};
}

}  // namespace

ImportedModel import_class(Omc& omc, std::string_view class_name) {
  const std::string cls = trim(class_name);
  if (cls.empty()) throw OmcError("empty Modelica class name");
  ensure_msl_if_needed(omc, cls);

  {
    const auto turn = omc.alone();  // a refusal's reason is read by a second call
    const std::string r = unquote_all(parse_value(omc.call("getClassRestriction(" + cls + ")")).atom);
    if (r.empty() || r.find("Error") != std::string::npos) {
      const std::string err = omc.errors();
      throw OmcError("no Modelica class \"" + cls + "\"" + (err.empty() ? "" : ": " + err));
    }
  }

  ImportedModel out;
  out.model = cls;

  std::set<std::string> visited;
  std::vector<OmValue> icon_annos;
  const bool own = collect_icon_hierarchy(omc, cls, visited, icon_annos);
  if (const std::size_t bases = icon_annos.size() - (own ? 1 : 0); bases > 0) {
    ImportNotice unused;
    const nlohmann::json written = quantise_icon(icon_annos, {}, unused, nullptr, true);
    for (const nlohmann::json& shape : written["g"])
      if (shape["layer"] < bases) out.bases.push_back(shape["written"]);
  }

  IconExtent extent{};
  for (const auto& anno : icon_annos) extent = extract_extent(anno, extent);

  resolve_connectors(omc, cls, out.raw_ports, out.connectors, out.notice);
  const std::vector<IconPort> ports = quantise_ports(out.raw_ports, out.notice, extent);
  out.icon = quantise_icon(icon_annos, ports, out.notice, &extent);
  out.art = icon_art(icon_annos);
  out.extent = extent;
  return out;
}

ImportedModel import_model(Omc& omc, const fs::path& source, std::string_view class_name) {
  if (source.empty()) return import_class(omc, class_name);
  if (!fs::is_regular_file(source)) throw OmcError("no such file: " + source.string());

  std::ifstream in = open_file(source);
  std::ostringstream buf;
  buf << in.rdbuf();
  const std::string mo_text = buf.str();

  ensure_msl_if_needed(omc, mo_text);
  const std::set<std::string> before = loaded_top_classes(omc);
  load_class_file(omc, source);  // its package first, when it is in one

  std::string target = trim(class_name);
  // In a package the file's class is `Pkg.….Name`, not the fresh top-level `Pkg`.
  if (target.empty() && fs::exists(fs::absolute(source).parent_path() / "package.mo"))
    target = class_in_file(omc, fs::absolute(source));
  if (target.empty()) {
    std::vector<std::string> fresh;
    for (const auto& n : loaded_top_classes(omc))
      if (!before.contains(n)) fresh.push_back(n);
    if (fresh.size() == 1) {
      target = fresh.front();
    } else if (fresh.empty()) {
      target = sniff_first_class(mo_text);
    }
    if (target.empty()) {
      std::string list;
      for (const auto& n : fresh) list += " " + n;
      throw OmcError(fresh.empty() ? "no class found in " + source.string() : "pick one with --class:" + list);
    }
  }
  for (const fs::path& beside : load_named(omc)) ensure_msl_if_needed(omc, read_whole(beside));
  return import_class(omc, target);
}

}  // namespace articula

namespace articula {

namespace {

using nlohmann::json;

// getModelInstanceAnnotation's JSON for a value or an expression, written as Modelica.
std::string modelica_text(const json& e) {
  const auto joined = [](const json& list) {
    std::string out;
    for (const json& item : list) out += (&item == &list.front() ? "" : ", ") + modelica_text(item);
    return out;
  };
  if (e.is_string()) return quote(e.get<std::string>());
  if (e.is_array()) return "{" + joined(e) + "}";
  if (!e.is_object()) return e.dump();  // a number, true or false
  const std::string kind = e.value("$kind", "");
  const auto part = [&](const char* key) { return e.contains(key) ? modelica_text(e[key]) : std::string(); };
  if (kind == "enum") return e.value("name", "");
  if (kind == "record") return e.value("name", "") + "(" + joined(e.value("elements", json::array())) + ")";
  if (kind == "call") return e.value("name", "") + "(" + joined(e.value("arguments", json::array())) + ")";
  if (kind == "unary_op") return e.value("op", "") + (e.value("op", "") == "not" ? " " : "") + part("exp");
  if (kind == "binary_op") return part("lhs") + " " + e.value("op", "") + " " + part("rhs");
  if (kind == "if") return "if " + part("condition") + " then " + part("true") + " else " + part("false");
  if (kind == "cref") {
    std::string out;
    for (const json& p : e.value("parts", json::array())) {
      out += (out.empty() ? "" : ".") + p.value("name", "");
      if (p.contains("subscripts")) out += "[" + joined(p["subscripts"]) + "]";
    }
    return out;
  }
  for (const auto& [key, value] : e.items())  // a named argument: {"$kind": "named_arg", "<name>": value}
    if (key != "$kind") return key + " = " + modelica_text(value);
  return "";
}

// The list omc answers `expr` with; none where it answers with something else.
std::vector<OmValue> list_from(Omc& omc, const std::string& expr) {
  const std::string said = omc.call(expr);
  return said.starts_with("{") ? parse_value(said).items : std::vector<OmValue>{};
}

// The type of `cls`'s component `name`, its own or inherited; "" without one.
std::string component_type(Omc& omc, const std::string& cls, const std::string& name, int depth) {
  for (const OmValue& c : list_from(omc, "getComponents(" + cls + ")"))
    if (c.size() > 1 && c[1].atom == name) return c[0].atom;
  if (depth > 8) return "";
  for (const OmValue& base : list_from(omc, "getInheritedClasses(" + cls + ")"))
    if (const std::string type = component_type(omc, base.atom, name, depth + 1); !type.empty()) return type;
  return "";
}

// What `cls` says its parameter `name` is, as written: its binding or else its `start`, its own or what an `extends`
// gives it, else its base's; "" without one.
std::string parameter_default(Omc& omc, const std::string& cls, const std::string& name, int depth) {
  const std::string own = parse_value(omc.call("getParameterValue(" + cls + ", " + quote(name) + ")")).atom;
  if (!own.empty() || depth > 8) return own;
  const std::string from = parse_value(omc.call("getComponentModifierValue(" + cls + ", " + name + ".start)")).atom;
  if (!from.empty()) return from;
  for (const OmValue& base : list_from(omc, "getInheritedClasses(" + cls + ")")) {
    const std::string at = "(" + cls + ", " + base.atom + ", " + name + ")";
    // as written, not quoted
    if (const std::string given = trim(omc.call("getExtendsModifierValue" + at)); !given.empty() && given != "\"\"")
      return given;
    if (const std::string inherited = parameter_default(omc, base.atom, name, depth + 1); !inherited.empty())
      return inherited;
  }
  return "";
}

bool number(const std::string& text) {
  char* end = nullptr;
  std::strtod(text.c_str(), &end);
  return !text.empty() && *end == '\0';
}

// `text`, a name or a parameter's binding, under `cls`'s parameter defaults, as a literal: true, false, a number or an
// enumeration's literal; nullopt where it takes more than names and `not` to say.
std::optional<std::string> literal_of(Omc& omc, const std::string& cls, std::string text, int depth) {
  text = trim(text);
  if (text == "true" || text == "false" || number(text)) return text;
  if (depth > 8) return std::nullopt;
  if (text.starts_with("not ")) {
    const auto v = literal_of(omc, cls, text.substr(4), depth + 1);
    if (v != "true" && v != "false") return std::nullopt;
    return *v == "true" ? "false" : "true";
  }
  if (text.empty() ||
      text.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.") != std::string::npos)
    return std::nullopt;
  const std::size_t dot = text.find('.');
  if (dot == std::string::npos) return literal_of(omc, cls, parameter_default(omc, cls, text, 0), depth + 1);
  // a component's parameter (`system.allowFlowReversal`), else an enumeration's literal (`Types.Init.NoInit`)
  if (const std::string type = component_type(omc, cls, text.substr(0, dot), 0); !type.empty())
    return literal_of(omc, type, text.substr(dot + 1), depth + 1);
  return text;
}

// One side of a comparison, as a literal; an enumeration's by its last name, however far it is written out.
std::optional<std::string> operand(Omc& omc, const std::string& cls, const json& e) {
  std::optional<std::string> v;
  if (e.is_boolean() || e.is_number()) v = e.dump();
  if (e.is_object() && e.value("$kind", "") == "enum") v = e.value("name", "");
  if (e.is_object() && e.value("$kind", "") == "cref") v = literal_of(omc, cls, modelica_text(e), 0);
  if (v && !number(*v)) v = v->substr(v->rfind('.') + 1);
  return v;
}

// A `visible` condition of names, `not`, `and`, `or` and comparisons, under `cls`'s parameter defaults.
std::optional<bool> shown_by_default(Omc& omc, const std::string& cls, const json& e) {
  if (e.is_boolean()) return e.get<bool>();
  if (!e.is_object()) return std::nullopt;
  const std::string kind = e.value("$kind", ""), op = e.value("op", "");
  if (kind == "cref") {
    const auto v = literal_of(omc, cls, modelica_text(e), 0);
    if (v != "true" && v != "false") return std::nullopt;
    return *v == "true";
  }
  if (kind == "unary_op" && op == "not" && e.contains("exp")) {
    const auto v = shown_by_default(omc, cls, e["exp"]);
    return v ? std::optional(!*v) : std::nullopt;
  }
  if (kind != "binary_op" || !e.contains("lhs") || !e.contains("rhs")) return std::nullopt;
  if (op == "and" || op == "or") {
    const auto a = shown_by_default(omc, cls, e["lhs"]), b = shown_by_default(omc, cls, e["rhs"]);
    if (a && b) return op == "and" ? *a && *b : *a || *b;
    return std::nullopt;
  }
  const auto a = operand(omc, cls, e["lhs"]), b = operand(omc, cls, e["rhs"]);
  if (!a || !b) return std::nullopt;
  const bool numbers = number(*a) && number(*b);
  const double x = numbers ? std::stod(*a) : 0, y = numbers ? std::stod(*b) : 0;
  if (op == "==") return numbers ? x == y : *a == *b;
  if (op == "<>") return numbers ? x != y : *a != *b;
  if (!numbers) return std::nullopt;
  if (op == "<") return x < y;
  if (op == "<=") return x <= y;
  if (op == ">") return x > y;
  if (op == ">=") return x >= y;
  return std::nullopt;
}

}  // namespace

std::vector<OmValue> icon_layers(Omc& omc, const std::string& cls) {
  ensure_msl_if_needed(omc, cls);
  std::set<std::string> visited;
  std::vector<OmValue> layers;
  collect_icon_hierarchy(omc, cls, visited, layers);
  return layers;
}

std::string class_graphics(Omc& omc, const std::string& cls, const std::string& layer) {
  const std::string said = omc.call("getModelInstanceAnnotation(" + cls + ", {" + quote(layer) + "})");
  if (trim(said).empty()) return "{}";  // omc has nothing to say of this class
  const json doc = json::parse(parse_value(said).atom, nullptr, false);
  if (!doc.is_object() || !doc.contains("annotation") || !doc["annotation"].contains(layer)) return "{}";
  const json& annotation = doc["annotation"][layer];
  const json system = annotation.value("coordinateSystem", json::object());

  std::string out = "{";
  const auto field = [&](const char* key, std::size_t i, std::size_t j) {  // system[key][i][j], or "-"
    const bool has = system.contains(key) && system[key].is_array() && system[key].size() > i &&
                     system[key][i].is_array() && system[key][i].size() > j;
    out += (has ? modelica_text(system[key][i][j]) : "-") + ",";
  };
  for (std::size_t i = 0; i < 2; ++i)
    for (std::size_t j = 0; j < 2; ++j) field("extent", i, j);
  for (const char* key : {"preserveAspectRatio", "initialScale"})
    out += (system.contains(key) ? modelica_text(system[key]) : "-") + ",";
  const json grid = system.value("grid", json::array());
  out += grid.is_array() && grid.size() == 2 ? modelica_text(grid[0]) + "," + modelica_text(grid[1]) : "-,-";

  if (const json graphics = annotation.value("graphics", json::array()); !graphics.empty()) {
    out += ",{";
    for (std::size_t i = 0; i < graphics.size(); ++i) {
      json one = graphics[i];
      // every graphic's first field is its `visible`
      if (one.is_object() && one.contains("elements") && !one["elements"].empty())
        if (const auto v = shown_by_default(omc, cls, one["elements"][0])) one["elements"][0] = *v;
      out += (i ? ", " : "") + modelica_text(one);
    }
    out += "}";
  }
  return out + "}";
}

nlohmann::json icon_art(const std::vector<OmValue>& icon_annotations, bool placed) {
  nlohmann::json layers = nlohmann::json::array();
  IconExtent ext{};
  for (const auto& anno : icon_annotations) {
    ext = extract_extent(anno, ext);
    const OmValue* glist = extract_graphics_list(anno);
    if (!glist) continue;
    nlohmann::json g = nlohmann::json::array();
    for (std::size_t at = 0; at < glist->items.size(); ++at) {
      auto one = art_graphic(glist->items[at]);
      if (!one) continue;
      if (placed) (*one)["at"] = at;
      g.push_back(std::move(*one));
    }
    if (g.empty()) continue;
    layers.push_back({{"extent", {ext.x1, ext.y1, ext.x2, ext.y2}}, {"g", std::move(g)}});
    if (placed) layers.back()["of"] = glist->items.size();
  }
  return layers;
}

}  // namespace articula

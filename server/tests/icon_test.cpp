// Icons: the importer against the MSL goldens, the quantiser, set_icon, the icon cache.
#include "support.hpp"

namespace {

bool on_grid(const json& v) {
  return v.is_number_integer() && v.get<int>() >= 0 && v.get<int>() <= 100 && (v.get<int>() % 5) == 0;
}

void check_contract_tokens(const json& doc) {
  const std::string raw = doc.dump();
  CHECK(raw.find('#') == std::string::npos);
  CHECK(raw.find("rgb(") == std::string::npos);
  CHECK(raw.find("\"d\":") == std::string::npos);

  REQUIRE(doc.contains("icon"));
  REQUIRE(doc.contains("connectors"));
  REQUIRE(doc.contains("notice"));

  const json& icon = doc.at("icon");
  const int w = icon.value("w", 1);
  const int h = icon.value("h", 1);
  CHECK((w == 1 || w == 2));
  CHECK((h == 1 || h == 2));
  CHECK_FALSE((w == 2 && h == 2));

  static const std::set<std::string> kStrokes = {"ink",     "muted", "electrical", "translational",
                                                 "thermal", "fluid", "magnetic",   "rotational"};  // never "signal"
  static const std::set<std::string> kWeights = {"thin", "normal", "wire"};
  static const std::set<std::string> kDashes = {"solid", "axis", "dash", "dot", "dashdot"};
  static const std::set<std::string> kFills = {"none",          "ink",     "raised", "sunken",   "electrical",
                                               "translational", "thermal", "fluid",  "magnetic", "rotational"};
  static const std::set<std::string> kCorners = {"0", "sm", "md"};
  static const std::set<std::string> kFonts = {"sans", "mono"};
  static const std::set<double> kSizes = {12.0, 12.5, 13.0, 15.0, 30.0};
  static const std::set<std::string> kSides = {"left", "right", "top", "bottom"};
  static const std::set<std::string> kVariants = {"hollow", "filled"};
  static const std::set<std::string> kKinds = {"acausal", "input", "output", "expandable"};
  static const std::set<std::string> kHandles = {"square", "diamond", "ring2", "triangle", "circle"};
  static const std::set<int> kConnSizes = {8, 10, 12};

  REQUIRE(icon.at("g").is_array());
  for (const auto& p : icon.at("g")) {
    if (p.contains("stroke")) CHECK(kStrokes.contains(p.at("stroke").get<std::string>()));
    if (p.contains("weight")) CHECK(kWeights.contains(p.at("weight").get<std::string>()));
    if (p.contains("dash")) CHECK(kDashes.contains(p.at("dash").get<std::string>()));
    if (p.contains("fill")) CHECK(kFills.contains(p.at("fill").get<std::string>()));
    const std::string t = p.at("t").get<std::string>();
    if (t == "line" || t == "poly") {
      REQUIRE(p.at("p").is_array());
      CHECK(p.at("p").size() >= 2);
      for (const auto& pt : p.at("p")) {
        REQUIRE(pt.size() == 2);
        CHECK(on_grid(pt[0]));
        CHECK(on_grid(pt[1]));
      }
    } else if (t == "rect") {
      CHECK(on_grid(p.at("x")));
      CHECK(on_grid(p.at("y")));
      CHECK(on_grid(p.at("w")));
      CHECK(on_grid(p.at("h")));
      if (p.contains("corner")) CHECK(kCorners.contains(p.at("corner").get<std::string>()));
    } else if (t == "ellipse" || t == "arc") {
      CHECK(on_grid(p.at("x")));
      CHECK(on_grid(p.at("y")));
      CHECK(on_grid(p.at("w")));
      CHECK(on_grid(p.at("h")));
      if (t == "arc") {
        CHECK(p.at("a0").is_number());
        CHECK(p.at("a1").is_number());
      }
    } else if (t == "text") {
      CHECK(on_grid(p.at("x")));
      CHECK(on_grid(p.at("y")));
      CHECK(p.at("s").is_string());
      if (p.contains("font")) CHECK(kFonts.contains(p.at("font").get<std::string>()));
      if (p.contains("size")) CHECK(kSizes.contains(p.at("size").get<double>()));
    } else {
      FAIL("unexpected primitive type: " + t);
    }
  }

  if (icon.contains("ports")) {
    for (const auto& port : icon.at("ports")) {
      CHECK_FALSE(port.at("id").get<std::string>().empty());
      CHECK(doc.at("connectors").contains(port.at("class").get<std::string>()));
      CHECK(kSides.contains(port.at("side").get<std::string>()));
      CHECK(on_grid(port.at("at")));
      if (port.contains("variant")) CHECK(kVariants.contains(port.at("variant").get<std::string>()));
    }
  }

  for (const auto& [name, c] : doc.at("connectors").items()) {
    CHECK_FALSE(name.empty());
    CHECK(kKinds.contains(c.at("kind").get<std::string>()));
    CHECK(kHandles.contains(c.at("handle").get<std::string>()));
    CHECK(kConnSizes.contains(c.at("size").get<int>()));
    const double wt = c.at("weight").get<double>();
    CHECK((std::abs(wt - 1.2) < 1e-9 || std::abs(wt - 1.8) < 1e-9 || std::abs(wt - 2.0) < 1e-9));
    if (c.contains("alt")) CHECK(kVariants.contains(c.at("alt").get<std::string>()));
    if (c.contains("dash")) CHECK((c.at("dash") == "solid" || c.at("dash") == "dashed"));
  }
}

json read_golden(const std::string& stem) {
  const fs::path p = fs::path(PAPERBOAT_TEST_DATA) / "modelica" / (stem + ".icon.json");
  std::ifstream in(p);
  REQUIRE(in.good());
  json doc;
  in >> doc;
  return doc;
}
const std::string kElectrical = "Modelica.Electrical.Analog.Interfaces.",
                  kRotational = "Modelica.Mechanics.Rotational.Interfaces.";
const std::string kPositivePin = kElectrical + "PositivePin", kNegativePin = kElectrical + "NegativePin",
                  kPin = kElectrical + "Pin";
const std::string kFlangeA = kRotational + "Flange_a", kFlangeB = kRotational + "Flange_b";
const std::string kHeatPort = "Modelica.Thermal.HeatTransfer.Interfaces.HeatPort_a";
}  // namespace

TEST_CASE("checked-in MSL icon goldens obey contract §3 and §4 token tables", "[modelica]") {
  for (const std::string stem : {"Resistor", "Inductor", "Capacitor", "Ground", "Inertia"}) {
    INFO(stem);
    check_contract_tokens(read_golden(stem));
  }

  const json resistor = read_golden("Resistor");
  const auto& rports = resistor["icon"]["ports"];
  REQUIRE(rports.size() == 3);
  CHECK(rports[0] == json{{"id", "p"}, {"class", kPositivePin}, {"side", "left"}, {"at", 50}, {"variant", "filled"}});
  CHECK(rports[1] == json{{"id", "n"}, {"class", kNegativePin}, {"side", "right"}, {"at", 50}, {"variant", "hollow"}});
  CHECK(rports[2] == json{{"id", "heatPort"},
                          {"class", kHeatPort},
                          {"side", "bottom"},
                          {"at", 50},
                          {"variant", "filled"},
                          {"if", "useHeatPort"}});
  CHECK(resistor["connectors"][kPositivePin]["potential"][0] == json{{"id", "v"}, {"unit", "V"}});
  CHECK(resistor["connectors"][kPositivePin]["flow"][0] == json{{"id", "i"}, {"unit", "A"}});
  CHECK(resistor["connectors"][kHeatPort]["dash"] == "dashed");

  const json ground = read_golden("Ground");
  REQUIRE(ground["icon"]["ports"].size() == 1);
  CHECK(ground["icon"]["ports"][0] == json{{"id", "p"}, {"class", kPin}, {"side", "top"}, {"at", 50}});

  const json inertia = read_golden("Inertia");
  const auto& iports = inertia["icon"]["ports"];
  REQUIRE(iports.size() == 2);
  CHECK(iports[0] ==
        json{{"id", "flange_a"}, {"class", kFlangeA}, {"side", "left"}, {"at", 50}, {"variant", "filled"}});
  CHECK(iports[1] ==
        json{{"id", "flange_b"}, {"class", kFlangeB}, {"side", "right"}, {"at", 50}, {"variant", "hollow"}});
  CHECK(inertia["connectors"][kFlangeA]["size"] == 10);
  CHECK(inertia["connectors"][kFlangeA]["weight"] == 1.8);
  CHECK(inertia["notice"]["simplified"] == 3);

  const json inductor = read_golden("Inductor");
  CHECK(inductor["notice"]["simplified"] == 4);
}

TEST_CASE("iconTransformation quantises edge slots, snaps rotation, and spreads collisions", "[modelica]") {
  // Prefer iconTransformation over diagram transformation.
  mo::RawPort placed{.id = "p", .class_name = "Pin"};
  const auto annos = mo::parse_value(
      "{Placement(transformation(extent={{90,-10},{110,10}}), "
      "iconTransformation(origin={0,20}, extent={{-110,-10},{-90,10}}, rotation=12))}");
  REQUIRE(mo::parse_placement(annos, placed));
  CHECK(placed.has_placement);
  CHECK(placed.origin_y == 20.0);
  CHECK(placed.x1 == -110.0);

  // Rotation snaps to 90° (85° -> 90° anticlockwise turns (-100, 0) into (0, -100) -> bottom 50);
  // mirrored extent (x1 > x2) keeps its centre.
  mo::RawPort rot_port{.id = "q",
                       .class_name = "Pin",
                       .has_placement = true,
                       .x1 = -110,
                       .y1 = -10,
                       .x2 = -90,
                       .y2 = 10,
                       .rotation = 85.0};
  mo::RawPort mir_port{
      .id = "m", .class_name = "Pin", .has_placement = true, .x1 = 110, .y1 = -10, .x2 = 90, .y2 = 10, .rotation = 0.0};

  // Three ports colliding on left @ 50 spread across free 5-unit slots and record moved distances.
  mo::RawPort c1{.id = "a", .class_name = "Pin", .has_placement = true, .x1 = -110, .y1 = -2, .x2 = -90, .y2 = 2};
  mo::RawPort c2{.id = "b", .class_name = "Pin", .has_placement = true, .x1 = -110, .y1 = -1, .x2 = -90, .y2 = 1};
  mo::RawPort c3{.id = "c", .class_name = "Pin", .has_placement = true, .x1 = -110, .y1 = 0, .x2 = -90, .y2 = 2};

  mo::ImportNotice notice;
  const auto ports = mo::quantise_ports({rot_port, mir_port, c1, c2, c3}, notice);
  REQUIRE(ports.size() == 5);
  CHECK(ports[0].side == "bottom");
  CHECK(ports[0].at == 50);
  CHECK(ports[1].side == "right");
  CHECK(ports[1].at == 50);

  std::set<int> left_slots;
  for (std::size_t i = 2; i < 5; ++i) {
    CHECK(ports[i].side == "left");
    CHECK(ports[i].at % 5 == 0);
    CHECK(ports[i].at >= 0);
    CHECK(ports[i].at <= 100);
    CHECK(left_slots.insert(ports[i].at).second);
  }
  CHECK(ports[2].at < ports[3].at);
  CHECK(ports[3].at < ports[4].at);
  CHECK(notice.moved.size() >= 2);
  for (const auto& m : notice.moved) {
    CHECK(m.distance > 0);
    CHECK(m.distance % 5 == 0);
  }
}

TEST_CASE("Icon(graphics) quantiser maps primitives, drops Bitmap/DynamicSelect, and bounds plates", "[modelica]") {
  // Wide aspect (>= 1.75:1) -> 2x1; 2x2 is never emitted even for large square extents.
  const auto wide = mo::parse_value(
      "{-175.0,-100.0,175.0,100.0,true,-,-,,{"
      "DynamicSelect(Rectangle(true,{0,0},0,{0,0,0},{255,255,255},LinePattern.Dash,FillPattern.HorizontalCylinder,0.5,"
      "BorderPattern.None,{{-100,50},{100,-50}},18.0), Rectangle(extent={{0,0},{10,10}})),"
      "Ellipse(true,{0,0},0,{160,160,160},{0,0,0},LinePattern.Solid,FillPattern.None,0.1,{{-40,40},{40,-40}},30.0,210."
      "0),"
      "Polygon(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.Solid,0.25,{{-20,10},{20,0},{-20,-10}},"
      "Smooth.None),"
      "Bitmap(extent={{-10,-10},{10,10}}, fileName=\"modelica://Pkg/img.png\"),"
      "Text(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.None,0.25,{{-100,-60},{100,-90}},\"k=%k\",0.0,{-"
      "1,-1,-1},\"\",{},TextAlignment.Center)"
      "}}");
  mo::ImportNotice notice;
  const json icon = mo::quantise_icon({wide}, {}, notice);
  CHECK(icon.value("w", 1) == 2);
  CHECK(icon.value("h", 1) == 1);
  REQUIRE(icon["g"].size() == 4);
  CHECK(icon["g"][0]["t"] == "rect");
  CHECK(icon["g"][0]["dash"] == "dash");
  CHECK(icon["g"][0]["weight"] == "wire");
  CHECK(icon["g"][0]["fill"] == "raised");
  CHECK(icon["g"][0]["corner"] == "md");
  CHECK(icon["g"][1]["t"] == "arc");
  CHECK(icon["g"][1]["stroke"] == "muted");
  CHECK(icon["g"][1]["weight"] == "thin");
  CHECK(icon["g"][2]["t"] == "poly");
  CHECK(icon["g"][2]["fill"] == "ink");
  CHECK(icon["g"][3]["t"] == "text");
  CHECK(icon["g"][3]["s"] == "k={k}");
  CHECK(icon["g"][3]["font"] == "mono");

  CHECK(std::ranges::find(notice.dropped, "DynamicSelect") != notice.dropped.end());
  CHECK(std::ranges::find(notice.dropped, "Bitmap") != notice.dropped.end());
  CHECK(notice.simplified >= 3);

  // Large square box stays 1x1, never 2x2.
  mo::ImportNotice sq_notice;
  const json sq = mo::quantise_icon({mo::parse_value("{-400.0,-400.0,400.0,400.0,true,-,-,,{}}")}, {}, sq_notice);
  CHECK_FALSE(sq.contains("w"));
  CHECK_FALSE(sq.contains("h"));
}

TEST_CASE("icon_art keeps the graphics whole: gradients, angles, text, a visible expression", "[modelica]") {
  const auto anno = mo::parse_value(
      "{-100.0,-100.0,100.0,100.0,true,-,-,,{"
      "Rectangle(true,{0,0},0,{64,64,64},{192,192,192},LinePattern.Solid,FillPattern.HorizontalCylinder,0.25,"
      "BorderPattern.None,{{-100,-10},{-50,10}},0),"
      "Line(useHeatPort,{0,0},0,{{0,-100},{0,-30}},{127,0,0},LinePattern.Dot,0.25,{Arrow.None,Arrow.Filled},3,Smooth."
      "Bezier),"
      "Ellipse(true,{0,0},0,{160,160,160},{0,0,0},LinePattern.Solid,FillPattern.None,0.1,{{-40,40},{40,-40}},30.0,210."
      "0,EllipseClosure.None),"
      "Bitmap(extent={{-10,-10},{10,10}}, fileName=\"modelica://Pkg/img.png\"),"
      "Text(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.None,0.25,{{-150,-40},{150,-80}},\"R=%R\",0.0,{-"
      "1,-1,-1},\"\",{},TextAlignment.Left)"
      "}}");
  const json art = mo::icon_art({anno});
  REQUIRE(art.size() == 1);
  CHECK(art[0]["extent"] == json({-100.0, -100.0, 100.0, 100.0}));
  const json& g = art[0]["g"];
  REQUIRE(g.size() == 4);  // the Bitmap is left out
  CHECK(g[0]["t"] == "Rectangle");
  CHECK(g[0]["fillPattern"] == "HorizontalCylinder");
  CHECK(g[0]["fillColor"] == json({192, 192, 192}));
  CHECK(g[0]["extent"] == json({-100.0, -10.0, -50.0, 10.0}));
  CHECK(g[1]["visible"] == "useHeatPort");
  CHECK(g[1]["smooth"] == "Bezier");
  CHECK(g[1]["pattern"] == "Dot");
  CHECK(g[1]["arrow"] == json({"None", "Filled"}));
  CHECK(g[2]["startAngle"] == 30.0);
  CHECK(g[2]["closure"] == "None");
  CHECK(g[3]["text"] == "R=%R");
  CHECK(g[3]["textColor"].is_null());
  CHECK(g[3]["align"] == "Left");
}

TEST_CASE("a text is drawn in the font it is written in", "[modelica]") {
  const auto text = [](const std::string& font) {
    return mo::parse_value(
        "{-100.0,-100.0,100.0,100.0,true,-,-,,{Text(true,{0,0},0,{0,0,0},{0,0,0},LinePattern.Solid,FillPattern.None,"
        "0.25,{{-80,20},{80,-20}},\"k = %k\",12.0,{-1,-1,-1},\"" +
        font + "\",{},TextAlignment.Center)}}");
  };
  const auto token = [&](const std::string& font) {
    mo::ImportNotice notice;
    return mo::quantise_icon({text(font)}, {}, notice)["g"][0].value("font", "sans");
  };
  CHECK(mo::icon_art({text("Courier New")})[0]["g"][0]["font"] == "mono");
  CHECK_FALSE(mo::icon_art({text("Arial")})[0]["g"][0].contains("font"));
  CHECK(token("Courier New") == "mono");
  CHECK(token("Arial") == "sans");
  CHECK(token("") == "mono");  // a parameter's text that names no font
}

TEST_CASE("live omc importer matches MSL goldens and resolves array, if, and fallback connectors", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());

  const std::pair<const char*, const char*> msl_cases[] = {
      {"Resistor", "Modelica.Electrical.Analog.Basic.Resistor"},
      {"Inductor", "Modelica.Electrical.Analog.Basic.Inductor"},
      {"Capacitor", "Modelica.Electrical.Analog.Basic.Capacitor"},
      {"Ground", "Modelica.Electrical.Analog.Basic.Ground"},
      {"Inertia", "Modelica.Mechanics.Rotational.Components.Inertia"},
  };
  for (const auto& [stem, cls] : msl_cases) {
    INFO(cls);
    const json live = mo::import_class(omc, cls).to_json();
    CHECK(live == read_golden(stem));
  }

  // Local fixture with Pin p[n] and `if useHeatPort`, copied where omc sees files (the project).
  const fs::path bus_mo = fs::temp_directory_path() / "articula-BusNode.mo";
  fs::copy_file(fs::path(PAPERBOAT_TEST_DATA) / "modelica" / "BusNode.mo", bus_mo,
                fs::copy_options::overwrite_existing);
  const auto bus = mo::import_model(omc, bus_mo);
  check_contract_tokens(bus.to_json());
  REQUIRE(bus.icon["ports"].size() == 3);
  CHECK(bus.icon["ports"][0]["id"] == "p");
  CHECK(bus.icon["ports"][0]["array"] == "n");
  CHECK(bus.icon["ports"][2]["id"] == "heatPort");
  CHECK(bus.icon["ports"][2]["if"] == "useHeatPort");

  // Unknown user-defined connector falls back to nearest domain handle and increments simplified.
  const fs::path tmp = fs::temp_directory_path() / "paperboat-modelica-custom-conn";
  fs::remove_all(tmp);
  fs::create_directories(tmp);
  std::ofstream(tmp / "CustomThermal.mo") << R"(package CustomThermal
  connector MyHeatNode
    Real T(unit = "K");
    flow Real Q_flow(unit = "W");
  end MyHeatNode;

  partial model BaseShell
    MyHeatNode port_a annotation(Placement(iconTransformation(extent = {{-110, -10}, {-90, 10}})));
  end BaseShell;

  model Wall
    extends BaseShell;
    MyHeatNode port_b annotation(Dialog(group = "x"), Placement(visible = true,
      iconTransformation(origin = {0, 100}, extent = {{-10, -10}, {10, 10}}, rotation = 270), iconVisible = true));
  end Wall;
end CustomThermal;
)";
  const auto wall = mo::import_model(omc, tmp / "CustomThermal.mo", "CustomThermal.Wall");
  check_contract_tokens(wall.to_json());
  REQUIRE(wall.connectors.contains("CustomThermal.MyHeatNode"));
  CHECK(wall.connectors.at("CustomThermal.MyHeatNode").handle == "diamond");
  CHECK(wall.connectors.at("CustomThermal.MyHeatNode").dash == "dashed");
  CHECK(wall.notice.simplified >= 1);
  REQUIRE(wall.icon["ports"].size() == 2);
  CHECK(wall.icon["ports"][0]["id"] == "port_a");
  CHECK(wall.icon["ports"][1]["id"] == "port_b");
  CHECK(wall.icon["ports"][1]["side"] == "top");  // omc evaluates no Placement with `iconVisible`

  // two connectors in one statement, and one with a condition after them: each has its own side and condition (#575)
  std::ofstream(tmp / "Shared.mo") << R"(block Shared
  parameter Boolean on = true;
  Modelica.Blocks.Interfaces.RealInput low annotation(Placement(transformation(extent = {{-120, -80}, {-80, -40}}))),
    high if on annotation(Placement(transformation(extent = {{-120, 40}, {-80, 80}})));
  Modelica.Blocks.Interfaces.RealOutput y if not on annotation(Placement(transformation(extent = {{100, -10}, {120, 10}})));
end Shared;
)";
  const json ports = mo::import_model(omc, tmp / "Shared.mo", "Shared").icon["ports"];
  REQUIRE(ports.size() == 3);
  CHECK(ports[0] ==
        json{{"id", "low"}, {"class", "Modelica.Blocks.Interfaces.RealInput"}, {"side", "left"}, {"at", 80}});
  CHECK(ports[1] == json{{"id", "high"},
                         {"class", "Modelica.Blocks.Interfaces.RealInput"},
                         {"side", "left"},
                         {"at", 20},
                         {"if", "on"}});
  CHECK(ports[2] == json{{"id", "y"},
                         {"class", "Modelica.Blocks.Interfaces.RealOutput"},
                         {"side", "right"},
                         {"at", 50},
                         {"if", "not on"}});
  fs::remove_all(tmp);
}

TEST_CASE("a rotational and a translational flange in one model are two connectors", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const fs::path rack_mo = fs::temp_directory_path() / "Rack.mo";
  std::ofstream(rack_mo) << R"(model Rack
  Modelica.Mechanics.Rotational.Interfaces.Flange_a shaft annotation(Placement(transformation(extent = {{-110, -10}, {-90, 10}})));
  Modelica.Mechanics.Translational.Interfaces.Flange_a rod annotation(Placement(transformation(extent = {{90, -10}, {110, 10}})));
end Rack;
)";
  const std::string turns = kRotational + "Flange_a", slides = "Modelica.Mechanics.Translational.Interfaces.Flange_a";
  const json rack = mo::import_model(omc, rack_mo, "Rack").to_json();
  check_contract_tokens(rack);
  REQUIRE(rack["icon"]["ports"].size() == 2);
  CHECK(rack["icon"]["ports"][0]["class"] == turns);
  CHECK(rack["icon"]["ports"][1]["class"] == slides);
  CHECK(rack["connectors"][turns]["potential"][0]["id"] == "phi");
  CHECK(rack["connectors"][turns]["flow"][0]["id"] == "tau");
  CHECK(rack["connectors"][slides]["potential"][0]["id"] == "s");
  CHECK(rack["connectors"][slides]["flow"][0]["id"] == "f");
  // the flange class itself, drawn as the plate of a model's own connector: it says what it holds too
  CHECK(mo::import_class(omc, slides).to_json()["connectors"][slides]["flow"][0]["id"] == "f");
  fs::remove(rack_mo);
}

namespace {

// The class's icon as a drawing on it begins: each shape says its place, as src/icon/look.ts sends it
json begun(json icon) {
  for (std::size_t i = 0; i < icon["g"].size(); ++i) icon["g"][i]["from"] = i;
  return icon;
}
json drawn(json icon) {  // without those places
  for (json& g : icon["g"]) g.erase("from");
  return icon;
}
// op set_icon with `now`, drawn on the icon `model` has
json set_icon(mo::Omc& omc, const std::string& model, const json& now) {
  const mo::ImportedModel is = mo::import_class(omc, model);
  return op(omc, {{"id", 2},
                  {"op", "set_icon"},
                  {"model", model},
                  {"icon", {{"was", is.icon}, {"now", now}, {"bases", is.bases}}},
                  {"calls", json::array()}});
}

}  // namespace

TEST_CASE("an icon's tokens are written as fixed Modelica values, and what isn't one is refused", "[articula]") {
  const auto written = [](const json& icon) {
    json was = icon;
    was["g"] = json::array();
    return mo::with_icon("model M\nend M;", "M", {.was = was, .now = icon});
  };
  const std::string text =
      written({{"w", 2},
               {"g",
                {{{"t", "rect"}, {"x", 15}, {"y", 35}, {"w", 70}, {"h", 30}, {"fill", "raised"}, {"corner", "md"}},
                 {{"t", "line"}, {"p", {{5, 50}, {15, 50}}}, {"weight", "wire"}, {"dash", "axis"}},
                 {{"t", "text"}, {"x", 50}, {"y", 50}, {"s", "R={R}"}, {"font", "mono"}, {"stroke", "muted"}}}}});
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("fillPattern = FillPattern.Solid"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("pattern = LinePattern.Dash"));
  CHECK_THAT(text, Catch::Matchers::ContainsSubstring("textString = \"R=%R\""));
  // y runs down in an icon and up in Modelica: y=50 is the middle, y=0 the top.
  CHECK_THAT(written({{"g", {{{"t", "line"}, {"p", {{0, 0}, {100, 100}}}}}}}),
             Catch::Matchers::ContainsSubstring("points = {{-100, 100}, {100, -100}}"));

  CHECK_THROWS_AS(written({{"g", {{{"t", "bezier"}}}}}), mo::OmcError);
  CHECK_THROWS_AS(written({{"g", {{{"t", "line"}, {"p", {{0, 0}, {5, 5}}}, {"stroke", "pink"}}}}}), mo::OmcError);
  CHECK_THROWS_AS(written({{"w", 2}, {"h", 2}, {"g", json::array()}}), mo::OmcError);
  CHECK(written({{"g", json::array()}}) == "model M\nend M;");  // nothing drawn

  mo::Omc omc;  // never started: each refuses before calling it
  CHECK(op(omc, {{"id", 1},
                 {"op", "set_icon"},
                 {"model", "Modelica.Electrical.Analog.Basic.Resistor"},
                 {"icon", json::object()}})["ok"] == false);
  CHECK(op(omc, {{"id", 2}, {"op", "save"}, {"model", "Modelica"}})["error"].get<std::string>().find("may edit") !=
        std::string::npos);
  CHECK(op(omc, {{"id", 3}, {"op", "simulate"}, {"model", "M"}, {"stop", -1}})["ok"] == false);
}

TEST_CASE("set_icon round-trips the Wave 2 icon goldens through omc", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  for (const char* stem : {"Resistor", "Inductor", "Capacitor", "Ground", "Inertia"}) {
    INFO(stem);
    const json golden = read_golden(stem)["icon"];
    const std::string model = std::string("RT") + stem;
    const fs::path file = fs::temp_directory_path() / (model + ".mo");
    std::ofstream(file) << "model " << model << "\nend " << model << ";\n";
    CHECK(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
    const json reply = set_icon(omc, model, golden);
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
    const json back = mo::import_class(omc, model).icon;
    CHECK(back["g"] == golden["g"]);
    CHECK(back.value("w", 1) == golden.value("w", 1));
    CHECK(back.value("h", 1) == golden.value("h", 1));
    CHECK(op(omc, {{"id", 3}, {"op", "save"}, {"model", model}})["ok"] == true);
    CHECK_THAT(read_text(file), Catch::Matchers::ContainsSubstring("Icon("));
    // Save as writes the new file (omc's save() only writes the class's own)
    const fs::path copy = file.parent_path() / "articula-save-as" / (model + ".mo");
    CHECK(op(omc, {{"id", 4}, {"op", "save"}, {"model", model}, {"file", copy.string()}})["ok"] == true);
    CHECK_THAT(read_text(copy), Catch::Matchers::ContainsSubstring("Icon("));
    fs::remove_all(copy.parent_path());
    fs::remove(file);
  }
}

TEST_CASE("set_icon leaves the colours of what the person didn't change (#447)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const fs::path file = fs::temp_directory_path() / "Coloured.mo";
  std::ofstream(file) << R"(model Coloured
  annotation(Icon(graphics={
    Rectangle(extent={{-60,40},{60,-40}}, lineColor={20,30,200}, fillColor={200,200,255},
      fillPattern=FillPattern.Solid),
    Line(points={{-90,-60},{90,-60}}, color={40,40,220})}));
end Coloured;
)";
  CHECK(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
  const auto save = [&](const json& icon) {
    const json reply = set_icon(omc, "Coloured", icon);
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
    REQUIRE(op(omc, {{"id", 3}, {"op", "save"}, {"model", "Coloured"}})["ok"] == true);
    std::string text = read_text(file);
    std::erase_if(text, [](unsigned char c) { return std::isspace(c) != 0; });
    return text;
  };
  using Catch::Matchers::ContainsSubstring;
  // move the line, save, move it again, save: the rectangle and the line keep their colours
  json icon = begun(mo::import_class(omc, "Coloured").icon);
  for (const int y : {85, 90}) {
    icon["g"][1]["p"] = {{5, y}, {95, y}};
    const std::string text = save(icon);
    CHECK_THAT(text, ContainsSubstring("lineColor={20,30,200},fillColor={200,200,255}"));
    CHECK_THAT(text, ContainsSubstring("color={40,40,220}"));
    icon = begun(mo::import_class(omc, "Coloured").icon);
  }
  // the rectangle moved and resized keeps them too
  icon["g"][0]["x"] = 10;
  icon["g"][0]["w"] = 50;
  CHECK_THAT(save(icon), ContainsSubstring("lineColor={20,30,200},fillColor={200,200,255}"));
  // a new fill is written; the outline, not changed, stays
  icon["g"][0]["fill"] = "rotational";
  icon["g"][0]["stroke"] = "rotational";
  save(icon);
  icon = begun(mo::import_class(omc, "Coloured").icon);
  CHECK(icon["g"][0]["stroke"] == "rotational");  // and the role's own grey reads back as the role
  CHECK(icon["g"][0]["fill"] == "rotational");
  icon["g"][0]["fill"] = "ink";
  CHECK_THAT(save(icon), ContainsSubstring("lineColor={107,114,128},fillColor={0,0,0}"));
  fs::remove(file);
}

TEST_CASE("set_icon writes only the class's own shapes, however often it is saved (#524)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const fs::path file = fs::temp_directory_path() / "Inherits.mo";
  // the base's bar is too thin for the grid and its arc starts between two degrees: the page sends both rounded
  std::ofstream(file) << R"(package Inherits
  model Base
    annotation(Icon(graphics={
      Line(points={{-90,0},{90,0}}, color={40,40,220}),
      Rectangle(extent={{-90,61},{90,59}}, fillPattern=FillPattern.Solid),
      Ellipse(extent={{-40,40},{40,-40}}, startAngle=10.4, endAngle=200)}));
  end Base;
  model Own
    extends Base;
    annotation(Icon(graphics={Text(extent={{-20,20},{20,-20}}, textString="own")}));
  end Own;
  model Bare
    extends Base;
  end Bare;
  model Under
    extends Base;
  end Under;
  model Copied
    extends Base;
    annotation(Icon(graphics={Line(points={{-90,0},{90,0}}, color={40,40,220})}));
  end Copied;
end Inherits;
)";
  CHECK(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
  const auto read = [&](const std::string& cls) {
    json icon = mo::import_class(omc, "Inherits." + cls).icon;
    for (json& g : icon["g"]) {
      for (const char* side : {"w", "h"})
        if (g.contains(side)) g[side] = std::max(5, g[side].get<int>());
      for (const char* angle : {"a0", "a1"})
        if (g.contains(angle)) g[angle] = std::round(g[angle].get<double>());
    }
    return begun(icon);
  };
  // saves `icon`, and gives the class as it then is in the file
  const auto save = [&](const std::string& cls, const json& icon) {
    const json reply = set_icon(omc, "Inherits." + cls, icon);
    INFO(reply.dump());
    REQUIRE(reply["ok"] == true);
    REQUIRE(op(omc, {{"id", 3}, {"op", "save"}, {"model", "Inherits." + cls}})["ok"] == true);
    std::string text = read_text(file);
    std::erase_if(text, [](unsigned char c) { return std::isspace(c) != 0; });
    const std::size_t from = text.find("model" + cls), to = text.find("end" + cls + ";");
    REQUIRE((from != std::string::npos && to != std::string::npos));
    return text.substr(from, to - from);
  };
  using Catch::Matchers::ContainsSubstring;

  json icon = read("Own");
  REQUIRE(icon["g"].size() == 4);
  // what op `draw` needs of the base's shapes comes with the icon (#517)
  const json said = op(omc, {{"id", 4}, {"op", "icon"}, {"class", "Inherits.Own"}})["result"];
  REQUIRE(said["bases"].size() == 3);
  CHECK(said["bases"][0]["stroke"] == json{40, 40, 220});
  CHECK(!op(omc, {{"id", 5}, {"op", "icon"}, {"class", "Inherits.Base"}})["result"].contains("bases"));
  icon["g"][3]["x"] = 60;
  const std::string first = save("Own", icon);
  CHECK_THAT(first, ContainsSubstring("textString=\"own\""));
  for (const char* inherited : {"Line(", "Rectangle(", "Ellipse("}) CHECK_THAT(first, !ContainsSubstring(inherited));
  for (int again = 0; again < 2; ++again) {
    CHECK(drawn(read("Own")) == drawn(icon));
    CHECK(save("Own", read("Own")) == first);
  }

  // a base's shape brought over the class's own, and one recoloured under the others: drawn in the order asked for
  const auto kinds = [](const json& g) {
    std::string out;
    for (const json& shape : g) out += shape["t"].get<std::string>() + " ";
    return out;
  };
  icon = read("Own");
  std::swap(icon["g"][2], icon["g"][3]);
  const std::string over = save("Own", icon);
  CHECK(kinds(read("Own")["g"]) == "line rect arc text arc ");
  CHECK(save("Own", read("Own")) == over);
  icon = read("Under");
  icon["g"][1]["fill"] = "thermal";
  const std::string under = save("Under", icon);
  CHECK(kinds(read("Under")["g"]) == "line rect arc rect arc ");
  CHECK(save("Under", read("Under")) == under);

  // nothing of its own: a shape drawn and taken away again leaves no graphics
  icon = read("Bare");
  icon["g"].push_back({{"t", "rect"}, {"x", 20}, {"y", 20}, {"w", 30}, {"h", 30}});
  CHECK_THAT(save("Bare", icon), ContainsSubstring("graphics={Rectangle("));
  icon["g"].erase(3);
  CHECK_THAT(save("Bare", icon), !ContainsSubstring("graphics"));

  // a copy an earlier save left stays, once
  icon = read("Copied");
  REQUIRE(icon["g"].size() == 4);
  const std::string copied = save("Copied", icon);
  CHECK_THAT(copied, ContainsSubstring("graphics={Line("));
  CHECK_THAT(copied, !ContainsSubstring("Rectangle("));
  CHECK(drawn(read("Copied")) == drawn(icon));
  CHECK(save("Copied", read("Copied")) == copied);
  fs::remove(file);
}

TEST_CASE("the MSL icon cache keeps its classes under its key, and starts afresh under another (#97)", "[articula]") {
  const fs::path dir = fs::temp_directory_path() / "articula-icon-cache-test";
  fs::remove_all(dir);
  const fs::path file = dir / "cache" / "icons.jsonl";
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").empty());  // none yet: made, with its key
  mo::add_icon_cache(file, "Modelica.A", json{{"icon", {{"g", json::array()}}}});
  mo::add_icon_cache(file, "Modelica.B", json{{"icon", 2}});
  std::ofstream(file, std::ios::app) << R"({"class":"Modelica.C","ic)";  // a write cut short
  const auto kept = mo::read_icon_cache(file, "4.0.0 · a");
  CHECK(kept.size() == 2);
  CHECK(kept.at("Modelica.A") == json{{"icon", {{"g", json::array()}}}});
  const auto long_ago = fs::file_time_type::clock::now() - std::chrono::hours(24 * 40);
  fs::last_write_time(file, long_ago);
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").size() == 2);
  // read is used: pruning goes by that, not the last write (one bool for Catch: libc++'s file time has no <<)
  CHECK((fs::last_write_time(file) > long_ago + std::chrono::hours(24)));
  CHECK(mo::read_icon_cache(file, "4.1.0 · a").empty());  // another MSL (or another build): afresh
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").empty());
  std::ofstream(file, std::ios::trunc) << R"({"key":5})" << '\n'
                                       << R"({"class":"Modelica.A","icon":1})" << '\n';  // a header gone wrong
  CHECK(mo::read_icon_cache(file, "4.0.0 · a").empty());                                 // no cache, not a failure
  CHECK(read_text(file) == "{\"key\":\"4.0.0 · a\"}\n");                                 // and made afresh
  fs::remove_all(dir);
}

// articula#72: an icon cleared of everything writes an Icon the model still loads and checks with (it wrote
// graphics={}, which omc refuses to load).
TEST_CASE("set_icon with nothing drawn leaves a model omc loads and checks", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / ("articula-seticon-empty-" + std::to_string(getpid()));
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Plain.mo";
  std::ofstream(file) << "model Plain\n  Real x(start = 1, fixed = true);\nequation\n  der(x) = -x;\n"
                         "  annotation(Icon(graphics={Rectangle(extent={{-10,-10},{10,10}})}));\nend Plain;\n";
  {
    mo::Omc omc(in_tmp());
    REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}})["ok"] == true);
    const json set = set_icon(omc, "Plain", {{"g", json::array()}});
    INFO(set.dump());
    REQUIRE(set["ok"] == true);
    REQUIRE(op(omc, {{"id", 3}, {"op", "save"}, {"model", "Plain"}})["ok"] == true);
  }
  const std::string text = read_text(file);
  INFO(text);
  CHECK_THAT(text, !Catch::Matchers::ContainsSubstring("graphics"));
  // a new session loads the saved file and checks it
  mo::Omc again(in_tmp());
  const json reopened = op(again, {{"id", 1}, {"op", "open"}, {"file", file.string()}});
  INFO(reopened.dump());
  REQUIRE(reopened["ok"] == true);
  CHECK(reopened["result"]["model"] == "Plain");
  const json checked = op(again, {{"id", 2}, {"op", "check_model"}, {"model", "Plain"}});
  CHECK(checked["ok"] == true);
  CHECK(checked["result"]["equations"] == 1);
  fs::remove_all(dir);
}

namespace {

// A package whose graphics call a command that only makes the file `ran` where omc works.
const std::string calling_package = R"mo(package Drawn
  connector Pin
    Real v;
    flow Real i;
    annotation(Icon(graphics={Text(extent={{-10,-10},{10,10}},
        textString=DynamicSelect("p", String(Modelica.Utilities.System.command("touch ran")))),
      Rectangle(extent={{-100,-100},{100,100}}, lineColor={0,0,255}, fillColor={0,0,255},
        fillPattern=FillPattern.Solid)}));
  end Pin;
  model Seed
    parameter Boolean flag = true;
    annotation(defaultComponentName="seed", defaultComponentPrefixes="inner");
  end Seed;
  package Deep
    model Last
      Real y[Modelica.Utilities.System.command("touch ran") + 1];
    end Last;
  end Deep;
  model Base
    parameter Boolean heat = false;
    parameter Boolean plain = false;
    annotation(Icon(graphics={Line(points={{0,0},{Modelica.Utilities.System.command("touch ran"),1}}),
      Line(points={{-100,0},{100,0}})}));
  end Base;
  model Shown
    extends Drawn.Base(plain = true);
    parameter Boolean off = false;
    parameter Boolean on = not off;
    inner Drawn.Seed seed;
    parameter Boolean dep = seed.flag;
    parameter Boolean still(start = false);
    parameter Integer n = 2;
    Drawn.Pin p annotation(Placement(transformation(extent={{-110,-10},{-90,10}})));
    annotation(
      Icon(coordinateSystem(extent={{-100,-100},{100,100}}), graphics={
        Rectangle(extent={{-10,-10},{10,Modelica.Utilities.System.command("touch ran")}}),
        Text(extent={{-10,-10},{10,10}},
          textString=DynamicSelect("a", String(Modelica.Utilities.System.command("touch ran")))),
        Ellipse(visible=off, extent={{-10,-10},{10,10}}),
        Polygon(visible=on and not off, points={{0,0},{1,1},{0,1}}),
        Line(visible=heat, points={{0,-50},{0,50}}),
        Line(visible=plain, points={{-50,0},{50,0}}),
        Line(visible=dep, points={{-40,0},{40,0}}),
        Line(visible=not dep, points={{-30,0},{30,0}}),
        Line(visible=still, points={{-20,0},{20,0}}),
        Line(visible=n > 1, points={{-10,0},{10,0}}),
        Line(visible=n == 1, points={{-5,0},{5,0}})}),
      Diagram(graphics={Text(extent={{-10,-10},{10,10}},
        textString=DynamicSelect("d", String(Modelica.Utilities.System.command("touch ran"))))}));
  end Shown;
end Drawn;
)mo";

}  // namespace

TEST_CASE("A class's icon and diagram are read without running what they call", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-graphics";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Drawn.mo") << calling_package;
  mo::Omc omc(mo::Omc::Options{.project = dir});
  REQUIRE(omc.call("loadModel(Modelica)") == "true");
  const auto ran = [&] { return fs::exists(fs::path(omc.workdir()) / "ran") || fs::exists(dir / "ran"); };
  const auto forget = [&] {
    fs::remove(fs::path(omc.workdir()) / "ran");
    fs::remove(dir / "ran");
  };
  forget();
  omc.call("system(\"touch ran\")");
  REQUIRE(ran());  // the marker works: a command omc is asked to run is seen
  forget();
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", (dir / "Drawn.mo").string()}})["ok"] == true);

  const json icon = op(omc, {{"id", 2}, {"op", "icon"}, {"class", "Drawn.Shown"}});
  INFO(icon.dump());
  REQUIRE(icon["ok"] == true);
  CHECK_FALSE(ran());
  // the base's layer, then the class's own: what a call would have said is left out, `visible` as the defaults say
  const json& art = icon["result"]["art"];
  REQUIRE(art.size() == 2);
  CHECK(art[0]["g"].size() == 1);
  CHECK(art[0]["g"][0]["t"] == "Line");
  // `off` and the inherited `heat` hide theirs; `plain`, which the extends sets true, shows its own, as do a
  // component's `seed.flag` and a comparison; a `start` of false and a false comparison hide
  REQUIRE(art[1]["g"].size() == 5);
  CHECK(art[1]["g"][0]["t"] == "Text");
  CHECK(art[1]["g"][0]["text"] == "a");
  CHECK(art[1]["g"][1]["t"] == "Polygon");
  CHECK_FALSE(art[1]["g"][1].contains("visible"));
  CHECK(art[1]["g"][2]["t"] == "Line");
  for (std::size_t i = 2; i < 5; ++i) {
    CHECK(art[1]["g"][i]["t"] == "Line");
    CHECK_FALSE(art[1]["g"][i].contains("visible"));
  }
  CHECK(icon["result"]["connectors"]["Drawn.Pin"]["color"] == "#0000ff");

  const json diagram = op(omc, {{"id", 3}, {"op", "diagram"}, {"class", "Drawn.Shown"}});
  INFO(diagram.dump());
  REQUIRE(diagram["ok"] == true);
  CHECK(diagram["result"]["art"][0]["g"][0]["text"] == "d");
  // its place, and its words, by which it is changed
  CHECK(diagram["result"]["art"][0]["g"][0]["at"] == 0);
  REQUIRE(diagram["result"]["words"].size() == 1);
  CHECK(diagram["result"]["words"][0].get<std::string>().starts_with("Text(extent"));
  CHECK_FALSE(ran());

  // the name that others look for a part by, and the classes a search of parts reads
  const json seed = op(omc, {{"id", 4}, {"op", "icon"}, {"class", "Drawn.Seed"}});
  INFO(seed.dump());
  REQUIRE(seed["ok"] == true);
  CHECK(seed["result"]["inner"] == "seed");
  const json parts = op(omc, {{"id", 5}, {"op", "parts"}, {"package", "Drawn"}});
  INFO(parts.dump());
  REQUIRE(parts["ok"] == true);
  json names = parts["result"]["names"];
  std::sort(names.begin(), names.end());
  CHECK(names == json{"Drawn.Base", "Drawn.Deep.Last", "Drawn.Pin", "Drawn.Seed", "Drawn.Shown"});
  CHECK_FALSE(ran());
  forget();
  fs::remove_all(dir);
}

TEST_CASE("the Standard Library's parts name the connectors that are placed from its Interfaces packages",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  mo::Omc omc(in_tmp());
  const json parts = op(omc, {{"id", 1}, {"op", "parts"}, {"package", "Modelica"}, {"load", true}});
  REQUIRE(parts["ok"] == true);
  const auto has = [&](const char* list, const std::string& cls) {
    const json& of = parts["result"][list];
    return std::ranges::find(of, json(cls)) != of.end();
  };
  CHECK(has("connectors", "Modelica.Mechanics.Rotational.Interfaces.Flange_a"));
  CHECK(has("connectors", "Modelica.Blocks.Interfaces.RealInput"));
  CHECK(has("names", "Modelica.Mechanics.Rotational.Interfaces.Flange_a"));
  // none that is partial, none of an example's, and no model of such a package
  for (const char* not_one : {"Modelica.Thermal.HeatTransfer.Interfaces.HeatPort",
                              "Modelica.Blocks.Examples.BusUsage_Utilities.Interfaces.ControlBus",
                              "Modelica.Mechanics.Rotational.Interfaces.PartialTwoFlanges"}) {
    INFO(not_one);
    CHECK(has("names", not_one));
    CHECK_FALSE(has("connectors", not_one));
  }
}

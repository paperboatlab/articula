#pragma once

// Modelica `.mo` / MSL icon and connector importer (#160).
// Resolves inherited connectors (`extends`), quantises `Placement(iconTransformation)` onto
// 5-unit edge slots with collision spreading, and quantises `Icon(graphics)` onto Paperboat's
// design-token primitive set (`view.icon`).

#include <filesystem>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

#include "articula/draw.hpp"
#include "articula/omc.hpp"

namespace articula {

struct MovedPort {
  std::string id = {};
  int distance = 0;  // 0..100 units shifted along its edge during collision spreading
};

struct ImportNotice {
  int simplified = 0;                  // flattened gradients/patterns, Beziers, fallback connectors…
  std::vector<std::string> dropped{};  // unsupported items dropped, e.g. "Bitmap", "DynamicSelect"
  std::vector<MovedPort> moved{};      // ports moved to resolve edge-slot collisions
};

struct VarUnit {
  std::string id = {};
  std::string unit = {};
};

struct ConnectorDef {
  std::string kind = "acausal";   // "acausal" | "input" | "output" | "expandable"
  std::string handle = "square";  // "square" | "diamond" | "ring2" | "triangle" | "circle"
  std::string alt = {};           // "" | "hollow" | "filled"
  int size = 8;                   // 8 | 10 | 12
  double weight = 1.2;            // 1.2 | 1.8 | 2.0
  std::string dash = {};          // "" | "solid" | "dashed"
  std::string color = {};         // the connector's own fill, e.g. "#99c1f1"; empty when it has none
  std::vector<VarUnit> potential{};
  std::vector<VarUnit> flow{};
  std::vector<VarUnit> stream{};
};

struct IconPort {
  std::string id = {};
  std::string class_name = {};  // Modelica connector class, named in full (key in `connectors`)
  std::string side = "left";    // "left" | "right" | "top" | "bottom"
  int at = 50;                  // 0..100 along the edge, multiple of 5
  std::string variant = {};     // "" | "hollow" | "filled"
  std::string array = {};       // param id holding n (#164 vector port), or ""
  std::string condition = {};   // param/expr from `if <cond>`, serialised as `"if"`
};

struct IconExtent {
  double x1 = -100.0;
  double y1 = -100.0;
  double x2 = 100.0;
  double y2 = 100.0;
};

// Unquantised port extracted from Modelica components + Placement annotations.
struct RawPort {
  std::string id = {};
  std::string class_name = {};  // connector class, named in full
  std::string kind = "acausal";
  std::string variant = {};
  std::string array = {};
  std::string condition = {};
  bool has_placement = false;
  double origin_x = 0.0;
  double origin_y = 0.0;
  double x1 = -10.0;
  double y1 = -10.0;
  double x2 = 10.0;
  double y2 = 10.0;
  double rotation = 0.0;  // degrees anticlockwise
};

struct ImportedModel {
  std::string model = {};                            // resolved Modelica class name
  nlohmann::json icon = nlohmann::json::object();    // IconDef JSON: {w?, h?, g: [...], ports?: [...]}
  std::map<std::string, ConnectorDef> connectors{};  // keyed by short connector class name
  ImportNotice notice{};
  IconExtent extent{};                             // raw Icon coordinateSystem extent (for generator re-quantisation)
  std::vector<RawPort> raw_ports{};                // raw resolved connector ports before edge-slot quantisation
  nlohmann::json art = nlohmann::json::array();    // icon_art: the graphics unquantised (not in to_json)
  nlohmann::json bases = nlohmann::json::array();  // IconEdit's, of the icon's first shapes (not in to_json)

  nlohmann::json to_json() const;  // {icon, connectors, notice}
};

nlohmann::json to_json(const ConnectorDef& def);
nlohmann::json to_json(const IconPort& port);
nlohmann::json to_json(const ImportNotice& notice);

// Parses a Modelica call atom `Name(a, b, ...)` using `parse_value` on its argument tuple.
std::optional<std::pair<std::string, OmValue>> parse_call(std::string_view atom);

// The components of the class `cls` as omc has its text (draw.hpp); none where that can't be read.
std::vector<Declared> declared_in(Omc& omc, const std::string& cls);

// Extracts `Placement(iconTransformation / transformation)` from one component's annotation list.
bool parse_placement(const OmValue& annotations, RawPort& port);

// Quantises raw ports onto `{side, at}` (0..100, multiples of 5, rotation snapped to 90°,
// mirroring kept) and spreads collisions evenly across free slots on that side.
std::vector<IconPort> quantise_ports(const std::vector<RawPort>& raw, ImportNotice& notice, IconExtent extent = {});

// The class's own `Icon` or `Diagram` annotation (`layer`), as a list: {x1, y1, x2, y2, preserveAspectRatio,
// initialScale, grid x, grid y, {graphics…}}, "-" for what it doesn't say and {} without one. Read as the class writes
// it, nothing in it evaluated; a `visible` condition of its parameters is true or false where their defaults say so.
std::string class_graphics(Omc& omc, const std::string& cls, const std::string& layer);

// The `Icon` annotations that `cls` draws, its bases' first, as omc has them; reads the Standard Library for one of it.
std::vector<OmValue> icon_layers(Omc& omc, const std::string& cls);
// The `Icon` annotation of the class `cls` as the text of its file has it, as `class_graphics` answers one, with the
// graphics that read; none where it has none.
std::optional<OmValue> text_icon(std::string_view text, std::string_view cls);

// Quantises a sequence of `class_graphics` values (base-to-derived order) plus `ports`
// into a token-only `IconDef` JSON object (`view.icon`).
// `as_written` adds to each graphic "written": {"stroke": [r, g, b], "fill": [r, g, b]}, the class's own colours
// for those of its tokens that stand for them, and "layer": which of `icon_annotations` it is of.
nlohmann::json quantise_icon(const std::vector<OmValue>& icon_annotations, const std::vector<IconPort>& ports,
                             ImportNotice& notice, IconExtent* out_extent = nullptr, bool as_written = false);

// The same annotations kept whole, for an app that draws them itself (articula#18): one layer per
// annotation, `{extent: [x1, y1, x2, y2], g: [graphic records]}`, in Modelica coordinates.
// `placed`: with each graphic's place in its annotation's list, "at", and the length of that list, "of", in its layer.
nlohmann::json icon_art(const std::vector<OmValue>& icon_annotations, bool placed = false);

// Walks `class_name` and its `extends` bases in `omc` to collect connector instances and
// resolve each connector class's variables, units and Contract §4 handle definition.
void resolve_connectors(Omc& omc, std::string_view class_name, std::vector<RawPort>& out_ports,
                        std::map<std::string, ConnectorDef>& out_connectors, ImportNotice& notice);

// A change of a class's icon as the page drew it: the IconDef it had (`was`, a base's shapes first) and has (`now`,
// each of whose shapes that was in `was` has its place there, `from`); the colours of each of the bases' shapes as they
// are written, {"stroke": [r, g, b], "fill": [r, g, b]}; the extent of the icon where the class's own says none; and
// words that shapes of it had before, the last ones last, for one that is brought back to what it was.
struct IconEdit {
  nlohmann::json was, now, bases = nlohmann::json::array();
  IconExtent extent{};
  std::vector<std::string> old = {};
};

// The file `text` with that change of the icon of its class `model`: the inverse of quantise_icon. A shape that didn't
// change stays as it is written, with its comments, and so does what draws nothing; one that did gets only the arguments
// that say something else. Tokens map to fixed colours, thicknesses and patterns, so importing the text again gives the
// shapes back; `ports` are not written, their places are the components'. `gone` gets the words of each shape that has
// others now, or is taken away. Throws as `drawn` does, and OmcError on an unknown primitive or token.
std::string with_icon(std::string_view text, std::string_view model, const IconEdit& edit,
                      nlohmann::json* gone = nullptr);

// … and with one more graphic, over the others of the `layer` "Icon" or "Diagram".
std::string with_graphic(std::string_view text, std::string_view model, const std::string& layer,
                         const std::string& graphic);

// The words of each graphic of the class's own Diagram, in their order.
std::vector<std::string> diagram_words(std::string_view text, std::string_view model);

// … and with one graphic of its Diagram changed, `{at, was, …}`: the one there whose words are `was`, or the nearest to
// `at` that draws the same. `by` [dx, dy] moves it, `points` [[x, y], …] are its corners or its points, `text` is what
// it says and `now` its words, null to take it away; where `was` is null, `now` comes in at `at`. What the change
// doesn't name stays as it is written. Throws as `drawn` does, and a json exception on another change than these.
std::string with_drawing(std::string_view text, std::string_view model, const nlohmann::json& change);

// Imports a loaded or MSL Modelica class (`Modelica.Electrical.Analog.Basic.Resistor`).
ImportedModel import_class(Omc& omc, std::string_view class_name);

// Imports either a `.mo` file (`source` is an existing file; optional `class_name` selects
// among classes in the file) or a qualified class name (`source` empty, `class_name` set).
ImportedModel import_model(Omc& omc, const std::filesystem::path& source, std::string_view class_name = {});

}  // namespace articula

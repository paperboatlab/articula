// A rig: a board's pins wired to a model.
#pragma once

#include <filesystem>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

namespace articula {

class Omc;

// The Modelica library PaperboatHardware: the parts Articula brings (server/modelica), and a part for each installed
// board, made from the file that describes it to Simplicial (`targets/<name>.toml`: its name, its pins, the places of
// its picture, and volts, bits and amps).
struct BoardLibrary {
  std::vector<std::pair<std::string, std::string>> files;  // of the folder PaperboatHardware; none without a board
  std::vector<std::string> notes;                          // why a board has no part
  std::map<std::string, nlohmann::json> pictures;          // by a part's class, for those the diagram draws
  std::map<std::string, nlohmann::json> kinds;             // by a board's class: what each of its pins can do
  bool operator==(const BoardLibrary&) const = default;
};

// Of the toolkits under `toolkits`, as Paperboat installs them ($PAPERBOAT_HOME/toolkits).
BoardLibrary board_library(const std::filesystem::path& toolkits);
// Of those installed here.
BoardLibrary installed_boards();

// What Export › Station makes of a model with a board: a class that extends it, with a port at each wired pin and one
// for each sensor and servo, whose pins are set in their cards. A port has the name of its pin.
struct Rig {
  std::string modifiers, declarations, equations;  // of that class
  std::vector<std::string> variables;              // its port variables: the wired pins', in the board's order, first
  std::map<std::string, std::string> pins;         // the ports of wired pins → what the pin does (Kind's names)
  std::set<std::string> inputs;                    // the port variables that a run drives
  std::set<std::string> open;                      // inputs that take -1 while nothing drives them: the cards'
  std::map<std::string, std::string> units;        // of the ports that have one, by name
  bool board = false;                              // without one the station is the model's own

  // The class `name`, extending `base`.
  std::string text(const std::string& name, const std::string& base) const;
};

// Of the class `model`, as omc has it. Throws GenerateError where its pins can't be ports.
Rig rig_of(Omc& omc, const std::string& model);

// The class of a rig, which omc holds while this object lives.
class RigClass {
 public:
  RigClass(Omc& omc, const Rig& rig, const std::string& model);
  RigClass(const RigClass&) = delete;
  RigClass& operator=(const RigClass&) = delete;
  ~RigClass();
  // The class that a station of `base`, the model or a copy of it, is built from: `base` itself without a board.
  std::string around(const std::string& base);

 private:
  Omc& omc_;
  const Rig& rig_;
  std::string name_;
  bool made_ = false;
};

// What omc said of a model, and what to do where it can't find the model's board.
std::string with_board_hint(std::string said);

}  // namespace articula

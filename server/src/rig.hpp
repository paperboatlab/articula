// A rig: a board's pins wired to a model.
#pragma once

#include <filesystem>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>

namespace articula {

// The Modelica library PaperboatHardware: the parts Articula brings (server/modelica), and a part for each installed
// board, made from the file that describes it to Simplicial (`targets/<name>.toml`: its name, its pins, the places of
// its picture, and volts, bits and amps).
struct BoardLibrary {
  std::vector<std::pair<std::string, std::string>> files;  // of the folder PaperboatHardware; none without a board
  std::vector<std::string> notes;                          // why a board has no part
  std::map<std::string, nlohmann::json> pictures;          // by a part's class, for those the diagram draws
  bool operator==(const BoardLibrary&) const = default;
};

// Of the toolkits under `toolkits`, as Paperboat installs them ($PAPERBOAT_HOME/toolkits).
BoardLibrary board_library(const std::filesystem::path& toolkits);
// Of those installed here.
BoardLibrary installed_boards();

}  // namespace articula

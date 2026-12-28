// The runs a person pinned (articula#653), which stay with the folder or hub: each a results file (.pbr), which every
// Paperboat app reads and which `paperboat pbr` writes and reads here, and beside it what only Articula knows of the run
// (.toml). In a hub they are in .paperboat/articula/runs/<Model>/, in a folder in .articula/runs/<Model>/. As with the
// trash, nothing is read, written or deleted through a link, and no name is taken twice.

#pragma once

#include <filesystem>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>
#include <paperboat/files/files.hpp>

#include "columns.hpp"

namespace articula {

class Pins {
 public:
  // `root`: the open folder or hub; `dir`: where in it the pinned runs are.
  Pins(std::filesystem::path root, std::filesystem::path dir) : root_(std::move(root)), dir_(std::move(dir)) {}

  struct Pin {
    std::filesystem::path file;  // the .pbr
    nlohmann::json about;        // {model, file?, run, at, …}, and all else that was given to `put`
  };
  // Those there, the oldest first; one that can't be read is left out.
  std::vector<Pin> list() const;
  // Writes a run (`run`: `simulate`'s `names` and `units`, with its `values`) and what is known `about` it. `scratch`: a
  // .csv that isn't there, outside the folder, for the numbers on their way.
  Pin put(const nlohmann::json& about, const nlohmann::json& run, const Values& values,
          const std::filesystem::path& scratch) const;
  // The `names`, `units` and values of one as they were given.
  using Read = std::pair<nlohmann::json, Values>;
  Read read(const std::filesystem::path& file, const std::filesystem::path& scratch) const;
  // The same of the .pbr of one that was taken out of the folder.
  static Read read_held(const std::filesystem::path& pbr, const std::filesystem::path& scratch);
  void remove(const std::filesystem::path& file) const;
  // The two files of one as they are, byte for byte, into `to`.pbr and `to`.toml, outside the folder; a .toml that isn't
  // there is left out. False: its .pbr is gone, and there is nothing to take.
  bool take(const std::filesystem::path& file, const std::filesystem::path& to) const;
  // Those two back where they were, or under the next name that is free: where the .pbr is now. Both, or neither.
  std::filesystem::path give_back(const std::filesystem::path& file, const std::filesystem::path& from) const;
  // What a folder made a hub has in `old` moves here, a name that is taken gets -2, never through a link; what can't be
  // moved stays where it is.
  void take_in(const std::filesystem::path& old) const;
  // One's model is `model` in `in_folder` from now on, a file of the folder: its .toml says so, where it is.
  void follow(const std::filesystem::path& file, const std::string& in_folder, const std::string& model) const;

 private:
  // `file` from the folder on: how it is opened, through no link, and all of it that a guest is told.
  std::string in_folder(const std::filesystem::path& file) const;
  paperboat::files::Beneath at(const std::filesystem::path& file) const;
  std::filesystem::path root_, dir_;
};

// The folder that the runs of a model are in: its name, as every disk can have it.
std::string folder_of(const std::string& model);

}  // namespace articula

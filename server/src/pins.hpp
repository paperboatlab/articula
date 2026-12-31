// The runs a person pinned (articula#653), which stay with the folder or hub: each one results file (.pbr), which every
// Paperboat app reads, with what only Articula knows of the run as a part of its own (run_file.hpp). In a hub they are
// in .paperboat/articula/runs/<Model>/, in a folder in .articula/runs/<Model>/. As with the trash, nothing is read,
// written or deleted through a link, and no name is taken twice.
//
// A pinned run of the form before this one had what Articula knows of it in a .toml beside the .pbr. Such a one is read
// as it is, and made one file where the folder may be written (`convert`).
//
// Two servers have one hub open: the host's window's and `paperboat share`'s. So whatever writes a pinned run's file
// anew, or deletes it, holds that run (FileHold) for all of it, and then looks at what there is still to do.

#pragma once

#include <filesystem>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#include <nlohmann/json.hpp>
#include <paperboat/files/files.hpp>

#include "columns.hpp"
#include "run_file.hpp"

namespace articula {

class FileHold;

// What a pinned run keeps of `simulate`'s answer beside its curves and what its row of the list says.
inline constexpr const char* kBeside[] = {"over", "parameters", "failure", "messages", "said", "shapes"};

// What a results file holds, but for the curves: a run's head, as `simulate` answered it, the column of each of its
// `names`, and its rows.
struct Stored {
  nlohmann::json head;
  std::vector<std::string> ids;
  std::size_t rows = 0;
};

class Pins {
 public:
  // `root`: the open folder or hub; `dir`: where in it the pinned runs are.
  Pins(std::filesystem::path root, std::filesystem::path dir) : root_(std::move(root)), dir_(std::move(dir)) {}

  struct Pin {
    std::filesystem::path file;  // the .pbr
    nlohmann::json about;        // {model, file?, run, at, …}, and all else that was given to `put`
    bool old = false;            // a .toml is beside it still
  };
  // Those there, the oldest first; one that can't be read is left out.
  std::vector<Pin> list() const;
  // Writes a run into the folder: its `results` file with what is known `about` it. `scratch`: a path outside the folder
  // that nothing has, with whatever ending, for what is on its way; so it is for all that takes one here.
  Pin put(const nlohmann::json& about, const std::filesystem::path& results,
          const std::filesystem::path& scratch) const;
  // Copies the results file of one to `to`.pbr, outside the folder, and says what it holds: its `names` and `units`,
  // their columns and its rows.
  Stored read(const std::filesystem::path& file, const std::filesystem::path& to) const;
  // The same of such a copy.
  static Stored read_copy(const std::filesystem::path& pbr);
  void remove(const std::filesystem::path& file) const;
  // The file of one as it is, byte for byte, into `to`.pbr, outside the folder, and its .toml, if it has one, into
  // `to`.toml. False: its .pbr is gone, and there is nothing to take.
  bool take(const std::filesystem::path& file, const std::filesystem::path& to) const;
  // What was taken, back where it was, or under the next name that is free: where the .pbr is now. All, or nothing.
  std::filesystem::path give_back(const std::filesystem::path& file, const std::filesystem::path& from) const;
  // What a folder made a hub has in `old` moves here, a name that is taken gets -2, never through a link; what can't be
  // moved stays where it is.
  void take_in(const std::filesystem::path& old) const;
  // One's model is `model` in `in_folder` from now on, a file of the folder: its file says so. `reading`, if there is
  // one, is held only while the new file takes the old one's place.
  void follow(const std::filesystem::path& file, const std::string& in_folder, const std::string& model,
              const std::filesystem::path& scratch, std::mutex* reading = nullptr) const;
  // Makes one of the form before one file: written beside it, read back, and only then put in its place, after which
  // the .toml goes. False: it isn't of that form, or not any more. Throws, and it is as it was. `reading` as for follow.
  bool convert(const std::filesystem::path& file, const std::filesystem::path& scratch,
               std::mutex* reading = nullptr) const;

 private:
  // `file` from the folder on: how it is opened, through no link, and all of it that a guest is told.
  std::string in_folder(const std::filesystem::path& file) const;
  paperboat::files::Beneath at(const std::filesystem::path& file) const;
  // `convert`, with the run held.
  bool make_one(const FileHold& held, const std::filesystem::path& file, const std::filesystem::path& scratch,
                std::mutex* reading) const;
  std::filesystem::path root_, dir_;
};

// The folder that the runs of a model are in: its name, as every disk can have it.
std::string folder_of(const std::string& model);

}  // namespace articula

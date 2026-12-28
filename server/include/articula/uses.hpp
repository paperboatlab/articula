#pragma once

// Where the .mo files of the open folder or hub use a class, as Modelica's own lookup finds it (#631): what a rename of
// the class changes in them. Only names change, each at its place; every other byte stays.

#include <cstddef>
#include <filesystem>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace articula::uses {

struct Source {
  std::filesystem::path file;
  std::filesystem::path place;  // the folder where a class beside it is: the one that holds its package
  std::string text;
};

struct Found {
  std::map<std::size_t, std::string> texts;  // each file that changes, by its place in `files`: its new text
  std::set<std::size_t> taken;   // files where the new name is used already, or a name would mean something else: with
                                 // none, the rename back gives every file its text again
  std::set<std::size_t> unread;  // files with a comment, string or quoted name that never ends
};

// The rename of the class `name`, the one that the file `files[target]` declares at the top, to `new_name`, in every one
// of `files`: a part, `extends`, a redeclaration, an `import`, a full name, a link in a documentation. A name that
// Modelica looks up as something else (a library's class, a component) stays, and so do comments and other strings.
// `libraries` tells the installed libraries' folders, asked only where a name may come from one. With `new_name` =
// `name`, the files that use the class are told, their texts as they were. `left`: files that will stay as they are (by
// their place in `files`): the new name may stand there, as a rename back finds it where the rename left it.
using Libraries = std::function<std::vector<std::filesystem::path>()>;
Found rename(const std::vector<Source>& files, std::size_t target, std::string_view name, std::string_view new_name,
             const Libraries& libraries = {}, const std::set<std::size_t>& left = {});

}  // namespace articula::uses

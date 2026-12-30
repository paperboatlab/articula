#pragma once

// Which code only computes and reads when omc evaluates it, and which would run or write something: told from its
// text, without evaluating any of it. With `reading`, code that reads this computer's files or environment counts like
// code that runs or writes: for whoever may not see them.

#include <filesystem>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace articula::screen {

// Whether Modelica itself defines `name`: `sqrt`, `der`, `Clock`.
bool builtin(std::string_view name);

// The last names of the classes, in the libraries under `dirs`, that reach an external function which runs or writes
// something: by their own `external`, or through what they use or extend. Read from the libraries' files, and made
// again when one of those files changes. Throws where the libraries can't be listed or read.
std::set<std::string> acting_names(const std::vector<std::filesystem::path>& dirs, bool reading = false);

// Whether `code`, Modelica source, declares an external function or names one of `acting`. True too where its comments,
// strings or names can't be told apart for sure.
bool acts(std::string_view code, const std::set<std::string>& acting, bool reading = false);

// Where in `code` the first thing `acts` counts is, a class with an external clause of its own before any other: the
// class's dotted name (its `within` included; "" where none can be told). Nothing where `code` holds none.
struct Holder {
  std::string cls;
  bool external;
  int line;
};
std::optional<Holder> holder(std::string_view code, const std::set<std::string>& acting, bool reading = false);

// What a Modelica file says of classes at the top: those it declares there (none where it is `within` a package), and the
// first parts of the names its classes use, which name one of the top unless something nearer has that name.
struct Tops {
  std::set<std::string> declared, named;
};
Tops tops(std::string_view code);

// A class that Modelica files declare, as a search lists it (search_parts.cpp).
struct Listed {
  std::string name;  // full: `Lib.Sub.Cls`
  std::string kind;  // "model", "package", "function", …
  std::string says;  // its description string
  std::filesystem::path file;
  bool top, packaged;  // it stands at the top; in a package
  bool hidden;         // it is in a `protected` section, or in a class that is
  // full names, as far as these files say: what it extends, and what its parts are of
  std::vector<std::string> bases, types;
};
// Every class that `files` declare. A file that can't be read, or whose text never ends a comment, gives none.
std::vector<Listed> listed(const std::vector<std::filesystem::path>& files);

// `acts` of the Modelica file at `path`, or of every one in the folder there. Throws where they can't be read.
bool files_act(const std::filesystem::path& path, const std::set<std::string>& acting, bool reading = false);

}  // namespace articula::screen

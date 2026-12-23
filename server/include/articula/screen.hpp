#pragma once

// Which code only computes and reads when omc evaluates it, and which would run or write something: told from its
// text, without evaluating any of it. With `reading`, code that reads this computer's files or environment counts like
// code that runs or writes: for whoever may not see them.

#include <filesystem>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace articula::screen {

// The last names of the classes, in the libraries under `dirs`, that reach an external function which runs or writes
// something: by their own `external`, or through what they use or extend. Read from the libraries' files, and made
// again when one of those files changes. Throws where the libraries can't be listed or read.
std::set<std::string> acting_names(const std::vector<std::filesystem::path>& dirs, bool reading = false);

// Whether `code`, Modelica source, declares an external function or names one of `acting`. True too where its comments,
// strings or names can't be told apart for sure.
bool acts(std::string_view code, const std::set<std::string>& acting, bool reading = false);

// The same of the Modelica file at `path`, or of every one in the folder there. Throws where they can't be read.
bool files_act(const std::filesystem::path& path, const std::set<std::string>& acting, bool reading = false);

}  // namespace articula::screen

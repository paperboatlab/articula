#pragma once

// What of a folder's code this computer was told it may evaluate (guard.hpp). Kept in Articula's folder of this
// computer, never in the folder the code is in, and for the code as it is: any change to it makes it other code.

#include <filesystem>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace articula::allow {

// The files that are the code of `project` (empty: none), in order: those of its files that are code by their name, all
// that lies in its Resources folders, and of each of `outside` (loaded from outside it and from the installed
// libraries) a folder's every file, or a file and the Resources beside it.
std::vector<std::filesystem::path> code_files(const std::filesystem::path& project,
                                              const std::vector<std::filesystem::path>& outside);

// Each of those files with what it holds, by digest, and each linked folder among them with where it leads. Throws
// where a file or a folder can't be read.
using Contents = std::map<std::filesystem::path, std::string>;
Contents contents(const std::filesystem::path& project, const std::vector<std::filesystem::path>& outside);

// The name of that code as it is now, with `unsaved`, the text of the classes that have no file.
std::string key(const std::filesystem::path& project, const Contents& files, const std::vector<std::string>& unsaved);

bool allowed(const std::string& key);
// Keeps `key`, the name of the code of `project` (empty: no folder) with `files` in it. A shared hub's server keeps none:
// whoever comes through it is a guest (shared.hpp).
void allow(const std::string& key, const std::filesystem::path& project = {}, const Contents& files = {});
// Whether code of `project` was allowed before, and the folder's own files aren't as they were at any of those times.
bool changed(const std::filesystem::path& project, const Contents& files);

std::string sha256(std::string_view bytes);  // as hex

}  // namespace articula::allow

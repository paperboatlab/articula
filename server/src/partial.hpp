// The result file of a simulation that still goes, or that was ended from outside: OpenModelica's MAT 4 file, whose
// rows come one after the other at its end, or CSV.

#pragma once

#include <filesystem>
#include <optional>

namespace articula {

// The time of the last whole row; none before the first, and for any other file.
std::optional<double> reached(const std::filesystem::path& result);

// A program that was ended in the middle never wrote how many rows there are, and its last row may be cut: puts both
// right, so the file reads as one that ended. Leaves any other file as it is.
void finish(const std::filesystem::path& result);

}  // namespace articula

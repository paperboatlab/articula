#pragma once

// Reading a station package, a .pst (a zip, as Simplicial's scripts/package_station.py writes it), for
// `articula export --from-pst` (F6, articula#186).

#include <filesystem>
#include <functional>
#include <map>
#include <stdexcept>
#include <string>

namespace articula {

struct PstError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// The members of `pst` that `wanted` takes (by their name in the package, "modelica/X.mo"), name → bytes. Refuses
// (PstError, naming the file) what isn't a station package (no PACKAGE.json), a member's name that is absolute or
// leaves the package (..), and a member it takes past 64 MiB.
std::map<std::string, std::string> read_pst(const std::filesystem::path& pst,
                                            const std::function<bool(const std::string& name)>& wanted);

}  // namespace articula

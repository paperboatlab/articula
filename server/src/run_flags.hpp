// The flags of a run, for the ops and for the generator.
#pragma once

#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

#include "articula/omc.hpp"

namespace articula {

// "a=1,b=2" from {"a": 1, "b": "2"}, as omc's -override takes it: names as Modelica writes them and finite numbers only,
// so nothing else reaches the simulator's flags.
std::string override_list(const nlohmann::json& given, const std::string& prefix = "");
// The parts of a list of names, or of name=value, spaces left out. A comma inside brackets is between an array's
// subscripts (R[1,2]), so its name stays whole, as omc's -override keeps it.
std::vector<std::string> names_in(std::string_view list);
// The flags of a run: its solver, the parameters it overrides (an override_list) and any others, as -name or -name=value.
struct RunFlags {
  std::string method = "dassl", set;
  std::vector<std::string> more;
  // As omc's `simflags` takes them. A run is always given them: without any, omc takes the ones that the model's own
  // annotation names, also a solver it no longer has.
  std::string text() const;
};
// The flags that the model's own setup names (__OpenModelica_simulationFlags), as a run from the page has them
// (solver.ts). The values of `given` go before its overrides; those it takes are added to `given`.
RunFlags own_flags(Omc& omc, const std::string& model, nlohmann::json& given);

}  // namespace articula

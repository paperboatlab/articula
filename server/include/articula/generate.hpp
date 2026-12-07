#pragma once

// A Modelica model as a Paperboat station (#160 contracts §6): `articula generate`
// and Studio's "Export station" both call generate().
//
//   <model>-cpp/
//     station.toml descriptor.toml README.md   written once: yours to edit afterwards
//     CMakeLists.txt main.cpp domain/…         rewritten on every generate
//     modelica/<Model>.mo                      the source, for the round trip
//     fmu/<Model>.fmu                          the FMU path only
//
// Path `ode`: the backend DAE (dumpXMLDAE) becomes a paperboat::Model whose equations are
// plain C++, linking only paperboat::core. Path `fmu`: omc's co-simulation FMU behind a
// StationObject adapter. `auto` takes ode unless the model has events or calls a function the C++ can't (an
// external function with no C source, a table), and says why. An external "C" function's C is copied into
// domain/externals/ and compiled as C, as the station's module compiles it (articula#184).

#include <filesystem>
#include <functional>
#include <optional>
#include <map>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include "articula/omc.hpp"

namespace articula {

struct GenerateError : std::runtime_error {
  using std::runtime_error::runtime_error;
};

// A linear station's matrices (transfer_export's linear-station): x' = A x + B u, y = C x + D u around the
// operating point. inputs and outputs: the class's port names; states: what each x[i] is (the model's states).
struct LinearSpec {
  std::vector<std::string> states = {}, inputs = {}, outputs = {};
  std::vector<std::vector<double>> A = {}, B = {}, C = {}, D = {};
};

struct GenerateOptions {
  std::filesystem::path source;  // the .mo file
  std::string model = {};        // its qualified class; "" = the one class the file has
  std::filesystem::path out = {};  // "" = ./<model>-cpp
  std::string path = "auto";     // "auto", "ode" or "fmu"
  // Studio's preview (articula/0 `generate` with dry): nothing touches the disk. The files that
  // would be written come back in GenerateResult::files; the fmu path builds nothing, so no files.
  bool dry = false;
  // Studio: generate the class as loaded in omc (unsaved edits included), never reloading `source`;
  // a loadFile would build the stale file and wipe the edits from the session.
  bool live = false;
  // For a .pst, whose station runs as WebAssembly (simplicial#256): an FMU, native code, can't be in one, so the FMU
  // path is refused, with why the equations path refused the model, before omc builds anything (articula#244).
  bool pack = false;
  // The solver inside an FMU (OpenModelica's CS FMUs have two): "cvode" or "euler".
  std::string fmu_solver = "cvode";
  // Called as the stages go by: "check", "flatten", "generate", "build", fraction 0..1.
  std::function<void(std::string_view stage, double fraction)> progress = {};
  // A linear station: its generated Model also gives these matrices, exactly (Model::linear()).
  std::optional<LinearSpec> linear = {};
};

struct GenerateResult {
  std::string model;   // qualified class
  std::string name;    // its station name, e.g. "dc-motor"
  std::filesystem::path out;
  std::string path;    // "ode" or "fmu"
  std::string reason;  // why that path
  std::vector<std::string> notices;  // what was simplified or assumed
  std::vector<std::filesystem::path> written;
  std::map<std::string, std::string> files;  // dry only: relative path → text
  bool dry = false;
};

GenerateResult generate(Omc& omc, const GenerateOptions& options);

struct CheckResult {
  bool ok = false;
  std::string model;
  std::string message;  // omc's checkModel text, plus its errors when not ok
};
CheckResult check(Omc& omc, const std::filesystem::path& source, const std::string& model = {});

// --- the pieces, for tests ---

// "DCMotor" → "dc-motor"; "Modelica.Mechanics.X" → "x".
std::string station_name(std::string_view model);

// A station.toml with its `native` line set to `native` under [station], or none when it is empty: why the station has
// no module (the FMU path's reason), which Simplicial's Start reads to build and start it natively instead of in
// Paperboat's station host (paperboat#301). The file's other lines, a user's edits included, are kept. Goes with the
// FMU path in F6 (articula#186).
std::string with_native(std::string station_toml, const std::string& native);

// The dense LU a station's linear torn sets are solved with (F1, articula#181), as C++ the generator puts in each
// station that has one: solve_torn(a, b, n, what, t) solves the n×n row-major a·z = b in place (b becomes z), with
// row partial pivoting in a fixed order; a pivot that isn't finite or is at most 1e-12 of its row's largest |entry| throws
// std::runtime_error("<what> is singular at t = <t>"), `what` naming the set ("the torn set of equations 3, 4"). With
// it (F2, articula#182), solve_newton(z, n, residual, jacobian, what, t): damped Newton on a nonlinear set or the
// initial problem from z, fixed tolerances (kNewton*) and at most 50 iterations, else "<what> did not converge at t = <t> …"; and fd_jacobian(),
// forward differences in a fixed order. Needs <cmath>, <cstdio>, <stdexcept>, <string>, <utility> and <vector>.
std::string torn_solver_cpp();

// For tests: the ODE path's domain C++ for a back-end DAE as dumpXMLDAE writes it (no props from the class itself), with
// the initial equations of `flat`, the model as instantiateModel prints it (none when empty).
std::string ode_from_dae(std::string_view xml, const std::string& model, std::string_view flat = {});
// The same with MultiBody shapes (F5, articula#185): `shapes` as visual_shapes() reads omc's _visual.xml, crefs left as
// names, in JSON.
std::string ode_from_dae_with_shapes(std::string_view xml, const std::string& model, std::string_view shapes);

// For tests: the files under domain/ the same DAE's external functions need (F4, articula#184), their C not looked for:
// externals/<id>_externals.c, each called function's wrapper after its C function's prototype.
std::map<std::string, std::string> ode_externals_from_dae(std::string_view xml, const std::string& model, std::string_view flat = {});

// A Modelica expression as omc prints it (backend DAE) → C++. `name(var, der)` spells a
// variable (der: its derivative). Throws GenerateError naming what it can't translate.
std::string to_cpp(std::string_view expr, const std::function<std::string(std::string_view name, bool der)>& name);

}  // namespace articula

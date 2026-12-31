#pragma once

// A Modelica model as a Paperboat station (#160): `articula generate`
// and Studio's "Export station" both call generate().
//
//   <model>-cpp/
//     station.toml descriptor.toml README.md   written once: yours to edit afterwards
//     CMakeLists.txt main.cpp domain/…         rewritten on every generate
//     modelica/<Model>.mo                      the source, for the round trip
//
// The backend DAE (dumpXMLDAE) becomes a paperboat::Model whose equations are plain C++, linking only
// paperboat::core, the equations path (`ode`; `auto` is the same). A model it can't take yet (a binary-only external
// function, say) can't be a station yet: generate says why. There is no FMU path (F6, articula#186): a station runs
// as WebAssembly, and an FMU is native code. An external "C" function's C is copied into domain/externals/ and
// compiled as C, as the station's module compiles it (articula#184).

#include <filesystem>
#include <functional>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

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
  std::filesystem::path source;    // the .mo file
  std::string model = {};          // its qualified class; "" = the one class the file has
  std::filesystem::path out = {};  // "" = ./<model>-cpp
  // Studio's preview (articula/0 `generate` with dry): nothing touches the disk. The files that
  // would be written come back in GenerateResult::files.
  bool dry = false;
  // Studio: generate the class as loaded in omc (unsaved edits included), never reloading `source`;
  // a loadFile would build the stale file and wipe the edits from the session.
  bool live = false;
  // Called as the stages go by: "check", "flatten", "generate", "build", fraction 0..1.
  std::function<void(std::string_view stage, double fraction)> progress = {};
  // A linear station: its generated Model also gives these matrices, exactly (Model::linear()).
  std::optional<LinearSpec> linear = {};
};

struct GenerateResult {
  std::string model;  // qualified class
  std::string name;   // its station name, e.g. "dc-motor"
  std::filesystem::path out;
  std::string path;                  // "ode"
  std::string reason;                // why that path
  std::vector<std::string> notices;  // what was simplified or assumed
  // Those of them that say what of the model the station hasn't: a parameter that is no prop, an assert it doesn't check
  std::vector<std::string> left_out;
  std::vector<std::filesystem::path> written;
  std::map<std::string, std::string> files;  // dry only: relative path → text
  bool dry = false;
};

/** What `model` sets on its parts that its station has as props, as `motor.R`: [{"part", "name", "value", "unit"?}], an
 *  array's elements each by itself. By generate()'s rule, read off omc's flat model: one that omc evaluates is `final`
 *  there and none. One that nothing in the station reads, which generate() leaves out, is still among them. */
nlohmann::json part_settings(Omc& omc, const std::string& model);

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

// A station.toml without the `native` line an FMU-path export wrote under [station] (Articula 0.2 and 0.3: why it had no
// module), which a station exported again on the equations path loses (F6, articula#186). Its other lines, a user's
// edits included, are kept.
std::string without_native(std::string station_toml);

// The dense LU a station's linear torn sets are solved with (F1, articula#181), as C++ the generator puts in each
// station that has one: solve_torn(a, b, n, what, t) solves the n×n row-major a·z = b in place (b becomes z), with
// row partial pivoting in a fixed order; a pivot that isn't finite or is at most 1e-12 of its row's largest |entry| throws
// std::runtime_error("<what> is singular at t = <t>"), `what` naming the set ("the torn set of equations 3, 4"). With
// it (F2, articula#182), solve_newton(z, n, residual, jacobian, what, t): damped Newton on a nonlinear set or the
// initial problem from z, fixed tolerances (kNewton*) and at most 50 iterations, else "<what> did not converge at t = <t> …"; and fd_jacobian(),
// forward differences in a fixed order. Needs <cmath>, <cstdio>, <stdexcept>, <string>, <utility> and <vector>.
std::string torn_solver_cpp();

// What a station with closed chains gets after it (articula#799), and after its own kChains and kPlaces: close_chain()
// closes one from a guess, and follow(at, last) goes from the chains' last place (kPlaces unknowns, then each chain's
// determinant) to where `at` closes them now, in steps that keep them on their side. Needs <algorithm> and <array> too.
std::string chain_solver_cpp();

// For tests: the ODE path's domain C++ for a back-end DAE as dumpXMLDAE writes it (no props from the class itself), with
// the initial equations of `flat`, the model as instantiateModel prints it (none when empty). `numbers`: what model.json
// would have of them, which the code reads through register_model()'s About.
std::string ode_from_dae(std::string_view xml, const std::string& model, std::string_view flat = {},
                         std::map<std::string, double>* numbers = nullptr);
// What `flat` asserts and that station doesn't check, each with why: "assert(…): a station shows no warnings".
std::vector<std::string> ode_left_out(std::string_view xml, const std::string& model, std::string_view flat);
// The line of a class's `source` with an assert of the flat model, found by its message; 0 when it isn't there.
std::size_t assert_line(std::string_view source, std::string_view text);
// The same with MultiBody shapes (F5, articula#185): `shapes` as visual_shapes() reads omc's _visual.xml, crefs left as
// names, in JSON.
std::string ode_from_dae_with_shapes(std::string_view xml, const std::string& model, std::string_view shapes,
                                     std::map<std::string, double>* numbers = nullptr);

// For tests: the files under domain/ the same DAE's external functions need (F4, articula#184), their C not looked for:
// externals/<id>_externals.c, each called function's wrapper after its C function's prototype.
std::map<std::string, std::string> ode_externals_from_dae(std::string_view xml, const std::string& model,
                                                          std::string_view flat = {});

// A Modelica expression as omc prints it (backend DAE) → C++. `name(var, der)` spells a
// variable (der: its derivative). Throws GenerateError naming what it can't translate.
std::string to_cpp(std::string_view expr, const std::function<std::string(std::string_view name, bool der)>& name);

}  // namespace articula

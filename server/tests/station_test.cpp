// Generated stations compiled and run: torn sets, events, initial equations, shapes, external C functions, MSL tables.
#include "../src/rig.hpp"
#include "support.hpp"
#include "articula/guard.hpp"

// The LU a station solves its linear torn sets with (F1, #181), compiled here as the station compiles it, warning-free
// (-Wshadow: QA on 0.3.1 saw one on the Newton solve's `what`).
// The test hooks' code with model.json's numbers after it, as comments that run_events() reads back.
static std::string with_numbers(std::string code, const std::map<std::string, double>& numbers) {
  for (const auto& [name, value] : numbers) {
    char text[64];
    std::snprintf(text, sizeof text, "%a", value);
    code += "//# " + std::string(text) + " " + name + "\n";
  }
  return code;
}
static std::string ode_of(std::string_view xml, const std::string& model, std::string_view flat = {}) {
  std::map<std::string, double> numbers;
  std::string code = mo::ode_from_dae(xml, model, flat, &numbers);
  return with_numbers(std::move(code), numbers);
}
static std::string ode_of_shapes(std::string_view xml, const std::string& model, std::string_view shapes) {
  std::map<std::string, double> numbers;
  std::string code = mo::ode_from_dae_with_shapes(xml, model, shapes, &numbers);
  return with_numbers(std::move(code), numbers);
}
// The C++ that fills a model::About's numbers from those comments.
static std::string numbers_of(const std::string& code) {
  std::string out;
  std::istringstream lines(code);
  for (std::string line; std::getline(lines, line);) {
    if (!line.starts_with("//# ")) continue;
    const std::size_t at = line.find(' ', 4);
    std::string name;
    for (const char c : line.substr(at + 1)) {
      if (c == '"' || c == '\\') name += '\\';
      name += c;
    }
    out += "  about.numbers[\"" + name + "\"] = " + line.substr(4, at - 4) + ";\n";
  }
  return out;
}

TEST_CASE("a station's torn-set LU pivots, solves and refuses a singular set", "[articula]") {
#ifdef _WIN32
  SKIP("compiles with the host's c++");
#endif
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) SKIP("no c++ on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-lu-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "lu.cpp") << "#include <cmath>\n#include <cstdio>\n#include <stdexcept>\n#include "
                                   "<string>\n#include <utility>\n#include <vector>\n"
                                << mo::torn_solver_cpp() << R"(
int main() {
  // a zero first pivot: the rows must swap; z = (1, 2, 3)
  double a[9] = {0, 2, 1, 1, 1, 1, 2, 1, 0}, b[3] = {7, 6, 4};
  solve_torn(a, b, 3, "the torn set of equations 1, 2, 3", 0.0);
  std::printf("%.17g %.17g %.17g\n", b[0], b[1], b[2]);
  for (int k = 0; k < 2; ++k) {
    double s[4] = {1, 2, 2, 4}, near[4] = {1, 1, 1, 1 + 1e-15}, c[2] = {1, 1};
    try {
      solve_torn(k ? near : s, c, 2, "the torn set of equations 15, 14", 0.5);
      std::printf("solved\n");
    } catch (const std::runtime_error& e) {
      std::printf("%s\n", e.what());
    }
  }
  // one equation in small units: well conditioned, though its second pivot is 1e-15 beside entries of 1e2; z = (1, 1)
  double small[4] = {1e-15, 2e-15, 1e2, 3e2}, c[2] = {3e-15, 4e2};
  solve_torn(small, c, 2, "the torn set of equations 3, 4", 0.0);
  std::printf("%.17g %.17g\n", c[0], c[1]);
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(std::system(("c++ -std=c++20 -O2 -Wall -Wextra -Wshadow -Werror -o " + q + "/lu " + q + "/lu.cpp > " + q +
                       "/cc.log 2>&1")
                          .c_str()) == 0);
  REQUIRE(std::system((q + "/lu > " + q + "/out.txt").c_str()) == 0);
  std::ifstream out(dir / "out.txt");
  double z0 = 0, z1 = 0, z2 = 0;
  out >> z0 >> z1 >> z2;
  CHECK(z0 == Catch::Approx(1.0).margin(1e-12));
  CHECK(z1 == Catch::Approx(2.0).margin(1e-12));
  CHECK(z2 == Catch::Approx(3.0).margin(1e-12));
  std::string line;
  std::getline(out, line);
  std::getline(out, line);
  CHECK(line == "the torn set of equations 15, 14 is singular at t = 0.5");
  std::getline(out, line);
  CHECK(line == "the torn set of equations 15, 14 is singular at t = 0.5");  // a pivot of 1e-15: singular too
  double s0 = 0, s1 = 0;
  out >> s0 >> s1;
  CHECK(s0 == Catch::Approx(1.0).epsilon(1e-9));  // its row's own scale, not the set's
  CHECK(s1 == Catch::Approx(1.0).epsilon(1e-9));
  fs::remove_all(dir);
}

// A dummy derivative (index reduction) the torn set solves for: omc names it $DER.y, and an equation may read it as
// der(y), as spell() does. Either way it is the set's unknown, not a value read before the solve (#201's review).
TEST_CASE("a torn set's dummy derivative is its unknown whether written $DER.y or der(y)", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "dummy_der.xml");  // omc's dump of Dd
  REQUIRE(xml.find("<equation id=\"1\">o + $DER.y = $cse1") != std::string::npos);
  std::string as_der = xml;
  for (const std::string eq : {"<equation id=\"1\">o + $DER.y", "<equation id=\"2\">$DER.y"}) {
    const auto at = as_der.find(eq);
    REQUIRE(at != std::string::npos);
    as_der.replace(at + eq.size() - 6, 6, "der(y)");
  }
  const std::string code = ode_of(xml, "Dd");
  INFO(code);
  CHECK(code.find("v.der_y = torn_1_b[1];") != std::string::npos);
  CHECK(ode_of(as_der, "Dd") == code);
}

// The initial equations (F2, #182): omc's back end drops them, so the generator reads them from the flat model, and
// start() solves them for the states not fixed, by Newton from their start values. Init's flat model, as omc prints it,
// with a function before the class (its own algorithm section isn't the model's).
static std::string init_flat(const std::string& initial) {
  return "function Twice\n  input Real u;\n  output Real y;\nalgorithm\n  y := 2.0 * u;\nend Twice;\n\n"
         "class Init\n  parameter Real k = 2.0;\n  Real x(start = 0.5);\n  Real y(start = 1.0, fixed = true);\n"
         "  Real z(start = 1.0);\n  Real w(start = 0.3);\n  output Real o;\n" +
         initial +
         "equation\n  der(x) = 1.0 - k * x - z;\n  der(y) = z - y;\n  z + w ^ 3.0 = x;\n  w - z = sin(y);\n  o = "
         "z;\nend Init;\n";
}

TEST_CASE("start() solves the initial equations for the states not fixed, and refuses a count that doesn't match",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init
  const std::string code = ode_of(xml, "Init", init_flat("initial equation\n  der(x) = 0.0 \"steady\";\n"));
  INFO(code);
  // x (state 1) from its start value; y is fixed, so it stays a prop
  CHECK(code.find("State x0 = {get_or(in, \"y_start\"), of(\"start x\")};") != std::string::npos);
  CHECK(code.find("x[1] = z[0];") != std::string::npos);
  CHECK(code.find("out[0] = (v.der_x) - (0.0);") != std::string::npos);
  CHECK(code.find("fd_jacobian(init_r, ") != std::string::npos);
  CHECK(code.find("\"the initial problem for x\", 0.0);") != std::string::npos);
  CHECK(code.find("x0[1] = init_z[0];") != std::string::npos);
  CHECK(code.find("Vars eval(") < code.find("State start("));  // start() evaluates the equations
  // none: x starts at its start value, as omc's own would (with a warning)
  const std::string none = ode_of(xml, "Init", init_flat(""));
  CHECK(none.find("init_r") == std::string::npos);
  CHECK(none.find("State start([[maybe_unused]] const Values& in, [[maybe_unused]] const Params& p_) { return "
                  "{get_or(in, \"y_start\"), of(\"start x\")}; }") != std::string::npos);
  // an assert() or terminate() in the section is a check, not an equation (#203's review): still one for x
  const std::string checked = ode_of(xml, "Init",
                                     init_flat("initial equation\n  assert(k > 0.0, \"k; must be positive\");\n"
                                               "  der(x) = 0.0;\n  terminate(\"never\") \"a comment\";\n"));
  CHECK(checked.find("solve_newton(init_z, 1, init_r,") != std::string::npos);
  // more equations than states to solve for, or an initial algorithm: not on the ODE path
  CHECK_THROWS_WITH(ode_of(xml, "Init", init_flat("initial equation\n  der(x) = 0.0;\n  z = 0.0;\n")),
                    Catch::Matchers::ContainsSubstring("2 initial equations for 1 state not fixed (x)"));
  // fewer: what the others need is said
  std::string loose = xml;
  const std::string is_fixed = "<fixed string=\"true\">";  // y's
  for (std::size_t at = 0; (at = loose.find(is_fixed, at)) != std::string::npos;)
    loose.replace(at, is_fixed.size(), "<fixed string=\"false\">");
  CHECK_THROWS_WITH(ode_of(loose, "Init", init_flat("initial equation\n  der(x) = 0.0;\n")),
                    Catch::Matchers::ContainsSubstring("1 initial equation for 2 states not fixed (") &&
                        Catch::Matchers::ContainsSubstring("): each of them needs one, or a start value with fixed"));
  CHECK_THROWS_WITH(ode_of(xml, "Init", init_flat("initial algorithm\n  x := 1.0;\n")),
                    Catch::Matchers::ContainsSubstring("an initial algorithm"));
}

static std::string put_in(std::string text, const std::string& was, const std::string& is) {
  const auto at = text.find(was);
  REQUIRE(at != std::string::npos);
  return text.replace(at, was.size(), is);
}

// What omc has for a closed chain of bodies, a Spherical joint or a free body, and for a FixedRotation: refused in words
// that say which, and not by the name or the count that the generator stumbles over.
TEST_CASE("a model whose states change, or with a parameter an initial equation solves, is refused in plain words",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init
  const std::string k = R"(<variable id="1" name="k" variability="parameter")";
  const std::string sets = put_in(put_in(xml, k, R"(<variable id="1" name="$STATESET1.A[1]" variability="parameter")"),
                                  "(-k) * x", "(-$STATESET1.A[1]) * x");
  CHECK_THROWS_WITH(ode_of(sets, "Init", init_flat("")),
                    Catch::Matchers::ContainsSubstring("its states change while it runs") &&
                        Catch::Matchers::ContainsSubstring("a Spherical joint") &&
                        !Catch::Matchers::ContainsSubstring("STATESET"));
  const auto with_inverse = [](const std::string& initial) {
    return put_in(init_flat("initial equation\n  " + initial + ";\n"), "  Real w(",
                  "  protected parameter Real r.R_inv[1](unit = \"1\", fixed = false);\n  Real w(");
  };
  const std::string turned = with_inverse("r.R_inv = turned(r.R)");
  // nothing reads it: neither it nor its equation is needed
  CHECK(ode_of(xml, "Init", turned) == ode_of(xml, "Init", init_flat("")));
  const std::string known = "</variablesList>\n</knownVariables>";
  const std::string read =
      put_in(put_in(xml, known, R"(<variable id="2" name="r.R_inv[1]" variability="parameter"></variable>)" + known),
             "(-k) * x", "(-r.R_inv[1]) * x");
  // given by its own equation, or by one for another variable
  for (const auto& flat : {turned, with_inverse("w = 1.0")})
    CHECK_THROWS_WITH(ode_of(read, "Init", flat),
                      Catch::Matchers::ContainsSubstring("an initial equation gives the parameter r.R_inv its value"));
  // the free body's parameter z_0_fixed is none
  CHECK_NOTHROW(
      ode_of(xml, "Init", put_in(init_flat(""), "  Real w(", "  parameter Boolean b.z_0_fixed = false;\n  Real w(")));
}

// A torn set whose Jacobian is singular at the start values, as a closed chain's: the station would stop at its start.
TEST_CASE("a model whose station would be singular at its start is refused, one with other start values isn't",
          "[articula]") {
  std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init: o + w^3 = x
  xml = put_in(put_in(xml, "w - o = $cse1", "w * o = $cse1"), R"(<initialValue string="1.0">)",
               R"(<initialValue string="0.0">)");
  CHECK(ode_of(xml, "Init", init_flat("")).find("solve_newton(torn_") != std::string::npos);  // w from 0.3
  const std::string flat = put_in(xml, R"(<initialValue string="0.3">)", R"(<initialValue string="0.0">)");
  CHECK_THROWS_WITH(ode_of(flat, "Init", init_flat("")),
                    Catch::Matchers::ContainsSubstring("its equations for o, w are solved together") &&
                        Catch::Matchers::ContainsSubstring("stop at its start"));
}

// MultiBody's own maximum with no event, which its springs and other line forces have for their length, and what omc
// makes of its derivatives.
TEST_CASE("the maximum without an event of MultiBody's line forces is a station's too", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");
  const std::string max = "Modelica.Mechanics.MultiBody.Frames.Internal.maxWithoutEvent";
  const auto with = [&](const std::string& call) {
    return ode_of(put_in(xml, "(-k) * x", "(-k) * " + call), "Init", init_flat(""));
  };
  CHECK(with(max + "(x, 0.1)").find("std::fmax(x[1], 0.1)") != std::string::npos);
  CHECK(with(max + "_d(x, 0.1, k, 0.0)").find("((x[1]) > (0.1) ? (p_.k) : (0.0))") != std::string::npos);
  CHECK(with(max + "_dd(x, 0.1, 1.0, 2.0, k, 0.0)").find("((x[1]) > (0.1) ? (p_.k) : (0.0))") != std::string::npos);
}

// Two unknowns that only say where the parts are close a chain; with others the set is solved as ever.
TEST_CASE("a torn set that only says where the parts are is a closed chain", "[articula]") {
  std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init: o + w^3 = x
  const std::string plain = ode_of(xml, "Init", init_flat(""));
  CHECK(plain.find("solve_newton(torn_") != std::string::npos);
  CHECK(plain.find("kChains") == std::string::npos);
  for (const std::string start : {"1.0", "0.3"}) {
    const std::string value = "<initialValue string=\"" + start + "\">\n";
    xml = put_in(xml, value, "<unit string=\"&quot;rad&quot;\">\n</unit>\n" + value);
  }
  const std::string code = ode_of(xml, "Init", init_flat(""));
  CHECK(code.find("if (!close_chain(0, torn_") != std::string::npos);
  CHECK(code.find("constexpr const char* kChainNames[] = {\"the closed chain that ") != std::string::npos);
  CHECK(code.find("discrete() = discrete_start(state(), p_, props);") != std::string::npos);
}

// A closed chain's equations have several solutions, and it is in the one that goes on from its last place (#799):
// kept, whatever the step, also through a place where it lies flat, and said when there is none. The solver compiled here
// as the station compiles it.
TEST_CASE("a closed chain goes on from its last place, at every step, and says where it can't", "[articula]") {
#ifdef _WIN32
  SKIP("compiles with the host's c++");
#endif
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) SKIP("no c++ on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "chain.cpp") << "#include <algorithm>\n#include <array>\n#include <cmath>\n#include <cstdio>\n"
                                      "#include <stdexcept>\n#include <string>\n#include <utility>\n#include <vector>\n"
                                   << mo::torn_solver_cpp()
                                   << "constexpr std::size_t kChains = 1, kPlaces = 2;\nbool kMoved = false;\n"
                                   << mo::chain_solver_cpp() << R"(
struct Linkage {
  double a, b, c, g;  // the crank, the rod, the other arm (0: a slider), the ground between the two
  std::array<double, kPlaces + 2 * kChains> place{};
  double at = 0.0;  // the crank's angle there
  int places = 0;
  bool close(double phi, double* z, Fit& fit) const {
    const auto residual = [&](const double* q, double* out) {
      out[0] = a * std::cos(phi) + b * std::cos(q[0]) - (c > 0.0 ? c * std::cos(q[1]) + g : q[1]);
      out[1] = a * std::sin(phi) + b * std::sin(q[0]) - (c > 0.0 ? c * std::sin(q[1]) : 0.0);
    };
    const auto jacobian = [&](const double* q, const double*, double* j) {
      j[0] = -b * std::sin(q[0]), j[1] = c > 0.0 ? c * std::sin(q[1]) : -1.0;
      j[2] = b * std::cos(q[0]), j[3] = c > 0.0 ? -c * std::cos(q[1]) : 0.0;
    };
    return close_chain(0, z, 2, residual, jacobian, 0.0, fit);
  }
  void keep(double phi, const Way& way) {
    std::copy(way.z.begin(), way.z.end(), place.begin());
    place[2] = way.fit.det[0], place[3] = std::fmax(place[3], std::fabs(place[2]));
    at = phi, ++places;
  }
  Way go(double phi) const {
    return follow([&](double part, double* z, Fit& fit) { return close(part == 1.0 ? phi : at + part * (phi - at), z, fit); },
                  place.data());
  }
  // The crank from `from` to `to` in n steps, the first place near q0 and q1: the last place, or where it stopped.
  void turn(const char* what, double from, double to, int n, double q0, double q1) {
    Way way;
    way.z = {q0, q1};
    way.there = close(from, way.z.data(), way.fit);
    keep(from, way);
    double phi = from;
    for (int i = 1; i <= n; ++i) {
      const double next = i == n ? to : from + i * (to - from) / n;
      way = go(next);
      const double depth = std::fabs(way.fit.det[0]) / place[3];
      if (!way.there) break;
      phi = next;
      if (way.steps > kSteps && depth >= kClear) keep(phi, way);
    }
    std::printf("%s %.12f %.12f %.12f %d\n", what, phi, way.z[0], way.z[1], places);
  }
  // The crank already at `to` all along the way, as when a relation has switched what drives it: whether it got there,
  // and on the side it was on.
  void jump(double from, double to, double q0, double q1) {
    Way way;
    way.z = {q0, q1};
    way.there = close(from, way.z.data(), way.fit);
    keep(from, way);
    const bool side = std::signbit(way.fit.det[0]);
    kMoved = true;
    way = follow([&](double, double* z, Fit& fit) { return close(to, z, fit); }, place.data());
    kMoved = false;
    std::printf("jump %d %d 0 0\n", way.there ? 1 : 0, std::signbit(way.fit.det[0]) == side ? 1 : 0);
  }
};
int main() {
  const double turns = 1.2 - 6 * std::acos(-1.0);
  // three turns, in fine steps and in steps of about a radian: a four-bar, one that all but lies flat, a slider-crank
  for (const int n : {3000, 19}) {
    Linkage{0.3, 0.6, 0.45, 0.5}.turn("four-bar", 1.2, turns, n, 0.1, 1.0);
    Linkage{0.3, 0.6, 0.4, 0.5001}.turn("near", 1.2, turns, n, 0.1, 1.0);
    Linkage{0.3, 0.6, 0.0, 0.0}.turn("slider", 1.2, turns, n, -0.5, 0.6);
  }
  // two that lie flat, once and twice a turn, and go on in the way they were moving: a four-bar, and a parallelogram
  for (const int n : {3000, 19}) {
    Linkage{0.3, 0.6, 0.4, 0.5}.turn("fold", 1.2, turns, n, 0.1, 1.0);
    Linkage{0.3, 0.6, 0.3, 0.6}.turn("parallelogram", 1.2, turns, n, 0.0, 1.2);
  }
  // a dead point, where the rod and the arm are in line
  Linkage{0.35, 0.6, 0.4, 0.5}.turn("dead", 1.2, -1.2, 24000, 0.1, 1.0);
  // a jump of the crank from which the nearest solution is the other way the links go together
  Linkage{0.4, 0.6, 0.65, 0.5}.jump(0.2, -0.352, -0.9, -1.9);
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(std::system(("c++ -std=c++20 -O2 -Wall -Wextra -Wshadow -Werror -o " + q + "/chain " + q + "/chain.cpp > " +
                       q + "/cc.log 2>&1")
                          .c_str()) == 0);
  REQUIRE(std::system((q + "/chain > " + q + "/out.txt").c_str()) == 0);
  struct Line {
    double phi = 0, rod = 0, arm = 0;
    int places = 0;
  };
  std::map<std::string, std::vector<Line>> lines;
  std::ifstream out(dir / "out.txt");
  std::string what;
  for (Line one; out >> what >> one.phi >> one.rod >> one.arm >> one.places;) lines[what].push_back(one);
  const double three_turns = 1.2 - 6 * std::acos(-1.0);
  for (const std::string name : {"four-bar", "near", "slider", "fold", "parallelogram"}) {
    INFO(name);
    REQUIRE(lines[name].size() == 2);
    const Line fine = lines[name][0], coarse = lines[name][1];
    CHECK(fine.phi == Catch::Approx(three_turns).margin(1e-9));  // all three turns, in 3000 steps and in 19
    CHECK(coarse.phi == Catch::Approx(three_turns).margin(1e-9));
    CHECK(coarse.rod == Catch::Approx(fine.rod).margin(1e-9));
    CHECK(coarse.arm == Catch::Approx(fine.arm).margin(1e-9));
  }
  // after whole turns each is where it began: the rod and the arm in the first solution there is above the ground
  CHECK(lines["four-bar"][0].rod == Catch::Approx(0.211167153670).margin(1e-9));
  CHECK(lines["four-bar"][0].arm == Catch::Approx(1.121672243845).margin(1e-9));
  CHECK(lines["slider"][0].arm ==
        Catch::Approx(0.3 * std::cos(1.2) + std::sqrt(0.36 - std::pow(0.3 * std::sin(1.2), 2))).margin(1e-9));
  // the rod stays parallel to the ground, and the arm to the crank
  CHECK(lines["parallelogram"][0].rod == Catch::Approx(0.0).margin(1e-9));
  CHECK(lines["parallelogram"][0].arm == Catch::Approx(three_turns).margin(1e-9));
  // the jump stops, or keeps the side; it never changes it without a word
  REQUIRE(lines["jump"].size() == 1);
  CHECK((lines["jump"][0].phi == 0 || lines["jump"][0].rod == 1));
  // the rod and the arm in line: cos phi = (a^2 + g^2 - (b - c)^2) / (2 a g)
  REQUIRE(lines["dead"].size() == 1);
  CHECK(lines["dead"][0].phi == Catch::Approx(std::acos((0.35 * 0.35 + 0.25 - 0.04) / 0.35)).margin(2e-4));
  fs::remove_all(dir);
}

TEST_CASE("a private parameter is no prop, one of a class the model extends neither", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init
  const auto has_k = [&](const std::string& flat) {
    return ode_of(xml, "Init", flat).find("get_or(in, \"k\")") != std::string::npos;
  };
  CHECK(has_k(init_flat("")));
  for (const char* as : {"  protected parameter Real k = ", "  protected parameter Real k(unit = \"1\") = ",
                         "  protected final parameter Real k = "})
    CHECK_FALSE(has_k(put_in(init_flat(""), "  parameter Real k = ", as)));
}

// F5 (#185): a MultiBody shape's values come from the ODE's own variables, spelled as the equations spell them: a state
// from x, an unknown from eval()'s v, an alias through its binding, a parameter from Params, a number as it is. A value
// the DAE doesn't have draws as 0; the World's own arrows and letters never draw.
TEST_CASE("an ODE station draws its MultiBody shapes from its own variables (#185)", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init
  const json shapes = json::array({{{"ident", "bar.vis"},
                                    {"type", "box"},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {"x", "z", "k"}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", "o"},
                                    {"width", 0.125},
                                    {"height", "nowhere"},
                                    {"extra", 0},
                                    {"color", {255, 0, 16}}},
                                   {{"ident", "ball.vis"},
                                    {"type", "sphere"},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {0, 0, 0}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", 0.5},
                                    {"width", 0.5},
                                    {"height", 0.5},
                                    {"extra", 0},
                                    {"color", {0, 0, 255}}},
                                   {{"ident", "arm.vis"},
                                    {"type", "modelica://Lab/Resources/arm.stl"},
                                    {"src", "meshes/arm.stl"},
                                    {"coloured", true},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {0, 0, 0}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", 0.001},
                                    {"width", 0.001},
                                    {"height", 0.001},
                                    {"extra", 1},
                                    {"color", {0, 255, 0}}},
                                   {{"ident", "cap.vis"},
                                    {"type", "modelica://Lab/Resources/cap.stl"},
                                    {"src", "meshes/cap.stl"},
                                    {"coloured", false},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {0, 0, 0}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", 0.001},
                                    {"width", 0.001},
                                    {"height", 0.001},
                                    {"extra", 1},
                                    {"color", {0, 255, 0}}},
                                   {{"ident", "world.x_arrowLine"},
                                    {"type", "cylinder"},
                                    {"T", {1, 0, 0, 0, 1, 0, 0, 0, 1}},
                                    {"r", {0, 0, 0}},
                                    {"r_shape", {0, 0, 0}},
                                    {"lengthDir", {1, 0, 0}},
                                    {"widthDir", {0, 1, 0}},
                                    {"length", 1},
                                    {"width", 0.1},
                                    {"height", 0.1},
                                    {"extra", 0},
                                    {"color", {0, 0, 0}}}});
  const std::string code = ode_of_shapes(xml, "Init", shapes.dump());
  INFO(code);
  CHECK(code.find("const std::array<Look, 4> kShapes = {{") != std::string::npos);
  CHECK(code.find("Look{\"bar.vis\", 0, \"color bar.vis\"}") != std::string::npos);
  CHECK(code.find("//# 0x1.fe002p+23 color bar.vis\n") != std::string::npos);  // #ff0010
  CHECK(code.find("Look{\"ball.vis\", 1, \"color ball.vis\"}") != std::string::npos);
  CHECK(code.find("//# 0x1.fep+7 color ball.vis\n") != std::string::npos);
  // a mesh is a file of the station; one with colours of its own keeps them
  CHECK(code.find("Look{\"arm.vis\", 3, \"\", \"meshes/arm.stl\"}") != std::string::npos);
  CHECK(code.find("Look{\"cap.vis\", 3, \"color cap.vis\", \"meshes/cap.stl\"}") != std::string::npos);
  CHECK(code.find("//# 0x1.fep+15 color cap.vis\n") != std::string::npos);  // #00ff00
  CHECK(code.find("world.") == std::string::npos);
  // r = {x, z, k}: the state x (x[1]), z an alias of o, the parameter k; length o; height not in the DAE: 0
  CHECK(code.find("x[1], (v.o), p_.k,") != std::string::npos);
  // a number the shape was given is read from model.json, one the DAE has not is 0
  CHECK(code.find("v.o, p_.shape_bar_vis_22, 0.0}") != std::string::npos);
  CHECK(code.find("p_.shape_bar_vis_22 = of(\"shape bar.vis 22\");") != std::string::npos);
  CHECK(code.find("//# 0x1p-3 shape bar.vis 22\n") != std::string::npos);  // width, 0.125
  CHECK(code.find("  double k = 0.0;\n") != std::string::npos);
  CHECK(code.find("std::array<std::array<double, 24>, 4> shape_values(double t, Span x, Span u, const Params& p_)") !=
        std::string::npos);
  // drawn at the latest time derivatives_into() or outputs_into() was given, with that call's inputs (#240)
  CHECK(code.find("auto shape_rows() const { return shape_values(t_, x(), u_, p_); }") != std::string::npos);
  // the camera the page opens with is worked out by the station, so a length or a mass moves it without a build
  CHECK(code.find("nlohmann::json start_view(const paperboat::Registry& registry") != std::string::npos);
  CHECK(code.find("    keep(t, u);  // for the shapes\n    [[maybe_unused]] const Vars v = eval(t, x, u, p_);\n") !=
        std::string::npos);
  CHECK(code.find("    if (t > t_) keep(t, u);") != std::string::npos);
  CHECK(code.find("    if (t < t_) return;\n    t_ = t;\n    std::ranges::copy(u, u_.begin());\n") !=
        std::string::npos);
  CHECK(code.find("  mutable double t_ = 0.0;\n  mutable std::array<double, 0> u_{};\n") != std::string::npos);
  CHECK(code.find("paperboat::Entity shape_entity(") != std::string::npos);
  CHECK(code.find("entities(const std::string&, double) const override { return {}; }") == std::string::npos);
  // no shapes: no scene
  const std::string none = ode_of_shapes(xml, "Init", "[]");
  CHECK(none == ode_of(xml, "Init"));
  CHECK(none.find("entities(const std::string&, double) const override { return {}; }") != std::string::npos);
  CHECK(none.find("mutable") == std::string::npos);
}

// The SDK's Model as simplicial#284 has it (W2's outputs, feedthrough, states and linear, then the discrete state:
// d(), set_d(), discrete_states(), the protected discrete()), member for member, so that a generated station that
// would clash with it fails here. Only its bodies are stubs: what a run needs to call it is all it does.
static const char* kDiscreteSdk = R"(#pragma once
#include <cstddef>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
namespace paperboat {
using Values = std::map<std::string, double, std::less<>>;
inline double get_or(const Values& v, std::string_view id, double fallback = 0.0) {
  const auto it = v.find(id);
  return it == v.end() ? fallback : it->second;
}
struct Context { double t = 0, dt = 0; };
struct Entity {};
namespace toolkit {
namespace solve {
using State = std::vector<double>;
struct Options { double rtol = 1e-6, atol = 1e-9, min_step = 0.0, max_step = 0.0; int max_steps = 100000, sub_steps = 1; };
}  // namespace solve
struct LinearModel {
  std::vector<std::string> inputs = {}, outputs = {};
  std::size_t states = 0;
  std::vector<double> A = {}, B = {}, C = {}, D = {};
  bool discrete = false;
  double sample_time = 0.0;
};
struct StateDef { std::string id = {}, unit = {}; };
class StationObject {
 public:
  virtual ~StationObject() = default;
  virtual Values read() const = 0;
  virtual void step(const Context& ctx, const Values& in) = 0;
  virtual std::vector<Entity> entities(const std::string& id, double z) const = 0;
  virtual void link(std::string_view, StationObject&) {}
};
class Model : public StationObject {
 public:
  explicit Model(solve::State initial, std::string_view = "auto") : x_(std::move(initial)) {}
  Model(solve::State initial, std::string_view, solve::Options) : x_(std::move(initial)) {}
  virtual solve::State derivatives(double t, const solve::State& x, const Values& in) const = 0;
  virtual Values outputs(double, const solve::State&, const Values&) const { return read(); }
  virtual bool feedthrough() const { return false; }
  virtual std::vector<StateDef> states() const { return named("x", x_.size()); }
  virtual std::optional<LinearModel> linear() const { return std::nullopt; }
  void step(const Context&, const Values&) override {}
  const solve::State& x() const { return x_; }
  bool follows_run() const { return true; }
  virtual solve::State events(double, const solve::State&, const Values&) const { return {}; }
  virtual void on_event(std::size_t, double, solve::State&, const Values&) {}
  void set_x(const solve::State& x) { x_.assign(x.begin(), x.end()); }
  const solve::State& d() const { return d_; }
  void restore_d(solve::State d) { d_ = std::move(d); }
  void set_d(const solve::State& d) {
    if (d.size() != d_.size()) throw std::invalid_argument("set_d: the wrong size");
    d_ = d;
  }
  virtual std::vector<StateDef> discrete_states() const { return named("d", d_.size()); }
  void set_solver(std::string_view) {}
  void set_solver(std::string_view, solve::Options) {}
  void restart() {}
  double next_step() const { return 0.0; }
 protected:
  solve::State& state() { return x_; }
  solve::State& discrete() { return d_; }
 private:
  static std::vector<StateDef> named(const char* prefix, std::size_t n) {
    std::vector<StateDef> out;
    for (std::size_t i = 0; i < n; ++i) out.push_back({prefix + std::to_string(i + 1), ""});
    return out;
  }
  solve::State x_, d_;
};
// The SDK's: x, u and y as arrays, and Model's Values forms as its adapters, by the linked block's port ids.
class NumericModel : public Model {
 public:
  using Model::Model;
  virtual void derivatives_into(double t, std::span<const double> x, std::span<const double> u,
                                std::span<double> dx) const = 0;
  virtual void outputs_into(double, std::span<const double>, std::span<const double>, std::span<double>) const {}
  virtual std::size_t event_count() const { return 0; }
  virtual void events_into(double, std::span<const double>, std::span<const double>, std::span<double>) const {}
  virtual void take_event(std::size_t, double, std::span<double>, std::span<const double>) {}
  solve::State derivatives(double t, const solve::State& x, const Values& in) const final {
    solve::State dx(x.size(), 0.0);
    derivatives_into(t, x, numbers(in), dx);
    return dx;
  }
  Values outputs(double t, const solve::State& x, const Values& in) const final { return named_outputs(t, x, numbers(in)); }
  solve::State events(double t, const solve::State& x, const Values& in) const final {
    solve::State g(event_count(), 0.0);
    events_into(t, x, numbers(in), g);
    return g;
  }
  void on_event(std::size_t which, double t, solve::State& x, const Values& in) final { take_event(which, t, x, numbers(in)); }
  Values read() const final { return named_outputs(0.0, x(), numbers({})); }
  void set_ports(std::vector<std::string> inputs, std::vector<std::string> outputs) {
    inputs_ = std::move(inputs);
    outputs_ = std::move(outputs);
  }
 private:
  std::vector<double> numbers(const Values& in) const {
    std::vector<double> u;
    for (const auto& id : inputs_) u.push_back(get_or(in, id));
    return u;
  }
  Values named_outputs(double t, const solve::State& x, const std::vector<double>& u) const {
    std::vector<double> y(outputs_.size(), 0.0);
    outputs_into(t, x, u, y);
    Values out;
    for (std::size_t j = 0; j < y.size(); ++j) out[outputs_[j]] = y[j];
    return out;
  }
  std::vector<std::string> inputs_, outputs_;
};
}  // namespace toolkit
namespace solve = toolkit::solve;
using toolkit::Model;
using toolkit::NumericModel;
enum class Kind { Source };
struct Port { std::string id = {}, kind = {}, unit = {}, pin = {}; };
using PortDef = Port;
struct BlockDef { std::string type = {}, label = {}; Kind kind = Kind::Source; std::vector<Port> inputs = {}, outputs = {}; std::vector<int> params = {}; bool feedthrough = false; };
struct PropDef { std::string id = {}; double default_value = 0; std::string unit = {}; };
struct ObjectDef { std::string type = {}, label = {}, role = {}; std::vector<PropDef> props = {}; std::vector<int> links = {}; BlockDef block = {}; std::string description = {}; };
using Make = std::function<std::unique_ptr<Model>(const Values&)>;
// As Simplicial makes a station object (ObjectEntry::make): each prop of its def, the value given or else its default.
template <class T>
Make define_object(std::string, ObjectDef def) {
  return [def](const Values& given) {
    Values p;
    for (const auto& prop : def.props) p[prop.id] = get_or(given, prop.id, prop.default_value);
    auto model = std::make_unique<T>(p);
    std::vector<std::string> inputs, outputs;
    for (const auto& port : def.block.inputs) inputs.push_back(port.id);
    for (const auto& port : def.block.outputs) outputs.push_back(port.id);
    model->set_ports(inputs, outputs);
    return model;
  };
}
struct Registry {
  Make make;
  void add(Make m) { make = std::move(m); }
};
}  // namespace paperboat
)";
#ifndef _WIN32
// A station's domain `code` (namespace and register_<id>), compiled with the SDK's warnings against kDiscreteSdk and
// run as Simplicial runs events (Run::advance, simplicial#284): RK4 steps on a clock of `dt`; a function crosses when it
// goes from one side into or through 0 (`across`), never out of an exact 0, and one an event left at exactly 0 is on the
// side it came from (`rest_side`); a crossing is located by bisection on the step from its start, then on_event
// for each function that crossed. Its x and d at the start and at each target time, and its events. `inputs`: the
// station's inputs at time t, as the entries of its Values; with any, its outputs at those times too. `held`: they keep
// over each step the values of its start, as a sampled source's do. None without a c++ on PATH.
// domain/model.hpp as the generator writes it.
static const char* kAboutHeader = R"(#pragma once
#include <map>
#include <string>
#include <utility>
#include <vector>
#include <paperboat/sdk.hpp>
namespace model {
struct About {
  std::string name, label, description, icon;
  std::vector<std::pair<std::string, std::string>> connectors;
  std::map<std::string, double, std::less<>> numbers;
};
void register_model(paperboat::Registry& registry, const About& about);
}
)";
struct EventRun {
  std::string out;
  std::vector<std::pair<int, double>> events;         // (which, t)
  std::map<double, std::vector<double>> x, d;         // at each target, and at 0
  std::map<double, std::map<std::string, double>> y;  // the outputs there
  std::map<std::string, double> read;                 // what read() gives after the run
  std::string ended;                                  // what it ended with before the last target
  bool at(int which, double when, double margin = 1e-9) const {
    return std::any_of(events.begin(), events.end(),
                       [&](const auto& e) { return e.first == which && std::abs(e.second - when) < margin; });
  }
};
static std::optional<EventRun> run_events(const std::string& id, const std::string& code, const std::string& props,
                                          const std::vector<double>& targets, double dt = 1e-3,
                                          const std::string& inputs = "", bool held = false) {
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) return std::nullopt;
  const fs::path dir = fs::temp_directory_path() / ("articula-events-" + id);
  fs::remove_all(dir);
  fs::create_directories(dir / "paperboat");
  std::ofstream(dir / "paperboat" / "sdk.hpp") << kDiscreteSdk;
  std::ofstream(dir / "model.hpp") << kAboutHeader;
  std::ofstream(dir / "model.cpp") << code;
  std::string list;
  for (const double t : targets) list += (list.empty() ? "" : ", ") + std::to_string(t);
  std::ofstream(dir / "run.cpp")
      << "#include <algorithm>\n#include <cmath>\n#include <cstdio>\n#include <exception>\n#include \"model.hpp\"\n"
      << "using State = paperboat::solve::State;\nstatic void run() {\n  paperboat::Registry registry;\n"
      << "  model::About about;\n  about.name = \"" << id << "\";\n"
      << numbers_of(code) << "  model::register_model(registry, about);\n  auto m = registry.make({" << props << "});\n"
      << "  const double targets[] = {" << list << "};\n  const double dt = " << dt << ";\n"
      << "  const bool held = " << (held ? "true" : "false") << ";\n"
      << "  double of = -1.0;  // the time held inputs are of\n"
      << "  const auto in = [&of]([[maybe_unused]] double now) {\n"
      << "    [[maybe_unused]] const double t = of < 0 ? now : of;\n"
      << "    return paperboat::Values{" << inputs << "};\n  };\n"
      << "  const bool shown = " << (inputs.empty() ? "false" : "true") << ";\n"
      << R"(
  const auto rk4 = [&](double t, State x, double h) {
    const auto add = [](State a, const State& b, double k) { for (std::size_t i = 0; i < a.size(); ++i) a[i] += k * b[i]; return a; };
    const State k1 = m->derivatives(t, x, in(t)), k2 = m->derivatives(t + h / 2, add(x, k1, h / 2), in(t + h / 2)),
                k3 = m->derivatives(t + h / 2, add(x, k2, h / 2), in(t + h / 2)),
                k4 = m->derivatives(t + h, add(x, k3, h), in(t + h));
    for (std::size_t i = 0; i < x.size(); ++i) x[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    return x;
  };
  const auto show = [&](double t) {
    std::printf("x %.15g", t);
    for (const double v : m->x()) std::printf(" %.17g", v);
    std::printf("\nd %.15g", t);
    for (const double v : m->d()) std::printf(" %.17g", v);
    std::printf("\n");
    if (shown)
      for (const auto& [key, v] : m->outputs(t, m->x(), in(t))) std::printf("o %.15g %s %.17g\n", t, key.c_str(), v);
  };
  const auto across = [](double a, double b) { return (a < 0 && b >= 0) || (a > 0 && b <= 0); };
  State rest_side;
  show(0.0);
  double t = 0;
  for (const double target : targets) {
    while (t < target - 1e-12) {
      // to the clock's next tick (an event's short step doesn't move the clock), or the target
      const double h = std::min((std::floor(t / dt + 1e-9) + 1) * dt, target) - t;
      const State x0 = m->x();
      of = held ? t : -1.0;
      State g0 = m->events(t, x0, in(t));
      if (rest_side.size() != g0.size()) rest_side.assign(g0.size(), 0.0);
      for (std::size_t i = 0; i < g0.size(); ++i)
        if (rest_side[i] != 0 && g0[i] == 0) g0[i] = rest_side[i] * 1e-300;
      const auto crossed = [&](const State& g) { for (std::size_t i = 0; i < g.size(); ++i) if (across(g0[i], g[i])) return true; return false; };
      State x1 = rk4(t, x0, h);
      double step = h;
      rest_side.assign(g0.size(), 0.0);
      if (crossed(m->events(t + h, x1, in(t + h)))) {
        double lo = 0, hi = h;
        for (int i = 0; i < 100 && hi - lo > 1e-12 * std::max(1.0, t + h); ++i) { const double mid = (lo + hi) / 2; (crossed(m->events(t + mid, rk4(t, x0, mid), in(t + mid))) ? hi : lo) = mid; }
        step = hi;
        x1 = rk4(t, x0, hi);
        const State g = m->events(t + hi, x1, in(t + hi));
        m->set_x(x1);
        for (std::size_t i = 0; i < g.size(); ++i)
          if (across(g0[i], g[i])) {
            rest_side[i] = g0[i] > 0 ? 1.0 : -1.0;
            State x = m->x();
            m->on_event(i, t + hi, x, in(t + hi));
            m->set_x(x);
            std::printf("event %zu %.15g\n", i, t + hi);
          }
      } else {
        m->set_x(x1);
      }
      t += step;
    }
    of = -1.0;
    show(target);
  }
  for (const auto& [key, v] : m->read()) std::printf("r 0 %s %.17g\n", key.c_str(), v);  // as a finished run does
}
int main() {
  try {
    run();
  } catch (const std::exception& e) {
    std::printf("ended %s\n", e.what());
  }
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(
      std::system(("c++ -std=c++20 -O1 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Werror -I" +
                   q + " -o " + q + "/run " + q + "/run.cpp " + q + "/model.cpp > " + q + "/cc.log 2>&1")
                      .c_str()) == 0);
  REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
  EventRun r;
  r.out = read_text(dir / "out.txt");
  std::istringstream lines(r.out);
  for (std::string line; std::getline(lines, line);) {
    if (line.starts_with("ended ")) {
      r.ended = line.substr(6);
      continue;
    }
    std::istringstream words(line);
    std::string kind;
    double a = 0;
    words >> kind >> a;
    if (kind == "event") {
      double when = 0;
      words >> when;
      r.events.emplace_back(static_cast<int>(a), when);
      continue;
    }
    if (kind == "r") {
      std::string key;
      words >> key >> r.read[key];
      continue;
    }
    if (kind == "o") {
      std::string key;
      double v = 0;
      words >> key >> v;
      r.y[a][key] = v;
      continue;
    }
    std::vector<double> values;
    for (double v = 0; words >> v;) values.push_back(v);
    (kind == "x" ? r.x : r.d)[a] = values;
  }
  fs::remove_all(dir);
  return r;
}
#endif

#ifndef _WIN32
// omc's dump of `text` as station code, without what generate() puts round it (icons, connectors, shapes), so that
// run_events() can compile it.
static std::string solver_code(mo::Omc& omc, const fs::path& dir, const std::string& name, const std::string& text) {
  std::ofstream(dir / (name + ".mo")) << text;
  omc.call("deleteClass(" + name + ")");  // one of an earlier case
  REQUIRE(omc.call("loadFile(" + mo::quote((dir / (name + ".mo")).generic_string()) + ")") == "true");
  const std::string dump = omc.call("dumpXMLDAE(" + name +
                                    ", translationLevel=\"backEnd\", addMathMLCode=false, addSolvingInfo=true, "
                                    "fileNamePrefix=\"" +
                                    name + "_chain\")");
  INFO(dump);
  const std::string flat = mo::parse_value(omc.call("instantiateModel(" + name + ")")).atom;
  return ode_of(read_text(fs::path(omc.workdir()) / (name + "_chain.xml")), name, flat);
}

// A four-bar by its two loop equations, its crank at phi as `crank` says: crank 0.3, rod 0.6, arm 0.45, ground 0.5.
// The station of `name` against OpenModelica's own simulation of it: each output at each of `times`. `inputs` drive the
// station and keep over each step of 10 ms, as a sampled source's do; `drive` says the same for OpenModelica, one
// equation a line: `m.u = if time < 0.5 then 0 else 1;`.
static void check_as_openmodelica(mo::Omc& omc, const fs::path& dir, const std::string& name, const std::string& text,
                                  const std::vector<std::string>& outputs, const std::vector<double>& times,
                                  const std::string& inputs = R"({"none", 0.0})", const std::string& drive = "") {
  INFO(name);
  const std::string code = solver_code(omc, dir, name, text);
  const auto run = run_events("om-" + name, code, "", times, 0.01, inputs, true);
  if (!run) return;
  INFO(run->out);
  CHECK(run->ended.empty());
  std::string reference = name, inside;
  if (!drive.empty()) {
    reference = name + "Driven";
    inside = "m.";
    std::ofstream(dir / (reference + ".mo")) << "model " << reference << "\n  " << name << " m;\nequation\n"
                                             << drive << "end " << reference << ";\n";
    REQUIRE(omc.call("loadFile(" + mo::quote((dir / (reference + ".mo")).generic_string()) + ")") == "true");
  }
  const std::string simulated =
      omc.call("simulate(" + reference + ", stopTime=" + std::to_string(times.back() + 0.1) +
               ", tolerance=1e-10, numberOfIntervals=20000, fileNamePrefix=\"" + reference + "_om\")");
  INFO(simulated);
  for (const double t : times)
    for (const std::string& output : outputs) {
      const std::string said = omc.call("val(" + inside + output + ", " + std::to_string(t) + ")");
      INFO(output << " at " << t << " s, OpenModelica: " << said);
      REQUIRE((run->y.contains(t) && run->y.at(t).contains(output)));
      CHECK(run->y.at(t).at(output) == Catch::Approx(std::stod(said)).margin(1e-6));
    }
}

TEST_CASE("a station's when-clause fires again after it has moved what it waits for, as in OpenModelica (#183)",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-events-again-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // a sawtooth of 30 teeth a second, with nothing else in the model to wake it
  check_as_openmodelica(omc, dir, "Saw",
                        "model Saw\n  Real x(start = 0, fixed = true);\n  output Real y;\nequation\n  y = x;\n"
                        "  der(x) = 30;\n  when x >= 1 then\n    reinit(x, 0);\n  end when;\nend Saw;\n",
                        {"y"}, {0.02, 0.51, 0.99});
  // a discrete variable that the when-clause raises past the state that fired it (0.7 a second, so that no crossing
  // falls on a number a step holds exactly)
  check_as_openmodelica(omc, dir, "Stairs",
                        "model Stairs\n  Real x(start = 0, fixed = true);\n"
                        "  discrete Real limit(start = 1, fixed = true);\n  output Real y = limit;\nequation\n"
                        "  der(x) = 0.7;\n  when x >= pre(limit) then\n    limit = pre(limit) + 1;\n  end when;\n"
                        "end Stairs;\n",
                        {"y"}, {1.0, 2.0, 3.5, 5.0});
  // a clock of time events, as a PWM's period has one
  check_as_openmodelica(omc, dir, "Ticks",
                        "model Ticks\n  discrete Real t0(start = 0, fixed = true);\n"
                        "  Integer n(start = 0, fixed = true);\n  output Real y;\nequation\n"
                        "  when time >= pre(t0) + 0.07 then\n    t0 = time;\n    n = pre(n) + 1;\n  end when;\n"
                        "  y = n;\nend Ticks;\n",
                        {"y"}, {0.5, 1.0});
  fs::remove_all(dir);
}

TEST_CASE("a station's initial equations read its inputs at a run's start, as in OpenModelica (#1011)",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-init-input-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  const std::vector<double> times{0.01, 0.75, 1.25};
  // u is 2 from the start and 3 from 0.5 s: the initial equations see the 2
  const std::string levels = R"({"u", t < 0.5 ? 2.0 : 3.0})";
  const std::string drive = "  m.u = if time < 0.5 then 2 else 3;\n";
  const auto check = [&](const std::string& name, const std::string& body, const std::vector<std::string>& outputs) {
    check_as_openmodelica(omc, dir, name, "model " + name + "\n" + body + "end " + name + ";\n", outputs, times, levels,
                          drive);
  };
  // the input in an initial equation itself
  check("Given",
        "  input Real u;\n  Real x(fixed = false);\n  output Real y;\ninitial equation\n  x = u;\nequation\n"
        "  der(x) = 0;\n  y = x;\n",
        {"y"});
  // through the equations: a start at rest, beside a state with its own start
  check("AtRest",
        "  input Real u;\n  Real x, z(start = 1, fixed = true);\n  output Real y, w;\ninitial equation\n  der(x) = 0;\n"
        "equation\n  der(x) = u - x;\n  der(z) = -z;\n  y = x;\n  w = z;\n",
        {"y", "w"});
  // through what the discrete state holds, found again with the inputs, and beside the model's own events
  check("Held",
        "  input Real u;\n  Real x(fixed = false);\n  Integer n(start = 0, fixed = true);\n  Boolean high;\n"
        "  output Real y, z;\ninitial equation\n  x = if high then 10 else 1;\nequation\n  high = u > 1;\n"
        "  der(x) = 0;\n  when u > 2.5 then\n    n = pre(n) + 1;\n  end when;\n  y = x;\n  z = n;\n",
        {"y", "z"});
  // beside an assert, which has its own function
  check("Asserted",
        "  input Real u;\n  Real x(fixed = false);\n  output Real y;\ninitial equation\n  x = 2 * u;\nequation\n"
        "  der(x) = 0;\n  y = x;\n  assert(x < 100, \"too high\");\n",
        {"y"});
  // with inputs at 0 at the start there is nothing to solve again: no event
  const std::string code =
      solver_code(omc, dir, "Late",
                  "model Late\n  input Real u;\n  Real x(fixed = false);\n  output Real y;\n"
                  "initial equation\n  x = u + 1;\nequation\n  der(x) = 0;\n  y = x;\nend Late;\n");
  if (const auto late = run_events("init-late", code, "", {0.75}, 0.01, R"({"u", t < 0.5 ? 0.0 : 3.0})", true)) {
    INFO(late->out);
    CHECK(late->events.empty());
    CHECK(late->y.at(0.75).at("y") == Catch::Approx(1.0));
  }
  if (const auto at_once = run_events("init-at-once", code, "", {0.75}, 0.01, R"({"u", 2.0})", true)) {
    INFO(at_once->out);
    CHECK(at_once->events.size() == 1);
    CHECK(at_once->at(0, 0.0, 1e-9));
    CHECK(at_once->y.at(0.75).at("y") == Catch::Approx(3.0));
  }
  // one whose initial equations read no input has no event of its own
  CHECK(solver_code(omc, dir, "Own",
                    "model Own\n  input Real u;\n  Real x(fixed = false);\n  output Real y;\ninitial equation\n"
                    "  x = 4;\nequation\n  der(x) = u;\n  y = x;\nend Own;\n")
            .find("event_count") == std::string::npos);
  fs::remove_all(dir);
}

TEST_CASE("a station's conditions follow an input that jumps or starts away from 0, as in OpenModelica (#183)",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-events-input-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // 0, 1 from 0.5 s, -1 from 1 s, 1 from 1.5 s, 3 from 2 s
  const std::string levels = R"({"u", t < 0.5 ? 0.0 : t < 1.0 ? 1.0 : t < 1.5 ? -1.0 : t < 2.0 ? 1.0 : 3.0})";
  const std::string same_levels =
      "  m.u = if time < 0.5 then 0 else if time < 1 then 1 else if time < 1.5 then -1 else if time < 2 then 1 else "
      "3;\n";
  const std::vector<double> between{0.25, 0.75, 1.25, 1.75, 2.25};
  // the same, 1 from the start to 0.5 s and from 1 s
  const std::string high_first = R"({"u", t < 0.5 ? 1.0 : t < 1.0 ? 0.0 : 1.0})";
  const std::string same_high_first = "  m.u = if time < 0.5 then 1 else if time < 1 then 0 else 1;\n";
  const auto check = [&](const std::string& name, const std::string& body, const std::vector<std::string>& outputs,
                         const std::vector<double>& times, const std::string& inputs, const std::string& drive) {
    check_as_openmodelica(omc, dir, name, "model " + name + "\n" + body + "end " + name + ";\n", outputs, times, inputs,
                          drive);
  };
  check("If", "  input Real u;\n  output Real y;\nequation\n  y = if u > 0.5 then 1 else 0;\n", {"y"}, between, levels,
        same_levels);
  check("IfState",
        "  input Real u;\n  Real x(start = 0, fixed = true);\n  output Real y = x;\nequation\n  if u > 0.5 then\n"
        "    der(x) = 1;\n  else\n    der(x) = -1;\n  end if;\n",
        {"y"}, between, levels, same_levels);
  check("When",
        "  input Real u;\n  Integer up(start = 0, fixed = true), down(start = 0, fixed = true);\n"
        "  output Real y, z;\nequation\n  when u > 0.5 then\n    up = pre(up) + 1;\n  end when;\n"
        "  when u < -0.5 then\n    down = pre(down) + 1;\n  elsewhen u > 2 then\n    down = pre(down) + 100;\n"
        "  end when;\n  y = up;\n  z = down;\n",
        {"y", "z"}, between, levels, same_levels);
  check("Restarts",
        "  input Real u;\n  Real x(start = 0, fixed = true);\n  output Real y = x;\nequation\n  der(x) = 1;\n"
        "  when u > 0.5 then\n    reinit(x, 0);\n  end when;\n",
        {"y"}, between, levels, same_levels);
  // a change and the change back in two steps running
  check("Pulse",
        "  input Real u;\n  Integer n(start = 0, fixed = true);\n  output Real y;\nequation\n"
        "  when u > 0.5 then\n    n = pre(n) + 1;\n  end when;\n  y = n;\n",
        {"y"}, {0.25, 0.75, 1.25}, R"({"u", t >= 0.5 && t < 0.51 ? 1.0 : 0.0})",
        "  m.u = if time >= 0.5 and time < 0.51 then 1 else 0;\n");
  check("StartsHigh",
        "  input Real u;\n  Real x(start = 0, fixed = true);\n  Integer n(start = 0, fixed = true);\n"
        "  Boolean high;\n  output Real y, z, w;\nequation\n  der(x) = if u > 0.5 then 1 else 0;\n"
        "  when u > 0.5 then\n    n = pre(n) + 1;\n  end when;\n  high = u > 0.5;\n  y = if high then 1 else 0;\n"
        "  z = n;\n  w = x;\n",
        {"y", "z", "w"}, {0.25, 0.75, 1.25}, high_first, same_high_first);
  // a Boolean input: in an if, a when, change() and edge()
  const std::string flips = R"({"b", (t >= 0.5 && t < 1.0) || t >= 1.5 ? 1.0 : 0.0})";
  const std::string same_flips = "  m.b = time >= 0.5 and time < 1 or time >= 1.5;\n";
  const std::string counted =
      "  input Boolean b;\n  Integer rises(start = 0, fixed = true), turns(start = 0, fixed = true),\n"
      "    edges(start = 0, fixed = true);\n  output Real y, z, w, v;\nequation\n"
      "  when b then\n    rises = pre(rises) + 1;\n  end when;\n  when change(b) then\n    turns = pre(turns) + 1;\n"
      "  end when;\n  when edge(b) then\n    edges = pre(edges) + 1;\n  end when;\n"
      "  y = if b then 1 else 0;\n  z = rises;\n  w = turns;\n  v = edges;\n";
  check("Flag", counted, {"y", "z", "w", "v"}, {0.25, 0.75, 1.25, 1.75}, flips, same_flips);
  check("FlagStartsSet", counted, {"y", "z", "w", "v"}, {0.25, 0.75, 1.25}, R"({"b", t < 0.5 || t >= 1.0 ? 1.0 : 0.0})",
        "  m.b = time < 0.5 or time >= 1;\n");
  check("Count",
        "  input Integer n;\n  Integer seen(start = 0, fixed = true);\n  output Real y, z;\nequation\n"
        "  when change(n) then\n    seen = pre(seen) + 1;\n  end when;\n  y = if n > 1 then 1 else 0;\n  z = seen;\n",
        {"y", "z"}, between, R"({"n", t < 0.5 ? 0.0 : t < 1.0 ? 2.0 : t < 1.5 ? 3.0 : 1.0})",
        "  m.n = if time < 0.5 then 0 else if time < 1 then 2 else if time < 1.5 then 3 else 1;\n");
  // a jump that leaves a condition exactly on its threshold: of a Real input, which keeps its value there as in
  // OpenModelica, and of a discrete variable, which doesn't
  check("Threshold",
        "  input Real u;\n  Integer k(start = 3, fixed = true);\n  output Real y, z, w;\nequation\n"
        "  when time >= 1 then\n    k = 1;\n  end when;\n  y = if u > 0 then 1 else 0;\n"
        "  z = if u >= 1 then 1 else 0;\n  w = if k > 1 then 1 else 0;\n",
        {"y", "z", "w"}, {0.25, 0.75, 1.25}, high_first, same_high_first);
  // A change and back within one step is not seen: a run looks at a step's ends, OpenModelica at the change.
  const std::string code = solver_code(omc, dir, "Within",
                                       "model Within\n  input Real u;\n  Integer n(start = 0, fixed = true);\n"
                                       "  output Real y;\nequation\n  when u > 0.5 then\n    n = pre(n) + 1;\n"
                                       "  end when;\n  y = n;\nend Within;\n");
  if (const auto run = run_events("within", code, "", {1.0}, 0.01, R"({"u", t > 0.503 && t < 0.504 ? 1.0 : 0.0})")) {
    INFO(run->out);
    CHECK(run->y.at(1.0).at("y") == 0.0);
  }
  fs::remove_all(dir);
}

static std::string driven_four_bar(const std::string& name, const std::string& head, const std::string& crank) {
  return "model " + name + "\n  parameter Real a = 0.3, b = 0.6, c = 0.45, g = 0.5;\n" + head +
         "  Real phi(unit = \"rad\");\n  Real th2(unit = \"rad\", start = 0.9), th3(unit = \"rad\", start = 1.9);\n"
         "  Real s(start = 0, fixed = true);\n  output Real y = th3;\nequation\n" +
         crank +
         "  a*cos(phi) + b*cos(th2) - g - c*cos(th3) = 0;\n  a*sin(phi) + b*sin(th2) - c*sin(th3) = 0;\n"
         "  der(s) = 1;\nend " +
         name + ";\n";
}

static const char* kDrivenProps = R"({"a", 0.3}, {"b", 0.6}, {"c", 0.45}, {"g", 0.5}, {"s_start", 0.0})";

// Where that arm is with the crank at phi, the way it is put together at the start: the joint is on the left of the
// line from the crank's end to the arm's foot.
static double arm_at(double phi) {
  const double a = 0.3, b = 0.6, c = 0.45, g = 0.5;
  const double px = a * std::cos(phi), py = a * std::sin(phi), dx = g - px, dy = -py, l = std::hypot(dx, dy);
  const double along = (b * b - c * c + l * l) / (2 * l), off = std::sqrt(b * b - along * along);
  const double qx = px + (along * dx - off * dy) / l, qy = py + (along * dy + off * dx) / l;
  return std::atan2(qy, qx - g);
}

static void check_arm(const EventRun& run, const std::vector<double>& times,
                      const std::function<double(double)>& crank) {
  INFO(run.out);
  CHECK(run.ended.empty());
  for (const double t : times) {
    INFO("at " << t << " s, the crank at " << crank(t));
    REQUIRE(run.y.contains(t));
    CHECK(std::abs(std::remainder(run.y.at(t).at("y") - arm_at(crank(t)), 2 * std::acos(-1.0))) < 1e-9);
  }
}

TEST_CASE("a closed chain that an input moves follows it the same way round, when it turns and when it jumps",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-input-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  const std::string code =
      solver_code(omc, dir, "Driven", driven_four_bar("Driven", "  input Real u;\n", "  phi = u;\n"));
  const std::vector<double> times{0.0, 0.5, 1.0, 1.5, 2.0};
  const std::vector<double> targets(times.begin() + 1, times.end());
  // The last place stays near: of the ways the run asks for, thousands in all, only the first and one over a jump are
  // long. They are counted in the station's own follow(), and printed when the run is over.
  std::string counted = "#include <cstdio>\n" + code;
  const auto before = [&](const std::string& at, const std::string& what) {
    REQUIRE(counted.find(at) != std::string::npos);
    counted.insert(counted.find(at), what);
  };
  before("template <class At>\nWay follow(",
         "struct LongWays {\n  int n = 0;\n  ~LongWays() { std::printf(\"o -1 long %d\\n\", n); }\n} long_ways;\n");
  before("  return way;\n}", "  if (way.steps > 6) ++long_ways.n;\n");
  const auto check = [&](const std::string& inputs, const std::function<double(double)>& crank, bool held = false) {
    const auto run = run_events("driven", counted, kDrivenProps, targets, 1e-3, inputs, held);
    if (!run) return;
    check_arm(*run, times, crank);
    INFO(run->out);
    CHECK(run->y.at(-1.0).at("long") < 20);
  };
  check(R"({"u", 0.2 + 8.0 * t})", [](double t) { return 0.2 + 8.0 * t; });  // 2.5 turns
  // an input that begins further from 0 than three steps of the way
  check(R"({"u", 2.6 + 8.0 * t})", [](double t) { return 2.6 + 8.0 * t; });
  check(R"({"u", t < 0.7 ? 0.2 : 2.6})", [](double t) { return t < 0.7 ? 0.2 : 2.6; });
  check(R"({"u", t < 0.7 ? 0.2 : 2.6})", [](double t) { return t < 0.7 ? 0.2 : 2.6; }, true);
  fs::remove_all(dir);
}

TEST_CASE("a closed chain goes on the same way round when a relation switches what drives it", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-relation-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // the crank turns, then turns back, then on again
  const std::string code = solver_code(
      omc, dir, "Back",
      driven_four_bar("Back", "",
                      "  phi = if time < 1 then 1.2 + 4*time elseif time < 2 then 5.2 - 4*(time - 1) else 1.2 + "
                      "9*(time - 2);\n"));
  const auto crank = [](double t) { return t < 1 ? 1.2 + 4 * t : t < 2 ? 5.2 - 4 * (t - 1) : 1.2 + 9 * (t - 2); };
  const std::vector<double> times{0.0, 0.5, 1.5, 2.5, 3.0};
  if (const auto run =
          run_events("back", code, kDrivenProps, {times.begin() + 1, times.end()}, 1e-3, R"({"none", 0.0})"))
    check_arm(*run, times, crank);
  // Two links, 0.5 and 0.3, to a target that goes round a circle of 0.6, slowly and from 1 s faster. Their way to 1 s is
  // too short for a new last place, and the new drive, read back where the old one was, is far from it
  const std::string reach = solver_code(
      omc, dir, "Reach",
      "model Reach\n  parameter Real a = 0.5, b = 0.3;\n  Real q1(unit = \"rad\", start = -0.4), q2(unit = \"rad\", "
      "start = 1.1);\n  Real s(start = 0, fixed = true), to;\n  output Real y = q1;\nequation\n"
      "  to = if time < 1 then 0.9*time else 0.9 + 3*(time - 1);\n  a*cos(q1) + b*cos(q2) = 0.6*cos(to);\n"
      "  a*sin(q1) + b*sin(q2) = 0.6*sin(to);\n  der(s) = 1;\nend Reach;\n");
  if (const auto run = run_events("reach", reach, R"({"a", 0.5}, {"b", 0.3}, {"s_start", 0.0})", {0.5, 1.5}, 1e-3,
                                  R"({"none", 0.0})")) {
    INFO(run->out);
    CHECK(run->ended.empty());
    const double elbow = std::acos((0.36 - 0.25 - 0.09) / 0.3),
                 lag = std::atan2(0.3 * std::sin(elbow), 0.5 + 0.3 * std::cos(elbow));
    for (const auto& [t, to] : {std::pair{0.5, 0.45}, std::pair{1.5, 2.4}})
      CHECK((run->y.contains(t) &&
             std::abs(std::remainder(run->y.at(t).at("y") - (to - lag), 2 * std::acos(-1.0))) < 1e-9));
  }
  fs::remove_all(dir);
}

// read() is NumericModel's, asked after a finished run at t = 0 with no inputs. Two cranks of 0.3 on a ground of 0.5 and
// links of 0.4, one turned by the time and one by a state, in step: their tips stay 0.5 apart through the run. At t = 0
// with the state half a turn on they would be 1.1 apart, further than the links reach.
TEST_CASE("a closed chain reads out after its run also where it can't be followed back to t = 0 (simplicial#811)",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-read-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  const std::string code = solver_code(
      omc, dir, "Apart",
      "model Apart\n  parameter Real a = 0.3, b = 0.4, g = 0.5;\n"
      "  Real th2(unit = \"rad\", start = 0.9), th3(unit = \"rad\", start = 2.25);\n"
      "  Real s(start = 3.141592653589793, fixed = true);\n  output Real y = th2;\nequation\n  der(s) = 1;\n"
      "  a*cos(3.141592653589793 + time) + b*cos(th2) - g - a*cos(s) - b*cos(th3) = 0;\n"
      "  a*sin(3.141592653589793 + time) + b*sin(th2) - a*sin(s) - b*sin(th3) = 0;\nend Apart;\n");
  if (const auto run =
          run_events("apart", code, R"({"a", 0.3}, {"b", 0.4}, {"g", 0.5}, {"s_start", 3.141592653589793})",
                     {3.141592653589793}, 1e-3, R"({"none", 0.0})")) {
    INFO(run->out);
    CHECK(run->ended.empty());
    CHECK((run->read.contains("y") && std::abs(run->read.at("y") - std::acos(0.25 / 0.4)) < 1e-9));
  }
  fs::remove_all(dir);
}

TEST_CASE("a closed chain that starts flat, or a hair beside it, says so", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-flat-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // a parallelogram, its crank 0.3 and its ground 0.6: flat with the crank at any half turn
  const auto parallelogram = [&](const std::string& crank, const std::string& speed, const std::string& rod,
                                 const std::string& arm, const std::string& also = "") {
    return solver_code(omc, dir, "Flat",
                       "model Flat\n  parameter Real a = 0.3, b = 0.6, c = 0.3, g = 0.6;\n"
                       "  Real phi(unit = \"rad\", start = " +
                           crank + ", fixed = true), w(start = " + speed +
                           ", fixed = true);\n  Real th2(unit = \"rad\", start = " + rod +
                           "), th3(unit = \"rad\", start = " + arm +
                           ");\n  output Real y = th3 - phi;\nequation\n  der(phi) = w;\n  der(w) = 0;\n"
                           "  a*cos(phi) + b*cos(th2) - g - c*cos(th3) = 0;\n"
                           "  a*sin(phi) + b*sin(th2) - c*sin(th3) = 0;\n" +
                           also + "end Flat;\n");
  };
  const auto parallel = [](const std::string& crank, const std::string& speed) {
    return R"({"a", 0.3}, {"b", 0.6}, {"c", 0.3}, {"g", 0.6}, {"phi_start", )" + crank + R"(}, {"w_start", )" + speed +
           "}";
  };
  // flat to the last bit, the export makes no station of it
  CHECK_THROWS_WITH(parallelogram("0", "0", "0", "0"), Catch::Matchers::ContainsSubstring("singular"));
  struct Start {
    std::string crank, speed, rod, arm;
  };
  for (const auto& [crank, speed, rod, arm] :
       {Start{"6.283185307179586", "6", "0", "6.283185307179586"}, Start{"0", "6", "1e-17", "-1e-17"},
        Start{"1e-9", "-6", "0", "1e-9"}, Start{"3.141592653589793", "6", "0", "3.14159"}}) {
    INFO("the crank at " << crank << ", turning at " << speed);
    const std::string code = parallelogram(crank, speed, rod, arm);
    if (const auto run = run_events("flat", code, parallel(crank, speed), {0.5}, 1e-3, R"({"none", 0.0})")) {
      INFO(run->out);
      CHECK(run->ended.find("can't go on: it ") != std::string::npos);
      CHECK(run->ended.find("flat") != std::string::npos);
      CHECK(run->x.size() <= 1);
    }
  }
  // clear of flat it starts, and stays a parallelogram
  if (const auto run = run_events("flat", parallelogram("0.02", "6", "0", "0.02"), parallel("0.02", "6"), {0.4}, 1e-3,
                                  R"({"none", 0.0})")) {
    INFO(run->out);
    CHECK(run->ended.empty());
    CHECK(std::abs(run->y.at(0.4).at("y")) < 1e-9);
  }
  // a relation of something else that switches a hair before the flat place (at 0.4405 s): no last place is taken
  // there, and it turns on
  const std::string at = "0.498592653589793";
  if (const auto run = run_events(
          "flat", parallelogram(at, "6", "0", at, "public\n  Boolean late;\nequation\n  late = time > 0.440167;\n"),
          parallel(at, "6"), {0.8}, 1e-3, R"({"none", 0.0})")) {
    INFO(run->out);
    CHECK(run->ended.empty());
    CHECK((run->y.contains(0.8) && std::abs(std::remainder(run->y.at(0.8).at("y"), 2 * std::acos(-1.0))) < 1e-9));
  }
  // a setting that moves the start onto the flat place, or past it: the model's own start says which way round it is,
  // and it stays so
  for (const std::string speed : {"6", "-6"}) {
    if (const auto run = run_events("flat", parallelogram("1", "6", "0", "1"), parallel("0.0", speed), {0.1, 0.4}, 1e-3,
                                    R"({"none", 0.0})")) {
      INFO("turning at " << speed << ": " << run->out);
      CHECK(run->ended.empty());
      for (const double t : {0.1, 0.4})
        CHECK((run->y.contains(t) && std::abs(std::remainder(run->y.at(t).at("y"), 2 * std::acos(-1.0))) < 1e-9));
    }
  }
  fs::remove_all(dir);
}

TEST_CASE("a station of a model named as a part of the chain solver compiles", "[articula]") {
  std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "init.xml");  // omc's dump of Init: o + w^3 = x
  for (const std::string start : {"1.0", "0.3"}) {                                  // made a closed chain
    const std::string value = "<initialValue string=\"" + start + "\">\n";
    xml = put_in(xml, value, "<unit string=\"&quot;rad&quot;\">\n</unit>\n" + value);
  }
  for (const std::string name : {"Way", "Fit", "Flat", "far", "places", "follow"}) {
    INFO(name);
    const std::string flat = put_in(put_in(init_flat(""), "class Init", "class " + name), "end Init", "end " + name);
    const std::string code = ode_of(xml, name, flat);
    CHECK(code.find("kChains") != std::string::npos);
    std::string id = name;
    for (char& c : id) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    run_events(id, code, "", {0.1});  // compiles it, with every warning an error
  }
}
#endif

// External "C" functions on the ODE path (F4, #184): each is called through a wrapper in C, which passes its Integer
// and Boolean inputs as int and an output by pointer as the external clause says; one the ODE path can't take is
// refused with its reason. `dae/externals.xml` is omc's dump of Ext.UsesC (scaled, cube, halve, twice, and total, whose
// input is an array).
TEST_CASE(
    "an external C function is called through its C wrapper; one the ODE path can't take is refused naming it (#184)",
    "[articula]") {
  using Catch::Matchers::ContainsSubstring;
  std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "externals.xml");
  const auto replace = [](std::string text, const std::string& from, const std::string& to) {
    text.replace(text.find(from), from.size(), to);
    return text;
  };
  const std::string all = xml;
  xml = replace(xml, "s = Ext.total({x, 2.0 * x})", "s = x");
  const std::string code = ode_of(xml, "Ext.UsesC");
  INFO(code);
  // wrappers in name order: cube 0, halve 1, scaled 2, total 3, twice 4
  CHECK(code.find("v.der_x = ((::model_external_2(x[0], static_cast<int>(std::lround(2.0)), ((1.0) != 0.0 ? 1 : 0)) + "
                  "::model_external_0(t)) + ::model_external_1(x[0]));") != std::string::npos);
  CHECK(code.find("v.y = ::model_external_4(x[0]);") != std::string::npos);
  CHECK(code.find("double model_external_2(double, int, int);  // Ext.scaled\n") != std::string::npos);
  CHECK(code.find("model_external_3") == std::string::npos);  // total isn't called
  CHECK(code.find("[[noreturn]] void ModelicaError(const char* string) { throw std::runtime_error(string); }") !=
        std::string::npos);
  const auto files = mo::ode_externals_from_dae(xml, "Ext.UsesC");
  REQUIRE(files.size() == 1);
  const std::string c = files.at("externals/model_externals.c");
  INFO(c);
  CHECK(c.find("double cube(double);\n/* Ext.cube */\ndouble model_external_0(double x) {\n  double y = 0;\n  y = "
               "cube(x);\n  return (double)y;\n}\n") != std::string::npos);
  CHECK(c.find("void ext_halve(double, double*);\n/* Ext.halve */\ndouble model_external_1(double x) {\n  double y = "
               "0;\n  ext_halve(x, &y);\n") != std::string::npos);
  CHECK(c.find("double model_external_2(double x, int n, int neg) {") != std::string::npos);
#ifndef _WIN32
  // the wrappers compile as C, warnings as errors, and pass what the clause says
  if (std::system("command -v cc >/dev/null 2>&1") == 0) {
    const fs::path dir = fs::temp_directory_path() / "articula-externals-c-test";
    fs::remove_all(dir);
    fs::create_directories(dir);
    std::ofstream(dir / "externals.c") << c;
    std::ofstream(dir / "main.c") << R"(#include <stdio.h>
double cube(double x) { return x * x * x; }
void ext_halve(double x, double* y) { *y = x / 2; }
double ext_scaled(double x, int n, int neg) { return neg ? -x * n : x * n; }
double ext_twice(double x) { return 2 * x; }
double model_external_0(double);
double model_external_1(double);
double model_external_2(double, int, int);
double model_external_4(double);
int main(void) {
  printf("%g %g %g %g %g\n", model_external_0(3), model_external_1(3), model_external_2(3, 2, 1), model_external_2(3, 2, 0), model_external_4(3));
  return 0;
}
)";
    const std::string q = "'" + dir.string() + "'";
    REQUIRE(std::system(("cc -std=c11 -Wall -Wextra -Wpedantic -Werror -o " + q + "/run " + q + "/externals.c " + q +
                         "/main.c > " + q + "/cc.log 2>&1")
                            .c_str()) == 0);
    REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
    CHECK(read_text(dir / "out.txt") == "27 1.5 -6 6 6\n");
    fs::remove_all(dir);
  }
#endif
  // an array input (#231): its elements in a temporary array, with its size
  const std::string with_array = ode_of(all, "Ext.UsesC");
  CHECK(with_array.find("v.s = ::model_external_3(std::vector<double>{x[0], (2.0 * x[0])}.data(), std::size_t{2});") !=
        std::string::npos);
  CHECK(mo::ode_externals_from_dae(all, "Ext.UsesC")
            .at("externals/model_externals.c")
            .find("double ext_total(const double*, size_t);\n/* Ext.total */\ndouble model_external_3(const double* "
                  "x, size_t x_size_1) {\n"
                  "  double y = 0;\n  y = ext_total(x, x_size_1);\n") != std::string::npos);
  // what the ODE path refuses, named: an array input given a scalar, another language; and a call it can't make an argument for
  CHECK_THROWS_WITH(
      ode_of(replace(all, "s = Ext.total({x, 2.0 * x})", "s = Ext.total(x)"), "Ext.UsesC"),
      ContainsSubstring(
          "it calls the external function Ext.total: its input x is `x`, which the ODE path can't find as an array"));
  CHECK_THROWS_WITH(
      ode_of(replace(xml, "external &quot;C&quot; y = cube(x)", "external &quot;FORTRAN 77&quot; y = cube(x)"),
             "Ext.UsesC"),
      ContainsSubstring("it calls the external function Ext.cube: it is external \"FORTRAN 77\""));
}

// The MSL's tables on the ODE path (F4b, #231). `dae/combi_table_1d.xml` is omc's dump of a CombiTable1Ds given
// inline (table = [0, 0, 1; 1, 2, 3; 2, 3, 1], columns = {2, 3}), u the model's input, y and y2 its columns: its
// tableID, an external object, is made once in params_of() by its constructor (the matrix omc scalarised, its sizes,
// Strings, enumerations) and held by the Params; its destructor runs when the last of them goes. A CombiTable2Ds
// (`combi_table_2d.xml`) the same way.
TEST_CASE("an MSL table's external object is made from the props and passed to its functions (#231)", "[articula]") {
  using Catch::Matchers::ContainsSubstring;
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_table_1d.xml");
  const std::string code = ode_of(xml, "Tab.T1");
  INFO(code);
  // wrappers in name order: u_max 0, u_min 1 (not called), getTable1DValueNoDer2 2, constructor 3, destructor 4
  CHECK(code.find("  std::shared_ptr<void> tab_tableID;  // an external object\n") != std::string::npos);
  CHECK(
      code.find(
          "p_.tab_tableID = std::shared_ptr<void>(::model_external_3(\"NoName\", \"NoName\", "
          "std::vector<double>{p_.tab_table_1_1, "
          "p_.tab_table_1_2, p_.tab_table_1_3, p_.tab_table_2_1, p_.tab_table_2_2, p_.tab_table_2_3, p_.tab_table_3_1, "
          "p_.tab_table_3_2, p_.tab_table_3_3}.data(), std::size_t{3}, std::size_t{3}, "
          "std::vector<int>{static_cast<int>(std::lround(p_.tab_columns_1)), "
          "static_cast<int>(std::lround(p_.tab_columns_2))}.data(), std::size_t{2}, "
          "static_cast<int>(std::lround(1.0)), "
          "static_cast<int>(std::lround(2.0)), ((0.0) != 0.0 ? 1 : 0), \",\", "
          "static_cast<int>(std::lround(p_.tab_nHeaderLines))), "
          "::model_external_4);") != std::string::npos);
  CHECK(code.find("v.y = ::model_external_2((p_.tab_tableID).get(), static_cast<int>(std::lround(1.0)), v.u);") !=
        std::string::npos);
  CHECK(code.find(
            "void* model_external_3(const char*, const char*, const double*, std::size_t, std::size_t, const int*, "
            "std::size_t, int, int, int, "
            "const char*, int);  // Modelica.Blocks.Types.ExternalCombiTable1D.constructor\n") != std::string::npos);
  CHECK(code.find("void model_external_4(void*);  // Modelica.Blocks.Types.ExternalCombiTable1D.destructor\n") !=
        std::string::npos);
  CHECK(code.find("#include <memory>\n") != std::string::npos);
  const auto files = mo::ode_externals_from_dae(xml, "Tab.T1");
  REQUIRE(files.size() == 1);
  const std::string c = files.at("externals/model_externals.c");
  INFO(c);
  // no Include: each C function's prototype as Modelica's external interface gives it (MLS 12.9.1)
  CHECK(c.find("void* ModelicaStandardTables_CombiTable1D_init3(const char*, const char*, const double*, size_t, "
               "size_t, const int*, size_t, int, "
               "int, int, const char*, int);\n") != std::string::npos);
  CHECK(c.find("void* model_external_3(const char* tableName, const char* fileName, const double* table, size_t "
               "table_size_1, size_t table_size_2, "
               "const int* columns, size_t columns_size_1, int smoothness, int extrapolation, int verboseRead, const "
               "char* delimiter, int "
               "nHeaderLines) {\n  return ModelicaStandardTables_CombiTable1D_init3(fileName, tableName, table, "
               "table_size_1, table_size_2, "
               "columns, columns_size_1, smoothness, extrapolation, verboseRead, delimiter, nHeaderLines);\n}\n") !=
        std::string::npos);
  CHECK(c.find("void model_external_4(void* externalCombiTable1D) {\n  if (!externalCombiTable1D) return;\n  "
               "ModelicaStandardTables_CombiTable1D_close(externalCombiTable1D);\n}\n") != std::string::npos);
#ifndef _WIN32
  // the wrappers compile as C, warnings as errors, and pass the matrix row by row with its sizes, the Strings and
  // the enumerations as the clause says
  if (std::system("command -v cc >/dev/null 2>&1") == 0) {
    const fs::path dir = fs::temp_directory_path() / "articula-tables-c-test";
    fs::remove_all(dir);
    fs::create_directories(dir);
    std::ofstream(dir / "externals.c") << c;
    std::ofstream(dir / "main.c") << R"(#include <stdio.h>
#include <stdlib.h>
static double kept[9];
static int closed = 0;
void* ModelicaStandardTables_CombiTable1D_init3(const char* fileName, const char* tableName, const double* table, size_t nRow,
                                                size_t nColumn, const int* columns, size_t nCols, int smoothness, int extrapolation,
                                                int verbose, const char* delimiter, int nHeaderLines) {
  size_t i;
  printf("%s %s %zu %zu %d %d %zu %d %d %d %s %d\n", fileName, tableName, nRow, nColumn, columns[0], columns[1], nCols, smoothness,
         extrapolation, verbose, delimiter, nHeaderLines);
  for (i = 0; i < nRow * nColumn; ++i) kept[i] = table[i];
  return kept;
}
double ModelicaStandardTables_CombiTable1D_getValue(void* id, int icol, double u) { return ((double*)id)[3 * 1 + icol] + u; }
void ModelicaStandardTables_CombiTable1D_close(void* id) { closed += id == kept; }
void* model_external_3(const char*, const char*, const double*, size_t, size_t, const int*, size_t, int, int, int, const char*, int);
double model_external_2(void*, int, double);
void model_external_4(void*);
int main(void) {
  const double table[] = {0, 0, 1, 1, 2, 3, 2, 3, 1};
  const int columns[] = {2, 3};
  void* id = model_external_3("NoName", "NoName", table, 3, 3, columns, 2, 1, 2, 0, ",", 0);
  printf("%g %g\n", model_external_2(id, 1, 0.5), model_external_2(id, 2, 0.5));
  model_external_4(id);
  model_external_4(NULL);
  printf("%d\n", closed);
  return 0;
}
)";
    const std::string q = "'" + dir.string() + "'";
    REQUIRE(std::system(("cc -std=c11 -Wall -Wextra -Wpedantic -Werror -o " + q + "/run " + q + "/externals.c " + q +
                         "/main.c > " + q + "/cc.log 2>&1")
                            .c_str()) == 0);
    REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
    CHECK(read_text(dir / "out.txt") == "NoName NoName 3 3 2 3 2 1 2 0 , 0\n2.5 3.5\n1\n");
    fs::remove_all(dir);
  }
#endif
  // a CombiTable2Ds the same way (`dae/combi_table_2d.xml`, table = [0, 1, 2; 0, 0, 1; 1, 2, 4], u1 and u2 its inputs)
  const std::string two = ode_of(read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_table_2d.xml"), "Tab.T2");
  INFO(two);
  CHECK(two.find("std::vector<double>{p_.tab_table_1_1, p_.tab_table_1_2, p_.tab_table_1_3, p_.tab_table_2_1, "
                 "p_.tab_table_2_2, "
                 "p_.tab_table_2_3, p_.tab_table_3_1, p_.tab_table_3_2, p_.tab_table_3_3}.data(), std::size_t{3}, "
                 "std::size_t{3}") != std::string::npos);
  CHECK(two.find("v.y = ::model_external_2((p_.tab_tableID).get(), v.u1, v.u2);") != std::string::npos);
  // a table read from a file: refused with its reason (`dae/combi_table_file.xml`, tableOnFile = true)
  CHECK_THROWS_WITH(
      ode_of(read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_table_file.xml"), "Tab.TF"),
      "can't be an ODE: the table tab is read from a file (tableOnFile = true), and a station's module has no file "
      "access: "
      "give the table in the model (table = [...], tableOnFile = false)");
}

// A CombiTimeTable's time events (F4b, #231): `when {time >= pre(nextTimeEvent), initial()}`, a vector of conditions,
// runs when either rises, at the start too; its equations in the order they read each other (nextTimeEvent from the
// nextTimeEventScaled just found). `dae/combi_time_table.xml` is omc's dump of TT (table = [0, 0; 1, 1; 1, 3; 2, 0],
// x' = y), its flat model `combi_time_table.flat.mo`.
TEST_CASE("a CombiTimeTable's next time event is a held relation, found again in the event iteration (#231)",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_time_table.xml");
  const std::string flat = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "combi_time_table.flat.mo");
  const std::string code = ode_of(xml, "Tab.TT", flat);
  INFO(code);
  CHECK(code.find("if (rose(0) || rose(1)) {  // when {time >= pre(tab.nextTimeEvent), initial()}\n"
                  "      next[0] = static_cast<double>(::model_external_0((p_.tab_tableID).get(), v.tab_timeScaled));\n"
                  "      next[1] = static_cast<double>(((next[0] < 1e60) ? next[0] : 1e60));\n    }") !=
        std::string::npos);
  CHECK(code.find("constexpr bool kAtStart[] = {false, true};") != std::string::npos);
  // the value between events: nextTimeEvent and its pre() both from d, as they are between events
  CHECK(code.find("v.cse1 = ::model_external_3((p_.tab_tableID).get(), static_cast<int>(std::lround(1.0)), "
                  "v.tab_timeScaled, v.tab_nextTimeEventScaled, d[0]);") != std::string::npos);
  // its event state, which the C keeps, saved before an event and put back if the event fails (#258)
  CHECK(code.find("using TableStates = std::array<std::array<double, 6>, 1>;\n") != std::string::npos);
  CHECK(code.find("  ::Articula_CombiTimeTable_saveState((p_.tab_tableID).get(), s[0].data());\n") !=
        std::string::npos);
  CHECK(code.find("void Articula_CombiTimeTable_restoreState(void*, const double*);\n") != std::string::npos);
  CHECK(code.find("    const TableStates tables = save_tables(p_);\n    try {\n      State& d = discrete();\n") !=
        std::string::npos);
  CHECK(code.find("      settle(t, x, u, p_, d, which);\n"
                  "      seen_.fill(t);  // each as the event iteration left it\n"
                  "    } catch (...) {\n      restore_tables(p_, tables);\n      throw;\n    }\n  }\n") !=
        std::string::npos);
  // a station with no time table has none of it
  CHECK(ode_of(read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "relay.xml"), "Relay").find("TableStates") ==
        std::string::npos);
  const auto files = mo::ode_externals_from_dae(xml, "Tab.TT", flat);
  INFO(files.at("externals/model_externals.c"));
  CHECK(files.at("externals/model_externals.c")
            .find("double ModelicaStandardTables_CombiTimeTable_nextTimeEvent(void*, double);\n") != std::string::npos);
}

// Relations, pre() and a discrete variable on the ODE path (F3, #183): a relay with hysteresis, its relations held
// in the discrete state and their crossings events; the rest of the hybrid part refused with its reason.
TEST_CASE("a station holds its relations and discrete variables between events, and refuses what it can't take",
          "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "relay.xml");  // omc's dump of Relay
  const std::string code = ode_of(xml, "Relay");
  INFO(code);
  // on, then x < lo and x < hi, held; pre(on) is on's slot; noEvent(x > 0.6) as it is
  // a Boolean as a condition is compared with 0: clang's -Wfloat-conversion refuses a double read as a bool (#371)
  CHECK(code.find("v.on = (((!(d[0] != 0.0)) && (d[1] != 0.0)) || ((d[0] != 0.0) && (d[2] != 0.0)));") !=
        std::string::npos);
  CHECK(code.find("v.der_x = ((v.on != 0.0) ? 1.0 : (-0.5));") != std::string::npos);
  CHECK(code.find("(x[0] > 0.6)") != std::string::npos);
  std::string smooth = xml;  // omc makes no events inside smooth(), so neither does the station
  smooth.replace(smooth.find("if noEvent(x &gt; 0.6) then 1.0 else 0.0"), 40,
                 "smooth(0, if x &gt; 0.6 then 1.0 else 0.0)");
  CHECK(ode_of(smooth, "Relay").find("((x[0] > 0.6) ? 1.0 : 0.0)") != std::string::npos);
  CHECK(code.find("return {{\"on\", \"\"}, {\"x < lo\", \"\"}, {\"x < hi\", \"\"}};") != std::string::npos);
#ifndef _WIN32
  const std::string props =
      R"({"lo", 0.2}, {"hi", 1.0}, {"x_start", 0.0})";  // its props' defaults, as Simplicial gives them
  if (const auto run = run_events("relay", code, props, {0.5, 2.0, 3.0, 3.5})) {
    INFO(run->out);
    // on from the start (x < lo, x < hi); x rises at 1/s to hi = 1 (t = 1), then falls at 0.5/s to lo = 0.2 (t = 2.6)
    // and rises again: x(0.5) = 0.5, x(2) = 0.5, x(3) = 0.6, x(3.5) = 0.95
    CHECK(run->d.at(0.0) == std::vector<double>{1, 1, 1});
    CHECK(run->at(0, 0.2));  // x < lo turns false: on stays on (pre(on) and x < hi)
    CHECK(run->at(1, 1.0));  // x < hi turns false: off
    CHECK(run->at(0, 2.6));  // x < lo: on again
    CHECK(run->at(1, 3.4));
    CHECK(run->x.at(0.5)[0] == Catch::Approx(0.5).margin(1e-9));
    CHECK(run->x.at(2.0)[0] == Catch::Approx(0.5).margin(1e-9));
    CHECK(run->x.at(3.0)[0] == Catch::Approx(0.6).margin(1e-9));
    CHECK(run->x.at(3.5)[0] == Catch::Approx(0.95).margin(1e-9));
  }
  // a relation that reaches 0 exactly at a step's end (time >= 1, steps of 0.25) turns true there and stays true;
  // one that starts at exactly 0 (x > 0, x(0) = 0) turns true as x leaves 0 (#207's review: a held relation flipped
  // on each event went back to false on the next step in the first, and never fired in the second). It is the first
  // relation in solving order, d[1].
  for (const auto& [relation, at_start] :
       {std::pair{std::string("time &gt;= 1.0"), false}, std::pair{std::string("x &gt; 0.0"), true}}) {
    std::string at_zero = xml;
    at_zero.replace(at_zero.find("noEvent(x &gt; 0.6)"), 19, relation);
    const std::string held = ode_of(at_zero, "Relay");
    INFO(held);
    if (const auto run = run_events("relay", held, props, {0.5, 2.0}, 0.25)) {
      INFO(run->out);
      const double when = at_start ? 0.0 : 1.0;
      CHECK(run->d.at(0.0)[1] == 0.0);  // false at the start: at 0 time >= 1 is false yet, x > 0 is false
      CHECK(run->at(0, when, 1e-6));    // its event, once
      CHECK(std::count_if(run->events.begin(), run->events.end(), [](const auto& e) { return e.first == 0; }) == 1);
      CHECK(run->d.at(0.5)[1] == (at_start ? 1.0 : 0.0));
      CHECK(run->d.at(2.0)[1] == 1.0);  // and true for good
    }
  }
#endif
  // the hybrid part the ODE path doesn't take: a when-clause (for now), sample(), an integer function's events
  std::string when = xml;
  when.replace(when.find("<equation id=\"3\">"), 0,
               "<whenEquation id=\"9\"><WhenOperator>on := true</WhenOperator></whenEquation>\n");
  CHECK_THROWS_WITH(ode_of(when, "Relay"), Catch::Matchers::ContainsSubstring("it has a when-clause"));
  std::string sampled = xml;
  sampled.replace(sampled.find("x &lt; lo or"), 9, "sample(0.0, 0.1)");
  CHECK_THROWS_WITH(ode_of(sampled, "Relay"),
                    Catch::Matchers::ContainsSubstring("it uses sample(), a sampled or clocked part"));
  std::string floored = xml;
  floored.replace(floored.find("if noEvent(x &gt; 0.6) then 1.0 else 0.0"), 40, "floor(x)");
  CHECK_THROWS_WITH(ode_of(floored, "Relay"), Catch::Matchers::ContainsSubstring("it calls floor() outside noEvent()"));
  std::string quiet = xml;
  quiet.replace(quiet.find("if noEvent(x &gt; 0.6) then 1.0 else 0.0"), 40, "noEvent(floor(x))");
  CHECK_NOTHROW(ode_of(quiet, "Relay"));
}

// Equations of whole arrays. An ordinary World turns the letters of its axes with some, and nothing but the picture
// reads them. omc solves such a one by the number of its variables: the next part of the model counts on from those
// (here 6, for the third equation of the list).
static std::string arrays_dae(const std::string& last) {
  const auto unknown = [](int id, const std::string& name, const char* kind = "continuous") {
    return "<variable id=\"" + std::to_string(id) + "\" name=\"" + name + "\" variability=\"" + kind +
           "\" direction=\"none\" type=\"Real\" fixed=\"" + (id == 6 ? "true" : "false") + "\">\n" +
           (id == 6 ? "<attributesValues>\n<initialValue string=\"1.0\">\n</initialValue>\n</attributesValues>\n"
                    : "") +
           "</variable>\n";
  };
  std::string xml = "<dae>\n<variables>\n<orderedVariables>\n";
  int id = 0;
  for (const char* name : {"world.R[1,1]", "world.R[1,2]", "world.R[2,1]", "world.R[2,2]", "world.letter"})
    xml += unknown(++id, name);
  xml += unknown(6, "x", "continuousState") + unknown(7, "y") + unknown(8, "power") +
         "</orderedVariables>\n<knownVariables>\n";
  for (const char* name : {"I[1,1]", "I[1,2]", "I[2,1]", "I[2,2]"})
    xml += "<variable id=\"" + std::to_string(++id) + "\" name=\"" + name +
           "\" variability=\"parameter\" direction=\"none\" type=\"Real\" fixed=\"true\">\n"
           "<bindExpression string=\"{{1.5, 2.5}, {3.5, max(4.0, 4.5)}}\">\n</bindExpression>\n</variable>\n";
  xml +=
      "</knownVariables>\n</variables>\n<equations>\n"
      "<arrayOfEquations id=\"1\">world.R = turned({1.0, 0.0}, {0.0, 1.0})\n</arrayOfEquations>\n"
      "<equation id=\"2\">world.letter = world.R[1,1] + world.R[2,2]\n</equation>\n"
      "<equation id=\"3\">der(x) = -I[2,1] * x + y\n</equation>\n"
      "<equation id=\"4\">" +
      last +
      "\n</equation>\n<equation id=\"5\">power = y * "
      "x\n</equation>\n</equations>\n<solvingInfo>\n<matchingAlgorithm>\n";
  for (const auto& [v, e] :
       std::vector<std::pair<int, int>>{{1, 1}, {2, 1}, {3, 1}, {4, 1}, {5, 2}, {6, 6}, {7, 7}, {8, 8}})
    xml += "<solvedIn variableId=\"" + std::to_string(v) + "\" equationId=\"" + std::to_string(e) + "\" />\n";
  xml += "</matchingAlgorithm>\n<bltRepresentation>\n";
  for (const int e : {1, 2, 7, 8, 6})
    xml += "<bltBlock id=\"" + std::to_string(e) + "\">\n<involvedEquation equationId=\"" + std::to_string(e) +
           "\" />\n</bltBlock>\n";
  return xml + "</bltRepresentation>\n</solvingInfo>\n</dae>\n";
}

TEST_CASE("a station leaves out equations of whole arrays that only a picture reads", "[articula]") {
  const std::string code = ode_of(arrays_dae("y = I[2,2] * x"), "Arrays");
  INFO(code);
  CHECK(code.find("world") == std::string::npos);
  CHECK(code.find("power") == std::string::npos);  // nor what nothing reads
  // each element of a matrix has its own value, where omc writes the whole matrix at each
  CHECK(code.find(R"({.id = "I[2,1]", .default_value = of("prop I[2,1]")})") != std::string::npos);
  CHECK(code.find("p_.I_2_2 = std::max(4.0, 4.5);") != std::string::npos);
  CHECK(code.find("v.y = (p_.I_2_2 * x[0]);") < code.find("v.der_x = ((-(p_.I_2_1 * x[0])) + v.y);"));
#ifndef _WIN32
  if (const auto run = run_events("arrays", code, R"({"I[2,1]", 3.5}, {"x_start", 1.0})", {0.5})) {
    INFO(run->out);
    CHECK(run->x.at(0.5)[0] == Catch::Approx(std::exp(0.5)).margin(1e-9));  // der(x) = (4.5 - 3.5) x
  }
#endif
  // one that the states need stops the export, which says what to change in the model
  CHECK_THROWS_WITH(ode_of(arrays_dae("y = world.letter * x"), "Arrays"),
                    Catch::Matchers::ContainsSubstring(
                        "the equation `world.R = turned({1.0, 0.0}, {0.0, 1.0})` is of a whole array") &&
                        Catch::Matchers::ContainsSubstring("turn the part's animation off"));
}

TEST_CASE("a station that leaves out equations keeps those its asserts and its events read", "[articula]") {
  const std::string xml = arrays_dae("y = I[2,2] * x"), props = R"({"I[2,1]", 3.5}, {"x_start", 1.0})";
  const auto flat = [](const std::string& last) {
    return "class Arrays\n  Real x(start = 1.0, fixed = true);\n  Real y;\n  Real power;\nequation\n"
           "  der(x) = -I[2,1] * x + y;\n  y = I[2,2] * x;\n  power = y * x;\n" +
           last + "end Arrays;\n";
  };
  // x = exp(t) and power = 4.5 x²: it is 9 at t = ln(2)/2. The letter is the picture's, by an equation of an array
  const std::string checked = flat(
      "  assert(power < 9.0, \"too much power\");\n"
      "  assert(world.letter < 5.0, \"the letter is too long\");\n");
  CHECK(mo::ode_left_out(xml, "Arrays", checked) ==
        std::vector<std::string>{"assert(world.letter < 5.0, \"the letter is too long\"): it reads world.letter, which "
                                 "a station can't solve yet"});
  const std::string code = ode_of(xml, "Arrays", checked);
  INFO(code);
  CHECK(code.find("world") == std::string::npos);
#ifndef _WIN32
  if (const auto run = run_events("arrays", code, props, {0.2, 0.5})) {
    INFO(run->out);
    CHECK(run->x.at(0.2)[0] == Catch::Approx(std::exp(0.2)).margin(1e-9));
    CHECK(run->ended == "too much power (at 0.346574 s)");
  }
  // an event's too: x goes back to 1 there, and has 1 s - ln(2)/2 left
  const std::string back = flat("  when power > 9.0 then\n    reinit(x, 1.0);\n  end when;\n");
  if (const auto run = run_events("arrays", ode_of(xml, "Arrays", back), props, {0.2, 0.6})) {
    INFO(run->out);
    CHECK(run->x.at(0.6)[0] == Catch::Approx(std::exp(0.6) / std::sqrt(2.0)).margin(1e-6));
  }
#endif
}

// When-clauses on the ODE path (F3b, #183): a ball that bounces (reinit, pre), counts its bounces until an elsewhen
// resets the count at 2 s, and marks at the start (when initial()) whether it began low. omc's dump of Ball2 drops
// the elsewhen, so the clauses come from its flat model.
static const char* kBallFlat = R"(class Ball2 "A bouncing ball that counts its bounces"
  parameter Real e = 0.8;
  parameter Real g = 9.81;
  Real h(start = 1.0, fixed = true);
  Real v(start = 0.0, fixed = true);
  Integer n(start = 0, fixed = true);
  Boolean fell(start = false, fixed = true);
  discrete Real hit(start = 0.0, fixed = true);
  output Real y;
equation
  der(h) = v;
  der(v) = -g;
  when h < 0.0 then
    reinit(v, -e * pre(v));
    n = pre(n) + 1;
    hit = time;
  elsewhen time >= 2.0 then
    n = 0;
    hit = -1.0;
  end when;
  when initial() then
    fell = h < 1.5;
  end when;
  y = h + /*Real*/(n);
end Ball2;
)";

TEST_CASE("a station's when-clauses run at their events: reinit, elsewhen, pre and initial() (#183)", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "ball.xml");  // omc's dump of Ball2
  REQUIRE(xml.find("elsewhen") == std::string::npos);
  CHECK_THROWS_WITH(ode_of(xml, "Ball2"), Catch::Matchers::ContainsSubstring("whose branches need the flat model"));
  const std::string code = ode_of(xml, "Ball2", kBallFlat);
  INFO(code);
  CHECK(code.find("xr[1] = (-(p_.e * x[1]));") != std::string::npos);  // reinit(v, -e * pre(v)): v before the event
  CHECK(code.find("} else if (rose(1)) {  // elsewhen time >= 2.0") != std::string::npos);
  CHECK(code.find("v.n = d[0];") != std::string::npos);  // held between events
#ifndef _WIN32
  if (const auto run = run_events("ball2", code, R"({"e", 0.8}, {"g", 9.81}, {"h_start", 1.0}, {"v_start", 0.0})",
                                  {1.9, 2.1, 3.0})) {
    INFO(run->out);
    // impacts: t1 = sqrt(2h0/g), then every 2·e^k·v1/g
    const double g = 9.81, e = 0.8, v1 = std::sqrt(2 * g);
    std::vector<double> impact = {v1 / g};
    for (int k = 1; k < 6; ++k) impact.push_back(impact.back() + 2 * std::pow(e, k) * v1 / g);
    REQUIRE(impact[2] < 1.9);
    REQUIRE(impact[3] > 2.1);
    REQUIRE(impact[5] < 3.0);
    // d: n, fell, hit; then the relations h < 0, time >= 10 (omc's own), time >= 2; then the when-conditions
    CHECK(run->d.at(0.0)[0] == 0.0);
    CHECK(run->d.at(0.0)[1] == 1.0);  // when initial(): h < 1.5
    CHECK(run->d.at(1.9)[0] == 3.0);
    CHECK(run->d.at(1.9)[2] == Catch::Approx(impact[2]).margin(1e-9));
    CHECK(run->d.at(2.1)[0] == 0.0);  // the elsewhen at 2 s
    CHECK(run->d.at(2.1)[2] == -1.0);
    CHECK(run->d.at(3.0)[0] == 3.0);
    CHECK(run->d.at(3.0)[2] == Catch::Approx(impact[5]).margin(1e-9));
    CHECK(run->d.at(3.0)[1] == 1.0);  // initial() ran once
    const double up = std::pow(e, 6) * v1, after = 3.0 - impact[5];
    CHECK(run->x.at(3.0)[0] == Catch::Approx(up * after - g / 2 * after * after).margin(1e-9));
    CHECK(run->x.at(3.0)[1] == Catch::Approx(up - g * after).margin(1e-9));
  }
  // steps of 0.25 s, one ending exactly at t = 2 (#210's review): time >= 2 turns true there once and stays true, so
  // the elsewhen runs once. Flipped on each event, it went back to false and ran again a step later.
  if (const auto run = run_events("ball2", code, R"({"e", 0.8}, {"g", 9.81}, {"h_start", 1.0}, {"v_start", 0.0})",
                                  {2.5, 3.0}, 0.25)) {
    INFO(run->out);
    const double g = 9.81, e = 0.8, v1 = std::sqrt(2 * g);
    std::vector<double> impact = {v1 / g};
    for (int k = 1; k < 6; ++k) impact.push_back(impact.back() + 2 * std::pow(e, k) * v1 / g);
    REQUIRE(impact[3] > 2.0);
    REQUIRE(impact[4] > 2.5);
    CHECK(run->at(2, 2.0, 1e-6));  // the relation time >= 2, d[5]
    CHECK(std::count_if(run->events.begin(), run->events.end(), [](const auto& ev) { return ev.first == 2; }) == 1);
    CHECK(run->d.at(2.5)[5] == 1.0);
    CHECK(run->d.at(3.0)[5] == 1.0);
    CHECK(run->d.at(2.5)[0] == 1.0);  // reset to 0 at 2 s, one bounce since
    CHECK(run->d.at(2.5)[2] == Catch::Approx(impact[3]).margin(1e-9));
    CHECK(run->d.at(3.0)[0] == 3.0);
    const double up = std::pow(e, 6) * v1, after = 3.0 - impact[5];
    CHECK(run->x.at(3.0)[0] == Catch::Approx(up * after - g / 2 * after * after).margin(1e-9));
  }
#endif
  // an integer function in a body runs as it is (a body runs only at events); in a condition its jumps are events
  const auto changed = [&](const std::string& from, const std::string& to) {
    std::string f = kBallFlat;
    f.replace(f.find(from), from.size(), to);
    return f;
  };
  // a Boolean as a when's condition is compared with 0, as an if's is: Clang refuses a double in a list of bools
  CHECK_THAT(ode_of(xml, "Ball2", changed("elsewhen time >= 2.0 then", "elsewhen fell then")),
             Catch::Matchers::ContainsSubstring("      (v.fell != 0.0),  // fell\n      initial_  // initial()\n"));
  CHECK(ode_of(xml, "Ball2", changed("    hit = time;\n", "    hit = floor(time);\n")).find("std::floor(t)") !=
        std::string::npos);
  CHECK_THROWS_WITH(ode_of(xml, "Ball2", changed("elsewhen time >= 2.0 then", "elsewhen floor(time) >= 2.0 then")),
                    Catch::Matchers::ContainsSubstring("it calls floor() outside noEvent()"));
  // what the ODE path doesn't take in a when-clause, with its reason
  const auto refused = [&](const std::string& from, const std::string& to) {
    std::string f = kBallFlat;
    f.replace(f.find(from), from.size(), to);
    return f;
  };
  CHECK_THROWS_WITH(ode_of(xml, "Ball2", refused("    hit = time;\n", "    terminate(\"done\");\n")),
                    Catch::Matchers::ContainsSubstring("terminate()"));
  // a vector of conditions runs when any of them rises (#231)
  CHECK(ode_of(xml, "Ball2", refused("when h < 0.0 then", "when {h < 0.0, time > 5.0} then"))
            .find("if (rose(0) || rose(1)) {") != std::string::npos);
  CHECK_THROWS_WITH(
      ode_of(xml, "Ball2", refused("    hit = time;\n", "    if h < 0.0 then\n      hit = time;\n    end if;\n")),
      Catch::Matchers::ContainsSubstring("an if inside a when-clause"));
  CHECK_THROWS_WITH(ode_of(xml, "Ball2", refused("    hit = time;\n", "    y = time;\n")),
                    Catch::Matchers::ContainsSubstring("assigns no discrete variable"));
  CHECK_NOTHROW(
      ode_of(xml, "Ball2", refused("    hit = time;\n", "    hit = time;\n    assert(h > -1.0, \"below\");\n")));
}

// A tank that empties, h = exp(-t): omc's dump of it, whose asserts are only in its flat model.
static std::string tank_flat(const std::string& asserts) {
  return "class Tank\n  parameter Real area = 1.0;\n  Real h(start = 1.0, fixed = true);\n  input Real u;\n"
         "  output Real y = h;\nequation\n  area * der(h) = u - h;\n" +
         asserts + "end Tank;\n";
}

TEST_CASE("a station ends its run where the model asserts, and says which asserts it leaves out", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "tank.xml");  // omc's dump of Tank
  const auto left_out = [&](const std::string& asserts) { return mo::ode_left_out(xml, "Tank", tank_flat(asserts)); };
  // one of the parameters alone is checked as the station is made; those of the run in its events
  const std::string asserts =
      "  assert(area > 0.0, \"the area must be positive\");\n"
      "  assert(h < 2.0, \"the tank overflows\");\n"
      "  assert(h > 0.5, \"the tank is nearly empty: \" + String(h, 6, 0, true) + \" m\");\n";
  const std::string code = ode_of(xml, "Tank", tank_flat(asserts));
  INFO(code);
  CHECK(left_out(asserts).empty());
  // a station of a model without asserts has none of it
  CHECK(ode_of(xml, "Tank", tank_flat("")).find("end_run") == std::string::npos);
#ifndef _WIN32
  const std::string props = R"({"area", 1.0}, {"h_start", 1.0})";
  if (const auto run = run_events("tank", code, props, {0.5, 2.0})) {
    INFO(run->out);
    CHECK(run->x.at(0.5)[0] == Catch::Approx(std::exp(-0.5)).margin(1e-9));
    CHECK_FALSE(run->x.contains(2.0));
    CHECK(run->ended == "the tank is nearly empty: 0.5 m (at 0.693147 s)");  // ln 2
  }
  if (const auto run = run_events("tank", code, R"({"area", -1.0}, {"h_start", 1.0})", {0.5})) {
    INFO(run->out);
    CHECK_FALSE(run->x.contains(0.0));
    CHECK(run->ended == "the area must be positive");
  }
  // one that doesn't hold at the start ends the run there, not in a comparison that never turns
  if (const auto run = run_events("tank", code, R"({"area", 1.0}, {"h_start", 3.0})", {0.5})) {
    INFO(run->out);
    CHECK_FALSE(run->x.contains(0.5));
    CHECK(run->ended == "the tank overflows (at 0 s)");
  }
  // one that holds all along is only a check
  if (const auto run =
          run_events("tank", ode_of(xml, "Tank", tank_flat("  assert(h > 0.0, \"empty\");\n")), props, {2.0})) {
    INFO(run->out);
    CHECK(run->ended.empty());
    CHECK(run->events.empty());
    CHECK(run->x.at(2.0)[0] == Catch::Approx(std::exp(-2.0)).margin(1e-9));
  }
#endif
  // what a station can't keep is left out and said; the rest of the model still runs
  const std::string warning = "assert(h > 0.1, \"nearly empty\", AssertionLevel.warning)";
  const std::string unknown = "assert(nowhere > 0.0, \"nowhere\")";
  const std::string inside = "assert(h > 0.2, \"too low\")";
  const std::string some = "  " + warning + ";\n  " + unknown + ";\n  if area > 2.0 then\n    " + inside +
                           ";\n  end if;\ninitial equation\n  assert(h > 0.3, \"starts too low\");\n";
  const auto left = left_out(some);
  REQUIRE(left.size() == 4);
  CHECK(left[0] == warning + ": a station shows no warnings");
  CHECK(left[1].starts_with(unknown + ": "));
  CHECK(left[1].find("nowhere", unknown.size()) != std::string::npos);
  CHECK(left[2] == inside + ": it is inside an if or a for");
  CHECK(left[3] == "assert(h > 0.3, \"starts too low\"): it is about the start only");
  CHECK(ode_of(xml, "Tank", tank_flat(some)).find("end_run") == std::string::npos);
}

TEST_CASE("a station's asserts read its events: a discrete variable, and a when-clause's own", "[articula]") {
  const std::string xml = read_text(fs::path(PAPERBOAT_TEST_DATA) / "dae" / "ball.xml");
  const auto flat = [](const std::string& from, const std::string& to) {
    std::string f = kBallFlat;
    f.replace(f.find(from), from.size(), to);
    return f;
  };
  const std::string props = R"({"e", 0.8}, {"g", 9.81}, {"h_start", 1.0}, {"v_start", 0.0})";
  const double g = 9.81, e = 0.8, v1 = std::sqrt(2 * g);
  std::vector<double> impact = {v1 / g};
  for (int k = 1; k < 4; ++k) impact.push_back(impact.back() + 2 * std::pow(e, k) * v1 / g);
  const auto at = [](double t) {
    char text[32];
    std::snprintf(text, sizeof text, " (at %.6g s)", t);
    return std::string(text);
  };
  // n changes at an event only, so the assert is checked once the event is done
  const std::string counted = ode_of(
      xml, "Ball2", flat("  y = h + /*Real*/(n);\n", "  y = h + /*Real*/(n);\n  assert(n < 3, \"three bounces\");\n"));
  INFO(counted);
  // one of the clause's own is checked where the clause runs, at the third bounce too, before n is counted up
  const std::string bounced =
      ode_of(xml, "Ball2",
             flat("    hit = time;\n",
                  "    hit = time;\n    assert(v < -3.0, \"a weak bounce: \" + String(v, 6, 0, true));\n"));
  INFO(bounced);
#ifndef _WIN32
  if (const auto run = run_events("ball2", counted, props, {1.0, 3.0})) {
    INFO(run->out);
    CHECK(run->x.contains(1.0));
    CHECK_FALSE(run->x.contains(3.0));
    CHECK(run->ended == "three bounces" + at(impact[2]));
  }
  if (const auto run = run_events("ball2", bounced, props, {1.0, 3.0})) {
    INFO(run->out);
    // |v| at the k-th bounce is e^k·v1: 4.43, 3.54, 2.83
    CHECK_FALSE(run->x.contains(3.0));
    CHECK(run->ended == "a weak bounce: -2.83485" + at(impact[2]));
  }
#endif
}

TEST_CASE("an assert is found in the model's file by its message", "[articula]") {
  const std::string source =
      "model Tank\n"
      "  // assert(h < 3, \"the tank overflows\");\n"
      "  /* assert(h < 4,\n     \"the tank overflows\"); */\n"
      "  parameter String told = \"assert(h < 5, \\\"the tank overflows\\\");\";\n"
      "equation\n"
      "  assert(h < 2,\n    \"the tank overflows\");\n"
      "  my_assert(h, \"by a function\");\n"
      "  assert(h > 0, \"empty: \" + String(h));\n"
      "end Tank;\n";
  CHECK(mo::assert_line(source, "assert(h < 2.0, \"the tank overflows\")") == 7);
  CHECK(mo::assert_line(source, "assert(h > 0.0, \"empty: \" + String(h, 6, 0, true))") == 10);
  CHECK(mo::assert_line(source, "assert(h > 0.0, \"by a function\")") == 0);
  CHECK(mo::assert_line(source, "assert(r.R > 0.0, \"in another file\")") == 0);
  CHECK(mo::assert_line(source, "assert(h > 0.0, told)") == 0);
  CHECK(mo::assert_line("", "assert(h > 0.0, \"empty\")") == 0);
}

// The damped Newton a station solves its nonlinear torn sets with (F2, #182), compiled as the station compiles it.
TEST_CASE("a station's torn-set Newton converges from the start values and says when it can't", "[articula]") {
#ifdef _WIN32
  SKIP("compiles with the host's c++");
#endif
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) SKIP("no c++ on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-newton-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "newton.cpp") << "#include <cmath>\n#include <cstdio>\n#include <stdexcept>\n#include "
                                       "<string>\n#include <utility>\n#include <vector>\n"
                                    << mo::torn_solver_cpp() << R"(
int main() {
  // z0 + z1^3 = 1, z0 = z1: z1^3 + z1 − 1 = 0
  const auto r = [](const double* z, double* out) { out[0] = z[0] + z[1] * z[1] * z[1] - 1.0; out[1] = z[0] - z[1]; };
  const auto j = [](const double* z, const double*, double* jac) { jac[0] = 1.0, jac[1] = 3.0 * z[1] * z[1], jac[2] = 1.0, jac[3] = -1.0; };
  double z[2] = {0.0, 0.0};
  solve_newton(z, 2, r, j, "the nonlinear torn set of equations 2, 1", 0.0);
  std::printf("%.17g %.17g\n", z[0], z[1]);
  // the same by forward differences
  double w[2] = {0.0, 0.0};
  solve_newton(w, 2, r, [&](const double* at, const double* ra, double* jac) { fd_jacobian(r, at, ra, jac, 2); }, "the nonlinear torn set of equations 2, 1", 0.0);
  std::printf("%.17g\n", w[1]);
  // a NaN residual before a finite one (#202's review): sqrt(z0) = 0.1 from z0 = 4, whose full step lands at −3.6
  const auto root = [](const double* z, double* out) { out[0] = std::sqrt(z[0]) - 0.1; out[1] = z[1] - 1.0; };
  const auto droot = [](const double* z, const double*, double* jac) { jac[0] = 0.5 / std::sqrt(z[0]), jac[1] = 0.0, jac[2] = 0.0, jac[3] = 1.0; };
  double q[2] = {4.0, 0.0};
  solve_newton(q, 2, root, droot, "the nonlinear torn set of equations 3, 4", 0.0);
  std::printf("%.17g %.17g\n", q[0], q[1]);
  // ill-conditioned (cond ≈ 4e6): the step's rounding stays above 1e-12 of z at the root, yet it has converged
  const auto ill = [](const double* z, double* out) { out[0] = 1e3 * z[0] + 1e3 * z[1] - 2e3; out[1] = z[0] + (1.0 + 1e-6) * z[1] - 2.0 - 1e-6; };
  double c[2] = {0.3, 0.1};
  solve_newton(c, 2, ill, [&](const double* at, const double* ra, double* jac) { fd_jacobian(ill, at, ra, jac, 2); }, "the nonlinear torn set of equations 5, 6", 0.0);
  std::printf("%.17g %.17g\n", c[0], c[1]);
  // z^2 + 1 = 0 has no real root
  const auto none = [](const double* z, double* out) { out[0] = z[0] * z[0] + 1.0; };
  const auto dnone = [](const double* z, const double*, double* jac) { jac[0] = 2.0 * z[0]; };
  double y[1] = {0.5};
  try {
    solve_newton(y, 1, none, dnone, "the nonlinear torn set of equations 7", 1.5);
    std::printf("solved\n");
  } catch (const std::runtime_error& e) {
    std::printf("%s\n", e.what());
  }
}
)";
  const std::string q = "'" + dir.string() + "'";
  REQUIRE(std::system(
              ("c++ -std=c++20 -O2 -o " + q + "/newton " + q + "/newton.cpp > " + q + "/cc.log 2>&1").c_str()) == 0);
  REQUIRE(std::system((q + "/newton > " + q + "/out.txt").c_str()) == 0);
  std::ifstream out(dir / "out.txt");
  double z0 = 0, z1 = 0, w1 = 0;
  out >> z0 >> z1 >> w1;
  CHECK(z1 == Catch::Approx(0.6823278038280193).margin(1e-14));
  CHECK(z0 == z1);
  CHECK(w1 == Catch::Approx(0.6823278038280193).margin(1e-12));
  double q0 = 0, q1 = 0, c0 = 0, c1 = 0;
  out >> q0 >> q1 >> c0 >> c1;
  CHECK(q0 == Catch::Approx(0.01).margin(1e-14));  // not −3.6, where sqrt is NaN
  CHECK(q1 == 1.0);
  CHECK(c0 == Catch::Approx(1.0).margin(1e-6));
  CHECK(c1 == Catch::Approx(1.0).margin(1e-6));
  std::string line;
  std::getline(out, line);
  std::getline(out, line);
  CHECK_THAT(line, Catch::Matchers::StartsWith(
                       "the nonlinear torn set of equations 7 did not converge at t = 1.5 in 50 iterations (|r| = "));
  fs::remove_all(dir);
}

// QA's MotorMSD (2026-12-05): the rotor's inertia geared rigidly to the mass makes a linear torn set of 4 (F1, #181).
static const char* kMotorMSD = R"(model MotorMSD "DC motor driving a mass-spring-damper through a rack and pinion"
  parameter Real R = 1, L = 0.01, kt = 0.05, J = 1e-4, r = 0.01, m = 1, ks = 100, b = 2;
  Modelica.Electrical.Analog.Sources.SignalVoltage V1;
  Modelica.Electrical.Analog.Basic.Resistor R1(R = R);
  Modelica.Electrical.Analog.Basic.Inductor L1(L = L, i(start = 0, fixed = true));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = kt);
  Modelica.Electrical.Analog.Basic.Ground G1;
  Modelica.Mechanics.Rotational.Components.Inertia rotor(J = J);
  Modelica.Mechanics.Translational.Components.IdealGearR2T pinion(ratio = 1/r);
  Modelica.Mechanics.Translational.Components.Mass mass(m = m, s(start = 0, fixed = true), v(start = 0, fixed = true));
  Modelica.Mechanics.Translational.Components.SpringDamper sd(c = ks, d = b);
  Modelica.Mechanics.Translational.Components.Fixed wall;
  Modelica.Mechanics.Translational.Sensors.PositionSensor xs;
  Modelica.Mechanics.Translational.Sensors.SpeedSensor vs;
  Modelica.Blocks.Interfaces.RealInput u(unit = "V");
  Modelica.Blocks.Interfaces.RealOutput x(unit = "m");
  Modelica.Blocks.Interfaces.RealOutput v(unit = "m/s");
equation
  connect(u, V1.v); connect(V1.p, R1.p); connect(R1.n, L1.p); connect(L1.n, emf.p); connect(emf.n, V1.n);
  connect(G1.p, V1.n); connect(emf.flange, rotor.flange_a); connect(rotor.flange_b, pinion.flangeR);
  connect(pinion.flangeT, mass.flange_a); connect(mass.flange_b, sd.flange_a); connect(sd.flange_b, wall.flange);
  connect(xs.flange, mass.flange_b); connect(vs.flange, mass.flange_b); connect(xs.s, x); connect(vs.v, v);
end MotorMSD;
)";

TEST_CASE("a torn set takes the ODE path: a linear one as A·z = b, a nonlinear one by Newton", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "MotorMSD.mo") << kMotorMSD;
  std::ofstream(dir / "Knot.mo") << R"(model Knot
  Real x(start = 1, fixed = true);
  Real y, z;
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  y + z^3 = x;
  z + 2 * y = sin(x);
  w = z;
end Knot;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "MotorMSD.mo", .model = "MotorMSD", .out = dir / "motor-cpp"});
  CHECK(r.path == "ode");  // auto: no FMU for a linear torn set
  const std::string motor = read_text(dir / "motor-cpp" / "domain" / "model.cpp");
  INFO(motor);
  CHECK(motor.find("void solve_torn(") != std::string::npos);
  CHECK(motor.find("_b, 4, \"") != std::string::npos);  // one set of four
  // F2 (#182): y + z^3 = x is nonlinear in z; Newton with the Jacobian the generator derives
  const auto knot = mo::generate(omc, {.source = dir / "Knot.mo", .model = "Knot", .out = dir / "knot-cpp"});
  CHECK(knot.path == "ode");
  const std::string k = read_text(dir / "knot-cpp" / "domain" / "model.cpp");
  INFO(k);
  CHECK(k.find("solve_newton(") != std::string::npos);
  CHECK(k.find("nonlinear in") != std::string::npos);
  CHECK(k.find("jac[") != std::string::npos);             // analytic, not finite differences
  CHECK(k.find("3.0 * std::pow(") != std::string::npos);  // d(z^3)/dz
  // F3 (#183, #207's review): a relation inside the nonlinear set makes no event there, where omc makes one: auto takes
  // the equations path (there is no other, F6, #186) and says so; pre() there reads the discrete state, which holds
  // through the solve
  std::ofstream(dir / "KnotRelation.mo") << R"(model KnotRelation
  Real x(start = 1, fixed = true);
  Real y, z;
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  y + z^3 + (if z > 0.5 then 0.0 else 0.1 * z) = x;
  z + 2 * y = sin(x);
  w = z;
end KnotRelation;
)";
  const auto relation = mo::generate(
      omc, {.source = dir / "KnotRelation.mo", .model = "KnotRelation", .out = dir / "rel-cpp", .dry = true});
  CHECK(relation.path == "ode");
  CHECK_THAT(Catch::Detail::stringify(relation.notices),
             Catch::Matchers::ContainsSubstring(
                 "inside a nonlinear torn set ((w) > (0.5)) makes no event here"));  // as omc writes it: z is w
  std::ofstream(dir / "KnotPre.mo") << R"(model KnotPre
  Real x(start = 1, fixed = true);
  Real y, z;
  Boolean low(start = false, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  low = pre(low) or x < 0.5;
  y + (if pre(low) then 2.0 else 1.0) * z^3 = x;
  z + 2 * y = sin(x);
  w = z;
end KnotPre;
)";
  const auto pre =
      mo::generate(omc, {.source = dir / "KnotPre.mo", .model = "KnotPre", .out = dir / "pre-cpp", .dry = true});
  CHECK(pre.path == "ode");
  CHECK(pre.files.at("domain/model.cpp").find("solve_newton(") != std::string::npos);
  fs::remove_all(dir);
}

// A model with events takes the ODE path under Auto, on the Model's discrete state (F3, #183; Simplicial v0.2.0), and
// holds its relations (#238).
TEST_CASE("a model with events: Auto takes the ODE path, which holds its relations (#183, #238)", "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-relay-generate-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Relay.mo") << R"(model Relay
  parameter Real lo = 0.2, hi = 1;
  Real x(start = 0, fixed = true);
  Boolean on(start = false, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  on = (not pre(on) and x < lo) or (pre(on) and x < hi);
  der(x) = if on then 1 else -0.5;
  y = x;
end Relay;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Relay.mo", .model = "Relay", .out = dir / "auto", .dry = true});
  CHECK(r.path == "ode");
  CHECK(r.reason == "ODE: its events on the Model's discrete state");
  CHECK(r.files.at("domain/model.cpp").find("void settle(") != std::string::npos);
  const auto ode = mo::generate(omc, {.source = dir / "Relay.mo", .model = "Relay", .out = dir / "ode", .dry = true});
  CHECK(ode.path == "ode");
  CHECK(ode.files.at("domain/model.cpp").find("void settle(") != std::string::npos);
  fs::remove_all(dir);
}
#ifndef _WIN32
// Each sample of `node`'s signal in a headless run made in `out` (its run.jsonl), by time.
static std::map<double, double> signal_of(const fs::path& out, const std::string& node) {
  std::map<double, double> v;
  std::ifstream in(out / "run.jsonl");
  for (std::string line; std::getline(in, line);) {
    const json m = json::parse(line, nullptr, false);  // a line that is no JSON (a library's print) is skipped
    if (m.is_object() && m.value("type", "") == "signal" && m.value("node", "") == node)
      v[m["t"].get<double>()] = m["v"].get<double>();
  }
  return v;
}

// A station's project asks for no version of the SDK (simplicial#811). A stand-in for the SDK of each major, which says
// its version by Simplicial's rule (SameMajorVersion) and has only the two targets a station links, answers a configure:
// of a station written now, and of the example's.
TEST_CASE("a station's project configures against a 0.x SDK and a 1.x one", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  if (std::system("command -v cmake >/dev/null 2>&1") != 0) SKIP("cmake not on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-sdk-version-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Lag.mo") << "model Lag\n  input Real u;\n  output Real y(start = 0, fixed = true);\n"
                                << "equation\n  der(y) = u - y;\nend Lag;\n";
  mo::Omc omc(in_tmp());
  mo::generate(omc, {.source = dir / "Lag.mo", .model = "Lag", .out = dir / "lag"});
  for (const std::string version : {"0.16.0", "1.0.0"}) {
    const fs::path sdk = dir / ("sdk-" + version), log = sdk / "cmake.log";
    fs::create_directories(sdk);
    std::ofstream(sdk / "PaperboatConfig.cmake") << "add_library(paperboat::core INTERFACE IMPORTED)\n"
                                                    "add_library(paperboat::warnings INTERFACE IMPORTED)\n";
    std::ofstream(sdk / "version.cmake") << "include(CMakePackageConfigHelpers)\nwrite_basic_package_version_file(\""
                                         << (sdk / "PaperboatConfigVersion.cmake").string() << "\" VERSION " << version
                                         << " COMPATIBILITY SameMajorVersion)\n";
    REQUIRE(std::system(("cmake -P '" + (sdk / "version.cmake").string() + "'").c_str()) == 0);
    for (const fs::path& project : {dir / "lag", fs::path(PAPERBOAT_TEST_DATA) / "../../../examples/dc-drive-cpp"}) {
      const int configured =
          std::system(("cmake -S '" + project.string() + "' -B '" + (sdk / project.filename()).string() +
                       "' -DPaperboat_DIR='" + sdk.string() + "' >'" + log.string() + "' 2>&1")
                          .c_str());
      INFO(version << " " << project.string() << "\n" << read_text(log));
      CHECK(configured == 0);
    }
  }
}

// A station generated into `out`, built against Simplicial's SDK ($Paperboat_DIR, which CMake's find_package reads)
// and run headless on `flow`: each sample of `node`'s signal, by time.
static std::map<double, double> run_station(const fs::path& out, const std::string& name, const fs::path& flow,
                                            const std::string& node) {
  const std::string q = "'" + out.string() + "'";
  const int configured = std::system(
      ("cmake -S " + q + " -B " + q + "/build -G Ninja -DCMAKE_BUILD_TYPE=Release >" + q + "/cmake.log 2>&1").c_str());
  INFO(read_text(out / "cmake.log"));
  REQUIRE(configured == 0);
  REQUIRE(std::system(("cmake --build " + q + "/build -j2 >>" + q + "/cmake.log 2>&1").c_str()) == 0);
  REQUIRE(std::system((q + "/build/paperboat-" + name + " --run --psf '" + flow.string() + "' >" + q + "/run.jsonl 2>" +
                       q + "/run.log")
                          .c_str()) == 0);
  return signal_of(out, node);
}

// The parameters of a model's parts that the model itself sets are props, named `first.k` (#513); one left at its
// class's default, a computed one, a `final` one and one that omc puts into the equations are none, nor is a number of
// a part's matrix: each such matrix is said once. The model's own matrix is a prop for each number. The station then
// runs with what a page gives for the props, and with the parts' matrices as the model writes them.
TEST_CASE("what a model sets on its parts is a prop, as first.k", "[articula][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-part-values-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Parts.mo") << R"(package P
  model Base
    Modelica.Blocks.Continuous.FirstOrder first(k = 3, T = 0.1);
  end Base;
  model Parts
    extends Base(first(k = 4));
    parameter Real load = 50;
    parameter Real gains[1, 2] = [2, 3];
    Modelica.Blocks.Math.MatrixGain mix(K = gains);
    Modelica.Blocks.Continuous.StateSpace space(A = [-10, 0; 0, -20], B = [10; 20], C = [1, 1], D = [0]);
    Modelica.Blocks.Sources.Constant source(k = 1);
    Modelica.Blocks.Math.Sum sum(k = {1, 2}, nin = 2);
    Modelica.Blocks.Math.Gain twice(k = 2 * load);
    Modelica.Electrical.Analog.Sources.ConstantVoltage supply(V = 10);
    Modelica.Electrical.Analog.Basic.Resistor r(R = 100, final T_ref = 300, useHeatPort = false);
    Modelica.Electrical.Analog.Basic.Ground ground;
    Modelica.Blocks.Interfaces.RealOutput y, z, w, v, s;
  equation
    connect(source.y, mix.u[1]);
    connect(source.y, mix.u[2]);
    connect(mix.y[1], v);
    connect(source.y, space.u[1]);
    connect(space.y[1], s);
    connect(source.y, first.u);
    connect(source.y, sum.u[1]);
    connect(source.y, sum.u[2]);
    connect(source.y, twice.u);
    connect(first.y, y);
    connect(sum.y, z);
    connect(twice.y, w);
    connect(supply.p, r.p);
    connect(r.n, supply.n);
    connect(supply.n, ground.p);
  end Parts;
end P;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Parts.mo", .model = "P.Parts", .out = dir / "ode"});
  REQUIRE(r.path == "ode");
  std::string code;
  for (const auto& file : r.written) code += read_text(dir / "ode" / file);
  const auto prop = [&](const std::string& id) { return code.find(".id = \"" + id + "\"") != std::string::npos; };
  for (const char* id : {"load", "gains[1,1]", "gains[1,2]", "first.k", "first.T", "source.k", "sum.k[1]", "sum.k[2]",
                         "supply.V", "r.R"}) {
    INFO(id);
    CHECK(prop(id));
  }
  for (const char* id : {"first.y_start", "twice.k", "r.T_ref", "r.alpha", "r.useHeatPort", "sum.nin", "mix.K[1,1]",
                         "space.A[1,1]", "space.B[2,1]", "space.D[1,1]"}) {
    INFO(id);
    CHECK_FALSE(prop(id));
  }
  // one line for the parts' matrices; `mix.K` follows `gains`, and has no word of its own
  const auto said = std::ranges::find_if(
      r.left_out, [](const std::string& line) { return line.find("they are matrices") != std::string::npos; });
  REQUIRE(said != r.left_out.end());
  INFO(*said);
  for (const char* name : {"space.A", "space.B", "space.C", "space.D"}) CHECK(said->find(name) != std::string::npos);
  CHECK(said->find('[') == std::string::npos);
  CHECK(said->find("gains") == std::string::npos);
  CHECK(said->find("mix.K") == std::string::npos);
  CHECK_THAT(Catch::Detail::stringify(r.notices),
             Catch::Matchers::ContainsSubstring("parameter r.useHeatPort = false is fixed in the station"));

  if (std::getenv("Paperboat_DIR") &&
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") == 0) {
    // as the Station page keeps what was changed: on the Station's object
    std::ofstream(dir / "set.psf") << R"({"paperboat": 1,
  "overrides": {"objects": {"parts-1": {"props": {"first.k": 5, "sum.k[2]": 3, "gains[1,2]": 7}}}},
  "flow": {"flow": "signal", "nodes": [
    {"id": "parts-1", "type": "parts", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}},
    {"id": "graph-z", "type": "graph", "pos": [260, 200], "params": {}},
    {"id": "graph-v", "type": "graph", "pos": [260, 400], "params": {}},
    {"id": "graph-s", "type": "graph", "pos": [260, 600], "params": {}}],
  "edges": [{"from": ["parts-1", "y"], "to": ["graph-y", "in"]}, {"from": ["parts-1", "z"], "to": ["graph-z", "in"]},
    {"from": ["parts-1", "v"], "to": ["graph-v", "in"]}, {"from": ["parts-1", "s"], "to": ["graph-s", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
    const auto y = run_station(dir / "ode", "parts", dir / "set.psf", "graph-y");
    REQUIRE_FALSE(y.empty());
    CHECK(y.rbegin()->second == Catch::Approx(5));  // first.k, 20 of its time constants in
    CHECK(signal_of(dir / "ode", "graph-z").rbegin()->second == Catch::Approx(4));  // 1 + sum.k[2]
    CHECK(signal_of(dir / "ode", "graph-v").rbegin()->second == Catch::Approx(9));  // gains, 2 + the changed 7
    CHECK(signal_of(dir / "ode", "graph-s").rbegin()->second == Catch::Approx(2));  // both states of space at 1
  }
  fs::remove_all(dir);
}

// MotorMSD built and run on the ODE path matches QA's hand-derived ODE (reference.py: the rotor lumped into the mass,
// m + J/r², the same model), RK4 at 0.1 ms; and a torn set that turns singular mid-run ends the run with its reason.
TEST_CASE("a linear torn set runs as the hand-derived ODE, and a singular one stops the run (#181)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-torn-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "MotorMSD.mo") << kMotorMSD;
  std::ofstream(dir / "open.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "motor-msd-1", "type": "motor-msd", "pos": [260, 0], "params": {}},
    {"id": "u", "type": "step", "pos": [0, 0], "params": {"at": 1.0, "value": 1.0}},
    {"id": "graph-x", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["u", "y"], "to": ["motor-msd-1", "u"]}, {"from": ["motor-msd-1", "x"], "to": ["graph-x", "in"]}]},
  "run": {"duration": 5.0, "dt": 0.001, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "MotorMSD.mo", .model = "MotorMSD", .out = dir / "ode"}).path == "ode");
  const auto x = run_station(dir / "ode", "motor-msd", dir / "open.psf", "graph-x");
  REQUIRE(x.size() > 4900);
  // reference.py: L di/dt = u − R i − kt v/r; (m + J/r²) dv/dt = kt i/r − ks x − b v
  const double R = 1, L = 0.01, kt = 0.05, J = 1e-4, r = 0.01, m = 1 + J / (r * r), ks = 100, b = 2, h = 1e-4;
  std::map<long, double> ref;
  double s[3] = {0, 0, 0};  // x, v, i
  const auto f = [&](const double* y, double u, double* d) {
    d[0] = y[1], d[1] = (kt * y[2] / r - ks * y[0] - b * y[1]) / m, d[2] = (u - R * y[2] - kt * y[1] / r) / L;
  };
  for (long k = 0; k <= 50000; ++k) {
    if (k % 10 == 0) ref[k / 10] = s[0];
    const double u = static_cast<double>(k) * h >= 1.0 ? 1.0 : 0.0;
    double k1[3], k2[3], k3[3], k4[3], y[3];
    f(s, u, k1);
    for (int n = 0; n < 3; ++n) y[n] = s[n] + h / 2 * k1[n];
    f(y, u, k2);
    for (int n = 0; n < 3; ++n) y[n] = s[n] + h / 2 * k2[n];
    f(y, u, k3);
    for (int n = 0; n < 3; ++n) y[n] = s[n] + h * k3[n];
    f(y, u, k4);
    for (int n = 0; n < 3; ++n) s[n] += h / 6 * (k1[n] + 2 * k2[n] + 2 * k3[n] + k4[n]);
  }
  double worst = 0, at = 0;
  for (const auto& [t, v] : x)
    if (const auto it = ref.find(std::lround(t * 1000));
        it != ref.end() && std::abs(t - 1.0) > 0.0015 && std::abs(v - it->second) > worst)
      worst = std::abs(v - it->second), at = t;
  INFO("the largest difference, " << worst << " m, is at t = " << at << " s");
  CHECK(x.rbegin()->second == Catch::Approx(0.05).margin(1e-5));  // kt·V/(R·r·ks)
  CHECK(worst < 1e-5);

  // omc keeps a set of two in y and c: [−x 1; 1 1], singular at x = −1, at t = 1 s (an RK4 stage lands on it)
  std::ofstream(dir / "Pinch.mo") << R"(model Pinch
  Real x(start = -2, fixed = true);
  Real a, c, e;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = 1;
  c - 2 * e = x * a;
  a + c = e;
  a + c + e = 1;
  y = a;
end Pinch;
)";
  std::ofstream(dir / "pinch.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "pinch-1", "type": "pinch", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["pinch-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 5.0, "dt": 0.25, "solver": "rk4"}})";
  REQUIRE(mo::generate(omc, {.source = dir / "Pinch.mo", .model = "Pinch", .out = dir / "pinch"}).path == "ode");
  const std::string q = "'" + (dir / "pinch").string() + "'";
  REQUIRE(std::system(
              ("cmake -S " + q + " -B " + q + "/build -G Ninja -DCMAKE_BUILD_TYPE=Release >" + q + "/cmake.log 2>&1")
                  .c_str()) == 0);
  REQUIRE(std::system(("cmake --build " + q + "/build -j2 >>" + q + "/cmake.log 2>&1").c_str()) == 0);
  std::system(
      (q + "/build/paperboat-pinch --run --psf '" + (dir / "pinch.psf").string() + "' >" + q + "/run.jsonl 2>&1")
          .c_str());
  const std::string run = read_text(dir / "pinch" / "run.jsonl");
  INFO(run);
  CHECK(run.find("is singular at t = 1") != std::string::npos);
  fs::remove_all(dir);
}

// A station's code has names of its own (namespace model, class Station), so any model's name makes a station that
// compiles without a warning and runs (articula#829), and the station is still called after the model. So do a model's
// variables named like macros.
TEST_CASE("a station compiles and runs whatever its model is called (#829)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-named-station-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // The C library's functions (#829), words of C++ and `main`, the namespaces a station's code writes, and names a
  // station's code has itself. Macros has variables named like macros. Each station's name is also its id.
  const std::vector<std::pair<std::string, std::string>> models = {
      {"Macros", "macros"}, {"System", "system"},       {"Clock", "clock"},       {"Time", "time"},
      {"Round", "round"},   {"Double", "double"},       {"xor", "xor"},           {"Main", "main"},
      {"Std", "std"},       {"Paperboat", "paperboat"}, {"Nlohmann", "nlohmann"}, {"Model", "model"},
      {"Way", "way"},       {"Params", "params"},       {"State", "state"},       {"Station", "station"}};
  std::string projects;
  for (const auto& [model, name] : models) {
    INFO(model);
    const bool macros = model == "Macros";
    const std::string body =
        "model " + model + "\n  input Real u;\n  output Real y;\n  Real x(start = 0, fixed = true);\n" +
        (macros ? "  output Real z;\n"
                  "  parameter Real NULL = 1, errno = 1, stdin = 1, unix = 1, M_E = 1, defined = 1, Params = 1;\n"
                  "  Real EOF, linux, std, Station;\n"
                : "") +
        "equation\n  der(x) = u - x;\n  y = x;\n" +
        (macros ? "  EOF = x + NULL + errno;\n  linux = EOF + stdin;\n  std = linux + unix + M_E;\n"
                  "  Station = std + defined + Params;\n  z = Station;\n"
                : "") +
        "end " + model + ";\n";
    // omc 1.27.1 answers nothing more once a class named Clock is loaded at the top: that one is in a package.
    const bool packed = model == "Clock";
    const fs::path file = dir / ((packed ? std::string("Timing") : model) + ".mo");
    std::ofstream(file) << (packed ? "package Timing\n" + body + "end Timing;\n" : body);
    CHECK(mo::generate(omc, {.source = file, .model = packed ? "Timing.Clock" : model, .out = dir / name}).name ==
          name);
    projects += "add_subdirectory(" + name + ")\n";
  }
  const double y1 = 1.0 - std::exp(-1.0);  // y at t = 1 s, after a step to 1 at t = 0
  // Against Simplicial's SDK, when there is one: every station's whole project, built as one, and run.
  if (std::getenv("Paperboat_DIR") &&
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") == 0) {
    std::ofstream(dir / "CMakeLists.txt") << "cmake_minimum_required(VERSION 3.25)\nproject(stations LANGUAGES CXX)\n"
                                          << projects;
    const std::string q = "'" + dir.string() + "'";
    const bool built =
        std::system(("cmake -S " + q + " -B " + q + "/build -G Ninja -DCMAKE_BUILD_TYPE=Release " +
                     "'-DCMAKE_CXX_FLAGS=-Wconversion -Wsign-conversion -Werror "
                     // Simplicial 0.15.0 marks a Model on Values deprecated, and a station is still one
                     "-Wno-error=deprecated-declarations' >" +
                     q + "/cmake.log 2>&1 && " + "cmake --build " + q + "/build -j2 -- -k 0 >>" + q + "/cmake.log 2>&1")
                        .c_str()) == 0;
    INFO(read_text(dir / "cmake.log"));
    REQUIRE(built);
    for (const auto& [model, name] : models) {
      INFO(model);
      const std::string block = name + "-1";  // the descriptor's object, which the linked block is named after
      std::ofstream(dir / name / "open.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "u", "type": "step", "pos": [0, 0], "params": {"at": 0.0, "value": 1.0}},
    {"id": ")" << block << R"(", "type": ")" << name
                                             << R"(", "pos": [260, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["u", "y"], "to": [")" << block
                                             << R"(", "u"]},
            {"from": [")" << block << R"(", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 1.0, "dt": 0.001, "solver": "rk4"}})";
      const std::string at = "'" + (dir / name).string() + "'";
      REQUIRE(std::system((q + "/build/paperboat-" + name + " --run --psf " + at + "/open.psf >" + at +
                           "/run.jsonl 2>" + at + "/run.log")
                              .c_str()) == 0);
      const auto y = signal_of(dir / name, "graph-y");
      REQUIRE_FALSE(y.empty());
      CHECK(y.rbegin()->second == Catch::Approx(y1).margin(1e-6));
    }
  }
  // And each station's domain with the tests' own stand-in for the SDK, which needs only a c++.
  for (const auto& [model, name] : models) {
    INFO(model);
    std::string code = read_text(dir / name / "domain" / "model.cpp");
    if (model == "Macros") CHECK(code.find("#undef NULL\n") != std::string::npos);
    // the stand-in takes the Model alone: not its connectors, nor the icon its block shows
    for (const char* line :
         {"  for (const auto& [connector, definition] : about.connectors)", "  registry.add_connector("})
      for (std::size_t at; (at = code.find(line)) != std::string::npos;) code.erase(at, code.find('\n', at) + 1 - at);
    if (const auto at = code.find(",\n                                    .view = "); at != std::string::npos)
      code.erase(at, code.find("},\n       .description", at) - at);
    const auto numbers = nlohmann::json::parse(read_text(dir / name / "model.json")).at("numbers");
    const auto run = run_events(name, with_numbers(code, numbers.get<std::map<std::string, double>>()), "", {1.0}, 1e-3,
                                "{\"u\", 1.0}");
    if (!run) break;  // no c++
    CHECK(run->y.at(1.0).at("y") == Catch::Approx(y1).margin(1e-6));
  }
  fs::remove_all(dir);
}

// A nonlinear torn set run on the ODE path matches the same ODE integrated here, with its set solved by bisection
// (F2, #182): y + z^3 = x, z + 2y = sin(x), x' = −y, RK4 at 10 ms.
TEST_CASE("a nonlinear torn set runs as its ODE (#182)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-newton-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Knot.mo") << R"(model Knot
  Real x(start = 1, fixed = true);
  Real y, z;
  Modelica.Blocks.Interfaces.RealOutput xo;
  Modelica.Blocks.Interfaces.RealOutput w;
equation
  der(x) = -y;
  y + z^3 = x;
  z + 2 * y = sin(x);
  w = z;
  xo = x;
end Knot;
)";
  std::ofstream(dir / "knot.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "knot-1", "type": "knot", "pos": [0, 0], "params": {}},
    {"id": "graph-x", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["knot-1", "xo"], "to": ["graph-x", "in"]}]},
  "run": {"duration": 3.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "Knot.mo", .model = "Knot", .out = dir / "knot"}).path == "ode");
  const auto x = run_station(dir / "knot", "knot", dir / "knot.psf", "graph-x");
  REQUIRE(x.size() > 290);
  // y from x: z = sin(x) − 2y and y + z^3 = x, so g(y) = y + (sin(x) − 2y)^3 − x = 0
  const auto y_of = [](double xv) {
    const auto g = [&](double y) {
      const double z = std::sin(xv) - 2 * y;
      return y + z * z * z - xv;
    };
    double lo = -10, hi = 10;
    for (int i = 0; i < 200; ++i)
      (g(0.5 * (lo + hi)) > 0 ? lo : hi) = 0.5 * (lo + hi);  // g(−10) > 0 > g(10), one root for x ≥ 1
    return 0.5 * (lo + hi);
  };
  double s = 1, h = 0.01, worst = 0, at = 0;
  std::map<long, double> ref;
  for (long k = 0; k <= 300; ++k) {
    ref[k] = s;
    const double k1 = -y_of(s), k2 = -y_of(s + h / 2 * k1), k3 = -y_of(s + h / 2 * k2), k4 = -y_of(s + h * k3);
    s += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  }
  for (const auto& [t, v] : x)
    if (const auto it = ref.find(std::lround(t * 100)); it != ref.end() && std::abs(v - it->second) > worst)
      worst = std::abs(v - it->second), at = t;
  INFO("the largest difference, " << worst << ", is at t = " << at << " s");
  CHECK(worst < 1e-9);
  fs::remove_all(dir);
}

// Closed chains of bodies (#799): a slider-crank whose rod is bent (a FixedRotation) and whose slider hangs on a spring,
// and a four-bar.
static const char* kSliderCrank = R"(model SliderCrank
  inner Modelica.Mechanics.MultiBody.World world;
  Modelica.Mechanics.MultiBody.Joints.Revolute crank(stateSelect = StateSelect.always, phi(start = 1.2, fixed = true), w(start = 12, fixed = true));
  Modelica.Mechanics.MultiBody.Joints.Revolute pin(phi(start = -1.7));
  Modelica.Mechanics.MultiBody.Joints.Prismatic slide(s(start = 0.6));
  Modelica.Mechanics.MultiBody.Joints.RevolutePlanarLoopConstraint wrist;
  Modelica.Mechanics.MultiBody.Parts.BodyBox arm(r = {0.3, 0, 0}, width = 0.03);
  Modelica.Mechanics.MultiBody.Parts.BodyBox rod(r = {0.3, 0, 0}, width = 0.03);
  Modelica.Mechanics.MultiBody.Parts.FixedRotation bend(r = {0.3, 0, 0}, n = {0, 0, 1}, angle = 20);
  Modelica.Mechanics.MultiBody.Parts.Body load(m = 1, r_CM = {0, 0, 0});
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation post(r = {1.2, 0.2, 0});
  Modelica.Mechanics.MultiBody.Forces.SpringDamperParallel spring(c = 200, d = 2, s_unstretched = 0.4);
  Modelica.Blocks.Interfaces.RealOutput phi(unit = "rad") = crank.phi;
  Modelica.Blocks.Interfaces.RealOutput s(unit = "m") = slide.s;
equation
  connect(world.frame_b, crank.frame_a);
  connect(crank.frame_b, arm.frame_a);
  connect(arm.frame_b, pin.frame_a);
  connect(pin.frame_b, rod.frame_a);
  connect(rod.frame_b, bend.frame_a);
  connect(world.frame_b, slide.frame_a);
  connect(slide.frame_b, wrist.frame_a);
  connect(bend.frame_b, wrist.frame_b);
  connect(load.frame_a, slide.frame_b);
  connect(world.frame_b, post.frame_a);
  connect(post.frame_b, spring.frame_a);
  connect(spring.frame_b, slide.frame_b);
end SliderCrank;
)";
static const char* kFourBar = R"(model FourBar
  inner Modelica.Mechanics.MultiBody.World world;
  Modelica.Mechanics.MultiBody.Joints.Revolute crank(stateSelect = StateSelect.always, phi(start = 1.2, fixed = true), w(start = 12, fixed = true));
  Modelica.Mechanics.MultiBody.Joints.Revolute pin;
  Modelica.Mechanics.MultiBody.Joints.Revolute elbow;
  Modelica.Mechanics.MultiBody.Joints.RevolutePlanarLoopConstraint ground;
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation b1(r = {0.3, 0, 0});
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation b2(r = {0.6, 0, 0});
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation b3(r = {-0.45, 0, 0});
  Modelica.Mechanics.MultiBody.Parts.Body m1(m = 1, r_CM = {0, 0, 0});
  Modelica.Mechanics.MultiBody.Parts.Body m2(m = 1, r_CM = {0, 0, 0});
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation base(r = {0.5, 0, 0});
  Modelica.Blocks.Interfaces.RealOutput phi(unit = "rad") = crank.phi;
  Modelica.Blocks.Interfaces.RealOutput q(unit = "rad") = elbow.phi;
equation
  connect(world.frame_b, crank.frame_a);
  connect(crank.frame_b, b1.frame_a);
  connect(b1.frame_b, m1.frame_a);
  connect(b1.frame_b, pin.frame_a);
  connect(pin.frame_b, b2.frame_a);
  connect(b2.frame_b, m2.frame_a);
  connect(b2.frame_b, elbow.frame_a);
  connect(elbow.frame_b, b3.frame_a);
  connect(world.frame_b, base.frame_a);
  connect(base.frame_b, ground.frame_a);
  connect(ground.frame_b, b3.frame_b);
end FourBar;
)";

// omc's own run of `model` to 1.5 s, asked for `name` at t.
static std::function<double(const std::string&, double)> omc_run(mo::Omc& omc, const std::string& model,
                                                                 const std::string& tolerance) {
  const std::string ran = omc.call(
      "simulate(" + model + ", stopTime=1.5, numberOfIntervals=1500, tolerance=" + tolerance + ")", mo::Omc::kToItsEnd);
  const auto at = ran.find("resultFile = \"");
  REQUIRE(at != std::string::npos);
  const std::string mat = ran.substr(at + 14, ran.find('"', at + 14) - at - 14);
  REQUIRE(!mat.empty());
  return [&omc, mat](const std::string& name, double t) {
    const std::string value = omc.call("val(" + name + ", " + std::to_string(t) + ", \"" + mat + "\")");
    INFO(name << " at " << t << " s: " << value);
    REQUIRE(!value.empty());
    return std::stod(value);
  };
}

// The flow that runs a station of ours and draws one output, 1.5 s at 1 ms.
static fs::path chain_flow(const fs::path& dir, const std::string& name, const std::string& output) {
  const fs::path file = dir / (name + ".psf");
  std::ofstream(file) << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": ")" << name << R"(-1", "type": ")"
                      << name << R"(", "pos": [0, 0], "params": {}},
    {"id": "graph", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": [")"
                      << name << R"(-1", ")" << output << R"("], "to": ["graph", "in"]}]},
  "run": {"duration": 1.5, "dt": 0.001, "solver": "rk4"}})";
  return file;
}

// Runs the four-bar's own Model to 1.5 s: whole, from what it was at 0.7 s in a new one, and in the first one put back
// there; then whether each came to the same numbers, to the last bit.
static const char* kAgain = R"(#include "domain/model.cpp"

#include <cstdio>
#include <filesystem>
#include <fstream>

using model::Station;
using paperboat::solve::State;

int moves = 0;  // how often the chain took a new last place, which the events do

void run(Station& m, State& x, int from, int to) {
  const auto on = [](State a, const State& b, double h) {
    for (std::size_t i = 0; i < a.size(); ++i) a[i] += h * b[i];
    return a;
  };
  constexpr double h = 1e-3;
  for (int step = from; step < to; ++step) {
    const double t = step * h;
    const State a = m.derivatives(t, x, {}), b = m.derivatives(t + h / 2, on(x, a, h / 2), {});
    const State c = m.derivatives(t + h / 2, on(x, b, h / 2), {}), e = m.derivatives(t + h, on(x, c, h), {});
    x = on(on(on(on(x, a, h / 6), b, h / 3), c, h / 3), e, h / 6);
    m.set_x(x);
    const State before = m.d();
    (void)m.events(t + h, x, {});
    if (m.d() != before) ++moves;
  }
}

int main(int, char** argv) {
  const auto folder = std::filesystem::path(argv[0]).parent_path().parent_path();
  model::model_numbers =
      nlohmann::json::parse(std::ifstream(folder / "model.json")).at("numbers").get<decltype(model::model_numbers)>();
  const paperboat::Values props{{"crank_phi_start", 1.2}, {"crank_w_start", 12.0}};
  Station first(props), next(props), again(props);
  State x = first.x();
  run(first, x, 0, 700);
  const State saved = x, saved_d = first.d();
  run(first, x, 700, 1500);
  const State end = x, end_d = first.d();
  std::printf("moves %d\n", moves > 5);
  const auto same = [&](const char* what, Station& m, const State& at) {
    std::printf("%s %d\n", what, at == end && m.d() == end_d);
  };
  next.set_x(saved), next.set_d(saved_d);
  run(next, x = saved, 700, 1500);
  same("restored", next, x);
  first.set_x(saved), first.set_d(saved_d);
  run(first, x = saved, 700, 1500);
  same("back", first, x);
  run(again, x = again.x(), 0, 1500);
  same("whole", again, x);
}
)";

TEST_CASE("a slider-crank and a four-bar turn as in OpenModelica, and one that can't go on says so (#799)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  const auto station = [&](const std::string& model, const std::string& name, const std::string& text) {
    std::ofstream(dir / (model + ".mo")) << text;
    REQUIRE(mo::generate(omc, {.source = dir / (model + ".mo"), .model = model, .out = dir / name}).path == "ode");
  };
  const auto runs_like = [&](const std::string& name, const std::string& output,
                             const std::function<double(const std::string&, double)>& theirs) {
    const auto ours = run_station(dir / name, name, chain_flow(dir, name, output), "graph");
    REQUIRE(ours.size() > 1490);
    double worst = 0, when = 0;
    for (const auto& [t, v] : ours)
      if (std::lround(t * 1000) % 50 == 0 && std::abs(v - theirs(output, t)) > worst)
        worst = std::abs(v - theirs(output, t)), when = t;
    INFO("the largest difference, " << worst << ", is at t = " << when << " s");
    CHECK(worst < 1e-5);
  };
  const auto turns_like = [&](const std::string& model, const std::string& name, const std::string& output) {
    INFO(model);
    const auto theirs = omc_run(omc, model, "1e-10");
    CHECK(std::abs(theirs("phi", 1.5) - 1.2) > 2 * std::acos(-1.0));  // more than a whole turn
    runs_like(name, output, theirs);
  };
  station("SliderCrank", "slider-crank", kSliderCrank);
  turns_like("SliderCrank", "slider-crank", "s");
  station("FourBar", "four-bar", kFourBar);
  std::ofstream(dir / "four-bar" / "again.cpp") << kAgain;
  std::ofstream(dir / "four-bar" / "CMakeLists.txt", std::ios::app)
      << "add_executable(again again.cpp)\ntarget_link_libraries(again PRIVATE paperboat::core)\n";
  turns_like("FourBar", "four-bar", "q");
  const std::string again =
      "'" + (dir / "four-bar").string() + "/build/again' > '" + (dir / "again.txt").string() + "'";
  REQUIRE(std::system(again.c_str()) == 0);
  CHECK(read_text(dir / "again.txt") == "moves 1\nrestored 1\nback 1\nwhole 1\n");

  // other lengths
  // the four-bar with other lengths of the crank, the other arm and the ground, and `changes` to its text
  const auto four_bar = [&](const std::string& model, const std::string& name, const std::string& crank,
                            const std::string& arm, const std::string& base,
                            const std::vector<std::pair<std::string, std::string>>& changes = {}) {
    std::string text = put_in(put_in(kFourBar, "model FourBar", "model " + model), "end FourBar", "end " + model);
    text = put_in(put_in(text, "b1(r = {0.3,", "b1(r = {" + crank + ","), "b3(r = {-0.45,", "b3(r = {-" + arm + ",");
    text = put_in(text, "base(r = {0.5,", "base(r = {" + base + ",");
    for (const auto& [was, is] : changes) text = put_in(text, was, is);
    station(model, name, text);
  };
  // two that lie flat, once and twice in each turn, and go on in the way they were moving: the second stays a
  // parallelogram
  four_bar("Folds", "folds", "0.3", "0.4", "0.5");
  turns_like("Folds", "folds", "q");
  four_bar("Parallelogram", "parallelogram", "0.3", "0.3", "0.6",
           {{"Revolute pin;", "Revolute pin(phi(start = -1.2));"}});
  turns_like("Parallelogram", "parallelogram", "q");
  // a jump of a state just behind the flat place: the crank bounces there and goes back through it. omc at 1e-8, as its
  // solver gives up here at 1e-10
  four_bar("Bounces", "bounces", "0.3", "0.4", "0.5",
           {{"w(start = 12", "w(start = 0"},
            {"equation\n", "equation\n  when crank.phi < -0.05 then\n    reinit(crank.w, -crank.w);\n  end when;\n"}});
  runs_like("bounces", "q", omc_run(omc, "Bounces", "1e-8"));

  // one that comes to a dead point: it stops there and says which chain it is
  four_bar("Dead", "dead", "0.35", "0.4", "0.5", {{"w(start = 12", "w(start = -3"}});
  const std::string q = "'" + (dir / "dead").string() + "'";
  REQUIRE(std::system(("cmake -S " + q + " -B " + q + "/build -G Ninja -DCMAKE_BUILD_TYPE=Release >" + q +
                       "/cmake.log 2>&1 && cmake --build " + q + "/build -j2 >>" + q + "/cmake.log 2>&1")
                          .c_str()) == 0);
  std::system((q + "/build/paperboat-dead --run --psf '" + chain_flow(dir, "dead", "q").string() + "' 2>&1 | " +
               "grep '\"error\"' >" + q + "/run.txt")
                  .c_str());
  CHECK_THAT(
      read_text(dir / "dead" / "run.txt"),
      Catch::Matchers::ContainsSubstring("the closed chain with the joint pin can't go on: it is at a dead point, "
                                         "or it stands still where it lies flat, or it is pulled apart (at "));
  fs::remove_all(dir);
}

// A four-bar whose crank joint the time turns. The SDK's read() is asked after the run; from the Simplicial that has
// NumericModel::read_at() (simplicial#973) it is of the run's end. An older one asks at t = 0, and the line isn't
// checked then.
TEST_CASE("a closed chain that the time moves logs its outputs as they are when the run ends (simplicial#973)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  const char* sdk = std::getenv("Paperboat_DIR");
  if (!sdk || std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-turned-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Turned.mo")
      << "model Turned\n  parameter Real a = 0.3, b = 0.6, c = 0.45, g = 0.5;\n  Real phi(unit = \"rad\");\n"
         "  Real th2(unit = \"rad\", start = 0.9), th3(unit = \"rad\", start = 1.9);\n"
         "  Real s(start = 0, fixed = true);\n  output Real y = th3;\nequation\n  phi = 1.2 + 4*time;\n"
         "  a*cos(phi) + b*cos(th2) - g - c*cos(th3) = 0;\n  a*sin(phi) + b*sin(th2) - c*sin(th3) = 0;\n"
         "  der(s) = 1;\nend Turned;\n";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "Turned.mo", .model = "Turned", .out = dir / "turned"}).path == "ode");
  const auto y = run_station(dir / "turned", "turned", chain_flow(dir, "turned", "y"), "graph");
  REQUIRE(y.size() > 1490);
  const double first = y.begin()->second, last = y.rbegin()->second;
  CHECK(std::abs(last - omc_run(omc, "Turned", "1e-10")("y", 1.5)) < 1e-5);
  CHECK(std::abs(last - first) > 0.1);  // so that a line of t = 0 can't pass for the end's
  if (read_text(fs::path(sdk) / "../../../include/paperboat/toolkit/model.hpp").find("read_at(") == std::string::npos) {
    WARN("this SDK has no NumericModel::read_at(): the run's last line is not checked");
  } else {
    char line[64];
    std::snprintf(line, sizeof line, "\"turned-1: y = %.4g\"", last);
    CHECK_THAT(read_text(dir / "turned" / "run.jsonl"), Catch::Matchers::ContainsSubstring(line));
  }
  fs::remove_all(dir);
}

// The run that gives a closed chain's starts keeps the protected variables whatever flags the model has of its own
// (#816): a filter of the model's would leave them out, and omc takes -emit_protected once.
TEST_CASE("a model's own run flags don't take a closed chain's starts away", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-chain-flags-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  const auto starts = [&](const std::string& name, const std::string& annotation) {
    std::ofstream(dir / "FourBar.mo") << put_in(kFourBar, "end FourBar;", annotation + "end FourBar;");
    omc.call("deleteClass(FourBar)");
    REQUIRE(mo::generate(omc, {.source = dir / "FourBar.mo", .model = "FourBar", .out = dir / name}).path == "ode");
    const std::string code = read_text(dir / name / "domain" / "model.cpp");
    const std::size_t at = code.find("std::array<double, kPlaces> z = {");
    REQUIRE(at != std::string::npos);
    return code.substr(at, code.find('\n', at) - at);
  };
  const std::string plain = starts("plain", "");
  CHECK(starts(
            "flags",
            "  annotation(__OpenModelica_simulationFlags(emit_protected = \"()\", variableFilter = \"nothing\"));\n") ==
        plain);
  fs::remove_all(dir);
}

// A strictly proper linear station (D = 0) has no feedthrough: under a P controller the loop is no algebraic loop, so the
// run integrates it continuously and matches the closed loop's x' = −3x + 2r exactly (W2 review of #199). Claiming
// feedthrough, the loop would be solved at the hits only, with u held over each step.
TEST_CASE("a linear station without feedthrough closes a loop with a controller", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-linear-loop-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "PlantLinear.mo") << R"(model PlantLinear
  parameter Real A[1, 1] = [-1];
  parameter Real B[1, 1] = [1];
  parameter Real C[1, 1] = [1];
  parameter Real D[1, 1] = [0];
  Real x[1](each start = 0, each fixed = true);
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = A * x + B * {u};
  {y} = C * x + D * {u};
end PlantLinear;
)";
  std::ofstream(dir / "loop.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "r", "type": "step", "pos": [0, 0], "params": {"at": 0.0, "value": 1.0}},
    {"id": "e", "type": "sum", "pos": [130, 0], "params": {"signs": "+-"}},
    {"id": "c", "type": "pid", "pos": [260, 0], "params": {"kp": 2.0}},
    {"id": "plant-linear-1", "type": "plant-linear", "pos": [390, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["r", "y"], "to": ["e", "a"]}, {"from": ["plant-linear-1", "y"], "to": ["e", "b"]},
    {"from": ["e", "y"], "to": ["c", "e"]}, {"from": ["c", "u"], "to": ["plant-linear-1", "u"]},
    {"from": ["plant-linear-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "PlantLinear.mo",
                             .model = "PlantLinear",
                             .out = dir / "plant",
                             .linear = mo::LinearSpec{.states = {"plant.x"},
                                                      .inputs = {"u"},
                                                      .outputs = {"y"},
                                                      .A = {{-1}},
                                                      .B = {{1}},
                                                      .C = {{1}},
                                                      .D = {{0}}}})
              .path == "ode");
  const auto y = run_station(dir / "plant", "plant-linear", dir / "loop.psf", "graph-y");
  REQUIRE(y.size() > 150);
  double worst = 0, at = 0;
  for (const auto& [t, v] : y)
    if (const double exact = 2.0 / 3.0 * (1 - std::exp(-3 * t)); std::abs(v - exact) > worst)
      worst = std::abs(v - exact), at = t;
  INFO("the largest difference, " << worst << ", is at t = " << at
                                  << " s; log: " << read_text(dir / "plant" / "run.log"));
  CHECK(worst < 1e-6);
  fs::remove_all(dir);
}

// A station's scene through a run of `flow` (built as run_station() builds it): its first `scene` message, and each
// entity as the frames have left it at each patch's time (a patch carries only what changed).
struct Scene {
  json first;
  std::map<double, std::map<std::string, json>> frames;
};
static Scene run_scene(const fs::path& out, const std::string& name, const fs::path& flow) {
  run_station(out, name, flow, "");
  Scene s;
  std::map<std::string, json> now;
  std::ifstream in(out / "run.jsonl");
  for (std::string line; std::getline(in, line);) {
    const json m = json::parse(line, nullptr, false);
    if (!m.is_object() || (m.value("type", "") != "scene" && m.value("type", "") != "scene.patch")) continue;
    if (m["type"] == "scene") s.first = m, now.clear();
    for (const auto& e : m.value("entities", json::array()))
      for (const auto& [k, v] : e.items()) now[e["id"]][k] = v;
    s.frames[m.value("t", 0.0)] = now;
  }
  return s;
}

// QA's MultiBody variant (2026-12-05): the motor turns a Revolute carrying an arm, the rack slides a Prismatic carrying
// a block, a spring shape's length is 0.15 − pri.s, and a wall stands at 0.27 m. A torn system of 5 (F1, F2).
static const char* kMotorMSDViz =
    R"(model MotorMSDViz "DC motor driving a mass-spring-damper, with MultiBody shapes for the Station's 3D view"
  parameter Modelica.Units.SI.Resistance R = 1 "Armature resistance";
  parameter Modelica.Units.SI.Inductance L = 0.01 "Armature inductance";
  parameter Real kt(unit = "N.m/A") = 0.05 "Motor constant";
  parameter Modelica.Units.SI.Inertia J = 1e-4 "Rotor inertia";
  parameter Modelica.Units.SI.Length r = 0.01 "Pinion radius";
  parameter Modelica.Units.SI.Mass m = 1 "Mass";
  parameter Modelica.Units.SI.TranslationalSpringConstant ks = 100 "Spring stiffness";
  parameter Modelica.Units.SI.TranslationalDampingConstant b = 2 "Damping";
  inner Modelica.Mechanics.MultiBody.World world(enableAnimation = true, animateWorld = false, animateGravity = false);
  Modelica.Electrical.Analog.Sources.SignalVoltage V1;
  Modelica.Electrical.Analog.Basic.Resistor R1(R = R);
  Modelica.Electrical.Analog.Basic.Inductor L1(L = L, i(start = 0, fixed = true));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = kt);
  Modelica.Electrical.Analog.Basic.Ground G1;
  Modelica.Mechanics.Rotational.Components.Inertia rotor(J = J);
  Modelica.Mechanics.Translational.Components.IdealGearR2T pinion(ratio = 1/r);
  Modelica.Mechanics.Translational.Components.Mass mass(m = m);
  Modelica.Mechanics.Translational.Components.SpringDamper sd(c = ks, d = b);
  Modelica.Mechanics.MultiBody.Joints.Revolute rev(useAxisFlange = true, n = {0, 0, 1}, animation = false);
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation rail(r = {0.1, 0, 0}, animation = false);
  Modelica.Mechanics.MultiBody.Joints.Prismatic pri(useAxisFlange = true, n = {1, 0, 0}, s(start = 0, fixed = true), v(start = 0, fixed = true), animation = false);
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape housing(shapeType = "cylinder", r_shape = {0, 0, -0.03}, lengthDirection = {0, 0, 1}, length = 0.025, width = 0.05, height = 0.05, color = {90, 90, 90});
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape arm(shapeType = "box", lengthDirection = {1, 0, 0}, length = 0.035, width = 0.008, height = 0.008, color = {220, 60, 40});
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape slider(shapeType = "box", r_shape = {-0.02, 0, 0}, lengthDirection = {1, 0, 0}, length = 0.04, width = 0.04, height = 0.04, color = {40, 120, 220});
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape spring(shapeType = "spring", r_shape = {0.02, 0, 0}, lengthDirection = {1, 0, 0}, length = 0.15 - pri.s, width = 0.02, height = 0.02, extra = 8, color = {40, 160, 60});
  Modelica.Mechanics.MultiBody.Parts.FixedTranslation wallAt(r = {0.27, 0, 0}, animation = false);
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape wall(shapeType = "box", r_shape = {0, 0, 0}, lengthDirection = {1, 0, 0}, length = 0.01, width = 0.08, height = 0.08, color = {120, 120, 120});
  Modelica.Blocks.Interfaces.RealInput u(unit = "V") "Motor voltage";
  Modelica.Blocks.Interfaces.RealOutput x(unit = "m") "Mass position";
  Modelica.Blocks.Interfaces.RealOutput v(unit = "m/s") "Mass speed";
  Modelica.Blocks.Interfaces.RealOutput phi(unit = "rad") "Rotor angle";
equation
  connect(u, V1.v); connect(V1.p, R1.p); connect(R1.n, L1.p); connect(L1.n, emf.p); connect(emf.n, V1.n); connect(G1.p, V1.n);
  connect(emf.flange, rotor.flange_a); connect(rotor.flange_b, rev.axis); connect(rev.axis, pinion.flangeR);
  connect(pinion.flangeT, pri.axis); connect(pri.axis, mass.flange_a); connect(sd.flange_a, pri.axis); connect(sd.flange_b, pri.support);
  connect(world.frame_b, rev.frame_a); connect(world.frame_b, housing.frame_a); connect(rev.frame_b, arm.frame_a);
  connect(world.frame_b, rail.frame_a); connect(rail.frame_b, pri.frame_a); connect(pri.frame_b, slider.frame_a);
  connect(pri.frame_b, spring.frame_a); connect(world.frame_b, wallAt.frame_a); connect(wallAt.frame_b, wall.frame_a);
  x = pri.s;
  v = pri.v;
  phi = rev.phi;
end MotorMSDViz;
)";

// F5 (#185): QA's MultiBody variant exports on the ODE path under Auto and draws its scene: its five shapes, frame by
// frame. (Until F6, #186, the FMU path drew the same scene within 3.0e-7 m, 1.8e-5 rad and 1.8e-7 m over 352 frames.)
TEST_CASE("QA's MultiBody variant draws its scene on the ODE path (#185)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-multibody-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "MotorMSDViz.mo") << kMotorMSDViz;
  // 1 V from 0.1 s: the arm turns 5 rad and the block slides 5 cm toward the wall, the spring shortening
  std::ofstream(dir / "viz.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "motor-msd-viz-1", "type": "motor-msd-viz", "pos": [260, 0], "params": {}},
    {"id": "volts", "type": "step", "pos": [0, 0], "params": {"at": 0.1, "value": 1.0}},
    {"id": "graph-x", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["volts", "y"], "to": ["motor-msd-viz-1", "u"]}, {"from": ["motor-msd-viz-1", "x"], "to": ["graph-x", "in"]}]},
  "run": {"duration": 1.5, "dt": 0.001, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto ode = mo::generate(omc, {.source = dir / "MotorMSDViz.mo", .model = "MotorMSDViz", .out = dir / "ode"});
  CHECK(ode.path == "ode");  // Auto: a torn system of 5, and shapes, on the ODE path
  INFO(ode.reason);
  CHECK(read_text(dir / "ode" / "descriptor.toml").find("view = \"scene\"") != std::string::npos);
  const Scene a = run_scene(dir / "ode", "motor-msd-viz", dir / "viz.psf");
  REQUIRE(a.frames.size() > 40);
  const auto ids = [](const std::map<std::string, json>& f) {
    std::vector<std::string> out;
    for (const auto& [id, e] : f) out.push_back(id);
    return out;
  };
  CHECK(ids(a.frames.begin()->second) ==
        std::vector<std::string>{"motor-msd-viz-1/arm.vis", "motor-msd-viz-1/housing.vis", "motor-msd-viz-1/slider.vis",
                                 "motor-msd-viz-1/spring.vis", "motor-msd-viz-1/wall.vis"});
  // and the run moved them: the block slid toward the wall
  const json& last = a.frames.rbegin()->second.at("motor-msd-viz-1/slider.vis");
  CHECK(last["pos"][0].get<double>() == Catch::Approx(0.15).margin(5e-3));
  fs::remove_all(dir);
}

// A shape that reads the time, and one placed by an input with feedthrough, are drawn at the run's time and inputs
// (#240), not at t = 0 with no inputs: `timed` moves along x as sin(time), `placed` along y as u, a step of 0.5 at
// 0.1 s. On RK4 each frame, at its step's end, draws at that time exactly: its last stage is there. (The FMU path that
// drew these right went with F6, #186: the motion is checked against its formula.)
TEST_CASE("a model with bodies in space becomes a station, with an ordinary World and without a picture",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-bodies-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  mo::Omc omc(in_tmp());
  // a pendulum of `part` under `world`: its angle is the output
  const auto pendulum = [](const std::string& world, const std::string& part) {
    return "model Rig\n  inner Modelica.Mechanics.MultiBody.World world" + world +
           ";\n  Modelica.Mechanics.MultiBody.Joints.Revolute rev(phi(fixed = true, start = 0.5), w(fixed = true));\n"
           "  Modelica.Mechanics.MultiBody.Parts." +
           part +
           ";\n  output Real angle = rev.phi;\nequation\n  connect(world.frame_b, rev.frame_a);\n"
           "  connect(rev.frame_b, b.frame_a);\nend Rig;\n";
  };
  const std::string still = "(animateWorld = false)", none = "(enableAnimation = false)";
  const std::string point =
      "Modelica.Mechanics.MultiBody.Parts.PointMass p(m = 1, r_0(each fixed = true, start = "
      "{1, 0, 0}), v_0(each fixed = true));\n  output Real height = p.r_0[2];\nend Rig;\n";
  const auto station = [&](const std::string& text) {
    std::ofstream(dir / "Rig.mo") << text;
    omc.call("deleteClass(Rig)");  // the one before it
    const auto r = mo::generate(omc, {.source = dir / "Rig.mo", .out = dir / "rig-cpp", .dry = true});
    const auto about = nlohmann::json::parse(r.files.at("model.json"));
    return with_numbers(r.files.at("domain/model.cpp"), about.at("numbers").get<std::map<std::string, double>>());
  };
  for (const std::string& world : {std::string(), still, none})
    for (const std::string part :
         {"Body b(m = 1, r_CM = {0.5, 0, 0})", "BodyBox b(r = {0.5, 0, 0})", "BodyCylinder b(r = {0.5, 0, 0})"}) {
      INFO("World" + world + " and " + part);
      std::string code;
      CHECK_NOTHROW(code = station(pendulum(world, part)));
      CHECK((world == none) == (code.find("kShapes") == std::string::npos));  // drawn, also right after one that was
    }
  for (const std::string& world : {std::string(), still, none}) {
    INFO("World" + world + " and PointMass");
    CHECK_NOTHROW(station("model Rig\n  inner Modelica.Mechanics.MultiBody.World world" + world + ";\n  " + point));
  }
  // the camera fits its start, also with a solver kept in the model that omc no longer has (#646)
  const auto window = [&](const std::string& text) {
    std::ofstream(dir / "Rig.mo") << text;
    omc.call("deleteClass(Rig)");
    return mo::generate(omc, {.source = dir / "Rig.mo", .out = dir / "rig-cpp", .dry = true}).files.at("main.cpp");
  };
  std::string rig = pendulum("", "Body b(m = 1, r_CM = {0.5, 0, 0})");
  const std::string fitted = window(rig);
  CHECK(fitted.find(".view = model::start_view(registry, about.name)") != std::string::npos);
  rig.insert(rig.rfind("end Rig;"), "  annotation(__OpenModelica_simulationFlags(s = \"heun\"));\n");
  CHECK(window(rig) == fitted);
#ifndef _WIN32
  // The station works the camera out from its shapes at the start: where Articula put it from a run, up to 0.12.
  if (std::getenv("Paperboat_DIR") &&
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") == 0) {
    omc.call("deleteClass(Rig)");
    mo::generate(omc, {.source = dir / "Rig.mo", .out = dir / "rig-built"});
    const std::string q = "'" + (dir / "rig-built").string() + "'";
    REQUIRE(std::system(("cmake -S " + q + " -B " + q + "/build -G Ninja >" + q + "/cmake.log 2>&1 && cmake --build " +
                         q + "/build -j2 >>" + q + "/cmake.log 2>&1 && " + q +
                         "/build/paperboat-rig --run --duration 0.1 >" + q + "/run.jsonl 2>&1")
                            .c_str()) == 0);
    std::ifstream lines(dir / "rig-built" / "run.jsonl");
    nlohmann::json view;
    for (std::string line; view.is_null() && std::getline(lines, line);)
      if (const auto m = nlohmann::json::parse(line, nullptr, false); m.is_object() && m.contains("view"))
        view = m["view"];
    REQUIRE(view.is_object());
    CHECK(view["mode"] == "3d");
    CHECK(view["camera"]["target"][0].get<double>() == Catch::Approx(0.2590507116362146));
    CHECK(view["camera"]["target"][1].get<double>() == Catch::Approx(0.1484515385011675));
    CHECK(view["camera"]["eye"][2].get<double>() == Catch::Approx(1.0917359058912053));
    CHECK(view["floor"].get<double>() == Catch::Approx(-0.5338834026808357));
  }
#endif
#ifndef _WIN32
  // and it swings as a pendulum does: its energy stays
  std::ofstream(dir / "Rig.mo") << pendulum("", "Body b(m = 1, r_CM = {0.5, 0, 0}, I_33 = 0.25)");
  REQUIRE(omc.call("loadFile(\"" + (dir / "Rig.mo").string() + "\")") == "true");
  const std::string dump = omc.call(
      "dumpXMLDAE(Rig, translationLevel=\"backEnd\", addMathMLCode=false, addSolvingInfo=true, "
      "fileNamePrefix=\"rig_bodies\")");
  INFO(dump);
  const fs::path xml = fs::path(omc.workdir()) / "rig_bodies.xml";
  REQUIRE(fs::is_regular_file(xml));
  const std::string code = ode_of(read_text(xml), "Rig");
  if (const auto run = run_events("rig", code, R"({"rev_phi_start", 0.5}, {"rev_w_start", 0.0})", {0.3, 1.0})) {
    INFO(run->out);
    const std::size_t w = code.find("v.der_rev_phi = x[0];") == std::string::npos ? 1 : 0;
    const auto energy = [&](double t) {
      const std::vector<double>& x = run->x.at(t);
      return 0.5 * (0.25 + 0.25) * x[w] * x[w] + 9.80665 * 0.5 * std::sin(x[1 - w]);
    };
    CHECK(run->x.at(0.0)[1 - w] == 0.5);
    CHECK(run->x.at(1.0)[1 - w] < -1.6);  // it has come past the lowest place
    CHECK(energy(0.3) == Catch::Approx(energy(0.0)).margin(1e-6));
    CHECK(energy(1.0) == Catch::Approx(energy(0.0)).margin(1e-6));
  }
#endif
  fs::remove_all(dir);
}

// A pendulum whose arm has the length `arm`, or whose mass sits len away; `spare` is read nowhere.
static std::string pendulum(const std::string& name, const std::string& arm, const std::string& mass) {
  return "model " + name +
         "\n  parameter Real len(unit = \"m\") = 0.5;\n  parameter Real spare = 2 \"read nowhere\";\n"
         "  inner Modelica.Mechanics.MultiBody.World world;\n"
         "  Modelica.Mechanics.MultiBody.Joints.Revolute pivot(phi(start = 0, fixed = true), "
         "w(start = 0, fixed = true));\n"
         "  Modelica.Mechanics.MultiBody.Parts.FixedTranslation arm(r = " +
         arm + ");\n  Modelica.Mechanics.MultiBody.Parts.Body bob(m = 1, r_CM = " + mass +
         ");\n  output Real angle = pivot.phi;\nequation\n  connect(world.frame_b, pivot.frame_a);\n"
         "  connect(pivot.frame_b, arm.frame_a);\n  connect(arm.frame_b, bob.frame_a);\nend " +
         name + ";\n";
}

// A length a part is also drawn along: omc puts its value into the equations, and a station offered a setting that
// changed nothing (#819).
TEST_CASE("a length's setting is read by the station, and no setting is offered that would change nothing (#819)",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-length-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Mass.mo") << pendulum("Mass", "{0.1, 0, 0}", "{len, 0, 0}");  // omc keeps len by itself
  std::ofstream(dir / "Swing.mo") << pendulum("Swing", "{len, 0, 0}", "{0, 0, 0}");
  mo::Omc omc(in_tmp());
  mo::generate(omc, {.source = dir / "Mass.mo", .out = dir / "mass-cpp", .dry = true});
  const std::string options = omc.call("getCommandLineOptions()");
  const auto r = mo::generate(omc, {.source = dir / "Swing.mo", .out = dir / "swing-cpp", .dry = true});
  CHECK(omc.call("getCommandLineOptions()") == options);  // omc's step is on again, for the editor and the next export
  const std::string& code = r.files.at("domain/model.cpp");
  INFO(code);
  CHECK(code.find(R"({.id = "len", .default_value = of("prop len"), .unit = "m"})") != std::string::npos);
  CHECK(nlohmann::json::parse(r.files.at("model.json"))["numbers"]["prop len"] == 0.5);
  CHECK(code.find("p_.len = get_or(in, \"len\");") != std::string::npos);
  CHECK(code.find(R"({.id = "spare")") == std::string::npos);
  REQUIRE(r.left_out.size() == 1);
  CHECK(r.left_out[0] ==
        "parameter spare = 2.0 is fixed in the station, not a prop: the station's equations don't read it (change it "
        "in the model and export again)");
  fs::remove_all(dir);
}

#ifndef _WIN32
TEST_CASE("a longer arm, set on the block, swings as OpenModelica says it does (#819)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-length-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Swing.mo") << pendulum("Swing", "{len, 0, 0}", "{0, 0, 0}");
  std::ofstream(dir / "swing.psf") << R"({"paperboat": 1,
  "overrides": {"objects": {"swing-1": {"props": {"len": 0.8}}}},
  "flow": {"flow": "signal", "nodes": [
    {"id": "swing-1", "type": "swing", "pos": [0, 0], "params": {}},
    {"id": "graph-angle", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["swing-1", "angle"], "to": ["graph-angle", "in"]}]},
  "run": {"duration": 1.0, "dt": 0.001, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  REQUIRE(mo::generate(omc, {.source = dir / "Swing.mo", .model = "Swing", .out = dir / "swing"}).path == "ode");
  const auto angle = run_station(dir / "swing", "swing", dir / "swing.psf", "graph-angle");
  REQUIRE_FALSE(angle.empty());
  CHECK(angle.rbegin()->first == Catch::Approx(1.0));
  CHECK(angle.rbegin()->second == Catch::Approx(-3.1196071871).margin(1e-6));  // len = 0.5 ends at -2.8889
}
#endif

TEST_CASE("a shape that reads the time or an input is drawn at the run's time and inputs (#240)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-shapes-time-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Moving.mo") << R"(model Moving "A shape driven by the time, and one placed by an input"
  inner Modelica.Mechanics.MultiBody.World world(enableAnimation = true, animateWorld = false, animateGravity = false);
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape timed(shapeType = "box", r_shape = {sin(time), 0, 0},
    length = 0.1, width = 0.1, height = 0.1);
  Modelica.Mechanics.MultiBody.Visualizers.FixedShape placed(shapeType = "sphere", r_shape = {0, u, 0},
    length = 0.1, width = 0.1, height = 0.1);
  Real x(start = 0, fixed = true);
equation
  connect(world.frame_b, timed.frame_a);
  connect(world.frame_b, placed.frame_a);
  der(x) = u - x;
  y = x + u;
end Moving;
)";
  std::ofstream(dir / "moving.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "moving-1", "type": "moving", "pos": [260, 0], "params": {}},
    {"id": "u", "type": "step", "pos": [0, 0], "params": {"at": 0.1, "value": 0.5}},
    {"id": "graph-y", "type": "graph", "pos": [520, 0], "params": {}}],
  "edges": [{"from": ["u", "y"], "to": ["moving-1", "u"]}, {"from": ["moving-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 1.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Moving.mo", .model = "Moving", .out = dir / "ode"});
  INFO(r.reason);
  REQUIRE(r.path == "ode");
  const Scene a = run_scene(dir / "ode", "moving", dir / "moving.psf");
  REQUIRE(a.frames.size() > 20);
  const auto find = [](const std::map<std::string, json>& f, const std::string& part) -> const json& {
    for (const auto& [id, e] : f)
      if (id.find(part) != std::string::npos) return e;
    FAIL("no shape " << part);
    throw std::logic_error("unreachable");
  };
  // timed: x − sin(t) the same in every frame; placed: y − u the same
  const auto& [t0, f0] = *a.frames.begin();
  const double timed0 = find(f0, "timed")["pos"][0].get<double>() - std::sin(t0);
  const double placed0 = find(f0, "placed")["pos"][1].get<double>() - (t0 >= 0.1 ? 0.5 : 0.0);
  double worst_t = 0, worst_p = 0, moved = 0;
  for (const auto& [t, f] : a.frames) {
    const double xt = find(f, "timed")["pos"][0].get<double>(), yp = find(f, "placed")["pos"][1].get<double>();
    worst_t = std::max(worst_t, std::abs(xt - std::sin(t) - timed0));
    if (std::abs(t - 0.1) > 0.015) worst_p = std::max(worst_p, std::abs(yp - (t >= 0.1 ? 0.5 : 0.0) - placed0));
    moved = std::max(moved, std::abs(yp - find(f0, "placed")["pos"][1].get<double>()));
  }
  INFO("the largest differences: timed " << worst_t << ", placed " << worst_p);
  CHECK(worst_t < 1e-9);
  CHECK(worst_p < 1e-12);
  CHECK(moved == Catch::Approx(0.5).margin(1e-12));
  fs::remove_all(dir);
}
#endif

// A package whose functions are external "C" (F4, #184): their C from an Include and the files it includes
// (IncludeDirectory's default, Resources/Include, one in a subfolder, ModelicaUtilities.h given by Articula), inline in an
// Include (a static function, an Integer and a Boolean input, an output passed by pointer), and from a Library's source
// (Resources/Source/cubelib.c); the C is C, not C++ (a variable named `new`, malloc's void* unconverted). `closed`'s
// library has no source: a binary only.
static void write_ext_package(const fs::path& dir) {
  fs::create_directories(dir / "Ext" / "Resources" / "Include" / "sub");
  fs::create_directories(dir / "Ext" / "Resources" / "Source");
  std::ofstream(dir / "Ext" / "package.mo") << R"(package Ext
  function twice
    input Real x;
    output Real y;
  external "C" y = ext_twice(x) annotation(Include = "#include \"twice.c\"");
  end twice;
  function cube
    input Real x;
    output Real y;
  external "C" annotation(Library = {"cubelib", "m"});
  end cube;
  function scaled
    input Real x;
    input Integer n;
    input Boolean neg;
    output Real y;
  external "C" y = ext_scaled(x, n, neg) annotation(Include = "static double ext_scaled(double x, int n, int neg) { return neg ? -x * n : x * n; }");
  end scaled;
  function halve
    input Real x;
    output Real y;
  external "C" ext_halve(x, y) annotation(Include = "static void ext_halve(double x, double* y) { *y = x / 2; }");
  end halve;
  function closed
    input Real x;
    output Real y;
  external "C" y = closed_f(x) annotation(Library = "closedlib");
  end closed;
  function stray
    input Real x;
    output Real y;
  external "C" y = ext_stray(x) annotation(Include = "#include \"stray.h\"");
  end stray;
  model UsesC
    Real x(start = 1, fixed = true);
    Modelica.Blocks.Interfaces.RealOutput y;
  equation
    der(x) = scaled(x, 2, true) + cube(time) + halve(x);
    y = twice(x);
  end UsesC;
  model UsesClosed
    Real x(start = 1, fixed = true);
    Modelica.Blocks.Interfaces.RealOutput y;
  equation
    der(x) = -closed(x);
    y = x;
  end UsesClosed;
  model UsesStray
    Real x(start = 1, fixed = true);
    Modelica.Blocks.Interfaces.RealOutput y;
  equation
    der(x) = -stray(x);
    y = x;
  end UsesStray;
end Ext;
)";
  std::ofstream(dir / "Ext" / "Resources" / "Include" / "twice.c") << R"(#include "ModelicaUtilities.h"
#include "sub/factor.h"

double ext_twice(double x) {
  double new = FACTOR * x;
  if (new != new) ModelicaError("twice: x is not a number");
  return new;
}
)";
  std::ofstream(dir / "Ext" / "Resources" / "Include" / "sub" / "factor.h") << "#define FACTOR 2.0\n";
  // a header that includes a file beside the package, outside its Resources: never left for the build to find
  std::ofstream(dir / "Ext" / "Resources" / "Include" / "stray.h") << "#include \"../../../outside.h\"\n";
  std::ofstream(dir / "outside.h") << "static double ext_stray(double x) { return x; }\n";
  std::ofstream(dir / "Ext" / "Resources" / "Source" / "cubelib.h") << "double cube(double x);\n";
  std::ofstream(dir / "Ext" / "Resources" / "Source" / "cubelib.c") << R"(#include <stdlib.h>
#include "cubelib.h"

double cube(double x) {
  double* p = malloc(sizeof *p);
  double r;
  *p = x * x * x;
  r = *p;
  free(p);
  return r;
}
)";
}
#ifndef _WIN32
// The model with C externals exports on the ODE path, its C copied in and compiled as C, and runs as its ODE:
// x' = −2x + t³ + x/2, y = 2x, the same RK4 at 10 ms here.
TEST_CASE("a model's external C functions are compiled into the station, which runs as its ODE (#184)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-externals-run-test";
  fs::remove_all(dir);
  write_ext_package(dir);
  std::ofstream(dir / "uses.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "uses-c-1", "type": "uses-c", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["uses-c-1", "y"], "to": ["graph-y", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const mo::AskedToRun asked;  // a person builds the station: the model's C runs
  const fs::path source = dir / "Ext" / "package.mo";
  const auto dry = mo::generate(omc, {.source = source, .model = "Ext.UsesC", .out = dir / "auto", .dry = true});
  CHECK(dry.path == "ode");  // Auto takes it on the ODE path
  CHECK(dry.reason == "ODE: no events; its external functions compiled from their C sources");
  const auto r = mo::generate(omc, {.source = source, .model = "Ext.UsesC", .out = dir / "ode"});
  REQUIRE(r.path == "ode");
  const fs::path ext = dir / "ode" / "domain" / "externals";
  CHECK(fs::is_regular_file(ext / "model_externals.c"));
  CHECK(fs::is_regular_file(ext / "Ext" / "include" / "twice.c.inc"));  // included, not compiled on its own
  CHECK(fs::is_regular_file(ext / "Ext" / "include" / "sub" / "factor.h"));
  CHECK(fs::is_regular_file(ext / "Ext" / "lib" / "cubelib.c"));
  CHECK(fs::is_regular_file(ext / "Ext" / "lib" / "cubelib.h"));
  CHECK(fs::is_regular_file(ext / "ModelicaUtilities.h"));
  CHECK(read_text(ext / "model_externals.c").find("#include \"Ext/include/twice.c.inc\"") != std::string::npos);
  CHECK(read_text(ext / "Ext" / "include" / "twice.c.inc").find("#include \"../../ModelicaUtilities.h\"") !=
        std::string::npos);
  CHECK(read_text(dir / "ode" / "CMakeLists.txt").find("LANGUAGES C CXX") != std::string::npos);
  CHECK(std::any_of(r.notices.begin(), r.notices.end(), [](const std::string& n) {
    return n.find("Ext.cube, Ext.halve, Ext.scaled, Ext.twice") != std::string::npos;
  }));
  const auto y = run_station(dir / "ode", "uses-c", dir / "uses.psf", "graph-y");
  REQUIRE(y.size() > 190);
  const double h = 0.01;
  const auto f = [](double t, double x) { return -1.5 * x + t * t * t; };
  std::map<long, double> ref;
  double x = 1;
  for (long k = 0; k <= 200; ++k) {
    ref[k] = 2 * x;
    const double t = static_cast<double>(k) * h;
    const double k1 = f(t, x), k2 = f(t + h / 2, x + h / 2 * k1), k3 = f(t + h / 2, x + h / 2 * k2),
                 k4 = f(t + h, x + h * k3);
    x += h / 6 * (k1 + 2 * k2 + 2 * k3 + k4);
  }
  double worst = 0, at = 0;
  for (const auto& [t, v] : y)
    if (const auto it = ref.find(std::lround(t * 100)); it != ref.end() && std::abs(v - it->second) > worst)
      worst = std::abs(v - it->second), at = t;
  INFO("the largest difference, " << worst << ", is at t = " << at << " s");
  CHECK(worst < 1e-9);
  // exported again without the externals, nothing of them stays to be compiled into the module
  std::ofstream(dir / "Plain.mo")
      << "model Plain\n  Real x(start = 1, fixed = true);\n  Modelica.Blocks.Interfaces.RealOutput y;\nequation\n  "
         "der(x) = -x;\n  y = x;\nend Plain;\n";
  mo::generate(omc, {.source = dir / "Plain.mo", .model = "Plain", .out = dir / "ode"});
  CHECK(!fs::exists(ext));
  fs::remove_all(dir);
}
#endif

// A function whose library comes as a binary only can't be compiled into a station: --path ode refuses it, naming the
// function and the library; so does Auto, the same path (F4, #184; F6, #186).
TEST_CASE("a binary-only external function is refused on the ODE path, naming it (#184)", "[modelica][omc]") {
  using Catch::Matchers::ContainsSubstring;
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-externals-binary-test";
  fs::remove_all(dir);
  write_ext_package(dir);
  mo::Omc omc(in_tmp());
  const mo::AskedToRun asked;  // a person builds the station: the model's C runs
  const fs::path source = dir / "Ext" / "package.mo";
  const std::string why =
      "it calls the external function Ext.closed: its library closedlib comes as a binary only (no closedlib.c in "
      "modelica://Ext/Resources/Source, modelica://Ext/Resources/C-Sources), and the ODE path compiles an external "
      "function from its C sources";
  CHECK_THROWS_WITH(mo::generate(omc, {.source = source, .model = "Ext.UsesClosed", .out = dir / "ode", .dry = true}),
                    ContainsSubstring("can't be a station yet: " + why));
  CHECK_THROWS_WITH(mo::generate(omc, {.source = source, .model = "Ext.UsesClosed", .out = dir / "auto", .dry = true}),
                    ContainsSubstring("can't be a station yet: " + why));
  // C that includes a file outside the library's include and source folders: refused, naming the function and the file
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = source, .model = "Ext.UsesStray", .out = dir / "ode", .dry = true}),
      ContainsSubstring("can't be a station yet: it calls the external function Ext.stray: its C includes "
                        "\"../../../outside.h\" (") &&
          ContainsSubstring("outside.h), outside Ext's include and source folders"));
  fs::remove_all(dir);
}
#ifndef _WIN32
// The largest difference of `run` from `ref` at the run's samples, and where.
static std::pair<double, double> worst_of(const std::map<double, double>& run,
                                          const std::function<double(double)>& ref) {
  std::pair<double, double> w{0.0, 0.0};
  for (const auto& [t, v] : run)
    if (std::abs(v - ref(t)) > w.first) w = {std::abs(v - ref(t)), t};
  return w;
}

// The MSL's CombiTable1Ds given inline exports on the ODE path under Auto (F4b, #231): its tableID made by the MSL's
// own C (ModelicaStandardTables, its file reading compiled out), and the run reads the table's linear interpolation,
// its two columns, and the extrapolation through the last two points on either side.
TEST_CASE("an MSL CombiTable1Ds given inline runs on the ODE path, matching its interpolation (#231)",
          "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-table1d-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Lookup.mo") << R"(model Lookup "A table read along a ramp"
  Modelica.Blocks.Tables.CombiTable1Ds lin(table = [0, 0, 1; 1, 2, 3; 2, 3, 1], columns = {2, 3});
  Real u(start = -0.5, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y1;
  Modelica.Blocks.Interfaces.RealOutput y2;
equation
  der(u) = 1;
  lin.u = u;
  y1 = lin.y[1];
  y2 = lin.y[2];
end Lookup;
)";
  std::ofstream(dir / "lookup.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "lookup-1", "type": "lookup", "pos": [0, 0], "params": {}},
    {"id": "graph-y1", "type": "graph", "pos": [260, 0], "params": {}},
    {"id": "graph-y2", "type": "graph", "pos": [260, 120], "params": {}}],
  "edges": [{"from": ["lookup-1", "y1"], "to": ["graph-y1", "in"]}, {"from": ["lookup-1", "y2"], "to": ["graph-y2", "in"]}]},
  "run": {"duration": 3.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Lookup.mo", .model = "Lookup", .out = dir / "ode"});
  INFO(r.reason);
  REQUIRE(r.path == "ode");  // Auto takes it on the ODE path
  CHECK(r.reason == "ODE: no events; its external functions compiled from their C sources");
  // the tables' C, whole, built without a file system; nothing of the file libraries
  const fs::path lib = dir / "ode" / "domain" / "externals" / "Modelica" / "lib";
  CHECK(read_text(lib / "ModelicaStandardTables.c").starts_with("/* Articula (articula#231)"));
  CHECK(read_text(lib / "ModelicaStandardTables.c").find("#define NO_FILE_SYSTEM\n") != std::string::npos);
  CHECK(read_text(lib / "ModelicaStandardTablesUsertab.c").find("#define DUMMY_FUNCTION_USERTAB\n") !=
        std::string::npos);
  CHECK(fs::is_regular_file(lib / "ModelicaStandardTables.h"));
  CHECK(!fs::exists(lib / "ModelicaIO.c"));
  CHECK(!fs::exists(lib / "ModelicaMatIO.c"));
  CHECK(!fs::exists(lib / "zlib"));
  CHECK(std::any_of(r.notices.begin(), r.notices.end(), [](const std::string& n) {
    return n.find("Modelica.Blocks.Tables.Internal.getTable1DValueNoDer2") != std::string::npos;
  }));
  run_station(dir / "ode", "lookup", dir / "lookup.psf", "graph-y1");
  const auto y1 = signal_of(dir / "ode", "graph-y1"), y2 = signal_of(dir / "ode", "graph-y2");
  REQUIRE(y1.size() > 290);
  REQUIRE(y2.size() > 290);
  // u = t − 0.5; the table's points (0, 0, 1), (1, 2, 3), (2, 3, 1), and past them the line through the last two
  const auto lin = [](double u, double a0, double a1, double a2) {
    return u < 1 ? a0 + (a1 - a0) * u : a1 + (a2 - a1) * (u - 1);
  };
  const auto [w1, at1] = worst_of(y1, [&](double t) { return lin(t - 0.5, 0, 2, 3); });
  const auto [w2, at2] = worst_of(y2, [&](double t) { return lin(t - 0.5, 1, 3, 1); });
  INFO("the largest differences: " << w1 << " at t = " << at1 << ", " << w2 << " at t = " << at2);
  CHECK(w1 < 1e-9);
  CHECK(w2 < 1e-9);
  CHECK(y1.at(2.5) == Catch::Approx(3.0).margin(1e-9));  // u = 2, the last point
  fs::remove_all(dir);
}

// A CombiTimeTable given inline (F4b, #231): a ramp to 1 at 0.505 s, a jump to 3 there, a ramp down to 0 at 1.255 s,
// then held. Its time events (when {time >= pre(nextTimeEvent), initial()}) end the run's steps at 0.505 and 1.255 s,
// off its 10 ms clock, so x' = y integrates each piece exactly; without them RK4 would step over the jump.
TEST_CASE("an MSL CombiTimeTable runs on the ODE path with its time events (#231)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-timetable-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Profile.mo") << R"(model Profile "A time table, integrated"
  Modelica.Blocks.Sources.CombiTimeTable tab(table = [0, 0; 0.505, 1; 0.505, 3; 1.255, 0],
    extrapolation = Modelica.Blocks.Types.Extrapolation.HoldLastPoint);
  Real x(start = 0, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y;
  Modelica.Blocks.Interfaces.RealOutput area;
equation
  der(x) = tab.y[1];
  y = tab.y[1];
  area = x;
end Profile;
)";
  std::ofstream(dir / "profile.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "profile-1", "type": "profile", "pos": [0, 0], "params": {}},
    {"id": "graph-y", "type": "graph", "pos": [260, 0], "params": {}},
    {"id": "graph-area", "type": "graph", "pos": [260, 120], "params": {}}],
  "edges": [{"from": ["profile-1", "y"], "to": ["graph-y", "in"]}, {"from": ["profile-1", "area"], "to": ["graph-area", "in"]}]},
  "run": {"duration": 2.0, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Profile.mo", .model = "Profile", .out = dir / "ode"});
  INFO(r.reason);
  REQUIRE(r.path == "ode");
  CHECK(r.reason ==
        "ODE: its events on the Model's discrete state; its external functions compiled from their C sources");
  run_station(dir / "ode", "profile", dir / "profile.psf", "graph-y");
  const auto y = signal_of(dir / "ode", "graph-y"), area = signal_of(dir / "ode", "graph-area");
  REQUIRE(y.size() > 190);
  REQUIRE(area.size() > 190);
  const auto table = [](double t) { return t < 0.505 ? t / 0.505 : t < 1.255 ? 3 - 3 * (t - 0.505) / 0.75 : 0.0; };
  const auto integral = [](double t) {
    if (t < 0.505) return t * t / (2 * 0.505);
    const double s = std::min(t, 1.255) - 0.505;
    return 0.2525 + 3 * s - 1.5 * s * s / 0.75;
  };
  const auto [wy, aty] = worst_of(y, table);
  const auto [wx, atx] = worst_of(area, integral);
  INFO("the largest differences: y " << wy << " at t = " << aty << ", its integral " << wx << " at t = " << atx);
  CHECK(wy < 1e-9);
  CHECK(wx < 1e-9);
  CHECK(area.rbegin()->second == Catch::Approx(1.3775).margin(1e-9));
  fs::remove_all(dir);
}

// A failed event leaves a CombiTimeTable as it found it (#258). The table's C keeps the interval its time events
// reached, which nextTimeEvent moves and its values read; the run puts back d when an event fails, and on_event puts
// back the table. Here the table's event at 0.505 s fails once, after its nextTimeEvent has moved the table, and the
// run takes the step again from its start, as Simplicial's run does with d (Model::restore_d): every x and d, bit for
// bit, is the run's that never failed. Without the table put back, the step taken again reads the ramp before 0.505 s
// in the interval after it. The station's C++ and the MSL's C compiled with the host's compilers, against the SDK's
// Model as simplicial#284 has it (kDiscreteSdk).
TEST_CASE("a CombiTimeTable's failed event, taken again, gives the bits of one that never failed (#258)",
          "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  if (std::system("command -v c++ >/dev/null 2>&1 && command -v cc >/dev/null 2>&1") != 0)
    SKIP("no c++ and cc on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-table-retry-test";
  fs::remove_all(dir);
  fs::create_directories(dir / "sdk" / "paperboat");
  std::ofstream(dir / "Profile.mo") << R"(model Profile "A time table, integrated"
  Modelica.Blocks.Sources.CombiTimeTable tab(table = [0, 0; 0.505, 1; 0.505, 3; 1.255, 0],
    extrapolation = Modelica.Blocks.Types.Extrapolation.HoldLastPoint);
  Real x(start = 0, fixed = true);
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = tab.y[1];
  y = tab.y[1];
end Profile;
)";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Profile.mo", .model = "Profile", .out = dir / "ode"});
  REQUIRE(r.path == "ode");
  const fs::path domain = dir / "ode" / "domain";
  const std::string code = read_text(domain / "model.cpp");
  INFO(code);
  const fs::path lib = domain / "externals" / "Modelica" / "lib";
  CHECK(read_text(lib / "ModelicaStandardTables.c").find("void Articula_CombiTimeTable_restoreState(") !=
        std::string::npos);
  // the wrapper of the table's nextTimeEvent, which the driver below makes fail once
  const std::string tail = "(void*, double);  // Modelica.Blocks.Tables.Internal.getNextTimeEvent\n";
  const std::size_t at = code.find(tail);
  REQUIRE(at != std::string::npos);
  const std::size_t from = code.rfind("double ", at) + 7;
  const std::string next = code.substr(from, at - from);
  // its registration as the stub SDK takes it, without the connectors and the icon: its props with their defaults stay,
  // and the stub makes the station with them, as Simplicial does
  std::string model = code;
  for (const std::string part :
       {"  for (const auto& [connector, definition] : about.connectors)\n"
        "    registry.add_connector(about.name, connector, nlohmann::json::parse(definition));\n",
        ",\n                                    .view = {.icon = nlohmann::json::parse(about.icon)}"}) {
    const std::size_t here = model.find(part);
    REQUIRE(here != std::string::npos);
    model.erase(here, part.size());
  }
  std::ofstream(dir / "model.cpp") << model;
  const std::string numbers = numbers_of(with_numbers(
      "",
      nlohmann::json::parse(read_text(dir / "ode" / "model.json")).at("numbers").get<std::map<std::string, double>>()));
  std::ofstream(dir / "sdk" / "paperboat" / "sdk.hpp") << kDiscreteSdk;
  std::ofstream(dir / "run.cpp") << "#include <algorithm>\n#include <cmath>\n#include <cstdio>\n#include <stdexcept>\n"
                                    "#include \"model.hpp\"\nusing State = paperboat::solve::State;\n"
                                    "extern \"C\" double " +
                                        next +
                                        "_real(void*, double);\nstatic bool armed = false;\nextern \"C\" double " +
                                        next + "(void* table, double t) {\n  const double next = " + next +
                                        "_real(table, t);\n" + R"(  if (armed && t > 0) {  // after the table has moved
    armed = false;
    throw std::runtime_error("an event that fails");
  }
  return next;
}
// Run::advance's events, as run_events() has them, with an event that fails taken again: the step from its start,
// with d put back (restore_d). x and d at each target as exact bits.
static void run(bool fail) {
  paperboat::Registry registry;
  model::About about;
)" + numbers + R"(  model::register_model(registry, about);
  auto m = registry.make({});
  armed = fail;
  const double targets[] = {0.25, 0.5, 0.75, 1.0, 1.5, 2.0};
  const double dt = 0.01;
  int failed = 0;
  const auto rk4 = [&](double t, State x, double h) {
    const auto add = [](State a, const State& b, double k) { for (std::size_t i = 0; i < a.size(); ++i) a[i] += k * b[i]; return a; };
    const State k1 = m->derivatives(t, x, {}), k2 = m->derivatives(t + h / 2, add(x, k1, h / 2), {}),
                k3 = m->derivatives(t + h / 2, add(x, k2, h / 2), {}), k4 = m->derivatives(t + h, add(x, k3, h), {});
    for (std::size_t i = 0; i < x.size(); ++i) x[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    return x;
  };
  const auto show = [&](double t) {
    std::printf("x %.15g", t);
    for (const double v : m->x()) std::printf(" %a", v);
    std::printf("\nd %.15g", t);
    for (const double v : m->d()) std::printf(" %a", v);
    std::printf("\n");
  };
  const auto across = [](double a, double b) { return (a < 0 && b >= 0) || (a > 0 && b <= 0); };
  State rest_side;
  show(0.0);
  double t = 0;
  for (const double target : targets) {
    while (t < target - 1e-12) {
      const double h = std::min((std::floor(t / dt + 1e-9) + 1) * dt, target) - t;
      const State x0 = m->x(), d0 = m->d(), rest0 = rest_side;
      State g0 = m->events(t, x0, {});
      if (rest_side.size() != g0.size()) rest_side.assign(g0.size(), 0.0);
      for (std::size_t i = 0; i < g0.size(); ++i)
        if (rest_side[i] != 0 && g0[i] == 0) g0[i] = rest_side[i] * 1e-300;
      const auto crossed = [&](const State& g) { for (std::size_t i = 0; i < g.size(); ++i) if (across(g0[i], g[i])) return true; return false; };
      State x1 = rk4(t, x0, h);
      double step = h;
      rest_side.assign(g0.size(), 0.0);
      if (crossed(m->events(t + h, x1, {}))) {
        double lo = 0, hi = h;
        for (int i = 0; i < 100 && hi - lo > 1e-12 * std::max(1.0, t + h); ++i) { const double mid = (lo + hi) / 2; (crossed(m->events(t + mid, rk4(t, x0, mid), {})) ? hi : lo) = mid; }
        step = hi;
        x1 = rk4(t, x0, hi);
        const State g = m->events(t + hi, x1, {});
        m->set_x(x1);
        try {
          for (std::size_t i = 0; i < g.size(); ++i)
            if (across(g0[i], g[i])) {
              rest_side[i] = g0[i] > 0 ? 1.0 : -1.0;
              State x = m->x();
              m->on_event(i, t + hi, x, {});
              m->set_x(x);
              std::printf("event %zu %.15g\n", i, t + hi);
            }
        } catch (const std::exception& e) {
          std::printf("failed at %.15g: %s\n", t + hi, e.what());
          ++failed;
          m->restore_d(d0);
          m->set_x(x0);
          rest_side = rest0;
          continue;
        }
      } else {
        m->set_x(x1);
      }
      t += step;
    }
    show(target);
  }
  std::printf("failed %d\n", failed);
}
int main() {
  run(false);
  std::printf("--\n");
  run(true);
}
)";
  const std::string q = "'" + dir.string() + "'";
  // the C: the wrappers with nextTimeEvent's renamed, so the driver's stands in for it; the MSL's as the station has it
  std::string objects;
  int n = 0;
  for (const auto& e : fs::recursive_directory_iterator(domain / "externals")) {
    if (e.path().extension() != ".c") continue;
    const std::string o = (dir / ("c" + std::to_string(n++) + ".o")).string();
    const std::string rename = e.path().filename() == "model_externals.c" ? " -D" + next + "=" + next + "_real" : "";
    REQUIRE(std::system(
                ("cc -std=c11 -O1 -c" + rename + " -o '" + o + "' '" + e.path().string() + "' >> " + q + "/cc.log 2>&1")
                    .c_str()) == 0);
    objects += " '" + o + "'";
  }
  REQUIRE(
      std::system(("c++ -std=c++20 -O1 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Werror -I" +
                   q + "/sdk -I'" + domain.string() + "' -o " + q + "/run " + q + "/run.cpp " + q + "/model.cpp" +
                   objects + " -lm >> " + q + "/cc.log 2>&1")
                      .c_str()) == 0);
  REQUIRE(std::system((q + "/run > " + q + "/out.txt").c_str()) == 0);
  const std::string out = read_text(dir / "out.txt");
  INFO(out);
  const std::size_t split = out.find("--\n");
  REQUIRE(split != std::string::npos);
  const auto states = [](const std::string& run) {  // its x and d lines, in order
    std::string kept;
    std::istringstream lines(run);
    for (std::string line; std::getline(lines, line);)
      if (line.starts_with("x ") || line.starts_with("d ")) kept += line + "\n";
    return kept;
  };
  const std::string clean = out.substr(0, split), retried = out.substr(split + 3);
  CHECK(clean.find("failed 0\n") != std::string::npos);
  CHECK(retried.find("failed at 0.505000000000582: an event that fails\n") != std::string::npos);
  CHECK(retried.find("failed 1\n") != std::string::npos);
  CHECK(clean.find("event 0 0.505000000000582\n") != std::string::npos);
  CHECK(states(retried) == states(clean));
  fs::remove_all(dir);
}
#endif

// A table read from a file can't be in a station: its module has no file access. --path ode refuses it with the
// reason; so does Auto, the same path (F4b, #231; F6, #186).
TEST_CASE("an MSL table read from a file is refused on the ODE path, with its reason (#231)", "[modelica][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-table-file-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "OnFile.mo") << R"(model OnFile
  Modelica.Blocks.Tables.CombiTable1Ds tab(tableOnFile = true, tableName = "tab1", fileName = "tab.txt");
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  tab.u = u;
  y = tab.y[1];
end OnFile;
)";
  mo::Omc omc(in_tmp());
  const std::string why =
      "the table tab is read from a file (tableOnFile = true), and a station's module has no file access: give the "
      "table in the model (table = [...], tableOnFile = false)";
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = dir / "OnFile.mo", .model = "OnFile", .out = dir / "ode", .dry = true}),
      Catch::Matchers::ContainsSubstring("can't be a station yet: " + why));
  CHECK_THROWS_WITH(
      mo::generate(omc, {.source = dir / "OnFile.mo", .model = "OnFile", .out = dir / "auto", .dry = true}),
      Catch::Matchers::ContainsSubstring("can't be a station yet: " + why));
  fs::remove_all(dir);
}
#ifndef _WIN32
// The initial problem solved in start() (F2, #182) gives the state omc's own initialisation does: der(x) = 0 with
// y fixed, through a nonlinear torn set (z + w^3 = x, w − z = sin(y)). x is the one root of 1 − 2x − z(x) = 0 (z
// increases with x); the station's output o = z at t = 0 matches it and omc's simulate.
TEST_CASE("a station starts where its initial equations put it (#182)", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-init-run-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  const fs::path file = dir / "Init.mo";
  std::ofstream(file) << R"(model Init
  parameter Real k = 2;
  Real x(start = 0.5);
  Real y(start = 1, fixed = true);
  Real z(start = 1);
  Real w(start = 0.3);
  Modelica.Blocks.Interfaces.RealOutput o;
initial equation
  der(x) = 0;
equation
  der(x) = 1 - k * x - z;
  der(y) = -y + z;
  z + w ^ 3 = x;
  w - z = sin(y);
  o = z;
end Init;
)";
  std::ofstream(dir / "init.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "init-1", "type": "init", "pos": [0, 0], "params": {}},
    {"id": "graph-o", "type": "graph", "pos": [260, 0], "params": {}}],
  "edges": [{"from": ["init-1", "o"], "to": ["graph-o", "in"]}]},
  "run": {"duration": 0.1, "dt": 0.01, "solver": "rk4"}})";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = file, .model = "Init", .out = dir / "init"});
  REQUIRE(r.path == "ode");
  const auto o = run_station(dir / "init", "init", dir / "init.psf", "graph-o");
  REQUIRE(o.contains(0.0));
  const auto bisect = [](const auto& f, double lo, double hi) {  // f(lo) > 0 > f(hi)
    for (int i = 0; i < 200; ++i) (f(0.5 * (lo + hi)) > 0 ? lo : hi) = 0.5 * (lo + hi);
    return 0.5 * (lo + hi);
  };
  const auto z_of = [&](double x) {
    return bisect(
        [&](double z) {
          const double w = z + std::sin(1.0);
          return x - z - w * w * w;
        },
        -20, 20);
  };
  const double x0 = bisect([&](double x) { return 1 - 2 * x - z_of(x); }, -20, 20);
  INFO("x(0) = " << x0 << ", z(0) = " << z_of(x0) << ", the station's o(0) = " << o.at(0.0));
  CHECK(std::abs(o.at(0.0) - z_of(x0)) < 1e-9);
  // omc's own initialisation
  const mo::Session session{[](const std::string&) {}, file};
  REQUIRE(op(omc, {{"id", 1}, {"op", "open"}, {"file", file.string()}}, session)["ok"] == true);
  const json sim = op(omc, {{"id", 2}, {"op", "simulate"}, {"model", "Init"}, {"stop", 0.1}, {"vars", {"o"}}}, session);
  INFO(sim.dump());
  REQUIRE(sim["ok"] == true);
  CHECK(std::abs(sim["result"]["series"]["o"].front().get<double>() - o.at(0.0)) < 1e-6);
  fs::remove_all(dir);
}
#endif

// The station ABI (simplicial#256, W2) reads a Model's g, feedthrough, states and a linear one's matrices from
// the SDK's overrides: the generated class gives them, and never packs a module built from older sources.
TEST_CASE("the generated Model gives g, its feedthrough, its states and a linear station's matrices",
          "[articula][omc]") {
  if (!have_omc()) SKIP("omc not installed");
  const fs::path dir = fs::temp_directory_path() / "articula-model-overrides-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Leak.mo") << R"(model Leak
  parameter Real k = 2;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y(unit = "m");
  Modelica.Blocks.Interfaces.RealOutput z;
  Real h(start = 1, fixed = true, unit = "m");
  Real q(start = 0, fixed = true, unit = "m3");
equation
  der(h) = u - k * h;
  der(q) = k * h;
  y = h;
  z = 3 * u + h;
end Leak;
)";
  std::ofstream(dir / "Still.mo") << R"(model Still
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real h(start = 1, fixed = true);
equation
  der(h) = u - h;
  y = 2 * h;
end Still;
)";
  // A linear station's class, as transfer_export writes it: x the states, its matrices given beside it.
  std::ofstream(dir / "TwoLinear.mo") << R"(model TwoLinear
  parameter Real A[2, 2] = [-1, 2; 0, -3];
  parameter Real B[2, 1] = [0; 4];
  parameter Real C[1, 2] = [5, 0];
  parameter Real D[1, 1] = [6];
  Real x[2](each start = 0, each fixed = true);
  Modelica.Blocks.Interfaces.RealInput f;
  Modelica.Blocks.Interfaces.RealOutput s;
equation
  der(x) = A * x + B * {f};
  {s} = C * x + D * {f};
end TwoLinear;
)";
  fs::create_directories(dir / "leak-cpp" / "build-wasm");
  std::ofstream(dir / "leak-cpp" / "build-wasm" / "station.wasm") << "a module built from older sources";
  mo::Omc omc(in_tmp());
  const auto r = mo::generate(omc, {.source = dir / "Leak.mo", .model = "Leak", .out = dir / "leak-cpp"});
  REQUIRE(r.path == "ode");
  CHECK_FALSE(fs::exists(dir / "leak-cpp" / "build-wasm"));  // pack would take it as this station's module
  const std::string leak = read_text(dir / "leak-cpp" / "domain" / "model.cpp");
  INFO(leak);
  CHECK(leak.find("void outputs_into(double t, Span x, Span u, std::span<double> y) const override") !=
        std::string::npos);
  CHECK(leak.find("bool feedthrough() const override { return true; }") != std::string::npos);  // z reads u
  // the states in x()'s order (omc's), each with its name and unit
  CHECK(leak.find(R"({.id = "h", .unit = "m"})") != std::string::npos);
  CHECK(leak.find(R"({.id = "q", .unit = "m3"})") != std::string::npos);
  CHECK(leak.find("linear()") == std::string::npos);
  CHECK(leak.find("mutable") == std::string::npos);  // no time or inputs cached for read()

  mo::generate(omc, {.source = dir / "Still.mo", .model = "Still", .out = dir / "still-cpp"});
  CHECK(read_text(dir / "still-cpp" / "domain" / "model.cpp")
            .find("bool feedthrough() const override { return false; }") != std::string::npos);

  const auto lin = mo::generate(omc, {.source = dir / "TwoLinear.mo",
                                      .model = "TwoLinear",
                                      .out = dir / "two-cpp",
                                      .linear = mo::LinearSpec{.states = {"tank.h", "tank.q"},
                                                               .inputs = {"f"},
                                                               .outputs = {"s"},
                                                               .A = {{-1, 2}, {0, -3}},
                                                               .B = {{0}, {4}},
                                                               .C = {{5, 0}},
                                                               .D = {{6}}}});
  REQUIRE(lin.path == "ode");
  const std::string two = read_text(dir / "two-cpp" / "domain" / "model.cpp");
  INFO(two);
  CHECK(two.find("std::optional<paperboat::toolkit::LinearModel> linear() const override") != std::string::npos);
  CHECK(two.find(R"(.inputs = {"f"}, .outputs = {"s"}, .states = 2)") != std::string::npos);
  // the matrices over the states in x()'s order: as given, or swapped when omc orders x[2] first
  // from the props, so a changed A[1,1] changes linear() as it changes f and g
  if (two.find(R"({.id = "tank.h", .unit = ""}, {.id = "tank.q", .unit = ""})") != std::string::npos)
    CHECK(two.find(".A = {p_.A_1_1, p_.A_1_2, p_.A_2_1, p_.A_2_2}, .B = {p_.B_1_1, p_.B_2_1}, .C = {p_.C_1_1, "
                   "p_.C_1_2}, .D = {p_.D_1_1}") != std::string::npos);
  else {
    CHECK(two.find(R"({.id = "tank.q", .unit = ""}, {.id = "tank.h", .unit = ""})") != std::string::npos);
    CHECK(two.find(".A = {p_.A_2_2, p_.A_2_1, p_.A_1_2, p_.A_1_1}, .B = {p_.B_2_1, p_.B_1_1}, .C = {p_.C_1_2, "
                   "p_.C_1_1}, .D = {p_.D_1_1}") != std::string::npos);
  }
  CHECK(two.find("bool feedthrough() const override { return p_.D_1_1 != 0.0; }") !=
        std::string::npos);  // from D, not g's text

  // an input named after a C++ keyword: its field is switch_, and g still reads it
  std::ofstream(dir / "Kw.mo") << R"(model Kw
  Modelica.Blocks.Interfaces.RealInput switch;
  Modelica.Blocks.Interfaces.RealOutput y;
  Real h(start = 1, fixed = true);
equation
  der(h) = -h;
  y = h + 2 * switch;
end Kw;
)";
  mo::generate(omc, {.source = dir / "Kw.mo", .model = "Kw", .out = dir / "kw-cpp"});
  const std::string kw = read_text(dir / "kw-cpp" / "domain" / "model.cpp");
  INFO(kw);
  CHECK(kw.find("v.switch_") != std::string::npos);
  CHECK(kw.find("bool feedthrough() const override { return true; }") != std::string::npos);

  // a torn set whose b reads the input, and an output that reads one of its unknowns: feedthrough (#201's review)
  std::ofstream(dir / "TornIn.mo") << R"(model TornIn
  Real x(start = -2, fixed = true);
  Real a, c, e;
  Modelica.Blocks.Interfaces.RealInput u;
  Modelica.Blocks.Interfaces.RealOutput y;
equation
  der(x) = 1;
  c - 2 * e = x * a;
  a + c = e;
  a + c + e = u;
  y = a;
end TornIn;
)";
  mo::generate(omc, {.source = dir / "TornIn.mo", .model = "TornIn", .out = dir / "tornin-cpp"});
  const std::string tin = read_text(dir / "tornin-cpp" / "domain" / "model.cpp");
  INFO(tin);
  CHECK(tin.find("solve_torn(") != std::string::npos);
  CHECK(tin.find("bool feedthrough() const override { return true; }") != std::string::npos);
  fs::remove_all(dir);
}

// The camera is worked out in main() from the shapes at the start. A model that fails there has none, and its station
// still opens, so that the value it fails at can be changed (#836's review).
TEST_CASE("a station whose model fails at its start values opens, without a camera", "[modelica][omc][station]") {
  if (!have_omc()) SKIP("omc not installed");
  if (!std::getenv("Paperboat_DIR") ||
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") != 0)
    SKIP("set Paperboat_DIR to Simplicial's SDK (<simplicial>/lib/cmake/Paperboat), with cmake and ninja on PATH");
  const fs::path dir = fs::temp_directory_path() / "articula-light-rig-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Light.mo") << R"(model Light
  inner Modelica.Mechanics.MultiBody.World world;
  parameter Real m = 1;
  Modelica.Mechanics.MultiBody.Joints.Revolute rev(phi(fixed = true, start = 0.5), w(fixed = true));
  Modelica.Mechanics.MultiBody.Parts.Body b(m = m, r_CM = {0.5, 0, 0});
  output Real angle = rev.phi;
equation
  assert(m > 2, "the body is too light");
  connect(world.frame_b, rev.frame_a);
  connect(rev.frame_b, b.frame_a);
end Light;
)";
  mo::Omc omc(in_tmp());
  mo::generate(omc, {.source = dir / "Light.mo", .model = "Light", .out = dir / "built"});
  const std::string q = "'" + (dir / "built").string() + "'";
  REQUIRE(std::system(("cmake -S " + q + " -B " + q + "/build -G Ninja >" + q + "/cmake.log 2>&1 && cmake --build " +
                       q + "/build -j2 >>" + q + "/cmake.log 2>&1")
                          .c_str()) == 0);
  CHECK(std::system((q + "/build/paperboat-light --catalog >" + q + "/catalog.log 2>&1").c_str()) == 0);
  CHECK(std::system((q + "/build/paperboat-light --run --duration 0.1 >" + q + "/run.jsonl 2>&1").c_str()) != 0);
  const std::string said = read_text(dir / "built" / "run.jsonl");
  CHECK(said.find("the body is too light") != std::string::npos);
  CHECK(said.find("\"view\":") == std::string::npos);
  fs::remove_all(dir);
}

#ifndef _WIN32
// A board with 5 V, 10-bit pins, and a rig on it: D9's voltage through an amplifier to a motor, whose speed is the
// model's own output, and A0 between two equal resistors from the board's supply.
constexpr std::string_view kRigBoard = R"(name = "Uno"
volts = 5
bits = 10
amps = 0.02

[pins]
digital = ["D2", "D3", "D9", "D10"]
analog = ["A0"]
pwm = ["D9", "D10"]
)";

// A board whose PWM pins switch 100 times a second.
constexpr std::string_view kSwitchingBoard = R"(name = "Chopper"
volts = 5
bits = 10
amps = 0.02
pwm_hz = { D3 = 100, D9 = 100 }

[pins]
digital = ["D3", "D4", "D9"]
pwm = ["D3", "D9"]
)";

// `Ideal` is the same motor on an ideal source.
constexpr std::string_view kRigs = R"(package Rigs
  model Motor
    Modelica.Electrical.Analog.Interfaces.PositivePin p;
    Modelica.Electrical.Analog.Interfaces.NegativePin n;
    Modelica.Mechanics.Rotational.Interfaces.Flange_b flange;
    Modelica.Electrical.Analog.Basic.Resistor winding(R = 13.33);
    Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = 0.629);
    Modelica.Mechanics.Rotational.Components.Inertia rotor(J = 0.0011, phi(start = 0, fixed = true),
                                                          w(start = 0, fixed = true));
    Modelica.Mechanics.Rotational.Components.Damper friction(d = 0.0021);
    Modelica.Mechanics.Rotational.Components.Fixed housing;
  equation
    connect(p, winding.p);
    connect(winding.n, emf.p);
    connect(emf.n, n);
    connect(emf.flange, rotor.flange_a);
    connect(rotor.flange_b, flange);
    connect(friction.flange_a, rotor.flange_b);
    connect(friction.flange_b, housing.flange);
  end Motor;

  model Supply "12 V x the share of 5 V on its input, to the motor, with the speed it then turns at"
    Modelica.Electrical.Analog.Interfaces.PositivePin in_;
    Modelica.Blocks.Interfaces.RealOutput speed;
    Modelica.Electrical.Analog.Sensors.PotentialSensor sense;
    Modelica.Blocks.Math.Gain times(k = 12.0/5);
    Modelica.Electrical.Analog.Sources.SignalVoltage source;
    Motor motor;
    Modelica.Mechanics.Rotational.Sensors.SpeedSensor turning;
    Modelica.Electrical.Analog.Basic.Ground ground;
  equation
    connect(in_, sense.p);
    connect(sense.phi, times.u);
    connect(times.y, source.v);
    connect(source.p, motor.p);
    connect(motor.n, source.n);
    connect(source.n, ground.p);
    connect(motor.flange, turning.flange);
    connect(turning.w, speed);
  end Supply;

  model Wiring
    PaperboatHardware.Uno board;
    Supply supply;
    Modelica.Blocks.Interfaces.RealOutput speed;
    Modelica.Electrical.Analog.Basic.Resistor upper(R = 1000), lower(R = 1000);
    Modelica.Electrical.Analog.Basic.Ground ground;
  equation
    connect(supply.speed, speed);
    connect(board.GND, ground.p);
    connect(board.V5, upper.p);
    connect(upper.n, board.A0);
    connect(board.A0, lower.p);
    connect(lower.n, board.GND);
  end Wiring;

  model Bench
    extends Wiring;
  equation
    connect(board.D9, supply.in_);
  end Bench;

  model Moved "the wire on another pin"
    extends Wiring;
  equation
    connect(board.D10, supply.in_);
  end Moved;

  model Button "from D9 to ground, pressed from 1 s on, and D10 read back at A0"
    PaperboatHardware.Uno board(pinD9(kind = PaperboatHardware.Kind.pullup_in));
    Modelica.Electrical.Analog.Ideal.IdealClosingSwitch press(Goff = 1e-9);
    Modelica.Blocks.Sources.BooleanStep finger(startTime = 1);
    Modelica.Electrical.Analog.Basic.Resistor link(R = 1000);
    Modelica.Electrical.Analog.Basic.Ground ground;
  equation
    connect(board.D9, press.p);
    connect(press.n, board.GND);
    connect(board.D10, link.p);
    connect(link.n, board.A0);
    connect(finger.y, press.control);
    connect(board.GND, ground.p);
  end Button;

  model Lamp "D9 switches a load, and D4 reads it back"
    PaperboatHardware.Chopper board;
    Modelica.Electrical.Analog.Basic.Resistor load(R = 1000);
    Modelica.Electrical.Analog.Basic.Ground ground;
  equation
    connect(board.D9, load.p);
    connect(board.D4, load.p);
    connect(load.n, board.GND);
    connect(board.GND, ground.p);
  end Lamp;

  model Steady "D9 on or off, as a digital output"
    extends Lamp(board(pinD9(kind = PaperboatHardware.Kind.digital_out)));
  end Steady;

  model Ideal
    Modelica.Blocks.Interfaces.RealInput D9;
    Modelica.Blocks.Interfaces.RealOutput speed;
    Modelica.Electrical.Analog.Sources.SignalVoltage source;
    Motor motor;
    Modelica.Mechanics.Rotational.Sensors.SpeedSensor turning;
    Modelica.Electrical.Analog.Basic.Ground ground;
  equation
    source.v = 12*noEvent(max(0.0, min(1.0, D9)));
    connect(source.p, motor.p);
    connect(motor.n, source.n);
    connect(source.n, ground.p);
    connect(motor.flange, turning.flange);
    connect(turning.w, speed);
  end Ideal;

  model Two
    extends Bench;
    PaperboatHardware.Uno second;
  end Two;

  model Taken "a component of the name that a pin's port takes"
    extends Bench;
    Modelica.Blocks.Sources.Constant D9(k = 1);
  end Taken;
end Rigs;
)";

// What a station's own code gives at `at` seconds with these inputs, by port, run with the tests' stand-in for the SDK.
static std::map<std::string, double> port_values(const fs::path& out, const std::string& inputs, double at = 2.0) {
  std::string code = read_text(out / "domain" / "model.cpp");
  for (const char* line :
       {"  for (const auto& [connector, definition] : about.connectors)", "  registry.add_connector("})
    for (std::size_t at; (at = code.find(line)) != std::string::npos;) code.erase(at, code.find('\n', at) + 1 - at);
  if (const auto at = code.find(",\n                                    .view = "); at != std::string::npos)
    code.erase(at, code.find("},\n       .description", at) - at);
  const auto numbers = nlohmann::json::parse(read_text(out / "model.json")).at("numbers");
  const auto run = run_events(out.filename().string(), with_numbers(code, numbers.get<std::map<std::string, double>>()),
                              "", {at}, 1e-3, inputs);
  if (!run) SKIP("no c++ on PATH");
  return run->y.at(at);
}

TEST_CASE("a rig's station has a port at each wired pin, and turns the motor as an ideal source does",
          "[modelica][omc][station][rig]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  { mo::Omc(in_tmp()).call("getVersion()"); }  // paperboatd runs, with its own folder
  const Toolkit rover("rig-station", {{"uno", std::string(kRigBoard)}, {"chopper", std::string(kSwitchingBoard)}});
  const SetEnv home("PAPERBOAT_HOME", rover.home.string());
  const fs::path dir = fs::temp_directory_path() / "articula-rig-station-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Rigs.mo") << kRigs;
  std::ofstream(dir / "Lost.mo") << "model Lost\n  PaperboatHardware.MegaBig board;\nend Lost;\n";
  mo::Omc omc(in_tmp());
  const auto exported = [&](const std::string& model, const std::string& out) {
    return mo::generate(omc, {.source = dir / "Rigs.mo", .model = "Rigs." + model, .out = dir / out});
  };
  exported("Bench", "bench");
  exported("Moved", "moved");
  exported("Ideal", "ideal");
  exported("Button", "button");
  exported("Lamp", "lamp");

  const std::string bench = read_text(dir / "bench" / "descriptor.toml");
  CHECK(bench.find(R"(import = ["signal", "math", "board", "pins"])") != std::string::npos);
  // a wired pin is one port, the way it goes: nothing is wired into D9 for the flow, A0 and the model's speed are read
  for (const char* edge : {R"(from = ["bench-1", "A0"])", R"(from = ["bench-1", "speed"])"})
    CHECK(bench.find(edge) != std::string::npos);
  for (const char* none : {"constant", "\"step\"", R"("D9")", R"("D3")", R"("D10")", R"("V5")"})
    CHECK(bench.find(none) == std::string::npos);
  const std::string code = read_text(dir / "bench" / "domain" / "model.cpp");
  CHECK(code.find(R"(pin_port(paperboat::PortDef{"D9", "signal", ""}, "pwm_out"))") != std::string::npos);
  CHECK(code.find(R"(pin_port(paperboat::PortDef{"A0", "signal", ""}, "analog_in"))") != std::string::npos);
  CHECK(read_text(dir / "moved" / "domain" / "model.cpp").find(R"({"D10", "signal", ""}, "pwm_out"))") !=
        std::string::npos);
  CHECK(read_text(dir / "bench" / "station.toml").find("engine = \">=0.19\"") != std::string::npos);
  CHECK(read_text(dir / "bench" / "CMakeLists.txt").find("Paperboat_VERSION VERSION_LESS 0.19") != std::string::npos);
  // the block: the pins with their names, hollow, and what is no pin below a line
  const auto icon = nlohmann::json::parse(read_text(dir / "bench" / "model.json")).at("icon");
  INFO(icon.dump());
  CHECK(icon.at("names") == true);
  CHECK(icon.at("h") == 2);
  std::vector<std::string> ports;
  for (const auto& port : icon.at("ports"))
    ports.push_back(port.at("id").get<std::string>() + " " + port.at("side").get<std::string>() + " " +
                    std::to_string(port.at("at").get<int>()) + " " + port.value("variant", ""));
  CHECK(ports == std::vector<std::string>{"D9 left 40 hollow", "A0 right 40 hollow", "speed right 90 "});
  CHECK(icon.at("g").back().at("p") == nlohmann::json{{0, 85}, {100, 85}});
  const std::string ideal = read_text(dir / "ideal" / "descriptor.toml");
  CHECK(ideal.find("\"pins\"") == std::string::npos);
  CHECK(ideal.find("constant") == std::string::npos);
  CHECK(ideal.find("step-D9") != std::string::npos);  // without a board, a Step on each input
  CHECK(read_text(dir / "ideal" / "station.toml").find("engine = \">=0.1\"") != std::string::npos);
  // a kept starter's wire out of a pin that the board now drives is said
  const std::string kept = read_text(dir / "moved" / "descriptor.toml");
  std::ofstream(dir / "moved" / "descriptor.toml")
      << kept << "# { from = [\"moved-1\", \"D10\"], to = [\"graph-speed\", \"in\"] },\n";
  const auto again = exported("Moved", "moved");
  CHECK_THAT(Catch::Detail::stringify(again.notices),
             Catch::Matchers::ContainsSubstring("wires D10, which the model no longer has that way"));

  CHECK_THROWS_WITH(exported("Two", "two"), Catch::Matchers::ContainsSubstring("two boards, board and second"));
  CHECK_THROWS_WITH(
      exported("Taken", "taken"),
      Catch::Matchers::ContainsSubstring("the model has D9 already, and a station names a port after pin D9"));
  CHECK_THROWS_WITH(mo::generate(omc, {.source = dir / "Lost.mo", .model = "Lost", .out = dir / "lost"}),
                    Catch::Matchers::ContainsSubstring("A board comes with its toolkit"));

  const auto on = port_values(dir / "bench", R"({"D9", 0.6})");
  const auto source = port_values(dir / "ideal", R"({"D9", 0.6})");
  CHECK(on.at("speed") == Catch::Approx(source.at("speed")).epsilon(1e-9));
  CHECK(on.at("speed") > 10);
  CHECK(on.at("A0") == Catch::Approx(511.0 / 1023));
  CHECK(port_values(dir / "bench", R"({"D9", 0.0})").at("speed") == 0.0);
  // with its pull-up a pin gives the level on it, high until the button is pressed
  const auto before = port_values(dir / "button", R"({"D10", 1.0})", 0.5);
  CHECK(before.at("D9") == 1.0);
  CHECK(before.at("A0") == 1.0);
  CHECK(port_values(dir / "button", R"({"D10", 0.0})", 2.0).at("D9") == 0.0);
  CHECK(port_values(dir / "button", R"({"D10", 0.0})", 2.0).at("A0") == 0.0);
  // a switching pin: 2.5 ms on in each 10 ms for a quarter
  CHECK(port_values(dir / "lamp", R"({"D9", 0.25})", 2.002).at("D4") == 1.0);
  CHECK(port_values(dir / "lamp", R"({"D9", 0.25})", 2.006).at("D4") == 0.0);
  CHECK(port_values(dir / "lamp", R"({"D9", 1.0})", 2.006).at("D4") == 1.0);
  // only a PWM output keeps a period: not a pin that nothing is wired to, nor one that is only on or off
  CHECK_THAT(mo::rig_of(omc, "Rigs.Lamp").modifiers,
             Catch::Matchers::ContainsSubstring("pinD3(hz = 0)") && !Catch::Matchers::ContainsSubstring("pinD9(hz"));
  CHECK_THAT(mo::rig_of(omc, "Rigs.Steady").modifiers,
             Catch::Matchers::ContainsSubstring("then 1.0 else 0.0), hz = 0)"));
  // with states, a pin is read from the step before, as on a board: a controller's loop through the rig is no algebraic
  // loop. Without them, a button's level follows its pin in the step
  CHECK(read_text(dir / "bench" / "domain" / "model.cpp").find("feedthrough() const override { return false; }") !=
        std::string::npos);
  CHECK(read_text(dir / "button" / "domain" / "model.cpp").find("feedthrough() const override { return true; }") !=
        std::string::npos);
  if (std::getenv("Paperboat_DIR") &&
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") == 0) {
    // wired straight to the pin and the model's speed
    std::ofstream(dir / "loop.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "bench-1", "type": "bench", "pos": [0, 0], "params": {}},
    {"id": "want", "type": "constant", "pos": [0, 100], "params": {"value": 5}},
    {"id": "error", "type": "sum", "pos": [100, 100], "params": {"signs": "+-"}},
    {"id": "pid", "type": "pid", "pos": [200, 100], "params": {"kp": 0.03, "ki": 0.5, "u_min": 0, "u_max": 1}},
    {"id": "graph-speed", "type": "graph", "pos": [400, 200], "params": {}}],
  "edges": [{"from": ["want", "y"], "to": ["error", "a"]}, {"from": ["bench-1", "speed"], "to": ["error", "b"]},
    {"from": ["error", "y"], "to": ["pid", "e"]}, {"from": ["pid", "u"], "to": ["bench-1", "D9"]},
    {"from": ["bench-1", "speed"], "to": ["graph-speed", "in"]}]},
  "run": {"duration": 3.0, "dt": 0.01, "solver": "rk4"}})";
    // an SDK before 0.19.0 builds it too once its CMakeLists.txt doesn't ask for that one, with ports that say no pin
    std::string lists = read_text(dir / "bench" / "CMakeLists.txt");
    const auto from = lists.find("  if(Paperboat_VERSION AND"), to = lists.find("  endif()\n", from);
    REQUIRE(from != std::string::npos);
    std::ofstream(dir / "bench" / "CMakeLists.txt") << lists.erase(from, to + 10 - from);
    const auto y = run_station(dir / "bench", "bench", dir / "loop.psf", "graph-speed");
    REQUIRE_FALSE(y.empty());
    CHECK(y.rbegin()->second == Catch::Approx(5).margin(0.1));
  }
  fs::remove_all(dir);
}

// #1033: a rig's pin driven directly by one of the model's own inputs (not a board pin) reads that input on the first
// step when the SDK supports Model::feedthrough_from(), while board pins stay sampled (no algebraic loop).
TEST_CASE("a rig's station reads a model input directly on its first step without waiting on board pins (#1033)",
          "[modelica][omc][station][rig]") {
  if (!have_omc()) SKIP("omc not installed");
  add_msl();
  { mo::Omc(in_tmp()).call("getVersion()"); }  // paperboatd runs, with its own folder
  const Toolkit rover("rig-station-1033", {{"uno", std::string(kRigBoard)}});
  const SetEnv home("PAPERBOAT_HOME", rover.home.string());
  const fs::path dir = fs::temp_directory_path() / "articula-rig-1033-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  std::ofstream(dir / "Pot.mo") << std::string(kRigs).replace(
      std::string(kRigs).find("end Rigs;"), 9,
      R"(  model Pot "a potentiometer on A0 turned by the model input angle, beside a motor on D9"
    PaperboatHardware.Uno board;
    Supply supply;
    Modelica.Blocks.Interfaces.RealInput angle;
    Modelica.Blocks.Interfaces.RealOutput speed;
    Modelica.Electrical.Analog.Sources.SignalVoltage pot;
    Modelica.Electrical.Analog.Basic.Ground ground;
  equation
    connect(board.D9, supply.in_);
    connect(supply.speed, speed);
    pot.v = 5.0 * noEvent(max(0.0, min(1.0, angle / 360.0)));
    connect(pot.p, board.A0);
    connect(pot.n, board.GND);
    connect(board.GND, ground.p);
  end Pot;
end Rigs;
)");
  mo::Omc omc(in_tmp());
  mo::generate(omc, {.source = dir / "Pot.mo", .model = "Rigs.Pot", .out = dir / "pot"});
  // articula#1062: with a board, the first flow wires no input, and keeps the graphs on the outputs
  const std::string flow = read_text(dir / "pot" / "descriptor.toml");
  CHECK(flow.find("step") == std::string::npos);
  CHECK(flow.find("\"angle\"]") == std::string::npos);
  CHECK(flow.find("graph-speed") != std::string::npos);
  const std::string code = read_text(dir / "pot" / "domain" / "model.cpp");
  CHECK(code.find("feedthrough() const override { return false; }") != std::string::npos);
  CHECK(code.find("#ifdef PAPERBOAT_MODEL_FEEDTHROUGH_FROM") != std::string::npos);
  const auto model_json = nlohmann::json::parse(read_text(dir / "pot" / "model.json"));
  const auto numbers = model_json.at("numbers").get<std::map<std::string, double>>();
  const auto inputs_meta = code.find(".inputs = {");
  REQUIRE(inputs_meta != std::string::npos);
  const std::string inputs_line = code.substr(inputs_meta, code.find("},", inputs_meta) - inputs_meta);
  const bool angle_first = inputs_line.find("\"angle\"") < inputs_line.find("\"D9\"");
  const std::size_t angle_idx = angle_first ? 0 : 1, d9_idx = angle_first ? 1 : 0;
  const auto outputs_meta = code.find(".outputs = {");
  REQUIRE(outputs_meta != std::string::npos);
  const std::string outputs_line = code.substr(outputs_meta, code.find("},", outputs_meta) - outputs_meta);
  const std::size_t a0_idx = outputs_line.find("\"A0\"") < outputs_line.find("\"speed\"") ? 0 : 1;
  CHECK(code.find("bool feedthrough_from(std::size_t index) const override { return index == " +
                  std::to_string(angle_idx) + "; }") != std::string::npos);
#ifndef _WIN32
  if (std::system("command -v c++ >/dev/null 2>&1") != 0) SKIP("no c++ on PATH");
  // Compile once without PAPERBOAT_MODEL_FEEDTHROUGH_FROM (older SDKs), once with it (new SDK).
  const fs::path cc_dir = dir / "cc";
  fs::create_directories(cc_dir);
  constexpr std::string_view kFtLine = "virtual bool feedthrough() const { return false; }";
  std::string sdk(kDiscreteSdk);
  const auto ft_at = sdk.find(kFtLine);
  REQUIRE(ft_at != std::string::npos);
  sdk.replace(ft_at, kFtLine.size(),
              "virtual bool feedthrough() const { return false; }\n"
              "#ifdef PAPERBOAT_MODEL_FEEDTHROUGH_FROM\n"
              "  virtual bool feedthrough_from(std::size_t) const { return feedthrough(); }\n"
              "#endif");
  std::ofstream(cc_dir / "paperboat_sdk.hpp") << sdk;
  std::ofstream(cc_dir / "model.hpp") << kAboutHeader;
  std::string stripped = code;
  for (const char* line :
       {"  for (const auto& [connector, definition] : about.connectors)", "  registry.add_connector("})
    for (std::size_t at; (at = stripped.find(line)) != std::string::npos;)
      stripped.erase(at, stripped.find('\n', at) + 1 - at);
  if (const auto at = stripped.find(",\n                                    .view = "); at != std::string::npos)
    stripped.erase(at, stripped.find("},\n       .description", at) - at);
  std::ofstream(cc_dir / "model.cpp") << stripped;
  std::ofstream(cc_dir / "run.cpp")
      << "#include <cstdio>\n#include <map>\n#include <string>\n#include \"model.hpp\"\nint main() {\n"
         "  paperboat::Registry registry;\n  model::About about;\n  about.name = \"pot\";\n"
      << numbers_of(with_numbers({}, numbers))
      << "  model::register_model(registry, about);\n  auto m = registry.make({});\n"
         "#ifdef PAPERBOAT_MODEL_FEEDTHROUGH_FROM\n"
         "  auto* nm = dynamic_cast<paperboat::NumericModel*>(m.get());\n"
         "  std::printf(\"ft %d %d\\n\", nm->feedthrough_from("
      << d9_idx << ") ? 1 : 0, nm->feedthrough_from(" << angle_idx
      << ") ? 1 : 0);\n"
         "  double u[2] = {}; u["
      << angle_idx << "] = 189.0; u[" << d9_idx
      << "] = 0.8;\n"
         "  double y[2] = {};\n"
         "  nm->outputs_into(0.0, nm->x(), u, y);\n"
         "  std::printf(\"a0 %.12g\\n\", y["
      << a0_idx
      << "]);\n"
         "#else\n"
         "  std::printf(\"ok\\n\");\n"
         "#endif\n}\n";
  const std::string q = "'" + cc_dir.string() + "'";
  const std::string flags =
      "c++ -std=c++20 -O1 -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Werror -I" + q + " ";
  fs::create_directories(cc_dir / "paperboat");
  std::ofstream(cc_dir / "paperboat" / "sdk.hpp") << "#include \"../paperboat_sdk.hpp\"\n";
  REQUIRE(std::system(
              (flags + "-o " + q + "/old " + q + "/run.cpp " + q + "/model.cpp > " + q + "/old.log 2>&1").c_str()) ==
          0);
  REQUIRE(std::system((flags + "-DPAPERBOAT_MODEL_FEEDTHROUGH_FROM=1 -o " + q + "/new " + q + "/run.cpp " + q +
                       "/model.cpp > " + q + "/new.log 2>&1")
                          .c_str()) == 0);
  REQUIRE(std::system((q + "/new > " + q + "/new.txt").c_str()) == 0);
  std::ifstream out(cc_dir / "new.txt");
  std::string tag;
  int ft_d9 = -1, ft_angle = -1;
  double a0 = 0.0;
  out >> tag >> ft_d9 >> ft_angle >> tag >> a0;
  CHECK(ft_d9 == 0);
  CHECK(ft_angle == 1);
  CHECK(a0 == Catch::Approx(189.0 / 360.0).margin(0.002));
#endif
  if (std::getenv("Paperboat_DIR") &&
      std::system("command -v cmake >/dev/null 2>&1 && command -v ninja >/dev/null 2>&1") == 0) {
    std::ofstream(dir / "pot.psf") << R"({"paperboat": 1, "flow": {"flow": "signal", "nodes": [
    {"id": "pot-1", "type": "pot", "pos": [0, 0], "params": {}},
    {"id": "angle", "type": "constant", "pos": [0, 100], "params": {"value": 189}},
    {"id": "drive", "type": "gain", "pos": [200, 100], "params": {"k": 0.5}},
    {"id": "graph-a0", "type": "graph", "pos": [400, 200], "params": {}}],
  "edges": [{"from": ["angle", "y"], "to": ["pot-1", "angle"]},
    {"from": ["pot-1", "A0"], "to": ["drive", "u"]},
    {"from": ["drive", "y"], "to": ["pot-1", "D9"]},
    {"from": ["pot-1", "A0"], "to": ["graph-a0", "in"]}]},
  "run": {"duration": 0.05, "dt": 0.01, "solver": "rk4"}})";
    const auto y = run_station(dir / "pot", "pot", dir / "pot.psf", "graph-a0");
    REQUIRE_FALSE(y.empty());
    CHECK(y.begin()->first == 0.0);
    CHECK(y.begin()->second == Catch::Approx(189.0 / 360.0).margin(0.002));
  }
  fs::remove_all(dir);
}
#endif

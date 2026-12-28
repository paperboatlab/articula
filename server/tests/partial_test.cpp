// A simulation's result while it is being written, and after it was ended from outside (partial.hpp).
#include "support.hpp"

#include <cstring>

#include "../src/partial.hpp"

namespace {

// A MAT 4 file as OpenModelica writes it, with `count` for its rows, which it writes only as the run ends.
template <class Number>
std::string mat4(const std::vector<std::vector<Number>>& rows, std::int32_t count) {
  std::string out;
  const auto matrix = [&](const std::string& name, std::int32_t type, std::int32_t m, std::int32_t n,
                          const std::string& data) {
    for (const std::int32_t v : {type, m, n, std::int32_t{0}, static_cast<std::int32_t>(name.size() + 1)})
      out.append(reinterpret_cast<const char*>(&v), sizeof v);
    out.append(name.c_str(), name.size() + 1);
    out += data;
  };
  const std::int32_t type = sizeof(Number) == 4 ? 10 : 0;
  std::string data;
  for (const auto& row : rows) data.append(reinterpret_cast<const char*>(row.data()), row.size() * sizeof(Number));
  matrix("Aclass", 51, 4, 11, std::string(44, 'A'));
  matrix("name", 51, 5, 2, "time x    ");
  matrix("description", 51, 0, 0, "");
  matrix("dataInfo", 20, 4, 2, std::string(32, '\0'));
  matrix("data_1", type, 1, 2, std::string(2 * sizeof(Number), '\0'));
  matrix("data_2", type, 2, count, data);
  return out;
}

struct Result {
  fs::path at;
  Result(const std::string& name, const std::string& bytes) : at(fs::temp_directory_path() / name) { write(bytes); }
  ~Result() { fs::remove(at); }
  void write(const std::string& bytes) const { std::ofstream(at, std::ios::binary | std::ios::trunc) << bytes; }
  std::string read() const {
    std::ifstream in(at, std::ios::binary);
    return {std::istreambuf_iterator<char>(in), {}};
  }
};

}  // namespace

TEST_CASE("how far a simulation is, by the last whole row it wrote", "[partial]") {
  const std::vector<std::vector<double>> rows{{0.0, 1.0}, {0.5, 0.9}, {1.25, 0.7}};
  const Result mat("articula_partial_res.mat", mat4(rows, 0));
  CHECK(mo::reached(mat.at) == 1.25);
  mat.write(mat4(rows, 0) + "1234567890");  // the next row, not all of it yet
  CHECK(mo::reached(mat.at) == 1.25);
  mat.write(mat4<double>({}, 0));
  CHECK_FALSE(mo::reached(mat.at));
  mat.write(mat4(rows, 0).substr(0, 70));  // its head is still being written
  CHECK_FALSE(mo::reached(mat.at));
  mat.write(mat4<float>({{0.0F, 1.0F}, {0.5F, 0.9F}}, 0));  // -single
  CHECK(mo::reached(mat.at) == 0.5);

  const Result csv("articula_partial_res.csv", "\"time\",\"x\"\n0,1\n0.5,0.9\n1.2");
  CHECK(mo::reached(csv.at) == 0.5);
  csv.write("\"time\",\"x\"\n");
  CHECK_FALSE(mo::reached(csv.at));
  csv.write("\"time\",\"x\"\n0,1\n0.5," + std::string(300'000, '1') + "\n0.75," + std::string(300'000, '1'));
  CHECK(mo::reached(csv.at) == 0.5);

  CHECK_FALSE(mo::reached(fs::temp_directory_path() / "articula_partial_none.mat"));
  mat.write("not a result at all, but long enough to have a head");
  CHECK_FALSE(mo::reached(mat.at));
}

TEST_CASE("the result of a run that was ended reads as one that ended", "[partial]") {
  const std::vector<std::vector<double>> rows{{0.0, 1.0}, {0.5, 0.9}, {1.25, 0.7}};
  const Result mat("articula_finish_res.mat", mat4(rows, 0) + "1234567890");
  mo::finish(mat.at);
  CHECK(mat.read() == mat4(rows, 3));
  mo::finish(mat.at);  // and again: as it is
  CHECK(mat.read() == mat4(rows, 3));

  const Result csv("articula_finish_res.csv", "\"time\",\"x\"\n0,1\n0.5,0.9\n1.2");
  mo::finish(csv.at);
  CHECK(csv.read() == "\"time\",\"x\"\n0,1\n0.5,0.9\n");

  const Result other("articula_finish_other.mat", "not a result");
  mo::finish(other.at);
  CHECK(other.read() == "not a result");
}

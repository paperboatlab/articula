#pragma once

#include <filesystem>
#include <string>
#include <system_error>

#ifdef _WIN32
#include <random>
#else
#include <stdlib.h>
#include <unistd.h>
#endif

namespace articula {

// A folder of our own under the temp folder, <name>-XXXXXX, for its user alone to read and write; removed with it.
class TempDir {
 public:
  explicit TempDir(const std::string& name) {
#ifdef _WIN32
    std::random_device random;
    const auto at = std::filesystem::temp_directory_path() / (name + "-" + std::to_string(random()));
    std::error_code ec;
    if (std::filesystem::create_directory(at, ec)) path = at;
#else
    std::string at = (std::filesystem::temp_directory_path() / (name + "-XXXXXX")).string();
    if (::mkdtemp(at.data())) path = at;
#endif
  }
  ~TempDir() {
    std::error_code ec;
    if (!path.empty()) std::filesystem::remove_all(path, ec);
  }
  TempDir(const TempDir&) = delete;
  TempDir& operator=(const TempDir&) = delete;
  std::filesystem::path path;  // "" when none could be made
};

}  // namespace articula

// What of a folder's code this computer was told it may evaluate (allow.hpp).

#include "articula/allow.hpp"

#include <algorithm>
#include <array>
#include <bit>
#include <cctype>
#include <cstdint>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <map>
#include <mutex>
#include <set>
#include <stdexcept>

#ifndef _WIN32
#include <sys/stat.h>
#endif

#include "articula/write.hpp"
#include "shared.hpp"

namespace articula::allow {

namespace {

namespace fs = std::filesystem;

// ── SHA-256 (FIPS 180-4) ────────────────────────────────────────────────────

class Sha256 {
 public:
  void add(std::string_view bytes) {
    total_ += bytes.size();
    while (!bytes.empty()) {
      const std::size_t take = std::min(bytes.size(), block_.size() - used_);
      std::copy_n(bytes.data(), take, block_.data() + used_);
      used_ += take;
      bytes.remove_prefix(take);
      if (used_ == block_.size()) compress(), used_ = 0;
    }
  }

  // The digest of what was added, as hex; nothing is added after.
  std::string hex() {
    const std::uint64_t bits = total_ * 8;
    add(std::string_view("\x80", 1));
    while (used_ != 56) add(std::string_view("\0", 1));
    std::array<char, 8> length{};
    for (std::size_t k = 0; k < 8; ++k) length[7 - k] = static_cast<char>(bits >> (8 * k));
    add({length.data(), length.size()});
    std::string out;
    for (const std::uint32_t word : h_)
      for (int shift = 28; shift >= 0; shift -= 4) out += "0123456789abcdef"[(word >> shift) & 0xFU];
    return out;
  }

 private:
  void compress() {
    static constexpr std::array<std::uint32_t, 64> round = {
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
    std::array<std::uint32_t, 64> w{};
    for (std::size_t i = 0; i < 64; ++i)
      if (i < 16) {
        for (std::size_t k = 0; k < 4; ++k) w[i] = w[i] << 8 | static_cast<unsigned char>(block_[4 * i + k]);
      } else {
        const std::uint32_t s0 = std::rotr(w[i - 15], 7) ^ std::rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
        const std::uint32_t s1 = std::rotr(w[i - 2], 17) ^ std::rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
      }
    auto [a, b, c, d, e, f, g, v] = h_;
    for (std::size_t i = 0; i < 64; ++i) {
      const std::uint32_t t1 =
          v + (std::rotr(e, 6) ^ std::rotr(e, 11) ^ std::rotr(e, 25)) + ((e & f) ^ (~e & g)) + round[i] + w[i];
      const std::uint32_t t2 = (std::rotr(a, 2) ^ std::rotr(a, 13) ^ std::rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      v = g, g = f, f = e, e = d + t1, d = c, c = b, b = a, a = t1 + t2;
    }
    const std::array<std::uint32_t, 8> add = {a, b, c, d, e, f, g, v};
    for (std::size_t i = 0; i < 8; ++i) h_[i] += add[i];
  }

  std::array<std::uint32_t, 8> h_ = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                                     0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::array<char, 64> block_{};
  std::size_t used_ = 0;
  std::uint64_t total_ = 0;
};

// ── The files ───────────────────────────────────────────────────────────────

// What says a file is still the one read: its size and times. `fresh`: changed so lately that the next change could
// leave them as they are.
struct Stamp {
  std::string text;
  bool fresh = true;
};

Stamp stamp(const fs::path& file) {
#ifdef _WIN32
  return {
      std::to_string(fs::file_size(file)) + ' ' + std::to_string(fs::last_write_time(file).time_since_epoch().count()),
      true};
#else
  struct stat s{};
  if (::stat(file.c_str(), &s) != 0) throw std::runtime_error("cannot read " + file.string());
#ifdef __APPLE__
  const timespec &written = s.st_mtimespec, &changed = s.st_ctimespec;
#else
  const timespec &written = s.st_mtim, &changed = s.st_ctim;
#endif
  std::string text = std::to_string(s.st_dev) + ' ' + std::to_string(s.st_ino) + ' ' + std::to_string(s.st_size);
  for (const timespec* t : {&written, &changed})
    text += ' ' + std::to_string(t->tv_sec) + '.' + std::to_string(t->tv_nsec);
  return {std::move(text), changed.tv_sec >= std::time(nullptr) - 1};
#endif
}

// A file's digest, read again only when its stamp has moved.
std::string digest(const fs::path& file) {
  static std::mutex mutex;
  static std::map<std::string, std::pair<std::string, std::string>> known;  // path → stamp, digest
  const Stamp now = stamp(file);
  const std::lock_guard lock(mutex);
  const auto kept = known.find(file.string());
  if (kept != known.end() && kept->second.first == now.text) return kept->second.second;
  std::ifstream in(file, std::ios::binary);
  if (!in) throw std::runtime_error("cannot read " + file.string());
  Sha256 sha;
  std::array<char, 1U << 14U> buffer{};
  while (in.read(buffer.data(), buffer.size()), in.gcount() > 0)
    sha.add({buffer.data(), static_cast<std::size_t>(in.gcount())});
  if (in.bad()) throw std::runtime_error("cannot read " + file.string());
  std::string out = sha.hex();
  if (!now.fresh) known[file.string()] = {now.text, out};
  return out;
}

bool code_name(const fs::path& name) {
  static const std::set<std::string> kinds = {".a",   ".bat", ".c",   ".cc",  ".cpp", ".cxx", ".dll", ".dylib",
                                              ".exe", ".f",   ".f90", ".fmu", ".for", ".h",   ".hh",  ".hpp",
                                              ".inc", ".jar", ".js",  ".lib", ".lua", ".m",   ".mo",  ".mos",
                                              ".o",   ".obj", ".pl",  ".ps1", ".py",  ".rb",  ".sh",  ".so"};
  std::string kind = name.extension().string();
  std::ranges::transform(kind, kind.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return kinds.contains(kind) || name.string().find(".so.") != std::string::npos || name == "package.order" ||
         name == "package.encoding";
}

// Adds `dir`'s code to `out`: each file by its path, and each linked folder with where it leads. `every`: all of its
// files are code. Git's own folder and Paperboat's trash are left out: nothing there is loaded.
void walk(const fs::path& dir, bool every, std::map<fs::path, std::string>& out) {
  if (!fs::is_directory(dir)) return;
  for (auto it = fs::recursive_directory_iterator(dir, fs::directory_options::skip_permission_denied);
       it != fs::recursive_directory_iterator(); ++it) {
    const fs::path& path = it->path();
    const fs::path name = path.filename();
    if (it->is_directory()) {
      if (it->is_symlink()) out[path] = "-> " + fs::read_symlink(path).string();
      const fs::path holder = path.parent_path().filename();
      if (name == ".git" || (name == "trash" && (holder == ".articula" || holder == ".paperboat")))
        it.disable_recursion_pending();
    } else if (it->is_regular_file()) {
      const fs::path within = path.lexically_relative(dir);
      if (every || code_name(name) || std::ranges::find(within, fs::path("Resources")) != within.end()) out[path] = "";
    }
  }
}

std::map<fs::path, std::string> entries(const fs::path& project, const std::vector<fs::path>& outside) {
  std::map<fs::path, std::string> out;
  if (!project.empty()) walk(project, false, out);
  for (const fs::path& path : outside) {
    if (fs::is_directory(path)) {
      walk(path, true, out);
    } else if (fs::exists(path)) {
      out[path] = "";
      walk(path.parent_path() / "Resources", true, out);
    }
  }
  return out;
}

// ── What is kept ────────────────────────────────────────────────────────────

constexpr std::size_t kKept = 500;  // the newest keys: an older one asks again

fs::path store() { return paperboat_home() / "articula" / "allowed-code.txt"; }

std::vector<std::string> kept() {
  std::vector<std::string> out;
  std::ifstream in(store());
  for (std::string line; std::getline(in, line);)
    if (!line.empty()) out.push_back(line);
  return out;
}

// What a line says of the folder it was kept for: which one, and the key of the folder's own files then. A line is
// `key folder own`.
std::string folder_name(const fs::path& project) {
  return project.empty() ? std::string("-") : sha256(fs::weakly_canonical(project).string());
}

std::string own_key(const fs::path& project, const Contents& files) {
  Contents own;
  for (const auto& [path, held] : files) {
    const fs::path within = path.lexically_relative(project);
    if (!within.empty() && *within.begin() != "..") own.emplace(path, held);
  }
  return key(project, own, {});
}

}  // namespace

std::string sha256(std::string_view bytes) {
  Sha256 sha;
  sha.add(bytes);
  return sha.hex();
}

std::vector<fs::path> code_files(const fs::path& project, const std::vector<fs::path>& outside) {
  std::vector<fs::path> out;
  for (const auto& [path, link] : entries(project, outside))
    if (link.empty()) out.push_back(path);
  return out;
}

Contents contents(const fs::path& project, const std::vector<fs::path>& outside) {
  Contents out = entries(project, outside);
  for (auto& [path, held] : out)
    if (held.empty()) held = digest(path);
  return out;
}

std::string key(const fs::path& project, const Contents& files, const std::vector<std::string>& unsaved) {
  Sha256 sha;
  const auto add = [&](std::string_view part) {
    sha.add(part);
    sha.add(std::string_view("\0", 1));
  };
  add(project.empty() ? std::string() : fs::weakly_canonical(project).string());
  for (const auto& [path, held] : files) {
    // by its place in the project, so the folder's two names for itself make one key
    const fs::path within = project.empty() ? fs::path() : path.lexically_relative(project);
    add(within.empty() || *within.begin() == ".." ? path.string() : within.string());
    add(held);
  }
  std::vector<std::string> texts = unsaved;
  std::ranges::sort(texts);
  for (const std::string& text : texts) add(sha256(text));
  return sha.hex();
}

bool allowed(const std::string& key) {
  const std::string mine = key + ' ';
  return std::ranges::any_of(kept(), [&](const std::string& line) { return line.starts_with(mine); });
}

bool changed(const fs::path& project, const Contents& files) {
  if (project.empty()) return false;
  const std::string folder = ' ' + folder_name(project) + ' ';
  const std::string same = folder + own_key(project, files);
  bool before = false;
  for (const std::string& line : kept()) {
    if (line.ends_with(same)) return false;
    before = before || line.find(folder) != std::string::npos;
  }
  return before;
}

void allow(const std::string& key, const fs::path& project, const Contents& files) {
  if (shared_server()) return;
  std::vector<std::string> all = kept();
  const std::string mine = key + ' ';
  std::erase_if(all, [&](const std::string& line) { return line.starts_with(mine); });
  all.push_back(mine + folder_name(project) + ' ' + own_key(project, files));
  if (all.size() > kKept) all.erase(all.begin(), all.end() - static_cast<std::ptrdiff_t>(kKept));
  std::string text;
  for (const std::string& one : all) text += one + '\n';
  fs::create_directories(store().parent_path());
  write_file(store(), text);
}

}  // namespace articula::allow

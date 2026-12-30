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

// What no build takes in, told by its name: notes, data, pictures and the other apps' documents, and what a system
// writes by itself into a folder someone looks at. Every other file counts, so an ending nobody listed asks again.
bool left_out(const fs::path& name) {
  static const std::set<std::string> kinds = {
      ".md",  ".txt",   ".log",  ".pdf",                                                      // notes, documents
      ".csv", ".tsv",   ".mat",  ".h5",  ".hdf5", ".json", ".toml", ".yaml", ".yml", ".xml",  // data
      ".png", ".jpg",   ".jpeg", ".gif", ".webp", ".bmp",  ".tif",  ".tiff", ".svg",          // pictures
      ".jl",  ".ipynb", ".pbr",  ".psf"};                                                     // the other apps'
  if (name == "CMakeLists.txt") return false;
  std::string kind = name.extension().string();
  std::ranges::transform(kind, kind.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
  return kinds.contains(kind) || name == ".DS_Store" || name == "Thumbs.db" || name == "desktop.ini";
}

// Adds `dir`'s code to `out`: each file by its path, and each linked folder with where it leads. What lies behind a link
// counts too, each folder once; a link to a folder that holds `dir` leads back and isn't followed. `every`: all of its
// files are code. The folders Git, Paperboat and Articula keep their own records in are left out: nothing there is
// loaded.
void walk(const fs::path& dir, bool every, std::map<fs::path, std::string>& out) {
  if (!fs::is_directory(dir)) return;
  const std::string top = (fs::canonical(dir) / "").string();
  std::set<fs::path> walked = {fs::canonical(dir)};
  std::set<fs::path> links;  // still to look behind, taken in their order: the same names each time
  const auto look = [&](const fs::path& from) {
    for (auto it = fs::recursive_directory_iterator(from, fs::directory_options::skip_permission_denied);
         it != fs::recursive_directory_iterator(); ++it) {
      const fs::path& path = it->path();
      const fs::path name = path.filename();
      if (it->is_directory()) {
        if (name == ".git" || name == ".paperboat" || name == ".articula") {
          it.disable_recursion_pending();
        } else if (it->is_symlink()) {
          out[path] = "-> " + fs::read_symlink(path).string();
          links.insert(path);
        } else if (!walked.insert(fs::canonical(path)).second) {
          it.disable_recursion_pending();  // walked already, behind a link
        }
      } else if (it->is_regular_file()) {
        if (is_hold(path)) continue;  // beside a file that somebody writes now
        const fs::path within = path.lexically_relative(dir);
        if (every || !left_out(name) || std::ranges::find(within, fs::path("Resources")) != within.end())
          out[path] = "";
      }
    }
  };
  look(dir);
  while (!links.empty()) {
    const fs::path link = *links.begin();
    links.erase(links.begin());
    const fs::path target = fs::canonical(link);
    if (!top.starts_with((target / "").string()) && walked.insert(target).second) look(link);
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

// What a shared hub's guests who may run code allowed: for as long as its server runs, never in this computer's file.
std::vector<std::string>& share_kept() {
  static std::vector<std::string> lines;
  return lines;
}

std::vector<std::string> on_disk() {
  std::vector<std::string> out;
  std::ifstream in(store());
  for (std::string line; std::getline(in, line);)
    if (!line.empty()) out.push_back(line);
  return out;
}

// This computer's, and in a shared hub whose guests may run code also theirs.
std::vector<std::string> kept() {
  std::vector<std::string> out = on_disk();
  if (guests_may_run()) out.insert(out.end(), share_kept().begin(), share_kept().end());
  return out;
}

// `line` as the newest of `all`, in place of an older one of its key.
void keep_in(std::vector<std::string>& all, const std::string& key, const std::string& line) {
  const std::string mine = key + ' ';
  std::erase_if(all, [&](const std::string& one) { return one.starts_with(mine); });
  all.push_back(line);
  if (all.size() > kKept) all.erase(all.begin(), all.end() - static_cast<std::ptrdiff_t>(kKept));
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

// read again only when the file's stamp has moved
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

Contents read_by(const fs::path& file) {
  Contents out;
  std::error_code ec;
  if (!fs::is_regular_file(file, ec)) return out;
  const auto add = [&](const fs::path& one) {
    try {
      out[one] = digest(one);
    } catch (const std::exception&) {
      out[one] = "";
    }
  };
  if (file.filename() != "package.mo") {
    add(file);
    return out;
  }
  std::vector<fs::path> packages = {file.parent_path()};
  std::set<fs::path> walked;
  while (!packages.empty()) {
    const fs::path dir = std::move(packages.back());
    packages.pop_back();
    if (!walked.insert(fs::weakly_canonical(dir, ec)).second) continue;
    for (const auto& entry : fs::directory_iterator(dir, fs::directory_options::skip_permission_denied, ec)) {
      if (entry.is_directory(ec)) {
        if (fs::exists(entry.path() / "package.mo", ec)) packages.push_back(entry.path());
      } else if (entry.path().extension() == ".mo" || entry.path().filename() == "package.encoding") {
        add(entry.path());
      }
    }
  }
  return out;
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
  if (guests_may_not_run()) return;
  const std::string line = key + ' ' + folder_name(project) + ' ' + own_key(project, files);
  if (shared_server()) return keep_in(share_kept(), key, line);
  std::vector<std::string> all = on_disk();
  keep_in(all, key, line);
  std::string text;
  for (const std::string& one : all) text += one + '\n';
  fs::create_directories(store().parent_path());
  write_file(store(), text);
}

}  // namespace articula::allow
// trial: a change to the server

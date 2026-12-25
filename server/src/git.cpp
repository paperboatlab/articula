// A folder's Git state, for the rail's M/U and the Text view's gutter, read without the folder's own settings. Git runs
// on an empty git directory of our own that borrows the folder's objects and is told which commit HEAD is; it is given
// neither the folder's settings and attributes nor its index. The files are compared with HEAD's copies here.

#include "ops.hpp"

#include "articula/posix.hpp"
#include "articula/write.hpp"

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <optional>
#include <random>
#include <set>
#include <sstream>
#include <string_view>

#ifdef _WIN32
#include "articula/win32.hpp"
#else
#include <fcntl.h>
#include <sys/wait.h>
#include <unistd.h>

extern char** environ;
#endif

namespace articula {

namespace {

// Where a folder's repository is: the work tree, its git directory, and the one it shares with its other worktrees.
struct Repo {
  fs::path tree, dir, common;
};

// A regular file's text, up to `most` bytes; nullopt for anything else (a device or a pipe never ends).
std::optional<std::string> read_small(const fs::path& file, std::uintmax_t most = 4096) {
  std::error_code ec;
  if (!fs::is_regular_file(file, ec) || fs::file_size(file, ec) > most || ec) return std::nullopt;
  std::ifstream in(file, std::ios::binary);
  if (!in) return std::nullopt;
  return std::string(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
}

std::string first_line(const std::string& text) { return text.substr(0, text.find_first_of("\r\n")); }

// The repository `folder` is in, found as git finds it: the nearest `.git` upwards, a folder or a file naming one.
std::optional<Repo> find_repo(const fs::path& folder) {
  std::error_code ec;
  for (fs::path at = folder;; at = at.parent_path()) {
    const fs::path dot = at / ".git";
    const bool named = fs::is_regular_file(dot, ec);
    if (named || fs::exists(dot / "HEAD", ec)) {
      fs::path dir = dot;
      if (named) {  // a linked worktree's or a submodule's: "gitdir: <where>", an absolute one replacing `at`
        const auto text = read_small(dot);
        if (!text || !text->starts_with("gitdir: ")) return std::nullopt;
        dir = at / first_line(text->substr(8));
      }
      dir = real_path(dir);
      const auto common = read_small(dir / "commondir");
      return Repo{.tree = at, .dir = dir, .common = common ? real_path(dir / first_line(*common)) : dir};
    }
    if (at == at.parent_path()) return std::nullopt;
  }
}

bool object_id(const std::string& s) {
  return (s.size() == 40 || s.size() == 64) && std::ranges::all_of(s, [](unsigned char c) { return std::isxdigit(c); });
}

// `name`'s commit in packed-refs, "" when it isn't there.
std::optional<std::string> packed_commit(const fs::path& file, const std::string& name) {
  std::error_code ec;
  if (!fs::exists(file, ec)) return "";
  const auto text = read_small(file, 64U << 20U);
  if (!text) return std::nullopt;
  std::istringstream lines(*text);
  for (std::string line; std::getline(lines, line);) {
    const auto space = line.find(' ');
    if (space != std::string::npos && first_line(line.substr(space + 1)) == name && object_id(line.substr(0, space)))
      return line.substr(0, space);
  }
  return "";
}

// The commit HEAD names, from the ref files: "" for a branch with no commit yet, nullopt when it can't be told.
std::optional<std::string> head_commit(const Repo& repo) {
  auto text = read_small(repo.dir / "HEAD");
  for (int hop = 0; text && hop < 5; ++hop) {  // a ref can name another
    const std::string line = first_line(*text);
    if (!line.starts_with("ref: ")) return object_id(line) ? std::optional(line) : std::nullopt;
    const std::string name = line.substr(5);
    if (!name.starts_with("refs/") || name.find("..") != std::string::npos) return std::nullopt;
    std::error_code ec;
    const fs::path loose = fs::exists(repo.dir / name, ec) ? repo.dir / name : repo.common / name;
    if (!fs::exists(loose, ec)) return packed_commit(repo.common / "packed-refs", name);
    text = read_small(loose);
  }
  return std::nullopt;
}

// The `git` to run, by its full path: the first on PATH that is not in `tree`. A tool never comes from the folder that
// is open, nor from a search path that leads into it, a relative entry included. "" without one.
std::string git_program(const fs::path& tree) {
#ifdef _WIN32
  constexpr char separator = ';';
  const char* const file = "git.exe";
#else
  constexpr char separator = ':';
  const char* const file = "git";
#endif
  const char* const path = std::getenv("PATH");
  std::istringstream entries(path ? path : "/usr/bin:/bin");
  for (std::string entry; std::getline(entries, entry, separator);) {
    const fs::path program = fs::path(entry) / file;
    std::error_code ec;
    if (!fs::path(entry).is_absolute() || !fs::is_regular_file(program, ec)) continue;
    if (at_or_inside(real_path(entry), tree) || at_or_inside(real_path(program), tree)) continue;
#ifndef _WIN32
    if (::access(program.c_str(), X_OK) != 0) continue;
#endif
    return program.string();
  }
  return "";
}

// `argv` run without a shell, argv[0] a full path, with no GIT_ variable of the server's environment, so these
// arguments alone say what git reads: its stdout, or nullopt when it fails.
std::optional<std::string> run(const std::vector<std::string>& argv) {
  std::string out;
#ifdef _WIN32
  void* pipe = nullptr;
  const int pid = win32::spawn_piped(argv, &pipe, "GIT_");
  if (pid < 0) return std::nullopt;
  for (std::string chunk; win32::read_pipe(pipe, chunk);) out += chunk;
  win32::close_pipe(pipe);
  if (win32::wait(pid) != 0) return std::nullopt;
#else
  // both lists are made before the fork: the child only calls what is safe there
  std::vector<char*> args, env;
  for (const std::string& a : argv) args.push_back(const_cast<char*>(a.c_str()));
  args.push_back(nullptr);
  for (char** e = environ; e && *e; ++e)
    if (!std::string_view(*e).starts_with("GIT_")) env.push_back(*e);
  env.push_back(nullptr);
  int fds[2];
  if (posix::pipe_cloexec(fds) != 0) return std::nullopt;
  const pid_t pid = fork();
  if (pid < 0) {
    close(fds[0]);
    close(fds[1]);
    return std::nullopt;
  }
  if (pid == 0) {
    const int nul = open("/dev/null", O_RDWR);
    dup2(nul, STDIN_FILENO);
    dup2(fds[1], STDOUT_FILENO);
    dup2(nul, STDERR_FILENO);
    posix::close_from(3);
    execve(args[0], args.data(), env.data());
    _exit(127);
  }
  close(fds[1]);
  char buf[8192];
  for (ssize_t n; (n = read(fds[0], buf, sizeof buf)) > 0 || (n < 0 && errno == EINTR);)
    if (n > 0) out.append(buf, static_cast<size_t>(n));
  close(fds[0]);
  int status = 0;
  while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {}
  if (!WIFEXITED(status) || WEXITSTATUS(status) != 0) return std::nullopt;
#endif
  return out;
}

std::vector<std::string> nul_split(const std::string& z) {
  std::vector<std::string> out;
  std::string::size_type at = 0;
  for (auto end = z.find('\0'); end != std::string::npos; at = end + 1, end = z.find('\0', at))
    if (end > at) out.push_back(z.substr(at, end - at));
  if (at < z.size()) out.push_back(z.substr(at));
  return out;
}

// A folder of our own under the temp folder, removed with it.
class TempDir {
 public:
  TempDir() {
#ifdef _WIN32
    std::random_device random;
    const fs::path at = fs::temp_directory_path() / ("articula-git-" + std::to_string(random()));
    std::error_code ec;
    if (fs::create_directory(at, ec)) path = at;
#else
    std::string at = (fs::temp_directory_path() / "articula-git-XXXXXX").string();
    if (::mkdtemp(at.data())) path = at;  // ours alone to read and write
#endif
  }
  ~TempDir() {
    std::error_code ec;
    if (!path.empty()) fs::remove_all(path, ec);
  }
  TempDir(const TempDir&) = delete;
  TempDir& operator=(const TempDir&) = delete;
  fs::path path;  // "" when none could be made
};

bool write_text(const fs::path& file, const std::string& text) {
  std::ofstream out(file, std::ios::binary);
  out << text;
  out.close();
  return !out.fail();
}

// A reftable's files, copied into `to`: its regular files only, no link followed.
bool copy_tables(const fs::path& from, const fs::path& to) {
  std::error_code ec;
  fs::create_directory(to, ec);
  for (fs::directory_iterator it(from, ec), end; !ec && it != end; it.increment(ec))
    if (!it->is_symlink(ec) && it->is_regular_file(ec)) fs::copy_file(it->path(), to / it->path().filename(), ec);
  return !ec;
}

// Git on a git directory of our own for `repo`: no setting, hook or attribute file of the folder's is in it.
class OwnGit {
 public:
  OwnGit(std::string program, const Repo& repo, const fs::path& root)
      : program_(std::move(program)), repo_(repo), root_(root), dir_(own_.path) {}

  // `git <args>` run in the root: its stdout, or nullopt when it fails.
  [[nodiscard]] std::optional<std::string> operator()(const std::vector<std::string>& args) const {
    std::vector<std::string> argv{program_, "-C", root_.string(), "--git-dir=" + dir_.string(),
                                  "--work-tree=" + repo_.tree.string()};
    argv.insert(argv.end(), args.begin(), args.end());
    return run(argv);
  }

  // Sets the directory up and answers HEAD's commit: "" for a branch with no commit yet, nullopt when the repository
  // can't be read this way.
  std::optional<std::string> open() {
    if (own_.path.empty()) return std::nullopt;
    std::error_code ec;
    fs::create_directories(own_.path / "objects" / "info", ec);
    fs::create_directory(own_.path / "refs", ec);
    if (!write_text(own_.path / "HEAD", "ref: refs/heads/main\n") || !set_config(false, false) ||
        !write_text(own_.path / "objects" / "info" / "alternates", (repo_.common / "objects").generic_string() + "\n"))
      return std::nullopt;
    // Of the folder's settings only the two that say how it is stored are read, as one file's text: nothing it includes
    // and nothing it names.
    bool sha256 = false, reftable = false;
    if (fs::exists(repo_.common / "config", ec)) {
      const auto listed = (*this)({"config", "--file", (repo_.common / "config").string(), "--list", "-z"});
      if (!listed) return std::nullopt;
      for (const std::string& entry : nul_split(*listed)) {
        if (entry == "extensions.objectformat\nsha256") sha256 = true;
        if (entry == "extensions.refstorage\nreftable") reftable = true;
      }
    }
    if (!set_config(sha256, reftable)) return std::nullopt;
    return reftable ? reftable_commit() : head_commit(repo_);
  }

 private:
  bool set_config(bool sha256, bool reftable) const {
    // fsmonitor off: the person's own setting is not applied to a folder they only look at
    std::string text = std::string("[core]\n\trepositoryformatversion = ") + (sha256 || reftable ? "1" : "0") +
                       "\n\tbare = false\n\tfsmonitor = false\n";
    if (sha256 || reftable) text += "[extensions]\n";
    if (sha256) text += "\tobjectformat = sha256\n";
    if (reftable) text += "\trefstorage = reftable\n";
    return write_text(own_.path / "config", text);
  }

  // A reftable's refs are not text files, so git reads them: from a copy of the tables, laid out as the folder's are.
  std::optional<std::string> reftable_commit() {
    if (!copy_tables(repo_.common / "reftable", own_.path / "reftable")) return std::nullopt;
    if (repo_.dir != repo_.common) {  // a linked worktree: its own HEAD, the shared branches
      dir_ = own_.path / "worktree";
      std::error_code ec;
      fs::create_directories(dir_ / "refs", ec);
      if (!write_text(dir_ / "commondir", "..\n") || !copy_tables(repo_.dir / "reftable", dir_ / "reftable"))
        return std::nullopt;
    }
    const auto head = read_small(repo_.dir / "HEAD");
    if (!head || !write_text(dir_ / "HEAD", *head)) return std::nullopt;
    if (const auto commit = (*this)({"rev-parse", "--verify", "-q", "HEAD"})) return first_line(*commit);
    if ((*this)({"symbolic-ref", "-q", "HEAD"})) return "";
    return std::nullopt;
  }

  TempDir own_;
  std::string program_;
  Repo repo_;
  fs::path root_, dir_;
};

std::string without_cr(const std::string& text) {
  std::string out;
  out.reserve(text.size());
  for (std::size_t i = 0; i < text.size(); ++i)
    if (text[i] != '\r' || i + 1 == text.size() || text[i + 1] != '\n') out += text[i];
  return out;
}

// Whether the file at `path`, under `root`, still reads as HEAD's `blob`: a link by where it points, a file with its
// line endings aside (CRLF for LF, as a Windows checkout writes them). Never read through a linked folder.
bool unchanged(const fs::path& root, const fs::path& path, const std::string& blob, bool link) {
  std::error_code ec;
  for (fs::path at = path.parent_path(); at != root && at != at.parent_path(); at = at.parent_path())
    if (fs::is_symlink(at, ec)) return false;
  if (fs::is_symlink(path, ec)) return link && fs::read_symlink(path, ec).string() == blob;
  if (link || !fs::is_regular_file(path, ec)) return false;
  std::ifstream in = open_file(path);
  if (!in) return false;
  const std::string text{std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
  return text == blob || without_cr(text) == without_cr(blob);
}

}  // namespace

// The git gutter (the same shape as MX's /__mx/workspace/git): HEAD's copy of each .mo it has under the workspace root
// (`head`), the .mo files it lacks and doesn't ignore (`untracked`: new, or staged but not committed), and the ones
// that differ from it on disk (`modified`). Paths are absolute, as the workspace entries are. null outside a git
// repository, and for one that can't be read this way: its files show without marks.
json op_git(const json& in) {
  const std::string root_name = in.value("root", "");
  std::error_code ec;
  const fs::path root = fs::weakly_canonical(fs::absolute(root_name), ec);
  if (root_name.empty() || ec || !fs::is_directory(root, ec))
    throw say("articula.msg.bad-request", {{"why", "git needs the workspace root"}});
  const auto repo = find_repo(root);
  if (!repo) return nullptr;
  const std::string program = git_program(repo->tree);
  if (program.empty()) return nullptr;
  OwnGit git(program, *repo, root);
  const auto commit = git.open();
  if (!commit) return nullptr;
  const auto absolute = [&](const std::string& rel) { return (root / fs::path(rel)).lexically_normal(); };

  json head = json::object();
  json modified = json::array();
  std::set<std::string> committed;
  if (!commit->empty()) {
    const auto listed = git({"ls-tree", "-r", "-z", *commit, "--", "."});
    if (!listed) return nullptr;
    for (const std::string& entry : nul_split(*listed)) {  // "<mode> <type> <id>\t<path>"
      const auto tab = entry.find('\t');
      if (tab == std::string::npos) continue;
      std::istringstream meta(entry.substr(0, tab));
      std::string mode, type, id;
      meta >> mode >> type >> id;
      const std::string rel = entry.substr(tab + 1);
      if (type != "blob" || !rel.ends_with(".mo")) continue;
      const fs::path path = absolute(rel);
      committed.insert(path.string());
      // ponytail: one `git cat-file` per file; batch through `--batch` if packages grow to hundreds of classes.
      const auto text = git({"cat-file", "blob", id});
      if (!text) continue;  // not here (a partial clone): no mark
      head[path.string()] = *text;
      if (!unchanged(root, path, *text, mode == "120000")) modified.push_back(path.string());
    }
  }

  // with no index every file not ignored is "other": those HEAD lacks are the new ones
  std::vector<std::string> list{"ls-files", "-z", "--others", "--exclude-standard"};
  if (const fs::path own = repo->common / "info" / "exclude"; fs::is_regular_file(own, ec))
    list.push_back("--exclude-from=" + own.string());
  list.insert(list.end(), {"--", "*.mo"});
  const auto others = git(list);
  if (!others) return nullptr;
  json untracked = json::array();
  for (const std::string& rel : nul_split(*others))
    if (const std::string path = absolute(rel).string(); rel.ends_with(".mo") && !committed.contains(path))
      untracked.push_back(path);
  return {{"head", head}, {"untracked", untracked}, {"modified", modified}};
}

}  // namespace articula

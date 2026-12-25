// The few POSIX calls that differ between Linux and macOS (as paperboat's src/lib/posix.hpp), and the file clock
// as system time, which libc++ has no clock_cast for.
#pragma once

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>
#include <vector>

#ifndef _WIN32
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#include <cerrno>
#include <thread>

#ifdef __APPLE__
#include <libproc.h>
#endif

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0  // an older macOS: unix_socket sets SO_NOSIGPIPE instead
#endif

namespace articula::posix {

// A close-on-exec AF_UNIX stream socket whose writes never raise SIGPIPE.
inline int unix_socket() {
#ifdef __APPLE__
  const int fd = ::socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd >= 0) {
    ::fcntl(fd, F_SETFD, FD_CLOEXEC);
    int on = 1;
    ::setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, sizeof on);
  }
  return fd;
#else
  return ::socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
#endif
}

inline int pipe_cloexec(int fds[2]) {
#ifdef __linux__
  return ::pipe2(fds, O_CLOEXEC);
#else
  if (::pipe(fds) != 0) return -1;
  ::fcntl(fds[0], F_SETFD, FD_CLOEXEC);
  ::fcntl(fds[1], F_SETFD, FD_CLOEXEC);
  return 0;
#endif
}

// Closes every descriptor from `first` up, in a forked child before exec: nothing of the server's outlives it.
inline void close_from(int first) {
#ifdef __linux__
  if (::close_range(static_cast<unsigned>(first), ~0U, 0) == 0) return;
#endif
  for (int fd = first, n = static_cast<int>(::sysconf(_SC_OPEN_MAX)); fd < n; ++fd) ::close(fd);
}

// Starts `exe args…` as a daemon of its own: a session of its own, in the folder /, nothing on its input, its output and
// errors appended to `log`, none of this process's descriptors. `exe` is a whole path. A thread waits for it, so one that
// ends is reaped and never stays a zombie for as long as this process runs (#87). Its pid, or -1 when the fork failed.
inline pid_t spawn_daemon(const std::string& exe, const std::vector<std::string>& args, const std::string& log) {
  std::vector<char*> argv{const_cast<char*>(exe.c_str())};
  for (const std::string& a : args) argv.push_back(const_cast<char*>(a.c_str()));
  argv.push_back(nullptr);
  const pid_t pid = ::fork();
  if (pid == 0) {
    ::setsid();
    const int out = ::open(log.c_str(), O_WRONLY | O_CREAT | O_APPEND, 0600);
    const int in = ::open("/dev/null", O_RDONLY);
    if (in >= 0) ::dup2(in, 0);
    if (out >= 0) ::dup2(out, 1), ::dup2(out, 2);
    // nothing else of the server's: a daemon (and the conmon it starts) outlives the server and would hold its
    // listening port
    close_from(3);
    // the folder this was started in may go while the daemon runs, and podman starts nothing in one that is gone
    if (::chdir("/") == 0) ::execv(exe.c_str(), argv.data());
    ::_exit(127);
  }
  if (pid > 0)
    std::thread([pid] {
      while (::waitpid(pid, nullptr, 0) < 0 && errno == EINTR) {}
    }).detach();
  return pid;
}

// A process as processes_in finds it: its id, its parent's, working folder, executable and name (Linux's comm: 15
// characters).
struct Proc {
  int pid, parent;
  std::string cwd, exe, name;
};

// The parent and name of `pid`; false when it is gone, or not this user's to read.
inline bool parent_of(int pid, int& parent, std::string& name) {
#ifdef __linux__
  std::ifstream in("/proc/" + std::to_string(pid) + "/stat");
  std::string line;
  if (!std::getline(in, line)) return false;
  // "pid (name) state ppid …": the name can hold spaces and parentheses, so it ends at the last one
  const auto open = line.find('('), close = line.rfind(')');
  if (open == std::string::npos || close == std::string::npos || close + 4 > line.size()) return false;
  name = line.substr(open + 1, close - open - 1);
  parent = std::atoi(line.c_str() + close + 4);
  return true;
#elif defined(__APPLE__)
  proc_bsdinfo info{};
  if (::proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof info) != sizeof info) return false;
  char comm[2 * MAXCOMLEN + 1] = {};
  if (::proc_name(pid, comm, sizeof comm) <= 0) comm[0] = 0;
  name = comm;
  parent = static_cast<int>(info.pbi_ppid);
  return true;
#else
  (void)pid, (void)parent, (void)name;
  return false;
#endif
}

// Whether `p` was started by a process called `name`, itself or through others.
inline bool started_by(const Proc& p, std::string_view name) {
  int pid = p.parent, parent = 0;
  std::string comm;
  for (int up = 0; up < 64 && pid > 1 && parent_of(pid, parent, comm); ++up, pid = parent)
    if (comm == name) return true;
  return false;
}

// The processes this user can see whose working folder is `folder`: a run's compiler and simulator in omc's work folder
// (simulate.cpp). The folder itself (its device and inode), never its path: a container mounts its own work folder at
// the path every other container's has, and keeps its own identity there (articula#425).
inline std::vector<Proc> processes_in(const std::filesystem::path& folder) {
  std::vector<Proc> out;
  struct stat want{};
  if (folder.empty() || ::stat(folder.c_str(), &want) != 0) return out;
  const auto same = [&](const char* at) {
    struct stat have{};
    return ::stat(at, &have) == 0 && have.st_dev == want.st_dev && have.st_ino == want.st_ino;
  };
#ifdef __linux__
  std::error_code ec;
  for (const auto& e : std::filesystem::directory_iterator("/proc", ec)) {
    const std::string name = e.path().filename().string();
    if (name.empty() ||
        !std::all_of(name.begin(), name.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)); }))
      continue;
    // followed, the link is the folder the process is in, whatever that folder is called where it runs
    if (!same((e.path() / "cwd").c_str())) continue;
    Proc p{.pid = std::stoi(name), .parent = 0};
    if (!parent_of(p.pid, p.parent, p.name)) continue;
    std::error_code ignore;
    p.cwd = std::filesystem::read_symlink(e.path() / "cwd", ignore).string();
    p.exe = std::filesystem::read_symlink(e.path() / "exe", ignore).string();
    out.push_back(std::move(p));
  }
#elif defined(__APPLE__)
  // no /proc: libproc. Another user's processes refuse PROC_PIDVNODEPATHINFO and are passed over.
  std::vector<pid_t> pids(static_cast<std::size_t>(std::max(::proc_listallpids(nullptr, 0), 0)) + 64);
  const int n = ::proc_listallpids(pids.data(), static_cast<int>(pids.size() * sizeof(pid_t)));
  for (int i = 0; i < std::min(n, static_cast<int>(pids.size())); ++i) {
    const pid_t pid = pids[static_cast<std::size_t>(i)];
    proc_vnodepathinfo info{};
    if (pid <= 0 || ::proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &info, sizeof info) != sizeof info) continue;
    if (!same(info.pvi_cdir.vip_path)) continue;
    Proc p{.pid = pid, .parent = 0, .cwd = info.pvi_cdir.vip_path};
    if (!parent_of(pid, p.parent, p.name)) continue;
    char exe[PROC_PIDPATHINFO_MAXSIZE] = {};
    if (::proc_pidpath(pid, exe, sizeof exe) > 0) p.exe = exe;
    out.push_back(std::move(p));
  }
#endif
  return out;
}

}  // namespace articula::posix
#endif

namespace articula {

// A file time as system time: clock_cast where the library has it, else by the two clocks' offset now.
inline std::chrono::system_clock::time_point file_time_to_system(std::filesystem::file_time_type t) {
#if defined(__cpp_lib_chrono) && __cpp_lib_chrono >= 201907L && !defined(_LIBCPP_VERSION)
  return std::chrono::clock_cast<std::chrono::system_clock>(t);
#else
  return std::chrono::time_point_cast<std::chrono::system_clock::duration>(
      t - std::filesystem::file_time_type::clock::now() + std::chrono::system_clock::now());
#endif
}

}  // namespace articula

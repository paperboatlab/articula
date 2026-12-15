// The few POSIX calls that differ between Linux and macOS (as paperboat's src/lib/posix.hpp), and the file clock
// as system time, which libc++ has no clock_cast for.
#pragma once

#include <algorithm>
#include <cctype>
#include <chrono>
#include <filesystem>
#include <fstream>
#include <set>
#include <string>
#include <vector>

#ifndef _WIN32
#include <fcntl.h>
#include <sys/socket.h>
#include <unistd.h>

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

// A process as processes_in finds it: its id, working folder, executable and name (Linux's comm: 15 characters).
struct Proc {
  int pid;
  std::string cwd, exe, name;
};

// The processes this user can see whose working folder is one of `cwds`, each as given or resolved (a folder under
// macOS's /var is /private/var to the kernel): a run's compiler and simulator in omc's work folder (simulate.cpp).
inline std::vector<Proc> processes_in(const std::set<std::string>& cwds) {
  std::set<std::string> wanted;
  for (const auto& d : cwds) {
    if (d.empty()) continue;
    wanted.insert(d);
    std::error_code ec;
    if (const auto c = std::filesystem::weakly_canonical(d, ec); !ec) wanted.insert(c.string());
  }
  std::vector<Proc> out;
#ifdef __linux__
  std::error_code ec;
  for (const auto& e : std::filesystem::directory_iterator("/proc", ec)) {
    const std::string name = e.path().filename().string();
    if (name.empty() ||
        !std::all_of(name.begin(), name.end(), [](char c) { return std::isdigit(static_cast<unsigned char>(c)); }))
      continue;
    std::error_code ignore;
    const std::string cwd = std::filesystem::read_symlink(e.path() / "cwd", ignore).string();
    if (!wanted.contains(cwd)) continue;
    std::ifstream comm_file(e.path() / "comm");
    std::string comm;
    std::getline(comm_file, comm);
    out.push_back({std::stoi(name), cwd, std::filesystem::read_symlink(e.path() / "exe", ignore).string(), comm});
  }
#else
  (void)wanted;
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

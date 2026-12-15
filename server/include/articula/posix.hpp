// The few POSIX calls that differ between Linux and macOS (as paperboat's src/lib/posix.hpp), and the file clock
// as system time, which libc++ has no clock_cast for.
#pragma once

#include <chrono>
#include <filesystem>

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

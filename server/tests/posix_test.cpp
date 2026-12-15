// The POSIX calls that differ between Linux and macOS (articula#260): what a child gets, and the file clock.
#include "support.hpp"

#include "articula/posix.hpp"

#include <fcntl.h>

#ifndef _WIN32
TEST_CASE("a child keeps none of the server's descriptors; its pipe and socket close on exec (#260)", "[posix]") {
  int fds[2];
  REQUIRE(articula::posix::pipe_cloexec(fds) == 0);
  CHECK((::fcntl(fds[0], F_GETFD) & FD_CLOEXEC) != 0);
  CHECK((::fcntl(fds[1], F_GETFD) & FD_CLOEXEC) != 0);
  const int sock = articula::posix::unix_socket();
  REQUIRE(sock >= 0);
  CHECK((::fcntl(sock, F_GETFD) & FD_CLOEXEC) != 0);
  const int high = ::fcntl(fds[1], F_DUPFD, 200);  // one far up, as a listening socket can be
  REQUIRE(high >= 200);
  const pid_t pid = fork();
  if (pid == 0) {
    articula::posix::close_from(3);
    // 0 when every one of them is gone; the fds still open each set a bit
    _exit((::fcntl(fds[0], F_GETFD) != -1 ? 1 : 0) | (::fcntl(sock, F_GETFD) != -1 ? 2 : 0) |
          (::fcntl(high, F_GETFD) != -1 ? 4 : 0) | (::fcntl(2, F_GETFD) == -1 ? 8 : 0));
  }
  REQUIRE(pid > 0);
  int status = 0;
  REQUIRE(::waitpid(pid, &status, 0) == pid);
  REQUIRE(WIFEXITED(status));
  CHECK(WEXITSTATUS(status) == 0);
  for (const int fd : {fds[0], fds[1], sock, high}) ::close(fd);
}
#endif

TEST_CASE("a file's time is its system time, to the second (#260)", "[posix]") {
  const fs::path file = fs::temp_directory_path() / ("articula-posix-time-" + std::to_string(getpid()));
  std::ofstream(file) << "x";
  const auto when = std::chrono::system_clock::now() - std::chrono::hours(24 * 3);
  fs::last_write_time(file, fs::file_time_type::clock::now() - std::chrono::hours(24 * 3));
  const auto at = articula::file_time_to_system(fs::last_write_time(file));
  CHECK(std::chrono::abs(std::chrono::duration_cast<std::chrono::seconds>(at - when)).count() <= 2);
  fs::remove(file);
}

// The POSIX calls that differ between Linux and macOS (articula#260): what a child gets, and the file clock.
#include "support.hpp"

#include "articula/posix.hpp"

#include <fcntl.h>
#include <signal.h>
#include <sys/wait.h>

#include <thread>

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

TEST_CASE("a process working in a folder is found there, so Cancel can stop a run (#267)", "[posix]") {
  // the folder as the server has it: under macOS's $TMPDIR, /var/folders/…, which the kernel calls /private/var/…
  const fs::path dir = fs::temp_directory_path() / ("articula-posix-procs-" + std::to_string(getpid()));
  fs::create_directories(dir);
  const pid_t pid = fork();
  if (pid == 0) {
    if (::chdir(dir.c_str()) != 0) _exit(127);
    ::execl("/bin/sleep", "sleep", "30", static_cast<char*>(nullptr));
    _exit(127);
  }
  REQUIRE(pid > 0);
  std::vector<articula::posix::Proc> found;
  for (int i = 0; i < 50 && found.empty(); ++i) {  // until it has exec'd
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
    for (const auto& p : articula::posix::processes_in(dir))
      if (p.pid == pid && p.name == "sleep") found.push_back(p);
  }
  ::kill(pid, SIGTERM);
  ::waitpid(pid, nullptr, 0);
  fs::remove_all(dir);
  REQUIRE(found.size() == 1);
  CHECK(found[0].cwd == fs::weakly_canonical(dir).string());
  CHECK(fs::path(found[0].exe).filename() == "sleep");
  CHECK(articula::posix::processes_in(dir / "elsewhere").empty());
}

// articula#87: paperboatd, started by the server, that exits while the server runs is reaped, not left a zombie
// (kill(pid, 0) still answers for a zombie until its parent waits for it).
TEST_CASE("a daemon the server started is reaped when it ends, writes to its log, and holds no folder (#87)",
          "[posix]") {
  const fs::path dir = fs::temp_directory_path() / ("articula-posix-daemon-" + std::to_string(getpid()));
  fs::create_directories(dir);
  const fs::path log = dir / "daemon.log";
  const pid_t pid = articula::posix::spawn_daemon("/bin/sh", {"-c", "echo up; echo oops >&2; pwd"}, log.string());
  REQUIRE(pid > 0);
  bool gone = false;
  for (int i = 0; i < 100 && !gone; ++i) {
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
    gone = ::kill(pid, 0) != 0;
  }
  CHECK(gone);
  CHECK(read_text(log) == "up\noops\n/\n");  // not the folder this ran in, which may be deleted
  fs::remove_all(dir);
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

// Running the paperboat CLI: its binary, a command's output or JSON, a process streamed to a log, a free port, whether
// a port listens.

#include "articula/posix.hpp"
#include "ops.hpp"

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <fstream>
#include <future>
#include <iostream>
#include <map>
#include <mutex>
#include <optional>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <string_view>
#include <thread>
#include <vector>

#include <cerrno>
#include <csignal>
#include <cstdio>
#include <cstring>

#ifdef _WIN32
#define NOMINMAX  // windows.h's min/max macros would break std::max
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>  // before anything pulls in windows.h
#include <ws2tcpip.h>

#include <array>
#include <cstdio>

#include "articula/win32.hpp"
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

#include "articula/generate.hpp"
#include "articula/import.hpp"
#include "articula/pst.hpp"
#include "text.hpp"

namespace articula {

namespace {

#ifdef _WIN32
using socklen_t = int;
void close_socket(SOCKET s) { closesocket(s); }
#else
using SOCKET = int;
void close_socket(int fd) { close(fd); }
#endif

}  // namespace

// A free TCP port: bind to 0 and read back what the kernel chose.
int free_port() {
  const SOCKET fd = socket(AF_INET, SOCK_STREAM, 0);
#ifdef _WIN32
  const bool valid = fd != INVALID_SOCKET;
#else
  const bool valid = fd >= 0;
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET;
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socklen_t n = sizeof a;
  const bool ok = valid && bind(fd, reinterpret_cast<sockaddr*>(&a), n) == 0 &&
                  getsockname(fd, reinterpret_cast<sockaddr*>(&a), &n) == 0;
  if (valid) close_socket(fd);
  if (!ok) throw say("articula.msg.no-free-port");
  return ntohs(a.sin_port);
}

// The paperboat CLI: $PAPERBOAT_BIN or the one on PATH. It runs the installed apps' commands too:
// `pack` and `run` are Simplicial's (paperboat app install simplicial).
std::string paperboat_bin() {
  const char* e = std::getenv("PAPERBOAT_BIN");
  return e && *e ? e : "paperboat";
}

// What `paperboat <args>` prints on stdout, or "" when it can't be run. `args` are plain words.
std::string paperboat_output(const std::string& args) {
  std::string out;
#ifdef _WIN32
  // _popen runs `cmd /c <cmd>`, which strips one outer pair of quotes: hence the extra pair.
  const std::string cmd = "\"\"" + paperboat_bin() + "\" " + args + " 2>NUL\"";
  if (FILE* p = _popen(cmd.c_str(), "r")) {
    char line[512];
    while (std::fgets(line, sizeof line, p)) out += line;
    _pclose(p);
  }
#else
  const std::string cmd = "\"" + paperboat_bin() + "\" " + args + " 2>/dev/null";
  if (FILE* p = popen(cmd.c_str(), "r")) {
    char line[512];
    while (std::fgets(line, sizeof line, p)) out += line;
    pclose(p);
  }
#endif
  return out;
}

// The installed paperboat's version, or "" when it can't be run. Cached: About asks once.
std::string paperboat_version() {
  static const std::string version = [] {
    const std::string out = paperboat_output("--version");
    const auto first = out.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return std::string();
    const auto end = out.find_first_of("\r\n", first);
    const std::string text = out.substr(first, end == std::string::npos ? std::string::npos : end - first);
    const auto space = text.find(' ');
    return space == std::string::npos ? text : text.substr(space + 1);
  }();
  return version;
}

// Spawns paperboat in its own session, stdout and stderr to `log`; returns its pid.
// `input`: a file its stdin reads (else nothing; on Windows its text goes as the last argument).
pid_t spawn_paperboat(const std::vector<std::string>& args, const fs::path& log, const fs::path& input) {
  const std::string bin = paperboat_bin();
#ifdef _WIN32
  // its own job (setsid's session): serve_stop ends it and what it started
  std::vector<std::string> argv{bin};
  argv.insert(argv.end(), args.begin(), args.end());
  if (!input.empty()) {
    std::ifstream in(input, std::ios::binary);
    argv.push_back(std::string((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>()));
  }
  const int pid = win32::spawn(argv, {}, log, win32::Err::Same, false);
  if (pid < 0) throw say("articula.msg.cannot-run", {{"program", bin}, {"log", log.string()}});
  return pid;
#else
  std::vector<char*> argv{const_cast<char*>(bin.c_str())};
  for (const auto& a : args) argv.push_back(const_cast<char*>(a.c_str()));
  argv.push_back(nullptr);
  const int fd = open(log.c_str(), O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW, 0644);
  if (fd < 0) throw say("articula.msg.cannot-write", {{"path", log.string()}, {"why", std::strerror(errno)}});
  const pid_t pid = fork();
  if (pid == 0) {
    setsid();
    const int null = open(input.empty() ? "/dev/null" : input.c_str(), O_RDONLY);
    dup2(null, 0);
    dup2(fd, 1);
    dup2(fd, 2);
    // nothing else of the server's: a station that kept its listening socket would hold the
    // server's port after the server is gone
    posix::close_from(3);
    execvp(bin.c_str(), argv.data());
    dprintf(2, "cannot run %s: %s\n", bin.c_str(), std::strerror(errno));
    _exit(127);
  }
  close(fd);
  if (pid < 0) throw say("articula.msg.fork-failed");
  return pid;
#endif
}

// Runs paperboat to the end; its exit code (127: it could not be started).
// `timeout` (0: none): past it, it and what it started are ended and the answer is -2 (a lock its holder never lets go).
int run_paperboat(const std::vector<std::string>& args, const fs::path& log, const fs::path& input,
                  std::chrono::milliseconds timeout) {
  const pid_t pid = spawn_paperboat(args, log, input);
#ifdef _WIN32
  if (timeout.count() == 0) return win32::wait(pid);
  auto done = std::async(std::launch::async, [pid] { return win32::wait(pid); });
  if (done.wait_for(timeout) == std::future_status::ready) return done.get();
  win32::kill_tree(pid);
  done.get();
  return -2;
#else
  int st = 0;
  const auto end = std::chrono::steady_clock::now() + timeout;
  while (timeout.count() > 0 && waitpid(pid, &st, WNOHANG) == 0) {
    if (std::chrono::steady_clock::now() >= end) {
      kill(-pid, SIGKILL);  // its own session (setsid): it and what it started
      waitpid(pid, &st, 0);
      return -2;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
  }
  if (timeout.count() == 0) waitpid(pid, &st, 0);
  return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
#endif
}

namespace {

// Runs a program with its output going to `log` and to `on_line` as it arrives, so a slow build
// shows why it is slow while it runs (a packed archive reports its progress too).
int run_process_streaming(const std::string& bin, const std::vector<std::string>& args, const fs::path& log,
                          const std::function<void(const std::string&)>& on_line, std::stop_token stop) {
#ifdef _WIN32
  std::vector<std::string> command{bin};
  command.insert(command.end(), args.begin(), args.end());
  void* pipe = nullptr;
  const int pid = win32::spawn_piped(command, &pipe);
  if (pid < 0) return 127;  // could not be started, as exec failing in the child
  const std::stop_callback on_stop(stop, [pid] { win32::kill_tree(pid); });  // its pipe then ends, below
  std::ofstream out(log, std::ios::binary | std::ios::trunc);
  std::string pending;
  for (std::string chunk; win32::read_pipe(pipe, chunk);) {
    out.write(chunk.data(), static_cast<std::streamsize>(chunk.size()));
    out.flush();
    pending += chunk;
    for (std::size_t at; (at = pending.find('\n')) != std::string::npos;) {
      std::string line = pending.substr(0, at);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      on_line(line);
      pending.erase(0, at + 1);
    }
  }
  win32::close_pipe(pipe);
  if (!pending.empty()) on_line(pending);
  return win32::wait(pid);
#else
  std::vector<char*> argv{const_cast<char*>(bin.c_str())};
  for (const auto& a : args) argv.push_back(const_cast<char*>(a.c_str()));
  argv.push_back(nullptr);
  int fds[2];
  if (posix::pipe_cloexec(fds) != 0) throw say("articula.msg.pipe-failed");
  const pid_t pid = fork();
  if (pid == 0) {
    setsid();
    const int null = open("/dev/null", O_RDONLY);
    dup2(null, 0);
    dup2(fds[1], 1);
    dup2(fds[1], 2);
    posix::close_from(3);
    execvp(bin.c_str(), argv.data());
    dprintf(2, "cannot run %s: %s\n", bin.c_str(), std::strerror(errno));
    _exit(127);
  }
  close(fds[1]);
  if (pid < 0) {
    close(fds[0]);
    throw say("articula.msg.fork-failed");
  }
  std::ofstream out(log, std::ios::binary | std::ios::trunc);
  std::string pending;
  std::array<char, 8192> buf{};
  // Asked to stop (the server is ending, a person stops an export), the program and what it started are told to end, and
  // their last words are still read. They are told again every few seconds: macOS misses a program that is being started
  // at that moment. What still goes after half a minute is killed. The group is theirs until the program is waited for.
  using Clock = std::chrono::steady_clock;
  std::optional<Clock::time_point> asked, told;
  bool killed = false;
  for (ssize_t n;;) {
    if (stop.stop_requested() && !killed) {
      const auto now = Clock::now();
      if (!asked) asked = now;
      killed = now - *asked > std::chrono::seconds(30);
      if (killed || !told || now - *told > std::chrono::seconds(3)) {
        kill(-pid, killed ? SIGKILL : SIGTERM);
        told = now;
      }
    }
    pollfd waiting{fds[0], POLLIN, 0};
    const int ready = poll(&waiting, 1, 200);
    if (ready == 0 && killed) break;  // held open by something outside the group: not waited for
    if (ready == 0 || (ready < 0 && errno == EINTR)) continue;
    if ((n = read(fds[0], buf.data(), buf.size())) <= 0) break;
    out.write(buf.data(), n);
    out.flush();
    pending.append(buf.data(), static_cast<std::size_t>(n));
    for (std::size_t at; (at = pending.find('\n')) != std::string::npos;) {
      on_line(pending.substr(0, at));
      pending.erase(0, at + 1);
    }
  }
  close(fds[0]);
  if (!pending.empty()) on_line(pending);
  int st = 0;
  waitpid(pid, &st, 0);
  return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
#endif
}

}  // namespace

int run_paperboat_streaming(const std::vector<std::string>& args, const fs::path& log,
                            const std::function<void(const std::string&)>& on_line, std::stop_token stop) {
  return run_process_streaming(paperboat_bin(), args, log, on_line, std::move(stop));
}

// The CLI's --json answer at the end of what it said (stdout and stderr share the log): on one line, or pretty-printed over
// many (paperboat 0.3.1 writes dump(2): QA A), its first line starting at the margin with { or [. What it said before
// (on stderr) comes first and is skipped. Discarded when there is none.
json json_at_end(const std::vector<std::string>& lines) {
  for (std::size_t i = lines.size(); i-- > 0;) {
    if (lines[i].empty() || (lines[i][0] != '{' && lines[i][0] != '[')) continue;
    std::string text;
    for (std::size_t k = i; k < lines.size(); ++k) text += lines[k] + "\n";
    if (json j = json::parse(text, nullptr, false); !j.is_discarded()) return j;
  }
  return json(json::value_t::discarded);
}

// The last lines of a log, for an error the user can act on.
std::string log_tail(const fs::path& log, std::size_t lines) {
  std::ifstream f(log);
  std::vector<std::string> all;
  for (std::string l; std::getline(f, l);) all.push_back(l);
  std::string out;
  for (std::size_t i = all.size() > lines ? all.size() - lines : 0; i < all.size(); ++i) out += all[i] + "\n";
  return out;
}

Said paperboat_failed(const std::string& what, int code, const fs::path& log, bool kept) {
  const std::string tail = kept ? log_tail(log) : trim(log_tail(log));
  return say("articula.msg.paperboat-failed",
             {{"what", what},
              {"code", std::to_string(code)},
              {"hint", code == 127 ? "; is paperboat on PATH or PAPERBOAT_BIN set?" : ""},
              {"said", tail.empty() ? "" : ":\n" + tail},
              {"log", kept ? "full log: " + log.string() : ""}});
}

// The station module, built in Paperboat's build image by `paperboat module build` (paperboat#300): no compiler or
// CMake on this host, only podman or docker, which omc needs here anyway (on a Mac, podman with its virtual machine: paperboat
// says when it has none, and the page's key makes it).
ModuleBuild build_station_module(const fs::path& station, const fs::path& log,
                                 const std::function<void(const std::string&)>& on_line, std::stop_token stop) {
  // what paperboat said: its last "paperboat: …" line, the cause and its fix (no podman or docker: install one; podman
  // with no machine yet, on a Mac: `paperboat runtime machine init`, the words are paperboat's). Not
  // the log's last line, which may be another's (the daemon's "(… no backend can run …)" after it)
  std::string said;
  const int code = run_paperboat_streaming(
      {"module", "build", station.string()}, log,
      [&](const std::string& line) {
        if (line.starts_with("paperboat: ")) said = line.substr(11);
        if (on_line) on_line(line);
      },
      std::move(stop));
  if (code == 0 && fs::is_regular_file(station / "build-wasm" / "station.wasm") &&
      fs::is_regular_file(station / "build-wasm" / "station.wasm.json"))
    return {true, ""};
  std::error_code ec;
  fs::remove_all(station / "build-wasm", ec);  // nothing half-built is packed
  while (!said.empty() && (said.back() == '\n' || said.back() == '\r')) said.pop_back();
  if (code == 127) said = "paperboat can't be run (is it on PATH, or PAPERBOAT_BIN set?)";
  if (said.empty()) {
    const std::string tail = trim(log_tail(log));
    said = "its build failed" + (tail.empty() ? "" : ":\n" + tail);
  }
  return {false, "no station module: " + said};
}

bool listening(int port) {
  const SOCKET fd = socket(AF_INET, SOCK_STREAM, 0);
#ifdef _WIN32
  const bool valid = fd != INVALID_SOCKET;
#else
  const bool valid = fd >= 0;
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET;
  a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  a.sin_port = htons(static_cast<uint16_t>(port));
  const bool ok = valid && connect(fd, reinterpret_cast<sockaddr*>(&a), sizeof a) == 0;
  if (valid) close_socket(fd);
  return ok;
}

// A folder as one shell word for paperboat_output: absolute (~ is the home folder), never an option.
// POSIX: single quotes, each ' as '\''. Windows: double quotes; cmd can't escape " and expands %, so
// those are refused.
std::string quoted_folder(const std::string& given) {
  const std::string folder =
      given == "~" || given.starts_with("~/") || given.starts_with("~\\") ? user_path(given).string() : given;
  if (folder.empty() || folder[0] == '-' || !fs::path(folder).is_absolute())
    throw say("articula.msg.not-absolute", {{"path", folder}});
#ifdef _WIN32
  if (folder.find_first_of("\"%\r\n") != std::string::npos) throw say("articula.msg.folder-quote");
  // the CLI's argv parser reads \" as a quote: double the trailing backslashes (C:\ is "C:\\")
  const auto last = folder.find_last_not_of('\\');
  return "\"" + folder + std::string(folder.size() - (last == std::string::npos ? 0 : last + 1), '\\') + "\"";
#else
  std::string q = "'";
  for (const char c : folder) q += c == '\'' ? std::string("'\\''") : std::string(1, c);
  return q + "'";
#endif
}

// `paperboat <args> --json`'s object, or its error thrown; `what` names the command for the messages.
json paperboat_json(const std::string& args, const std::string& what) {
  json out;
  try {
    out = json::parse(paperboat_output(args + " --json"));
  } catch (const json::exception&) {
    throw say("articula.msg.paperboat-missing", {{"what", what}});
  }
  if (!out.is_object()) throw say("articula.msg.paperboat-said", {{"why", "paperboat " + what + " failed"}});
  if (out.contains("error"))
    throw say("articula.msg.paperboat-said",
              {{"why", out["error"].is_string() ? out["error"].get<std::string>() : wire(out["error"])}});
  return out;
}

// The hub's other apps (paperboat-ui#129): the installed ones and the types each opens (`paperboat app list`, apps.toml
// `opens`), what runs now (`paperboat session list`, Switch app…), [] without the CLI; and another app's page on the
// workspace at one of its files (`paperboat app open <app> <root> --no-open`, `?open=<path in it>`).
json cli_list(const std::string& args) {
  try {
    const json list = json::parse(paperboat_output(args + " --json"));
    return list.is_array() ? list : json::array();
  } catch (const std::exception&) {
    return json::array();
  }
}

// ── The shared store under $PAPERBOAT_HOME (as paperboat/src/lib/paths.cpp): recent.json, settings.json.

fs::path paperboat_home() {
  const auto env = [](const char* key) {
    const char* v = std::getenv(key);
    return std::string(v ? v : "");
  };
  if (const auto v = env("PAPERBOAT_HOME"); !v.empty()) return v;
#ifdef _WIN32
  if (const auto v = env("LOCALAPPDATA"); !v.empty()) return fs::path(v) / "paperboat";
#endif
  if (const auto v = env("XDG_DATA_HOME"); !v.empty()) return fs::path(v) / "paperboat";
  return fs::path(env("HOME")) / ".local" / "share" / "paperboat";
}

}  // namespace articula

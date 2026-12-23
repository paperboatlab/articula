#pragma once

// Articula in a shared hub (`paperboat share <hub>`): the share's own Node part runs this server with a token and passes
// on what people's pages ask. Everybody who comes through it is a guest, the host too. What a guest may do is listed in
// shared.cpp; what isn't listed there is the host's.

#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "ops.hpp"

namespace articula {

// Every request and upgrade of a shared server carries the token here, and so does what it tells the share's writer.
inline constexpr const char* kSharedHeader = "X-Articula-Shared";

struct Shared {
  std::string token;     // ARTICULA_SHARED_TOKEN
  bool run = false;      // ARTICULA_SHARED_RUN=1: the host allows running code (`--run-code`)
  std::string hold_url;  // ARTICULA_HOLD_URL: where the writer of the live text is told to wait
  fs::path root;         // the hub's folder as the disk has it: the workspace for as long as the server runs
  std::vector<std::string> home = {};  // the host's home, each way it is written
};

// This start's, from the environment; none without a token: the desktop.
std::optional<Shared> shared_from_env(const fs::path& root);

// Whether this server is a shared one: everybody who asks it is a guest.
bool shared_server();

// Whether this start is a shared one whose guests may not run code.
bool guests_may_not_run();

// Whether `given` is the token, told in the same time whichever letter is wrong.
bool token_matches(const Shared& shared, std::string_view given);

// A guest's request on the socket ({id, op, …}): throws the refusal (a Said) when a guest may not have it; else whether
// it can write a .mo file of the hub, so it runs with the writer held.
bool guest_op(const Shared& shared, const json& request);

// The ops the table has a row for.
std::vector<std::string> guest_rows();

// A guest's request over HTTP: the app's own files, the preview of a hub file (`name`: /api/file's path, unescaped)
// and the screenshots. Throws the refusal for anything else.
void guest_http(const Shared& shared, std::string_view method, std::string_view path, const std::string& name = {});

// What of an op's result a guest gets: `recent` keeps the hub's own entries, without the host's home.
json guest_result(const Shared& shared, const std::string& op, json result);

// Whether an omc expression only reads: one call of a reading function whose arguments are names, numbers and strings.
bool reads_only(std::string_view expr);

// A guest sees paths from the hub's root only: the hub's folder is /<its name> to them, and the host's home ~.
// A request with the hub's folder where its paths name /<its name>; nothing that goes into a file is touched.
json host_paths(const Shared& shared, json request);
std::string host_path(const Shared& shared, std::string path);  // one path, over HTTP
// What goes to a guest, without the host's paths. `op`: whose reply it is, so that a file's own text goes as it is.
json guest_paths(const Shared& shared, json message, std::string_view op = {});

// What omc has read of the hub's files, by their bytes. What a guest types reaches the disk through the writer of the
// live text, which omc knows nothing of: what changed is loaded again before it is read.
class Loaded {
 public:
  explicit Loaded(fs::path root) : root_(std::move(root)) {}
  // omc is about to load `file`: a package.mo reads every .mo file in its folder too.
  void reading(const fs::path& file);
  // Loads again each file of the hub whose bytes changed since omc read it. Text that doesn't parse leaves the last
  // good classes loaded.
  void refresh(Omc& omc);

 private:
  struct File {
    fs::file_time_type time;
    std::uintmax_t size = 0;
    std::size_t bytes = 0;  // their hash
  };
  static std::optional<File> read(const fs::path& file);
  fs::path root_;
  std::mutex refreshing_, mutex_;  // refreshing_: whoever comes meanwhile reads only once it is all loaded
  std::map<fs::path, File> files_;
};

// The writer of the live text, held while an op writes files: {"held":true} to it before, and {"held":false} on every way
// out of a `true` it took. It counts them, so ops side by side each hold it.
class Held {
 public:
  explicit Held(const Shared& shared);  // throws when the writer can't be told: then nothing is written
  ~Held();
  Held(const Held&) = delete;
  Held& operator=(const Held&) = delete;
  // A model file the op renamed or moved: said with the release, paths from the hub's root.
  void moved(const fs::path& from, const fs::path& to);

 private:
  const Shared& shared_;
  json moved_ = json::array();
};

}  // namespace articula

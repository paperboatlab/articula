#pragma once

// Articula in a shared hub (`paperboat share <hub>`): the share's own Node part runs this server with a token and passes
// on what people's pages ask. Everybody who comes through it is a guest, the host too. What a guest may do is listed in
// shared.cpp; what isn't listed there is the host's.

#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "ops.hpp"

namespace articula {

// Every request and upgrade of a shared server carries the token here, and so does what it tells the share's writer.
inline constexpr const char* kSharedHeader = "X-Articula-Shared";

struct Shared {
  std::string token;  // ARTICULA_SHARED_TOKEN
  bool run = false;   // ARTICULA_SHARED_RUN=1: the host allows running code; the front's word on each person goes first
  std::string hold_url;  // ARTICULA_HOLD_URL: where the writer of the live text is told to wait
  fs::path root;         // the hub's folder as the disk has it: the workspace for as long as the server runs
  std::vector<std::string> home = {};  // the host's home, each way it is written
  // ARTICULA_LIVE_WRITES: where the writer of the live text says what it wrote, one JSON line each
  std::string live_writes = {};
};

// This start's, from the environment; none without a token: the desktop.
std::optional<Shared> shared_from_env(const fs::path& root);

// Whether this server is a shared one: everybody who asks it is a guest.
bool shared_server();

// While one is in scope, this thread answers somebody who may run code in the hub (true) or may only edit it (false);
// none: as the share's one word says (Shared::run). handle() makes one of Person::may_run.
class Asking {
 public:
  explicit Asking(std::optional<bool> may_run);
  ~Asking();
  Asking(const Asking&) = delete;
  Asking& operator=(const Asking&) = delete;

 private:
  std::optional<bool> before_;
};

// Whether this server is shared and who this thread answers may not run code.
bool guests_may_not_run();

// Whether this server is shared and who this thread answers may run code: what they allow is kept for the share.
bool guests_may_run();

// Whether the share's front still says that `who` is signed in, with the sign-in they asked with, and may run code:
// asked as their run's turn comes, as that may have ended while it waited. True where there is no front to ask.
bool still_may_run(const Shared& shared, const Person& who);

// Whether the front says that no more, asked while their run goes, which then ends. No answer says nothing.
bool may_go_on(const Shared& shared, const Person& who);

// Where the writer of the live text says what it wrote (Shared::live_writes); "" on the desktop.
std::string live_writes_path();

// Whether `given` is the token, told in the same time whichever letter is wrong.
bool token_matches(const Shared& shared, std::string_view given);

// A guest's request on the socket ({id, op, …}): throws the refusal (a Said) when a guest may not have it; else whether
// it can write a .mo file of the hub, so it runs with the writer held.
bool guest_op(const Shared& shared, const json& request);

// Whether `at`, a file of the shared hub, is one only the host writes: in the hub's packages or in a hub inside it.
bool only_the_hosts(const Shared& shared, const fs::path& at);

// The ops the table has a row for.
std::vector<std::string> guest_rows();

// A guest's request over HTTP: the app's own files, the preview of a hub file (`name`: /api/file's path, unescaped),
// the meshes of a run and the screenshots. Throws the refusal for anything else.
void guest_http(const Shared& shared, std::string_view method, std::string_view path, const std::string& name = {});

// The folders of the hub that a guest writes nothing in, by their paths from its root: its packages, and a hub inside it.
// Throws while hub.toml can't be read. A hub made inside it counts within three seconds.
std::vector<std::string> hosts_places(const Shared& shared);

// What of an op's result a guest gets: `recent` keeps the hub's own entries, without the host's home; `examples` those
// of Paperboat and of the hub; `packages` the libraries a guest may hear of (`loaded`: the classes omc holds).
json guest_result(const Shared& shared, const std::string& op, json result, const std::set<std::string>& loaded = {});

// What of a push to every page a guest hears: a change of the libraries for those they may hear of; of the container
// engine which engine or runtime, and how it is going. None: nothing of it is theirs.
std::optional<json> guest_news(const Shared& shared, json message, const std::set<std::string>& loaded = {});

// Whether an omc expression only reads: one call of a reading function whose arguments are names, numbers and strings.
bool reads_only(std::string_view expr);

// A guest sees paths from the hub's root only: the hub's folder is /<its name> to them, and the host's home ~.
// A request with the hub's folder where its paths name /<its name>; nothing that goes into a file is touched.
json host_paths(const Shared& shared, json request);
std::string host_path(const Shared& shared, std::string path);  // one path, over HTTP
// What goes to a guest, without the host's paths. `op`: whose reply it is, so that a file's own text goes as it is.
json guest_paths(const Shared& shared, json message, std::string_view op = {});

// What the writer of the live text is told of a file or folder, by full paths, empty for none. Renamed or moved: `from`
// and `to`. Put in the trash as `entry`: `from`. Back from it: `from`, where it was, and `to`. Deleted for good: neither.
struct Moved {
  fs::path from, to;
  std::string entry;
};
// As it is said to the writer: [from, to], or [from, to, entry] of the trash, paths from `root`, null for none. A move onto
// itself is none.
json moved_said(const fs::path& root, const std::vector<Moved>& moved);

// The writer of the live text, held while an op writes files: {"held":true} to it before, and {"held":false} on every way
// out of a `true` it took. It counts them, so ops side by side each hold it.
class Held {
 public:
  explicit Held(const Shared& shared);  // throws when the writer can't be told: then nothing is written
  ~Held();
  Held(const Held&) = delete;
  Held& operator=(const Held&) = delete;
  // What the op did to files, said with the release as moved_said has it. `by`: who asked, said of what concerns the
  // trash.
  void moved(const std::vector<Moved>& moved, const std::string& by);

 private:
  const Shared& shared_;
  json moved_ = json::array();
  std::string by_;
};

}  // namespace articula

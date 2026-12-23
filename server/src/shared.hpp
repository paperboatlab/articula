#pragma once

// Articula in a shared hub (`paperboat share <hub>`): the share's own Node part runs this server with a token and passes
// on what people's pages ask. Everybody who comes through it is a guest, the host too. What a guest may do is listed in
// shared.cpp; what isn't listed there is the host's.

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
};

// This start's, from the environment; none without a token: the desktop.
std::optional<Shared> shared_from_env(const fs::path& root);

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

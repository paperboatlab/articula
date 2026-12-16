#pragma once

#include <string>
#include <string_view>

namespace articula {

// What a save writes into a .mo file that is there (#414): `file` with its class `model` replaced by the one in
// `saved` (omc's text for that class alone), and every other byte as it was: other classes, what stands between
// them, the `within` line, a BOM. The new class takes the file's CRLF. Throws `articula.msg.save-unplaced` when the
// file can't be told apart into its classes or holds no such class, and `articula.msg.save-comment` when omc moved a
// comment of the class out of it: writing then would lose something.
std::string with_class(std::string_view file, std::string_view saved, std::string_view model, std::string_view path);

}  // namespace articula

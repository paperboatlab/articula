#include "articula/pst.hpp"

#include <cstddef>
#include <memory>
#include <string_view>

#include <miniz.h>

namespace articula {

std::map<std::string, std::string> read_pst(const std::filesystem::path& pst,
                                            const std::function<bool(const std::string& name)>& wanted) {
  const std::string file = pst.string();
  mz_zip_archive zip{};
  if (!mz_zip_reader_init_file(&zip, file.c_str(), 0))
    throw PstError(file + " isn't a station package (.pst): not a zip");
  const std::unique_ptr<mz_zip_archive, decltype(&mz_zip_reader_end)> close(&zip, &mz_zip_reader_end);
  constexpr std::size_t kMax = std::size_t{64} << 20;
  std::map<std::string, std::string> out;
  bool package = false;
  const mz_uint count = mz_zip_reader_get_num_files(&zip);
  for (mz_uint i = 0; i < count; ++i) {
    mz_zip_archive_file_stat st{};
    if (!mz_zip_reader_file_stat(&zip, i, &st)) throw PstError(file + " can't be read member by member");
    const std::string name = st.m_filename;
    const std::filesystem::path p(name);
    if (p.is_absolute() || name.starts_with('/') || name.starts_with('\\') || name.find(':') != std::string::npos)
      throw PstError(file + " has a member outside the package (" + name + ")");
    for (const auto& part : p)
      if (part == "..") throw PstError(file + " has a member outside the package (" + name + ")");
    if (name == "PACKAGE.json") package = true;
    if (st.m_is_directory || !wanted(name)) continue;
    if (st.m_uncomp_size > kMax) throw PstError(file + ": " + name + " is bigger than 64 MiB");
    std::string bytes(static_cast<std::size_t>(st.m_uncomp_size), '\0');
    if (!mz_zip_reader_extract_to_mem(&zip, i, bytes.data(), bytes.size(), 0)) {
      const mz_zip_error e = mz_zip_get_last_error(&zip);  // none said: the member's data is damaged (QA 0.4.0 N2)
      throw PstError(
          file + ": " + name +
          (e == MZ_ZIP_NO_ERROR ? " is damaged" : std::string(" can't be read (") + mz_zip_get_error_string(e) + ")"));
    }
    out[name] = std::move(bytes);
  }
  if (!package) throw PstError(file + " isn't a station package (.pst): no PACKAGE.json");
  return out;
}

}  // namespace articula

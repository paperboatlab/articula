cmake_minimum_required(VERSION 3.25)
# The version is written once, in package.json: the page and this build both read it there.
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../package.json" ARTICULA_PACKAGE_JSON)
string(JSON ARTICULA_PACKAGE_VERSION GET "${ARTICULA_PACKAGE_JSON}" version)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${CMAKE_CURRENT_SOURCE_DIR}/../package.json")
project(articula VERSION ${ARTICULA_PACKAGE_VERSION} LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(ARTICULA_BUILD_TESTS "Build Catch2 tests" ON)

include(FetchContent)
include(cmake/pins.cmake)  # what it downloads, and from where (CI: a cache)
pinned_url(json_url JSON)
FetchContent_Declare(nlohmann_json SYSTEM
  URL ${json_url}
  URL_HASH SHA256=${PIN_JSON_SHA256}
  FIND_PACKAGE_ARGS 3.11)
pinned_url(toml_url TOML)
FetchContent_Declare(tomlplusplus
  URL ${toml_url}
  URL_HASH SHA256=${PIN_TOML_SHA256}
  FIND_PACKAGE_ARGS 3.4)

set(USE_TLS OFF CACHE BOOL "" FORCE)
set(USE_ZLIB OFF CACHE BOOL "" FORCE)
set(IXWEBSOCKET_INSTALL OFF CACHE BOOL "" FORCE)
pinned_url(ixwebsocket_url IXWEBSOCKET)
# A changed patch reaches a build folder that has the one before: the folder is configured again, and the source is
# unpacked and patched in a folder named after the patch. In the one before, it would find what that patch wrote.
set(ixwebsocket_patch ${CMAKE_CURRENT_SOURCE_DIR}/cmake/patch-ixwebsocket.cmake)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${ixwebsocket_patch})
file(SHA256 ${ixwebsocket_patch} ixwebsocket_patch_id)
string(SUBSTRING ${ixwebsocket_patch_id} 0 8 ixwebsocket_patch_id)
FetchContent_Declare(ixwebsocket SYSTEM
  URL ${ixwebsocket_url}
  URL_HASH SHA256=${PIN_IXWEBSOCKET_SHA256}
  SOURCE_DIR ${FETCHCONTENT_BASE_DIR}/ixwebsocket-src-${ixwebsocket_patch_id}
  PATCH_COMMAND ${CMAKE_COMMAND} -P ${ixwebsocket_patch})

FetchContent_MakeAvailable(nlohmann_json tomlplusplus ixwebsocket)

# From paperboat at PAPERBOAT_COMMIT (cmake/pins.cmake): paperboat::files, a file of the folder or hub is opened and put in
# place beneath it, paperboat::local, whose program a connection to the server is, paperboat::trash, the trash every
# Paperboat app shares, paperboat::shares, the running share of a hub, paperboat::pbr, by which the page's requests
# go to Paperboat's results service, and paperboat::session, this server's session in paperboatd's list of what runs.
# -DFETCHCONTENT_SOURCE_DIR_PAPERBOAT_SRC=<a paperboat checkout> builds another.
pinned_url(paperboat_url PAPERBOAT)
FetchContent_Declare(paperboat_src SYSTEM
  URL ${paperboat_url}
  URL_HASH SHA256=${PIN_PAPERBOAT_SHA256}
  SOURCE_SUBDIR src/files)
FetchContent_MakeAvailable(paperboat_src)
add_subdirectory(${paperboat_src_SOURCE_DIR}/src/local ${paperboat_src_BINARY_DIR}-local SYSTEM)
add_subdirectory(${paperboat_src_SOURCE_DIR}/src/session ${paperboat_src_BINARY_DIR}-session SYSTEM)
add_subdirectory(${paperboat_src_SOURCE_DIR}/src/trash ${paperboat_src_BINARY_DIR}-trash SYSTEM)
# cpp-httplib, which src/shares declares too: declared here first, so that it comes from the kept copy
pinned_url(httplib_url HTTPLIB)
FetchContent_Declare(paperboat_httplib
  URL ${httplib_url}
  URL_HASH SHA256=${PIN_HTTPLIB_SHA256}
  DOWNLOAD_EXTRACT_TIMESTAMP ON
  SOURCE_SUBDIR "cmake/do-not-build")
add_subdirectory(${paperboat_src_SOURCE_DIR}/src/shares ${paperboat_src_BINARY_DIR}-shares SYSTEM)
# miniz (MIT), its amalgamated release, which src/pbr declares too: the same
pinned_url(miniz_url MINIZ)
FetchContent_Declare(paperboat_miniz
  URL ${miniz_url}
  URL_HASH SHA256=${PIN_MINIZ_SHA256}
  DOWNLOAD_EXTRACT_TIMESTAMP ON
  SOURCE_SUBDIR "cmake/do-not-build")
add_subdirectory(${paperboat_src_SOURCE_DIR}/src/pbr ${paperboat_src_BINARY_DIR}-pbr SYSTEM)
# The program's one miniz is that library's, built with the functions for zips: a .pst is one (export --from-pst,
# articula#186)
FetchContent_GetProperties(paperboat_miniz)
set_property(TARGET paperboat_pbr_miniz PROPERTY COMPILE_DEFINITIONS MINIZ_NO_ZLIB_COMPATIBLE_NAMES)
add_library(articula_miniz INTERFACE)
target_include_directories(articula_miniz SYSTEM INTERFACE ${paperboat_miniz_SOURCE_DIR})
target_compile_definitions(articula_miniz INTERFACE MINIZ_NO_ZLIB_COMPATIBLE_NAMES)
target_link_libraries(articula_miniz INTERFACE paperboat::pbr)

add_library(articula_warnings INTERFACE)
if(MSVC)
  target_compile_options(articula_warnings INTERFACE /W4 /permissive-)
else()
  # a number that changes sign on the way is an error: Clang's -Wconversion says it and GCC's leaves it out in C++, so a
  # line would pass here and stop a build with Clang. Headers from outside are SYSTEM ones, which say nothing.
  target_compile_options(articula_warnings INTERFACE -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Werror=sign-conversion)
endif()

# The Modelica library of boards, carried in the server: rig.cpp writes it where omc reads
set(boards_library ${CMAKE_CURRENT_SOURCE_DIR}/modelica/PaperboatHardware)
file(READ ${boards_library}/package.mo ARTICULA_BOARDS_PACKAGE)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${boards_library}/package.mo)
configure_file(src/boards_library.hpp.in generated/boards_library.hpp @ONLY)

add_library(articula_lib
  src/omc.cpp
  src/guard.cpp
  src/allow.cpp
  src/named.cpp
  src/screen.cpp
  src/search_parts.cpp
  src/connectors.cpp
  src/icon.cpp
  src/seticon.cpp
  src/generate.cpp
  src/pst.cpp
  src/server.cpp
  src/live_share.cpp
  src/paperboat_cli.cpp
  src/workspace.cpp
  src/examples.cpp
  src/packages.cpp
  src/files.cpp
  src/git.cpp
  src/model.cpp
  src/simulate.cpp
  src/shape_files.cpp
  src/export.cpp
  src/write.cpp
  src/splice.cpp
  src/uses.cpp
  src/draw.cpp
  src/shared.cpp
  src/guest_list.cpp
  src/runs.cpp
  src/columns.cpp
  src/kept.cpp
  src/pins.cpp
  src/partial.cpp
  src/run_log.cpp
  src/results.cpp
  src/run_file.cpp
  src/stops.cpp
  src/boards.cpp
  src/rig.cpp
)
target_include_directories(articula_lib PUBLIC include PRIVATE ${CMAKE_CURRENT_BINARY_DIR}/generated)
if(APPLE)  # Apple's libc++ keeps std::jthread and std::stop_token (omc.hpp) behind this flag, as paperboat's
  target_compile_options(articula_lib PUBLIC -fexperimental-library)
  target_link_options(articula_lib PUBLIC -fexperimental-library)
endif()
target_link_libraries(articula_lib
  PUBLIC nlohmann_json::nlohmann_json paperboat::files paperboat::trash
  PRIVATE ixwebsocket tomlplusplus::tomlplusplus paperboat::local paperboat::session paperboat::shares paperboat::pbr
          articula_miniz articula_warnings ${CMAKE_DL_LIBS}
)
if(WIN32)
  # processes and the environment on Windows; the POSIX code stays in place
  target_sources(articula_lib PRIVATE src/win32.cpp)
  target_link_libraries(articula_lib PRIVATE ws2_32)
  # std::getenv and friends: the server reads, never keeps, what they return
  target_compile_definitions(articula_lib PRIVATE _CRT_SECURE_NO_WARNINGS)
endif()

add_executable(articula-server src/main.cpp)
target_compile_definitions(articula_lib PRIVATE ARTICULA_VERSION="${PROJECT_VERSION}") # a results file says who wrote it
target_compile_definitions(articula-server PRIVATE ARTICULA_VERSION="${PROJECT_VERSION}")
target_link_libraries(articula-server PRIVATE articula_lib articula_warnings)

# Install or copy binary to bin/
install(TARGETS articula-server RUNTIME DESTINATION bin)

if(ARTICULA_BUILD_TESTS)
  enable_testing()
  pinned_url(catch2_url CATCH2)
  FetchContent_Declare(Catch2 SYSTEM
    URL ${catch2_url}
    URL_HASH SHA256=${PIN_CATCH2_SHA256}
    FIND_PACKAGE_ARGS 3)
  FetchContent_MakeAvailable(Catch2)

  add_executable(articula_tests
    tests/cli_test.cpp
    tests/engine_test.cpp
    tests/examples_test.cpp
    tests/files_test.cpp
    tests/git_test.cpp
    tests/guard_test.cpp
    tests/allow_test.cpp
    tests/boards_test.cpp
    tests/generate_test.cpp
    tests/http_test.cpp
    tests/live_share_test.cpp
    tests/icon_test.cpp
    tests/kept_test.cpp
    tests/pins_test.cpp
    tests/partial_test.cpp
    tests/model_ops_test.cpp
    tests/omc_test.cpp
    tests/own_folders.cpp
    tests/packages_test.cpp
    tests/posix_test.cpp
    tests/results_test.cpp
    tests/rig_test.cpp
    tests/run_file_test.cpp
    tests/run_log_test.cpp
    tests/search_parts_test.cpp
    tests/station_test.cpp
    tests/streamed_answer_test.cpp
    tests/workspace_test.cpp
    tests/write_test.cpp
    tests/splice_test.cpp
    tests/uses_test.cpp
    tests/draw_test.cpp
    tests/shared_test.cpp
    tests/shape_files_test.cpp
  )
  target_compile_definitions(articula_tests PRIVATE
    ARTICULA_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/tests/data"
    ARTICULA_MODELICA="${CMAKE_CURRENT_SOURCE_DIR}/modelica"
    PAPERBOAT_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/tests/data"
    ARTICULA_SANDBOX="${CMAKE_CURRENT_SOURCE_DIR}/../scripts/sandbox.sh"
    ARTICULA_SERVER_BIN="$<TARGET_FILE:articula-server>")
  add_dependencies(articula_tests articula-server)
  target_link_libraries(articula_tests PRIVATE articula_lib articula_miniz ixwebsocket tomlplusplus::tomlplusplus Catch2::Catch2WithMain articula_warnings
    paperboat_httplib)  # live_share_test.cpp's stand-in for a share
  include(Catch)
  catch_discover_tests(articula_tests)
endif()

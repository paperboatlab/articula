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
FetchContent_Declare(nlohmann_json
  URL https://github.com/nlohmann/json/releases/download/v3.12.0/json.tar.xz
  FIND_PACKAGE_ARGS 3.11)
FetchContent_Declare(tomlplusplus
  URL https://github.com/marzer/tomlplusplus/archive/refs/tags/v3.4.0.tar.gz
  FIND_PACKAGE_ARGS 3.4)

set(USE_TLS OFF CACHE BOOL "" FORCE)
set(USE_ZLIB OFF CACHE BOOL "" FORCE)
set(IXWEBSOCKET_INSTALL OFF CACHE BOOL "" FORCE)
FetchContent_Declare(ixwebsocket SYSTEM
  URL https://github.com/machinezone/IXWebSocket/archive/refs/tags/v12.1.0.tar.gz)

FetchContent_MakeAvailable(nlohmann_json tomlplusplus ixwebsocket)

# miniz (MIT), its amalgamated release: reads a .pst, a zip (export --from-pst, articula#186)
FetchContent_Declare(miniz
  URL https://github.com/richgel999/miniz/releases/download/3.0.2/miniz-3.0.2.zip
  URL_HASH SHA256=ada38db0b703a56d3dd6d57bf84a9c5d664921d870d8fea4db153979fb5332c5)
FetchContent_MakeAvailable(miniz)
enable_language(C)
add_library(articula_miniz STATIC ${miniz_SOURCE_DIR}/miniz.c)
target_include_directories(articula_miniz SYSTEM PUBLIC ${miniz_SOURCE_DIR})
target_compile_definitions(articula_miniz PUBLIC MINIZ_NO_ZLIB_COMPATIBLE_NAMES)
set_target_properties(articula_miniz PROPERTIES POSITION_INDEPENDENT_CODE ON)

add_library(articula_warnings INTERFACE)
if(MSVC)
  target_compile_options(articula_warnings INTERFACE /W4 /permissive-)
else()
  target_compile_options(articula_warnings INTERFACE -Wall -Wextra -Wpedantic -Wshadow -Wconversion)
endif()

add_library(articula_lib
  src/omc.cpp
  src/guard.cpp
  src/allow.cpp
  src/screen.cpp
  src/connectors.cpp
  src/icon.cpp
  src/seticon.cpp
  src/generate.cpp
  src/pst.cpp
  src/server.cpp
  src/paperboat_cli.cpp
  src/workspace.cpp
  src/examples.cpp
  src/packages.cpp
  src/files.cpp
  src/git.cpp
  src/model.cpp
  src/simulate.cpp
  src/export.cpp
  src/trash.cpp
  src/write.cpp
  src/splice.cpp
  src/draw.cpp
  src/shared.cpp
)
target_include_directories(articula_lib PUBLIC include)
if(APPLE)  # Apple's libc++ keeps std::jthread and std::stop_token (omc.hpp) behind this flag, as paperboat's
  target_compile_options(articula_lib PUBLIC -fexperimental-library)
  target_link_options(articula_lib PUBLIC -fexperimental-library)
endif()
target_link_libraries(articula_lib
  PUBLIC nlohmann_json::nlohmann_json
  PRIVATE ixwebsocket tomlplusplus::tomlplusplus articula_miniz articula_warnings ${CMAKE_DL_LIBS}
)
if(WIN32)
  # processes, LoadLibrary and the environment on Windows; the POSIX code stays in place
  target_sources(articula_lib PRIVATE src/win32.cpp)
  target_link_libraries(articula_lib PRIVATE ws2_32)
  # std::getenv and friends: the server reads, never keeps, what they return
  target_compile_definitions(articula_lib PRIVATE _CRT_SECURE_NO_WARNINGS)
endif()

add_executable(articula-server src/main.cpp)
target_compile_definitions(articula-server PRIVATE ARTICULA_VERSION="${PROJECT_VERSION}")
target_link_libraries(articula-server PRIVATE articula_lib articula_warnings)

# Install or copy binary to bin/
install(TARGETS articula-server RUNTIME DESTINATION bin)

if(ARTICULA_BUILD_TESTS)
  enable_testing()
  FetchContent_Declare(Catch2
    URL https://github.com/catchorg/Catch2/archive/refs/tags/v3.16.1.tar.gz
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
    tests/generate_test.cpp
    tests/http_test.cpp
    tests/icon_test.cpp
    tests/model_ops_test.cpp
    tests/omc_test.cpp
    tests/packages_test.cpp
    tests/posix_test.cpp
    tests/station_test.cpp
    tests/trash_test.cpp
    tests/workspace_test.cpp
    tests/write_test.cpp
    tests/splice_test.cpp
    tests/draw_test.cpp
    tests/shared_test.cpp
  )
  target_compile_definitions(articula_tests PRIVATE
    ARTICULA_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/tests/data"
    PAPERBOAT_TEST_DATA="${CMAKE_CURRENT_SOURCE_DIR}/tests/data"
    ARTICULA_SANDBOX="${CMAKE_CURRENT_SOURCE_DIR}/../scripts/sandbox.sh"
    ARTICULA_SERVER_BIN="$<TARGET_FILE:articula-server>")
  add_dependencies(articula_tests articula-server)
  target_link_libraries(articula_tests PRIVATE articula_lib articula_miniz ixwebsocket tomlplusplus::tomlplusplus Catch2::Catch2WithMain articula_warnings)
  include(Catch)
  catch_discover_tests(articula_tests)
endif()

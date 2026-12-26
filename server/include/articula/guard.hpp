#pragma once

// What omc may be asked about code that would run or write something when omc evaluates it: nothing that evaluates it,
// unless a person asked for a run. For a guest of a shared hub who may not run code, code that reads this computer's
// files or environment counts the same.

#include <filesystem>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace articula {

class Omc;

// While one lives, what this thread asks of omc is a run a person asked for.
class AskedToRun {
 public:
  AskedToRun();
  ~AskedToRun();
  AskedToRun(const AskedToRun&) = delete;
  AskedToRun& operator=(const AskedToRun&) = delete;
};

bool asked_to_run();

// The omc functions that evaluate nothing of the classes they read or name, and whether `expr` is one call of one, or a
// list of such calls, with no call of another among the arguments.
const std::set<std::string_view>& reading_functions();
bool evaluates_nothing(std::string_view expr);

// The function `expr` calls ("" when it is no call).
std::string_view called(std::string_view expr);

// What stands between the commas of the bracket that opens at `open`, up to where it closes (`end`: past it; none when
// it doesn't close).
std::vector<std::string_view> between(std::string_view expr, std::size_t open, std::size_t* end = nullptr);

// The first string in `expr`, unescaped: the file of a loadFile.
std::string first_string(std::string_view expr);

// The class `expr` changes in omc's memory, as it names it; "" when it is none of the window's edits.
std::string edited_class(std::string_view expr);

// The parts of `name` as Modelica writes a name, as far as omc reads one: identifiers with dots between them, quoted ones
// ('a b') too, perhaps with a dot before the first (`.a.'b.c'` is a and 'b.c'); none when it is no name. What a page
// gives as a class's name is asked this before it goes into a call to omc.
std::vector<std::string> parts_of(std::string_view name);

// The functions `expr` has omc call, the outer one first: not what stands in a string or a comment, nor what omc takes
// as text ($Code(…), an annotation). A dotted name is one, however it is spaced.
std::vector<std::string> calls_in(std::string_view expr);

// Whether one of `calls` names one of `classes`, omc's top-level ones: omc then runs that class's code, the folder's
// own included, whatever it does.
bool runs_a_class(const std::vector<std::string>& calls, const std::set<std::string>& classes);

// Whether a value of the class `model` may call `name`, as it is written there; none when omc holds no function or record
// of that name. Looked up as Modelica does, by the classes around `model`, what each extends or stands for, and its
// imports. Never one of omc's own commands, by whatever name, nor what of an installed library runs something
// (Omc::library_acts).
std::optional<bool> may_call(Omc& omc, const std::string& model, std::string_view name);

// Whether omc holds the same code after `expr` as before it: a call that only answers. Any other may have changed it.
bool keeps_code(std::string_view expr);

// The folders of the installed libraries: omc's search path, but for what of it is the folder's and no place libraries
// are installed, and what can't be read here (what omc loads from there is looked into like the folder's own).
// `project`: the folder omc works on (empty: none); `yours`: the folders libraries are installed in, which stay
// libraries though the folder holds them (a home folder opened).
std::vector<std::filesystem::path> installed_libraries(Omc& omc, const std::filesystem::path& project,
                                                       const std::vector<std::filesystem::path>& yours);

// Whether the code omc has loaded from anywhere but `libraries`, and the files it loaded it from, would run or write
// something when evaluated, or with `reading` read this computer's files or environment. `loaded`: the loadFile and
// loadModel calls omc has answered true to. `names`: the libraries' classes that do (screen::acting_names), read into
// it when unset; unset it when omc loads again. Throws where it can't tell.
bool folder_acts(Omc& omc, const std::vector<std::filesystem::path>& libraries, const std::vector<std::string>& loaded,
                 std::optional<std::set<std::string>>& names, bool reading);

// What of the folder's code omc holds that the folder's own files don't show: what it loaded from outside `project` and
// the libraries, and the text of the classes that have no file.
struct FolderCode {
  std::vector<std::filesystem::path> outside;
  std::vector<std::string> unsaved;
};
FolderCode folder_code(Omc& omc, const std::filesystem::path& project,
                       const std::vector<std::filesystem::path>& libraries, const std::vector<std::string>& loaded);

// Whether the folder's code, as its files are now, would run or write something when evaluated.
bool files_would_act(const std::filesystem::path& project, const FolderCode& code, const std::set<std::string>& acting,
                     bool reading = false);

// Where the code that does is, for the person to look at: a file with an external clause before any other (none for a
// class that has no file), and the class in it ("" where none can be told).
struct CodeAt {
  std::filesystem::path file;
  std::string cls;
  int line = 0;  // in `file`, 0 when not told
};
CodeAt code_at(const std::filesystem::path& project, const FolderCode& code, const std::set<std::string>& acting,
               bool reading);

}  // namespace articula

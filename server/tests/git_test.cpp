// The folder's Git state (op `git`): the marks it answers, and that it is read without the folder's own settings. A
// setting that names a program names mark.sh here, which only makes the empty file `ran` in the test's folder.
#include "support.hpp"

#ifndef _WIN32

namespace {

const std::string plain_git =
    "GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null git -c user.name=t -c user.email=t@t.invalid "
    "-c init.defaultBranch=main -c commit.gpgsign=false ";

const std::string committed_a = "model A end A;\n";
const std::string committed_b = "model B end B;\n";

void write(const fs::path& file, const std::string& text) {
  fs::create_directories(file.parent_path());
  std::ofstream(file, std::ios::binary) << text;
}

// A test's own folder: a repository in repo/ with two committed models, A.mo edited since and New.mo not committed.
struct Fixture {
  fs::path dir = fs::temp_directory_path() / ("articula-git-test-" + std::to_string(getpid()));
  fs::path tree = dir / "repo";
  fs::path mark = dir / "mark.sh";
  fs::path ran = dir / "ran";

  explicit Fixture(const std::string& init = "") {
    fs::remove_all(dir);
    fs::create_directories(tree);
    write(mark, "#!/bin/sh\n: > '" + ran.string() + "'\n");
    fs::permissions(mark, fs::perms::owner_all);
    git("init -q " + init);
    write(tree / "A.mo", committed_a);
    write(tree / "B.mo", committed_b);
    git("add -A");
    git("commit -qm one");
    write(tree / "A.mo", "model A \"edited\" end A;\n");
    write(tree / "New.mo", "model New end New;\n");
  }
  ~Fixture() { fs::remove_all(dir); }

  void sh(const std::string& command, const fs::path& in = {}) const {
    const std::string full = "cd '" + (in.empty() ? tree : in).string() + "' && " + command;
    INFO(full);
    REQUIRE(std::system(full.c_str()) == 0);
  }
  void git(const std::string& args, const fs::path& in = {}) const { sh(plain_git + args, in); }
  // a repository setting whose value is mark.sh
  void names_mark(const std::string& key, const std::string& before = "") const {
    git("config " + key + " '" + before + mark.string() + "'");
  }
  [[nodiscard]] std::string at(const std::string& name, const fs::path& in = {}) const {
    return ((in.empty() ? tree : in) / name).string();
  }
};

json state(const fs::path& root) {
  mo::Omc omc;  // never started: git reads the disk
  const json answer = op(omc, {{"op", "git"}, {"root", root.string()}});
  INFO(answer.dump());
  REQUIRE(answer["ok"] == true);
  return answer["result"];
}

// The marks of a Fixture's repository as it is made.
void check_marks(const Fixture& f, const json& git, const fs::path& in = {}) {
  INFO(git.dump());
  REQUIRE(git.is_object());
  CHECK(git["head"] == json{{f.at("A.mo", in), committed_a}, {f.at("B.mo", in), committed_b}});
  CHECK(git["modified"] == json::array({f.at("A.mo", in)}));
  CHECK(git["untracked"] == json::array({f.at("New.mo", in)}));
}

}  // namespace

TEST_CASE("The folder's Git state is read without the folder's own settings", "[server][git]") {
  const std::vector<std::pair<std::string, std::function<void(const Fixture&)>>> settings = {
      {"file system monitor", [](const Fixture& f) { f.names_mark("core.fsmonitor"); }},
      {"hooks",
       [](const Fixture& f) {
         fs::create_directories(f.dir / "hooks");
         fs::copy_file(f.mark, f.dir / "hooks" / "post-index-change");
         fs::copy_file(f.mark, f.tree / ".git" / "hooks" / "post-index-change");
         f.git("config core.hooksPath '" + (f.dir / "hooks").string() + "'");
       }},
      {"clean filter",
       [](const Fixture& f) {
         f.names_mark("filter.x.clean");
         write(f.tree / ".gitattributes", "*.mo filter=x\n");
       }},
      {"smudge filter",
       [](const Fixture& f) {
         f.names_mark("filter.x.smudge");
         write(f.tree / ".gitattributes", "*.mo filter=x\n");
       }},
      {"process filter",
       [](const Fixture& f) {
         f.names_mark("filter.x.process");
         write(f.tree / ".gitattributes", "*.mo filter=x\n");
       }},
      {"text conversion",
       [](const Fixture& f) {
         f.names_mark("diff.x.textconv");
         write(f.tree / ".gitattributes", "*.mo diff=x\n");
       }},
      {"diff command",
       [](const Fixture& f) {
         f.names_mark("diff.x.command");
         write(f.tree / ".gitattributes", "*.mo diff=x\n");
       }},
      {"external diff", [](const Fixture& f) { f.names_mark("diff.external"); }},
      {"pager",
       [](const Fixture& f) {
         f.names_mark("core.pager");
         f.names_mark("pager.cat-file");
         f.names_mark("pager.ls-tree");
       }},
      {"ssh command, credential helper and askpass",
       [](const Fixture& f) {
         f.names_mark("core.sshCommand");
         f.names_mark("credential.helper", "!");
         f.names_mark("core.askPass");
         f.git("remote add origin ssh://host.invalid/x");
       }},
      {"alias",
       [](const Fixture& f) {
         for (const char* name : {"config", "ls-tree", "ls-files", "cat-file"})
           f.names_mark(std::string("alias.") + name, "!");
       }},
      {"included file",
       [](const Fixture& f) {
         write(f.tree / "more.cfg", "[core]\n\tfsmonitor = " + f.mark.string() + "\n");
         f.git("config include.path ../more.cfg");
       }},
      {"conditionally included file",
       [](const Fixture& f) {
         write(f.tree / "more.cfg", "[core]\n\tfsmonitor = " + f.mark.string() + "\n");
         f.git("config 'includeIf.gitdir:**.path' ../more.cfg");
       }},
      {"submodule with settings of its own",
       [](const Fixture& f) {
         const fs::path sub = f.tree / "sub";
         fs::create_directories(sub);
         f.git("init -q", sub);
         write(sub / "note.txt", "x\n");
         f.git("add -A", sub);
         f.git("commit -qm sub", sub);
         f.sh(plain_git + "add sub 2>/dev/null");
         f.git("commit -qm 'with sub' -- sub");
         f.git("config core.fsmonitor '" + f.mark.string() + "'", sub);
         f.git("config diff.submodule diff");
         write(sub / "note.txt", "y\n");
       }},
      {"nested repository",
       [](const Fixture& f) {
         const fs::path other = f.tree / "other";
         fs::create_directories(other);
         f.git("init -q", other);
         f.git("config core.fsmonitor '" + f.mark.string() + "'", other);
       }},
      {"work tree set elsewhere",
       [](const Fixture& f) {
         fs::create_directories(f.dir / "elsewhere");
         f.names_mark("core.fsmonitor");
         f.git("config core.worktree '" + (f.dir / "elsewhere").string() + "'");
       }},
      {"git directory elsewhere",
       [](const Fixture& f) {
         f.names_mark("core.fsmonitor");
         fs::rename(f.tree / ".git", f.dir / "elsewhere.git");
         write(f.tree / ".git", "gitdir: ../elsewhere.git\n");
       }},
  };
  for (const auto& [name, set] : settings) {
    DYNAMIC_SECTION(name) {
      const Fixture f;
      set(f);
      fs::remove(f.ran);  // setting it up may have run it
      check_marks(f, state(f.tree));
      CHECK_FALSE(fs::exists(f.ran));
    }
  }
}

TEST_CASE("A file whose copy in HEAD isn't here shows without a mark, and nothing is fetched", "[server][git]") {
  const Fixture f;
  f.sh("oid=$(" + plain_git +
       "rev-parse HEAD:A.mo) && rm -f \".git/objects/$(echo $oid | cut -c1-2)/$(echo $oid | cut -c3-)\"");
  f.git("config core.repositoryformatversion 1");
  f.git("config extensions.partialClone origin");
  f.git("config remote.origin.url '" + (f.dir / "nowhere").string() + "'");
  f.git("config remote.origin.promisor true");
  f.names_mark("remote.origin.uploadpack");
  const json git = state(f.tree);
  CHECK(git["head"] == json{{f.at("B.mo"), committed_b}});
  CHECK(git["modified"] == json::array());
  CHECK(git["untracked"] == json::array({f.at("New.mo")}));
  CHECK_FALSE(fs::exists(f.ran));
}

TEST_CASE("Git is run with no GIT_ variable of the server's environment", "[server][git]") {
  const Fixture f;
  const std::string mark = f.mark.string();
  const std::string away = (f.dir / "away").string();
  std::vector<std::unique_ptr<SetEnv>> env;
  for (const auto& [name, value] : std::vector<std::pair<std::string, std::string>>{
           {"GIT_DIR", away},
           {"GIT_WORK_TREE", away},
           {"GIT_COMMON_DIR", away},
           {"GIT_OBJECT_DIRECTORY", away},
           {"GIT_INDEX_FILE", away},
           {"GIT_EXEC_PATH", away},
           {"GIT_CONFIG_COUNT", "1"},
           {"GIT_CONFIG_KEY_0", "core.fsmonitor"},
           {"GIT_CONFIG_VALUE_0", mark},
           {"GIT_CONFIG_PARAMETERS", "'core.fsmonitor'='" + mark + "'"},
           {"GIT_EXTERNAL_DIFF", mark},
           {"GIT_PAGER", mark},
           {"GIT_SSH_COMMAND", mark},
           {"GIT_ASKPASS", mark},
       })
    env.push_back(std::make_unique<SetEnv>(name, value));
  check_marks(f, state(f.tree));
  CHECK_FALSE(fs::exists(f.ran));
}

TEST_CASE("The person's own file system monitor setting is not looked up in the folder", "[server][git]") {
  const Fixture f;
  fs::copy_file(f.mark, f.tree / "monitor.sh");
  write(f.dir / "home" / ".gitconfig", "[core]\n\tfsmonitor = ./monitor.sh\n");
  const SetEnv home("HOME", (f.dir / "home").string());
  check_marks(f, state(f.tree));
  CHECK_FALSE(fs::exists(f.ran));
}

TEST_CASE("The git that runs is never one from the open folder", "[server][git]") {
  const Fixture f;
  fs::create_directories(f.tree / "bin");
  fs::copy_file(f.mark, f.tree / "bin" / "git");
  fs::copy_file(f.mark, f.tree / "git");
  fs::create_directory_symlink(f.tree / "bin", f.dir / "linked-bin");
  const fs::path was = fs::current_path();
  fs::current_path(f.tree);
  {
    const SetEnv path(
        "PATH", (f.tree / "bin").string() + ":" + (f.dir / "linked-bin").string() + ":.:bin::" + std::getenv("PATH"));
    check_marks(f, state(f.tree));
  }
  fs::current_path(was);
  CHECK_FALSE(fs::exists(f.ran));
}

// The page matches a mark to its file by the path, as text
TEST_CASE("Git marks of a folder reached through a link name its files by the path it was opened by", "[server][git]") {
  const Fixture f;
  const fs::path link = f.dir / "link";
  fs::create_directory_symlink("repo", link);
  check_marks(f, state(link), link);
}

TEST_CASE("Git marks: new, edited, gone, ignored and line endings", "[server][git]") {
  const Fixture f;
  write(f.tree / ".gitignore", "Skipped.mo\n");
  write(f.tree / ".git" / "info" / "exclude", "Excluded.mo\n");
  write(f.tree / "Skipped.mo", "model Skipped end Skipped;\n");
  write(f.tree / "Excluded.mo", "model Excluded end Excluded;\n");
  write(f.tree / "Staged.mo", "model Staged end Staged;\n");
  f.git("add Staged.mo");
  write(f.tree / "A.mo", "model A end A;\r\n");  // a Windows checkout's line endings: not an edit
  fs::remove(f.tree / "B.mo");
  const json git = state(f.tree);
  CHECK(git["head"] == json{{f.at("A.mo"), committed_a}, {f.at("B.mo"), committed_b}});
  CHECK(git["modified"] == json::array({f.at("B.mo")}));
  CHECK(git["untracked"] == json::array({f.at("New.mo"), f.at("Staged.mo")}));
}

TEST_CASE("Git marks in a folder inside a repository, a worktree, packed refs and a detached HEAD", "[server][git]") {
  SECTION("a folder inside a repository") {
    const Fixture f;
    write(f.tree / "Pkg" / "C.mo", "model C end C;\n");
    f.git("add Pkg");
    f.git("commit -qm two");
    write(f.tree / "Pkg" / "C.mo", "model C \"edited\" end C;\n");
    write(f.tree / "Pkg" / "D.mo", "model D end D;\n");
    const json git = state(f.tree / "Pkg");
    CHECK(git["head"] == json{{f.at("Pkg/C.mo"), "model C end C;\n"}});
    CHECK(git["modified"] == json::array({f.at("Pkg/C.mo")}));
    CHECK(git["untracked"] == json::array({f.at("Pkg/D.mo")}));
  }
  SECTION("a linked worktree") {
    const Fixture f;
    const fs::path side = f.dir / "side";
    f.git("worktree add -q '" + side.string() + "' -b side");
    write(side / "A.mo", "model A \"edited\" end A;\n");
    write(side / "New.mo", "model New end New;\n");
    check_marks(f, state(side), side);
  }
  SECTION("packed refs") {
    const Fixture f;
    f.git("pack-refs --all");
    REQUIRE_FALSE(fs::exists(f.tree / ".git" / "refs" / "heads" / "main"));
    check_marks(f, state(f.tree));
  }
  SECTION("a detached HEAD") {
    const Fixture f;
    f.git("update-ref --no-deref HEAD HEAD");
    check_marks(f, state(f.tree));
  }
  SECTION("sha256 objects") {
    const Fixture f("--object-format=sha256");
    check_marks(f, state(f.tree));
  }
}

TEST_CASE("Git marks in a repository that keeps its refs in reftables", "[server][git]") {
  if (std::system("d=$(mktemp -d) && git init -q --ref-format=reftable \"$d\" >/dev/null 2>&1; r=$?; rm -rf \"$d\"; "
                  "exit $r") != 0)
    SKIP("this git has no reftable");
  const Fixture f("--ref-format=reftable");
  check_marks(f, state(f.tree));
  const fs::path side = f.dir / "side";
  f.git("worktree add -q '" + side.string() + "' -b side");
  write(side / "A.mo", "model A \"edited\" end A;\n");
  write(side / "New.mo", "model New end New;\n");
  check_marks(f, state(side), side);
}

TEST_CASE("Git marks of links, and no file read through a linked folder", "[server][git]") {
  const Fixture f;
  fs::create_symlink("B.mo", f.tree / "Link.mo");
  write(f.tree / "Pkg" / "C.mo", "model C end C;\n");
  f.git("add Link.mo Pkg");
  f.git("commit -qm links");
  CHECK(state(f.tree)["modified"] == json::array({f.at("A.mo")}));
  fs::remove(f.tree / "Link.mo");
  fs::create_symlink("A.mo", f.tree / "Link.mo");
  fs::rename(f.tree / "Pkg", f.dir / "outside");
  fs::create_directory_symlink(f.dir / "outside", f.tree / "Pkg");
  CHECK(state(f.tree)["modified"] == json::array({f.at("A.mo"), f.at("Link.mo"), f.at("Pkg/C.mo")}));
}

TEST_CASE("Git marks before the first commit, and none where the state can't be read", "[server][git]") {
  const Fixture f;
  SECTION("a branch with no commit yet") {
    f.git("checkout -q --orphan empty");
    const json git = state(f.tree);
    CHECK(git["head"] == json::object());
    CHECK(git["untracked"] == json::array({f.at("A.mo"), f.at("B.mo"), f.at("New.mo")}));
    CHECK(git["modified"] == json::array());
  }
  SECTION("a file that somebody writes now") {
    write(f.tree / ".New.mo.writing", "123-4");  // its hold (FileHold), which is no file of the folder's
    check_marks(f, state(f.tree));
  }
  SECTION("no repository") {
    fs::remove_all(f.tree / ".git");
    CHECK(state(f.tree).is_null());
  }
  SECTION("a HEAD that names nothing git can use") {
    write(f.tree / ".git" / "HEAD", "something else\n");
    CHECK(state(f.tree).is_null());
  }
}

#endif

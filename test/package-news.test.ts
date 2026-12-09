// paperboat#258: a Modelica library installed, updated or removed anywhere, as the toast says it, and what it loads.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromWords, libraryNews } from "../src/library/news.ts";

const change = {
  added: [{ name: "Buildings", version: "10.0.0" }],
  removed: [],
  package: { name: "buildings", version: "10.0.0", was: "" },
  from: "launcher",
};

test("an added library: loaded at once, in the Library with no restart, and from where", () => {
  assert.deepEqual(libraryNews(change), {
    said: {
      id: "articula.msg.library-added",
      title: "Modelica library Buildings 10.0.0 added",
      detail: "from the Launcher · in the Library now, no restart",
    },
    load: ["Buildings"],
  });
  const two = libraryNews({ ...change, added: [...change.added, { name: "IBPSA", version: "4.0.0" }], from: "julix" });
  assert.equal(two.said.title, "Modelica library Buildings 10.0.0 added and 1 more");
  assert.equal(two.said.detail, "from Julix · in the Library now, no restart");
  assert.deepEqual(two.load, ["Buildings", "IBPSA"]);
});

test("an update is loaded again (loadModel finds the new version) and says so; a removal loads nothing", () => {
  const up = libraryNews({
    ...change,
    removed: [{ name: "Buildings", version: "9.1.0" }],
    package: { name: "buildings", version: "10.0.0", was: "9.1.0" },
  });
  assert.deepEqual(up, {
    said: {
      id: "articula.msg.library-updated",
      title: "Modelica library Buildings updated to 10.0.0",
      detail: "from the Launcher · reloaded in this session, no restart",
    },
    load: ["Buildings"],
  });
  const gone = libraryNews({
    added: [],
    removed: [{ name: "Buildings", version: "10.0.0" }],
    package: { name: "buildings", version: "", was: "10.0.0" },
    from: "terminal",
  });
  assert.deepEqual(gone, {
    said: {
      id: "articula.msg.library-removed",
      title: "Modelica library Buildings removed",
      detail: "from the terminal · this session keeps it until Articula restarts",
    },
    load: [],
  });
});

test("where it started, in words", () => {
  assert.equal(fromWords("launcher"), "the Launcher");
  assert.equal(fromWords(""), "the terminal");
  assert.equal(fromWords("tui:4242"), "the terminal");
  assert.equal(fromWords("malachite"), "Malachite");
});

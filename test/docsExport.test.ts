// The docs export and the help ids (paperboat-ui docs/export.md): every id the page or the server uses is exported and
// every exported id is used; the page's toasts and the server's refusals take their words from the catalogue
// (src/messages.ts; the C++ through server/include/articula/said.hpp, made from it), never inline; docs/export/ and
// the header are as the code makes them, and --check says when they aren't. The F1 key itself: f1.test.ts.
import "./ownFolders.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { MESSAGES, say } from "../src/messages.ts";
import { INTERFACE } from "../src/shell/docs.ts";

const root = process.cwd(); // scripts/test.ts runs the bundle from the checkout
const read = (dir: string, ext: RegExp) =>
  fs
    .readdirSync(path.join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => ext.test(f))
    .map((f) => ({ file: `${dir}/${f}`, text: fs.readFileSync(path.join(root, dir, f), "utf8") }));
const page = read("src", /\.tsx?$/),
  server = read("server/src", /\.cpp$/);

test("every panel, page and dialog id is used by the page, and every one the page uses is exported", () => {
  const used = new Set<string>();
  for (const { file, text } of page) {
    if (file === "src/shell/docs.ts") continue;
    for (const m of text.matchAll(/HELP(?:\.([a-z]+)|\["([a-z-]+)"\])/g)) used.add(m[1] ?? m[2]);
    // an id is always HELP.<name>, never typed out
    assert.doesNotMatch(text, /"articula\.(panel|page|dialog)\./, `${file} types an id out: use HELP`);
  }
  const names = new Set(INTERFACE.map((e) => e.id.split(".")[2]));
  assert.deepEqual(
    [...used].filter((n) => !names.has(n)),
    [],
    "used, not in INTERFACE",
  );
  assert.deepEqual(
    [...names].filter((n) => !used.has(n)),
    [],
    "in INTERFACE, used nowhere",
  );
});

test("every message id the page or the server uses is in the catalogue, from where it is said, and every one in it is used", () => {
  const from = new Map<string, string>(MESSAGES.map((m) => [m.id, m.from]));
  const used = new Set<string>();
  for (const [files, side] of [
    [page, "page"],
    [server, "server"],
  ] as const) {
    for (const { file, text } of files) {
      for (const m of text.matchAll(/"(articula\.msg\.[a-z0-9-]+)"/g)) {
        assert.ok(from.has(m[1]), `${file}: ${m[1]} isn't in src/messages.ts`);
        // the server says only its own (the header holds those); the page maps the server's ids too (Learn more)
        if (side === "server") assert.equal(from.get(m[1]), "server", `${file}: ${m[1]} is the page's`);
        used.add(m[1]);
      }
    }
  }
  assert.deepEqual(
    [...from.keys()].filter((id) => !used.has(id)),
    [],
    "in the catalogue, used nowhere",
  );
});

test("the catalogue: ids of the form, said once, meaning and fix, every {value} declared and used; the server's in one line", () => {
  const seen = new Set<string>();
  for (const m of MESSAGES) {
    assert.match(m.id, /^articula\.msg\.[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(!seen.has(m.id), `${m.id} twice`);
    seen.add(m.id);
    assert.ok(m.meaning.length > 10 && m.fix.length > 5, `${m.id}: meaning and fix`);
    const holes = new Set([...`${m.title} ${"detail" in m ? m.detail : ""}`.matchAll(/\{(\w+)\}/g)].map((x) => x[1]));
    const params = new Set(Object.keys(("params" in m ? m.params : undefined) ?? {}));
    assert.deepEqual([...holes].sort(), [...params].sort(), `${m.id}: its {values} and params`);
    // the C++ fills the title only
    if (m.from === "server") assert.ok(!("detail" in m), `${m.id}: a server message's words are its title`);
  }
  assert.deepEqual(say("articula.msg.outside-workspace", { path: "/a/Tank.mo", root: "/w" }), {
    id: "articula.msg.outside-workspace",
    title: "/a/Tank.mo is outside the workspace /w",
  });
});

test("no inline words left where the messages come from: toasts, failures, the server's refusals", () => {
  for (const { file, text } of page) {
    // a toast is a catalogue message (toast(id, …), failed(id, e)), or one said with its id (news(said))
    assert.doesNotMatch(text, /(show|onToast\??\.?)\(\{[^)]*\btitle:\s*[`"']/, `${file}: a toast with its own words`);
    // the page's fail(e, id): a failure's toast is a catalogue message too (component/dialog.ts's fail is its parser's)
    if (file !== "src/component/dialog.ts")
      assert.doesNotMatch(
        text,
        /\bfail\([^)]*,\s*[`"'](?!articula\.msg\.)/,
        `${file}: a failure titled in its own words`,
      );
  }
  // the ops: server.cpp and the files it routes to (each includes ops.hpp)
  const ops = server.filter((f) => f.file === "server/src/server.cpp" || f.text.includes('#include "ops.hpp"'));
  assert.ok(ops.length > 1, "the ops' files");
  for (const { file, text } of ops) {
    assert.doesNotMatch(text, /runtime_error\(/, `${file}: an error with its own words (throw say(id, values))`);
    assert.doesNotMatch(text, /out\["error"\] = "/, `${file}: a refusal with its own words`);
  }
});

test("docs/export and the server's header are as the code makes them, hold every id, and --check fails when stale", () => {
  const run = (...a: string[]) =>
    execFileSync(process.execPath, [path.join(root, "scripts/docs-export.ts"), ...a], { cwd: root, stdio: "pipe" });
  run("--check");
  const dir = path.join(root, "docs/export");
  const help = JSON.parse(fs.readFileSync(path.join(dir, "help-ids.json"), "utf8"));
  assert.equal(help.schema, "paperboat-help-ids/1");
  assert.equal(help.app, "articula");
  const ids = help.ids.map((e: { id: string }) => e.id);
  assert.deepEqual(
    ids.slice(0, INTERFACE.length),
    INTERFACE.map((e) => e.id),
    "the interface first, in window order",
  );
  for (const m of MESSAGES) assert.ok(ids.includes(m.id), m.id);
  for (const k of ["kit.msg.failed", "kit.msg.copied"]) assert.ok(ids.includes(k), k);
  const keys = JSON.parse(fs.readFileSync(path.join(dir, "keys.json"), "utf8")).keys as {
    keys: string;
    command: string;
    from?: string;
    does?: string;
  }[];
  assert.ok(keys.some((k) => k.keys === "Ctrl R" && k.command === "simulate"));
  assert.ok(keys.some((k) => k.keys === "Ctrl ," && k.from === "kit"));
  // F1's entry says what it does in both places: the class's documentation on a class, the docs window elsewhere
  const f1 = keys.find((k) => k.keys === "F1");
  assert.match(f1?.does ?? "", /a class in the Library or a name in the text: the class's documentation\./);
  assert.match(f1?.does ?? "", /On a panel or dialog: the docs window at its page/);
  const commands = JSON.parse(fs.readFileSync(path.join(dir, "commands.json"), "utf8")).commands as {
    id: string;
    label: string;
    when?: string;
  }[];
  assert.equal(commands.find((c) => c.id === "simulate")?.when, "a model is open");
  assert.ok(
    !commands.some((c) => c.id === "view.search" || c.id.startsWith("example:")),
    "not the quiet ones, not one per example",
  );
  const settings = JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8")).settings as {
    key: string;
    values?: unknown[];
  }[];
  assert.deepEqual(settings.find((s) => s.key === "editor.fontSize")?.values, [11, 12, 12.5, 13, 14, 15, 16]);
  const messages = JSON.parse(fs.readFileSync(path.join(dir, "messages.json"), "utf8")).messages as {
    id: string;
    from: string;
  }[];
  assert.ok(
    messages.some((m) => m.from === "server") &&
      messages.some((m) => m.from === "page") &&
      messages.some((m) => m.from === "kit"),
  );
  // the header: every server message, in its words
  const hpp = fs.readFileSync(path.join(root, "server/include/articula/said.hpp"), "utf8");
  for (const m of MESSAGES.filter((x) => x.from === "server"))
    assert.ok(hpp.includes(`{${JSON.stringify(m.id)}, ${JSON.stringify(m.title)}}`), m.id);

  // stale: a changed file, a missing one, a leftover and a changed header each fail --check; the export puts them right
  const file = path.join(dir, "keys.json"),
    was = fs.readFileSync(file, "utf8"),
    extra = path.join(dir, "old.json");
  const hppFile = path.join(root, "server/include/articula/said.hpp");
  try {
    fs.writeFileSync(file, was.replace('"simulate"', '"simulated"'));
    assert.throws(() => run("--check"));
    fs.rmSync(file);
    assert.throws(() => run("--check"));
    run();
    assert.equal(fs.readFileSync(file, "utf8"), was);
    fs.writeFileSync(extra, "{}");
    assert.throws(() => run("--check"));
    fs.rmSync(extra);
    fs.writeFileSync(hppFile, hpp.replace("open a folder first", "open a folder"));
    assert.throws(() => run("--check"));
    run();
    assert.equal(fs.readFileSync(hppFile, "utf8"), hpp);
  } finally {
    fs.writeFileSync(file, was);
    fs.writeFileSync(hppFile, hpp);
    fs.rmSync(extra, { force: true });
  }
  run("--check");
});

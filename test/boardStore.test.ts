// The Boards' store on Articula's server (src/boards/store.ts), with a stand-in for the connection: which refusals take a
// change back, keep it or make it again, what a change made on another text comes back as, and which names are no Board's.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TextRefusal } from "@paperboatlab/ui/board";
import { boardTexts } from "../src/boards/store.ts";

type Answer = unknown | Error;
function server(answers: Record<string, Answer>) {
  const asked: { op: string; args: unknown }[] = [];
  const omc = {
    away: false,
    onBoards: () => () => {},
    async once<T>(op: string, args: unknown) {
      asked.push({ op, args });
      if (answers[op] instanceof Error) throw answers[op];
      return answers[op] as T;
    },
  };
  return { asked, omc, texts: boardTexts(omc) };
}
const refusal = (id?: string) => Object.assign(new Error(id ?? "Articula's server went away"), id ? { id } : {});
const caught = (p: Promise<unknown>): Promise<TextRefusal> =>
  p.then(
    () => assert.fail("not refused"),
    (e) => e,
  );

test("a refusal has the status that says whether its change is taken back", async () => {
  for (const [id, status] of [
    ["articula.msg.board-name", 400],
    ["articula.msg.cannot-write", 403],
    ["articula.msg.board-unknown", 404],
    ["articula.msg.board-pin-invalid", 409],
    // kept, and sent again: the server is away, failed, or has another folder open
    ["articula.msg.server-failed", undefined],
    ["articula.msg.other-hub", undefined],
    [undefined, undefined],
  ] as const) {
    const { texts } = server({ board_put: refusal(id) });
    const e = await caught(texts.put("b", "name = 1", null, true));
    assert.equal(e.status, status, id);
    assert.equal(texts.away?.(e), id === "articula.msg.other-hub", id);
  }
});

test("a change made on another text than the one there comes back with that one", async () => {
  const conflict = { text: 'name = "Theirs"\n', rev: "r2" };
  const { texts, asked } = server({ board_put: { conflict }, board_rename: { conflict: { text: null, rev: null } } });
  const put = await caught(texts.put("b", 'name = "Mine"\n', "r1", false));
  assert.deepEqual([put.status, put.conflict], [409, conflict]);
  const renamed = await caught(texts.rename("b", "c", 'name = "C"\n', "r1"));
  assert.deepEqual([renamed.status, renamed.conflict], [409, { text: null, rev: null }]);
  assert.deepEqual(asked[0], {
    op: "board_put",
    args: { board: "b", text: 'name = "Mine"\n', rev: "r1", fresh: false },
  });
});

test("a file whose name is spelled as no Board's is among those that aren't one", async () => {
  const file = (name: string) => ({ file: name, text: 'name = "B"\n', rev: "r" });
  const apart = "Cafe\u0301"; // an accent apart from its letter
  const { texts } = server({
    boards: {
      files: [file("Caf\u00e9"), file(apart)],
      bad: [{ file: "x", error: "it is a link" }],
      failing: [],
      dir: "/w",
      scratch: false,
    },
  });
  const all = await texts.list();
  assert.deepEqual(
    all.files.map((f) => f.file),
    ["Caf\u00e9"],
  );
  assert.deepEqual(
    all.bad?.map((b) => b.file),
    ["x", apart],
  );
});

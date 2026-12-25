// The pace at which the diagram follows a file that something else writes (src/store/follow.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { goneWords, paced } from "../src/store/follow.ts";

test("one reading at a time, a rest of three times as long, and what is asked meanwhile once after it", async () => {
  const slept: number[] = [];
  const ends: (() => void)[] = [];
  let read = 0;
  const follow = paced(
    () => Promise.resolve({ took: 200, said: ++read }),
    (ms) => {
      slept.push(ms);
      return new Promise<void>((r) => ends.push(r));
    },
  );
  const turn = () => new Promise((r) => setTimeout(r));
  assert.equal(await follow(), 1);
  await turn();
  assert.deepEqual(slept, [600]);
  const five = Promise.all([1, 2, 3, 4, 5].map(() => follow()));
  await turn();
  assert.equal(read, 1, "it rests");
  ends.shift()!();
  assert.deepEqual(await five, [2, 2, 2, 2, 2], "the five are one");
  await turn();
  ends.shift()!();
  await turn();
  assert.equal(read, 2, "nobody asked again");
  assert.equal(await follow(), 3);
});

test("what is asked while one reads is read after it", async () => {
  let read = 0;
  let end = () => {};
  const follow = paced(
    async () => {
      const said = ++read;
      await new Promise<void>((r) => (end = r));
      return { took: 0, said };
    },
    () => Promise.resolve(),
  );
  const turn = () => new Promise((r) => setTimeout(r));
  const first = follow();
  await turn();
  const second = follow();
  end();
  assert.equal(await first, 1);
  await turn();
  end();
  assert.equal(await second, 2);
});

test("a reading that fails ends nothing", async () => {
  let read = 0;
  const follow = paced(
    () => (read++ ? Promise.resolve({ took: 0, said: "read" }) : Promise.reject(new Error("gone"))),
    () => Promise.resolve(),
  );
  assert.equal(await follow(), null);
  assert.equal(await follow(), "read");
});

test("who took a file from where it was, and where it is by now (#639)", () => {
  const at = "/w/Lab/Amp.mo";
  const ada = (file: string, to?: string) => ({ by: "Ada", gone: [{ file, ...(to ? { to } : {}) }] });
  assert.equal(goneWords(at, []), undefined);
  assert.equal(goneWords(at, [ada("/w/Lab/Amp2.mo"), ada("/w/La")]), undefined);
  assert.equal(goneWords(at, [ada(at)]), "Ada moved Amp.mo to the trash.");
  assert.equal(goneWords(at, [ada("/w/Lab")]), "Ada moved Lab to the trash.");
  assert.equal(goneWords(at, [{ ...ada(at), by: "" }]), "Another window moved Amp.mo to the trash.");
  assert.equal(goneWords(at, [ada(at), ada(at, "/w/Lab/Gain.mo")]), "Ada renamed Amp.mo to Gain.mo.");
  assert.equal(goneWords(at, [ada(at, "/w/Parts/Amp.mo")]), "Ada moved Amp.mo to the folder Parts.");
});

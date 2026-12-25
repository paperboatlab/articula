// The looks of classes, as the store keeps them (src/store/looks.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { classLook, type IconCache } from "../src/store/looks.ts";
import type { OmcCalls } from "../src/omc/omc.ts";

test("an answer that failed, or about a class omc doesn't know, isn't kept (#688)", async () => {
  const icon = { g: [] };
  let answers = false,
    known = false;
  const omc = {
    op: async () => {
      if (!answers) throw new Error("no answer");
      return { icon };
    },
    call: async () => (known ? '"model"' : '""'),
  } as unknown as OmcCalls;
  const cache: IconCache = new Map();
  assert.equal((await classLook(omc, cache, "Lab.Tank", "t")).icon, undefined);
  answers = true;
  await classLook(omc, cache, "Lab.Tank", "t");
  assert.equal(cache.size, 0, "omc doesn't know the class yet");
  known = true;
  assert.ok((await classLook(omc, cache, "Lab.Tank", "t")).icon);
  assert.equal(cache.size, 1);
});

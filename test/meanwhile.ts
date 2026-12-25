// For the tests that a file is read beneath its folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import { mock } from "node:test";

/** Runs `ask`, and says whether a file at `at` or beneath it was opened. */
export async function meanwhile<T>(at: string, to: string, ask: () => T | Promise<T>): Promise<T> {
  let opened = 0,
    swapped = false; // one call may open its file by another
  const during =
    <A extends unknown[], R>(call: (...a: A) => R) =>
    (...a: A): R => {
      if (swapped || typeof a[0] !== "string" || !`${a[0]}/`.startsWith(`${at}/`)) return call(...a);
      opened++;
      swapped = true;
      fs.renameSync(at, `${at}.aside`);
      fs.symlinkSync(to, at);
      try {
        return call(...a);
      } finally {
        fs.unlinkSync(at);
        fs.renameSync(`${at}.aside`, at);
        swapped = false;
      }
    };
  const mocks = [
    mock.method(fs, "openSync", during(fs.openSync)),
    mock.method(fs, "readFileSync", during(fs.readFileSync as (...a: unknown[]) => unknown)),
    mock.method(fs, "copyFileSync", during(fs.copyFileSync)),
  ];
  try {
    return await ask();
  } finally {
    for (const m of mocks) m.mock.restore();
    assert.ok(opened > 0, `${at} was opened`);
  }
}

// How every scenario ends: what each person sees, the file on disk, and what each person typed or drew.
import assert from "node:assert/strict";

/** Everyone `seen` has the `disk`'s text, and each piece a person `made` is in it exactly once: nothing lost, nothing
 *  twice. A piece is text no other piece contains, such as a whole line with a name of its own. */
export function compare(disk: string, seen: Record<string, string>, made: Record<string, string[]>) {
  const wrong: string[] = [];
  for (const [name, text] of Object.entries(seen))
    if (text !== disk) wrong.push(`${name} sees other text than the file has:\n${text}`);
  for (const [name, pieces] of Object.entries(made))
    for (const piece of pieces) {
      const times = disk.split(piece).length - 1;
      if (times !== 1) wrong.push(`${name}'s ${JSON.stringify(piece)} is in the file ${times} times`);
    }
  assert.equal(wrong.length, 0, `${wrong.join("\n")}\n--- the file ---\n${disk}`);
}

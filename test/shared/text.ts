// The Text view as a person uses it: open a file from Files, read what it shows, type a line.
import assert from "node:assert/strict";
import fs from "node:fs";
import type { Page } from "playwright-core";
import { compare } from "./compare.ts";
import type { Someone } from "./people.ts";

/** Opens `file` of the hub from Files and turns to its text. */
export async function openText(page: Page, file: string) {
  // the rail names a row by its class and keys it by its path, which a guest sees from the hub's folder down
  await page.locator(`.file-row[data-path$="/${file}"]`).click();
  // the window's title names the file once it shows; until then the last one's text is still there, and a key pressed
  // meets that one: Delete on its row is refused, as the last one open
  const name = file.slice(file.lastIndexOf("/") + 1);
  await page.waitForFunction((name) => document.title.replace("● ", "") === `${name} · Articula`, name);
  await page.getByRole("radio", { name: "Text" }).click();
  // an editor still waiting for its text has an empty line already
  await page.locator(".stage-text .cm-line", { hasText: /\S/ }).first().waitFor();
}

/** The document as this person sees it: the editor's lines, without what is drawn over them (others' names). */
export const textSeen = (page: Page) =>
  page.locator(".stage-text .cm-content").evaluate((content) =>
    [...content.querySelectorAll(":scope > .cm-line")]
      .map((line) => {
        const copy = line.cloneNode(true) as Element;
        for (const drawn of copy.querySelectorAll('[contenteditable="false"]')) drawn.remove();
        return copy.textContent;
      })
      .join("\n"),
  );

/** A new line under the first line that holds `after`, typed key by key. */
export async function typeAfter(page: Page, after: string, words: string) {
  await lineAfter(page, after);
  await type(page, words);
}

/** The caret on a new line under the line with `after`. */
export async function lineAfter(page: Page, after: string) {
  await page.locator(".stage-text .cm-line", { hasText: after }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
}

/** `words` typed where the caret is, at a person's pace. */
export const type = (page: Page, words: string) => page.keyboard.type(words, { delay: 30 });

/** Whether everyone sees what `file` holds. */
export const settled = (people: Someone[], file: string) =>
  until(async () => {
    const text = fs.readFileSync(file, "utf8");
    return (await Promise.all(people.map((p) => textSeen(p.page)))).every((seen) => seen === text);
  });

/** Waits for `holds`, and says whether it came within `ms`. */
export async function until(holds: () => boolean | Promise<boolean>, ms = 15_000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (await holds()) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

/** Waits until `file` holds what was `made` and everyone sees its text, then compares the three: compare says what
 *  differs when that never comes. */
export async function agree(people: Someone[], file: string, made: Record<string, string[]>) {
  const disk = () => fs.readFileSync(file, "utf8");
  const seen = async () =>
    Object.fromEntries(await Promise.all(people.map(async (p) => [p.name, await textSeen(p.page)] as const)));
  await until(async () => {
    const text = disk();
    const all = Object.values(made).flat();
    return all.every((piece) => text.includes(piece)) && Object.values(await seen()).every((t) => t === text);
  });
  compare(disk(), await seen(), made);
  assert.deepEqual(
    people.flatMap((p) => p.errors.map((e) => `${p.name}'s page: ${e}`)),
    [],
  );
}

/** The lines of `text` that nobody `made`, blank ones aside: what was there before must be there as it was. */
export function untouched(text: string, made: Record<string, string[]>) {
  const typed = new Set(Object.values(made).flat());
  return text.split("\n").filter((line) => line.trim() && !typed.has(line.trim()));
}

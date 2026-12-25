// The run notch, opened by a test that presses something in it.
import type { Page } from "playwright-core";

/** Open, whatever it was: it also opens by itself (a change, a run's start), and then Ctrl . would close it and its key at
 *  rest can't be hovered. The pointer on its content holds it open; when it closes before the pointer is there, it is
 *  opened again. */
export async function openNotch(page: Page) {
  const content = page.locator(".notch[data-open] .notch-content");
  for (let i = 0; i < 10; i++) {
    if (!(await content.count())) {
      await page.keyboard.press("ControlOrMeta+.");
      await page.waitForTimeout(300);
    }
    const there = await content.hover({ timeout: 2000 }).then(
      () => true,
      () => false,
    );
    if (there) return;
  }
  throw new Error("the run notch doesn't stay open");
}

/** Opened by the pointer. What is pressed in it in the first 300 ms does nothing (the kit's NOTCH_GUARD_MS), so that a
 *  click meant to open it runs nothing. */
export async function hoverNotch(page: Page) {
  await page.locator(".notch-peek").hover();
  await page.locator(".notch[data-open]").waitFor();
  await page.waitForTimeout(350);
}

// The run notch open, whatever it was: it also opens by itself (a change, a run's start), and then Ctrl . would close it
// and its key at rest can't be hovered. The pointer on its content holds it open.
import type { Page } from "playwright-core";

export async function openNotch(page: Page) {
  for (let i = 0; i < 5 && !(await page.locator(".notch[data-open]").count()); i++) {
    await page.keyboard.press("ControlOrMeta+.");
    await page.waitForTimeout(300);
  }
  await page.locator(".notch[data-open]").waitFor();
  await page.locator(".notch-content").hover();
}

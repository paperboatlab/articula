// The cards of the runs in the Simulate panel (src/simulate/RunCards.tsx), as an end to end test reads them.
import type { Page } from "playwright-core";

const CARD = ".run-list .pb-picture-card";

/** The cards in view, the newest first: "Run 2 · k = 1", and how one ended that didn't reach its end. */
export const cards = (page: Page) =>
  page.locator(CARD).evaluateAll((all) =>
    all.map((e) =>
      ["b", ".pb-picture-card-sub"]
        .map((s) => e.querySelector(s)?.textContent)
        .filter(Boolean)
        .join(" · "),
    ),
  );

/** Waits for a run to be over, however it ended. */
export const ended = (page: Page, run: number, timeout = 300_000) =>
  page.locator(`${CARD}:not(:has([aria-busy])) b`, { hasText: new RegExp(`^Run ${run}$`) }).waitFor({ timeout });

/** Presses a run's card: its figure opens, or closes; `too`: with Ctrl, one run more in it. */
export const press = (page: Page, run: number, too = false) =>
  page
    .locator(".run-list")
    .getByRole("button", { name: new RegExp(`^Run ${run}(?!\\d)`) })
    .click(too ? { modifiers: ["ControlOrMeta"] } : {});

/** Pins a run. Its card shows it at once; it is written when another window has it, or its folder. */
export const pin = async (page: Page, run: number) => {
  const card = page.locator(CARD).filter({ has: page.getByText(`Run ${run}`, { exact: true }) });
  await card.hover();
  await card.getByRole("button", { name: new RegExp(`^Pin Run ${run}:`) }).click();
};

/** The runs whose cards are pinned, as a person sees them. */
export const pinned = (page: Page) => page.locator(`${CARD}.pinned .pb-picture-card-name > b`).allInnerTexts();

/** Opens the plot's variable picker (+) if it isn't open already. */
export async function openPlotVars(page: Page) {
  const picker = page.getByRole("dialog", { name: "Variables of the plot" });
  if (await picker.isVisible()) return picker;
  const add = page.locator(".run-plot [data-add]");
  await add.waitFor();
  // The figure's pane slides in, and its + moves with it until it is there: a press on a moving key does nothing. A slow
  // computer draws the first frames of the slide in one place, which Playwright takes for standing still.
  await page.waitForFunction(() => !document.querySelector(".figure")?.getAnimations().length);
  await add.click();
  await picker.waitFor();
  return picker;
}

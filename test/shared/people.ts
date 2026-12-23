// The three people of a scenario, each at a computer of their own: a browser context with its own cookies. They sign
// in the way Julix's test/gateway.test.ts and Simplicial's sharedWorkspace.test.ts do.
import type { Browser, Page } from "playwright-core";
import type { Front } from "./front.ts";

export const NAMES = ["Ada", "Ben", "Cleo"];

export interface Someone {
  name: string;
  page: Page;
  /** What the page threw: `agree` lets none pass. */
  errors: string[];
}

/** `name` signs in through the hub's sign-in page and is on Articula's page. `patience`: how long the page waits for
 *  anything; `watch` sees the page before it goes anywhere. */
export async function signIn(
  browser: Browser,
  front: Front,
  name: string,
  { patience = 12_000, watch }: { patience?: number; watch?: (page: Page) => void } = {},
): Promise<Someone> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(patience);
  watch?.(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(front.url);
  await page.locator("input[name=name]").fill(name);
  await page.locator("input[name=code]").fill(front.code);
  const landed = page.waitForResponse((r) => r.url() === front.url && r.ok());
  await page.locator("input[name=code]").press("Enter");
  await landed;
  await page.waitForLoadState();
  return { name, page, errors };
}

/** What `live/access` tells this person's page, or the status it is refused with. */
export const access = (page: Page) =>
  page.evaluate(async () => {
    const r = await fetch("live/access");
    return r.ok ? await r.json() : r.status;
  });

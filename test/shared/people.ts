// The three people of a scenario, each at a computer of their own: a browser context with its own cookies.
import type { Browser, Page } from "playwright-core";
import type { Front } from "./front.ts";

export const NAMES = ["Ada", "Ben", "Cleo"];

export interface Someone {
  name: string;
  page: Page;
}

/** `name` signs in through the hub's sign-in page and is on Articula's page. */
export async function signIn(browser: Browser, front: Front, name: string): Promise<Someone> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await page.goto(front.url);
  await page.fill("#code", front.code);
  await page.fill("#name", name);
  const landed = page.waitForResponse((r) => r.url() === front.url && r.ok());
  await page.click('button[type="submit"]');
  await landed;
  await page.waitForLoadState();
  return { name, page };
}

/** What `live/access` tells this person's page, or the status it is refused with. */
export const access = (page: Page) =>
  page.evaluate(async () => {
    const r = await fetch("live/access");
    return r.ok ? await r.json() : r.status;
  });

// What a person does on a model's diagram, for the shared scenarios.
import type { Page } from "playwright-core";

export const node = (page: Page, name: string) => page.locator(`.react-flow__node[data-id="${name}"]`);

export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

export async function move(page: Page, part: string, by: number) {
  const box = (await node(page, part).boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + 6 }; // no port there
  await drag(page, at, { x: at.x, y: at.y + by });
}

/** A press on the bare diagram, under the parts. */
export async function bare(page: Page) {
  const [canvas, part] = [await page.locator(".react-flow").boundingBox(), await node(page, "b").boundingBox()];
  await page.mouse.click(part!.x, (part!.y + part!.height + canvas!.y + canvas!.height) / 2);
}

/** One of the diagram's own tools, then a click under the parts. */
export async function graphic(page: Page, tool: string) {
  await page.getByRole("button", { name: tool, exact: true }).click();
  await bare(page);
}

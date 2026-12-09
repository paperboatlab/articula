// The model tabs and the read-only library classes in one strip (the hub's Preview tabs note): a tab is a model's
// file or `lib:<class>`, placed by the kit's openTab, so a library class opened to look at it is the strip's preview
// like any file, and once kept stands beside others as an ordinary read-only tab. Pure rules; App owns the state, and
// `useStrip` (tabs.ts) places the tabs.
import { afterClose } from "@paperboatlab/ui/editor";

/** A library class open read-only in a lock tab (gap 08): its class, and its file and line once known. */
export type LibTab = { cls: string; file?: string; line?: number };

export const libId = (cls: string) => `lib:${cls}`;
export const isLib = (id: string) => id.startsWith("lib:");
export const classOf = (id: string) => id.slice("lib:".length);

/** The strip in order: `order` as far as its tabs are still open, then the open ones it hasn't placed (the server's
 *  first model, a Save as) at the end. */
export function reconcile(order: readonly string[], open: readonly string[]): string[] {
  const here = new Set(open),
    placed = new Set(order);
  return [...order.filter((t) => here.has(t)), ...open.filter((t) => !placed.has(t))];
}

/** Closing `paths` would leave no model: OMC shows one model at a time, and the last stays open. */
export const lastModel = (tabs: readonly string[], paths: readonly string[]) =>
  tabs.some((t) => !isLib(t)) && tabs.every((t) => isLib(t) || paths.includes(t));

/** After `paths` close: the strip, the tab shown, and the model to load under it (the loaded one while it stays; the
 *  shown tab when it is a model; else the first model left). */
export function afterTabsClose(
  tabs: readonly string[],
  current: string | null,
  loaded: string | null,
  paths: readonly string[],
) {
  const after = afterClose(tabs, current, paths);
  const load =
    after.current && !isLib(after.current)
      ? after.current
      : loaded && !paths.includes(loaded)
        ? loaded
        : (after.tabs.find((t) => !isLib(t)) ?? null);
  return { ...after, load };
}

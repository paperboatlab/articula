// A class's icon as the server's `icon` op reads it, for the Library's cards and the search's rows. The server keeps the
// Standard Library's in memory and on disk; here each answer is kept too, so that no class is asked twice until its
// library or the user's own classes change (forgetIcons).
import type { Connectors, IconDef } from "@paperboatlab/ui/canvas";
import type { PinoutPicture } from "@paperboatlab/ui/pinout";
import { useEffect, useState } from "react";
import type { ArtLayer } from "../model/types.ts";
import type { OmcCalls, OmcClient } from "../omc/omc.ts";

export type ClassIcon = { icon?: IconDef; art?: ArtLayer[]; connectors?: Connectors; picture?: PinoutPicture };

type Kept = { asked: Promise<ClassIcon>; got?: ClassIcon };
const kept = new WeakMap<OmcCalls, Map<string, Kept>>();

const keptIcon = (omc: OmcCalls, cls: string) => kept.get(omc)?.get(cls)?.got;

export function classIcon(omc: OmcCalls, cls: string): Promise<ClassIcon> {
  let of = kept.get(omc);
  if (!of) kept.set(omc, (of = new Map()));
  let one = of.get(cls);
  if (!one) {
    const made: Kept = { asked: omc.op<ClassIcon>("icon", { class: cls }) };
    of.set(cls, (one = made));
    made.asked.then(
      (got) => (made.got = got),
      () => of.get(cls) === made && of.delete(cls), // asked again the next time
    );
  }
  return one.asked;
}

export function forgetIcons(omc: OmcCalls, which: (cls: string) => boolean = () => true) {
  const of = kept.get(omc);
  for (const cls of of?.keys() ?? []) if (which(cls)) of!.delete(cls);
}

/** How long nothing may have been typed before an icon is asked, in ms: an answer between two keys would be drawn under
 *  the second one, and a row that the next key takes away is never asked. A search that only opens asks at once. */
const PAUSE = 200;
let typed = -Infinity;
globalThis.addEventListener?.("input", () => (typed = performance.now()), true);

/** Once nothing is typed and nothing that the window asked for is on its way. */
export async function calm(omc: OmcClient) {
  do {
    const left = typed + PAUSE - performance.now();
    if (left > 0) await new Promise((go) => setTimeout(go, left));
    await omc.quiet();
  } while (performance.now() < typed + PAUSE);
}

type Wish = { cls: string; done: (got: ClassIcon) => void };
type Turns = { wishes: Set<Wish>; on: boolean };
const lines = new WeakMap<OmcClient, Turns>();

/** `cls`'s icon for what can wait: the wishes are asked one at a time, in the order they came, and only in a calm
 *  moment, so a run or a check never waits behind more than one icon. Returns how to take the wish back, as for a row
 *  that went out of view. */
function inTurn(omc: OmcClient, cls: string, done: Wish["done"]): () => void {
  let line = lines.get(omc);
  if (!line) lines.set(omc, (line = { wishes: new Set(), on: false }));
  const wish = { cls, done };
  line.wishes.add(wish);
  void serve(omc, line);
  return () => void line.wishes.delete(wish);
}

async function serve(omc: OmcClient, line: Turns) {
  if (line.on) return;
  line.on = true;
  while (line.wishes.size) {
    await calm(omc);
    const [next] = line.wishes; // the first that still stands
    if (!next) break;
    const got = await classIcon(omc, next.cls).catch(() => undefined);
    for (const wish of line.wishes) {
      if (wish.cls !== next.cls) continue;
      line.wishes.delete(wish);
      if (got) wish.done(got);
    }
  }
  line.on = false;
}

/** `cls`'s icon: one that is kept at once, else asked in turn for as long as it is `wanted`. */
export function useClassIcon(omc: OmcClient, cls: string, wanted: boolean): ClassIcon | undefined {
  const [got, setGot] = useState(() => keptIcon(omc, cls));
  useEffect(() => {
    if (got || !wanted) return;
    return inTurn(omc, cls, setGot);
  }, [omc, cls, wanted, got]);
  return got;
}

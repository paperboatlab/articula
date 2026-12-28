// What a scenario starts from: the Furuta Lab hub shared, and three people signed in to it.
import fs from "node:fs";
import path from "node:path";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab, onDisk } from "./hub.ts";
import { NAMES, signIn } from "./people.ts";
import { openText } from "./text.ts";

/** `close` it in a `finally`; it closes what had started when the start itself fails. */
export async function threeInAHub({ execute = false, sharer = "" } = {}) {
  const tmp = tempDir("articula-shared-");
  const root = furutaLab(tmp);
  const before = onDisk(root);
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  const close = async () => {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  try {
    front = await startFront(root, { execute, sharer });
    browser = await launch();
    const people = [];
    for (const name of NAMES) people.push(await signIn(browser, front, name));
    return { root, before, front, people, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** The same, with all three looking at the text of `file`. */
export async function threeOnAFile(file: string) {
  const hub = await threeInAHub();
  try {
    await Promise.all(hub.people.map((p) => openText(p.page, path.basename(file))));
    return { ...hub, file: path.join(hub.root, file), text: hub.before[file] };
  } catch (e) {
    await hub.close();
    throw e;
  }
}

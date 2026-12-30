// The share ends and starts again at the same address, as after an update of Paperboat or `systemctl --user restart
// paperboat-share`: a guest's page, signed in as before, goes on with it (#887). Needs: what hostWindow.test.ts needs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { hostAndShare, needsShare } from "./share.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

for (const how of ["stopped", "killed"] as const)
  test(`a guest's page goes on when the share is ${how} and starts again, with what was typed meanwhile`, {
    skip: needsShare("share", "guestRules", "liveRoutes", "liveText"),
    timeout: 240_000,
  }, async () => {
    const hub = await hostAndShare();
    try {
      const file = path.join(hub.root, "Pendulum.mo");
      const has = (words: string) => until(() => fs.readFileSync(file, "utf8").includes(words), 30_000);
      const first = await hub.start();
      const { page, errors } = await hub.join(first, "Ada");
      await openText(page, "Pendulum.mo");
      await typeAfter(page, "// The rod", "// before");
      assert.ok(await has("// before"), "the guest's line wasn't written");

      await (how === "stopped" ? first.stop() : first.kill());
      const away = page.getByRole("status").filter({ hasText: "No connection" }).first();
      await away.waitFor();
      await typeAfter(page, "// before", "// while it was away");
      await hub.start(Number(new URL(first.url).port));
      assert.ok(await has("// while it was away"), "what was typed meanwhile isn't in the file");
      await away.waitFor({ state: "detached" });
      assert.equal(await page.getByRole("dialog", { name: "Articula stopped" }).count(), 0, "the page gave up");
      await typeAfter(page, "// while it was away", "// after");
      assert.ok(await has("// after"), "what was typed after it isn't in the file");
      assert.equal(await textSeen(page), fs.readFileSync(file, "utf8"));
      // the new server counts the equations of what the page shows
      await page.getByLabel("Equation and unknown balance").filter({ hasText: "2 / 2" }).waitFor({ timeout: 60_000 });
      assert.deepEqual(errors, []);
    } finally {
      await hub.close();
    }
  });

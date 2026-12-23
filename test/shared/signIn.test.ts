// Three people sign in to one shared hub, each as themselves.
// Needs: nothing while the stand-in is behind the front. With share/gateway.ts: the server's guest rules too (without
// them the server is never shared).
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { Browser } from "playwright-core";
import { launch, skipPage, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab, onDisk } from "./hub.ts";
import { has, needs } from "./needs.ts";
import { access, NAMES, signIn } from "./people.ts";

const skip = skipPage || (has("share") && needs("share", "guestRules"));

test("three people sign in, each as themselves", { skip, timeout: 60_000 }, async () => {
  const tmp = tempDir("articula-shared-");
  const root = furutaLab(tmp);
  const before = onDisk(root);
  const front = await startFront(root);
  let browser: Browser | undefined;
  try {
    browser = await launch();
    assert.equal((await fetch(`${front.url}live/access`)).status, 401, "nobody is in before signing in");
    const wrong = await fetch(new URL("../auth/sign-in", front.url), {
      method: "POST",
      headers: { origin: front.origin },
      body: new URLSearchParams({ name: "Eve", code: "x".repeat(25) }),
      redirect: "manual",
    });
    assert.deepEqual([wrong.status, wrong.headers.get("set-cookie")], [401, null]);

    const people = [];
    for (const name of NAMES) people.push(await signIn(browser, front, name));
    const [ada, ben, cleo] = people;
    const told = await Promise.all(people.map((p) => access(p.page)));
    assert.deepEqual(
      told.map((t) => [t.name, t.execute]),
      NAMES.map((name) => [name, false]),
    );
    assert.equal(new Set(told.map((t) => t.actor)).size, 3);
    assert.equal(new Set(told.map((t) => t.color)).size, 3);

    // the socket each page works over goes through the front too; signing out ends that person's, and no other's
    const sockets = await Promise.all(
      people.map((p) =>
        p.page.evaluateHandle(
          () =>
            new Promise<WebSocket>((ok, no) => {
              const socket = new WebSocket(location.href.replace(/^http/, "ws"));
              socket.onopen = () => ok(socket);
              socket.onerror = () => no(new Error("the socket did not open"));
            }),
        ),
      ),
    );
    const ended = sockets[2].evaluate(
      (socket) =>
        new Promise<boolean>((ok) => {
          socket.onclose = () => ok(true);
          void fetch("../auth/sign-out", { method: "POST", redirect: "manual" });
        }),
    );
    assert.equal(await ended, true);
    assert.equal(await access(cleo.page), 401);
    assert.equal((await access(ada.page)).name, "Ada");
    assert.equal((await access(ben.page)).name, "Ben");
    for (const socket of sockets.slice(0, 2)) assert.equal(await socket.evaluate((s) => s.readyState), 1);

    assert.deepEqual(onDisk(root), before, "signing in writes nothing into the hub");
  } finally {
    await browser?.close();
    await front.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

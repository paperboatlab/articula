// A lost connection and a lost reply: what was typed is there once. The first is the reconnect of Julix's "two
// signed-in windows type, undo locally, reconnect" (test/live.test.ts), the second its test/heldReply.ts through the
// page.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { needs } from "./needs.ts";
import { threeOnAFile } from "./room.ts";
import { agree, openText, textSeen, typeAfter, untouched, until } from "./text.ts";

const skip = needs("share", "guestRules", "liveRoutes", "liveText");

test("typing goes on while cut off, and arrives when the connection is back", { skip, timeout: 60_000 }, async () => {
  const hub = await threeOnAFile("Pendulum.mo");
  try {
    const [ada, ben] = hub.people;
    const disk = () => fs.readFileSync(hub.file, "utf8");
    const made = { Ada: ["// Ada while cut off"], Ben: ["// Ben while Ada was away"] };
    await ada.page.context().setOffline(true);
    await typeAfter(ada.page, "parameter Real l", made.Ada[0]);
    await typeAfter(ben.page, "Real w ", made.Ben[0]);
    assert.ok(await until(() => disk().includes(made.Ben[0])), "the others go on");
    assert.ok(!disk().includes("Ada while"), "Ada is cut off");
    assert.ok((await textSeen(ada.page)).includes(made.Ada[0]), "Ada goes on typing");
    await ada.page.context().setOffline(false);
    await agree(hub.people, hub.file, made);
    assert.deepEqual(untouched(disk(), made), untouched(hub.text, {}));
  } finally {
    await hub.close();
  }
});

test("what was taken but never answered is not put in twice", { skip, timeout: 60_000 }, async () => {
  const hub = await threeOnAFile("Pendulum.mo");
  try {
    const [ada] = hub.people;
    const made = { Ada: ["// Ada never heard back"] };
    let deaf = false;
    let unheard = 0; // answers that never reached her
    // an answer comes over the socket, or as the reply to a POST while the socket is down
    await ada.page.routeWebSocket(/\/live\/socket/, (socket) => {
      socket.connectToServer().onMessage((message) => {
        if (!deaf) socket.send(message);
        else if (String(message).includes('"type":"response"')) unheard++;
      });
    });
    await ada.page.route("**/live/steps", async (route) => {
      if (!deaf) return route.continue();
      await route.fetch();
      await route.abort();
      unheard++;
    });
    // the socket she has opened before it could be watched
    await ada.page.reload();
    await openText(ada.page, "Pendulum.mo");

    deaf = true;
    await typeAfter(ada.page, "der(w)", made.Ada[0]);
    assert.ok(await until(() => fs.readFileSync(hub.file, "utf8") !== hub.text), "the first keys are taken");
    assert.ok(await until(() => unheard > 0), "and the answer to them is lost");
    // the connection goes and comes back: joining again is all her page learns of what was taken
    await ada.page.context().setOffline(true);
    deaf = false;
    await ada.page.context().setOffline(false);
    await agree(hub.people, hub.file, made);
    assert.deepEqual(untouched(fs.readFileSync(hub.file, "utf8"), made), untouched(hub.text, {}));
  } finally {
    await hub.close();
  }
});

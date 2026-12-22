// Three people type into one model at once, one undoes, one opens it again. The flow of Julix's "two signed-in windows
// type, undo locally, reconnect" (test/live.test.ts), with three people and a .mo file; lost.test.ts has its reconnect.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { needs } from "./needs.ts";
import { threeOnAFile } from "./room.ts";
import { agree, openText, typeAfter, untouched, until } from "./text.ts";

test("three people type at once: nothing is lost or twice, and Undo takes back one's own", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 60_000,
}, async () => {
  const hub = await threeOnAFile("Pendulum.mo");
  try {
    const [ada, ben, cleo] = hub.people;
    const made: Record<string, string[]> = {
      Ada: ["// Ada on the rod"],
      Ben: ["// Ben on the rate"],
      Cleo: ["// Cleo on the torque"],
    };
    // each at a place of their own
    await Promise.all([
      typeAfter(ada.page, "parameter Real l", made.Ada[0]),
      typeAfter(ben.page, "Real w ", made.Ben[0]),
      typeAfter(cleo.page, "der(w)", made.Cleo[0]),
    ]);
    await agree(hub.people, hub.file, made);

    // all three at one place
    await Promise.all(
      hub.people.map((p) => {
        made[p.name].push(`// ${p.name} under equation`);
        return typeAfter(p.page, "equation", `// ${p.name} under equation`);
      }),
    );
    await agree(hub.people, hub.file, made);

    // Ada takes back her last line: hers goes, and nobody else's
    const gone = made.Ada.pop() as string;
    for (let presses = 0; presses < 5; presses++) {
      await ada.page.keyboard.press("ControlOrMeta+z");
      if (await until(() => !fs.readFileSync(hub.file, "utf8").includes("Ada under"), 1000)) break;
    }
    // a last line from someone else: what was on its way has arrived when this has
    made.Ben.push("// Ben was last");
    await typeAfter(ben.page, "end Pendulum", made.Ben[made.Ben.length - 1]);
    await agree(hub.people, hub.file, made);
    const disk = fs.readFileSync(hub.file, "utf8");
    assert.ok(!disk.includes(gone), "the undone line is still there");
    assert.deepEqual(untouched(disk, made), untouched(hub.text, {}), "the model's own lines are as they were");

    // and whoever opens it again has all of it
    await cleo.page.reload();
    await openText(cleo.page, "Pendulum.mo");
    await agree(hub.people, hub.file, made);
  } finally {
    await hub.close();
  }
});

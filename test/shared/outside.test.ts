// The file changes outside the live text (the host's editor, another app) while people type. The cases of Julix's
// test/sharedHub.test.ts and "a replacement wins after retry" (test/live.test.ts), seen from three people's pages.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { needs } from "./needs.ts";
import { threeOnAFile } from "./room.ts";
import { agree, textSeen, typeAfter, untouched, until } from "./text.ts";

/** Every recovery copy of the hub, in one text. */
function recovered(root: string) {
  const dir = path.join(root, ".paperboat/articula/recovery");
  if (!fs.existsSync(dir)) return "";
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf8"))
    .join("\n");
}

/** Another program saves `text` as an editor does: whole, in one step. */
function save(file: string, text: string) {
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

test("a change from outside joins the live text; one that replaces it keeps what was not written", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 60_000,
}, async () => {
  const hub = await threeOnAFile("Pendulum.mo");
  try {
    const [ada, ben, cleo] = hub.people;
    const disk = () => fs.readFileSync(hub.file, "utf8");
    const made: Record<string, string[]> = { Ada: ["// Ada before the host saved"], Ben: [] };
    await typeAfter(ada.page, "parameter Real l", made.Ada[0]);
    await agree(hub.people, hub.file, made);

    // the host changes another line while Ben is in the middle of typing
    made.Ben.push("// Ben was typing while the host saved this file");
    const typing = typeAfter(ben.page, "Real w ", made.Ben[0]);
    assert.ok(await until(() => disk().includes("// Ben was")), "Ben's typing reaches the file");
    save(hub.file, disk().replace("g = 9.81", "g = 9.80665"));
    await typing;
    await agree(hub.people, hub.file, made);
    assert.deepEqual(
      untouched(disk(), made),
      untouched(hub.text.replace("g = 9.81", "g = 9.80665"), {}),
      "the host's change is in, and every other line is as it was",
    );

    // a program saves the copy it read before anybody typed (the host's editor, left open): the lines typed here leave
    // the file, and a recovery copy keeps them
    save(hub.file, hub.text);
    await agree(hub.people, hub.file, {});
    assert.equal(disk(), hub.text);
    for (const line of [made.Ada[0], made.Ben[0]])
      assert.ok(recovered(hub.root).includes(line), `no recovery copy holds ${line}`);

    // the file can't be written, so what Cleo types is only in the live text when another program replaces the file
    // with one that shares no line with it
    made.Cleo = ["// Cleo while the file could not be written"];
    fs.chmodSync(hub.file, 0o444);
    await typeAfter(cleo.page, "der(w)", made.Cleo[0]);
    assert.ok(await until(async () => (await textSeen(ada.page)).includes(made.Cleo[0])), "Cleo's line is shared");
    assert.ok(!disk().includes(made.Cleo[0]), "the file is not written");
    const other = 'model Pendulum "Rewritten"\n  Real x;\nend Pendulum ;\n';
    save(hub.file, other);
    await agree(hub.people, hub.file, {});
    assert.equal(disk(), other);
    assert.ok(recovered(hub.root).includes(made.Cleo[0]), "a recovery copy holds what was not written");
  } finally {
    await hub.close();
  }
});

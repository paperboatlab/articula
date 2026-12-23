// A hub whose code can run a program, shared with running code on. A guest has the notice with Allow; what they type in
// the live text keeps what they allowed; a change from outside asks again. Nothing of it is written for the host.
// Needs: the app shared (share/), the server's guest rules, the live routes and live text in the Text view.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launch, tempDir } from "../browser.ts";
import { startFront } from "./front.ts";
import { furutaLab } from "./hub.ts";
import { needs } from "./needs.ts";
import { signIn } from "./people.ts";
import { openText, textSeen, typeAfter, until } from "./text.ts";

// were it run, it would make one empty file
const RIG = `model Rig "Reads its rig"
  function reading
    output Integer n;
    external "C" n = system("touch ran") annotation(Include="#include <stdlib.h>");
  end reading;
  Real y[reading() + 1] = {1};
end Rig;
`;

/** What this computer itself has allowed, as kept for its owner. */
function hostAllowed() {
  // PAPERBOAT_HOME is the sandbox's: the scenarios run in one (startFront refuses otherwise)
  const file = path.join(process.env.PAPERBOAT_HOME ?? "", "articula/allowed-code.txt");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

test("a guest who may run code allows it for the share, and typing in the live text keeps it", {
  skip: needs("share", "guestRules", "liveRoutes", "liveText"),
  timeout: 180_000,
}, async () => {
  const tmp = tempDir("articula-shared-run-");
  const root = furutaLab(tmp);
  const file = path.join(root, "Rig.mo");
  fs.writeFileSync(file, RIG);
  const before = hostAllowed();
  let front: Awaited<ReturnType<typeof startFront>> | undefined;
  let browser: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    front = await startFront(root, { execute: true });
    browser = await launch();
    const { page, errors } = await signIn(browser, front, "Ada", { patience: 60_000 });
    const notice = page.locator(".code-notice");
    const diagram = () => page.getByRole("radio", { name: "Diagram" }).click();
    const text = () => page.getByRole("radio", { name: "Text" }).click();

    await openText(page, "Rig.mo");
    await diagram();
    await notice.getByRole("button", { name: "Allow" }).click();
    await notice.waitFor({ state: "detached" });

    await text();
    await typeAfter(page, "Real y", "// typed by Ada");
    assert.ok(await until(() => fs.readFileSync(file, "utf8").includes("// typed by Ada")), "typing reaches the file");
    assert.equal(fs.readFileSync(file, "utf8"), await textSeen(page));
    // the diagram reads the class again: a refusal would bring the notice back
    await diagram();
    await page.waitForTimeout(5000);
    assert.equal(await notice.count(), 0, "what was typed here holds nothing back");

    // the control: the same kind of line from another program does
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("// typed by Ada", "// written outside"));
    await notice.getByRole("button", { name: "Allow" }).waitFor();

    assert.equal(hostAllowed(), before, "nothing is kept for the host");
    assert.equal(fs.existsSync(path.join(root, "ran")), false);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await front?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

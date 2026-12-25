// End to end in a browser: a .mo file another program writes into the open folder shows in Files by itself. Needs the
// built page (npm run build), the built server (npm run build:server), omc (paperboat's omc runtime) and a Chrome or
// Chromium; skipped without.
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("filesFollow.test.ts", { omc: true });

test("a model another program writes into the folder shows in Files", { skip, timeout: 600_000 }, async () => {
  const tmp = tempDir("articula-follow-");
  const lab = path.join(tmp, "work", "Lab");
  fs.mkdirSync(lab, { recursive: true });
  fs.writeFileSync(path.join(lab, "package.mo"), "package Lab\nend Lab;\n");
  fs.writeFileSync(path.join(lab, "Plant.mo"), "within Lab;\nmodel Plant\nend Plant;\n");
  const { page, close } = await startApp(path.join(lab, "Plant.mo"), tmp);
  const row = (name: string) => page.getByRole("treeitem", { name: new RegExp(`\\b${name}\\b`) });
  try {
    await row("Plant").waitFor({ timeout: 180_000 });
    fs.writeFileSync(path.join(lab, "Late.mo"), "within Lab;\nmodel Late\nend Late;\n");
    await row("Late").waitFor({ timeout: 30_000 });
    if (process.env.PB_SHOTS)
      await page.screenshot({ path: path.join(process.env.PB_SHOTS, "articula-files-follow.png") });
  } finally {
    await close();
  }
});

// End to end in a browser: what the browser keeps for a model goes by its file, so that two models don't share their
// setups and signals. Needs the built page (npm run build), the built server (npm run build:server), omc (paperboat's
// omc runtime) and a Chrome or Chromium; skipped without.
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { skipServer, startApp, tempDir } from "./browser.ts";

const skip = skipServer("keptByFile.test.ts", { omc: true });

const lag = (name: string) => `model ${name}
  Modelica.Blocks.Interfaces.RealInput u annotation(Placement(transformation(extent = {{-20, -20}, {20, 20}})));
  Real x(start = 0, fixed = true);
equation
  der(x) = u - x;
end ${name};
`;

test("a model's setup and signals are kept by its file, and what was kept by its name is taken over (#703)", {
  skip,
  timeout: 600_000,
}, async () => {
  const tmp = tempDir("articula-kept-");
  const work = path.join(tmp, "work");
  fs.mkdirSync(work);
  for (const name of ["A", "B"]) fs.writeFileSync(path.join(work, `${name}.mo`), lag(name));
  const file = path.join(work, "A.mo");
  const { page, port, close } = await startApp(file, tmp, { go: false });
  try {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("seeded")) return;
      sessionStorage.setItem("seeded", "1");
      localStorage.setItem("articula-solver:A", '{"method":"cvode"}');
    });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator('.react-flow__node[data-id="u"]').waitFor({ timeout: 180_000 });
    await page.waitForFunction(
      (f) =>
        localStorage.getItem(`articula-solver:${f}`)?.includes("cvode") && !localStorage.getItem("articula-solver:A"),
      file,
      { timeout: 30_000 },
    );

    const signal = page.getByRole("textbox", { name: "u value", exact: true });
    await signal.fill("5");
    await page.getByRole("tree", { name: "Workspace" }).getByText("B", { exact: true }).click();
    await page.getByRole("tab", { name: /B/ }).first().waitFor();
    await page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('input[aria-label="u value"]')?.value === "0",
      null,
      { timeout: 60_000 },
    );

    // renamed in Files, its setup and signals are the renamed file's
    const rows = page.getByRole("tree", { name: "Workspace" });
    await rows.getByText("A", { exact: true }).click();
    await page.waitForFunction(
      () => document.querySelector<HTMLInputElement>('input[aria-label="u value"]')?.value === "5",
      null,
      { timeout: 60_000 },
    );
    await rows.getByText("A", { exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /Rename/ }).click();
    await page.getByLabel("New class name").fill("C");
    await page.getByRole("button", { name: "Rename", exact: true }).click(); // once it knows what uses the class
    await page.waitForFunction(
      (f) =>
        localStorage.getItem(`articula-solver:${f}`)?.includes("cvode") &&
        document.querySelector<HTMLInputElement>('input[aria-label="u value"]')?.value === "5",
      path.join(work, "C.mo"),
      { timeout: 60_000 },
    );
  } finally {
    await close();
  }
});

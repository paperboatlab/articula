import assert from "node:assert/strict";
import { test } from "node:test";
import { domainColor, domainOf, inked } from "../src/canvas/domain.ts";

test("domain: a class takes its domain from its path; a user's class has none", () => {
  assert.equal(domainOf("Modelica.Blocks.Math.Gain"), "signal");
  assert.equal(domainOf("Modelica.Electrical.Analog.Basic.Resistor"), "electrical");
  assert.equal(domainOf("Modelica.Mechanics.Rotational.Components.Damper"), "rotational");
  assert.equal(domainOf("Modelica.Mechanics.Translational.Components.Mass"), "translational");
  assert.equal(domainOf("Modelica.Thermal.HeatTransfer.Components.HeatCapacitor"), "thermal");
  assert.equal(domainOf("MyPackage.Thing"), undefined);
  assert.equal(domainColor(undefined), undefined);
  assert.equal(domainColor("thermal"), "var(--dom-thermal)");
});

test("domain: a part with no domain has each port in its connector's, so a net is of one ink", () => {
  const pin = "Modelica.Electrical.Analog.Interfaces.PositivePin";
  const def = { kind: "acausal", handle: "square", size: 8, weight: 1.2 } as const;
  const connectors = { [pin]: def, "My.Plug": { ...def, color: "#c04020" } };
  const board = inked("PaperboatHardware.RoverUno", connectors);
  assert.equal(board[pin]!.color, "var(--dom-electrical)");
  assert.equal(board["My.Plug"]!.color, "#c04020", "a connector's own colour stays");
  assert.equal(inked("Modelica.Electrical.Analog.Basic.Ground", connectors), connectors);
});

test("domain colours are the kit's tokens (paperboat-ui#165), never articula's own copy", async () => {
  const fs = await import("node:fs"),
    module = await import("node:module"),
    path = await import("node:path");
  const ROOT = process.cwd(); // npm test runs here (the tests run bundled from elsewhere)
  const tokens = fs.readFileSync(
    module.createRequire(path.join(ROOT, "package.json")).resolve("@paperboatlab/ui/tokens.css"),
    "utf8",
  );
  const paths = [
    "Modelica.Blocks.Math.Gain",
    "Modelica.Electrical.Analog.Basic.Resistor",
    "Modelica.Mechanics.Rotational.Components.Damper",
    "Modelica.Mechanics.Translational.Components.Mass",
    "Modelica.Mechanics.MultiBody.Parts.Body",
    "Modelica.Thermal.HeatTransfer.Components.HeatCapacitor",
    "Modelica.Fluid.Vessels.OpenTank",
    "Modelica.Magnetic.FluxTubes.Basic.Ground",
  ];
  for (const d of paths.map(domainOf)) assert.match(tokens, new RegExp(`--dom-${d}:`), `the kit defines --dom-${d}`);
  const own = fs
    .readdirSync(path.join(ROOT, "src"), { recursive: true })
    .filter((f) => String(f).endsWith(".css"))
    .flatMap((f) =>
      [...fs.readFileSync(path.join(ROOT, "src", String(f)), "utf8").matchAll(/(--dom-[\w-]+)\s*:/g)].map(
        (m) => `${f}: ${m[1]}`,
      ),
    );
  assert.deepEqual(own, [], "no stylesheet of articula's sets a domain colour");
});

// Connector classes are named in full: a rotational and a translational flange in one model are both `Flange_a`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { detectDomainAndFix } from "../src/notch/notch.ts";
import { classLook } from "../src/store/looks.ts";
import { throughPorts } from "../src/store/splice.ts";
import { wireError } from "../src/store/wires.ts";
import type { StudioModel } from "../src/model/types.ts";
import type { OmcCalls } from "../src/omc/omc.ts";

const turns = "Modelica.Mechanics.Rotational.Interfaces.";
const slides = "Modelica.Mechanics.Translational.Interfaces.";
const pins = "Modelica.Electrical.Analog.Interfaces.";
const acausal = (potential: string, flow: string) => ({
  kind: "acausal" as const,
  handle: "square" as const,
  size: 10 as const,
  weight: 1.8 as const,
  potential: [{ id: potential, unit: "" }],
  flow: [{ id: flow, unit: "" }],
});
const connectors = {
  [`${turns}Flange_a`]: acausal("phi", "tau"),
  [`${turns}Flange_b`]: acausal("phi", "tau"),
  [`${slides}Flange_a`]: acausal("s", "f"),
  [`${slides}Flange_b`]: acausal("s", "f"),
  [`${pins}PositivePin`]: acausal("v", "i"),
  [`${pins}NegativePin`]: acausal("v", "i"),
  "Lab.Pin": acausal("v", "i"), // a library's own, holding the same
};
const port = (id: string, cls: string) => ({ id, class: cls, side: "left" as const, at: 50 });
const part = (name: string, ...ports: ReturnType<typeof port>[]) => ({ name, class: `Lab.${name}`, ports });
const inertia = part("inertia", port("flange_a", `${turns}Flange_a`), port("flange_b", `${turns}Flange_b`));
const mass = part("mass", port("flange_a", `${slides}Flange_a`), port("flange_b", `${slides}Flange_b`));
const resistor = part("resistor", port("p", `${pins}PositivePin`), port("n", `${pins}NegativePin`));
const own = part("own", port("a", "Lab.Pin"));
const model = { components: [inertia, mass, resistor, own], connections: [], connectors } as unknown as StudioModel;

test("a rotational flange and a translational one don't join, and the words say which is which", () => {
  assert.equal(
    wireError(model, "inertia.flange_b", "mass.flange_a"),
    "a Rotational Flange_b does not join a Translational Flange_a",
  );
  assert.equal(wireError(model, "inertia.flange_b", "inertia.flange_a"), null);
  assert.equal(wireError(model, "mass.flange_b", "mass.flange_a"), null);
  // as before: the two pins of a name, a library's own pin that holds the same, and another kind of port
  assert.equal(wireError(model, "resistor.n", "resistor.p"), null);
  assert.equal(wireError(model, "resistor.p", "own.a"), null);
  assert.equal(wireError(model, "resistor.p", "inertia.flange_a"), "a PositivePin does not join a Flange_a");
});

test("a part goes into a wire through the ports of the wire's own flange", () => {
  assert.deepEqual(throughPorts(inertia.ports, connectors, `${turns}Flange_b`), { into: "flange_a", out: "flange_b" });
  assert.deepEqual(throughPorts(mass.ports, connectors, `${turns}Flange_b`), {
    why: "it has fewer than two Rotational Flange ports to run the wire through",
  });
  assert.deepEqual(throughPorts(resistor.ports, connectors, "Lab.Pin"), { into: "p", out: "n" });
});

test("a model's own connector keeps its full name, and is drawn by the built-in look where omc says none", async () => {
  const omc = (answer: unknown) => ({ op: async () => answer, call: async () => '"connector"' }) as unknown as OmcCalls;
  const cls = `${slides}Flange_a`;
  const said = await classLook(omc({ connectors: { [cls]: connectors[cls] } }), new Map(), cls, "rod");
  assert.equal(said.icon?.ports?.[0].class, cls);
  assert.deepEqual(said.connectors[cls], connectors[cls]);
  const unsaid = await classLook(omc({ connectors: {} }), new Map(), cls, "rod");
  assert.equal(unsaid.icon?.ports?.[0].class, cls);
  assert.equal(unsaid.connectors[cls].size, 10);
});

test("the fix for an open flange is its domain's", () => {
  const fix = (cls: string) => detectDomainAndFix(mass as never, port("x", cls), undefined).fix?.className;
  assert.equal(fix(`${slides}Flange_a`), "Modelica.Mechanics.Translational.Components.Fixed");
  assert.equal(fix("Lab.Flange_a"), "Modelica.Mechanics.Rotational.Components.Fixed");
});

// A bus (an expandable connector) is wired at its port: a signal of it goes in there, and a bus is wired to a bus. A
// signal needs a name in the bus to join it, so that wire is refused in words.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classLook } from "../src/store/looks.ts";
import { portOf, wireError } from "../src/store/wires.ts";
import type { StudioModel } from "../src/model/types.ts";
import type { OmcCalls } from "../src/omc/omc.ts";

const omc = {
  op: async () => ({ connectors: {} }),
  call: async () => '"expandable connector"',
} as unknown as OmcCalls;

test("a signal of a bus goes in at its port, and a bus is wired to a bus", async () => {
  const look = await classLook(
    omc,
    new Map(),
    "Modelica.Blocks.Examples.BusUsage_Utilities.Interfaces.ControlBus",
    "bus",
  );
  assert.equal(look.connector, true);
  assert.deepEqual(look.icon?.ports, [{ id: "bus", class: "ControlBus", side: "right", at: 50 }]);
  assert.equal(look.connectors.ControlBus.kind, "expandable");

  const port = (id: string, cls: string) => ({ id, class: cls, side: "left" as const, at: 50 });
  const model = {
    components: [
      { name: "bus", ports: [port("bus", "ControlBus")] },
      { name: "s", ports: [port("controlBus", "ControlBus"), port("y", "RealOutput")] },
    ],
    connections: [],
    connectors: { ...look.connectors, RealOutput: { kind: "output", handle: "circle", size: 8, weight: 1.2 } },
  } as unknown as StudioModel;
  assert.equal(portOf(model, "bus.speed")?.port.id, "bus");
  assert.equal(portOf(model, "s.controlBus.speed")?.port.id, "controlBus");
  assert.equal(portOf(model, "s.y.speed"), null);
  assert.equal(wireError(model, "bus", "s.controlBus"), null);
  assert.match(wireError(model, "s.y", "bus") ?? "", /under a name/);
  assert.match(wireError(model, "bus", "s.y") ?? "", /under a name/);
});

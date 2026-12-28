// A bus (an expandable connector) is wired at its port: a signal of it goes in there, and a bus is wired to a bus. A
// signal joins it under a name, which the diagram asks: what a name would be in the bus is said here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { busesAt, intoBus, namedEnds, nameIn, signalsIn } from "../src/store/bus.ts";
import { classLook } from "../src/store/looks.ts";
import { connectExprs } from "../src/store/plans.ts";
import { portOf, wireError } from "../src/store/wires.ts";
import type { StudioModel } from "../src/model/types.ts";
import type { OmcCalls } from "../src/omc/omc.ts";

const omc = {
  op: async () => ({ connectors: {} }),
  call: async () => '"expandable connector"',
} as unknown as OmcCalls;

test("a signal of a bus goes in at its port, and a bus is wired to a bus", async () => {
  const controlBus = "Modelica.Blocks.Examples.BusUsage_Utilities.Interfaces.ControlBus";
  const look = await classLook(omc, new Map(), controlBus, "bus");
  assert.equal(look.connector, true);
  assert.deepEqual(look.icon?.ports, [{ id: "bus", class: controlBus, side: "right", at: 50 }]);
  assert.equal(look.connectors[controlBus].kind, "expandable");

  const port = (id: string, cls: string) => ({ id, class: cls, side: "left" as const, at: 50 });
  const model = {
    components: [
      { name: "bus", ports: [port("bus", controlBus)] },
      { name: "s", ports: [port("controlBus", controlBus), port("y", "RealOutput")] },
    ],
    connections: [],
    connectors: { ...look.connectors, RealOutput: { kind: "output", handle: "circle", size: 8, weight: 1.2 } },
  } as unknown as StudioModel;
  assert.equal(portOf(model, "bus.speed")?.port.id, "bus");
  assert.equal(portOf(model, "s.controlBus.speed")?.port.id, "controlBus");
  assert.equal(portOf(model, "s.y.speed"), null);
  assert.equal(wireError(model, "bus", "s.controlBus"), null);
  assert.equal(wireError(model, "s.y", "bus"), null, "let go on the bus: its name is asked then");
  assert.equal(wireError(model, "bus", "s.y"), null);
  assert.deepEqual(intoBus(model, "s.y", "bus"), { signal: "s.y", bus: "bus" });
  assert.deepEqual(intoBus(model, "s.controlBus", "s.y"), { signal: "s.y", bus: "s.controlBus" });
  assert.equal(intoBus(model, "bus", "s.controlBus"), null);
  assert.equal(intoBus(model, "s.y", "bus.speed"), null, "it has its name");
  assert.match((connectExprs(model, "s.y", "bus") as { error: string }).error, /under a name/);
  assert.deepEqual(connectExprs({ ...model, name: "Rig" }, "s.y", "bus.speed"), {
    exprs: ["addConnection(s.y, bus.speed, Rig)"],
  });
});

test("what a name would be in a bus: a new signal, one it has, or none, and why", () => {
  const kinds = { Out: "output", In: "input", Pin: "acausal", Flange_a: "acausal", Bus: "expandable" } as const;
  const part = (name: string, ...ports: [string, keyof typeof kinds][]) => ({
    name,
    ports: ports.map(([id, cls]) => ({ id, class: cls, side: "left" as const, at: 50 })),
  });
  const model = {
    name: "Rig",
    components: [
      ...[part("bus", ["bus", "Bus"]), part("far", ["far", "Bus"]), part("u", ["u", "In"])],
      ...[part("k", ["y", "Out"]), part("q", ["y", "Out"]), part("g", ["u", "In"]), part("h", ["u", "In"])],
      ...[part("r", ["p", "Pin"]), part("m", ["flange", "Flange_a"]), part("s", ["bus", "Bus"], ["y", "Out"])],
    ],
    connections: [
      { a: "k.y", b: "bus.speed" },
      { a: "bus.speed", b: "g.u" },
      { a: "far.load", b: "h.u" },
      { a: "r.p", b: "bus.wire" },
      { a: "bus", b: "s.bus" },
      { a: "far", b: "s.bus" },
      { a: "bus.sub.x", b: "h.u" },
      { a: "bus.busy", b: "g.u" },
    ],
    connectors: Object.fromEntries(Object.entries(kinds).map(([cls, kind]) => [cls, { kind }])),
  } as unknown as StudioModel;
  const is = (signal: string, name: string, bus = "bus") => nameIn(model, signal, bus, name);

  assert.deepEqual(busesAt(model, "bus"), ["bus", "s.bus", "far"]);
  assert.deepEqual([...signalsIn(model, "s.bus").keys()], ["speed", "load", "wire", "sub", "busy"]);

  const ends = (signal: string) => namedEnds(model, { signal, bus: "bus" }, "x");
  assert.deepEqual(ends("q.y"), ["q.y", "bus.x"]);
  assert.deepEqual(ends("u"), ["u", "bus.x"], "the model's own input feeds it");
  assert.deepEqual(ends("g.u"), ["bus.x", "g.u"], "as the signal goes");
  assert.deepEqual(ends("r.p"), ["r.p", "bus.x"]);

  assert.deepEqual(is("q.y", "torque"), {}, "a new one");
  assert.deepEqual(is("h.u", "speed"), { joins: ["k.y", "g.u"] });
  assert.deepEqual(is("q.y", "load"), { joins: ["h.u"] }, "a bus wired to it has it, which only takes it");
  assert.deepEqual(is("g.u", "speed", "far"), { why: "g.u is speed in it already" });
  assert.deepEqual(is("q.y", "speed"), { why: "speed comes from k.y already" });
  assert.deepEqual(is("u", "speed"), { why: "speed comes from k.y already" }, "the model's own input feeds it");
  assert.match(is("m.flange", "wire").why!, /^wire is r\.p: a Flange_a does not join a Pin$/);
  assert.deepEqual(is("q.y", "sub"), { why: "sub is a bus of its own in it" });
  for (const name of ["", "2nd", "a b", "a.b", "é"]) assert.match(is("q.y", name).why!, /starts with a letter or _/);
  assert.match(is("q.y", "end").why!, /word of Modelica/);
  for (const name of ["_a", "end1", "End"]) assert.deepEqual(is("q.y", name), {});
});

test("a signal a bus has by name goes into another bus as any signal does, not as a bus", () => {
  const port = (id: string, cls: string) => ({ id, class: cls, side: "left" as const, at: 50 });
  const part = (name: string, id: string, cls: string) => ({ name, ports: [port(id, cls)] });
  const model = {
    name: "Rig",
    components: [
      ...[part("bus", "bus", "Bus"), part("s", "controlBus", "Bus"), part("two", "two", "Bus")],
      ...[part("k", "y", "Out"), part("q", "y", "Out"), part("g", "u", "In")],
    ],
    connections: [
      { a: "k.y", b: "bus.speed" },
      { a: "bus.speed", b: "g.u" },
      { a: "bus.level", b: "g.u" },
      { a: "bus.sub.x", b: "g.u" },
      { a: "s.controlBus.torque", b: "g.u" },
      { a: "q.y", b: "two.taken" },
    ],
    connectors: { Out: { kind: "output" }, In: { kind: "input" }, Bus: { kind: "expandable" } },
  } as unknown as StudioModel;
  const is = (m: StudioModel, signal: string, name: string, bus = "two") => nameIn(m, signal, bus, name);

  assert.deepEqual(intoBus(model, "bus.speed", "two"), { signal: "bus.speed", bus: "two" });
  assert.deepEqual(intoBus(model, "two", "s.controlBus.torque"), { signal: "s.controlBus.torque", bus: "two" });
  assert.equal(intoBus(model, "bus.sub", "two"), null, "a bus in a bus is a bus");
  assert.match((connectExprs(model, "bus.speed", "two") as { error: string }).error, /under a name/);
  assert.deepEqual(connectExprs(model, "bus.speed", "two.speed"), {
    exprs: ["addConnection(bus.speed, two.speed, Rig)"],
  });
  assert.deepEqual(namedEnds(model, { signal: "bus.speed", bus: "two" }, "speed"), ["bus.speed", "two.speed"]);

  assert.deepEqual(is(model, "bus.speed", "speed"), {}, "a new one there");
  assert.deepEqual(is(model, "bus.speed", "taken"), { why: "taken comes from q.y already" }, "k.y feeds speed");
  assert.deepEqual(is(model, "bus.level", "taken"), { joins: ["q.y"] }, "nothing feeds level: it may take q.y's");

  // once it is in the second bus, it is fed there by what feeds it here
  const both = { ...model, connections: [...model.connections, { a: "bus.speed", b: "two.speed" }] };
  assert.deepEqual(is(both, "q.y", "speed"), { why: "speed comes from k.y already" });
  assert.deepEqual(is(both, "bus.speed", "speed"), { why: "bus.speed is speed in it already" });
  // and in a bus that is one with its own
  const one = { ...model, connections: [...model.connections, { a: "bus", b: "two" }] };
  assert.deepEqual(is(one, "bus.speed", "speed"), { why: "bus.speed is speed in it already" });
});

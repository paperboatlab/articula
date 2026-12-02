// Simulate's model pick (#73): the open tabs in a Select, and the store's op runs the one picked.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StudioModel } from "../src/model/types.ts";
import type { OmcClient, OmcStatus } from "../src/omc/omc.ts";
import { Simulate, changedOf, overridable } from "../src/simulate/Simulate.tsx";
import { useStudioStore, type Actions } from "../src/store/index.tsx";

const STATUS: OmcStatus = { state: "ready", version: "OpenModelica 1.27.0" };

test("simulate sends the picked model to the op", async () => {
  const sent: [string, unknown][] = [];
  const omc = { op: (op: string, args: unknown) => (sent.push([op, args]), Promise.resolve({ t: [], series: {}, names: [] })) } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  await actions!.simulate(2, {}, { method: "euler" }, undefined, "Pendulum");
  assert.deepEqual(sent, [["simulate", { model: "Pendulum", stop: 2, inputs: {}, method: "euler" }]]);
  // no pick and no model open: nothing to run
  await assert.rejects(actions!.simulate(2), { message: "no model" });
});

test("the Select lists the open models when there is more than one", () => {
  const model = { name: "Motor", entries: [] } as unknown as StudioModel;
  const html = (models: string[]) => renderToStaticMarkup(createElement(Simulate, { actions: {} as Actions, model, models }));
  assert.match(html(["Motor", "Pendulum"]), /aria-label="Model to simulate"/);
  assert.match(html(["Motor", "Pendulum"]), />Motor</);
  assert.doesNotMatch(html(["Motor"]), /Model to simulate/);
});

test("Re-simulate (#109): a run's overrides and rerun go to the op; none, and the op is as before", async () => {
  const sent: unknown[] = [];
  const omc = { op: (_: string, args: unknown) => (sent.push(args), Promise.resolve({ t: [], series: {}, names: [], rebuilt: false })) } as unknown as OmcClient;
  let actions: Actions | undefined;
  const Probe = () => ((actions = useStudioStore(omc, STATUS).actions), null);
  renderToStaticMarkup(createElement(Probe));
  const r = await actions!.simulate(1, {}, undefined, undefined, "Pendulum", { overrides: { alpha0: 0.3 }, rerun: true });
  assert.equal(r.rebuilt, false);
  await actions!.simulate(1, {}, undefined, undefined, "Pendulum", { overrides: {} });
  assert.deepEqual(sent, [
    { model: "Pendulum", stop: 1, inputs: {}, overrides: { alpha0: 0.3 }, rerun: true },
    { model: "Pendulum", stop: 1, inputs: {} },
  ]);
});

test("what Re-simulate would change: the overrides that differ from the shown run's", () => {
  assert.deepEqual(changedOf({}, {}), []);
  assert.deepEqual(changedOf({ alpha0: 0.3 }, {}), ["alpha0"]);
  assert.deepEqual(changedOf({ alpha0: 0.3 }, { alpha0: 0.3 }), []);
  assert.deepEqual(changedOf({}, { alpha0: 0.3 }), ["alpha0"]);  // back to the model's value is a change too
  assert.deepEqual(changedOf({ mp: 1, Bp: 2 }, { mp: 1 }), ["Bp"]);
  const model = { params: [{ id: "alpha0", type: "number", default: 0.035 }, { id: "on", type: "boolean", default: true }] } as unknown as StudioModel;
  assert.deepEqual(overridable(model).map((p) => p.id), ["alpha0"]);
});

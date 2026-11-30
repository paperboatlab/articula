// Simulate's model pick (#73): the open tabs in a Select, and the store's op runs the one picked.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StudioModel } from "../src/model/types.ts";
import type { OmcClient, OmcStatus } from "../src/omc/omc.ts";
import { Simulate } from "../src/simulate/Simulate.tsx";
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

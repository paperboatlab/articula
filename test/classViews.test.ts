// What the open class can do (shell/classViews.ts): a station of any model or block, as the command `articula export` writes one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StudioModel } from "../src/model/types.ts";
import { useClassViews } from "../src/shell/classViews.ts";
import type { Workspace } from "../src/shell/workspace.ts";
import { exportKinds } from "../src/transfer/Transfer.tsx";

function views(classKind: string) {
  const file = "/w/Swing.mo";
  const model = { name: "Swing", file, components: [], params: [], entries: [] } as unknown as StudioModel;
  const workspace = { entries: [{ path: file, name: "Swing.mo", kind: "class", classKind }] } as unknown as Workspace;
  let got: ReturnType<typeof useClassViews> | undefined;
  const Reads = () => {
    got = useClassViews({
      ...{ model, workspace, shapeRun: null, stageView: "diagram", setStageView: () => undefined },
      omc: { call: async () => "" } as never,
    });
    return null;
  };
  renderToStaticMarkup(createElement(Reads));
  const { canExport, exportWhy } = got!;
  const station = exportKinds({ model, canExport, stationWhy: exportWhy || undefined, run: null })[0]!;
  return { canExport, why: station.why };
}

test("Station is there for a model with no input, output or public parameter, and not for a connector", () => {
  assert.deepEqual(views("model"), { canExport: true, why: undefined });
  assert.deepEqual(views("block"), { canExport: true, why: undefined });
  assert.deepEqual(views("connector"), {
    canExport: false,
    why: "only a model or a block can be exported to Paperboat",
  });
});

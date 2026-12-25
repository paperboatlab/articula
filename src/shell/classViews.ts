// What the open class can do, by its kind from omc: the stage's views it offers (no diagram for a connector, no 3D
// without MultiBody parts or a run), the mark of each open one's tab, and whether it can be exported to Paperboat and
// why not.
import { type Dispatch, type SetStateAction, useEffect, useMemo, useState } from "react";
import type { StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import { atom, parseValue } from "../omc/parse.ts";
import type { ShapeRun } from "../viewport3d/Viewport3D.tsx";
import type { Stage } from "./commands.ts";
import { type Doc, openClassKind, type Workspace, type WorkspaceEntry } from "./workspace.ts";

export type ClassViewsOf = {
  model: StudioModel | undefined;
  omc: OmcClient;
  setStageView: Dispatch<SetStateAction<Stage>>;
  shapeRun: ShapeRun | null;
  stageView: Stage;
  workspace: Workspace | null;
};

export function useClassViews(o: ClassViewsOf) {
  const { model, omc, setStageView, shapeRun, stageView, workspace } = o;
  // each opened class's own kind, from omc: a model the Files tree doesn't list (a hub's pedal/ToneFilter.mo) exports too
  const [own, setOwn] = useState<Record<string, string>>({});
  const { name, file, unread } = model ?? {};
  useEffect(() => {
    let live = true;
    if (name && !unread)
      void omc.call(`getClassRestriction(${name})`, { model: name, from: file }).then(
        (a) => live && setOwn((was) => ({ ...was, [file ?? name]: atom(parseValue(a)) })),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [omc, name, file, !unread]);
  // by its file: another one may have a class of its name
  const kindOf = (file: string | undefined, cls = "") =>
    openClassKind(
      own[file ?? cls] ?? "",
      workspace?.entries.find((entry) => entry.path === file),
    );
  const classKind = kindOf(model?.file, name);
  /** An open class as its row in Files is marked. */
  const markOf = (doc: Doc): Pick<WorkspaceEntry, "kind" | "classKind"> => ({
    kind: /(^|[\\/])package\.mo$/.test(doc.file) ? "package" : "class",
    classKind: kindOf(doc.file, doc.name) ?? "model",
  });
  const canExport = classKind === "model" || classKind === "block";
  // A station needs an interface: an input/output pin or a public parameter becomes the block's
  // port / Station property. Without one the export makes nothing Paperboat can connect.
  const publicParams = model?.params.filter((p) => !p.private).length ?? 0;
  const hasInterface = (model?.entries.length ?? 0) > 0 || publicParams > 0;
  const exportReady = canExport && hasInterface;
  const exportWhy = !canExport
    ? "only a model or a block can be exported to Paperboat"
    : !hasInterface
      ? "add a public parameter or an input/output first"
      : "";
  // A class only offers the views it can use: no diagram for a connector/record/function/type, no icon for a
  // record/function/type, no 3D unless the model has MultiBody parts or a run.
  const hasMultiBody =
    Boolean(shapeRun?.shapes?.length) || Boolean(model?.components.some((c) => /MultiBody/i.test(c.class)));
  const stageOptions = useMemo(() => {
    // a file that omc can't read: the diagram says so
    const kind = unread ? "unread" : (classKind ?? "model");
    const out: { value: Stage; label: string; hint: string }[] = [];
    if (kind === "model" || kind === "block" || unread)
      out.push({ value: "diagram", label: "Diagram", hint: "The model's parts and wires" });
    if (kind === "model" || kind === "block" || kind === "connector")
      out.push({ value: "icon", label: "Icon", hint: "Draw the icon and place connectors" });
    if ((kind === "model" || kind === "block") && hasMultiBody)
      out.push({ value: "3d", label: "3D", hint: "The last MultiBody run in 3D" });
    out.push({ value: "text", label: "Text", hint: "The model's .mo" });
    return out;
  }, [classKind, hasMultiBody, !unread]);

  useEffect(() => {
    if (!stageOptions.some((o) => o.value === stageView)) setStageView(stageOptions[0]?.value ?? "text");
  }, [stageOptions, stageView]);
  return { canExport, exportReady, exportWhy, markOf, stageOptions };
}

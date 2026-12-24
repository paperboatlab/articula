// The strip's hook (shell/strip.ts has its rules): the models and the lock tabs in their order, the one shown, the
// preview; a tab placed by the kit's openTab, kept, and a library class opened read-only.
import { type EditorSettings, openTab, orderTabs } from "@paperboatlab/ui/editor";
import { type Dispatch, type SetStateAction, useCallback, useEffect } from "react";
import type { StudioModel } from "../model/types.ts";
import type { Actions } from "../store/index.tsx";
import { isLib, libId, type LibTab, reconcile } from "./strip.ts";
import type { Doc } from "./workspace.ts";

export type StripOf = {
  actions: Actions;
  docs: Doc[];
  editor: EditorSettings;
  libs: LibTab[];
  model: StudioModel | undefined;
  order: string[];
  pinned: ReadonlySet<string>;
  preview: string | null;
  running: boolean;
  setDocs: Dispatch<SetStateAction<Doc[]>>;
  setLibs: Dispatch<SetStateAction<LibTab[]>>;
  setOrder: Dispatch<SetStateAction<string[]>>;
  setPreview: Dispatch<SetStateAction<string | null>>;
  setShownLib: Dispatch<SetStateAction<string | null>>;
  shownLib: string | null;
  textDirty: boolean;
};

export function useStrip(o: StripOf) {
  const {
    actions,
    docs,
    editor,
    libs,
    model,
    order,
    pinned,
    preview,
    running,
    setDocs,
    setLibs,
    setOrder,
    setPreview,
    setShownLib,
    shownLib,
    textDirty,
  } = o;
  // ── The strip (shell/strip.ts): the models and the lock tabs in their order, the one shown, the preview ──
  const strip = orderTabs(reconcile(order, [...docs.map((d) => d.file), ...libs.map((l) => libId(l.cls))]), pinned);
  const current = shownLib ? libId(shownLib) : (model?.file ?? null);
  /** Puts `id` in the strip by the kit's openTab: a look (`look`) in the preview tab, else kept (Settings › Editor ›
   *  Preview tabs off: always kept). The preview it replaces closes; it is never unsaved (the first edit keeps it). */
  const placeTab = (id: string, look: boolean) => {
    // the model loaded under a lock tab keeps its tab: a library class looked at never takes the loaded model's place
    // (that preview is kept instead)
    const replaces = preview && strip.includes(preview) && !(isLib(id) && preview === model?.file) ? preview : null;
    const next = openTab({ tabs: strip, current, preview: replaces }, id, {
      keep: !look || !editor.previewTabs,
      pinned,
      dirty: (f) => f === model?.file && (actions.unsaved || textDirty),
    }); // an edited preview the effect hasn't kept yet stays
    setOrder(next.tabs);
    setPreview(next.preview);
    if (!next.closed.length) return;
    setDocs((list) => list.filter((d) => !next.closed.includes(d.file)));
    setLibs((list) => list.filter((l) => !next.closed.includes(libId(l.cls))));
  };
  /** The preview becomes a normal tab, where it is: an edit, a run, a double click, Pin, Keep open. */
  const keep = useCallback((id: string | null) => setPreview((p) => (id !== null && p === id ? null : p)), []);
  /** A library class read-only, in a lock tab (the Library's Open (read-only), a stop in a library's file): a look. */
  const openLib = (lib: LibTab) => {
    const id = libId(lib.cls),
      open = libs.some((l) => l.cls === lib.cls);
    setLibs((list) => (open ? list.map((l) => (l.cls === lib.cls ? { ...l, ...lib } : l)) : [...list, lib]));
    placeTab(id, true);
    setShownLib(lib.cls);
  };
  // editing the model (its diagram or its text) or running it keeps it
  useEffect(() => {
    if (model?.file && (actions.unsaved || textDirty || running)) keep(model.file);
  }, [model?.file, actions.unsaved, textDirty, running, keep]);
  return { current, keep, openLib, placeTab, strip };
}

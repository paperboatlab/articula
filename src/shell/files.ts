// Files' work on the folder or hub: new classes and packages, moves, duplicates, renames and removals,
// each an undoable step (articula#213), and the trash they go to.
import type { Ask, Log, useToasts } from "@paperboatlab/ui";
import type { DocStates } from "@paperboatlab/ui/editor";
import { editUndoLabels, type FileOps, type FileStep, undoFocus, useFileHistory } from "@paperboatlab/ui/files";
import { baseName } from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from "react";
import type { MessageId, Values } from "../messages.ts";
import type { StudioModel } from "../model/types.ts";
import type { PageAction } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import type { TextEditorHandle } from "../text/TextStage.tsx";
import { HELP } from "./docs.ts";
import { packageName } from "./newClass.ts";
import { useTrash } from "./trash.ts";
import { type Doc, neighbour, type Workspace, type WorkspaceEntry } from "./workspace.ts";

export type FilesOf = {
  actions: Actions;
  dispatch: Dispatch<PageAction>;
  docStates: DocStates;
  docs: Doc[];
  editorHandle: RefObject<TextEditorHandle | null>;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  model: StudioModel | undefined;
  modelCache: RefObject<Map<string, StudioModel>>;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  readOnly: string | undefined;
  refreshWorkspace: () => void;
  say: (text: string, level?: Log["level"]) => void;
  setDocs: Dispatch<SetStateAction<Doc[]>>;
  setQuestion: Dispatch<SetStateAction<Ask | null>>;
  show: ReturnType<typeof useToasts>["show"];
  workspace: Workspace | null;
};

export function useFiles(o: FilesOf) {
  const {
    actions,
    dispatch,
    docStates,
    docs,
    editorHandle,
    fail,
    model,
    modelCache,
    openDocument,
    readOnly,
    refreshWorkspace,
    say,
    setDocs,
    setQuestion,
    show,
    workspace,
  } = o;
  /** The qualified package of an entry (a package itself, or a class's parent), or "". */
  const withinOf = (entry?: WorkspaceEntry): string => {
    if (!workspace || !entry) return "";
    const dir = entry.kind === "package" ? entry.path : entry.path.slice(0, entry.path.lastIndexOf("/"));
    return packageName(workspace.root, dir);
  };
  const parentOf = (entry?: WorkspaceEntry): string | undefined => {
    if (!workspace) return undefined;
    if (!entry) return workspace.root;
    return entry.kind === "package" ? entry.path : entry.path.slice(0, entry.path.lastIndexOf("/"));
  };

  const openNewClass = (entry?: WorkspaceEntry) => {
    dispatch({ type: "dialogs/newClass", within: entry ? withinOf(entry) : undefined });
  };

  const newPackage = (entry?: WorkspaceEntry) => {
    const parent = parentOf(entry);
    if (!parent) return;
    setQuestion({
      help: HELP["new-package"],
      title: "New Package",
      label: "Package name",
      value: "NewPackage",
      ok: "Create",
      run: async (name) => {
        try {
          await actions.newPackage(parent, name, withinOf(entry));
          refreshWorkspace();
          say(`Created package ${name}`);
        } catch (err) {
          fail(err as Error);
        }
      },
    });
  };

  const moveEntry = async (source: WorkspaceEntry, target?: WorkspaceEntry) => {
    if (source.kind !== "class") return;
    const targetDir = parentOf(target);
    if (!targetDir) return;
    const within = target ? withinOf(target) : "";
    const fromDir = source.path.slice(0, source.path.lastIndexOf("/")),
      fromWithin = withinOf(source);
    try {
      const made = await moveTo(source.path, targetDir, within);
      say(`Moved ${source.name} to ${within || "the workspace root"}`);
      let at = made.file;
      step({
        kind: "custom",
        label: `move of ${source.name}`,
        undo: async () => {
          at = (await moveTo(at, fromDir, fromWithin)).file;
        },
        redo: async () => {
          at = (await moveTo(at, targetDir, within)).file;
        },
      });
    } catch (err) {
      fail(err as Error);
    }
  };

  const duplicate = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") return;
    setQuestion({
      help: HELP.duplicate,
      title: `Duplicate ${entry.name}`,
      label: "New class name",
      value: `${entry.name}Copy`,
      ok: "Duplicate",
      run: async (name) => {
        try {
          const made = await actions.duplicateClass({
            file: entry.path,
            name: entry.name,
            newName: name,
            within: withinOf(entry),
          });
          modelCache.current.delete(made.file);
          await openDocument(made.file);
          refreshWorkspace();
          say(`Duplicated ${entry.name} as ${made.model}`);
        } catch (err) {
          fail(err as Error);
        }
      },
    });
  };

  // undo in Files (articula#213, paperboat-ui#205): Move to trash, a class rename and a move are the window's steps;
  // Ctrl Z in the tree, the toast's Undo and Edit › Undo (while Files has the focus) take them back. The trash is the
  // server's (the format every app writes), so a step names its path in the folder or hub.
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const shownFile = useRef(model?.file);
  shownFile.current = model?.file;
  const abs = (p: string) => `${workspace?.root ?? ""}/${p}`;
  const within_ = (f: string, p: string) => f === p || f.startsWith(`${p}/`);
  const wasOpen = useRef(new Set<string>());
  // the trash, for Files › ⋯ › Trash (n)… and its dialog
  const { trash, changed: trashChanged } = useTrash(() => actions.trashList(), workspace, !!readOnly);
  /** Before a step: the shown model's unsaved text or edits are saved, so a trash, rename or move never leaves them
   *  behind for a later save to write back at the old path. A save that fails stops the step: nothing changes. */
  const saveFirst = async () => {
    if (editorHandle.current?.dirty) await editorHandle.current.save();
    else if (actions.dirty) await actions.save();
  };
  /** What follows the trash: its documents close (remembered, to open again if it comes back), their kept states go. */
  const trashedHere = async (rel: string) => {
    const p = abs(rel);
    const gone = docsRef.current.filter((d) => within_(d.file, p));
    for (const d of gone) {
      wasOpen.current.add(d.file);
      modelCache.current.delete(d.file);
    }
    docStates.drop(p);
    const survivors = docsRef.current.filter((d) => !within_(d.file, p));
    setDocs(survivors);
    // the shown model went: the next open one shows, else another class of the folder
    const next =
      survivors[0]?.file ?? workspace?.entries.find((one) => one.kind === "class" && !within_(one.path, p))?.path;
    if (shownFile.current && within_(shownFile.current, p) && next) await openDocument(next);
    trashChanged();
    refreshWorkspace();
  };
  const restoredHere = (rel: string) => {
    trashChanged();
    refreshWorkspace();
    const p = abs(rel);
    for (const f of [...wasOpen.current])
      if (within_(f, p)) {
        wasOpen.current.delete(f);
        void openDocument(f);
      }
  };
  /** A class renamed: its documents, cache and kept text states follow. */
  const renameTo = async (file: string, name: string, newName: string, within: string) => {
    await saveFirst();
    const made = await actions.renameClass({ file, name, newName, within });
    modelCache.current.delete(file);
    modelCache.current.delete(made.file);
    docStates.rename(file, made.file); // its text keeps its undo under the new name
    setDocs((list) => list.map((doc) => (doc.file === file ? { file: made.file, name: made.model } : doc)));
    if (file === shownFile.current) await openDocument(made.file);
    refreshWorkspace();
    return made;
  };
  /** A class moved into another package: the same. */
  const moveTo = async (file: string, targetDir: string, within: string) => {
    await saveFirst();
    const made = await actions.moveClass({ file, targetDir, within });
    modelCache.current.delete(file);
    modelCache.current.delete(made.file);
    docStates.rename(file, made.file);
    setDocs((list) => list.map((doc) => (doc.file === file ? { file: made.file, name: made.model } : doc)));
    await openDocument(made.file);
    refreshWorkspace();
    return made;
  };
  const fileOps: FileOps = {
    move: () => Promise.reject(new Error("Articula moves a class as a step of its own")),
    // a redo of Move to trash: a class file or a package folder, by its path in the folder or hub
    trash: async (rel) => {
      const p = abs(rel);
      const r = p.endsWith(".mo")
        ? await actions.deleteClass({ file: p, name: baseName(p).replace(/\.mo$/, "") })
        : await actions.deletePackage({ dir: p, root: workspace?.root ?? "" });
      return { id: r.id, path: r.path };
    },
    restore: async (id) => {
      const r = await actions.trashRestore(id);
      return { path: r.path };
    },
  };
  const fileSteps = useFileHistory(fileOps, {
    show,
    before: saveFirst,
    follow: { trashed: (rel) => void trashedHere(rel), restored: restoredHere, done: refreshWorkspace },
  });
  const step = (st: FileStep) => {
    fileSteps.record(st);
    show(fileSteps.toast(st));
  };
  useEffect(() => {
    fileSteps.clear();
    wasOpen.current.clear();
  }, [workspace?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  // Edit › Undo follows the focus: Files' step while the tree had it last, else the model's
  const [, setFocusIn] = useState(undoFocus());
  useEffect(() => {
    const f = () => queueMicrotask(() => setFocusIn(undoFocus()));
    addEventListener("focusin", f);
    return () => removeEventListener("focusin", f);
  }, []);
  const undoWords = editUndoLabels(fileSteps);

  const rename = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") {
      say("Studio renames classes; rename a package folder outside it for now", "error");
      return;
    }
    setQuestion({
      help: HELP.rename,
      title: `Rename ${entry.name}`,
      label: "New class name",
      value: entry.name,
      ok: "Rename",
      run: async (name) => {
        if (name === entry.name) return;
        const within = withinOf(entry);
        try {
          const made = await renameTo(entry.path, entry.name, name, within);
          say(`Renamed ${entry.name} to ${made.model}; classes that use it are not changed`);
          // a step of Files': undone by renaming it back (a class rename, not a file move)
          let at = made.file;
          step({
            kind: "custom",
            label: `rename of ${entry.name}`,
            undo: async () => {
              at = (await renameTo(at, name, entry.name, within)).file;
            },
            redo: async () => {
              at = (await renameTo(at, entry.name, name, within)).file;
            },
          });
        } catch (err) {
          fail(err as Error);
        }
      },
    });
  };

  const removeClass = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") return;
    const next =
      neighbour(docs, entry.path)?.file ??
      workspace?.entries.find((one) => one.kind === "class" && one.path !== entry.path)?.path;
    if (entry.path === model?.file && !next) {
      say("create another class first; the last document stays open", "error");
      return;
    }
    // Move to trash: no question, it comes back (Ctrl Z in Files, the toast's Undo, Files › ⋯ › Trash)
    void (async () => {
      try {
        await saveFirst();
        const r = await actions.deleteClass({ file: entry.path, name: entry.name });
        await trashedHere(r.path);
        step({ kind: "trash", items: [{ path: r.path, id: r.id }] });
      } catch (err) {
        fail(err as Error);
      }
    })();
  };

  const removePackage = (entry: WorkspaceEntry) => {
    if (entry.kind !== "package" || !workspace) return;
    const inside = (file: string) => file === entry.path || file.startsWith(`${entry.path}/`);
    const survivors = docs.filter((doc) => !inside(doc.file));
    const outside =
      survivors[0]?.file ?? workspace.entries.find((one) => one.kind === "class" && !inside(one.path))?.path;
    if (docs.length > 0 && !outside) {
      say("create a class outside this package first; the last document stays open", "error");
      return;
    }
    void (async () => {
      try {
        await saveFirst();
        const r = await actions.deletePackage({ dir: entry.path, root: workspace.root });
        await trashedHere(r.path);
        step({ kind: "trash", items: [{ path: r.path, id: r.id }] });
      } catch (err) {
        fail(err as Error);
      }
    })();
  };
  return {
    duplicate,
    fileSteps,
    moveEntry,
    newPackage,
    openNewClass,
    removeClass,
    removePackage,
    rename,
    restoredHere,
    trash,
    trashChanged,
    undoWords,
    withinOf,
  };
}

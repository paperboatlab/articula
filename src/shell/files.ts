// Files' work on the folder or hub: new classes and packages, moves, duplicates, renames and removals,
// each an undoable step (articula#213), and the trash they go to.
import type { Log, useToasts } from "@paperboatlab/ui";
import type { DocStates } from "@paperboatlab/ui/editor";
import { editUndoLabels, type FileOps, type FileStep, useFileHistory } from "@paperboatlab/ui/files";
import { baseName, type Workspace as Place } from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from "react";
import { inHub } from "../live/hub.ts";
import { type Binned, moveLive, watchBinned, watchMoved } from "../live/open.ts";
import { renamedWords } from "../rename.ts";
import type { MessageId, Values } from "../messages.ts";
import type { StudioModel } from "../model/types.ts";
import { moved } from "../simulate/kept.ts";
import { type PageAction, useWorkflow } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import type { TextEditorHandle } from "../text/TextStage.tsx";
import { HELP } from "./docs.ts";
import { packageName } from "./newClass.ts";
import { useTrash } from "./trash.ts";
import { classIn, type Doc, neighbour, type Workspace, type WorkspaceEntry } from "./workspace.ts";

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
  place: Place | null | undefined;
  readOnly: string | undefined;
  refreshWorkspace: () => void;
  say: (text: string, level?: Log["level"]) => void;
  setDocs: Dispatch<SetStateAction<Doc[]>>;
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
    place,
    readOnly,
    refreshWorkspace,
    say,
    setDocs,
    show,
    workspace,
  } = o;
  const { setQuestion, setRenaming } = useWorkflow();
  /** The qualified package of an entry (a package itself, or a class's parent), or "". */
  const withinOf = (entry?: WorkspaceEntry): string => {
    if (!workspace || !entry) return "";
    const dir = entry.kind === "package" ? entry.path : entry.path.slice(0, entry.path.lastIndexOf("/"));
    // a model of a folder that is no package is in none
    const packaged = workspace.entries.some((e) => e.kind === "package" && e.path === dir);
    return packaged ? packageName(workspace.root, dir) : "";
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
      title: "New package",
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

  /** The classes of the rows dragged onto `target`, one after another, as one step: each Undo goes to its own
   *  package. What did move is one step, when another of them wouldn't. A package stays where it is. */
  const moveMany = async (sources: WorkspaceEntry[], target?: WorkspaceEntry) => {
    const targetDir = parentOf(target);
    if (!targetDir) return;
    const within = target ? withinOf(target) : "";
    const moved: { at: string; name: string; dir: string; within: string }[] = [];
    try {
      for (const source of sources.filter((one) => one.kind === "class")) {
        const made = await moveTo(source.path, targetDir, within);
        const dir = source.path.slice(0, source.path.lastIndexOf("/"));
        moved.push({ at: made.file, name: source.name, dir, within: withinOf(source) });
      }
    } catch (err) {
      fail(err as Error);
    }
    if (!moved.length) return;
    const what = moved.length === 1 ? moved[0].name : `${moved.length} items`;
    say(`Moved ${what} to ${within || "the workspace root"}`);
    step({
      kind: "custom",
      label: `move of ${what}`,
      undo: async () => {
        for (const m of [...moved].reverse()) m.at = (await moveTo(m.at, m.dir, m.within)).file;
      },
      redo: async () => {
        for (const m of moved) m.at = (await moveTo(m.at, targetDir, within)).file;
      },
    });
  };
  // the tree calls onMove once for each row dragged, all in one go: gathered, then moved together
  const dragged = useRef<WorkspaceEntry[]>([]);
  const moveEntry = (source: WorkspaceEntry, target?: WorkspaceEntry) => {
    // two classes of a one-file package are one file
    if (dragged.current.some((one) => one.path === source.path)) return;
    if (dragged.current.push(source) === 1) queueMicrotask(() => void moveMany(dragged.current.splice(0), target));
  };

  const duplicate = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") return;
    setQuestion({
      help: HELP.duplicate,
      title: `Duplicate ${entry.name}`,
      label: "New class name",
      value: `${classIn(entry.name)}Copy`,
      ok: "Duplicate",
      run: async (name) => {
        try {
          const made = await actions.duplicateClass({
            file: entry.path,
            name: classIn(entry.name),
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
  // a step's end opens with the models as they are then: a row clicked just before Delete is still opening as it starts,
  // and an Undo or a Redo comes long after the page that made the step
  const openNow = useRef(openDocument);
  openNow.current = openDocument;
  const abs = (p: string) => `${workspace?.root ?? ""}/${p}`;
  const within_ = (f: string, p: string) => f === p || f.startsWith(`${p}/`);
  const wasOpen = useRef(new Set<string>());
  // the trash, for Files › ⋯ › Trash (n)… and its dialog
  const { trash, changed: trashChanged } = useTrash(() => actions.trashList(), workspace, !!readOnly);
  /** Before a step: the shown model's unsaved text or edits are saved, so a trash, rename or move never leaves them
   *  behind for a later save to write back at the old path. A save that fails stops the step: nothing changes. */
  const saveFirst = async () => {
    if (editorHandle.current?.dirty) await editorHandle.current.save();
    await actions.settle();
  };
  /** What follows the trash: its documents close (remembered, to open again if it comes back), their kept states go. */
  const trashedHere = async (...rels: string[]) => {
    const paths = rels.map(abs);
    const went = (file: string) => paths.some((p) => within_(file, p));
    for (const d of docsRef.current.filter((d) => went(d.file))) {
      wasOpen.current.add(d.file);
      modelCache.current.delete(d.file);
    }
    for (const p of paths) docStates.drop(p);
    const survivors = docsRef.current.filter((d) => !went(d.file));
    setDocs((list) => list.filter((d) => !went(d.file))); // one path at a time too (a redo), before the next render
    // the shown model went: the next open one shows, else another class of the folder
    const next = survivors[0]?.file ?? workspace?.entries.find((one) => one.kind === "class" && !went(one.path))?.path;
    if (shownFile.current && went(shownFile.current) && next) await openNow.current(next);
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
  /** The files this window is renaming or moving itself: what the share says of them is for the others. */
  const own = useRef(new Set<string>());
  /** `step`, which renames or moves `file`: a live text of it goes along. */
  const moving = async <T extends { file: string }>(file: string, step: () => Promise<T>) => {
    own.current.add(file);
    try {
      const made = await step();
      const [from, to] = [file, made.file].map((path) => inHub(workspace?.root ?? "", path));
      if (from && to) moveLive(from, to);
      return made;
    } finally {
      own.current.delete(file);
    }
  };
  /** The paths whose shown model is being read at its new name: said of again meanwhile, that is under way. */
  const onTheWay = useRef(new Set<string>());
  /** The file or folder at `from` is at `to` now, renamed or moved elsewhere in a shared hub: its documents go along
   *  with their kept states, and the shown model is read there, under the editor that stays. False: nothing of it is
   *  open here, or something of the shown one is unsaved, which only the line above the diagram answers. */
  const followMoved = (from: string, to: string) => {
    if (onTheWay.current.has(from)) return true;
    const went = docsRef.current.filter((d) => within_(d.file, from));
    if (!went.length || own.current.has(from)) return false;
    const shown = shownFile.current;
    const here = shown && within_(shown, from) ? to + shown.slice(from.length) : undefined;
    if (here && (actions.dirty || editorHandle.current?.dirty)) return false;
    for (const { file } of went) {
      const now = to + file.slice(from.length);
      modelCache.current.delete(file);
      modelCache.current.delete(now);
      moved(place ?? null, file, now, false); // its runs, plots, setup and signals
    }
    docStates.rename(from, to);
    setDocs((list) =>
      list.map((doc) => {
        if (!within_(doc.file, from)) return doc;
        const name = doc.file === from && to.endsWith(".mo") ? classIn(baseName(to).slice(0, -3)) : doc.name;
        return { file: to + doc.file.slice(from.length), name };
      }),
    );
    // read in place: the text on its way goes on taking what is typed, as opening it from Files would not
    if (here) {
      onTheWay.current.add(from);
      void actions
        .openFile(here)
        .catch((e: Error) => fail(e, "articula.msg.model-not-opened"))
        .finally(() => onTheWay.current.delete(from));
    }
    refreshWorkspace();
    return true;
  };
  const followNow = useRef(followMoved);
  followNow.current = followMoved;
  const root = workspace?.root;
  useEffect(
    () =>
      root === undefined ? undefined : watchMoved((from, to) => followNow.current(`${root}/${from}`, `${root}/${to}`)),
    [root],
  );
  /** What a shared hub says of its trash: the shown model's file may have gone to it, or be back. */
  const followBinned = ({ from, to, entry, by }: Binned) => {
    trashChanged();
    refreshWorkspace();
    const [was, now] = [from, to].map((path) => (path === null ? undefined : `${workspace?.root}/${path}`));
    if (was && !now) {
      // this window's own step closes what showed it
      if (!own.current.has(was)) actions.heard({ by: by ?? "", gone: [{ file: was }] });
      return;
    }
    actions.binSaid(entry, !now);
    if (!was || !now) return;
    if (was !== now) followNow.current(was, now);
    void actions.follow();
  };
  const binNow = useRef(followBinned);
  binNow.current = followBinned;
  useEffect(() => (root === undefined ? undefined : watchBinned((news) => binNow.current(news))), [root]);
  /** `step`, which puts `paths` in the trash and closes what showed them: what the share says of them is for the others. */
  const binning = async (paths: string[], step: () => Promise<void>) => {
    for (const path of paths) own.current.add(path);
    try {
      await step();
    } finally {
      for (const path of paths) own.current.delete(path);
    }
  };
  /** A class renamed: its documents, cache and kept text states follow. What is typed meanwhile, while the window has
   *  the shown model as it was, waits for it and is made in the model as it is after. */
  const renameTo = async (file: string, name: string, newName: string, within: string, leave: string[]) => {
    await saveFirst();
    // the shown model may be the one renamed, or use it
    return actions.holding(file, async () => {
      const made = await moving(file, () => actions.renameClass({ file, name, newName, within, leave }));
      modelCache.current.delete(file);
      modelCache.current.delete(made.file);
      for (const other of made.changed) modelCache.current.delete(other);
      docStates.rename(file, made.file); // its text keeps its undo under the new name
      moved(place ?? null, file, made.file); // and its runs, plots, setup and signals
      setDocs((list) => list.map((doc) => (doc.file === file ? { file: made.file, name: made.model } : doc)));
      if (file === shownFile.current) await openNow.current(made.file);
      // the shown model uses the class: it is read again from its file
      else if (shownFile.current && made.changed.includes(shownFile.current)) await actions.follow();
      refreshWorkspace();
      return made;
    });
  };
  /** A class moved into another package: the same. */
  const moveTo = async (file: string, targetDir: string, within: string) => {
    await saveFirst();
    const move = async () => {
      const made = await moving(file, () => actions.moveClass({ file, targetDir, within }));
      modelCache.current.delete(file);
      modelCache.current.delete(made.file);
      docStates.rename(file, made.file);
      moved(place ?? null, file, made.file);
      setDocs((list) => list.map((doc) => (doc.file === file ? { file: made.file, name: made.model } : doc)));
      await openNow.current(made.file);
      refreshWorkspace();
      return made;
    };
    // of another class it is no matter: the window has the shown one till it opens the moved one, saved first
    const dir = file.replace(/\/package\.mo$/, "");
    return shownFile.current && within_(shownFile.current, dir) ? actions.holding(file, move) : move();
  };
  const fileOps: FileOps = {
    move: () => Promise.reject(new Error("Articula moves a class as a step of its own")),
    // a redo of Move to trash: a class file or a package folder, by its path in the folder or hub
    trash: async (rel) => {
      const p = abs(rel);
      own.current.add(p); // until what showed it is closed (follow.trashed)
      try {
        const r = p.endsWith(".mo")
          ? await actions.deleteClass({ file: p, name: baseName(p).replace(/\.mo$/, "") })
          : await actions.deletePackage({ dir: p, root: workspace?.root ?? "" });
        return { id: r.id, path: r.path };
      } catch (e) {
        own.current.delete(p);
        throw e;
      }
    },
    restore: async (id) => {
      const r = await actions.trashRestore(id);
      return { path: r.path };
    },
  };
  const fileSteps = useFileHistory(fileOps, {
    show,
    before: saveFirst,
    follow: {
      trashed: (rel) => void trashedHere(rel).finally(() => own.current.delete(abs(rel))),
      restored: restoredHere,
      done: refreshWorkspace,
    },
  });
  const step = (st: FileStep) => {
    fileSteps.record(st);
    show(fileSteps.toast(st));
  };
  /** Move to trash, done: its undo is there at once. The model that shows next may take long to open, and a Ctrl Z meanwhile
   *  would take back the step before this one. */
  const trashStep = async (items: { path: string; id: string }[]) => {
    const next = trashedHere(...items.map((i) => i.path));
    step({ kind: "trash", items });
    await next;
  };
  useEffect(() => {
    fileSteps.clear();
    wasOpen.current.clear();
  }, [workspace?.root]); // eslint-disable-line react-hooks/exhaustive-deps
  const undoWords = editUndoLabels(fileSteps); // Files' step while the tree had the focus last, else the model's

  const rename = (entry: WorkspaceEntry) => {
    if (entry.kind !== "class") {
      say("Articula renames classes; rename a package folder outside it for now", "error");
      return;
    }
    const within = withinOf(entry);
    const cls = classIn(entry.name);
    setRenaming({
      help: HELP.rename,
      title: `Rename ${entry.name}`,
      value: cls,
      uses: actions.classUses({ file: entry.path, name: cls }),
      run: (name, leave) => {
        if (name === entry.name) return;
        void (async () => {
          try {
            const made = await renameTo(entry.path, cls, name, within, leave);
            const done = renamedWords(entry.name, name, made.also);
            say(done);
            // "Tank (restored)" is no name to rename back to
            if (cls !== entry.name) return;
            // a step of Files': undone by renaming it back, with the models that use it (not a file move)
            let at = made.file;
            step({
              kind: "custom",
              label: `rename of ${entry.name}`,
              done,
              undo: async () => {
                at = (await renameTo(at, name, entry.name, within, leave)).file;
              },
              redo: async () => {
                at = (await renameTo(at, entry.name, name, within, leave)).file;
              },
            });
          } catch (err) {
            fail(err as Error);
          }
        })();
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
        await binning([entry.path], async () => {
          const r = await actions.deleteClass({ file: entry.path, name: entry.name });
          await trashStep([{ path: r.path, id: r.id }]);
        });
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
        await binning([entry.path], async () => {
          const r = await actions.deletePackage({ dir: entry.path, root: workspace.root });
          await trashStep([{ path: r.path, id: r.id }]);
        });
      } catch (err) {
        fail(err as Error);
      }
    })();
  };
  /** Delete on several chosen rows: one step, one toast, one Undo. Nothing goes when what is chosen holds the shown
   *  model and every class that could take its place. */
  const removeMany = (chosen: WorkspaceEntry[]) => {
    if (!workspace || !chosen.length) return;
    const goes = (file: string) => chosen.some((e) => within_(file, e.path));
    const stays =
      docs.find((doc) => !goes(doc.file)) ?? workspace.entries.find((one) => one.kind === "class" && !goes(one.path));
    if (model?.file && goes(model.file) && !stays) {
      say("leave one class unchosen; the last document stays open", "error");
      return;
    }
    const step = async () => {
      const gone: { path: string; id: string }[] = [];
      try {
        await saveFirst();
        for (const e of chosen) {
          const r =
            e.kind === "package"
              ? await actions.deletePackage({ dir: e.path, root: workspace.root })
              : await actions.deleteClass({ file: e.path, name: e.name });
          gone.push({ path: r.path, id: r.id });
        }
      } catch (err) {
        fail(err as Error);
      }
      // what did go is one step, when another of them wouldn't
      if (!gone.length) return;
      await trashStep(gone);
    };
    void binning(
      chosen.map((e) => e.path),
      step,
    );
  };
  return {
    duplicate,
    fileSteps,
    followMoved,
    moveEntry,
    newPackage,
    openNewClass,
    removeClass,
    removeMany,
    removePackage,
    rename,
    restoredHere,
    trash,
    trashChanged,
    undoWords,
    withinOf,
  };
}

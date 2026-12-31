// The left card (REBRAND card panels): Files (the workspace's classes and packages, then its other folders and files)
// and Library (the component browser), as tabs in one panel that hides to a slim bar (Ctrl B). The tree is the kit's
// FileTree; a class row shows its kind as a letter.
import { Icon, keyWords, readStored, Spinner, Tabs, writeStored, type MenuEntry } from "@paperboatlab/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FilesPanel, FileTree, type FileEntry, type FileTreeHandle, type TreeDrops } from "@paperboatlab/ui/files";
import { makeItem } from "@paperboatlab/ui/packages";
import type { SharedHub } from "@paperboatlab/ui/workspace";
import { MAKE_WHY, makeFiles } from "../library/make.ts";
import {
  emptyFiles,
  gitMark,
  inWorkspace,
  isOther,
  plainModels,
  treeRows,
  workspaceName,
  type GitState,
  type Workspace,
  type WorkspaceEntry,
} from "./workspace.ts";
import { HELP } from "./docs.ts";
import { lookAtDrop } from "./drop.ts";
import { useGuestWhy } from "./guest.ts";

/** Files' width, as it opens. */
export const FILES_W = 288;

const KIND: Record<string, string> = {
  model: "M",
  block: "B",
  connector: "C",
  record: "R",
  function: "F",
  package: "P",
  type: "T",
  class: "C",
};
export function Glyph({ entry }: { entry: Pick<WorkspaceEntry, "kind" | "classKind"> }) {
  if (entry.kind === "package")
    return (
      <span className="ck pkg">
        <Icon name="package" />
      </span>
    );
  const kind = entry.classKind ?? "class";
  return (
    <span className={`ck ck-${kind}`} title={kind}>
      {KIND[kind] ?? "C"}
    </span>
  );
}

export type RailTab = "files" | "library";

/** A one-file package's classes, unfolded under its row (gap 10): qualified names, what each declares. */
export type Nested = { name: string; kind: string; partial?: boolean }[];

/** A class row inside a one-file package: the file's path, then `#` and the class. */
const nestedPath = (file: string, cls: string) => `${file}#${cls}`;
export const fileOf = (path: string) => path.split("#")[0];

export function Rail({
  tab,
  onTab,
  workspace,
  git,
  active,
  reveal,
  opening,
  onOpen,
  onOther,
  onNewClass,
  onNewPackage,
  onDuplicate,
  onRename,
  onDelete,
  onDeleteMany,
  onCopyPath,
  onMove,
  readOnly,
  collapsed,
  width = FILES_W,
  onWidth,
  roomWidth,
  overlay,
  onFold,
  onToggle,
  nested = {},
  people,
  marks = {},
  classOf,
  checkCount,
  onCheckAll,
  onUndo,
  onRedo,
  drops,
  filesMenu,
  onChoose,
  onMake,
  children,
}: {
  tab: RailTab;
  onTab: (tab: RailTab) => void;
  workspace: Workspace | null;
  /** M/U marks on class rows. */
  git?: GitState | null;
  active?: string;
  /** Reveal in Files: the tree opens down to it, chooses it and scrolls to it (the kit's FileTree `reveal`). */
  reveal?: { path: string };
  /** The file on its way (past a moment): its row shows the kit's spinner. */
  opening?: string;
  /** `keep`: a double click (a kept tab); else a look, in the preview tab (the kit's openTab). */
  onOpen: (file: string, keep?: boolean) => void;
  /** A file of the other rows (no class: a note, a flow, a picture…): it shows here or opens in its app. */
  onOther?: (file: string) => void;
  onNewClass: (entry?: WorkspaceEntry) => void;
  onNewPackage: (entry?: WorkspaceEntry) => void;
  onDuplicate: (entry: WorkspaceEntry) => void;
  onRename: (entry: WorkspaceEntry) => void;
  onDelete: (entry: WorkspaceEntry) => void;
  /** Delete on several chosen rows (the kit's tree; one row goes to `onDelete`). */
  onDeleteMany?: (entries: WorkspaceEntry[]) => void;
  onCopyPath: (entry: { path: string }) => void;
  onMove: (source: WorkspaceEntry, target?: WorkspaceEntry) => void;
  /** An example opened in place: no New, Rename, Duplicate, Delete or drag to move (paperboat#75). */
  readOnly?: boolean;
  /** One-file packages' classes, by the file's path; Check all's marks, by qualified class (true: it passes). */
  nested?: Record<string, Nested>;
  /** Who else has each file of the shared hub open, by its path in it: their discs stand beside its name. */
  people?: SharedHub["files"];
  marks?: Record<string, boolean>;
  /** The class a class row of the workspace declares, by its qualified name: its mark is that class's. */
  classOf?: (entry: WorkspaceEntry) => string;
  /** How many classes Check all on a package would check, if known; and running it. */
  checkCount?: (entry: WorkspaceEntry) => number | undefined;
  onCheckAll?: (entry: WorkspaceEntry) => void;
  /** Hidden to its slim bar. */
  collapsed?: boolean;
  /** Its open width, and the drag of its inner edge that changes it (the kit's Panel `onWidth`). */
  width?: number;
  onWidth?: (width: number) => void;
  /** How wide the window lets it be dragged (the kit's usePanelFit). */
  roomWidth?: number;
  /** Folded for want of room and opened again: over the stage (the kit's usePanelFit). */
  overlay?: boolean;
  /** The overlay put away (Esc, a click in the stage): usePanelFit's `fold`. */
  onFold?: () => void;
  onToggle?: (hidden: boolean) => void;
  /** Undo in Files (paperboat-ui#205): Ctrl Z and Ctrl Shift Z in the tree. */
  onUndo?: () => void;
  onRedo?: () => void;
  /** Files and folders dropped on the tree from outside; none where nothing may be written. */
  drops?: TreeDrops;
  /** Files › ⋯, after Collapse all: the steps' Undo and Redo, and Trash (n)…. */
  filesMenu?: MenuEntry[];
  /** The models chosen in the tree (Shift and Ctrl or Cmd click; paperboat-ui#216), as files: the command palette's
   *  Make a package from these…. */
  onChoose?: (files: string[]) => void;
  /** Make a package from these… (paperboat#259): the row menu's item, with the chosen models' files. */
  onMake?: (files: string[]) => void;
  children: ReactNode;
}) {
  const tree = useRef<FileTreeHandle>(null);
  // off until the person turns it on, then kept between visits, as which cards are hidden (#448)
  const [modelicaOnly, setModelicaOnly] = useState(
    () => readStored("articula.modelicaOnly", (v): v is boolean => typeof v === "boolean") ?? false,
  );
  useEffect(() => writeStored("articula.modelicaOnly", modelicaOnly), [modelicaOnly]);
  const why = useGuestWhy("package.make"); // making one is the host's
  const makeOff = why ? { disabled: true, why } : {};
  const mark = (cls: string) => (marks[cls] === undefined ? undefined : marks[cls] ? "✓" : "✗");
  // a package's row stands for its package.mo too
  const peopleIn = (path: string) => {
    const at = people && workspace ? inWorkspace(path, workspace.root) : "";
    return people?.[at] ?? people?.[`${at}/package.mo`];
  };
  const entries: FileEntry[] = (workspace ? treeRows(workspace, modelicaOnly) : []).flatMap((entry): FileEntry[] => {
    // another folder or file: read only, no glyph (the kit's icon for the file's type)
    if (isOther(entry)) {
      const { path, name, depth, kind } = entry;
      return [{ path, name, depth, kind, people: peopleIn(path) }];
    }
    const inner = nested[entry.path];
    const row: FileEntry = {
      path: entry.path,
      name: entry.name,
      depth: entry.depth,
      kind: entry.kind === "package" || inner?.length ? "folder" : "file",
      // a package kept in one file unfolds like a folder, and is none: a drop goes to the folder it is in
      inFile: entry.kind !== "package" && !!inner?.length,
      glyph: entry.path === opening ? <Spinner size={14} label={`Opening ${entry.name}`} /> : <Glyph entry={entry} />,
      people: peopleIn(entry.path),
      badge:
        entry.kind === "package"
          ? undefined
          : [gitMark(git, entry.path), classOf && mark(classOf(entry))].filter(Boolean).join(" ") || undefined,
      // the server stopped in it (64 levels, 20000 rows): its open row says not all is listed
      warn: entry.cut ? "not all listed" : undefined,
    };
    // a one-file package unfolds into its classes (their depth from their name: Furuta.Parts.Broken is two in)
    const top = inner?.[0]?.name.split(".").length ?? 0;
    return [
      row,
      ...(inner ?? []).map(
        (c): FileEntry => ({
          path: nestedPath(entry.path, c.name),
          name: c.name.slice(c.name.lastIndexOf(".") + 1),
          depth: entry.depth + 1 + c.name.split(".").length - top,
          kind: c.kind === "package" ? "folder" : "file",
          inFile: true,
          glyph: (
            <Glyph
              entry={{
                ...entry,
                kind: c.kind === "package" ? "package" : "class",
                classKind: c.kind as WorkspaceEntry["classKind"],
              }}
            />
          ),
          badge: mark(c.name),
        }),
      ),
    ];
  });
  const others = workspace?.others ?? [];
  // models in folders that are no package: listed with the other files, with a model's menu all the same
  const plain = workspace ? plainModels(workspace) : [];
  const plainAt = (entry?: FileEntry) => plain.find((one) => one.path === entry?.path);
  const other = (entry?: FileEntry) =>
    entry && !plainAt(entry) ? others.find((o) => o.path === entry.path) : undefined;
  const find = (entry?: FileEntry) =>
    entry && !other(entry)
      ? (plainAt(entry) ?? workspace?.entries.find((one) => one.path === fileOf(entry.path)))
      : undefined;
  const isPackage = (one?: WorkspaceEntry) => !!one && (one.kind === "package" || one.classKind === "package");
  // where New goes from a row: a package itself, else the package folder that holds the row (as the kit's menu does)
  const holder = (one?: WorkspaceEntry) =>
    !one || one.kind === "package"
      ? one
      : workspace?.entries.find(
          (e) => e.kind === "package" && e.depth === one.depth - 1 && one.path.startsWith(`${e.path}/`),
        );
  // the kit's file menu, as the tree gives it, with Check all first on a package (gap 10)
  const isClass = (path: string) =>
    [...(workspace?.entries ?? []), ...plain].some((e) => e.path === path && e.kind === "class");
  const menu = (entry?: FileEntry, chosen: FileEntry[] = []): MenuEntry[] => {
    const not = other(entry);
    if (not)
      return [
        ...(not.kind === "file" ? [{ id: "open", label: "Open", run: () => onOther?.(not.path) }, "-" as const] : []),
        { id: "copy", label: "Copy path", run: () => onCopyPath(not) },
      ];
    const files = makeFiles(
      chosen.map((c) => c.path),
      isClass,
    );
    const one = find(entry),
      own = !!entry && !entry.path.includes("#");
    const n = one && own && isPackage(one) ? checkCount?.(one) : undefined;
    const item = (
      id: string,
      label: string,
      run: () => void,
      more: Partial<Extract<MenuEntry, { id: string }>> = {},
    ): MenuEntry => ({ id, label, run, ...more });
    return [
      ...(one && own && isPackage(one) && onCheckAll
        ? [
            item(
              "check",
              "Check all",
              () => onCheckAll(one),
              n !== undefined ? { meta: `${n} ${n === 1 ? "class" : "classes"}` } : {},
            ),
            "-" as const,
          ]
        : []),
      ...(readOnly || plainAt(entry)
        ? []
        : [
            item("new", "New class…", () => onNewClass(holder(one))),
            item("package", "New package…", () => onNewPackage(holder(one))),
          ]),
      ...(entry && one && one.kind === "class" ? [item("open", "Open", () => onOpen(one.path))] : []),
      ...(entry && one && own && !readOnly
        ? [
            "-" as const,
            item("rename", "Rename…", () => onRename(one)),
            ...(one.kind === "class" ? [item("duplicate", "Duplicate…", () => onDuplicate(one))] : []),
          ]
        : []),
      // Make a package from these… (paperboat#259): before Move to trash, as the mockup has it
      ...(entry && onMake && !readOnly
        ? ["-" as const, { ...makeItem(files, () => onMake(files), keyWords(MAKE_WHY)), ...makeOff }]
        : []),
      ...(entry && one ? ["-" as const, item("copy", "Copy path", () => onCopyPath(one))] : []),
      // Move to trash last, as in the kit's tree and the other apps
      ...(entry && one && own && !readOnly
        ? ["-" as const, item("delete", "Move to trash", () => onDelete(one), { icon: "trash", shortcut: "Del" })]
        : []),
    ];
  };
  const classes = (workspace?.entries.filter((entry) => entry.kind === "class").length ?? 0) + plain.length;

  return (
    <FilesPanel
      help={tab === "files" ? HELP.files : HELP.library}
      name={workspaceName(workspace)}
      showName={false}
      side="left"
      icon={tab === "files" ? "folder" : "a-library"}
      width={width}
      onWidth={onWidth}
      roomWidth={roomWidth}
      defaultWidth={FILES_W}
      hidden={collapsed}
      overlay={overlay}
      onFold={onFold}
      onHidden={(h) => onToggle?.(h)}
      className="side-files"
      fill
      // the number alone: the head also holds New class, New package, ⋯ and the hide key (paperboat-ui#381)
      count={
        tab === "files" ? <span title={`${classes} ${classes === 1 ? "class" : "classes"}`}>{classes}</span> : undefined
      }
      head={
        <Tabs
          label="Files and library"
          value={tab}
          onChange={onTab}
          tabs={[
            { value: "files", label: "Files" },
            { value: "library", label: "Library" },
          ]}
        />
      }
      filter={
        tab === "files"
          ? { label: "Modelica files only", on: modelicaOnly, toggle: () => setModelicaOnly((on) => !on) }
          : undefined
      }
      collapseAll={tab === "files" ? () => tree.current?.collapseAll() : undefined}
      actions={
        tab !== "files"
          ? undefined
          : [
              ...(readOnly
                ? []
                : [
                    {
                      id: "new-file",
                      label: "New class…",
                      shortcut: "Ctrl Shift N",
                      disabled: !workspace,
                      why: "open a folder first",
                      run: () => onNewClass(),
                    },
                    {
                      id: "new-folder",
                      label: "New package…",
                      disabled: !workspace,
                      why: "open a folder first",
                      run: () => onNewPackage(),
                    },
                  ]),
              ...(filesMenu ?? []),
            ]
      }
    >
      <div className="rail-body" hidden={tab !== "files"} onDropCapture={(e) => lookAtDrop(e.dataTransfer)}>
        <FileTree
          ref={tree}
          entries={entries}
          active={active}
          keep={workspace?.root}
          rootName={workspaceName(workspace)}
          reveal={reveal}
          drops={drops}
          ariaLabel="Workspace"
          labels={{
            newFile: "New class…",
            newFolder: "New package…",
            rename: "Rename…",
            duplicate: "Duplicate…",
            delete: "Move to trash",
            copyPath: "Copy path",
            empty: keyWords(emptyFiles(workspace?.loose)),
          }}
          menu={menu}
          onSelect={
            onChoose
              ? (c) =>
                  onChoose(
                    makeFiles(
                      c.map((e) => e.path),
                      isClass,
                    ),
                  )
              : undefined
          }
          actions={{
            onOpen: (entry, how) => (other(entry) ? onOther?.(entry.path) : onOpen(fileOf(entry.path), how?.keep)),
            // a one-file package's row opens its file as it unfolds
            onFolder: (entry) => {
              const one = find(entry);
              if (one?.kind === "class") onOpen(one.path);
            },
            onCopyPath: (entry) => {
              const one = find(entry) ?? other(entry);
              if (one) onCopyPath(one);
            },
            ...(readOnly
              ? {}
              : {
                  onNewFile: (parent?: FileEntry) => onNewClass(find(parent)),
                  onNewFolder: (parent?: FileEntry) => onNewPackage(find(parent)),
                  onRename: (entry: FileEntry) => {
                    const one = find(entry);
                    if (one) onRename(one);
                  },
                  onDuplicate: (entry: FileEntry) => {
                    const one = find(entry);
                    if (one) onDuplicate(one);
                  },
                  onDelete: (entry: FileEntry) => {
                    const one = find(entry);
                    if (one) onDelete(one);
                  },
                  // a class inside a one-file package is no file of its own: it goes only with its file's row
                  onDeleteMany:
                    onDeleteMany &&
                    ((entries: FileEntry[]) =>
                      onDeleteMany(
                        entries.filter((e) => !other(e) && !e.path.includes("#")).flatMap((e) => find(e) ?? []),
                      )),
                  // only a class or package moves, and only into a package or the top folder (not an other folder)
                  onMove: (source: FileEntry, target?: FileEntry) => {
                    const one = find(source),
                      into = find(target);
                    if (one && !other(target) && (!target || into)) onMove(one, into);
                  },
                  onUndo,
                  onRedo,
                }),
          }}
        />
      </div>
      <div className="rail-body library-slot" hidden={tab !== "library"}>
        {children}
      </div>
    </FilesPanel>
  );
}

// filesUndo.test.ts's page: the Files rail over a small workspace, its calls recorded in window.calls, and the Trash
// dialog as the App shows it (Files › ⋯ › Trash (n)…), in Articula's styles.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { TrashDialog, trashMenuItem } from "@paperboatlab/ui/files";
import { createRoot } from "react-dom/client";
import { Rail } from "../../src/shell/Rail.tsx";
import type { Workspace } from "../../src/shell/workspace.ts";

document.documentElement.dataset.app = "articula";
declare global {
  interface Window {
    calls: string[];
  }
}
window.calls = [];
const call = (what: string) => () => {
  window.calls.push(what);
};
const workspace: Workspace = {
  root: "/w",
  entries: [
    { name: "P", path: "/w/P", kind: "package", depth: 0 },
    { name: "Tank", path: "/w/P/Tank.mo", kind: "class", classKind: "model", depth: 1 },
    { name: "Pump", path: "/w/P/Pump.mo", kind: "class", classKind: "model", depth: 1 },
  ],
};
const now = Date.parse("2026-12-06T12:00:00Z");
const trashed = [
  { id: "a", path: "P/Valve.mo", kind: "file" as const, time: "2026-12-06T11:58:00.000Z", actor: "Articula" },
  { id: "b", path: "Old", kind: "folder" as const, time: "2026-12-05T09:00:00.000Z", actor: "Malachite" },
];
const showTrash = new URLSearchParams(location.search).has("trash");
createRoot(document.getElementById("root")!).render(
  <div style={{ height: 600, display: "flex" }}>
    <Rail
      tab="files"
      onTab={() => {}}
      onToggle={() => {}}
      workspace={workspace}
      onOpen={call("open")}
      onNewClass={call("new")}
      onNewPackage={call("package")}
      onDuplicate={call("duplicate")}
      onRename={call("rename")}
      onDelete={(e) => window.calls.push(`trash ${e.name}`)}
      onCopyPath={call("copy")}
      onMove={call("move")}
      onUndo={call("undo")}
      onRedo={call("redo")}
      filesMenu={[
        { id: "files.undo", label: "Undo move to trash of Valve.mo", shortcut: "Ctrl Z", run: call("menu undo") },
        "-",
        trashMenuItem(2, call("trash list")),
      ]}
    >
      <div />
    </Rail>
    {showTrash && (
      <TrashDialog
        where="~/fitting"
        keep={30 * 86400_000}
        list={trashed}
        now={now}
        onClose={() => {}}
        onRestore={call("restore")}
        onDelete={call("delete")}
        onEmpty={call("empty")}
      />
    )}
  </div>,
);

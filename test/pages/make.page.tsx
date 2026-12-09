// make.test.ts's page: the Files rail over a small workspace and, from its menu, Make a package from these… in the kit's
// flow (MakePackage), as the App shows it, over Articula's own calls (omcMake) with a stand-in for the server's ops;
// what it is asked is in window.calls.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { Toasts, useToasts } from "@paperboatlab/ui";
import { MakePackage } from "@paperboatlab/ui/packages";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MAKE_LEAD, madeLibraries, makeLicenceHint, omcMake } from "../../src/library/make.ts";
import { Rail } from "../../src/shell/Rail.tsx";
import type { Workspace } from "../../src/shell/workspace.ts";

document.documentElement.dataset.app = "articula";
declare global {
  interface Window {
    calls: string[];
    chosen: string[];
  }
}
window.calls = [];
window.chosen = [];
const workspace: Workspace = {
  root: "/w",
  entries: [
    { name: "models", path: "/w/models", kind: "package", depth: 0 },
    { name: "PumpStation", path: "/w/models/PumpStation.mo", kind: "class", classKind: "model", depth: 1 },
    { name: "Valve", path: "/w/models/Valve.mo", kind: "class", classKind: "model", depth: 1 },
    { name: "Tank", path: "/w/models/Tank.mo", kind: "class", classKind: "model", depth: 1 },
  ],
};
type Make = { name: string; files: string[]; dry?: boolean; to?: string; license?: string };
// the server's ops as server.cpp answers them: the dry run with `installed` (a package control you have, from the
// index), the folder's files for Add files… (a .mo not chosen, a note), the install as a job
const ops: Record<string, (a: never) => unknown> = {
  package_make: (b: Make) => {
    window.calls.push(
      `make ${b.name} ${b.files.join(" ")}${b.dry ? " --dry-run" : ""}${b.to ? ` --to ${b.to}` : ""}${b.license ? ` --license ${b.license}` : ""}`,
    );
    const files = b.files.map((f) =>
      f.endsWith(".mo")
        ? { file: f, kind: "modelica-library", label: "Modelica library", by: "runtime omc" }
        : { file: f, kind: null, label: null, by: null },
    );
    const module = b.name
      .split(/[-_]/)
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join("");
    const installed =
      b.name === "control" ? { name: "control", version: "1.2.0", source: "index:paperboat-index", hub: null } : null;
    return {
      name: b.name,
      folder: `${b.to ?? "/hubs/pump-study/packages"}/${b.name}`,
      files,
      installed,
      ...(b.dry ? {} : { version: "0.2.0" }),
      addons: [{ kind: "modelica-library", name: module, files: b.files.filter((f) => f.endsWith(".mo")) }],
    };
  },
  hub_files: ({ root }: { root: string }) => {
    window.calls.push(`files ${root}`);
    return [
      { path: "models", kind: "folder" },
      { path: "models/PumpStation.mo", kind: "file" },
      { path: "models/Valve.mo", kind: "file" },
      { path: "models/Tank.mo", kind: "file" },
      { path: "models/Pipe.mo", kind: "file" },
      { path: "notes.md", kind: "file" },
    ];
  },
  package_install_made: ({ folder }: { folder: string }) => {
    window.calls.push(`install --from ${folder}`);
    return { job: 1 };
  },
  package_install_state: () => ({ state: "done", line: "installing", error: "", installed: 2 }), // what it put in: the toast says it
  package_pack: () => ({ line: "packed" }),
  open_packages: () => {
    window.calls.push("packages");
    return {};
  },
};
const calls = omcMake({ op: async <T,>(op: string, args?: unknown) => ops[op](args as never) as T }, "/w");

function Page() {
  const [making, setMaking] = useState<string[] | null>(null);
  const notes = useToasts();
  return (
    <div style={{ height: 720, display: "flex", gap: 8 }}>
      <Rail
        tab="files"
        onTab={() => {}}
        workspace={workspace}
        onOpen={(f) => window.calls.push(`open ${f}`)}
        onNewClass={() => {}}
        onNewPackage={() => {}}
        onDuplicate={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onCopyPath={() => {}}
        onMove={() => {}}
        onChoose={(f) => {
          window.chosen = f;
        }}
        onMake={setMaking}
      >
        <div />
      </Rail>
      {making && (
        <MakePackage
          paths={making}
          root="/w"
          hub="Pump study"
          lead={MAKE_LEAD}
          licenceHint={makeLicenceHint}
          calls={calls}
          show={notes.show}
          pickFolder={async () => null}
          folderKey="articula.make.folder"
          onMade={(m) => window.calls.push(`load ${madeLibraries(m.addons).join(" ")}`)}
          onClose={() => setMaking(null)}
        />
      )}
      <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

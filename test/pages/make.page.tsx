// make.test.ts's page: the Files rail over a small workspace and, from its menu, Make a package from these… in the kit's
// flow (MakePackage), as the App shows it, with a stand-in for the server's ops; what it is asked is in window.calls.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { Toasts, useToasts } from "@paperboatlab/ui";
import { MakePackage, type MakeCalls } from "@paperboatlab/ui/packages";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MAKE_LEAD, madeLibraries, makeLicenceHint } from "../../src/library/make.ts";
import { Rail } from "../../src/shell/Rail.tsx";
import type { Workspace } from "../../src/shell/workspace.ts";

document.documentElement.dataset.app = "articula";
declare global { interface Window { calls: string[]; chosen: string[] } }
window.calls = [];
window.chosen = [];
const workspace: Workspace = { root: "/w", entries: [
  { name: "models", path: "/w/models", kind: "package", depth: 0 },
  { name: "PumpStation", path: "/w/models/PumpStation.mo", kind: "class", classKind: "model", depth: 1 },
  { name: "Valve", path: "/w/models/Valve.mo", kind: "class", classKind: "model", depth: 1 },
  { name: "Tank", path: "/w/models/Tank.mo", kind: "class", classKind: "model", depth: 1 },
] };
const calls: MakeCalls = {
  make: async (b) => {
    window.calls.push(`make ${b.name} ${b.files.join(" ")}${b.dry ? " --dry-run" : ""}${b.to ? ` --to ${b.to}` : ""}${b.license ? ` --license ${b.license}` : ""}`);
    const files = b.files.map((f) => ({ file: f, kind: "modelica-library", label: "Modelica library", by: "runtime omc" }));
    const module = b.name.split(/[-_]/).map((w) => w[0].toUpperCase() + w.slice(1)).join("");
    return { name: b.name, folder: `${b.to ?? "/hubs/pump-study/packages"}/${b.name}`, files, addons: [{ kind: "modelica-library", name: module, files: b.files }] };
  },
  install: async (folder, onLine) => { window.calls.push(`install --from ${folder}`); onLine("installing"); },
  pack: async () => "packed",
  openPackages: async () => { window.calls.push("packages"); },
};

function Page() {
  const [making, setMaking] = useState<string[] | null>(null);
  const notes = useToasts();
  return (
    <div style={{ height: 720, display: "flex", gap: 8 }}>
      <Rail tab="files" onTab={() => {}} workspace={workspace} onOpen={(f) => window.calls.push(`open ${f}`)} onNewClass={() => {}} onNewPackage={() => {}}
        onDuplicate={() => {}} onRename={() => {}} onDelete={() => {}} onCopyPath={() => {}} onMove={() => {}}
        onChoose={(f) => { window.chosen = f; }} onMake={setMaking}>
        <div />
      </Rail>
      {making && <MakePackage paths={making} root="/w" hub="Pump study" lead={MAKE_LEAD} licenceHint={makeLicenceHint} calls={calls} show={notes.show}
        pickFolder={async () => null} folderKey="articula.make.folder"
        onMade={(m) => window.calls.push(`load ${madeLibraries(m.addons).join(" ")}`)} onClose={() => setMaking(null)} />}
      <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

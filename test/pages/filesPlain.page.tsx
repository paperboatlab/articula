// filesPlain.test.ts's page: the Files rail over a folder with a model at the top, one in a folder that is no package,
// and one in a package inside that folder.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import { Rail } from "../../src/shell/Rail.tsx";
import type { Workspace } from "../../src/shell/workspace.ts";

document.documentElement.dataset.app = "articula";
const workspace: Workspace = {
  root: "/w",
  entries: [{ name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 }],
  others: [
    { name: "pedal", path: "/w/pedal", kind: "folder", depth: 0 },
    { name: "Pumps", path: "/w/pedal/Pumps", kind: "folder", depth: 1 },
    { name: "Pump.mo", path: "/w/pedal/Pumps/Pump.mo", kind: "file", depth: 2 },
    { name: "package.mo", path: "/w/pedal/Pumps/package.mo", kind: "file", depth: 2 },
    { name: "ToneFilter.mo", path: "/w/pedal/ToneFilter.mo", kind: "file", depth: 1 },
  ],
};
const none = () => {};

createRoot(document.getElementById("root")!).render(
  <div className="win studio frame" style={{ height: 600, display: "flex" }}>
    <Rail
      tab="files"
      onTab={none}
      workspace={workspace}
      onOpen={none}
      onNewClass={none}
      onNewPackage={none}
      onDuplicate={none}
      onRename={none}
      onDelete={none}
      onCopyPath={none}
      onMove={none}
      onUndo={none}
      onRedo={none}
    >
      <div />
    </Rail>
  </div>,
);

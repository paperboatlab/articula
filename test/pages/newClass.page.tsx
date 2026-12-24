// newClassDialog.test.ts's page: a key that opens New class over a small workspace, as the Files rail does. What it asks
// the app to create is in window.created; the name Taken is refused, as the server refuses a file that is there.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { NewClassSheet } from "../../src/shell/NewClassSheet.tsx";
import type { NewClassSpec } from "../../src/shell/newClass.ts";
import type { Workspace } from "../../src/shell/workspace.ts";

declare global {
  interface Window {
    created: NewClassSpec[];
  }
}
window.created = [];
document.documentElement.dataset.app = "articula";
const workspace: Workspace = {
  root: "/w",
  entries: [
    { name: "Chiller", path: "/w/Chiller", kind: "package", depth: 0 },
    { name: "Interfaces", path: "/w/Chiller/Interfaces", kind: "package", depth: 1 },
    { name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 },
  ],
};

function Page() {
  const [open, setOpen] = useState(false);
  return (
    <main style={{ padding: 16 }}>
      <button type="button" className="key" onClick={() => setOpen(true)}>
        Open it
      </button>
      <button type="button" className="key">
        Behind it
      </button>
      {open && (
        <NewClassSheet
          workspace={workspace}
          defaultWithin="Chiller"
          onClose={() => setOpen(false)}
          onCreate={async (spec) => {
            if (spec.name === "Taken") throw new Error("Taken.mo exists already");
            window.created.push(spec);
            setOpen(false);
          }}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

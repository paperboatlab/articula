// f1.test.ts's page: the window's parts as App lays them out, in its DocsScope, with App's F1 (f1Key): the Files rail,
// the model's stage, a kit dialog (Load a library), the Rename dialog, Ctrl K's Search; and a refusal from a server
// that answers every op with one (a stand-in WebSocket), shown as App shows a failure (failed). window.opened has what
// F1 opened, window.helped how often it fell back to Help.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { DocsScope, HelpScope, Search, Toasts, useToasts } from "@paperboatlab/ui";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { OmcClient } from "../../src/omc/omc.ts";
import { LibraryModal } from "../../src/shell/Dialogs.tsx";
import { HELP, docsAt, f1Key, failed } from "../../src/shell/docs.ts";
import { Rail } from "../../src/shell/Rail.tsx";
import { RenameDialog } from "../../src/shell/RenameDialog.tsx";
import type { Workspace } from "../../src/shell/workspace.ts";

declare global {
  interface Window {
    opened: string[];
    helped: number;
  }
}
window.opened = [];
window.helped = 0;
window.open = ((u: string) => {
  window.opened.push(String(u));
  return null;
}) as typeof window.open;
document.documentElement.dataset.app = "articula";

// the server: every op refused with its catalogue message, as articula-server's handle() sends it
class Refusing extends EventTarget {
  readyState = 1;
  constructor() {
    super();
    setTimeout(() => this.dispatchEvent(new Event("open")));
  }
  send(data: string) {
    const { id } = JSON.parse(data) as { id: number };
    const reply = { id, ok: false, error: "no folder /gone", msg: "articula.msg.no-folder" };
    setTimeout(() => this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(reply) })));
  }
  close() {}
}
(window as unknown as { WebSocket: unknown }).WebSocket = Refusing;

const workspace: Workspace = {
  root: "/w",
  entries: [{ name: "Tank", path: "/w/Tank.mo", kind: "class", classKind: "model", depth: 0 }],
};
const none = () => {};
const which = new URLSearchParams(location.search).get("show");

function Page() {
  const notes = useToasts();
  const [omc] = useState(() => new OmcClient("ws://stand-in"));
  useEffect(() => {
    const on = f1Key(() => {
      window.helped++;
    });
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
  return (
    <DocsScope docs={docsAt()}>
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
        <main className="panel stage" aria-label="Tank" data-focus data-help={HELP.stage}>
          <button type="button">Tank's diagram</button>
        </main>
        <button
          type="button"
          onClick={() =>
            void omc
              .op("open_folder", { path: "/gone" })
              .catch((e) => notes.show(failed("articula.msg.open-failed", e)))
          }
        >
          Open /gone
        </button>
        <button
          type="button"
          onClick={() => notes.show({ title: "Renamed Tank.mo to Tanks.mo", msg: "kit.msg.renamed" })}
        >
          Kit toast
        </button>
        {which === "library" && <LibraryModal onLoad={none} onClose={none} />}
        {which === "rename" && (
          <RenameDialog
            ask={{
              help: HELP.rename,
              title: "Rename Tank",
              value: "Tank",
              uses: Promise.resolve({ uses: [], left: [] }),
              run: none,
            }}
            onClose={none}
          />
        )}
        {which === "search" && (
          <HelpScope id={HELP.search}>
            <Search items={[]} onClose={none} />
          </HelpScope>
        )}
        <Toasts toasts={notes.toasts} onDismiss={notes.dismiss} />
      </div>
    </DocsScope>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

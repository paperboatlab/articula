// mslOfferDialog.test.ts's page: the first run's MslOffer as the App shows it, with a stand-in for the server's ops
// (packages msl-offer and msl-answer, package_install, package_install_state). ?mode= is what the server offers
// (install, replace, none); window.up() is omc's session up; what it is asked is in window.calls, its toasts in
// window.toasts.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "@paperboatlab/ui/window.css";
import "../../src/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MslOffer } from "../../src/library/MslOffer.tsx";

type Shown = { id: number; title: string; detail?: string; state?: string; actions?: { label: string }[] };
declare global {
  interface Window {
    calls: string[];
    toasts: Shown[];
    up: () => void;
  }
}
document.documentElement.dataset.app = "articula";
window.calls = [];
window.toasts = [];
const mode = new URLSearchParams(location.search).get("mode") ?? "install";
// all that paperboat said, as the server sends it: its step, then why
const IN_ITS_WAY =
  "checking modelica-standard-library against your packages (modelica)…\npaperboat: ModelicaServices is in its way:\nyours is 4.1.0\n";
const adds = [{ what: "Modelica library", name: "Modelica 4.0.0+maint.om" }];

const omc = {
  op: async <T,>(op: string, args: Record<string, unknown> = {}): Promise<T> => {
    if (op === "packages" && args.action === "msl-offer") {
      window.calls.push("msl-offer");
      if (mode === "none") return { offer: "", package: "", version: "", adds: [], yours: "" } as T;
      return {
        offer: mode,
        package: "modelica-standard-library",
        version: "4.0.0",
        adds,
        yours: mode === "replace" ? "4.1.0+maint.om" : "",
      } as T;
    }
    if (op === "packages" && args.action === "msl-answer") {
      window.calls.push(`msl-answer ${args.answer}`);
      return { declined: true } as T;
    }
    if (op === "package_install") {
      const flags = `${args.replace ? " --replace" : ""}${args.hub === false ? " (no hub)" : ""}`;
      window.calls.push(`package_install ${args.package}@${args.version}${flags}`);
      return { job: 1 } as T;
    }
    if (op === "package_install_state") {
      window.calls.push(`package_install_state ${args.job}`);
      await new Promise((r) => setTimeout(r, 100));
      return (
        mode === "replace" ? { state: "failed", line: "", error: IN_ITS_WAY } : { state: "done", line: "", error: "" }
      ) as T;
    }
    throw new Error(`no op ${op}`);
  },
};

let next = 1;
function Page() {
  const [ready, setReady] = useState(false);
  window.up = () => {
    setReady(false);
    queueMicrotask(() => setReady(true));
  };
  const show = (t: Omit<Shown, "id"> & { id?: number }) => {
    const id = t.id ?? next++;
    window.toasts = [...window.toasts.filter((x) => x.id !== id), { ...t, id }];
    return id;
  };
  return (
    <div className="mid bay" style={{ height: 500, width: 880, padding: 8 }}>
      <MslOffer omc={omc} ready={ready} show={show} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

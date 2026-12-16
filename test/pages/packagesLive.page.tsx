// packagesLive.test.ts's page: the Libraries panel over a stand-in server whose AdvancedNoise is 1.2.0 until
// window.install("1.1.0") (a `paperboat package add` in a terminal), which the server announces as a package change.
// Its index holds one library more, Buildings; opened with #none, nothing is installed.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import { Packages } from "../../src/library/Packages.tsx";

declare global {
  interface Window {
    install(version: string): void;
  }
}
document.documentElement.dataset.app = "articula";
let version = "1.2.0";
const listeners = new Set<(change: unknown) => void>();
window.install = (v) => {
  version = v;
  for (const l of listeners) l({ added: [{ name: "AdvancedNoise", version: v }] });
};
const omc = {
  call: async () => "",
  op: async (op: string, args: Record<string, unknown> = {}) => {
    if (op !== "packages") throw new Error(`no op ${op}`);
    if (args.action === "index")
      return {
        libraries: [{ name: "Buildings", repo: "https://github.com/lbl-srg/modelica-buildings", versions: ["11.0.0"] }],
      };
    return {
      version: "OpenModelica 1.27.1",
      path: "/lib",
      libraries: location.hash === "#none" ? [] : [{ name: "AdvancedNoise", versions: [version] }],
    };
  },
  onPackages: (fn: (change: unknown) => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};
createRoot(document.getElementById("root")!).render(<Packages omc={omc as never} />);

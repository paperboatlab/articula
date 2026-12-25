// installedLibraries.test.ts's page: the Library tab over a stand-in for omc that has the standard library loaded and
// two installed libraries of yours, one of them loaded already. What it is asked to read is kept in window.read.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import { Library } from "../../src/library/Library.tsx";
import type { OmcClient } from "../../src/omc/omc.ts";

document.documentElement.dataset.app = "articula";
declare global {
  interface Window {
    read: string[];
  }
}
window.read = [];
const loaded = ["Modelica", "Valves"];
const omc = {
  call: async (expr: string) => {
    if (expr === "getClassNames()") return `{${loaded.join(",")}}`;
    if (expr.startsWith("getClassRestriction(")) return '"package"';
    return "{}";
  },
  op: async (op: string, more: { package?: string }) => {
    if (op === "packages")
      return { libraries: ["Modelica", "Pumps", "Valves"].map((name) => ({ name, versions: ["1.0.0"] })) };
    if (op === "parts") return { names: [`${more.package}.Part`] };
    return {};
  },
  readLibrary: async (library: string) => {
    window.read.push(library);
    loaded.push(library);
  },
} as unknown as OmcClient;

createRoot(document.getElementById("root")!).render(
  <Library omc={omc} index={{ names: [], state: "here" }} model="Rig" onPlace={() => {}} />,
);

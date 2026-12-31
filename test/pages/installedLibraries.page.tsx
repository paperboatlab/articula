// installedLibraries.test.ts's page: the Library tab over a stand-in for omc that has the standard library and one
// installed library of yours loaded, and three more installed. What it is asked to read is kept in window.read; of
// those, omc finds nothing for Broken. The open model's uses() names Pumps 1.0.0. window.libraryOf opens another model, or
// has a library loaded meanwhile; window.listed counts the lists of the installed ones.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import { Library } from "../../src/library/Library.tsx";
import { NO_PARTS } from "../../src/library/found.ts";
import type { OmcClient } from "../../src/omc/omc.ts";

document.documentElement.dataset.app = "articula";
declare global {
  interface Window {
    read: string[];
    listed: number;
    libraryOf: (more: { model?: string; loaded?: number }) => void;
  }
}
window.read = [];
window.listed = 0;
const loaded = ["Modelica", "Valves"];
const installed = {
  Modelica: ["4.1.0"],
  Pumps: ["1.0.0", "2.0.0"],
  Valves: ["1.0.0"],
  Zeta: ["3.0.0"],
  Broken: ["1.0.0"],
};
const omc = {
  call: async (expr: string) => {
    if (expr === "getClassNames()") return `{${loaded.join(",")}}`;
    const inside = /^getClassNames\((.+)\)$/.exec(expr)?.[1];
    if (inside) return loaded.includes(inside) ? "{Sub}" : "{}";
    if (expr.startsWith("getClassRestriction(")) return '"package"';
    return "{}";
  },
  installed: async () => {
    window.listed++;
    return Object.entries(installed).map(([name, versions]) => ({ name, versions }));
  },
  op: async (op: string, more: { package?: string }) => {
    if (op === "packages") throw new Error("this window's other requests would wait for the list");
    if (op === "uses") return [{ name: "Pumps", version: "1.0.0" }];
    if (op === "parts") return { names: [`${more.package}.Sub.Part`] };
    return {};
  },
  readLibrary: async (library: string, version?: string) => {
    window.read.push(`${library} ${version ?? "newest"}`);
    if (library !== "Broken") loaded.push(library);
  },
} as unknown as OmcClient;

const root = createRoot(document.getElementById("root")!);
window.libraryOf = ({ model = "Rig", loaded = 0 }) =>
  root.render(
    <Library omc={omc} index={{ ...NO_PARTS, state: "here" }} model={model} loaded={loaded} onPlace={() => {}} />,
  );
window.libraryOf({});

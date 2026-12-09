// About: Articula's version, omc's, Paperboat's (asked of the server each time About opens) and what Articula is built
// on. Open while the page's state says so (src/state/dialogs.ts).
import { useEffect, useState } from "react";
import { About, HelpScope, type Credit } from "@paperboatlab/ui";
import type { OmcClient, OmcStatus } from "../omc/omc.ts";
import { usePage } from "../state/page.tsx";
import { STUDIO_VERSION } from "../version.ts";
import { HELP } from "./docs.ts";

// About's "Built on": Articula's own; the kit's (React, @xyflow/react, CodeMirror, uPlot, ...) follow.
const CREDITS: Credit[] = [
  ["OpenModelica (omc)", "compiles and simulates models", "OSMC-PL / GPL-3.0", "https://openmodelica.org"],
  [
    "Modelica Standard Library",
    "component models",
    "BSD-3-Clause",
    "https://github.com/modelica/ModelicaStandardLibrary",
  ],
  ["three.js", "the 3D view", "MIT", "https://threejs.org"],
];

export function AboutDialog({ omc, status }: { omc: OmcClient; status: OmcStatus }) {
  const { state, dispatch } = usePage();
  const open = state.dialogs.about;
  // About's Paperboat: undefined while the server is asked, null when it isn't installed.
  const [paperboat, setPaperboat] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (!open) return;
    let live = true;
    omc.op<{ paperboat?: string | null }>("about").then(
      (r) => live && setPaperboat(r.paperboat ?? null),
      () => live && setPaperboat(null),
    );
    return () => {
      live = false;
    };
  }, [omc, open]);
  if (!open) return null;
  return (
    <HelpScope id={HELP.about}>
      <About
        app="articula"
        role="Acausal physical modelling on OpenModelica"
        version={STUDIO_VERSION}
        paperboat={paperboat}
        info={`omc ${/\d+\.\d+\.\d+/.exec(status.version)?.[0] ?? "…"} · protocol articula/0`}
        repo="paperboatlab/articula"
        credits={CREDITS}
        onClose={() => dispatch({ type: "dialogs/close", dialog: "about" })}
      />
    </HelpScope>
  );
}

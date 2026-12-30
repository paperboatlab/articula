// cardNames.test.ts's page: the Library tab as wide as in the window, over a stand-in for omc with the standard library
// and a library of yours whose name is longer than its parts'.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { createRoot } from "react-dom/client";
import { NO_PARTS } from "../../src/library/found.ts";
import { Library } from "../../src/library/Library.tsx";
import type { OmcClient } from "../../src/omc/omc.ts";

document.documentElement.dataset.app = "articula";
const omc = {
  call: async (expr: string) => {
    if (expr === "getClassNames()") return "{Modelica,PaperboatHardware}";
    if (expr === "getClassNames(PaperboatHardware)") return "{ArduinoUnoR3, Parts}";
    if (expr.startsWith("getClassRestriction("))
      return /\(PaperboatHardware(\.Parts)?\)$/.test(expr) ? '"package"' : '"model"';
    return "{}";
  },
  installed: async () => [],
  op: async (op: string, more: { package?: string }) => {
    if (op === "parts" && more.package === "PaperboatHardware")
      return { names: ["PaperboatHardware.ArduinoUnoR3", "PaperboatHardware.Parts.DistanceSensor"] };
    return {};
  },
} as unknown as OmcClient;

const names = ["Modelica.Electrical.Analog.Sensors.PotentialSensor"];
createRoot(document.getElementById("root")!).render(
  <div className="side-files" style={{ width: 270, height: 600, display: "flex", flexDirection: "column" }}>
    <Library omc={omc} index={{ ...NO_PARTS, names, state: "here" }} model="Rig" loaded={0} onPlace={() => {}} />
  </div>,
);

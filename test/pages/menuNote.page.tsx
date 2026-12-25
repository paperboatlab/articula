// menuNote.test.ts's page: a ⋯ menu with two items and a long note under them, as the run notch's.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { MenuKey } from "@paperboatlab/ui";
import { createRoot } from "react-dom/client";

document.documentElement.dataset.app = "articula";
const note =
  "4 not drawn as declared · 1 protected part is hidden. Edit the .mo in Text to see the declaration. · 3 inherited parts are not drawn: open the class this one extends.";
createRoot(document.getElementById("root")!).render(
  <MenuKey
    label="More"
    menu="More"
    icon="kebab-vertical"
    items={[
      { id: "a", label: "Export station…", run: () => {} },
      { id: "b", label: "Check model", run: () => {} },
      { note },
    ]}
  />,
);

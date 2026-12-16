// examplesOnCtrlK.test.ts's page: useExamples over a stand-in server whose examples are none until window.cache()
// (the examples' cache written after the window opened). window.search(true) is Ctrl K opening; the examples the
// hook holds are listed in #examples; window.reads counts the server's answers.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useExamples } from "../../src/library/examples.ts";

declare global {
  interface Window {
    cache(): void;
    search(open: boolean): void;
    reads: number;
  }
}
document.documentElement.dataset.app = "articula";
window.reads = 0;
let cached = false;
window.cache = () => void (cached = true);
const omc = {
  op: async (op: string) => {
    if (op !== "examples") throw new Error(`no op ${op}`);
    window.reads++;
    return cached ? [{ id: "modelica/01-decay", name: "01 First-order decay", source: "local" }] : [];
  },
};

function Page() {
  const [open, setOpen] = useState(false);
  window.search = setOpen;
  const { examples } = useExamples(omc as never, undefined, (() => 0) as never, () => {}, open);
  return (
    <ul id="examples">
      {examples.map((e) => (
        <li key={e.id}>{e.name}</li>
      ))}
    </ul>
  );
}
createRoot(document.getElementById("root")!).render(<Page />);

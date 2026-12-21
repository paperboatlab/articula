import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { ExampleOffer } from "@paperboatlab/ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useExamples, type Offer } from "../../src/library/examples.ts";

declare global {
  interface Window {
    exampleCalls: { op: string; args?: unknown }[];
    exampleToasts: { id: string; detail?: string; title?: string; state?: string }[];
    exampleFailures: { id?: string; message: string }[];
    failInstall: number;
    failOpen: number;
    jobSerial: number;
    jobPolls: Record<number, number>;
    offerCurrent(): void;
  }
}
document.documentElement.dataset.app = "articula";
window.exampleCalls = [];
window.exampleToasts = [];
window.exampleFailures = [];
window.failInstall = 0;
window.failOpen = 0;
window.jobSerial = 0;
window.jobPolls = {};
const offered: Offer = {
  id: "modelica/01-decay",
  name: "01 First-order decay",
  pkg: "ExampleLibrary",
  version: "1.2.3",
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const omc = {
  async op(op: string, args?: unknown) {
    window.exampleCalls.push({ op, args });
    if (op === "examples") return [{ ...offered, source: "index" }];
    if (op === "package_plan") return { addons: [] };
    if (op === "package_install") {
      const job = ++window.jobSerial;
      window.jobPolls[job] = 0;
      return { job };
    }
    if (op === "package_install_state") {
      const job = (args as { job: number }).job;
      if (window.failInstall > 0) {
        window.failInstall--;
        return { state: "failed", error: "simulated install failure" };
      }
      const poll = window.jobPolls[job] ?? 0;
      window.jobPolls[job] = poll + 1;
      await wait(150);
      return poll === 0 ? { state: "running", line: "download complete" } : { state: "done" };
    }
    if (op === "example_open") {
      await wait(300);
      if (window.failOpen > 0) {
        window.failOpen--;
        throw new Error("simulated open failure");
      }
      return {};
    }
    throw new Error(`unexpected operation ${op}`);
  },
};
function Page() {
  const [toasts, setToasts] = useState<{ id: string; detail?: string; title?: string; state?: string }[]>([]);
  const show = (next: { id?: string; detail?: string; title?: string; state?: string }) => {
    const id = next.id ?? "offer-toast";
    window.exampleToasts.push({ ...next, id });
    setToasts((old) => [...old.filter((x) => x.id !== id), { ...next, id }]);
    return id;
  };
  const { offer, offerAdapter, offerExample, closeOffer } = useExamples(
    omc as never,
    "/workspace",
    show as never,
    (e, id) => {
      window.exampleFailures.push({ id, message: e.message });
    },
  );
  window.offerCurrent = () => offerExample(offered);
  return (
    <main>
      <button type="button" onClick={() => offerExample(offered)}>
        Offer example
      </button>
      {offer && (
        <ExampleOffer
          key={`${offer.id}:${offer.pkg}:${offer.version ?? ""}`}
          name={offer.name}
          pkg={offer.pkg}
          version={offer.version}
          index={offer.index}
          adds={offer.adds}
          adapter={offerAdapter(offer)}
          onClose={closeOffer}
        />
      )}
      <ul aria-label="Test toasts">
        {toasts.map((toast) => (
          <li key={toast.id}>
            {toast.title} {toast.detail} {toast.state}
          </li>
        ))}
      </ul>
    </main>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<Page />);

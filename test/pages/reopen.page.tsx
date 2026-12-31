import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "../../src/styles.css";
import { useRef } from "react";
import { createRoot } from "react-dom/client";
import { useExamples } from "../../src/library/examples.ts";
import { useModelNeeds, type NeedsIO } from "../../src/library/Needs.tsx";

declare global {
  interface Window {
    reopenMode: "reopen" | "old";
    reopenWorking: boolean;
    reopenGuest: boolean;
    reopenCalls: { op: string; args?: unknown }[];
    setReopenState(opts: { mode?: "reopen" | "old"; working?: boolean; guest?: boolean }): void;
  }
}

document.documentElement.dataset.app = "articula";
window.reopenMode = "reopen";
window.reopenWorking = false;
window.reopenGuest = false;
window.reopenCalls = [];
window.setReopenState = ({ mode, working, guest }) => {
  if (mode !== undefined) window.reopenMode = mode;
  if (working !== undefined) window.reopenWorking = working;
  if (guest !== undefined) window.reopenGuest = guest;
  window.reopenCalls = [];
};

const NEEDS_APP = {
  app: "articula",
  label: "Articula",
  needed: "0.99.0",
  have: "0.16.0",
  action: "update",
  example: "01 Decay",
};
const ENDS = [{ kind: "people", words: "2 people are in Lab; what runs there ends" }];

const omc = {
  async op(op: string, args?: unknown) {
    window.reopenCalls.push({ op, args });
    if (op === "examples") return [];
    if (op === "example_open") {
      return { error: "needs a newer Articula", needs_app: NEEDS_APP };
    }
    if (op === "app_reopen") {
      const a = args as { dry?: boolean };
      if (a?.dry && window.reopenMode === "old") throw new Error("unknown flag --reopen");
      if (a?.dry) return { app: "articula", ends: ENDS };
      return { handed: true };
    }
    if (op === "open_packages") return {};
    throw new Error(`unexpected op ${op}`);
  },
};

function Fixture({ guest }: { guest: boolean }) {
  const workingRef = useRef(false);
  workingRef.current = window.reopenWorking;
  const examples = useExamples(
    omc as never,
    "/workspace",
    (() => 1) as never,
    () => {},
    false,
    guest,
    () => window.reopenWorking,
  );
  const io: NeedsIO = {
    uses: async () => [{ name: "Buildings", version: "10.0.0" }],
    check: async () => [
      {
        kind: "modelica-library",
        name: "Buildings",
        range: "10.0.0",
        state: "missing",
        have: null,
        from: null,
        install: { package: "buildings", version: "10.0.0", update: false },
      },
    ],
    plan: async (pkg, version) => {
      window.reopenCalls.push({ op: "package_plan", args: { package: pkg, version, reopen: true } });
      const appUpdates = [{ app: "articula", label: "Articula", from: "0.16.0", to: "0.99.0", needed: "0.99.0" }];
      return window.reopenMode === "old" ? { app_updates: appUpdates } : { app_updates: appUpdates, ends: ENDS };
    },
    install: async (pkg, version, _line, reopen) => {
      window.reopenCalls.push({ op: "package_install", args: { package: pkg, version, reopen } });
    },
    index: async () => [],
    add: async () => {},
    load: async () => {},
    openPackages: async () => {
      window.reopenCalls.push({ op: "open_packages", args: {} });
    },
    openLauncher: async (page) => {
      window.reopenCalls.push({ op: "open_packages", args: { page } });
    },
  };
  const needs = useModelNeeds(
    io,
    { file: "/workspace/Tank.mo", model: "Tank" },
    ["/workspace/Tank.mo"],
    { onDetails: () => {}, onError: () => {} },
    guest,
    () => window.reopenWorking,
  );
  return (
    <main>
      <button type="button" onClick={() => void examples.openExample("modelica/01-decay")}>
        Open example
      </button>
      {needs.notice}
      {needs.offer}
      {examples.offer}
    </main>
  );
}

const isGuest = location.search.includes("guest=1");
createRoot(document.getElementById("root")!).render(<Fixture guest={isGuest} />);

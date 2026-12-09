// Export as ▸ / Import ▸ (the kit's TransferDialog): open on a kind, else the one used last (Ctrl E); the last run,
// and the export's Change…: our picker over a hub (which keeps its exports), else the system's dialog.
import { readStored, type TransferMode } from "@paperboatlab/ui";
import { shell, type Workspace as Place } from "@paperboatlab/ui/workspace";
import { useRef, useState } from "react";
import { useWorkflow } from "../state/page.tsx";
import type { Run as TransferRun } from "./Transfer.tsx";

export function useTransfer(place: Place | null | undefined) {
  const { setTransfer, setExportPick } = useWorkflow();
  const [lastRun, setLastRun] = useState<TransferRun | null>(null);
  const lastKind = useRef(
    readStored("articula.transfer", (v): v is Record<string, string> => typeof v === "object" && v !== null) ?? {},
  );
  const openTransfer = (mode: TransferMode, kind?: string) =>
    setTransfer({ mode, kind: kind ?? lastKind.current[mode] });
  // Change… in the export dialog: our picker over a hub (which keeps its exports), else the system's dialog
  const pickExport = (name: string, types: string[]): Promise<string | null> => {
    if (place?.kind === "hub") return new Promise((done) => setExportPick({ name, types, done }));
    const sh = shell();
    if (!sh || !place) return Promise.resolve(null);
    return sh
      .pickSave(name, types, "Export as")
      .then((p) => (p && p.startsWith(`${place.root}/`) ? p.slice(place.root.length + 1) : p));
  };
  return { lastRun, setLastRun, lastKind, openTransfer, pickExport };
}

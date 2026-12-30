// Ctrl K's rows from Paperboat's list: the other apps and their examples, and what is not installed, with the window
// that installs it (the kit's usePaperboatRows). A guest of a shared hub has none: their list of apps is Articula alone.
import { usePaperboatRows as useRows, type useToasts } from "@paperboatlab/ui";
import { openInApp, type SharedSettings } from "@paperboatlab/ui/workspace";
import { useCallback, useEffect, useState } from "react";
import { installPackage, type useExamples } from "../library/examples.ts";
import type { MessageId, Values } from "../messages.ts";
import type { OmcClient } from "../omc/omc.ts";
import { APP } from "./docs.ts";

type Examples = ReturnType<typeof useExamples>;

export function usePaperboatRows(o: {
  omc: OmcClient;
  guest: boolean;
  searching: boolean;
  /** The search's list is indexed ahead (searchAhead.ts): the rows are in it then, the search open or not. */
  ahead: boolean;
  /** The open folder or hub: another app opens on it too. */
  root: string | undefined;
  labels: Readonly<Record<string, string>>;
  openExample: Examples["openExample"];
  offerExample: Examples["offerExample"];
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  shared: SharedSettings;
  settle: () => Promise<boolean>;
  show: ReturnType<typeof useToasts>["show"];
  stay: (err: unknown, id: MessageId, params?: Values) => void;
  went: () => void;
}) {
  const { omc, guest } = o;
  const listen = useCallback(
    (on: (msg: unknown) => void) => omc.onRuntime((event) => on({ type: "runtime", event })),
    [omc],
  );
  // the kit gives its rows only for a search that is open. Not before Paperboat has answered, so that opening the search
  // still asks again where it hasn't
  const [listed, setListed] = useState(false);
  const found = useRows({
    app: APP,
    read: async () => (guest ? [] : omc.op("list")),
    listen,
    searching: o.searching || (o.ahead && listed),
    plan: (pkg) => omc.op("package_plan", { package: pkg }),
    install: (pkg, version, line) => installPackage(omc, pkg, version, line),
    show: o.show,
    guest: guest ? { apps: [] } : undefined,
    openApp: (app) =>
      void openInApp(
        { app, label: o.labels[app] ?? app },
        () => omc.op<{ url: string }>("app_open", { app, root: o.root }),
        { mode: o.shared.open, before: o.settle, path: "" },
      ).then(o.went, (e) => o.stay(e, "articula.msg.switch-failed")),
    showApps: () =>
      void omc.op("open_packages", { page: "apps" }).catch((e: Error) => o.fail(e, "articula.msg.launcher-not-opened")),
    openExample: (id) => void o.openExample(id),
    offerExample: o.offerExample,
  });
  useEffect(() => setListed(found.rows.length > 0), [found.rows]);
  return found;
}

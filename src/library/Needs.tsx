// What a model needs (paperboat#259, P7, articula#204): when a .mo opens, its uses() is checked with `paperboat package
// check` and what isn't met shows in the kit's NeedsNotice at the top of the bay, one row per library, each with the one
// install known to fit. The model opens either way. An install runs `paperboat package install` on the server (in the
// background; PAPERBOAT_FROM=articula tells the bell and the other apps), then loads the library into this session
// (loadModel, as P6's news does) and checks the file again; a refusal is the resolver's words (the kit's refusedWork),
// with Details in the Console. The line stays until every need is met, or until it is hidden, which lasts until the file opens again
// (its tab closed and opened). Simplicial's notice does the same for a .pss (simplicial#323). A shared hub's guest gets
// the rows with no key, from what the session has loaded: the host installs.
import { useEffect, useRef, type ReactNode } from "react";
import { needMet, NeedsNotice, useNeeds, type NeedCheck } from "@paperboatlab/ui/packages";
import type { OmcCalls } from "../omc/omc.ts";
import { waitJob } from "./make.ts";
import {
  fromIndex,
  guestRows,
  moNeeds,
  needRows,
  needsText,
  needsTitle,
  type Indexed,
  type Need,
  type Row,
  type Use,
} from "./needs.ts";

/** What the notice asks of the server and the session; a stand-in in the page test. */
export type NeedsIO = {
  /** The model's uses(), each with what this session has loaded. */
  uses: (model: string) => Promise<Use[]>;
  /** `paperboat package check --needs`: a row per need. */
  check: (needs: Need[]) => Promise<NeedCheck[]>;
  /** `paperboat package install <package>@<version>`, to its end; `onLine` hears its latest line; a refusal throws its words. */
  install: (pkg: string, version: string, onLine: (line: string) => void, reopen?: boolean) => Promise<void>;
  /** The OpenModelica index's libraries, as Model › Libraries… lists them; it is fetched where there is none yet. */
  index: () => Promise<Indexed[]>;
  /** One of the index's libraries at a version, as Model › Libraries… installs it. */
  add: (library: string, version: string) => Promise<void>;
  /** Load the library into this session (loadModel); `version`: that one, in place of another that is loaded. */
  load: (library: string, version?: string) => Promise<void>;
  /** Find in Packages…: the Launcher on its Packages page. */
  openPackages: () => Promise<void>;
  /** What installing a package at a version would update too (`package install --dry-run`). */
  plan: (pkg: string, version: string) => Promise<unknown>;
  /** The Launcher on Apps, where Articula is updated, or at Paperboat's own update. */
  openLauncher: (page: "apps" | "update") => Promise<void>;
};

/** The server's ops (articula/0: uses, package_check, package_install, package_install_state, open_packages). */
export function omcNeeds(omc: Pick<OmcCalls, "op">, load: NeedsIO["load"]): NeedsIO {
  const listed = (refresh: boolean) =>
    omc.op<{ libraries: Indexed[] }>("packages", { action: "index", refresh }).then((r) => r.libraries);
  return {
    index: () => listed(false).catch(() => listed(true)),
    add: (name, version) => omc.op("packages", { action: "install", name, version }).then(() => {}),
    uses: (model) => omc.op<Use[]>("uses", { model }),
    check: (needs) => omc.op<NeedCheck[]>("package_check", { needs }),
    install: async (pkg, version, onLine, reopen) => {
      const { job } = await omc.op<{ job: number }>("package_install", {
        package: pkg,
        version,
        ...(reopen ? { reopen: true } : {}),
      });
      await waitJob(omc, job, onLine, pkg);
    },
    load,
    openPackages: () => omc.op("open_packages").then(() => {}),
    plan: (pkg, version) => omc.op("package_plan", { package: pkg, version, reopen: true }),
    openLauncher: (page) => omc.op("open_packages", { page }).then(() => {}),
  };
}

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The notice for the model shown (`shown`), checked once per file while it stays open (`open`: the open files).
 *  `recheck` checks every open file again (a library installed anywhere). The rows, the installs and the kept refusal
 *  are the kit's useNeeds (paperboat-ui#221); what is Articula's is the check (uses() and package check), loading the
 *  library once it is in, and the words. */
export function useModelNeeds(
  io: NeedsIO,
  shown: { file: string; model: string } | null,
  open: readonly string[],
  on: {
    /** A refusal's Details: all the CLI said, for the Console. */
    onDetails: (why: string) => void;
    /** Find in Packages… couldn't open the Launcher. */
    onError: (e: Error) => void;
  },
  /** A shared hub's guest, not its host: installing is the host's. */
  guest = false,
  /** Something is still running here (said before closing to update). */
  working?: () => boolean,
): { notice: ReactNode; offer: ReactNode; recheck: () => void } {
  const ioNow = useRef(io);
  ioNow.current = io;
  const failed = (e: unknown) => on.onError(e instanceof Error ? e : new Error(String(e)));
  const launcher = (page: "apps" | "update") => () => void ioNow.current.openLauncher(page).catch(failed);
  const needs = useNeeds<Row, string>({
    // an install that wants a newer Articula, or Paperboat first, is asked about before it; with --reopen, one key updates and reopens.
    // The OpenModelica index's libraries have no such plan; a guest gets neither plan nor key.
    ...(guest
      ? {}
      : {
          plan: async (r: Row) => (r.omc ? null : ioNow.current.plan(r.install!.package, r.install!.version)),
          app: {
            id: "articula",
            label: "Articula",
            open: launcher("apps"),
            ...(working && { working }),
          },
          paperboat: { key: "Update Paperboat", run: launcher("update") },
        }),
    // no Paperboat, or no answer (a throw): the notice says nothing (omc's own check says what is missing)
    check: async (_file, model) => {
      const uses = await ioNow.current.uses(model);
      // the host's Paperboat and the index are the host's to ask
      if (guest) return guestRows(uses);
      const asked = moNeeds(uses);
      if (!asked.length) return [];
      const rows = needRows(await ioNow.current.check(asked));
      if (rows.every((r) => needMet(r) || r.install)) return rows;
      // what no Paperboat package brings, the OpenModelica index may
      return fromIndex(rows, await ioNow.current.index().catch(() => []));
    },
    // installed, then loaded into this session; the file is checked again 1.5 s after (useNeeds)
    install: async (r, { line, say, apps }) => {
      const i = r.install!;
      if (!guest && !r.omc && apps.includes("articula")) {
        await ioNow.current.install(i.package, i.version, line, true);
        return false;
      }
      await (r.omc ? ioNow.current.add(r.name, i.version) : ioNow.current.install(i.package, i.version, line));
      say(`installed ${i.version} · loading ${r.name}…`);
      try {
        await ioNow.current.load(r.name, r.omc ? i.version : undefined);
        return `installed ${i.version} · loaded`;
      } catch (e) {
        return `installed ${i.version} · not loaded: ${words(e).split("\n")[0]}`;
      }
    },
  });

  // a file opened: checked once while it stays open
  useEffect(() => {
    if (shown?.file && shown.model && !needs.has(shown.file)) needs.ask(shown.file, shown.model);
  }, [shown?.file, shown?.model]); // eslint-disable-line react-hooks/exhaustive-deps
  // a file closed: opening it again checks it again, and shows a hidden notice again
  const openKey = open.join("\n");
  useEffect(() => needs.keep(open), [openKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = (shown && needs.notices.find((e) => e.key === shown.file)?.rows) || [];
  const file = shown?.file ?? "";
  const name = file.slice(file.lastIndexOf("/") + 1);
  const notice = rows.length ? (
    <NeedsNotice
      key={file}
      title={needsTitle(name, rows)}
      needs={rows}
      guest={guest}
      text={
        <>
          Read from its <code>uses()</code> annotation. {needsText(rows)}
        </>
      }
      onInstall={(r) => void needs.install(file, [r])}
      onInstallAll={(rs) => void needs.install(file, rs)}
      onFind={() => void ioNow.current.openPackages().catch(failed)}
      onDetails={(r) => on.onDetails(r.work?.why ?? "")}
      onHide={() => needs.hide(file)}
    />
  ) : null;
  return { notice, offer: needs.offer, recheck: needs.recheck };
}

// What a model needs (paperboat#259, P7, articula#204): when a .mo opens, its uses() is checked with `paperboat package
// check` and what isn't met shows in the kit's NeedsNotice at the top of the bay, one row per library, each with the one
// install known to fit. The model opens either way. An install runs `paperboat package install` on the server (in the
// background; PAPERBOAT_FROM=articula tells the bell and the other apps), then loads the library into this session
// (loadModel, as P6's news does) and checks the file again; a refusal is the resolver's words, with Details in the
// Console. The line stays until every need is met, or until it is hidden, which lasts until the file opens again
// (its tab closed and opened). Simplicial's notice does the same for a .pss (simplicial#323).
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { NeedsNotice, needShown, type NeedCheck, type NeedRow } from "@paperboatlab/ui/packages";
import type { OmcCalls } from "../omc/omc.ts";
import { moNeeds, needRows, needsText, needsTitle, refusedWords, type Need, type Use } from "./needs.ts";

/** What the notice asks of the server and the session; a stand-in in the page test. */
export type NeedsIO = {
  /** The model's uses(), each with what this session has loaded. */
  uses: (model: string) => Promise<Use[]>;
  /** `paperboat package check --needs`: a row per need. */
  check: (needs: Need[]) => Promise<NeedCheck[]>;
  /** `paperboat package install <package>@<version>`, to its end; `onLine` hears its latest line; a refusal throws its words. */
  install: (pkg: string, version: string, onLine: (line: string) => void) => Promise<void>;
  /** Load the library into this session (loadModel). */
  load: (library: string) => Promise<void>;
  /** Find in Packages…: the Launcher on its Packages page. */
  openPackages: () => Promise<void>;
};

/** The server's ops (articula/0: uses, package_check, package_install, package_install_state, open_packages). */
export function omcNeeds(omc: Pick<OmcCalls, "op">, load: (library: string) => Promise<void>): NeedsIO {
  return {
    uses: (model) => omc.op<Use[]>("uses", { model }),
    check: (needs) => omc.op<NeedCheck[]>("package_check", { needs }),
    install: async (pkg, version, onLine) => {
      const { job } = await omc.op<{ job: number }>("package_install", { package: pkg, version });
      for (let said = ""; ;) {
        const j = await omc.op<{ state: string; line: string; error: string }>("package_install_state", { job });
        if (j.line && j.line !== said) onLine((said = j.line));
        if (j.state === "done") return;
        if (j.state === "failed") throw new Error(j.error || `${pkg} can't be installed`);
        await new Promise((r) => setTimeout(r, 500));
      }
    },
    load,
    openPackages: () => omc.op("open_packages").then(() => {}),
  };
}

type Entry = { model: string; rows: NeedRow[]; hidden?: boolean };
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The notice for the model shown (`shown`), checked once per file while it stays open (`open`: the open files).
 *  `recheck` checks every open file again (a library installed anywhere). */
export function useModelNeeds(io: NeedsIO, shown: { file: string; model: string } | null, open: readonly string[], on: {
  /** A refusal's Details: all the CLI said, for the Console. */
  onDetails: (why: string) => void;
  /** Find in Packages… couldn't open the Launcher. */
  onError: (e: Error) => void;
}): { notice: ReactNode; recheck: () => void } {
  const [byFile, setByFile] = useState<Record<string, Entry>>({});
  const asked = useRef(new Set<string>());
  const ioNow = useRef(io);
  ioNow.current = io;

  const check = useCallback(async (file: string, model: string) => {
    let rows: NeedRow[] = [];
    try {
      const needs = moNeeds(await ioNow.current.uses(model));
      if (needs.length) rows = needRows(await ioNow.current.check(needs));
    } catch {
      return;  // no Paperboat, or no answer: the notice says nothing (omc's own check says what is missing)
    }
    setByFile((all) => {
      if (!asked.current.has(file)) return all;  // closed meanwhile
      const was = all[file];
      // a refusal stays said while its need is still unmet
      const kept = rows.map((r) => {
        const old = was?.rows.find((x) => x.name === r.name);
        return r.state !== "ok" && old?.work?.state === "failed" ? { ...r, work: old.work } : r;
      });
      return { ...all, [file]: { model, rows: kept, hidden: was?.hidden } };
    });
  }, []);

  // a file opened: checked once while it stays open
  useEffect(() => {
    if (!shown?.file || !shown.model || asked.current.has(shown.file)) return;
    asked.current.add(shown.file);
    void check(shown.file, shown.model);
  }, [shown?.file, shown?.model, check]);
  // a file closed: opening it again checks it again, and shows a hidden notice again
  const openKey = open.join("\n");
  useEffect(() => {
    const still = new Set(open);
    for (const f of [...asked.current]) if (!still.has(f)) asked.current.delete(f);
    setByFile((all) => (Object.keys(all).every((f) => still.has(f)) ? all : Object.fromEntries(Object.entries(all).filter(([f]) => still.has(f)))));
  }, [openKey]);  // eslint-disable-line react-hooks/exhaustive-deps

  const byFileNow = useRef(byFile);
  byFileNow.current = byFile;
  const recheck = useCallback(() => {
    for (const [file, e] of Object.entries(byFileNow.current)) if (!e.rows.some((r) => r.work?.state === "working")) void check(file, e.model);
  }, [check]);

  const setWork = (file: string, name: string, work: NeedRow["work"]) =>
    setByFile((all) => (all[file] ? { ...all, [file]: { ...all[file], rows: all[file].rows.map((r) => (r.name === name ? { ...r, work } : r)) } } : all));
  /** Install what the rows offer, one after another; each library is loaded once it is in, then the file is checked again. */
  const install = async (file: string, rows: NeedRow[]) => {
    let any = false;
    for (const r of rows) {
      const i = r.install!;
      setWork(file, r.name, { state: "working", text: `installing ${i.package} ${i.version}…` });
      try {
        await ioNow.current.install(i.package, i.version, (line) => setWork(file, r.name, { state: "working", text: `installing ${i.package} ${i.version}: ${line}` }));
      } catch (e) {
        setWork(file, r.name, { state: "failed", text: refusedWords(i.package, words(e)), why: words(e) });
        continue;
      }
      any = true;
      setWork(file, r.name, { state: "working", text: `installed ${i.version} · loading ${r.name}…` });
      try {
        await ioNow.current.load(r.name);
        setWork(file, r.name, { state: "done", text: `installed ${i.version} · loaded` });
      } catch (e) {
        setWork(file, r.name, { state: "done", text: `installed ${i.version} · not loaded: ${words(e).split("\n")[0]}` });
      }
    }
    // the ticks a moment, then the file checked again: a met row goes, and the line once all are
    if (any) setTimeout(() => { const e = byFileNow.current[file]; if (e) void check(file, e.model); }, 1500);
  };

  const entry = shown ? byFile[shown.file] : undefined;
  const rows = entry && !entry.hidden ? needShown(entry.rows) : [];
  const file = shown?.file ?? "";
  const name = file.slice(file.lastIndexOf("/") + 1);
  const notice = rows.length ? (
    <NeedsNotice key={file} title={needsTitle(name, rows)} needs={rows}
      text={<>Read from its <code>uses()</code> annotation. {needsText(rows)}</>}
      onInstall={(r) => void install(file, [r])} onInstallAll={(rs) => void install(file, rs)}
      onFind={() => void ioNow.current.openPackages().catch((e) => on.onError(e instanceof Error ? e : new Error(String(e))))}
      onDetails={(r) => on.onDetails(r.work?.why ?? "")}
      onHide={() => setByFile((all) => (all[file] ? { ...all, [file]: { ...all[file], hidden: true } } : all))} />
  ) : null;
  return { notice, recheck };
}

// The checks: one class (runCheck), Check all over a package (checkAll), their marks,
// and the way from a message or a failed run's stop to its text.
import type { Log, Message } from "@paperboatlab/ui";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useState } from "react";
import { classOfLibraryFile } from "../library/LibraryClass.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import { isPart } from "../notch/notch.ts";
import { isHeld, type OmcClient } from "../omc/omc.ts";
import { atom, parseValue } from "@paperboatlab/ui/modelica";
import type { Stage } from "../shell/commands.ts";
import type { Nested } from "../shell/Rail.tsx";
import type { LibTab } from "../shell/strip.ts";
import type { Workspace, WorkspaceEntry } from "../shell/workspace.ts";
import type { ConsoleTab } from "../state/console.ts";
import { usePage } from "../state/page.tsx";
import type { Actions, RunFailure } from "../store/index.tsx";
import { type CheckResult, checkTargets, classesIn, passes, resultMessages, summary } from "./checkAll.ts";

export type CheckOf = {
  actions: Actions;
  api: StudioApi | null;
  model: StudioModel | undefined;
  omc: OmcClient;
  openConsole: (tab: ConsoleTab) => void;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openLib: (lib: LibTab) => void;
  pendingLine: RefObject<number>;
  say: (text: string, level?: Log["level"]) => void;
  setChecking: Dispatch<SetStateAction<boolean>>;
  setSourceLine: Dispatch<SetStateAction<number>>;
  setStageView: Dispatch<SetStateAction<Stage>>;
  withinOf: (entry?: WorkspaceEntry) => string;
  workspace: Workspace | null;
};

/** A Modelica class name, dotted, its parts plain or 'quoted'. */
const CLASS_NAME = /^([A-Za-z_]\w*|'(\\.|[^'\\])*')(\.([A-Za-z_]\w*|'(\\.|[^'\\])*'))*$/;

export function useCheck(o: CheckOf) {
  const { dispatch } = usePage();
  const {
    actions,
    api,
    model,
    omc,
    openConsole,
    openDocument,
    openLib,
    pendingLine,
    say,
    setChecking,
    setSourceLine,
    setStageView,
    withinOf,
    workspace,
  } = o;
  // a one-file package's classes (gap 10), by its file, once omc has it loaded; Check all's marks, by class
  const [nested, setNested] = useState<Record<string, Nested>>({});
  const [checkMarks, setCheckMarks] = useState<Record<string, boolean>>({});
  // a package folder's within is its own name; a class file's is its package's
  const qualified = (entry: WorkspaceEntry) =>
    entry.kind === "package" ? withinOf(entry) : [withinOf(entry), entry.name].filter(Boolean).join(".");
  // how many classes Check all would check in each package omc has loaded, by its path
  const [checkable, setCheckable] = useState<Record<string, number>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: Record<string, Nested> = {},
        counts: Record<string, number> = {};
      for (const e of workspace?.entries ?? []) {
        // a package restored beside a new one of its name, "Rig (restored)", is no class omc can be asked about (#415)
        if (!CLASS_NAME.test(qualified(e))) continue;
        // a package omc hasn't loaded has no count: Check all loads it (getClassNames would say 0)
        const loaded = async () =>
          !!atom(parseValue(await omc.call(`getClassRestriction(${qualified(e)})`).catch(() => '""')));
        if (e.kind === "package" && (await loaded())) {
          const t = await checkTargets(omc, qualified(e)).catch(() => null);
          if (t) counts[e.path] = t.check.length;
        }
        if (e.kind !== "class" || e.classKind !== "package") continue;
        const names = await classesIn(omc, qualified(e)).catch(() => [] as string[]);
        const word = (expr: string) =>
          omc.call(expr).then(
            (a) => atom(parseValue(a)),
            () => "",
          );
        const kinds = await Promise.all(names.map((n) => word(`getClassRestriction(${n})`)));
        const partial = await Promise.all(names.map((n) => word(`isPartial(${n})`)));
        if (names.length)
          out[e.path] = names.map((name, i) => ({
            name,
            kind: kinds[i] || "class",
            ...(partial[i] === "true" ? { partial: true } : {}),
          }));
      }
      if (live) setNested(out), setCheckable(counts);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [omc, workspace, model?.name]);

  /** Check all in a package: each of its classes, but packages and partial ones, one after another into Messages. */
  const checkAll = async (pkg: string, load?: string) => {
    setChecking(true);
    openConsole("messages");
    const t0 = Date.now(),
      results: CheckResult[] = [];
    try {
      // a package omc hasn't loaded (none of its classes opened): its package.mo first
      if (load && !atom(parseValue(await omc.call(`getClassRestriction(${pkg})`).catch(() => '""'))))
        await omc.call(`loadFile("${load}")`);
      const { check: names, skipped } = await checkTargets(omc, pkg);
      const show = (head: string) =>
        dispatch({
          type: "messages/checked",
          messages: [{ level: "info", text: `Check all in ${pkg}: ${head}` }, ...results.flatMap(resultMessages)],
        });
      for (const [i, name] of names.entries()) {
        show(`checking ${i + 1} of ${names.length}…`);
        const r = await actions.checkClass(name).catch((e: Error) => {
          if (isHeld(e)) throw e; // the folder's code: no class of it is checked
          return { reply: "", equations: 0, unknowns: 0, messages: [{ level: "error" as const, text: e.message }] };
        });
        const ok = passes(r, await isPart(omc, name, r));
        results.push({ name, ok, ...r });
        setCheckMarks((m) => ({ ...m, [name]: ok }));
      }
      show(summary(results, Date.now() - t0, skipped.length));
      say(`Check all in ${pkg}: ${summary(results, Date.now() - t0, skipped.length)}`);
    } catch (err) {
      say((err as Error).message, isHeld(err) ? "info" : "error");
    } finally {
      setChecking(false);
    }
  };

  /** Model › Check; `quiet` after a save of the text: the notch and the marks follow, the Console stays as it is. */
  const runCheck = async (quiet = false) => {
    if (!api) return;
    // a package is no model: Check checks its classes
    const kind = await api.onFile((of) => omc.call(`getClassRestriction(${of.model})`, of), true).catch(() => '""');
    if (atom(parseValue(kind)) === "package") return quiet || checkAll(api.model.name);
    setChecking(true);
    try {
      const result = await actions.checkModel();
      dispatch({ type: "messages/check", check: result });
      if (!quiet) openConsole("messages");
      say(
        result.messages.length
          ? `check: ${result.messages.length} ${result.messages.length === 1 ? "message" : "messages"}`
          : `check: ${result.equations} / ${result.unknowns} equations / unknowns`,
      );
    } catch (err) {
      if (quiet && isHeld(err)) return; // after a save: the notice says why
      say((err as Error).message, isHeld(err) ? "info" : "error");
      openConsole("log");
    } finally {
      setChecking(false);
    }
  };

  /** A stopped run's line (articula#124): in the model, or in another file of the workspace (opened first, at its line);
   *  a library's file opens read-only, in the lock tab, at its line. */
  const openStop = (f: RunFailure) => {
    if (!f.line) return;
    if (f.readonly && f.file) return openLib({ cls: classOfLibraryFile(f.file), file: f.file, line: f.line });
    if (f.file && model?.file && f.file !== model.file) {
      pendingLine.current = f.line;
      setStageView("text");
      return void openDocument(f.file, undefined, true, true);
    }
    openMessage({ level: "error", text: f.text, line: f.line, column: f.column });
  };
  const openMessage = (message: Message) => {
    dispatch({ type: "messages/select", message });
    setSourceLine(message.line ?? 0);
    setStageView("text");
    const part = model?.components.find((component) => message.text.includes(component.name))?.name;
    if (part) api?.select([part]);
  };
  return { checkAll, checkMarks, checkable, nested, openMessage, openStop, qualified, runCheck };
}

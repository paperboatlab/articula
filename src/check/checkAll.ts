// Check all (gap 10): every class of a package checked, one after another, as OMEdit's Libraries Browser does. A
// package is no model: checkModel on it says nothing useful (0 equations), so Check on an open package checks its
// classes instead.
import type { Message } from "@paperboatlab/ui";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, list, parseValue } from "@paperboatlab/ui/modelica";
import { parseBalance, SIMULATED } from "../notch/notch.ts";

/** A package's classes as omc lists them, qualified, the package itself left out. */
export async function classesIn(omc: OmcCalls, pkg: string): Promise<string[]> {
  return list(parseValue(await omc.call(`getClassNames(${pkg}, recursive=true)`)))
    .map(atom)
    .filter((n) => n && n !== pkg);
}

/** What Check all checks, and what it skips: only a model, block or class is one to check (a connector, record or
 *  function says "0 equations"; a package's classes are checked), and a partial one is skipped. */
export async function checkTargets(omc: OmcCalls, pkg: string): Promise<{ check: string[]; skipped: string[] }> {
  const check: string[] = [],
    skipped: string[] = [];
  for (const name of await classesIn(omc, pkg)) {
    if (!SIMULATED.has(atom(parseValue(await omc.call(`getClassRestriction(${name})`))))) continue;
    (atom(parseValue(await omc.call(`isPartial(${name})`))) === "true" ? skipped : check).push(name);
  }
  return { check, skipped };
}

/** A pass: omc checked it with no error, and its equations and unknowns balance as the dock judges them
 *  (`component`: the class is a part of a model, see isPart). */
export function passes(r: Omit<CheckResult, "name" | "ok">, component = false): boolean {
  return (
    /completed successfully/.test(r.reply) &&
    !r.messages.some((m) => m.level === "error") &&
    parseBalance(r.reply, component).kind === "balanced"
  );
}

export type CheckResult = {
  name: string;
  ok: boolean;
  reply: string;
  equations: number;
  unknowns: number;
  messages: Message[];
};

/** One class's check as Messages shows it: a pass as an info card with omc's counts, a failure as its messages. omc
 *  passes a class with too few equations and one with too many, so without an error of its own the counts are said. */
export function resultMessages(r: CheckResult): Message[] {
  const counts = `${r.equations} equations, ${r.unknowns} variables`;
  if (r.ok) return [{ level: "info", text: `${r.name}: check completed successfully · ${counts}` }];
  const over = r.equations - r.unknowns;
  const said = r.messages.map((m) => ({ ...m, text: `${r.name}: ${m.text}` }));
  if (over && !said.some((m) => m.level === "error"))
    return [
      over < 0
        ? { level: "warning", text: `${r.name}: under-determined by ${-over} · ${counts}` }
        : { level: "error", text: `${r.name}: over-determined by ${over} · ${counts}` },
      ...said,
    ];
  return said.length ? said : [{ level: "error", text: `${r.name}: ${r.reply || "omc couldn't check it"}` }];
}

/** Check all's summary line: how many pass of those checked, how many were skipped, how long it took. */
export function summary(results: CheckResult[], ms: number, skipped = 0): string {
  const skip = skipped ? ` · ${skipped} partial skipped` : "";
  if (!results.length) return `nothing to check: no class in it is a model${skip}`;
  return `${results.filter((r) => r.ok).length} of ${results.length} pass${skip} · ${(ms / 1000).toFixed(1)} s`;
}

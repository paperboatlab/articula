// Check all (gap 10): every class of a package checked, one after another, as OMEdit's Libraries Browser does. A
// package is no model: checkModel on it says nothing useful (0 equations), so Check on an open package checks its
// classes instead.
import type { Message } from "@paperboatlab/ui";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, list, parseValue } from "../omc/parse.ts";

/** A package's classes as omc lists them, qualified, the package itself left out. */
export async function classesIn(omc: OmcCalls, pkg: string): Promise<string[]> {
  return list(parseValue(await omc.call(`getClassNames(${pkg}, recursive=true)`))).map(atom).filter((n) => n && n !== pkg);
}

/** What Check all checks, and what it skips: a package or a partial class is no model to check (a package isn't
 *  counted as skipped: its classes are). */
export async function checkTargets(omc: OmcCalls, pkg: string): Promise<{ check: string[]; skipped: string[] }> {
  const check: string[] = [], skipped: string[] = [];
  for (const name of await classesIn(omc, pkg)) {
    if (atom(parseValue(await omc.call(`getClassRestriction(${name})`))) === "package") continue;
    (atom(parseValue(await omc.call(`isPartial(${name})`))) === "true" ? skipped : check).push(name);
  }
  return { check, skipped };
}

export type CheckResult = { name: string; ok: boolean; reply: string; equations: number; unknowns: number; messages: Message[] };

/** One class's check as Messages shows it: a pass as an info card with omc's counts, a failure as its messages. */
export function resultMessages(r: CheckResult): Message[] {
  if (r.ok) return [{ level: "info", text: `${r.name}: check completed successfully · ${r.equations} equations, ${r.unknowns} variables` }];
  return r.messages.length ? r.messages.map((m) => ({ ...m, text: `${r.name}: ${m.text}` })) : [{ level: "error", text: `${r.name}: ${r.reply || "omc couldn't check it"}` }];
}

/** Check all's summary line: how many pass of those checked, how many were skipped, how long it took. */
export function summary(results: CheckResult[], ms: number, skipped = 0): string {
  const skip = skipped ? ` · ${skipped} partial skipped` : "";
  if (!results.length) return `nothing to check: no class in it is a model${skip}`;
  return `${results.filter((r) => r.ok).length} of ${results.length} pass${skip} · ${(ms / 1000).toFixed(1)} s`;
}

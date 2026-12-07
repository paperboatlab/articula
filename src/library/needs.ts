// What a model needs (paperboat#259, P7, articula#204): its uses() annotation (the server's `uses` op, omc's getUses)
// asked of `paperboat package check` (the `package_check` op; the CLI holds the one version rule every app shares), and
// the kit's NeedsNotice rows, title and words from the answer. Pure: Needs.tsx holds the notice and runs the installs.
import { needMet, type NeedCheck, type NeedRow } from "@paperboatlab/ui/packages";

/** One library a model's uses() names: the version it asks for, and the one this session has loaded (`have`). */
export type Use = { name: string; version: string; have?: string };
/** A need, as `package check --needs` takes it. */
export type Need = { kind: string; name: string; range: string; have?: string };

/** The range a uses() version asks for: that version (the rule reads three numbers, so 3.2 is 3.2.0); a version that
 *  isn't numbers (trunk, default, none) asks for any. */
export function libRange(version: string): string {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?([-+].*)?$/.exec(version.trim());
  return m ? `${m[1]}.${m[2] ?? 0}.${m[3] ?? 0}${m[4] ?? ""}` : "";
}

/** A model's needs: each library at the version its uses() asks for, with what omc has loaded, which Paperboat may not
 *  know of (omc's own Modelica): the CLI takes it when it has no record of its own. */
export const moNeeds = (uses: Use[]): Need[] =>
  uses.map((u) => ({ kind: "modelica-library", name: u.name, range: libRange(u.version), ...(u.have ? { have: u.have } : {}) }));

/** The libraries that come with omc (the MSL and its parts). */
const MSL = new Set(["Modelica", "ModelicaServices", "Complex", "ModelicaReference"]);

/** The check's rows, each "Modelica library" under its name; a met one Paperboat has no record of is the one omc has
 *  loaded: the MSL "loaded (comes with omc)", another "loaded". */
export function needRows(checks: NeedCheck[]): NeedRow[] {
  return checks.map((c) => ({
    ...c, sub: "Modelica library",
    ...(c.state === "ok" && c.from === "" ? { detail: MSL.has(c.name) ? "loaded (comes with omc)" : "loaded" } : {}),
  }));
}

const unmet = (rows: NeedCheck[]) => rows.filter((r) => !needMet(r));

/** "PumpStation.mo uses 2 libraries you don't have.", or the one by name. */
export function needsTitle(file: string, rows: NeedCheck[]): string {
  const left = unmet(rows);
  return left.length === 1 ? `${file} uses ${left[0].name}, which you don't have.` : `${file} uses ${left.length} libraries you don't have.`;
}

/** What happens meanwhile (after "Read from its uses() annotation."): the model opens either way. */
export const needsText = (rows: NeedCheck[]) => `The model opens; it checks once ${unmet(rows).length === 1 ? "it is" : "they are"} loaded.`;

/** A refused install on its row, as the mockup words it: "can't be installed · <the resolver's reason> · nothing was
 *  changed". The reason is the CLI's first two lines, without its own "paperboat: ibpsa can't be installed:" lead-in;
 *  Details has all of it. Simplicial's words (simplicial#323). */
export function refusedWords(name: string, why: string): string {
  const lead = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} can't be installed:\\s*`);
  const lines = why.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 2).map((l) => l.replace(/^paperboat:\s*/, "").replace(lead, ""));
  return `can't be installed · ${lines.join("; ")} · nothing was changed`;
}

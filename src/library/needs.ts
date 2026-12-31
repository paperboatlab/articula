// What a model needs (paperboat#259, P7, articula#204): its uses() annotation (the server's `uses` op, omc's getUses)
// asked of `paperboat package check` (the `package_check` op; the CLI holds the one version rule every app shares), and
// the kit's NeedsNotice rows, title and words from the answer. Pure: Needs.tsx holds the notice and runs the installs.
import { needMet, needWhat, type NeedCheck, type NeedRow } from "@paperboatlab/ui/packages";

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
  uses.map((u) => ({
    kind: "modelica-library",
    name: u.name,
    range: libRange(u.version),
    ...(u.have ? { have: u.have } : {}),
  }));

/** A shared hub's guest's rows (paperboat#1254): the libraries uses() names that this session hasn't loaded. A guest may
 *  not ask the host's Paperboat; an older version is the host's to judge. */
export const guestRows = (uses: Use[]): NeedRow[] =>
  needRows(
    uses
      .filter((u) => u.have === undefined)
      // `install`: what the host would put in. The notice says the host has to, and draws no key for a guest
      .map((u) => ({
        kind: "modelica-library",
        name: u.name,
        range: libRange(u.version),
        state: "missing",
        have: null,
        from: null,
        install: { package: u.name, version: "", update: false },
      })),
  );

/** The libraries that come with omc (the MSL and its parts). */
export const MSL = new Set(["Modelica", "ModelicaServices", "Complex", "ModelicaReference"]);

/** The check's rows, each "Modelica library" under its name; a met one Paperboat has no record of is the one omc has
 *  loaded: the MSL "loaded (comes with omc)", another "loaded". */
export function needRows(checks: NeedCheck[]): NeedRow[] {
  return checks.map((c) => ({
    ...c,
    sub: "Modelica library",
    ...(c.state === "ok" && c.from === "" ? { detail: MSL.has(c.name) ? "loaded (comes with omc)" : "loaded" } : {}),
  }));
}

const unmet = (rows: NeedCheck[]) => rows.filter((r) => !needMet(r));

/** A library of the OpenModelica index, its versions newest first (the `packages` op's `index`). */
export type Indexed = { name: string; versions: string[] };
/** A row; `omc`: its install is the OpenModelica index's, as Model › Libraries… installs, not a Paperboat package. */
export type Row = NeedRow & { omc?: boolean };

/** A version's three numbers, a release's own "+…" left aside; null for a branch or a build of one to come. */
const numbers = (version: string) => {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\+.*)?$/.exec(version);
  return m ? [+m[1], +(m[2] ?? 0), +(m[3] ?? 0)] : null;
};
const newer = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The release of `versions` that a need for `range` gets: that one, else the newest of its major number that is no
 *  older; any range, the newest. */
export function versionFor(versions: string[], range: string): string | undefined {
  const releases = versions.filter((v) => numbers(v)).sort((a, b) => newer(numbers(b)!, numbers(a)!));
  if (!range) return releases[0];
  const want = numbers(range);
  if (!want) return undefined;
  return (
    releases.find((v) => newer(numbers(v)!, want) === 0) ??
    releases.find((v) => numbers(v)![0] === want[0] && newer(numbers(v)!, want) > 0)
  );
}

/** The rows that Paperboat offers nothing for, each with what the OpenModelica index has of it. Not what comes with omc:
 *  another version of it would change the library under every open model. */
export function fromIndex(rows: NeedRow[], index: Indexed[]): Row[] {
  return rows.map((r) => {
    if (needMet(r) || r.install || MSL.has(r.name)) return r;
    const version = versionFor(index.find((l) => l.name === r.name)?.versions ?? [], r.range);
    if (!version) return r;
    const install = { package: r.name, version, update: !!r.have };
    const has = `the OpenModelica index has ${version}`;
    return r.have
      ? { ...r, omc: true, install, detail: `you have ${r.have}: ${has}` }
      : { ...r, state: "missing", omc: true, install, detail: `isn't installed: ${has}` };
  });
}

/** "PumpStation.mo uses 2 libraries you don't have.", or the one by name: with its version where you have another. */
export function needsTitle(file: string, rows: NeedCheck[]): string {
  const left = unmet(rows);
  return left.length === 1
    ? `${file} uses ${left[0].have ? needWhat(left[0]) : left[0].name}, which you don't have.`
    : `${file} uses ${left.length} libraries you don't have.`;
}

/** What happens meanwhile (after "Read from its uses() annotation."): the model opens either way. */
export const needsText = (rows: NeedCheck[]) =>
  `The model opens; it checks once ${unmet(rows).length === 1 ? "it is" : "they are"} loaded.`;

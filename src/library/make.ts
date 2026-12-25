// Make a package from these… (paperboat#259, P7, articula#204): the models chosen in Files, made into a package with the
// kit's MakePackage over the server's ops (package_make, package_install_made, package_pack, open_packages). Articula's
// own part: which rows are files to make it from, its words, and its server's calls, which read what the models use. The
// name-taken warning is the dry run's `installed` (package_make); Add files… is `others`, the folder's .mo files
// (articula#225).
import type { MakeCalls, MakeDry } from "@paperboatlab/ui/packages";
import type { OmcCalls } from "../omc/omc.ts";

/** Files' chosen rows as files to make a package from: a class's .mo (a class inside a one-file package, its file),
 *  once each; a package row is none (choose its files). `isClass` says whether a path is a class's row. */
export function makeFiles(chosen: readonly string[], isClass: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const p of chosen) {
    const file = p.split("#")[0];
    if ((p.includes("#") || isClass(p)) && file.endsWith(".mo") && !out.includes(file)) out.push(file);
  }
  return out;
}

export const MAKE_LEAD = "From Articula: the models you selected. A single model is wrapped in a package.mo.";
export const MAKE_WHY = "choose models in Files first: Shift or Ctrl click";
/** Beside the licence: a Modelica library is a model's, CC-BY-4.0. */
export const makeLicenceHint = (kinds: string[]) =>
  kinds.length === 1 && kinds[0] === "modelica-library" ? "models: CC-BY-4.0; free, always" : undefined;

/** What it made that this session can load: each Modelica library by its module name (`loadModel(Mytools)`). */
export const madeLibraries = (addons: MakeDry["addons"]) =>
  addons.filter((a) => a.kind === "modelica-library").map((a) => a.name);

/** An install job (package_install, package_install_made) to its end: its latest line heard; a refusal throws its words.
 *  How many add-ons it put in, when the job says (a made package's install: its --json answer). */
export async function waitJob(
  omc: Pick<OmcCalls, "op">,
  job: number,
  onLine: (line: string) => void,
  what: string,
): Promise<number | undefined> {
  for (let said = ""; ; ) {
    const j = await omc.op<{ state: string; line: string; error: string; installed?: number }>(
      "package_install_state",
      { job },
    );
    if (j.line && j.line !== said) onLine((said = j.line));
    if (j.state === "done") return typeof j.installed === "number" ? j.installed : undefined;
    if (j.state === "failed") throw new Error(j.error || `${what} can't be installed`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** The kit's MakeCalls over the server's ops. `root`, the open folder or hub: Add files… offers its other .mo files
 *  (`hub_files`, paths in it; the kit dry-runs them and adds what something takes, unticked). None open, no Add files…. */
export function omcMake(omc: Pick<OmcCalls, "op">, root: string | undefined): MakeCalls {
  return {
    make: (body) => omc.op<MakeDry>("package_make", body),
    install: async (folder, onLine) => {
      const { job } = await omc.op<{ job: number }>("package_install_made", { folder });
      return waitJob(omc, job, onLine, folder.slice(folder.lastIndexOf("/") + 1)); // what it put in: the toast says it (QA E)
    },
    pack: async (folder, to) => (await omc.op<{ line: string }>("package_pack", { folder, to })).line,
    openPackages: () => omc.op("open_packages").then(() => {}),
    others: root
      ? async () =>
          (await omc.op<{ path: string; kind: string }[]>("hub_files", { root }))
            .filter((e) => e.kind === "file" && e.path.endsWith(".mo"))
            .map((e) => e.path)
      : undefined,
  };
}

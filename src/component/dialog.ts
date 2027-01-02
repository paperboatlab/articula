// The component dialog (OMEdit's parameter dialog): what Articula asks omc for a part's parameters as its class lays
// them out with Dialog(tab, group, enable). The rows and the language's words are the kit's (@paperboatlab/ui/modelica).
import {
  atom,
  type ClassDialog,
  dialogRows,
  elementNames,
  elementTree,
  type Inst,
  parseValue,
  rgb,
  unitsOf,
} from "@paperboatlab/ui/modelica";
import type { OmcCalls } from "../omc/omc.ts";

// the MSL doesn't change while a session lasts: one read a class (MultiBody's take a second or two); a class of the
// workspace (an Arm the user is writing) is read each time the dialog opens, so a parameter it gains shows
const instances = new Map<string, Promise<ClassDialog>>();

/** A class's rows, and the names of all its public elements (what the Modifiers field may name). */
export function classRows(omc: OmcCalls, cls: string): Promise<ClassDialog> {
  let got = instances.get(cls);
  if (!got) {
    got = omc.call(`getModelInstance(${cls})`).then(async (a) => {
      const inst = JSON.parse(atom(parseValue(a))) as Inst;
      const rows = dialogRows(inst);
      // a colour's default is a package constant (Types.Defaults.JointColor) omc leaves unevaluated: its value, for the swatch
      for (const r of rows) {
        const dot = r.dflt.lastIndexOf(".");
        if (r.kind !== "color" || r.value || !/^[A-Z][\w.]*\.\w+$/.test(r.dflt)) continue;
        const v = atom(
          parseValue(
            await omc.call(`getParameterValue(${r.dflt.slice(0, dot)}, "${r.dflt.slice(dot + 1)}")`).catch(() => '""'),
          ),
        );
        if (rgb(v)) r.value = v;
      }
      return { rows, names: elementNames(inst), tree: elementTree(inst), units: unitsOf(inst) };
    });
    if (cls.startsWith("Modelica.")) {
      got.catch(() => instances.delete(cls));
      instances.set(cls, got);
    }
  }
  return got;
}

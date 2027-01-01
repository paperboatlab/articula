// What Modelica lets a class of the user's take over from a library class (specification 7.1.3, 7.1.4, 12.9.7, 14.1):
// what Extend… writes, and where it isn't offered.
import type { OmcCalls } from "../omc/omc.ts";
import { atom, list, parseValue } from "@paperboatlab/ui/modelica";

/** A library class's kind, as omc says it ("block", "expandable connector", "type"…), and how a class of the same kind
 *  takes it over: by an `extends`, by a short class definition (`type X = Base`), or not at all (null). */
export type Derivation = { kind: string; by: "extends" | "short" | null };

/** The kinds that a class of the same kind may extend. */
const EXTENDED = new Set([
  "model",
  "block",
  "connector",
  "expandable connector",
  "record",
  "function",
  "pure function",
  "impure function",
  "class",
  "package",
]);

export async function derivation(omc: OmcCalls, cls: string): Promise<Derivation> {
  const ask = async (call: string, of = cls) => parseValue(await omc.call(`${call}(${of})`));
  const kind = atom(await ask("getClassRestriction"));
  // nothing is taken over from a replaceable class, nor from one inside a replaceable one (7.1.4, 6.3.1)
  const parts = cls.match(/'(?:\\.|[^'\\])*'|[^.']+/g) ?? [];
  for (let n = parts.length; n > 1; n--)
    if (atom(await ask("isReplaceable", parts.slice(0, n).join("."))) === "true") return { kind, by: null };
  // a type takes no `extends` here (an array or an enumeration would), and an operator record none at all
  if (kind === "type" || kind === "operator record") return { kind, by: "short" };
  if (!EXTENDED.has(kind)) return { kind, by: null };
  // an external object is a class that nothing extends or stands for; its constructor and destructor tell it
  if (kind === "class") {
    const inside = list(await ask("getClassNames")).map(atom);
    if (inside.includes("constructor") && inside.includes("destructor")) return { kind, by: null };
  }
  // connector RealInput = input Real is a type to Modelica: an `extends` of it isn't taken
  if (kind === "connector") {
    const own = (parts.at(-1) ?? cls).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\bconnector\\s+${own}\\s*=`).test(atom(await ask("list")))) return { kind, by: "short" };
  }
  return { kind, by: "extends" };
}

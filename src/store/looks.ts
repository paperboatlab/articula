// What a Modelica class looks like on the canvas: its imported icon and connector table, from
// the server's `icon` op, cached per class. Library classes never change under Studio; the store asks for one's own
// again once they may have.

import { type ConnectorDef, type Connectors, type IconDef, type IconPort } from "@paperboatlab/ui/canvas";
import type { PinoutPicture } from "@paperboatlab/ui/pinout";
import type { OmcCalls } from "../omc/omc.ts";
import type { ArtLayer } from "../model/types.ts";

/** `art`: the class's own Icon graphics, drawn whole by IconArt (articula#18); `icon` is their token version. `inner`: of
 *  a class whose part others look for by a name (MultiBody's World), that name. `named`: what a new part of a board is
 *  called ("uno"). */
type Look = {
  icon?: IconDef;
  art?: ArtLayer[];
  picture?: PinoutPicture;
  kinds?: Record<string, string[]>;
  connectors: Connectors;
  inner?: string;
  named?: string;
};
export type ClassLook = Look & { connector?: boolean };
export type IconCache = Map<string, Promise<Look & { connector: boolean }>>;

/** A class by its own name, for showing: a connector class is named in full everywhere else, a rotational and a
 *  translational flange being both `Flange_a`. */
export const short = (cls = "") => cls.slice(cls.lastIndexOf(".") + 1);

/** The built-in table of connector domains by short name, for a connector class the importer didn't describe. */
export const BUILTIN: Connectors = {
  Pin: { kind: "acausal", handle: "square", size: 8, weight: 1.2 },
  PositivePin: { kind: "acausal", handle: "square", alt: "filled", size: 8, weight: 1.2 },
  NegativePin: { kind: "acausal", handle: "square", size: 8, weight: 1.2 },
  Flange_a: { kind: "acausal", handle: "square", alt: "filled", size: 10, weight: 1.8 },
  Flange_b: { kind: "acausal", handle: "square", size: 10, weight: 1.8 },
  HeatPort_a: { kind: "acausal", handle: "diamond", alt: "filled", size: 8, weight: 1.2, dash: "dashed" },
  HeatPort_b: { kind: "acausal", handle: "diamond", size: 8, weight: 1.2, dash: "dashed" },
  FluidPort_a: { kind: "acausal", handle: "ring2", size: 12, weight: 2 },
  FluidPort_b: { kind: "acausal", handle: "ring2", size: 12, weight: 2 },
  RealInput: { kind: "input", handle: "triangle", size: 8, weight: 1.2 },
  IntegerInput: { kind: "input", handle: "triangle", size: 8, weight: 1.2 },
  BooleanInput: { kind: "input", handle: "triangle", size: 8, weight: 1.2 },
  RealOutput: { kind: "output", handle: "circle", alt: "filled", size: 8, weight: 1.2 },
  IntegerOutput: { kind: "output", handle: "circle", alt: "filled", size: 8, weight: 1.2 },
  BooleanOutput: { kind: "output", handle: "circle", alt: "filled", size: 8, weight: 1.2 },
};

/** An expandable connector (a bus), as the server's `icon` op describes the one of a part. */
const EXPANDABLE: ConnectorDef = { kind: "expandable", handle: "square", size: 8, weight: 1.2 };

/**
 * The look of class `cls` for an instance called `id`. A connector class (a top-level
 * `RealInput u`) is drawn as its own small plate with one port named after the instance.
 */
export async function classLook(
  omc: OmcCalls,
  cache: IconCache,
  cls: string,
  id: string,
  known?: string,
): Promise<ClassLook> {
  let entry = cache.get(cls);
  if (!entry) {
    entry = (async () => {
      const got = await omc.op<Partial<Look>>("icon", { class: cls }).catch(() => undefined);
      // `known`: the class's restriction when the caller has it already (getModelInstance says it)
      const restriction = known || (await omc.call(`getClassRestriction(${cls})`).catch(() => "")).replace(/"/g, "");
      // no answer, or a class omc doesn't know (yet): asked again the next time
      if (!got || !restriction) cache.delete(cls);
      const { icon, art, picture, kinds, connectors = {}, inner, named } = got ?? {};
      if (restriction === "expandable connector") connectors[cls] = EXPANDABLE;
      return { icon, art, picture, kinds, connectors, inner, named, connector: restriction.endsWith("connector") };
    })();
    cache.set(cls, entry);
  }
  const { icon, art, picture, kinds, connectors, inner, named, connector } = await entry;
  const merged: Connectors = { ...connectors };
  const name = short(cls);
  if (!merged[cls] && BUILTIN[name]) merged[cls] = BUILTIN[name];
  if (connector) {
    const kind = merged[cls]?.kind;
    const port: IconPort = { id, class: cls, side: kind === "output" ? "left" : "right", at: 50 };
    return { icon: { ...(icon ?? { g: [] }), ports: [port] }, art, connectors: merged, connector: true };
  }
  // A class without an Icon annotation is drawn as its name, so a part is never an empty plate.
  const drawn: IconDef | undefined =
    icon && icon.g.length === 0 ? { ...icon, g: [{ t: "text", x: 50, y: 50, s: name }] } : icon;
  return { icon: drawn, art, picture, kinds, connectors: merged, inner, named };
}

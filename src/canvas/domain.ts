// Domain colour coding, lightly after OpenModelica's: signals navy, electrical blue, rotational
// grey, translational green, thermal red, fluid cyan, magnetic orange. A part takes its colour from
// its class path; a causal port is a signal whatever the part.

import type { Connectors } from "@paperboatlab/ui/canvas";

const DOMAINS: [string, string][] = [
  ["Modelica.Blocks.", "signal"],
  ["Modelica.Electrical.", "electrical"],
  ["Modelica.Mechanics.Rotational.", "rotational"],
  ["Modelica.Mechanics.Translational.", "translational"],
  ["Modelica.Mechanics.MultiBody.", "multibody"],
  ["Modelica.Thermal.", "thermal"],
  ["Modelica.Fluid.", "fluid"],
  ["Modelica.Magnetic.", "magnetic"],
  ["Modelica.StateGraph.", "signal"],
  ["Modelica.Clocked.", "signal"],
];

/** The domain of a class by its path, or undefined for one that has none (a user's own class). */
export const domainOf = (cls: string): string | undefined => DOMAINS.find(([prefix]) => cls.startsWith(prefix))?.[1];

/** A CSS colour for a domain, or undefined to leave the default ink. */
export const domainColor = (domain: string | undefined) => (domain ? `var(--dom-${domain})` : undefined);

/** The connectors of the plate of a part of class `cls`. Where the class has no domain (a user's, a board's), each port
 *  is in its connector's, so that a net is of one ink from end to end; a connector's own colour stays. */
export const inked = (cls: string, connectors: Connectors): Connectors =>
  domainOf(cls)
    ? connectors
    : Object.fromEntries(Object.entries(connectors).map(([of, c]) => [of, { color: domainColor(domainOf(of)), ...c }]));

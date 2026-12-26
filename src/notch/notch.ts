import type { NotchPeek } from "@paperboatlab/ui";
import { isHeld, type Of, type OmcCalls } from "../omc/omc.ts";
import { atom, parseValue } from "../omc/parse.ts";
import { type ConnectorDef, type IconPort } from "@paperboatlab/ui/canvas";
import { classRows, enabled } from "../component/dialog.ts";
import { short } from "../store/looks.ts";
import { freeSpot } from "../store/plans.ts";
import type {
  ComponentInst,
  ExportMode,
  ExportProgress,
  ExportResult,
  Placement,
  StudioApi,
  StudioModel,
} from "../model/types.ts";

export type BalanceResult =
  | { kind: "balanced"; equations: number; unknowns: number; ratio: string; words: string }
  | { kind: "under"; equations: number; unknowns: number; diff: number; ratio: string; words: string }
  | { kind: "over"; equations: number; unknowns: number; diff: number; ratio: string; words: string }
  // `held`: no count to be wrong. omc wasn't asked, the folder's code not being allowed (shell/codeNotice.tsx), or the
  // class is none that is simulated (a connector)
  | { kind: "error"; equations: null; unknowns: null; ratio: string; words: string; held?: boolean };

const CHECK_RE = /(\d+)\s+equations?(?:\(s\))?\s+and\s+(\d+)\s+(?:variables?|unknowns?)(?:\(s\))?/i;
const PASSED_RE = /completed successfully/i;

const UNCHECKED: BalanceResult = {
  kind: "error",
  equations: null,
  unknowns: null,
  ratio: "– / –",
  words: "not checked",
  held: true,
};

/** `component`: the counts differ as the class is a part of a model (isPart), which is how it is when checkModel passes. */
export function parseBalance(reply: string | Error, component = false): BalanceResult {
  if (reply instanceof Error) {
    if (isHeld(reply)) return UNCHECKED;
    return {
      kind: "error",
      equations: null,
      unknowns: null,
      ratio: "– / –",
      words: reply.message || "omc checkModel failed",
    };
  }
  const text = String(reply ?? "")
    .trim()
    .replace(/^"(.*)"$/s, "$1")
    .trim();
  const match = CHECK_RE.exec(text);
  if (!match) {
    return {
      kind: "error",
      equations: null,
      unknowns: null,
      ratio: "– / –",
      words: text || "omc checkModel returned no equation count",
    };
  }
  const equations = Number(match[1]);
  const unknowns = Number(match[2]);
  const ratio = `${equations} / ${unknowns}`;
  if (equations === unknowns) {
    return {
      kind: "balanced",
      equations,
      unknowns,
      ratio,
      words: `balanced · ${equations} / ${unknowns} equations / unknowns`,
    };
  }
  // omc passes a class with too few equations (#144) and one with too many, whose simulation it then refuses: the counts
  // decide. A fixed state's equation isn't in them.
  if (component && PASSED_RE.test(text)) {
    return {
      kind: "balanced",
      equations,
      unknowns,
      ratio,
      words: `balanced · ${equations} / ${unknowns} equations / unknowns · checkModel passed`,
    };
  }
  if (equations < unknowns) {
    const diff = unknowns - equations;
    return {
      kind: "under",
      equations,
      unknowns,
      diff,
      ratio,
      words: `under-determined by ${diff} · ${equations} / ${unknowns} (${diff} fewer equation${diff === 1 ? "" : "s"} than unknowns)`,
    };
  }
  const diff = equations - unknowns;
  return {
    kind: "over",
    equations,
    unknowns,
    diff,
    ratio,
    words: `unbalanced · ${equations} / ${unknowns} (${diff} more equation${diff === 1 ? "" : "s"} than unknowns)`,
  };
}

/** What the canvas can't show as written, in the dock's words; null when nothing is missing. */
/** What the diagram draws as declared, for the notch's ⋯: a protected part is hidden (Text shows it), and so is a part
 *  of a class this one extends; an array is drawn as a stack and a conditional with its condition, so they are named,
 *  not counted as missing. */
export function undrawnNote(
  model: Pick<StudioModel, "undrawn" | "components">,
): { label: string; title: string } | null {
  const declared = model.components.flatMap((c) => [
    ...(c.dims ? [`${c.name}[${c.dims.join(", ")}] an array of ${c.dims.join(" × ")}`] : []),
    ...(c.condition ? [`${c.name} if ${c.condition.text}`] : []),
  ]);
  const hidden = model.undrawn?.hidden ?? 0;
  const inherited = model.undrawn?.inherited ?? 0;
  const parts = (n: number, kind: string) => `${n} ${kind} part${n === 1 ? " is" : "s are"}`;
  if (hidden || inherited) {
    return {
      label: `${hidden + inherited} not drawn as declared`,
      title: [
        ...(hidden ? [`${parts(hidden, "protected")} hidden. Edit the .mo in Text to see the declaration.`] : []),
        ...(inherited ? [`${parts(inherited, "inherited")} not drawn: open the class this one extends.`] : []),
        ...declared,
      ].join(" · "),
    };
  }
  return declared.length ? { label: "all drawn as declared", title: declared.join(" · ") } : null;
}

/** omc's error, in the words the footer shows: the common ones say what to do. */
export function explainOmcError(why: string): string {
  const wire = /connectors in connect\(([^,]+),\s*([^)]+)\) are not type compatible/.exec(why);
  const local = (path: string) => path.replace(/^m\./, ""); // Simulate's harness holds the model as m
  if (wire)
    return `${local(wire[1])} and ${local(wire[2])} can't be wired: they are different kinds of port (say a pin and a signal). Delete that wire; to read a pin as a signal, put a sensor such as VoltageSensor in between.`;
  return why;
}

/** omc's first error in `said` (getErrorString). Its look for its package index, which fails without a network, is
 *  none: omc does that as it loads a library, whatever it was asked (the server's index_lookup). */
export const firstError = (said: string): string | undefined =>
  [...said.matchAll(/Error: ([^\n"]*)/g)]
    .map((m) => m[1])
    .find((why) => !/^(Failed to download package index |Curl error for URL \S+\/index\.json: )/.test(why));

/** What a Check said (articula#145): its first error, or else the balance in its reply. */
export function checkedBalance(check: { reply: string; messages: { level: string; text: string }[] }): BalanceResult {
  const error = check.messages.find((m) => m.level === "error");
  return error ? parseBalance(new Error(explainOmcError(error.text))) : parseBalance(check.reply);
}

type Elems = {
  name?: string;
  restriction?: string;
  elements?: {
    $kind?: string;
    type?: unknown;
    baseClass?: unknown;
    prefixes?: { public?: boolean; outer?: boolean };
  }[];
};

/** Whether `cls` has a public connector of an overdetermined type, inherited ones too: one holding a record or type
 *  that declares equalityConstraint (MultiBody's Orientation in a Frame). omc leaves those out of its count and passes
 *  the class; an ordinary connector (a Pin, a RealInput) excuses nothing (#144). */
export async function overdetermined(omc: Pick<StudioApi["omc"], "call">, cls: string): Promise<boolean> {
  // the record and type classes inside each public connector, by name (omc's instance nests them)
  const inside = new Set<string>();
  const types = (t: Elems, depth: number) => {
    for (const e of t.elements ?? []) {
      const sub = (e.$kind === "extends" ? e.baseClass : e.type) as Elems | string | undefined;
      if (typeof sub !== "object" || !sub) continue;
      if (e.$kind === "component" && sub.name && /record|type/.test(sub.restriction ?? "")) inside.add(sub.name);
      if (depth < 4) types(sub, depth + 1);
    }
  };
  const connectors = (i: Elems) => {
    for (const e of i.elements ?? []) {
      if (e.$kind === "extends" && typeof e.baseClass === "object") connectors(e.baseClass as Elems);
      else if (
        e.$kind === "component" &&
        e.prefixes?.public !== false &&
        typeof e.type === "object" &&
        /connector/.test((e.type as Elems).restriction ?? "")
      )
        types(e.type as Elems, 0);
    }
  };
  try {
    connectors(JSON.parse(atom(parseValue(await omc.call(`getModelInstance(${cls})`)))) as Elems);
    for (const name of inside)
      if (/(^|[{,\s])equalityConstraint([},\s]|$)/.test(await omc.call(`getClassNames(${name})`).catch(() => "{}")))
        return true;
  } catch {
    // an instance omc can't give: no excuse
  }
  return false;
}

/** Whether `cls` takes something of its own from the model around it, inherited too: an `outer` element, as a composite
 *  step of StateGraph has. omc counts equations for it and none of its variables. */
async function takesOuter(omc: Pick<StudioApi["omc"], "call">, cls: string): Promise<boolean> {
  const outer = (i: Elems): boolean =>
    !!i.elements?.some((e) =>
      e.$kind === "extends" ? typeof e.baseClass === "object" && outer(e.baseClass as Elems) : e.prefixes?.outer,
    );
  try {
    return outer(JSON.parse(atom(parseValue(await omc.call(`getModelInstance(${cls})`)))) as Elems);
  } catch {
    return false;
  }
}

/** Whether these counts differ because `cls` is a part of a model: with fewer equations, its frames bring the rest
 *  (Revolute); with more, some are of what it takes from around it. */
export const isPart = (
  omc: Pick<StudioApi["omc"], "call">,
  cls: string,
  { equations, unknowns }: { equations: number; unknowns: number },
): Promise<boolean> | boolean =>
  equations < unknowns ? overdetermined(omc, cls) : equations > unknowns && takesOuter(omc, cls);

/** The kinds of class that are simulated, so equations and unknowns balance in them. */
export const SIMULATED = new Set(["model", "block", "class"]);

/** checkModel's reply as the balance. What the class is, a part or a connector or record, is asked only where the counts
 *  differ. */
export async function balanceOf(
  reply: string,
  omc: Pick<StudioApi["omc"], "call">,
  cls: string,
): Promise<BalanceResult> {
  const res = parseBalance(reply);
  if ((res.kind !== "under" && res.kind !== "over") || !PASSED_RE.test(reply)) return res;
  const kind = (await omc.call(`getClassRestriction(${cls})`).catch(() => "")).replace(/"/g, "");
  if (kind && !SIMULATED.has(kind)) return UNCHECKED;
  return (await isPart(omc, cls, res)) ? parseBalance(reply, true) : res;
}

export async function checkModelBalance(api: {
  omc: Pick<StudioApi["omc"], "call">;
  model: { name: string };
  onFile?: StudioApi["onFile"];
}): Promise<BalanceResult> {
  try {
    await api.omc.call("getErrorString()").catch(() => ""); // drop what other calls left, so the error read below is checkModel's
    const check = (of?: Of) => api.omc.call(`checkModel(${api.model.name})`, of);
    const reply = await (api.onFile ? api.onFile(check, true) : check());
    const res = await balanceOf(reply, api.omc, api.model.name);
    if (res.kind !== "error") return res;
    // an empty reply means omc refused the model: its first error says why
    const why = firstError(await api.omc.call("getErrorString()").catch(() => ""));
    if (why) return { ...res, words: explainOmcError(why) };
    // or that it has the class no more, its file moved or deleted: then there is nothing to count
    const kind = await api.omc.call(`getClassRestriction(${api.model.name})`).catch(() => undefined);
    return kind?.replace(/"/g, "").trim() === "" ? { ...res, words: "not checked", held: true } : res;
  } catch (err) {
    return parseBalance(err instanceof Error ? err : new Error(String(err)));
  }
}

export type DanglingDomain = "electrical" | "translational" | "rotational" | "other";

export type DanglingFix = {
  className:
    | "Modelica.Electrical.Analog.Basic.Ground"
    | "Modelica.Mechanics.Translational.Components.Fixed"
    | "Modelica.Mechanics.Rotational.Components.Fixed";
  shortName: "Ground" | "Fixed";
  buttonLabel: "Fix: Ground" | "Fix: Fixed";
  prefix: "G" | "fixed";
  port: "p" | "flange";
};

export type DanglingPort = {
  portPath: string;
  component: string;
  port: string;
  portClass: string;
  side: IconPort["side"];
  domain: DanglingDomain;
  label: string;
  fix: DanglingFix | null;
};

export function detectDomainAndFix(
  comp: ComponentInst,
  port: IconPort,
  connDef: ConnectorDef | undefined,
): { domain: DanglingDomain; fix: DanglingFix | null } {
  const isElectrical =
    /(^|\.)(Positive|Negative)?Pin$/i.test(port.class) ||
    comp.class.startsWith("Modelica.Electrical.") ||
    Boolean(connDef?.flow?.some((f) => f.unit === "A" || f.id === "i"));

  if (isElectrical) {
    return {
      domain: "electrical",
      fix: {
        className: "Modelica.Electrical.Analog.Basic.Ground",
        shortName: "Ground",
        buttonLabel: "Fix: Ground",
        prefix: "G",
        port: "p",
      },
    };
  }

  const isTranslational =
    comp.class.includes("Translational") ||
    port.class.includes("Translational") ||
    (/^Flange(_[ab])?$/i.test(short(port.class)) &&
      Boolean(
        connDef?.flow?.some((f) => f.unit === "N" || f.id === "f") ||
          connDef?.potential?.some((p) => p.unit === "m" || p.id === "s"),
      ));

  if (isTranslational) {
    return {
      domain: "translational",
      fix: {
        className: "Modelica.Mechanics.Translational.Components.Fixed",
        shortName: "Fixed",
        buttonLabel: "Fix: Fixed",
        prefix: "fixed",
        port: "flange",
      },
    };
  }

  // a 1D flange has one flow; a MultiBody frame (force and torque) is none of these, and Fixed would clamp it (#147)
  const oneFlow = connDef?.flow?.length === 1;
  const isRotational =
    comp.class.includes("Rotational") ||
    port.class.includes("Rotational") ||
    /^Flange(_[ab])?$/i.test(short(port.class)) ||
    Boolean(
      (oneFlow && connDef?.flow?.some((f) => f.unit === "N.m" || f.id === "tau")) ||
        (oneFlow && connDef?.potential?.some((p) => p.unit === "rad" || p.id === "phi")),
    );

  if (isRotational) {
    return {
      domain: "rotational",
      fix: {
        className: "Modelica.Mechanics.Rotational.Components.Fixed",
        shortName: "Fixed",
        buttonLabel: "Fix: Fixed",
        prefix: "fixed",
        port: "flange",
      },
    };
  }

  return { domain: "other", fix: null };
}

/** A parameter with no value, as `part.parameter`, and what omc takes for it ("" if that isn't one value). */
export type Need = { name: string; counts: string };

/** The parameters of the model's parts that have no value anywhere (the dialog's "required": no binding in the class, none
 *  set on the part). checkModel balances such a model, omc taking the parameter's `start` with a warning, so the
 *  balance alone calls it ready (#253). A part off by its `if`, or a row its `enable` turns off, is left out. */
export async function requiredParams(
  omc: OmcCalls,
  components: Pick<ComponentInst, "name" | "class" | "params" | "condition">[],
): Promise<Need[]> {
  const out: Need[] = [];
  for (const c of components) {
    if (c.condition?.on === false) continue;
    const dialog = await classRows(omc, c.class).catch(() => null);
    if (!dialog) continue;
    const set = (name: string) => (c.params[name] ?? "").trim();
    for (const r of dialog.rows)
      if (r.kind !== "start" && !r.dflt && !set(r.name) && enabled(r, dialog.rows, set))
        out.push({ name: `${c.name}.${r.name}`, counts: set(`${r.name}.start`) || (r.start ?? "") });
  }
  return out;
}

/** "No value set: R1.R counts as 1, C1.v0 as 0", for the balance's tip; "" with none. */
export function countedWords(needs: Need[]): string {
  if (!needs.length) return "";
  const each = needs.map((n, i) => (n.counts ? `${n.name}${i ? "" : " counts"} as ${n.counts}` : n.name));
  return `No value set: ${each.join(", ")}`;
}

/** "R1.R needs a value", or how many do; "" with none. */
export const needsWords = (needs: string[]): string =>
  needs.length > 1 ? `${needs.length} parameters need a value` : needs.length ? `${needs[0]} needs a value` : "";

/** The notch's error count. An unconnected flow port is legal (its flow is zero): while checkModel balances the
 *  model it is a hint, as in OMEdit, and counts in no error (#147). */
export function notchErrors(dangling: number, balanced: boolean): number {
  return balanced ? 0 : dangling + 1;
}

function truthyModifier(val: string | undefined): boolean {
  return val !== undefined && val !== "" && val !== "false" && val !== "0";
}

export function findDanglingFlowPorts(model: StudioModel): DanglingPort[] {
  const connected = new Set<string>();
  for (const conn of model.connections) {
    connected.add(conn.a);
    connected.add(conn.b);
    // an array's element (`R[1].p`) or an array port's (`sum.u[2]`) wires the plate's port (`R.p`, `sum.u`)
    connected.add(conn.a.replace(/\[[^\]]*\]/g, ""));
    connected.add(conn.b.replace(/\[[^\]]*\]/g, ""));
  }

  const out: DanglingPort[] = [];
  for (const comp of model.components) {
    for (const port of comp.ports) {
      if (port.if !== undefined && !truthyModifier(comp.params[port.if])) continue;
      const connDef = model.connectors[port.class];
      if (!connDef || !Array.isArray(connDef.flow) || connDef.flow.length === 0) continue;
      const portPath = `${comp.name}.${port.id}`;
      if (connected.has(portPath)) continue;
      const { domain, fix } = detectDomainAndFix(comp, port, connDef);
      out.push({
        portPath,
        component: comp.name,
        port: port.id,
        portClass: port.class,
        side: port.side,
        domain,
        label: `${portPath} unconnected`,
        fix,
      });
    }
  }
  return out;
}

const snap20 = (n: number) => Math.round(n / 20) * 20;

export function nextFixComponentName(model: StudioModel, prefix: string): string {
  const used = new Set(model.components.map((c) => c.name));
  let idx = 1;
  while (used.has(`${prefix}${idx}`)) idx++;
  return `${prefix}${idx}`;
}

/** Where the part a fix adds goes: clear of its neighbour, out from the port's side, with room for the wire. `below`:
 *  its own port is on top (Ground), so beside a part it goes a little lower. */
export function placementNearPort(comp: ComponentInst | undefined, side: IconPort["side"], below = false): Placement {
  const baseX = comp?.placement.x ?? 100;
  const baseY = comp?.placement.y ?? 100;
  const [dx, dy] = {
    left: [-120, below ? 80 : 0],
    right: [120, below ? 80 : 0],
    top: [0, -120],
    bottom: [0, 120],
  }[side];
  return { x: snap20(baseX + dx), y: snap20(baseY + dy), rotation: 0 };
}

export async function fixDanglingPort(api: StudioApi, item: DanglingPort): Promise<string | null> {
  if (!item.fix) return "no automatic fix for this domain";
  const comp = api.model.components.find((c) => c.name === item.component);
  const newName = nextFixComponentName(api.model, item.fix.prefix);
  const at = freeSpot(api.model, placementNearPort(comp, item.side, item.fix.port === "p"));
  // one edit: the api's connect checks ports against the model before the part was added, and finds none (articula#100)
  try {
    await api.addComponent(item.fix.className, newName, at, [[item.portPath, `${newName}.${item.fix.port}`]]);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export type ExportOutcome =
  | { ok: true; result: ExportResult; line: string }
  | { ok: false; result?: ExportResult; line: string };

export function serveLine(mode: ExportMode, r: ExportResult, port?: number): string {
  if (mode === "stop") return `stopped station on port ${port}`;
  if (r.state === "running") return `${r.name ?? "station"} running on port ${r.port}`;
  if (r.state === "exited") return `station on port ${r.port} exited:\n${r.tail ?? r.log ?? ""}`;
  return `building ${r.name ?? "station"} for port ${r.port}… (a first build compiles it: a minute or so)`;
}

export async function runStationExport(
  api: StudioApi,
  mode: ExportMode,
  onProgress: (p: ExportProgress) => void,
  port?: number,
  offset?: number,
): Promise<ExportOutcome> {
  try {
    const result = await api.exportStation(mode, onProgress, port, offset);
    const line = serveLine(mode, result, port);
    return result.state === "exited" ? { ok: false, result, line } : { ok: true, result, line };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, line: explainOmcError(msg) || "export failed" };
  }
}

/** Simplicial on a started station (morph mode, paperboat-ui#116): a morph leaves this page, so what is typed is
 *  saved first, and a save that fails stops it there (the window stays, the error goes to the log); a new window
 *  leaves nothing behind. `open` fetches Simplicial's address and opens it. */
export async function openAfterSave(
  mode: "morph" | "window",
  save: (() => Promise<void>) | undefined,
  open: () => Promise<void>,
) {
  if (mode === "morph") await save?.();
  await open();
}

/** The Text view's text doesn't parse, in the key at rest, and in the open row where its longer words have no room. */
export const UNPARSED = "text doesn't parse";

/** The run notch's key visual at rest (articula#100; the kit's NotchPeek), the busiest state first: a run, an export, a station's build, a check, errors. */
export function peekOf(s: {
  /** Seconds since the simulation started, while it runs. */
  simulating?: number | null;
  /** Whose run of a shared hub that is, when this window watches it: their disc leads the key. */
  owner?: NotchPeek["owner"];
  /** An export's fraction, 0 to 1, while it runs. */
  exporting?: number | null;
  /** A started station still building: its seconds, if paperboat says. */
  building?: { elapsed?: number } | null;
  checking?: boolean;
  errors: number;
  /** The text has edits the last check didn't see (articula#145): its ✓ no longer holds. */
  unchecked?: boolean;
  /** Parameters changed since the last run (articula#109): Re-simulate would run them. */
  changed?: number;
  /** The last run stopped (articula#124): "Stopped at 0.6 s". */
  stopped?: string;
  /** The Text view's text doesn't parse (gap 09): Simulate waits for it. */
  unparsed?: boolean;
  /** Parameters with no value (articula#253): the balance counts only equations and unknowns. */
  needs?: string[];
}): NotchPeek {
  if (s.simulating != null)
    return { spin: true, text: s.simulating.toFixed(1), unit: "s", ...(s.owner ? { owner: s.owner } : {}) };
  if (s.exporting != null)
    return { icon: "package", progress: s.exporting, text: String(Math.round(s.exporting * 100)), unit: "%" };
  if (s.building)
    return s.building.elapsed !== undefined
      ? { spin: true, text: String(Math.floor(s.building.elapsed)), unit: "s" }
      : { spin: true, text: "building" };
  if (s.checking) return { spin: true, text: "checking" };
  if (s.unparsed) return { icon: "warning", tone: "danger", text: UNPARSED };
  if (s.errors) return { icon: "warning", tone: "danger", text: `${s.errors} ${s.errors === 1 ? "error" : "errors"}` };
  if (s.needs?.length)
    return {
      icon: "warning",
      tone: "danger",
      text: needsWords(s.needs),
    };
  if (s.unchecked) return { icon: "edit", text: "not checked" };
  if (s.stopped && !s.changed) return { icon: "warning", tone: "danger", text: s.stopped };
  if (s.changed) return { icon: "debug-restart", text: `Re-simulate · ${s.changed} changed` };
  return { icon: "check", text: "balanced" };
}

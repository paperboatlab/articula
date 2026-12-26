// What Export station asks beside where it goes: which of the model's parameters Simplicial may set, and where its
// block's pins are. Both are the model's own (a parameter is public or protected; a pin's side and place are in its icon)
// and are written into it as the station is exported, so Cancel changes nothing.
import { SettingsSection, valueText } from "@paperboatlab/ui";
import type { IconPort } from "@paperboatlab/ui/canvas";
import type { KeyboardEvent, PointerEvent as ReactPointer } from "react";
import { pinsOf, snapTo5, syncPortsWithEntries } from "../icon/look.ts";
import type { ModelVar, StudioApi, StudioModel } from "../model/types.ts";
import { belongsTo } from "../simulate/SetupRows.tsx";

type Place = Pick<IconPort, "side" | "at">;
/** What was answered and isn't in the model yet. */
export type Asked = { passed: Record<string, boolean>; pins: Record<string, Place> };
export const NOTHING_ASKED: Asked = { passed: {}, pins: {} };

/** Why an inherited pin stays where it is. */
const INHERITED = "an inherited pin: the class that declares it places it";

/** A parameter from a class the model extends that its station has as a property. */
const passedOn = (v: ModelVar) => !!v.inherited && v.variability === "parameter" && v.visibility === "public";

/** The parameters that can be a setting: the model's own, and the public ones it has from the classes it extends,
 *  which are changed there. */
export function settable(model: StudioModel) {
  const params = new Map(model.params.map((p) => [p.id, p]));
  const vars: Pick<ModelVar, "name" | "value" | "inherited" | "variability" | "visibility">[] =
    model.vars ?? model.params.map((p) => ({ name: p.id, variability: "parameter", visibility: "public" }));
  return vars.flatMap((v) => {
    const param = params.get(v.name);
    if (v.inherited ? !passedOn(v as ModelVar) : !param) return [];
    return [
      {
        name: v.name,
        value: param ? param.default : v.value,
        unit: param?.type === "number" ? param.unit : undefined,
        on: v.inherited ? true : !param!.private,
        from: v.inherited, // a class it extends declares it
      },
    ];
  });
}

/** The model with what's drawn in Icon and not saved yet: what a save writes (articula#419). */
const drawnIn = (api: Pick<StudioApi, "model" | "iconDraft">): StudioModel =>
  api.iconDraft ? { ...api.model, icon: api.iconDraft } : api.model;

function portsOf(model: StudioModel): IconPort[] {
  const pins = pinsOf(model);
  const ids = new Set(pins.map((e) => e.name));
  return (syncPortsWithEntries(model.icon, pins).ports ?? []).filter((p) => ids.has(p.id));
}

/** A pin moved by an arrow key: along its edge and round the corners, or across to the edge facing it. */
export function nudged({ side, at }: Place, key: string): Place | null {
  const upright = side === "left" || side === "right";
  const step = upright ? { ArrowUp: -5, ArrowDown: 5 }[key] : { ArrowLeft: -5, ArrowRight: 5 }[key];
  if (step !== undefined) {
    const to = at + step;
    if (to >= 0 && to <= 100) return { side, at: to };
    // past the end of its edge: onto the next one, a step from the corner
    const next: IconPort["side"] = upright ? (to < 0 ? "top" : "bottom") : to < 0 ? "left" : "right";
    return { side: next, at: side === "left" || side === "top" ? 5 : 95 };
  }
  const across = upright
    ? ({ ArrowLeft: "left", ArrowRight: "right" } as const)[key as "ArrowLeft"]
    : ({ ArrowUp: "top", ArrowDown: "bottom" } as const)[key as "ArrowUp"];
  return across && across !== side ? { side: across, at } : null;
}

/** The edge nearest a point of the plate (0 to 100 each way), and the place along it. */
function edgeAt(x: number, y: number): Place {
  const near = Math.min(x, 100 - x, y, 100 - y);
  const side = near === x ? "left" : near === 100 - x ? "right" : near === y ? "top" : "bottom";
  return { side, at: snapTo5(side === "left" || side === "right" ? y : x) };
}

function Plate({
  name,
  ports,
  fixed,
  onMove,
}: {
  name: string;
  ports: IconPort[];
  /** Why a pin doesn't move; none where it does. */
  fixed: (id: string) => string | undefined;
  onMove: (id: string, to: Place) => void;
}) {
  const most = (side: IconPort["side"]) => ports.filter((p) => p.side === side).length;
  const drag = (id: string) => (e: ReactPointer<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    const on = (v: number) => Math.max(0, Math.min(100, v * 100));
    onMove(id, edgeAt(on((e.clientX - r.left) / r.width), on((e.clientY - r.top) / r.height)));
  };
  return (
    <div className="station-plate-bay">
      <div className="station-plate" style={{ height: Math.max(128, 22 * Math.max(most("left"), most("right")) + 24) }}>
        <b>{name}</b>
        {ports.map((p) => {
          const why = fixed(p.id);
          return (
            <button
              type="button"
              key={p.id}
              className={`station-pin ${p.side}`}
              style={p.side === "left" || p.side === "right" ? { top: `${p.at}%` } : { left: `${p.at}%` }}
              aria-label={`${p.id}: ${p.side} side at ${p.at / 100}`}
              aria-disabled={!!why || undefined}
              title={why ?? `${p.id}: drag it along the edge, or move it with the arrow keys`}
              onPointerDown={(e) => {
                if (why || e.button !== 0) return;
                e.preventDefault();
                e.currentTarget.focus();
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={drag(p.id)}
              onKeyDown={(e: KeyboardEvent) => {
                if (!e.key.startsWith("Arrow")) return;
                e.preventDefault();
                const to = why ? null : nudged(p, e.key);
                if (to) onMove(p.id, to);
              }}
            >
              <i />
              <span>{p.id}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function StationAsks({
  api,
  asked,
  onAsk,
}: {
  api: Pick<StudioApi, "model" | "iconDraft" | "readOnly">;
  asked: Asked;
  onAsk: (next: Asked) => void;
}) {
  const ro = api.readOnly; // an example: both show, neither changes
  const model = drawnIn(api);
  const rows = settable(model);
  const ports = portsOf(model).map((p) => ({ ...p, ...asked.pins[p.id] }));
  const own = new Set(api.model.entries.map((e) => e.name));
  const inherited = ports.filter((p) => !own.has(p.id)).map((p) => p.id);
  return (
    <div className="station-asks">
      <SettingsSection title="Settings in Simplicial">
        {rows.length === 0 && <p className="settings-note">No parameters.</p>}
        {rows.map((r) => (
          <label
            key={r.name}
            className="station-set"
            title={ro ?? (r.from ? `It comes from ${r.from}: change it there` : undefined)}
          >
            <input
              type="checkbox"
              aria-label={r.name}
              checked={asked.passed[r.name] ?? r.on}
              disabled={!!ro || !!r.from}
              onChange={(e) => onAsk({ ...asked, passed: { ...asked.passed, [r.name]: e.target.checked } })}
            />
            <b>{r.name}</b>
            <small>{belongsTo(model, r.name).join(", ")}</small>
            <span>
              {valueText(r.value)}
              {r.unit && ` ${r.unit}`}
            </span>
          </label>
        ))}
      </SettingsSection>
      <SettingsSection title="Block">
        {ports.length === 0 ? (
          <p className="settings-note">No pins: the model has no input or output.</p>
        ) : (
          <Plate
            name={model.name.split(".").pop() ?? model.name}
            ports={ports}
            fixed={(id) => ro ?? (own.has(id) ? undefined : INHERITED)}
            onMove={(id, to) => onAsk({ ...asked, pins: { ...asked.pins, [id]: to } })}
          />
        )}
        {inherited.length > 0 && (
          <p className="settings-note">
            {inherited.join(", ")}:{" "}
            {inherited.length > 1 ? "inherited pins, placed by the classes that declare them" : INHERITED}
          </p>
        )}
      </SettingsSection>
    </div>
  );
}

/** Writes what was answered into the model, where it doesn't say so already. */
export async function writeAsked(api: StudioApi, asked: Asked): Promise<void> {
  for (const r of settable(api.model)) {
    const on = asked.passed[r.name];
    if (!r.from && on !== undefined && on !== r.on) await api.setPrivate(r.name, !on);
  }
  const model = drawnIn(api);
  const ports = portsOf(model);
  const moved = ports.map((p) => ({ ...p, ...asked.pins[p.id] }));
  if (moved.some((p, i) => p.side !== ports[i]!.side || p.at !== ports[i]!.at))
    await api.setIcon({ ...(model.icon ?? { w: 1, h: 1, g: [] }), ports: moved });
}

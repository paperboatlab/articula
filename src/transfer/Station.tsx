// What Export station asks beside where it goes: which of the model's parameters Simplicial may set, and where its
// block's pins are. Both are the model's own (a parameter is public or protected; a pin's side and place are in its
// icon), and each is written into it as it is set: an edit like any other, with Ctrl Z.
import { SettingsSection, valueText } from "@paperboatlab/ui";
import type { IconPort } from "@paperboatlab/ui/canvas";
import { type KeyboardEvent, type PointerEvent as ReactPointer, useEffect, useRef, useState } from "react";
import { pinsOf, snapTo5, syncPortsWithEntries } from "../icon/look.ts";
import { hasBoard, type ModelVar, type StudioApi, type StudioModel } from "../model/types.ts";
import { belongsTo } from "../simulate/SetupRows.tsx";
import type { HeldInputs } from "../store/index.tsx";

type Place = Pick<IconPort, "side" | "at">;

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
  onDrag,
  onPut,
}: {
  name: string;
  ports: IconPort[];
  /** Why a pin doesn't move; none where it does. */
  fixed: (id: string) => string | undefined;
  /** Where a pin is dragged to, shown; and where it is let go, or a key moves it to, written. */
  onDrag: (id: string, to: Place) => void;
  onPut: (id: string, to: Place) => void;
}) {
  const reached = useRef<Place>(undefined); // by the drag that goes: the page may not have drawn it yet when it ends
  const most = (side: IconPort["side"]) => ports.filter((p) => p.side === side).length;
  const drag = (id: string) => (e: ReactPointer<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = e.currentTarget.parentElement!.getBoundingClientRect();
    const on = (v: number) => Math.max(0, Math.min(100, v * 100));
    reached.current = edgeAt(on((e.clientX - r.left) / r.width), on((e.clientY - r.top) / r.height));
    onDrag(id, reached.current);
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
              onLostPointerCapture={() => {
                if (reached.current) onPut(p.id, reached.current); // let go, or the pointer was taken away
                reached.current = undefined;
              }}
              onKeyDown={(e: KeyboardEvent) => {
                if (!e.key.startsWith("Arrow")) return;
                e.preventDefault();
                const to = why ? null : nudged(p, e.key);
                if (to) onPut(p.id, to);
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

/** `of` without the keys that still hold what `written` says: what was set since stays. */
function settled<T>(of: Record<string, T>, written: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(of).filter(([k, v]) => written[k] !== v));
}

/** What the server says of a board's pins, as Export makes them ports of the station. */
function useBoardPins(api: Pick<StudioApi, "model" | "onFile" | "omc">) {
  const board = hasBoard(api.model);
  const [said, setSaid] = useState<HeldInputs>();
  useEffect(() => {
    if (!board) return;
    let gone = false;
    void api
      .onFile((of) => api.omc.op<HeldInputs>("inputs", of), true)
      .then(
        (pins) => !gone && setSaid(pins),
        (e: Error) => !gone && setSaid({ inputs: {}, refused: e.message }),
      );
    return () => {
      gone = true;
    };
  }, [board, api.model]);
  return { board, said };
}

export function StationAsks({
  api,
}: {
  api: Pick<StudioApi, "model" | "iconDraft" | "readOnly" | "setPrivate" | "setIcon" | "onFile" | "omc">;
}) {
  const ro = api.readOnly; // an example: both show, neither changes
  const model = drawnIn(api);
  const rows = settable(model);
  // what was set here and the model doesn't say yet
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [moved, setMoved] = useState<Record<string, Place>>({});
  const [error, setError] = useState("");
  const ports = portsOf(model).map((p) => ({ ...p, ...moved[p.id] }));
  const own = new Set(api.model.entries.map((e) => e.name));
  const inherited = ports.filter((p) => !own.has(p.id)).map((p) => p.id);
  const { board, said: pins } = useBoardPins(api);
  // the board's pins have no place in the model's icon: named, not drawn
  const wired = [
    ...(pins?.pins ? [`${pins.pins.join(", ")} in`] : []),
    ...(pins?.outs ? [`${pins.outs.join(", ")} out`] : []),
  ].join("; ");
  const said = (e: Error) => setError(e.message);
  const tick = (name: string, on: boolean) => {
    setError("");
    setTicked((t) => ({ ...t, [name]: on }));
    void api
      .setPrivate(name, !on)
      .catch(said)
      .finally(() => setTicked((t) => settled(t, { [name]: on })));
  };
  /** Writes the pins that stand elsewhere than the model has them, as one change. */
  const place = (to: Record<string, Place>) => {
    const was = portsOf(model);
    const now = was.map((p) => ({ ...p, ...to[p.id] }));
    if (now.every((p, i) => p.side === was[i]!.side && p.at === was[i]!.at)) return setMoved({});
    setError("");
    void api
      .setIcon({ ...(model.icon ?? { w: 1, h: 1, g: [] }), ports: now })
      .catch(said)
      .finally(() => setMoved((m) => settled(m, to)));
  };
  return (
    <>
      <SettingsSection title="Settings in Simplicial">
        {rows.length === 0 && <p className="settings-note">No parameters.</p>}
        {rows.length > 0 && (
          <div className="station-sets">
            {rows.map((r) => (
              <label
                key={r.name}
                className="station-set"
                title={ro ?? (r.from ? `It comes from ${r.from}: change it there` : undefined)}
              >
                <input
                  type="checkbox"
                  aria-label={r.name}
                  checked={ticked[r.name] ?? r.on}
                  disabled={!!ro || !!r.from}
                  onChange={(e) => tick(r.name, e.target.checked)}
                />
                <b>{r.name}</b>
                <small>{belongsTo(model, r.name).join(", ")}</small>
                <span>
                  {valueText(r.value)}
                  {r.unit && ` ${r.unit}`}
                </span>
              </label>
            ))}
          </div>
        )}
      </SettingsSection>
      <SettingsSection title="Block">
        {ports.length === 0 ? (
          !wired &&
          !pins?.refused && (
            <p className="settings-note">{board && !pins ? "…" : "No pins: the model has no input or output."}</p>
          )
        ) : (
          <Plate
            name={model.name.split(".").pop() ?? model.name}
            ports={ports}
            fixed={(id) => ro ?? (own.has(id) ? undefined : INHERITED)}
            onDrag={(id, to) => setMoved((m) => ({ ...m, [id]: to }))}
            onPut={(id, to) => {
              const next = { ...moved, [id]: to };
              setMoved(next);
              place(next);
            }}
          />
        )}
        {wired && <p className="settings-note">From the board: {wired}</p>}
        {pins?.refused && (
          <p className="settings-note" role="alert">
            {pins.refused}
          </p>
        )}
        {inherited.length > 0 && (
          <p className="settings-note">
            {inherited.join(", ")}:{" "}
            {inherited.length > 1 ? "inherited pins, placed by the classes that declare them" : INHERITED}
          </p>
        )}
        {error && (
          <p className="settings-note" role="alert">
            {error}
          </p>
        )}
      </SettingsSection>
    </>
  );
}

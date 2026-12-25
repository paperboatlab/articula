// The right panel on the Icon tab: the drawing tools, the chosen shapes' look, the layers (front first; drag one, or
// Alt ↑ ↓, to change the order), the connectors and the plate's size, with the light and dark preview at its foot.

import { type ReactNode, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import {
  CompactBlock,
  CORNER,
  FILL,
  STROKE,
  type Corner,
  type Dash,
  type Fill,
  type Prim,
  type Stroke,
  type Weight,
} from "@paperboatlab/ui/canvas";
import { describe, ItemList, Key, NumberField, Segmented } from "@paperboatlab/ui";
import { useStudio } from "../model/types.ts";
import { SideSelect } from "../variables/SideSelect.tsx";
import { DrawnIcon, extentOf } from "./art.tsx";
import { useIconEditor } from "./editor.tsx";
import {
  applyPlateSize,
  buildLinkedBlockDef,
  CORNER_OPTIONS,
  DASH_OPTIONS,
  FONT_OPTIONS,
  PLATE_SIZES,
  plateSizeKey,
  primBounds,
  setPortPlacement,
  SIZE_OPTIONS,
  WEIGHT_OPTIONS,
  type PlateSizeKey,
} from "./look.ts";
import { DrawingTools, SaveKey } from "./tools.tsx";
import "../variables/sheet.css";

const KIND: Record<Prim["t"], string> = {
  rect: "Rectangle",
  line: "Line",
  poly: "Polygon",
  ellipse: "Ellipse",
  arc: "Arc",
  text: "Text",
};

const COLOUR_LABELS: Record<string, string> = {
  ink: "ink",
  muted: "muted",
  signal: "signal",
  electrical: "blue",
  translational: "green",
  thermal: "red",
  fluid: "cyan",
  magnetic: "orange",
  rotational: "grey",
  none: "none",
  raised: "raised",
  sunken: "sunken",
};
const swatches = (tokens: Record<string, string>) =>
  Object.entries(tokens).map(([token, color]) => ({ token, color, label: COLOUR_LABELS[token] ?? token }));
const STROKE_SWATCHES = swatches(STROKE);
const FILL_SWATCHES = swatches(FILL);

function ColorRow({
  label,
  value,
  readOnly,
  swatches,
  onChange,
}: {
  label: "stroke" | "fill";
  value: string;
  /** An example: why the colour can't change; the chosen swatch shows, the others step back. */
  readOnly?: string;
  swatches: { token: string; color: string; label: string }[];
  onChange: (token: string) => void;
}) {
  return (
    <div
      className={`icon-swatches${readOnly ? " read-only" : ""}`}
      role="radiogroup"
      aria-label={label}
      aria-readonly={!!readOnly || undefined}
    >
      {swatches.map((swatch) => (
        <button
          key={swatch.token}
          type="button"
          role="radio"
          aria-checked={swatch.token === value}
          aria-label={`${label}: ${swatch.label}`}
          title={readOnly ?? `${label}: ${swatch.label}`}
          className={`icon-swatch${swatch.token === "none" ? " none" : ""}${swatch.token === value ? " on" : ""}`}
          style={swatch.token === "none" ? undefined : { background: swatch.color }}
          onClick={() => {
            if (!readOnly) onChange(swatch.token);
          }}
        />
      ))}
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="icon-row">
    <span>{label}</span>
    {children}
  </div>
);

const whole = (n: number) => String(Math.round(n));
/** What tells one layer from another, in words: its size or its ends, then its colour. */
function about(p: Prim) {
  const colour = COLOUR_LABELS[p.stroke ?? "ink"] ?? p.stroke;
  if (p.t === "text") return `text, size ${p.size ?? 12}, ${colour}`;
  if (p.t === "line") {
    const [a, b] = [p.p[0]!, p.p.at(-1)!];
    return `${whole(a[0])},${whole(a[1])} to ${whole(b[0])},${whole(b[1])}, ${colour}`;
  }
  const box = "w" in p ? p : primBounds(p);
  return `${whole(box.w)} × ${whole(box.h)}, ${colour}`;
}

/** A layer's picture: the shape itself, fitted to the tile, in its own line, dash and fill. */
function Thumb({ prim: p }: { prim: Exclude<Prim, { t: "text" }> }) {
  const box = "w" in p ? p : primBounds(p);
  const k = 20 / Math.max(box.w, box.h, 1);
  const [left, top] = [(28 - box.w * k) / 2, (28 - box.h * k) / 2];
  const x = (v: number) => +(left + (v - box.x) * k).toFixed(2);
  const y = (v: number) => +(top + (v - box.y) * k).toFixed(2);
  const common = {
    stroke: STROKE[p.stroke ?? "ink"],
    fill: p.t === "line" ? "none" : FILL[p.fill ?? "none"],
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    // a style, not attributes: the list's own line width would win over those
    style: {
      strokeWidth: p.weight === "thin" ? 1 : p.weight === "wire" ? 2.4 : 1.6,
      strokeDasharray: p.dash && p.dash !== "solid" ? "4 3" : undefined,
    },
  };
  const points = "p" in p ? p.p.map(([a, b]) => `${x(a)},${y(b)}`).join(" ") : "";
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true">
      {p.t === "line" && <polyline {...common} points={points} />}
      {p.t === "poly" && <polygon {...common} points={points} />}
      {p.t === "rect" && (
        <rect
          {...common}
          x={x(p.x)}
          y={y(p.y)}
          width={p.w * k}
          height={p.h * k}
          rx={Math.min(4, CORNER[p.corner ?? "0"])}
        />
      )}
      {p.t === "ellipse" && (
        <ellipse {...common} cx={x(p.x + p.w / 2)} cy={y(p.y + p.h / 2)} rx={(p.w * k) / 2} ry={(p.h * k) / 2} />
      )}
      {p.t === "arc" && <Arc prim={p} x={x} y={y} k={k} common={common} />}
    </svg>
  );
}

function Arc({
  prim: p,
  x,
  y,
  k,
  common,
}: {
  prim: Extract<Prim, { t: "arc" }>;
  x: (v: number) => number;
  y: (v: number) => number;
  k: number;
  common: object;
}) {
  const [cx, cy, rx, ry] = [p.x + p.w / 2, p.y + p.h / 2, p.w / 2, p.h / 2];
  const at = (a: number) =>
    `${x(cx + rx * Math.cos((a * Math.PI) / 180))},${y(cy - ry * Math.sin((a * Math.PI) / 180))}`;
  const sweep = (((p.a1 - p.a0) % 360) + 360) % 360;
  return <path {...common} d={`M${at(p.a0)}A${rx * k},${ry * k} 0 ${sweep > 180 ? 1 : 0} 0 ${at(p.a1)}`} />;
}

/** A connector's picture, as on the block: an arrow in for an input, a dot for the rest. */
function PinMark({ input }: { input: boolean }) {
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true">
      {input ? (
        <path d="M9 7.5 20 14 9 20.5z" fill="currentColor" stroke="currentColor" />
      ) : (
        <circle cx="14" cy="14" r="5.5" fill="currentColor" />
      )}
    </svg>
  );
}

/** At the panel head's right end: the model, and Save. */
export function IconHead() {
  const api = useStudio();
  return (
    <>
      <small className="icon-model" title={api.model.name}>
        {api.model.name.split(".").pop()}
      </small>
      <SaveKey />
    </>
  );
}

function ShapeSection() {
  const { draft, picked, patch, duplicate, remove, readOnly: ro } = useIconEditor();
  const prim = draft.g[picked.at(-1) ?? -1];
  const one = picked.length === 1 ? prim : undefined;
  // a line, weight or dash chosen goes to every chosen shape; a text has a line colour only
  const drawn = picked.some((i) => draft.g[i]?.t !== "text");
  return (
    <section className="icon-section" aria-label="Shape">
      <h3>{picked.length > 1 ? `${picked.length} shapes` : prim ? KIND[prim.t] : "Shape"}</h3>
      {!prim ? (
        <p className="studio-handoff-note">Click a shape to change it, or pick a tool and drag on the canvas.</p>
      ) : (
        <>
          {one?.t === "text" && (
            <>
              <Row label="Text">
                <input
                  className={`studio-prop-input${ro ? " read-only" : ""}`}
                  readOnly={!!ro}
                  title={ro}
                  value={one.s}
                  aria-label="Text"
                  onChange={(e) => patch({ s: e.target.value })}
                />
              </Row>
              <Row label="Font">
                <Segmented<"sans" | "mono">
                  label="Font"
                  readOnly={!!ro}
                  value={one.font ?? "sans"}
                  onChange={(font) => patch({ font })}
                  options={FONT_OPTIONS}
                />
              </Row>
              <Row label="Size">
                <Segmented<"12" | "12.5" | "13" | "15" | "30">
                  label="Size"
                  readOnly={!!ro}
                  value={String(one.size ?? 12) as "12" | "12.5" | "13" | "15" | "30"}
                  onChange={(size) => patch({ size: Number(size) as 12 | 12.5 | 13 | 15 | 30 })}
                  options={SIZE_OPTIONS}
                />
              </Row>
            </>
          )}
          <Row label="Line">
            <ColorRow
              label="stroke"
              readOnly={ro}
              value={prim.stroke ?? "ink"}
              swatches={STROKE_SWATCHES}
              onChange={(stroke) => patch({ stroke: stroke as Stroke })}
            />
          </Row>
          {drawn && (
            <>
              <Row label="Weight">
                <Segmented<Weight>
                  label="Weight"
                  readOnly={!!ro}
                  value={prim.weight ?? "normal"}
                  onChange={(weight) => patch({ weight })}
                  options={WEIGHT_OPTIONS}
                />
              </Row>
              <Row label="Dash">
                <Segmented<Dash>
                  label="Dash"
                  readOnly={!!ro}
                  value={prim.dash ?? "solid"}
                  onChange={(dash) => patch({ dash })}
                  options={DASH_OPTIONS}
                />
              </Row>
            </>
          )}
          {one && one.t !== "text" && one.t !== "line" && (
            <Row label="Fill">
              <ColorRow
                label="fill"
                readOnly={ro}
                value={one.fill ?? "none"}
                swatches={FILL_SWATCHES}
                onChange={(fill) => patch({ fill: fill as Fill })}
              />
            </Row>
          )}
          {one?.t === "rect" && (
            <Row label="Corner">
              <Segmented<Corner>
                label="Corner"
                readOnly={!!ro}
                value={one.corner ?? "0"}
                onChange={(corner) => patch({ corner })}
                options={CORNER_OPTIONS}
              />
            </Row>
          )}
          {one && "x" in one && (
            <Row label="Position">
              <div className="icon-geometry">
                {(["x", "y", "w", "h"] as const).map(
                  (k) =>
                    k in one && (
                      <label key={k} className="well sm">
                        <em>{k}</em>
                        <NumberField
                          readOnly={!!ro}
                          value={(one as unknown as Record<string, number>)[k]!}
                          onChange={(v) => patch({ [k]: v })}
                        />
                      </label>
                    ),
                )}
              </div>
            </Row>
          )}
          {picked.length > 1 && (
            <div className="icon-acts">
              <Key
                size="sm"
                disabled={!!ro}
                title={ro ?? `Duplicate (${describe("Ctrl D")})`}
                onClick={() => duplicate(picked)}
              >
                Duplicate all
              </Key>
              <Key size="sm" disabled={!!ro} title={ro ?? "Delete (Del)"} onClick={() => remove(picked)}>
                Delete all
              </Key>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Layers() {
  const { draft, picked, setPicked, setTool, duplicate, remove, reorder, readOnly: ro } = useIconEditor();
  return (
    <section className="icon-section">
      <h3>
        Layers <small>front to back</small>
      </h3>
      {draft.g.length === 0 ? (
        <p className="studio-handoff-note">Nothing drawn yet.</p>
      ) : (
        <ItemList
          label="Layers"
          flush
          chosen={picked.map(String)}
          onChoose={(ids, at) => {
            setTool("select");
            // the one pressed last: the Shape section shows its values
            const all = ids.map(Number);
            setPicked([...all.filter((i) => i !== Number(at)), ...all.filter((i) => i === Number(at))]);
          }}
          onMove={ro ? undefined : (ids, to) => reorder(ids.map(Number), to)}
          items={draft.g
            .map((p, i) => {
              const name = p.t === "text" ? p.s || "Empty text" : KIND[p.t];
              return {
                id: String(i),
                mark: p.t === "text" ? p.s.trim() || "T" : <Thumb prim={p} />,
                name,
                sub: about(p),
                keys: !ro && (
                  <>
                    <Key size="sm" kind="quiet" round icon="copy" label="Duplicate" onClick={() => duplicate([i])} />
                    <Key size="sm" kind="quiet" round icon="trash" label="Delete" onClick={() => remove([i])} />
                  </>
                ),
              };
            })
            .reverse()}
        />
      )}
    </section>
  );
}

function Connectors() {
  const api = useStudio();
  const { ports, port, setPort, setTool, change, readOnly: ro } = useIconEditor();
  const [name, setName] = useState("");
  const [cls, setCls] = useState("Modelica.Blocks.Interfaces.RealInput");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const add = async () => {
    const id = name.trim() || `port${ports.length + 1}`;
    const of = cls.trim();
    if (!/^[A-Za-z_]\w*$/.test(id))
      return setError("a connector name starts with a letter or _ and holds letters, digits and _");
    if (!/^[A-Za-z_][\w.]*$/.test(of)) return setError("a connector class is a qualified Modelica name");
    setError("");
    setBusy(true);
    try {
      await api.addComponent(of, id, { x: 200, y: 160, rotation: 0 });
      setPort(id);
      setTool("pin");
      setName("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="icon-section">
      <h3>Connectors</h3>
      {ports.length === 0 ? (
        <p className="studio-handoff-note">No connectors yet. Add one below, or an input/output in Variables.</p>
      ) : (
        <ItemList
          label="Connectors"
          flush
          single
          chosen={port ? [port] : []}
          onChoose={(ids) => setPort(ids[0] ?? null)}
          items={ports.map((p) => ({
            id: p.id,
            mark: <PinMark input={/Input/.test(p.class ?? "")} />,
            name: p.id,
            sub: (p.class ?? "").split(".").pop(),
            end: (
              <>
                <SideSelect
                  label={`${p.id} side`}
                  readOnly={ro}
                  value={p.side}
                  onChange={(side) => change((icon) => setPortPlacement(icon, api.model.entries, p.id, side, p.at))}
                />
                <NumberField
                  className="studio-look-at-input"
                  aria-label={`${p.id} at`}
                  readOnly={!!ro}
                  title={ro}
                  value={p.at}
                  onChange={(at) => change((icon) => setPortPlacement(icon, api.model.entries, p.id, p.side, at))}
                />
              </>
            ),
          }))}
        />
      )}
      <div className="icon-add-connector">
        <span className="well sm">
          <input
            className={ro ? "read-only" : undefined}
            readOnly={!!ro}
            title={ro}
            value={name}
            placeholder="name"
            aria-label="New connector name"
            onChange={(e) => setName(e.target.value)}
          />
        </span>
        <span className="well sm">
          <input
            className={ro ? "read-only" : undefined}
            readOnly={!!ro}
            title={ro}
            value={cls}
            placeholder="class"
            aria-label="New connector class"
            onChange={(e) => setCls(e.target.value)}
          />
        </span>
        <Key
          size="sm"
          round
          icon="add"
          busy={busy}
          disabled={busy || !!ro}
          title={ro}
          label="Add the connector to the model, then place its pin"
          onClick={() => void add()}
        />
      </div>
      {error && (
        <p className="studio-var-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** The block as the diagram will draw it, in both themes. */
export function Preview() {
  const api = useStudio();
  const { draft } = useIconEditor();
  const name = api.model.name.split(".").pop() ?? api.model.name;
  const def = buildLinkedBlockDef(api.model, draft);
  const params = Object.fromEntries(api.model.params.map((p) => [p.id, p.default]));
  return (
    <div className="studio-preview-pair">
      {(["light", "dark"] as const).map((theme) => (
        <div key={theme} className={`studio-preview-tile theme-${theme}`}>
          <ReactFlowProvider>
            <CompactBlock
              id={`${name}-${theme}`}
              def={def}
              params={{}}
              selected={false}
              connectors={api.model.connectors}
              art={<DrawnIcon icon={def.view!.icon!} extent={extentOf(api.model, draft)} params={params} />}
            />
          </ReactFlowProvider>
          <span className="studio-preview-caption">{theme}</span>
        </div>
      ))}
    </div>
  );
}

export function IconPanel() {
  const api = useStudio();
  const { draft, grid, setGrid, snap, setSnap, change, readOnly: ro } = useIconEditor();
  return (
    <div className="icon-panel">
      <div className="icon-tools-row">
        <div className="icon-tools" role="toolbar" aria-label="Drawing tools">
          <DrawingTools />
        </div>
        <span className="spacer" />
        <Key size="sm" aria-pressed={grid} onClick={() => setGrid((g) => !g)}>
          Grid
        </Key>
        <Key size="sm" aria-pressed={snap} onClick={() => setSnap((s) => !s)}>
          Snap
        </Key>
      </div>
      <div className="icon-sections">
        <ShapeSection />
        <Layers />
        <Connectors />
        <section className="icon-section">
          <h3>Plate</h3>
          <Row label="Size">
            <Segmented<PlateSizeKey>
              label="Size"
              readOnly={!!ro}
              value={plateSizeKey(draft)}
              onChange={(size) => change((icon) => applyPlateSize(icon, size, extentOf(api.model, icon)))}
              options={PLATE_SIZES.map((s) => ({ value: s, label: s }))}
            />
          </Row>
        </section>
      </div>
      <div className="icon-preview">
        <Preview />
      </div>
    </div>
  );
}

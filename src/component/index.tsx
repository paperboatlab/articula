import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useReactFlow, useViewport } from "@xyflow/react";
import { NumberField, pageZoom, Segmented, useDismiss } from "@paperboatlab/ui";
import { useStudio } from "../model/types.ts";
import { atom, arrayValued, list, parseValue, shownUnit } from "@paperboatlab/ui/modelica";
import { short } from "../store/looks.ts";
import { arraysOf } from "../store/plans.ts";
import {
  bindParamToTopLevel,
  commitParamValue,
  exposeComponentPort,
  popoverSpot,
  parseParamBinding,
  portActionFor,
  resolveParamNumber,
  siNumber,
  VAR_DRAG,
} from "./popover.ts";
import { classRows } from "./dialog.ts";
import { isPinKind, PinsInUse } from "./pins.tsx";
import "./popover.css";

/** `onSetting`: a setting of the part, "" for none, as the dialog writes it. */
export type ComponentPopoverProps = {
  component: string;
  onClose: () => void;
  onSetting: (name: string, value: string) => void;
};

export function ComponentPopover({ component, onClose, onSetting }: ComponentPopoverProps) {
  const api = useStudio();
  const ro = api.readOnly; // an example: the values show, nothing changes them
  const rootRef = useRef<HTMLDivElement>(null);
  const [bindingParam, setBindingParam] = useState<string | null>(null);
  const [bindName, setBindName] = useState("");
  const [bindPrivate, setBindPrivate] = useState(false);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [bad, setBad] = useState<string | null>(null); // the parameter whose typed value isn't a number
  const [per, setPer] = useState<boolean | null>(null); // an array's: per element, or each (null: as the text has it)

  const comp = api.model.components.find((c) => c.name === component);
  // the units the class declares, read as the dialog reads them; a field has none until they are here
  const cls = comp?.class;
  const [read, setRead] = useState<{ cls: string; units: Record<string, string> } | null>(null);
  useEffect(() => {
    if (!cls) return;
    let live = true;
    classRows(api.omc, cls).then(
      (c) => live && setRead({ cls, units: c.units }),
      () => {}, // a class omc can't say: no units
    );
    return () => {
      live = false;
    };
  }, [api.omc, cls]);
  // `phi.start` is in phi's unit
  const unitOf = (paramId: string) =>
    shownUnit(read && read.cls === cls ? read.units[paramId.replace(/\.start$/, "")] : "");

  // Sit beside the block on screen; follows pan and zoom (the viewport changes re-run this).
  const flow = useReactFlow();
  const viewport = useViewport();
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = rootRef.current;
    const host = el?.offsetParent as HTMLElement | null;
    const node = flow.getInternalNode(component);
    if (!el || !host || !node) return;
    const at = flow.flowToScreenPosition(node.internals.positionAbsolute);
    const r = host.getBoundingClientRect();
    const z = viewport.zoom,
      k = pageZoom(); // those are the window's px, the popover stands in the page's: they differ at interface scale
    setSpot(
      popoverSpot(
        {
          x: (at.x - r.left) / k,
          y: (at.y - r.top) / k,
          w: ((node.measured.width ?? 0) * z) / k,
          h: ((node.measured.height ?? 0) * z) / k,
        },
        { w: el.offsetWidth, h: el.offsetHeight },
        { w: host.clientWidth, h: host.clientHeight },
      ),
    );
  }, [
    flow,
    component,
    viewport.x,
    viewport.y,
    viewport.zoom,
    comp?.placement.x,
    comp?.placement.y,
    bindingParam,
    read,
  ]);

  // A press outside and Escape, as every surface of the kit; Escape closes the list to bind to first. A field with the
  // keys is left before the popover goes: what only that writes (1k) isn't lost with it.
  useDismiss(rootRef, (why) => {
    if (why === "escape" && bindingParam) return setBindingParam(null);
    const at = document.activeElement;
    if (at instanceof HTMLElement && rootRef.current?.contains(at)) at.blur();
    onClose();
  });

  if (!comp) return null;

  const shortClass = comp.class.split(".").pop() ?? comp.class;
  // every numeric parameter of the class, set or not; a set one (a modifier) shows over the default
  const paramEntries = Object.entries({ ...comp.defaults, ...comp.params }).filter(([name]) => !isPinKind(comp, name));
  // an array (R[3]): its parameters each, or per element; per element needs a size the popover can count
  const size = comp.dims?.length === 1 && /^\d+$/.test(comp.dims[0]) ? Number(comp.dims[0]) : 0;
  const perElement = !!size && (per ?? paramEntries.some(([, v]) => v.trim().startsWith("{")));
  // each element as written ({R0, 2*R0, 22}): an edit replaces only its own, so an expression isn't lost to a number.
  // What has no value for each ({2*i for i in 1:3}) is each one's as a whole
  const elements = (raw: string): string[] => {
    const all = raw.trim();
    let v: string[] = [];
    try {
      if (all.startsWith("{")) v = list(parseValue(all)).map(atom);
    } catch {
      // more than a list: as it is written
    }
    return v.length === size && v.every(Boolean) ? v : Array<string>(size).fill(all);
  };

  const startBind = (paramId: string) => {
    setBindingParam(paramId);
    setBindName(`${paramId}_load`);
  };

  const submitBind = async (paramId: string, rawVal: string, name = bindName) => {
    const ok = await bindParamToTopLevel(api, comp.name, paramId, name, rawVal, bindPrivate);
    if (ok) {
      setBindingParam(null);
      setTick((t) => t + 1);
    }
  };

  return (
    <div
      ref={rootRef}
      className="studio-popover"
      role="dialog"
      aria-label={`${comp.name} parameters`}
      style={{ left: spot?.left ?? 0, top: spot?.top ?? 0, visibility: spot ? "visible" : "hidden" }}
      data-own-keys
      data-f1-class={comp.class}
    >
      <header className="studio-popover-head">
        <span className="studio-popover-name">
          {comp.name}
          {comp.dims && `[${comp.dims.join(", ")}]`}
        </span>
        <span className="studio-popover-class" title={comp.class}>
          {shortClass}
          {comp.dims && " · an array"}
        </span>
      </header>
      {size > 0 && paramEntries.length > 0 && (
        <Segmented<"each" | "per">
          label="Each or per element"
          size="sm"
          readOnly={!!ro}
          value={perElement ? "per" : "each"}
          onChange={(v) => setPer(v === "per")}
          options={[
            { value: "each", label: "each" },
            { value: "per", label: "per element" },
          ]}
        />
      )}

      <div className="studio-popover-section">
        <span className="studio-popover-label">Parameters</span>
        {paramEntries.length === 0 ? (
          <span className="studio-popover-class">No parameters</span>
        ) : perElement ? (
          // per element: what the part sets (R), else its first; a row per element of each
          (paramEntries.some(([k]) => k in comp.params)
            ? paramEntries.filter(([k]) => k in comp.params)
            : paramEntries.slice(0, 1)
          ).map(([paramId, rawVal]) => {
            const vals = elements(rawVal);
            return vals.map((v, i) => (
              <div key={`${paramId}${i}`} className="studio-param-row">
                <span className="studio-param-id">
                  {comp.name}[{i + 1}].{paramId}
                </span>
                <div className="studio-param-controls">
                  {/* a number edits; an expression (2*R0) shows as written, to change in Text */}
                  {v !== "" && Number.isFinite(Number(v)) ? (
                    <NumberField
                      className="studio-well-input"
                      aria-label={`${comp.name}[${i + 1}].${paramId}`}
                      readOnly={!!ro}
                      title={ro}
                      value={Number(v)}
                      onChange={(n) =>
                        String(n) !== v &&
                        void api
                          .setParam(
                            `${comp.name}.${paramId}`,
                            `{${vals.map((x, j) => (j === i ? String(n) : x)).join(", ")}}`,
                          )
                          .then(() => setTick((t) => t + 1))
                      }
                    />
                  ) : (
                    <span
                      className="studio-bound-chip"
                      aria-label={`${comp.name}[${i + 1}].${paramId}`}
                      title={`${v}: an expression, changed in Text`}
                    >
                      <span className="studio-bound-ref">{v}</span>
                    </span>
                  )}
                  {unitOf(paramId) && <span className="studio-unit">{unitOf(paramId)}</span>}
                </div>
              </div>
            ));
          })
        ) : (
          // each: a per-element value shows its first element, until one is typed
          paramEntries
            .map(([paramId, raw]) => [paramId, size && raw.trim().startsWith("{") ? elements(raw)[0] : raw])
            .map(([paramId, rawVal]) => {
              const parsed = parseParamBinding(paramId, rawVal);
              const numVal = resolveParamNumber(paramId, rawVal, api.model, comp.worth?.[paramId]);
              const unit = unitOf(paramId);

              return (
                <div key={paramId}>
                  <div
                    className={`studio-param-row${dropOn === paramId ? " drop-on" : ""}`}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes(VAR_DRAG)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "link";
                      setDropOn(paramId);
                    }}
                    onDragLeave={() => setDropOn(null)}
                    onDrop={(e) => {
                      setDropOn(null);
                      const name = e.dataTransfer.getData(VAR_DRAG);
                      if (!name) return;
                      e.preventDefault();
                      void api.setParam(`${comp.name}.${paramId}`, name).then(() => setTick((t) => t + 1));
                    }}
                  >
                    <span
                      className={`studio-param-id${paramId in comp.params ? "" : " unset"}`}
                      title={paramId in comp.params ? undefined : "Not set: the class default"}
                    >
                      {size && !arrayValued(rawVal, arraysOf(api.model)) ? `each ${paramId}` : paramId}
                    </span>
                    <div className="studio-param-controls">
                      {parsed.numeric === null ? (
                        // where nobody knows what it comes to, there is no number to show or to keep in its place
                        <span className="studio-bound-chip">
                          <span
                            className="studio-bound-ref"
                            title={
                              numVal === null
                                ? `${rawVal}: an expression, changed in Text`
                                : `${paramId} = ${parsed.bound}`
                            }
                          >
                            {parsed.bound ?? "–"}
                          </span>
                          {numVal !== null && <span className="studio-bound-val">{numVal}</span>}
                          {unit && <span className="studio-unit">{unit}</span>}
                          {numVal !== null && (
                            <button
                              type="button"
                              className="studio-key"
                              disabled={!!ro}
                              title={ro ?? `Unbind ${paramId} (keep ${numVal})`}
                              onClick={() =>
                                void commitParamValue(api, comp.name, paramId, numVal).then(() => setTick((t) => t + 1))
                              }
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ) : (
                        <>
                          <NumberField
                            className="studio-well-input"
                            aria-label={`${comp.name}.${paramId}`}
                            readOnly={!!ro}
                            title={ro}
                            value={parsed.numeric}
                            aria-invalid={bad === paramId}
                            onChange={(v) => {
                              setBad(null);
                              void commitParamValue(api, comp.name, paramId, v).then(() => setTick((t) => t + 1));
                            }}
                            onBlur={(e) => {
                              // what the field can't read: 1k with its SI prefix, or the words why not (#155)
                              const text = e.currentTarget.value;
                              if (!text.trim() || Number.isFinite(Number(text))) return setBad(null);
                              const v = siNumber(text);
                              if (v === undefined) return setBad(paramId);
                              setBad(null);
                              void commitParamValue(api, comp.name, paramId, v).then(() => setTick((t) => t + 1));
                            }}
                          />
                          {unit && <span className="studio-unit">{unit}</span>}
                          <button
                            type="button"
                            className="studio-key"
                            disabled={!!ro}
                            title={ro ?? `Bind ${paramId} to a variable`}
                            onClick={() => startBind(paramId)}
                          >
                            =
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {bad === paramId && (
                    <p role="alert" className="studio-param-error">
                      Not a number: write 1000, 1k or 4.7m.
                    </p>
                  )}
                  {bindingParam === paramId && (
                    <div className="studio-bind-pick" role="listbox" aria-label={`Variables for ${paramId}`}>
                      {api.model.params.length > 0 && <span className="studio-popover-label">Variables</span>}
                      {api.model.params.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          role="option"
                          aria-selected={false}
                          className="studio-bind-item"
                          onClick={() => void submitBind(paramId, rawVal, v.id)}
                        >
                          <span>= {v.id}</span>
                          <span className="studio-unit">
                            {String(v.default)} · {v.private ? "private" : "public"}
                          </span>
                        </button>
                      ))}
                      <form
                        className="studio-bind-inline"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void submitBind(paramId, rawVal);
                        }}
                      >
                        <input
                          className="studio-bind-input"
                          // biome-ignore lint/a11y/noAutofocus: the field opens when the user asks to bind a new variable, to type its name
                          autoFocus
                          spellCheck={false}
                          value={bindName}
                          placeholder={`${paramId}_load`}
                          aria-label={`New variable name for ${paramId}`}
                          onChange={(e) => setBindName(e.target.value)}
                        />
                        <button
                          type="button"
                          className="studio-key"
                          aria-pressed={!bindPrivate}
                          title="Public: a Station property. Private: only inside the model."
                          onClick={() => setBindPrivate((v) => !v)}
                        >
                          {bindPrivate ? "private" : "public"}
                        </button>
                        <button type="submit" className="studio-key">
                          New
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              );
            })
        )}
      </div>

      <PinsInUse part={comp} wires={api.model.connections} readOnly={!!ro} onKind={onSetting} />

      {comp.ports.length > 0 && (
        <div className="studio-popover-section">
          <span className="studio-popover-label">Ports</span>
          {comp.ports.map((port) => {
            const action = portActionFor(comp, port, api.model.connectors, api.model.entries);
            return (
              <div key={port.id} className="studio-port-row">
                <span className="studio-port-info">
                  <span className="studio-port-name">{port.id}</span>
                  <span className="studio-port-class" title={port.class}>
                    {short(port.class)}
                  </span>
                  {action.unit && <span className="studio-unit">{action.unit}</span>}
                </span>
                {action.existingEntry ? (
                  <span className="studio-entry-badge" title={`Exposed as ${action.existingEntry}`}>
                    [ {action.existingEntry} ]
                  </span>
                ) : (
                  action.causal && (
                    <button
                      type="button"
                      className="studio-key"
                      onClick={() => void exposeComponentPort(api, comp, port).then(() => setTick((t) => t + 1))}
                    >
                      {action.buttonLabel}
                    </button>
                  )
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

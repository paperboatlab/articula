// The card a wire asks as it is let go on a bus: the signal's name there, connect(k.y, bus.speed).
import { Key, Popover, type ActionPoint } from "@paperboatlab/ui";
import { Fragment, useMemo, useRef, useState } from "react";
import type { StudioModel } from "../model/types.ts";
import { nameIn, signalsIn } from "../store/bus.ts";

type Props = {
  model: StudioModel;
  signal: string;
  bus: string;
  /** The name it begins with: the port's own. */
  name: string;
  at: ActionPoint;
  /** `joins`: the bus has a signal of that name, as the card said. */
  onName(name: string, joins: boolean): void;
  onClose(): void;
};

export function BusName({ model, signal, bus, name, at, onName, onClose }: Props) {
  const [typed, setTyped] = useState(name);
  const field = useRef<HTMLInputElement>(null);
  const said = typed.trim();
  const { why, joins } = nameIn(model, signal, bus, said);
  const there = [...signalsIn(model, bus)];
  // the kit's popover hangs from an element: here from a point, as the kit's ActionMenu does
  const anchor = useMemo(() => {
    const el = document.createElement("div");
    el.getBoundingClientRect = () => new DOMRect(at.x, at.y, 0, 0);
    return { current: el };
  }, [at]);
  const connect = () => {
    if (why) return;
    onClose();
    onName(said, !!joins);
  };
  return (
    <Popover bare autoFocus anchor={anchor} gap={2} label="Name in the bus" onClose={() => onClose()}>
      <div className="menu bus-name" role="dialog" aria-label="Name in the bus">
        <div className="menu-head">
          <span>
            Connect {signal} to {bus}
          </span>
        </div>
        <label className={`well ask${why && said ? " error" : ""}`}>
          <input
            ref={field}
            value={typed}
            spellCheck={false}
            autoComplete="off"
            aria-label="Name in the bus"
            aria-invalid={!!why && !!said}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              connect();
            }}
          />
          <em>Name in the bus</em>
        </label>
        <div aria-live="polite">
          {why && said && <small className="field-error">{why}</small>}
          {joins && (
            <small>
              joins {said}, which {joins.length ? `${joins.join(", ")} is wired to` : "the bus has already"}
            </small>
          )}
        </div>
        {there.length > 0 && (
          <div className="menu-note">
            In it already:{" "}
            {there.map(([one, { ends }], i) => (
              <Fragment key={one}>
                {i > 0 && ", "}
                <button
                  type="button"
                  title={ends.join(", ")}
                  onClick={() => {
                    setTyped(one);
                    field.current?.focus();
                  }}
                >
                  {one}
                </button>
              </Fragment>
            ))}
          </div>
        )}
        <div className="bus-name-keys">
          <Key size="sm" kind="primary" disabled={!!why} onClick={connect}>
            Connect
          </Key>
          <Key size="sm" shortcut="Esc" onClick={onClose}>
            Cancel
          </Key>
        </div>
      </div>
    </Popover>
  );
}

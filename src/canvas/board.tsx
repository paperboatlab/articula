// A board's part, drawn from its picture by the kit's Pinout, with a port on each pin's pad. A pin may be there more than
// once (GND): each place is a handle of its own, `GND`, `GND~1` and so on, and all of them are the part's one port.

import { Position } from "@xyflow/react";
import { connectorHint, PortHandle, type Connectors } from "@paperboatlab/ui/canvas";
import { Pinout, type PinoutPicture } from "@paperboatlab/ui/pinout";
import { kindOf } from "../component/pins.tsx";
import type { ComponentInst } from "../model/types.ts";

const SIDE = { left: Position.Left, right: Position.Right, top: Position.Top, bottom: Position.Bottom } as const;

/** The port that a handle stands for. */
export const portAt = (handle: string) => handle.replace(/~\d+$/, "");

/** Of the places of `port` on `part`, the handle of the one nearest to `to`, in the diagram's px. */
export function nearestPlace(part: ComponentInst, port: string, [x, y]: [number, number]): string {
  if (!part.picture) return port;
  const [w, h] = part.picture.size;
  const places = part.picture.pins.filter((p) => p.pin === port);
  const far = ({ at }: (typeof places)[number]) =>
    Math.hypot(part.placement.x + at[0] - w / 2 - x, part.placement.y + at[1] - h / 2 - y);
  let best = 0;
  for (const [nth, place] of places.entries()) if (far(place) < far(places[best]!)) best = nth;
  return best ? `${port}~${best}` : port;
}

export function BoardArt({
  part,
  picture,
  connectors,
  wired,
}: {
  part: ComponentInst;
  picture: PinoutPicture;
  connectors: Connectors;
  /** The paths that the model's wires reach, as "uno.D9". */
  wired: ReadonlySet<string>;
}) {
  return (
    <Pinout
      picture={picture}
      label={part.name}
      point={(pin, side, nth) => {
        // the board prints pins that are not the part's ports, such as AREF
        const port = part.ports.find((p) => p.id === pin);
        if (!port) return null;
        const c = connectors[port.class];
        // a wired pin is an arrow: into the board where it reads, out of it where it drives
        const kind = wired.has(`${part.name}.${pin}`) ? kindOf(part, pin) : undefined;
        const look = kind
          ? `ip ip-triangle ip-10 ip-filled k-${kind.endsWith("_out") ? "output" : "input"}`
          : `ip ip-${c?.handle ?? "circle"} ip-${c?.size ?? 8} ip-${c?.alt === "filled" ? "filled" : "hollow"} k-${c?.kind ?? "acausal"}`;
        // a wire starts or ends there either way, as at any acausal port
        return (["source", "target"] as const).map((type) => (
          <PortHandle
            key={type}
            type={type}
            position={SIDE[side]}
            id={nth ? `${pin}~${nth}` : pin}
            label={pin}
            title={connectorHint(pin, c)}
            className={look}
            color={c?.color}
          />
        ));
      }}
    />
  );
}

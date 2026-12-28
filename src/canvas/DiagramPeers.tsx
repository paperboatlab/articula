// The others who look at this diagram in a shared hub: their pointers with their names, and what they picked, as the kit
// draws them; and this person's own, told to them. A person is in one place: in the text, or here (collab's relay).
import type { CanvasPresenceEvent } from "@paperboatlab/collab/presence";
import { type CanvasPeer, CanvasPeers, useCanvasPointer } from "@paperboatlab/ui/canvas";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { LiveFile } from "../live/types.ts";

/** How often this window looks at its pointer, says again where it is, and lets go of one it hears no more of: about as
 *  the Text view does (the kit's editor/peers.ts). */
const LOOK_MS = 60,
  AGAIN_MS = 1500,
  GONE_MS = 6000;

/** Render it inside <ReactFlow>, with `wrap` the element around it. `picked`: the parts, and `wire:<id>` for a wire. */
export function DiagramPeers({
  live,
  model,
  picked,
  wrap,
}: {
  live: LiveFile;
  model: string;
  picked: string[];
  wrap: RefObject<HTMLElement | null>;
}) {
  const pointer = useCanvasPointer(wrap);
  const mine = useRef(picked);
  mine.current = picked;
  const [peers, setPeers] = useState<CanvasPeer[]>([]);
  useEffect(() => {
    const here = new Map<string, { peer: CanvasPeer; at: number }>();
    const show = () => setPeers([...here.values()].map(({ peer }) => peer));
    const off = live.presence.listenPresence((frame) => {
      // no frame: the connection is gone, and everyone with it
      if (!frame) here.clear();
      else if ("canvas" in frame) {
        const { by, name, color, canvas } = frame as unknown as CanvasPresenceEvent;
        if (canvas?.model === model && canvas.view === "diagram") {
          const { point, selected: selection } = canvas;
          here.set(by, { peer: { window: by, name, color, canvas: { point, selection } }, at: Date.now() });
        } else if (!here.delete(by)) return;
      } else return;
      show();
    });
    let said = "",
      at = 0;
    const tell = () => {
      const seen = !!wrap.current?.offsetParent; // it stays mounted behind the text and the icon
      const point = seen ? pointer() : null,
        selected = seen ? mine.current.filter((id) => id.length <= 256).slice(0, 256) : [];
      const canvas = point || selected.length ? { model, view: "diagram", point, selected } : null;
      const now = canvas ? JSON.stringify(canvas) : "";
      if (now === said && (!now || Date.now() - at < AGAIN_MS)) return;
      if (!live.presence.publish({ canvas })) return;
      said = now;
      at = Date.now();
    };
    const timer = window.setInterval(() => {
      const before = here.size;
      for (const [id, p] of here) if (Date.now() - p.at > GONE_MS) here.delete(id);
      if (here.size < before) show();
      tell();
    }, LOOK_MS);
    return () => {
      off();
      window.clearInterval(timer);
      if (said) live.presence.publish({ canvas: null });
      setPeers([]);
    };
  }, [live, model, pointer, wrap]);
  return <CanvasPeers peers={peers} wrap={wrap} />;
}

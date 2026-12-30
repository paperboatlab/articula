// A class's icon drawn: on a Library card, at the head of the search's row and, with its connector ports, in the
// search's line of help.
import { Icon, type SearchItem } from "@paperboatlab/ui";
import { BlockIcon, iconPortPoint, placeIconPorts, plateSize, type IconDef } from "@paperboatlab/ui/canvas";
import { Pinout } from "@paperboatlab/ui/pinout";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconArt } from "../icon/art.tsx";
import type { OmcClient } from "../omc/omc.ts";
import { BUILTIN, short } from "../store/looks.ts";
import { type ClassIcon, useClassIcon } from "./classIcon.ts";

/** A board's picture, as on the diagram; else the class's own graphics at its plate's size, else the kit's drawing of
 *  them; `none` where it has none of these. */
export function ClassArt({ cls, got, none = null }: { cls: string; got: ClassIcon | undefined; none?: ReactNode }) {
  const { icon, art, picture } = got ?? {};
  if (picture) return <Pinout picture={picture} label={cls.slice(cls.lastIndexOf(".") + 1)} />;
  if (icon && art?.length) return <IconArt art={art} icon={icon} />;
  if (icon?.g.length) return <BlockIcon icon={icon} type={cls} fill={(t) => (t.includes("{") ? "" : t)} />;
  return none;
}

/** A search row's place for a part's icon, in px (styles.css .part-mark). */
const PLACE = { w: 24, h: 22 };

/** Shows of `art` what it draws, without the margin of its plate, as large as the place takes it. */
function fill(art: SVGSVGElement) {
  const drawn = art.getBBox();
  if (!drawn.width && !drawn.height) return;
  // a level or upright line has no height or no width: it counts as 1 of its units, so that it still shows
  const [w, h] = [Math.max(drawn.width, 1), Math.max(drawn.height, 1)];
  const k = Math.min(PLACE.w / w, PLACE.h / h);
  art.setAttribute("viewBox", `${drawn.x - (w - drawn.width) / 2} ${drawn.y - (h - drawn.height) / 2} ${w} ${h}`);
  art.setAttribute("width", String(w * k));
  art.setAttribute("height", String(h * k));
}

/** A search row's head: the part's icon once its row has been in view and its turn has come, else the library's mark,
 *  in the same place. A kept one is drawn a moment after its row, and the mark doesn't show in between. */
export function PartMark({ omc, cls }: { omc: OmcClient; cls: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState(false);
  const seen = useRef(false);
  seen.current ||= view;
  useEffect(() => {
    const watch = new IntersectionObserver((e) => setView(e.at(-1)!.isIntersecting));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const got = useClassIcon(omc, cls, view);
  // once the icon is in the row, and again after whatever drew it anew
  useLayoutEffect(() => {
    const art = box.current!.querySelector<SVGSVGElement>("svg.icon-art");
    if (art) fill(art);
  });
  const mark = <Icon name="a-library" />;
  const coming = !seen.current && !!(got?.picture || got?.art?.length || got?.icon?.g.length);
  return (
    // a mark beside the part's name: a board's picture would have a screen reader say every pin's label
    <span className="part-mark" ref={box} aria-hidden>
      {seen.current ? <ClassArt cls={cls} got={got} none={mark} /> : coming ? null : mark}
    </span>
  );
}

/** A letter of a port's name, in px, a little more than the widest names need. */
const LETTER = 6.4;

/** The part as it lands on the canvas, its connector ports by name: the line of help of the highlighted row. A port
 *  that only a parameter makes is left out, as a new part has none. */
export function PartDrawing({ omc, cls }: { omc: OmcClient; cls: string }) {
  const got = useClassIcon(omc, cls, true);
  const icon: IconDef = got?.icon ?? { g: [] };
  const size = plateSize(icon);
  // a board's picture names its own pins
  const ports = got?.picture ? [] : placeIconPorts(icon, {}).filter((p) => !p.hidden);
  // as wide as its ports' names on each side, so none is cut
  const room = (side: "left" | "right") => {
    const names = ports.filter((p) => p.port.side === side).map((p) => p.port.id.length);
    return names.length ? 12 + Math.ceil(LETTER * Math.max(...names)) : 6;
  };
  return (
    <div className="part-drawing" style={{ paddingLeft: room("left"), paddingRight: room("right") }}>
      <div className="plate" style={{ width: size.w, height: size.h }}>
        <ClassArt cls={cls} got={got} none={<Icon name="a-library" />} />
        {ports.map(({ port, at }) => {
          const c = got?.connectors?.[port.class] ?? BUILTIN[short(port.class)];
          const { x, y } = iconPortPoint(size, port.side, at);
          const upright = port.side === "top" || port.side === "bottom";
          const along = upright ? { left: x - 1 } : { top: y - 1 }; // inside the plate's border of 1 px
          const fill = (port.variant ?? c?.alt) === "filled" ? "filled" : "hollow";
          // the canvas's own looks: an input takes its arrow in, an output sends it out, an acausal port has neither
          const kind = c?.kind === "output" ? "source" : c?.kind === "input" ? "target" : "";
          return (
            // the marks are the plate's own children, as the canvas's are: its arrows go by that
            <Fragment key={port.id}>
              <span
                className={`react-flow__handle react-flow__handle-${port.side} ${kind} ip ip-${c?.handle ?? "circle"} ip-${c?.size ?? 8} ip-${fill} k-${c?.kind === "expandable" ? "acausal" : (c?.kind ?? "output")}`}
                style={{ ...along, ...(c?.color ? { "--ip-color": c.color } : {}) }}
              />
              <span className={`part-port ${port.side}`} style={along}>
                {port.id}
              </span>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

/** What a part's row of the search has of its icon: its head, and the drawing in the line of help. */
export const partDrawn =
  (omc: OmcClient) =>
  (cls: string): Pick<SearchItem, "glyph" | "drawing"> => ({
    glyph: <PartMark omc={omc} cls={cls} />,
    drawing: () => <PartDrawing key={cls} omc={omc} cls={cls} />,
  });

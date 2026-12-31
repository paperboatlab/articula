// The acausal diagram: parts on @xyflow/react with the shared Compact plate, icon
// and port rendering. Acausal wires have no direction, causal ones run output to input, whose port
// is the arrow; a wire the rules refuse says why in words and is never drawn. Every edit goes to the store. The wires
// themselves (their routes, the dots where they part, pulling, branching, moving an end) are the kit's, as in Simplicial.

import {
  Background,
  ConnectionMode,
  EdgeLabelRenderer,
  ReactFlow,
  applyNodeChanges,
  useReactFlow,
  type EdgeMouseHandler,
  type NodeMouseHandler,
  useStoreApi,
  type Connection as PortPair,
  type Edge,
  type Node,
  type NodeChange,
  type NodeProps,
  MiniMap,
  Panel,
} from "@xyflow/react";
import { Key } from "@paperboatlab/ui";
import {
  CanvasTools,
  CanvasWires,
  CompactBlock,
  EmptyCanvas,
  flipPlacement,
  rotatePlacement,
  useCanvasHotkeys,
  useCanvasWires,
  WireEdge,
  type BlockDef,
  type Connectors,
  type IconDef,
  type NamedConnection,
  type Point as WirePoint,
  type WireOrigin,
} from "@paperboatlab/ui/canvas";
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import { opensOnly } from "../library/classes.ts";
import type { Parts } from "../library/found.ts";
import { DRAG_TYPE } from "../library/Library.tsx";
import { say } from "../messages.ts";
import type { ArtGraphic, ComponentInst, Connection, Placement, StudioApi, StudioModel, Xy } from "../model/types.ts";
import { snap, toUnits } from "../store/exprs.ts";
import { short } from "../store/looks.ts";
import { arrayEnd, type Grow, wholeVectors } from "../store/plans.ts";
import { ActionMenu, type ActionPoint, type MenuEntry } from "@paperboatlab/ui";
import { intoBus } from "../store/bus.ts";
import type { Actions } from "../store/index.tsx";
import { endOf, hasWire, isConnector, pathOf, portOf, split, wireError, without } from "../store/wires.ts";
import { arrangePlan, type Drawn } from "./arrange.ts";
import { BoardArt, nearestPlace, portAt } from "./board.tsx";
import { domainColor, domainOf, inked } from "./domain.ts";
import { BusName } from "./BusName.tsx";
import { DiagramPeers } from "./DiagramPeers.tsx";
import { centreFor, placedIcon, topLeft } from "./geometry.ts";
import { GESTURES } from "./gestures.ts";
import { QuickAdd } from "./QuickAdd.tsx";
import { canvasBox, Changing, type DrawingNode, DrawingView, Reword, STEP } from "./Drawing.tsx";
import { IconArt, mainHue, shown } from "../icon/art.tsx";
import { drawingAt, drawingId, textNow, type TextThere } from "../model/drawings.ts";
import { wireLook } from "./wireLook.ts";

/** `wired`: the paths that the model's wires reach, which a board's pins are drawn by. */
type PartData = { part: ComponentInst; icon: IconDef; connectors: Connectors; wired: ReadonlySet<string> };
type PartNode = Node<PartData, "part">;
type CanvasNode = PartNode | DrawingNode;
/** `points`: the bends in drawn order (source end first); `wire`: the connection as the model has it. */
type WireData = {
  points?: WirePoint[];
  wire: Connection;
  flipped: boolean;
  kind: string;
  missing: boolean;
  color?: string;
  /** An end that is one element of an array, or one signal of a bus, says which. */
  sourceName?: string;
  targetName?: string;
};
type Wire = Edge<WireData, "wire">;

/** The path in the model of the whole port a handle stands for. */
const handlePath = (model: StudioModel, nodeId: string, handle: string | null | undefined) => {
  const part = model.components.find((c) => c.name === nodeId);
  const port = portAt(handle ?? "");
  return part ? pathOf(part, port) : `${nodeId}.${port}`;
};

/** The connectors as the plates draw them: a bus takes a wire at either end, as an acausal port does (the kit draws no
 *  "expandable" one). */
const plated = (connectors: Connectors): Connectors =>
  Object.fromEntries(
    Object.entries(connectors).map(([cls, c]) => [cls, c.kind === "expandable" ? { ...c, kind: "acausal" } : c]),
  );

/** The model's own connector seen from inside: its input feeds the parts (a wire's source), its output takes one in. */
function inside(connectors: Connectors, part: ComponentInst): Connectors {
  const cls = part.ports[0].class;
  const c = connectors[cls];
  if (!c || (c.kind !== "input" && c.kind !== "output")) return connectors;
  return { ...connectors, [cls]: { ...c, kind: c.kind === "input" ? "output" : "input" } };
}

function PartView({ id, data, selected }: NodeProps<PartNode>) {
  const { part, icon, connectors, wired } = data;
  const def = useMemo<BlockDef>(
    () => ({
      type: part.class,
      label: part.name,
      kind: "function",
      inputs: [],
      outputs: [],
      params: [],
      view: { compact: true, icon },
    }),
    [part.class, part.name, icon],
  );
  const params = { ...part.defaults, ...part.params };
  const art = part.picture ? (
    <BoardArt part={part} picture={part.picture} connectors={connectors} wired={wired} />
  ) : (
    part.art && <IconArt art={part.art} icon={icon} place={part.placement} params={{ ...part.words, ...params }} />
  );
  const { dims, condition } = part;
  return (
    <>
      <CompactBlock id={id} def={def} params={params} selected={selected} connectors={connectors} art={art} />
      {dims && (
        <span className="part-tag part-dims" title={`${part.name}: an array of ${dims.join(" × ")}`}>
          [{dims.join(", ")}]
        </span>
      )}
      {condition && (
        <span className="part-tag part-if">
          {condition.on ? `if ${condition.text}` : `off: ${condition.text} = false`}
        </span>
      )}
    </>
  );
}

const nodeTypes = { part: PartView, drawing: DrawingView };
/** What a press on a part or a wire does. */
type Presses = {
  onNodeClick: NodeMouseHandler<CanvasNode>;
  onNodeDoubleClick: NodeMouseHandler<CanvasNode>;
  onEdgeClick: EdgeMouseHandler<Wire>;
};
// The overview's squares: the parts, as a frame round them would cover them. Kept between renders, or every square is
// drawn again at each move of a part.
const overviewFill = (n: CanvasNode) =>
  n.type === "drawing" ? "transparent" : n.selected ? "var(--text)" : "var(--line-strong)";
const overviewStroke = (n: CanvasNode) => (n.type === "drawing" ? "transparent" : "var(--line-strong)");
const edgeTypes = { wire: WireEdge };

/** The model's own graphics, for the canvas: under the parts, and with them for Fit to view. */
function drawingNodes({ diagram = [], drawn }: StudioModel, selection: string[]): DrawingNode[] {
  const hue = mainHue(diagram);
  return diagram
    .flatMap((layer) => layer.g)
    .filter((g) => (g.points || g.extent) && shown(g.visible, {}))
    .map((g, i) => {
      const free = !!drawn && g.at !== undefined;
      const id = free ? drawingId(g.at!) : `art:${i}`;
      const { left: x, top: y, ...size } = canvasBox(g);
      return {
        id,
        type: "drawing",
        position: { x, y },
        ...size,
        measured: size,
        style: { pointerEvents: "none" }, // what is drawn takes a press, and not the box round it
        ariaLabel: g.t === "Text" ? `Text "${g.text ?? ""}"` : g.t,
        selected: selection.includes(id),
        ...(free ? {} : { draggable: false, selectable: false, focusable: false }),
        data: { g, hue, free },
      };
    });
}

type Props = {
  api: StudioApi;
  actions: Actions;
  classes: Parts;
  onOpen(name: string): void /** A double-click: the component dialog. */;
  onEdit(name: string): void;
  /** Left false while another view is in front of it: its keys are off then. */
  front?: boolean;
};

export function Canvas({ api, actions, classes, onOpen, onEdit, front = true }: Props) {
  const { model, selection } = api;
  const locked = !!api.readOnly; // rotate, flip, delete and the rest go through the store, which refuses them
  // a wire dropped on an array port: the picker for its element, at the port. `grow`: the size already asked for on the
  // other end, when both are arrays
  const [pick, setPick] = useState<
    | (NonNullable<ReturnType<typeof arrayEnd>> & {
        a: string;
        b: string;
        end: "a" | "b";
        at: ActionPoint;
        grow?: Grow[];
        instead?: Connection;
      })
    | null
  >(null);
  // a wire let go on a bus: the card that asks its name there
  const [naming, setNaming] = useState<{
    a: string;
    b: string;
    grow?: Grow[];
    instead?: Connection;
    signal: string;
    bus: string;
    name: string;
    at: ActionPoint;
  } | null>(null);
  const [tool, setTool] = useState<"text" | "rect" | "line" | null>(null); // the diagram's own graphics: armed, then a press places it
  const flow = useReactFlow();
  const store = useStoreApi<CanvasNode, Wire>();
  const root = useRef<HTMLDivElement>(null);
  const [wire, setWire] = useState<Connection | null>(null);
  const [quick, setQuick] = useState(false);
  const [gestures, setGestures] = useState(false); // the list behind the "?"

  // biome-ignore lint/correctness/useExhaustiveDependencies: another model shows: it goes with the one it was asked for
  useEffect(() => setNaming(null), [model.name]);

  /** Beside the port at `path`: where a wire let go on it asks. */
  const beside = (path: string): ActionPoint => {
    const end = portOf(model, path);
    const r =
      end &&
      document
        .querySelector(
          `.react-flow__node[data-id="${end.part.name}"] .react-flow__handle[data-handleid="${end.port.id}"]`,
        )
        ?.getBoundingClientRect();
    const box = root.current!.getBoundingClientRect();
    return { x: (r?.right ?? box.left) + 6, y: (r?.top ?? box.top) - 10 };
  };
  /** The box round the selected wire and its two parts, on the screen. */
  const aroundWire = () => {
    const edge = edges.find((e) => e.selected);
    const drawn = [...root.current!.querySelectorAll<HTMLElement>(".react-flow__node, .react-flow__edge")]
      .filter((el) => edge && [edge.id, edge.source, edge.target].includes(el.dataset.id!))
      .map((el) => el.getBoundingClientRect());
    if (!drawn.length) return undefined;
    const most = (side: "left" | "top" | "right" | "bottom", of: typeof Math.min) => of(...drawn.map((r) => r[side]));
    return {
      left: most("left", Math.min),
      top: most("top", Math.min),
      right: most("right", Math.max),
      bottom: most("bottom", Math.max),
    };
  };
  /** Asks the name of the wire a-b where one end is a bus: the signal's own, till another is typed. */
  const nameInBus = (a: string, b: string, grow?: Grow[], instead?: Connection): boolean => {
    const into = intoBus(model, a, b);
    if (into)
      setNaming({
        ...{ a, b, grow, instead, ...into },
        ...{
          name: into.signal
            .split(".")
            .at(-1)!
            .replace(/\[[^\]]*\]$/, ""),
          at: beside(into.bus),
        },
      });
    return !!into;
  };
  /** Element `i` of this end is picked. When the other end is an array too, its element is asked next. */
  const picked = (i: number, grow = pick?.grow ?? []) => {
    if (!pick) return;
    const a = pick.end === "a" ? `${pick.a}[${i}]` : pick.a,
      b = pick.end === "b" ? `${pick.b}[${i}]` : pick.b;
    const { instead } = pick;
    const next = pick.end === "b" ? arrayEnd(without(model, instead), pick.a) : null;
    if (next) setPick({ ...next, a, b, end: "a", at: pick.at, grow, instead });
    else if (!nameInBus(a, b, grow, instead)) void actions.wire(a, b, grow, instead);
  };
  const dropped = (dragged: CanvasNode[]) => {
    const moves = dragged.flatMap((n): [string, Placement][] => {
      const part = model.components.find((c) => c.name === n.id);
      if (!part) return [];
      const [x, y] = centreFor(part, n.position);
      return [[part.name, { ...part.placement, x: snap(x), y: snap(y) }]];
    });
    const drawings = dragged.filter((n) => n.type === "drawing");
    if (!drawings.length) return actions.move(moves);
    // all of them go as far as the first part does, which goes from point to point of the grid
    const part = model.components.find((c) => c.name === moves[0]?.[0])?.placement;
    const { position, data } = drawings[0]!;
    const { left, top } = canvasBox(data.g);
    const [dx, dy] = part
      ? [moves[0]![1].x - part.x, moves[0]![1].y - part.y]
      : [snap(position.x, STEP) - snap(left, STEP), snap(position.y, STEP) - snap(top, STEP)];
    const by: Xy = toUnits(dx, dy);
    if (!dx && !dy) relay(); // back where it was: the model says nothing new
    return actions.move(moves, dx || dy ? drawings.map((n) => [drawingAt(n.id)!, by]) : []);
  };

  // --- what the model draws ---
  const plates = useMemo(() => plated(model.connectors), [model.connectors]);
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [laid, relay] = useReducer((n: number) => n + 1, 0);
  // the view is fitted to a model that opens with something on it, and after an Arrange that pushed a drawing out of it;
  // else it is the user's. Asked for as soon as the canvas has the model's nodes, the first is done before they show: a
  // click on a part is where the part stays
  const fit = useRef({ of: "", due: false });
  // of an Arrange pressed with all of the drawing in view: "asked" once it is written, "built" with nodes made of that
  const arrangement = useRef<"" | "asked" | "built">("");
  const allInView = useCallback(() => {
    const { width, height, transform } = store.getState();
    const [left, top, zoom] = transform;
    const box = flow.getNodesBounds(flow.getNodes());
    const [x, y] = [left + box.x * zoom, top + box.y * zoom];
    return x >= -1 && y >= -1 && x + box.width * zoom <= width + 1 && y + box.height * zoom <= height + 1;
  }, [flow, store]);
  useEffect(() => {
    if (arrangement.current === "built") {
      arrangement.current = "";
      if (!allInView()) void flow.fitView({ padding: 0.25, maxZoom: 1, duration: 200 });
    }
    if (!fit.current.due || !nodes.length) return;
    fit.current.due = false;
    void flow.fitView({ padding: 0.25, maxZoom: 1 });
  }, [nodes, flow, allInView]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `laid` asks for the nodes where the model has them
  useEffect(() => {
    const wired = new Set(model.connections.flatMap((c) => [c.a, c.b]));
    // a node keeps its size: one without `measured` is hidden until measured again, and a double-click's second press
    // (a click selects) would land on the pane
    setNodes((prev) => [
      ...drawingNodes(model, selection),
      ...model.components.map((part): PartNode => {
        const [x, y] = topLeft(part);
        // drawn as declared: an array as a stack, a conditional dashed with its condition, faded when it is off
        const as = [
          part.dims && "part-array",
          part.condition && "part-cond",
          part.condition?.on === false && "part-off",
        ]
          .filter(Boolean)
          .join(" ");
        return {
          id: part.name,
          type: "part",
          position: { x, y },
          ...(as ? { className: as } : {}),
          measured: prev.find((n) => n.id === part.name)?.measured,
          style: { "--ink": domainColor(domainOf(part.class)) } as CSSProperties,
          selected: selection.includes(part.name),
          data: {
            part,
            icon: placedIcon(part),
            connectors: inked(part.class, isConnector(part) ? inside(plates, part) : plates),
            wired,
          },
        };
      }),
    ]);
    if (fit.current.of !== model.name)
      fit.current = { of: model.name, due: !!(model.components.length || model.diagram?.length) };
    if (arrangement.current === "asked") arrangement.current = "built";
  }, [model, plates, selection, laid]);

  const edges = useMemo<Wire[]>(() => {
    const out: Wire[] = [];
    for (const c of model.connections) {
      let [a, b] = [c.a, c.b];
      const ea = endOf(model, a);
      const eb = endOf(model, b);
      // a causal wire is drawn from what feeds it, where a branch of it starts too: an output, or an input of the model's
      // own seen from inside. A signal of a bus goes the way its other end does
      const feeds = (e: typeof ea) => !!e && e.kind === (e.inside ? "input" : "output");
      const takes = (e: typeof ea) => !!e && e.kind === (e.inside ? "output" : "input");
      const flipped =
        (takes(ea) && (feeds(eb) || eb?.kind === "expandable")) || (ea?.kind === "expandable" && feeds(eb));
      if (flipped) [a, b] = [b, a];
      const pa = split(a);
      const pb = split(b);
      if (pa.part === pb.part && c.a.includes("[")) continue; // R[1].n to R[2].p: inside the array's stack
      const off = (part: string) => model.components.find((p) => p.name === part)?.condition?.on === false;
      const { kind, color } = wireLook(model, plates, a, b);
      // u[2] of an array port (a loop's u[i]) is drawn to the port u, and a bus's signal to the bus
      const points = c.points && (flipped ? [...c.points].reverse() : c.points);
      // of a pin that a board has twice, the one nearest to where the wire comes from
      const handle = (path: string, own: string, other: string, next?: WirePoint) => {
        const port = portOf(model, path)?.port.id ?? split(path).port.replace(/\[[^\]]*\]$/, "");
        const part = model.components.find((p) => p.name === own);
        const from = model.components.find((p) => p.name === other)?.placement;
        return part ? nearestPlace(part, port, next ?? [from?.x ?? 0, from?.y ?? 0]) : port;
      };
      const sourceHandle = handle(a, pa.part, pb.part, points?.[0]);
      const targetHandle = handle(b, pb.part, pa.part, points?.at(-1));
      // wires share a line out of a port only where they are of the same element, or the same signal
      const named = (path: string, part: string, handle: string) =>
        path === handlePath(model, part, handle) ? undefined : path;
      out.push({
        id: `${c.a}|${c.b}`,
        type: "wire",
        ...(off(pa.part) || off(pb.part) ? { className: "part-off" } : {}), // a conditional part's wires go with it
        source: pa.part,
        sourceHandle,
        target: pb.part,
        targetHandle,
        selected: wire?.a === c.a && wire.b === c.b,
        data: {
          ...(points ? { points } : {}),
          wire: c,
          flipped,
          kind,
          missing: !ea || !eb,
          ...(color ? { color } : {}),
          sourceName: named(a, pa.part, sourceHandle),
          targetName: named(b, pb.part, targetHandle),
        },
      });
    }
    return out;
  }, [model, plates, wire]);
  // --- interaction ---
  const onNodesChange = useCallback(
    (changes: NodeChange<CanvasNode>[]) => setNodes((n) => applyNodeChanges(changes, n)),
    [],
  );
  useEffect(() => {
    // of React Flow's own view, which it keeps while another tab hides the diagram
    actions.centre.current = (at) => {
      const { width, height, transform } = store.getState();
      const [x, y, zoom] = transform;
      const mid = { x: snap((width / 2 - x) / zoom), y: snap((height / 2 - y) / zoom) };
      if (flow.getNodes().length) return at ?? mid;
      // An empty diagram shows nothing of where the model's middle is, and a new one's view has it in its corner: the
      // view's middle becomes the model's, and the first part stays where it was put in the view. A connector then
      // stands on the icon at the side it was put nearest to (#986).
      void flow.setViewport({ x: width / 2, y: height / 2, zoom });
      return at ? { x: snap(at.x - mid.x), y: snap(at.y - mid.y) } : { x: 0, y: 0 };
    };
    return () => {
      actions.centre.current = null;
    };
  }, [actions, store, flow]);
  const place = (cls: string, at?: { x: number; y: number }, dropped = false) =>
    void actions.place(cls, at, dropped).then((name) => name && api.select([name]));

  const onDrop = (e: DragEvent) => {
    const cls = e.dataTransfer.getData(DRAG_TYPE);
    if (!cls) return;
    if (locked) return void (e.preventDefault(), actions.say(api.readOnly!, true));
    e.preventDefault();
    // an example, a partial model, a type (#170): in the Library to be opened; a connector of an Interfaces package is
    // one of the parts, and placed
    if (opensOnly(cls) && !classes.names.includes(cls))
      return actions.say(say("articula.msg.not-a-part", { cls: short(cls) }).title, true);
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    place(cls, { x: snap(p.x), y: snap(p.y) }, true);
  };

  // --- the wires ---
  const pathFor = (nodeId: string, handle: string | null | undefined) => handlePath(model, nodeId, handle);
  /** The two ends `c` joins, as a connect(…) names them: a branch begins at the element or the signal of its wire. */
  const ends = (c: NamedConnection): [string, string] => [
    c.sourceName ?? pathFor(c.source, c.sourceHandle),
    c.targetName ?? pathFor(c.target, c.targetHandle),
  ];
  /** The same with an end of `edge` moved to the port of `c` that the wire has not: the end that stayed keeps its words. */
  const movedEnds = (edge: Wire, c: PortPair): [string, string] => {
    const { wire, flipped } = edge.data!;
    const [from, to] = flipped ? [wire.b, wire.a] : [wire.a, wire.b];
    const at = (nodeId: string, handle: string | null) => {
      if (nodeId === edge.source && handle === edge.sourceHandle) return from;
      return nodeId === edge.target && handle === edge.targetHandle ? to : pathFor(nodeId, handle);
    };
    return [at(c.source, c.sourceHandle), at(c.target, c.targetHandle)];
  };
  const wireOf = (id?: string) => edges.find((e) => e.id === id);
  const check = (c: NamedConnection, origin?: WireOrigin) => {
    // let go on the port it was pulled from: the pull is given up, with no words
    if (c.source === c.target && portAt(c.sourceHandle ?? "") === portAt(c.targetHandle ?? "")) return "";
    const moved = wireOf(origin?.moved);
    const [a, b] = moved ? movedEnds(moved, c) : ends(c);
    // the wire whose end is moved is not in the way of where it goes
    const others = without(model, moved?.data?.wire);
    return wireError(model, a, b) ?? (hasWire(others, a, b) ? "those two are already wired" : null);
  };
  /** A wire from `a` to `b`: a new one, `instead` of the one whose end was moved there, or a `branch` of one. */
  const join = (a: string, b: string, { instead, branch }: { instead?: Connection; branch?: Connection } = {}) => {
    // an array port (MultiSum's u[nu]): which element, or a new one (gap 05)
    const there = without(model, instead);
    let ea = arrayEnd(there, a);
    const eb = arrayEnd(there, b);
    // a branch of a wire of whole arrays is one too: what that wire holds at its own end is not in the way
    if (branch && ea?.whole) ea = { ...ea, taken: {} };
    if ((ea || eb) && !wholeVectors(ea, eb))
      return setPick({ a, b, instead, end: eb ? "b" : "a", ...(eb ?? ea)!, at: beside(eb ? b : a) });
    if (nameInBus(a, b, undefined, instead)) return;
    if (instead) void actions.wire(a, b, undefined, instead);
    else void api.connect(a, b).then((why) => actions.say(why ?? "", !!why));
  };
  /** Where a wire ends on a port: the middle of its handle. */
  const endAt = (part: string, handle?: string | null): [number, number] => {
    const { positionAbsolute: at, handleBounds } = flow.getInternalNode(part)!.internals;
    const on = [...(handleBounds?.source ?? []), ...(handleBounds?.target ?? [])].find((h) => h.id === handle)!;
    return [Math.round(at.x + on.x + on.width / 2), Math.round(at.y + on.y + on.height / 2)];
  };
  const wires = useCanvasWires<Wire>({
    edges,
    wire: ({ data }) => ({
      kind: data!.kind,
      color: data!.missing ? undefined : data!.color,
      bends: data!.points,
      sourceName: data!.sourceName,
      targetName: data!.targetName,
      look: data!.missing ? "wire-missing" : "",
    }),
    check,
    locked,
    make: (c, origin) => join(...ends(c), { branch: wireOf(origin?.branchOf)?.data?.wire }),
    move: (edge, c) => join(...movedEnds(edge, c), { instead: edge.data!.wire }),
    // The kit says the corners between the ports. The class's Line has the ports at its ends too: read without them, its
    // first and last corner would pass for them
    bend: ({ data, source, sourceHandle, target, targetHandle }, bends) => {
      const corners = bends.map(([x, y]): [number, number] => [snap(x), snap(y)]);
      const line = [endAt(source, sourceHandle), ...corners, endAt(target, targetHandle)];
      return actions.bend(data!.wire, data!.flipped ? line.reverse() : line);
    },
    remove: ({ data }) => {
      setWire(null);
      void actions.remove([], [data!.wire]);
    },
    refused: (why) => actions.say(why, true),
    pulled: (from, onto) => {
      const a = pathFor(from.nodeId, from.handleId);
      const b = onto ? pathFor(onto.nodeId, onto.handleId) : "";
      // a pull from a "target" handle has the ends the other way round
      return b && from.type === "target" ? wireLook(model, plates, b, a) : wireLook(model, plates, a, b);
    },
    obstacle: (n) => n.type === "part", // a frame round some parts, or a drawing, is no obstacle
  });

  /** Every chosen part to where `to` puts it, as one step. */
  const moveSelected = useCallback(
    (to: (now: Placement) => Partial<Placement>) =>
      actions.move(
        model.components
          .filter((c) => selection.includes(c.name) && !c.picture) // a board's drawing doesn't turn
          .map((part) => [part.name, { ...part.placement, ...to(part.placement) }]),
      ),
    [selection, model.components, actions],
  );
  const rotateSelected = useCallback((cw: boolean) => moveSelected((now) => rotatePlacement(now, cw)), [moveSelected]);
  const flipSelected = useCallback(
    (axis: "x" | "y") => moveSelected((now) => flipPlacement(now, axis)),
    [moveSelected],
  );

  const duplicateSelected = useCallback(async () => {
    if (!selection.length) return;
    const made = await actions.duplicate(selection);
    if (made.length) api.select(made);
  }, [selection, actions, api]);

  const deleteSelected = useCallback(() => {
    // what is picked may have gone with a change from outside: with none of it left there is nothing to delete (#666)
    const parts = selection.filter((s) => model.components.some((c) => c.name === s)),
      wires = model.connections.filter((c) => wire?.a === c.a && wire.b === c.b),
      drawings = selection.map(drawingAt).filter((at): at is number => at !== null && model.drawn?.[at] !== undefined);
    if (parts.length || wires.length || drawings.length) void actions.remove(parts, wires, drawings);
    else api.select([]);
    setWire(null);
  }, [wire, selection, model, actions, api]);

  useCanvasHotkeys(
    {
      hasSelection: Boolean(selection.length || wire),
      onInsert: () => (locked ? actions.say(api.readOnly!, true) : !quick && setQuick(true)),
      onRotateCW: () => void rotateSelected(true),
      onRotateCCW: () => void rotateSelected(false),
      onFlipH: () => void flipSelected("x"),
      onFlipV: () => void flipSelected("y"),
      onDuplicate: () => void duplicateSelected(),
      onDelete: deleteSelected,
      onHelp: () => setGestures((open) => !open),
      // nothing picked: the key goes on, and closes the docs window beside the diagram
      onEscape: () => {
        if (!wire && !selection.length) return false;
        setWire(null);
        api.select([]);
      },
    },
    front,
  );

  // the text of the diagram that is typed over. The field is the person's until Enter, Escape or a press elsewhere:
  // it doesn't go with a reading of the class that moves the text, words it anew or doesn't have it
  const [held, setHeld] = useState<(TextThere & { model: string; key: number }) | null>(null);
  const opened = useRef(0);
  const here = held?.model === model.name ? textNow(model, held) : undefined;
  if (held && held.model !== model.name) setHeld(null);
  else if (held && here && (here.at !== held.at || here.words !== held.words)) setHeld({ ...held, ...here });
  const rewording = here ? drawingId(here.at) : null;
  const reword = (mine: number, text: string | null) => {
    // the field stays until the model says the new words, so that the old ones don't show again
    const close = () => setHeld((now) => (now?.key === mine ? null : now));
    if (text === null) return close();
    if (here) return void actions.redraw(here.at, { text }).finally(close);
    actions.say(say("articula.msg.draw-gone", { name: "that drawing" }).title, true);
    close();
  };
  /** Where the field stands: the middle of the text, with its node where a drag has it by now. */
  const fieldAt = (g: ArtGraphic): Xy => {
    const box = canvasBox(g);
    const { x, y } = nodes.find((n) => n.id === rewording)?.position ?? { x: box.left, y: box.top };
    return [x + box.width / 2, y + box.height / 2];
  };
  // Arrange (the Edit menu, Ctrl K and the stage's key): the diagram as it is drawn, and what that changes of the class
  const arranging = useRef(() => {});
  arranging.current = () => {
    if (locked || !front) return;
    const zoom = flow.getZoom();
    const blocks = model.components.flatMap((part): Drawn["blocks"][number][] => {
      const node = flow.getInternalNode(part.name);
      const shown = root.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(part.name)}"]`);
      const plate = shown?.querySelector(".plate");
      const { width, height } = node?.measured ?? {};
      if (!node || !shown || !plate || !width || !height) return [];
      const { x, y } = node.internals.positionAbsolute;
      const [box, card] = [shown.getBoundingClientRect(), plate.getBoundingClientRect()];
      const { source, target } = node.internals.handleBounds ?? {};
      // a port of no direction is a source and a target in one place: it is one port
      const ports = new Map(
        [...(source ?? []), ...(target ?? [])].map((h) => [
          h.id!,
          {
            id: h.id!,
            side: h.position,
            x: Math.round(h.x + h.width / 2),
            y: Math.round(h.y + h.height / 2),
          },
        ]),
      );
      return [
        {
          id: part.name,
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height),
          card: {
            x: Math.round((card.left - box.left) / zoom),
            width: Math.round(card.width / zoom),
            height: Math.round(card.height / zoom),
          },
          ports: [...ports.values()],
        },
      ];
    });
    // a part not measured yet: nothing is arranged round a part that isn't there
    if (blocks.length < model.components.length) return;
    const plan = arrangePlan(model, {
      blocks,
      wires: edges.map((e) => ({
        id: e.id,
        source: e.source,
        sourceHandle: e.sourceHandle ?? "",
        target: e.target,
        targetHandle: e.targetHandle ?? "",
        wire: e.data!.wire,
        flipped: e.data!.flipped,
      })),
    });
    if (!plan) return;
    const whole = allInView();
    void actions.arrange(plan).then(() => {
      if (!whole) return;
      arrangement.current = "asked";
      relay();
    });
  };
  useEffect(() => {
    const on = () => arranging.current();
    addEventListener("articula:arrange", on);
    return () => removeEventListener("articula:arrange", on);
  }, []);
  const changing = useMemo(
    () => ({
      locked,
      open: !locked && selection.length === 1 && drawingAt(selection[0]!) !== null ? selection[0]! : null,
      rewording,
      reshape: (id: string, points: Xy[]) => actions.redraw(drawingAt(id)!, { points }),
    }),
    [locked, selection, rewording, actions],
  );

  // React Flow hands these to every part and wire: one that is new at a render draws them all again, at each move of a
  // dragged part. So they stay the same, and read what the last render had
  const pressed = useRef<Presses>(null!);
  pressed.current = {
    onNodeClick: (e, n) => {
      // the store is the one source of what is selected; a click says what changes
      setWire(null);
      api.select(
        e.ctrlKey || e.metaKey
          ? selection.includes(n.id)
            ? selection.filter((s) => s !== n.id)
            : [...selection, n.id]
          : [n.id],
      );
      if (n.type === "part") onOpen(n.id);
    },
    onNodeDoubleClick: (_, n) => {
      if (n.type === "part") return onEdit(n.id);
      const at = drawingAt(n.id);
      const words = at === null ? undefined : model.drawn?.[at];
      if (locked || words === undefined || n.data.g.t !== "Text") return;
      setHeld({ at: at!, words, g: n.data.g, model: model.name, key: ++opened.current });
    },
    onEdgeClick: (_, e) => {
      const c = model.connections.find((w) => `${w.a}|${w.b}` === e.id);
      setWire(c ?? null);
      api.select([]);
    },
  };
  const [presses] = useState<Presses>(() => ({
    onNodeClick: (e, n) => pressed.current.onNodeClick(e, n),
    onNodeDoubleClick: (e, n) => pressed.current.onNodeDoubleClick(e, n),
    onEdgeClick: (e, edge) => pressed.current.onEdgeClick(e, edge),
  }));

  const selectedWire = wire ? `${wire.a} - ${wire.b}` : undefined;
  const latest = useRef(actions);
  latest.current = actions;
  const wireKey = wire ? `${wire.a}|${wire.b}` : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const plan = useCallback((cls: string) => latest.current.planSplice(wire!, cls), [wireKey]);
  const refused = useCallback((why: string) => latest.current.say(why, true), []);

  return (
    <div
      ref={root}
      className={tool ? "canvas placing" : "canvas"}
      tabIndex={0}
      onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
      onDrop={onDrop}
      data-testid="canvas"
      {...wires.canvas}
    >
      <Changing.Provider value={changing}>
        <CanvasWires wires={wires}>
          <ReactFlow<CanvasNode, Wire>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            connectionMode={ConnectionMode.Loose}
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            nodesDraggable={!locked}
            proOptions={{ hideAttribution: true }}
            {...wires.flow}
            {...presses}
            onPaneClick={(e) => {
              if (tool) {
                // T, ▭ or ╱ armed: the press places it
                const at = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
                setWire(null);
                void actions
                  .draw(tool, ...toUnits(at.x, at.y))
                  .then((made) => made !== null && api.select([drawingId(made)]));
                setTool(null);
                return;
              }
              setWire(null);
              api.select([]);
              actions.say("");
            }}
            // a drag of a chosen part takes the other chosen ones along, and so does a drag of the box around them
            onNodeDragStop={(_, __, dragged) => void dropped(dragged)}
            onSelectionDragStop={(_, dragged) => void dropped(dragged)}
            // the box drawn with Shift chooses for real: Delete, R and Ctrl D go by the store's choice
            onSelectionEnd={() => {
              setWire(null);
              api.select(
                flow
                  .getNodes()
                  .filter((n) => n.selected)
                  .map((n) => n.id),
              );
            }}
          >
            <Background />
            <MiniMap
              pannable
              zoomable
              ariaLabel="Overview of the diagram: click or drag to move the view"
              nodeColor={overviewFill}
              nodeStrokeColor={overviewStroke}
              nodeStrokeWidth={3}
              nodeBorderRadius={2}
              maskColor="var(--surface-float)"
              maskStrokeColor="var(--line-ink)"
              maskStrokeWidth={1}
            />
            <CanvasTools gestures={GESTURES} open={gestures} onOpen={setGestures} />
            {typeof actions.live === "object" && (
              <DiagramPeers
                live={actions.live}
                model={model.name}
                picked={wire ? [...selection, `wire:${wire.a}|${wire.b}`] : selection}
                wrap={root}
              />
            )}
            <Panel position="bottom-left" className="diagram-tools nodrag nopan">
              {(
                [
                  ["text", "T", "Text on the diagram"],
                  ["rect", "▭", "Rectangle"],
                  ["line", "╱", "Line"],
                ] as const
              ).map(([t, glyph, what]) => (
                <Key
                  key={t}
                  size="sm"
                  aria-pressed={tool === t}
                  disabled={locked}
                  title={api.readOnly ?? `${what}: then a click on the diagram`}
                  aria-label={what}
                  onClick={() => setTool(tool === t ? null : t)}
                >
                  {glyph}
                </Key>
              ))}
            </Panel>
            {held && (
              // beside the nodes: a reading that leaves out its node, or numbers it anew, leaves the field as it is
              <EdgeLabelRenderer>
                <Reword
                  key={held.key}
                  g={here?.g ?? held.g}
                  at={fieldAt(here?.g ?? held.g)}
                  onDone={(words) => reword(held.key, words)}
                />
              </EdgeLabelRenderer>
            )}
          </ReactFlow>
        </CanvasWires>
      </Changing.Provider>
      {!locked && !model.components.length && !model.diagram?.length && <EmptyCanvas add="a part" />}
      {actions.notice.failed && (
        <p className="notice" role="alert">
          {actions.notice.text}
        </p>
      )}
      {pick && (
        <ActionMenu
          key={pick[pick.end]}
          open
          aria-label={`Element of ${pick[pick.end]}`}
          point={pick.at}
          restoreFocusTo={root.current}
          onClose={() => setPick((p) => (p === pick ? null : p))} // not the picker a choice has just opened
          subtitle={`Connect ${pick.end === "b" ? pick.a : pick.b} to ${pick[pick.end]}[ ]`}
          entries={[
            ...Array.from({ length: pick.n }, (_, k): MenuEntry => {
              const i = k + 1,
                other = pick.taken[i];
              // an input takes one wire; what goes out of an output's element may go to more than one
              const closed = !!other && !pick.feeds;
              return {
                id: `e${i}`,
                label: `${split(pick[pick.end]).port}[${i}]`,
                disabled: closed,
                why: closed ? other : undefined,
                meta: closed ? undefined : (other ?? "free"),
                run: () => picked(i),
              };
            }),
            // a size that is `final` can't be given: the elements there are, and no more. One that is an expression
            // (nu = nIn) is the model's, and a wire to the whole array holds it too: no grow over either. A first question
            // answered "+" leaves the second its own
            ...(pick.held
              ? []
              : [
                  {
                    id: "grow",
                    label: `+ ${split(pick[pick.end]).port}[${pick.n + 1}]`,
                    meta: pick.sizedBy || pick.whole ? undefined : `${pick.param} = ${pick.n + 1}`,
                    disabled: !!pick.sizedBy || !!pick.whole,
                    why: pick.whole
                      ? `${split(pick[pick.end]).port} is wired whole`
                      : pick.sizedBy && `${pick.param} = ${pick.sizedBy}: change ${pick.sizedBy}`,
                    run: () =>
                      picked(pick.n + 1, [...(pick.grow ?? []), { part: pick.part, param: pick.param, n: pick.n + 1 }]),
                  },
                ]),
          ]}
        />
      )}
      {naming && (
        <BusName
          key={`${naming.a}|${naming.b}`}
          model={without(model, naming.instead)}
          {...naming}
          onName={(name, joins) => {
            const { a, b, grow, instead } = naming;
            // somebody else took the name meanwhile: asked again, and the card says what it is now
            void actions
              .wireAs(name, joins, a, b, grow, instead)
              .then((done) => done || setNaming({ ...naming, name }));
          }}
          onClose={() => setNaming((n) => (n === naming ? null : n))}
        />
      )}
      {quick && (
        <QuickAdd
          omc={api.omc}
          index={classes}
          model={model?.name}
          wire={selectedWire}
          plan={plan}
          onPlace={place}
          onRefused={refused}
          at={root.current?.getBoundingClientRect()}
          around={aroundWire()}
          onClose={() => (setQuick(false), root.current?.focus())}
        />
      )}
    </div>
  );
}

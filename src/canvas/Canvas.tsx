// The acausal diagram: parts on @xyflow/react with the shared Compact plate, icon
// and port rendering. Acausal wires have no direction, causal ones run output to input with an
// arrow; a wire the rules refuse says why in words and is never drawn. Every edit goes to the store.

import {
  Background,
  BaseEdge,
  ConnectionMode,
  MarkerType,
  ReactFlow,
  applyNodeChanges,
  useReactFlow,
  useStore,
  useStoreApi,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
  MiniMap,
  Panel,
} from "@xyflow/react";
import { Key } from "@paperboatlab/ui";
import {
  flipPlacement,
  orthoPoints,
  rotatePlacement,
  roundedPolyline,
  squareUp,
  useCanvasHotkeys,
  type BlockDef,
  type Connectors,
  type IconDef,
  type Point as WirePoint,
  type WireRoute,
} from "@paperboatlab/ui/canvas";
import {
  CanvasTools,
  CompactBlock,
  EmptyCanvas,
  nodeGeometry,
  routeFromNodeLookup,
  SNAP,
  useWireBends,
  WireDragContext,
  type WireDrag,
} from "@paperboatlab/ui/canvas";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from "react";
import type { ClassIndex } from "../library/classIndex.ts";
import { DRAG_TYPE } from "../library/Library.tsx";
import type { ComponentInst, Connection, Placement, StudioApi, StudioModel, Xy } from "../model/types.ts";
import { snap, toUnits } from "../store/exprs.ts";
import { arrayEnd, type Grow, wholeVectors } from "../store/plans.ts";
import { ActionMenu, type ActionPoint, type MenuEntry } from "@paperboatlab/ui";
import { intoBus } from "../store/bus.ts";
import type { Actions } from "../store/index.tsx";
import { endOf, isConnector, pathOf, portOf, split, wireError } from "../store/wires.ts";
import { domainColor, domainOf } from "./domain.ts";
import { BusName } from "./BusName.tsx";
import { DiagramPeers } from "./DiagramPeers.tsx";
import { PulledWire, wireLook } from "./PulledWire.tsx";
import { centreFor, placedIcon, sideOf, topLeft } from "./geometry.ts";
import { GESTURES } from "./gestures.ts";
import { QuickAdd } from "./QuickAdd.tsx";
import { canvasBox, Changing, type DrawingNode, DrawingView, STEP } from "./Drawing.tsx";
import { IconArt, mainHue, shown } from "../icon/art.tsx";
import { drawingAt, drawingId } from "../model/drawings.ts";

type PartData = { part: ComponentInst; icon: IconDef; connectors: Connectors; wires: Record<string, number> };
type PartNode = Node<PartData, "part">;
type CanvasNode = PartNode | DrawingNode;
/** `points`: the bends in drawn order (source end first); `wire`: the connection as the model has it. */
type WireData = {
  points?: WirePoint[];
  wire: Connection;
  flipped: boolean;
  kind: string;
  causal: boolean;
  missing: boolean;
  color?: string;
};
type WireEdge = Edge<WireData, "wire">;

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
  const { part, icon, connectors, wires } = data;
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
  const art = part.art && <IconArt art={part.art} icon={icon} place={part.placement} params={params} />;
  const { dims, condition } = part;
  return (
    <>
      <CompactBlock
        id={id}
        def={def}
        params={params}
        selected={selected}
        connectors={connectors}
        wires={wires}
        art={art}
      />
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

/** Save a wire's dragged bends (in the model's a-to-b order). */
/** Every wire's route round the parts (routes.ts), by the wire's id. */
const Routes = createContext<Map<string, WireRoute>>(new Map());
const SetBends = createContext<(wire: Connection, bends: WirePoint[]) => Promise<void>>(() => Promise.resolve());

/** The nodes that wires go round: a frame round some parts is no obstacle. */
const partsOf = <T extends { type?: string }>(all: Map<string, T>) =>
  new Map([...all].filter(([, n]) => n.type === "part"));

function WireView({
  id,
  data,
  selected,
  markerEnd,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
}: EdgeProps<WireEdge>) {
  const setBends = useContext(SetBends);
  const { locked } = useContext(Changing);
  // routed round the parts with the others (port centre to port centre); React Flow's ends until it has measured them
  const route = useContext(Routes).get(id)?.points;
  const from: WirePoint = route?.[0] ?? [sourceX, sourceY];
  const to: WirePoint = route?.[route.length - 1] ?? [targetX, targetY];
  const routed = data?.points
    ? squareUp(from, data.points, to)
    : (route ?? orthoPoints(from, sideOf(sourcePosition), to, sideOf(targetPosition)));
  const { points, handles } = useWireBends(routed, !!selected && !!data && !locked, (bends) =>
    setBends(data!.wire, data!.flipped ? bends.reverse() : bends),
  );
  const path = roundedPolyline(points, 8);
  return (
    <>
      <path d={path} className="wire-casing" />
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={16}
        style={data?.color ? { stroke: data.color } : undefined}
        className={`wire-${data?.kind ?? "signal"}${data?.missing ? " wire-missing" : ""}${selected ? " lit" : ""}`}
      />
      {handles}
    </>
  );
}

const nodeTypes = { part: PartView, drawing: DrawingView };
const edgeTypes = { wire: WireView };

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
  classes: ClassIndex;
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
      })
    | null
  >(null);
  // a wire let go on a bus: the card that asks its name there
  const [naming, setNaming] = useState<{
    a: string;
    b: string;
    grow?: Grow[];
    signal: string;
    bus: string;
    name: string;
    at: ActionPoint;
  } | null>(null);
  const [tool, setTool] = useState<"text" | "rect" | "line" | null>(null); // the diagram's own graphics: armed, then a press places it
  const flow = useReactFlow();
  const root = useRef<HTMLDivElement>(null);
  const [wire, setWire] = useState<Connection | null>(null);
  const [quick, setQuick] = useState(false);
  const [gestures, setGestures] = useState(false); // the list behind the "?"
  const [anchor, setAnchor] = useState<string | null>(null);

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
  /** Asks the name of the wire a-b where one end is a bus: that of the signal's port, till another is typed. */
  const nameInBus = (a: string, b: string, grow?: Grow[]): boolean => {
    const into = intoBus(model, a, b);
    if (into)
      setNaming({
        ...{ a, b, grow, ...into },
        ...{ name: split(into.signal).port.replace(/\[[^\]]*\]$/, ""), at: beside(into.bus) },
      });
    return !!into;
  };
  /** Element `i` of this end is picked. When the other end is an array too, its element is asked next. */
  const picked = (i: number, grow = pick?.grow ?? []) => {
    if (!pick) return;
    const a = pick.end === "a" ? `${pick.a}[${i}]` : pick.a,
      b = pick.end === "b" ? `${pick.b}[${i}]` : pick.b;
    const next = pick.end === "b" ? arrayEnd(model, pick.a) : null;
    if (next) setPick({ ...next, a, b, end: "a", at: pick.at, grow });
    else if (!nameInBus(a, b, grow)) void actions.wire(a, b, grow);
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
  const counts = useMemo(() => {
    const out: Record<string, Record<string, number>> = {};
    for (const c of model.connections)
      for (const path of [c.a, c.b]) {
        const { part, port } = split(path);
        (out[part] ??= {})[port] = (out[part][port] ?? 0) + 1;
      }
    return out;
  }, [model.connections]);

  const plates = useMemo(() => plated(model.connectors), [model.connectors]);
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [laid, relay] = useReducer((n: number) => n + 1, 0);
  // the view is fitted once, to a model that opens with something on it; after that it is the user's. Asked for as soon as
  // the canvas has the model's nodes, it is done before they show: a click on a part is where the part stays
  const fit = useRef({ of: "", due: false });
  useEffect(() => {
    if (!fit.current.due || !nodes.length) return;
    fit.current.due = false;
    void flow.fitView({ padding: 0.25, maxZoom: 1 });
  }, [nodes, flow]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `laid` asks for the nodes where the model has them
  useEffect(() => {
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
            connectors: isConnector(part) ? inside(plates, part) : plates,
            wires: counts[part.name] ?? {},
          },
        };
      }),
    ]);
    if (fit.current.of !== model.name)
      fit.current = { of: model.name, due: !!(model.components.length || model.diagram?.length) };
  }, [model, plates, counts, selection, laid]);

  const edges = useMemo<WireEdge[]>(() => {
    const out: WireEdge[] = [];
    for (const c of model.connections) {
      let [a, b] = [c.a, c.b];
      const ea = endOf(model, a);
      const eb = endOf(model, b);
      // a signal of a bus goes the way its other end does
      const flipped =
        (ea?.kind === "input" && (eb?.kind === "output" || eb?.kind === "expandable")) ||
        (ea?.kind === "expandable" && eb?.kind === "output");
      if (flipped) [a, b] = [b, a]; // a causal wire is drawn from its output
      const pa = split(a);
      const pb = split(b);
      if (pa.part === pb.part && c.a.includes("[")) continue; // R[1].n to R[2].p: inside the array's stack
      const off = (part: string) => model.components.find((p) => p.name === part)?.condition?.on === false;
      const { kind, color } = wireLook(model, plates, a, b);
      out.push({
        id: `${c.a}|${c.b}`,
        type: "wire",
        ...(off(pa.part) || off(pb.part) ? { className: "part-off" } : {}), // a conditional part's wires go with it
        source: pa.part,
        // u[2] of an array port (a loop's u[i]) is drawn to the port u, and a bus's signal to the bus
        sourceHandle: portOf(model, a)?.port.id ?? pa.port.replace(/\[[^\]]*\]$/, ""),
        target: pb.part,
        targetHandle: portOf(model, b)?.port.id ?? pb.port.replace(/\[[^\]]*\]$/, ""),
        selected: wire?.a === c.a && wire.b === c.b,
        markerEnd: kind === "signal" ? { type: MarkerType.ArrowClosed, width: 14, height: 14 } : undefined,
        data: {
          ...(c.points ? { points: flipped ? [...c.points].reverse() : c.points } : {}),
          wire: c,
          flipped,
          kind,
          causal: kind === "signal",
          missing: !ea || !eb,
          ...(color ? { color } : {}),
        },
      });
    }
    return out;
  }, [model, plates, wire]);
  // the wire still being pulled: React Flow hands its connection line nothing of the model
  const pulled = useCallback(
    (line: ConnectionLineComponentProps) => <PulledWire {...line} model={model} plates={plates} />,
    [model, plates],
  );

  // every wire routed round the parts, again whenever a part or a port moves (dragged, turned, flipped)
  const store = useStoreApi<CanvasNode, WireEdge>();
  const geometry = useStore((st) => nodeGeometry(partsOf(st.nodeLookup)));
  const routes = useMemo(
    () =>
      routeFromNodeLookup(
        partsOf(store.getState().nodeLookup),
        edges.map((e) => ({
          id: e.id,
          source: e.source,
          sourceHandle: e.sourceHandle ?? "",
          target: e.target,
          targetHandle: e.targetHandle ?? "",
        })),
        { acausal: true },
      ),
    // biome-ignore lint/correctness/useExhaustiveDependencies: geometry is what changes in the lookup (the same Map)
    [edges, geometry, store],
  );

  // --- interaction ---
  const onNodesChange = useCallback(
    (changes: NodeChange<CanvasNode>[]) => setNodes((n) => applyNodeChanges(changes, n)),
    [],
  );
  useEffect(() => {
    // of React Flow's own view, which it keeps while another tab hides the diagram
    actions.centre.current = () => {
      const { width, height, transform } = store.getState();
      const [x, y, zoom] = transform;
      return { x: snap((width / 2 - x) / zoom), y: snap((height / 2 - y) / zoom) };
    };
    return () => {
      actions.centre.current = null;
    };
  }, [actions, store]);
  const place = (cls: string, at?: { x: number; y: number }, dropped = false) =>
    void actions.place(cls, at, dropped).then((name) => name && api.select([name]));

  const onDrop = (e: DragEvent) => {
    const cls = e.dataTransfer.getData(DRAG_TYPE);
    if (!cls) return;
    if (locked) return void (e.preventDefault(), actions.say(api.readOnly!, true));
    e.preventDefault();
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    place(cls, { x: snap(p.x), y: snap(p.y) }, true);
  };

  const pathFor = (nodeId: string, handle: string | null) => {
    const part = model.components.find((c) => c.name === nodeId);
    return part ? pathOf(part, handle ?? "") : `${nodeId}.${handle ?? ""}`;
  };
  const drag = useMemo<WireDrag | null>(
    () =>
      anchor === null
        ? null
        : {
            target: null,
            accepts: (nodeId, handle) => wireError(model, anchor, pathFor(nodeId, handle)) === null,
            why: (nodeId, handle) => wireError(model, anchor, pathFor(nodeId, handle)),
          },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [anchor, model],
  );

  /** Every chosen part to where `to` puts it, as one step. */
  const moveSelected = useCallback(
    (to: (now: Placement) => Partial<Placement>) =>
      actions.move(
        model.components
          .filter((c) => selection.includes(c.name))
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
      onEscape: () => {
        setWire(null);
        api.select([]);
      },
    },
    front,
  );

  // the text of the diagram that is reworded, for as long as it is that one, and says that
  const [held, setHeld] = useState<{ id: string; words?: string } | null>(null);
  const rewording = held && model.drawn?.[drawingAt(held.id)!] === held.words ? held.id : null;
  const changing = useMemo(
    () => ({
      locked,
      open: !locked && selection.length === 1 && drawingAt(selection[0]!) !== null ? selection[0]! : null,
      rewording,
      reshape: (id: string, points: Xy[]) => actions.redraw(drawingAt(id)!, { points }),
      // the field stays until the model says the new words, so that the old ones don't show again
      reword: (id: string, text: string | null) =>
        void (text === null ? Promise.resolve() : actions.redraw(drawingAt(id)!, { text })).finally(() =>
          setHeld(null),
        ),
    }),
    [locked, selection, rewording, actions],
  );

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
      className="canvas"
      tabIndex={0}
      onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
      onDrop={onDrop}
      data-testid="canvas"
    >
      <Changing.Provider value={changing}>
        <SetBends.Provider value={actions.bend}>
          <Routes.Provider value={routes}>
            <WireDragContext.Provider value={drag}>
              <ReactFlow<CanvasNode, WireEdge>
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                connectionLineComponent={pulled}
                onNodesChange={onNodesChange}
                connectionMode={ConnectionMode.Loose}
                connectionRadius={SNAP.connect}
                deleteKeyCode={null}
                zoomOnDoubleClick={false}
                nodesConnectable={!locked}
                nodesDraggable={!locked}
                proOptions={{ hideAttribution: true }}
                onConnectStart={(_, from) => from.nodeId && setAnchor(pathFor(from.nodeId, from.handleId))}
                onConnectEnd={() => setAnchor(null)}
                onConnect={(c) => {
                  const a = pathFor(c.source, c.sourceHandle);
                  const b = pathFor(c.target, c.targetHandle);
                  // an array port (MultiSum's u[nu]): which element, or a new one (gap 05)
                  const ea = arrayEnd(model, a),
                    eb = arrayEnd(model, b);
                  if ((ea || eb) && !wholeVectors(ea, eb)) {
                    setPick({ a, b, end: eb ? "b" : "a", ...(eb ?? ea)!, at: beside(eb ? b : a) });
                    return;
                  }
                  if (nameInBus(a, b)) return;
                  void api.connect(a, b).then((why) => actions.say(why ?? "", !!why));
                }}
                onNodeClick={(e, n) => {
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
                }}
                onNodeDoubleClick={(_, n) => {
                  if (n.type === "part") onEdit(n.id);
                  else if (!locked && n.data.g.t === "Text")
                    setHeld({ id: n.id, words: model.drawn?.[drawingAt(n.id)!] });
                }}
                onEdgeClick={(_, e) => {
                  const c = model.connections.find((w) => `${w.a}|${w.b}` === e.id);
                  setWire(c ?? null);
                  api.select([]);
                }}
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
                  // the parts: a frame round them would cover them
                  nodeColor={(n) =>
                    n.type === "drawing" ? "transparent" : n.selected ? "var(--text)" : "var(--line-strong)"
                  }
                  nodeStrokeColor={(n) => (n.type === "drawing" ? "transparent" : "var(--line-strong)")}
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
              </ReactFlow>
            </WireDragContext.Provider>
          </Routes.Provider>
        </SetBends.Provider>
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
          model={model}
          {...naming}
          onName={(name, joins) => {
            const { a, b, grow } = naming;
            // somebody else took the name meanwhile: asked again, and the card says what it is now
            void actions.wireAs(name, joins, a, b, grow).then((done) => done || setNaming({ ...naming, name }));
          }}
          onClose={() => setNaming((n) => (n === naming ? null : n))}
        />
      )}
      {quick && (
        <QuickAdd
          index={classes}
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

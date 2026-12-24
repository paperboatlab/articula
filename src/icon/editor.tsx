// The icon editor's state: the drawing, what is chosen in it, the tool in hand and the keys. The canvas (IconView,
// the stage) and the tools (IconPanel, the right panel; the canvas's small bar while that panel is closed) are two
// places in the window that share it, so the canvas and the list of layers show the same choice.

import {
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { IconDef, IconPort, Prim } from "@paperboatlab/ui/canvas";
import { commandKey, dialogOpen, moveItems } from "@paperboatlab/ui";
import { useStudio } from "../model/types.ts";
import {
  movePrims,
  removePrimAt,
  sanitizeIconDef,
  type Shape,
  syncPortsWithEntries,
  updatePrimTokens,
} from "./look.ts";

export type Tool = "select" | "line" | "poly" | "rect" | "ellipse" | "arc" | "text" | "pin";

export type IconEditor = {
  /** An example opened read-only: why nothing changes. */
  readOnly: string | undefined;
  /** What the canvas and the tools show: the drawing that isn't saved, else the model's own. */
  draft: IconDef;
  ports: IconPort[];
  /** The chosen shapes' places in `draft.g`, the one just pressed last. */
  picked: number[];
  setPicked: Dispatch<SetStateAction<number[]>>;
  port: string | null;
  setPort: Dispatch<SetStateAction<string | null>>;
  tool: Tool;
  setTool: Dispatch<SetStateAction<Tool>>;
  grid: boolean;
  setGrid: Dispatch<SetStateAction<boolean>>;
  snap: boolean;
  setSnap: Dispatch<SetStateAction<boolean>>;
  /** The shape being drawn, not yet in the drawing. */
  preview: Prim | null;
  previewRef: RefObject<Prim | null>;
  setPreview: (shape: Prim | null) => void;
  /** One change, unsaved until Save. */
  change: (fn: (icon: IconDef) => IconDef) => void;
  /** A move, resize or pin drag under way: shown, and one change when let go (`settle`). */
  drags: (fn: (icon: IconDef) => IconDef) => void;
  settle: () => void;
  patch: (patch: Parameters<typeof updatePrimTokens>[1]) => void;
  duplicate: (which: number[]) => void;
  remove: (which: number[]) => void;
  /** `which` go before the layer now at `to`, both counted from the front, as the list shows them. */
  reorder: (which: number[], to: number) => void;
  dirty: boolean;
  /** A save just went through. */
  saved: boolean;
  save: () => Promise<void>;
};

const Context = createContext<IconEditor | null>(null);

export function useIconEditor(): IconEditor {
  const editor = useContext(Context);
  if (!editor) throw new Error("no icon editor here");
  return editor;
}

/** `active`: the Icon view shows, so its keys count. `failed`: says why a Save didn't go through. */
export function IconEditorProvider({
  active = true,
  failed,
  children,
}: {
  active?: boolean;
  failed?: (e: Error) => void;
  children?: ReactNode;
}) {
  const api = useStudio();
  const ro = api.readOnly; // an example: the icon shows and shapes can be picked, nothing changes
  // the unsaved drawing is the store's (articula#419): it counts as unsaved and stays when the view changes
  const kept = useMemo(
    () => syncPortsWithEntries(api.iconDraft ?? api.model.icon, api.model.entries),
    [api.iconDraft, api.model.icon, api.model.entries],
  );
  // a move, resize or pin drag shows here and goes to the store when let go: not a render of the app each move
  const [moving, setMoving] = useState<IconDef | null>(null);
  const draft = moving ?? kept;
  const [chosen, setPicked] = useState<number[]>([]);
  const [port, setPort] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  const [grid, setGrid] = useState(true);
  const [snap, setSnap] = useState(true);
  const [preview, showPreview] = useState<Prim | null>(null);
  const [saved, setSaved] = useState(false);
  const previewRef = useRef<Prim | null>(null);
  // another model's drawing: nothing of the last one's stays chosen
  const [of, setOf] = useState(api.model.name);
  if (of !== api.model.name) {
    setOf(api.model.name);
    setPicked([]);
    setPort(null);
  }
  // changed by an undo or by somebody else: the same shapes stay chosen, wherever they are now
  const [seen, setSeen] = useState(kept);
  const drew = useRef(false);
  if (seen !== kept) {
    const ids = chosen.map((i) => (seen.g[i] as Shape | undefined)?.id);
    setSeen(kept);
    if (!drew.current && of === api.model.name)
      setPicked(ids.map((id) => kept.g.findIndex((p: Shape) => p.id === id)).filter((i) => i >= 0));
    drew.current = false;
  }
  const picked = chosen.filter((i) => i < draft.g.length);

  useEffect(() => setSaved(false), [api.model.icon, api.model.entries]);

  const setPreview = (shape: Prim | null) => {
    previewRef.current = shape;
    showPreview(shape);
  };
  const drags = (fn: (icon: IconDef) => IconDef) => {
    if (!ro) setMoving((now) => fn(now ?? kept));
  };
  const change = (fn: (icon: IconDef) => IconDef) => {
    if (ro) return;
    drew.current = true;
    api.drawIcon((was) => fn(syncPortsWithEntries(was, api.model.entries)));
  };
  const settle = () => {
    if (!moving) return;
    setMoving(null);
    // dragged back to where it was: nothing drawn
    if (JSON.stringify(moving) !== JSON.stringify(kept)) change(() => moving);
  };
  const patch = (tokens: Parameters<typeof updatePrimTokens>[1]) => {
    if (!picked.length) return;
    change((icon) => ({ ...icon, g: icon.g.map((p, i) => (picked.includes(i) ? updatePrimTokens(p, tokens) : p)) }));
  };
  const duplicate = (which: number[]) => {
    if (ro || !which.length) return;
    const from = [...which].sort((a, b) => a - b);
    const moved = movePrims(draft.g, from, 5, 5);
    change((icon) => ({ ...icon, g: [...icon.g, ...from.map((i) => moved[i]!)] }));
    setPicked(from.map((_, i) => draft.g.length + i));
  };
  const remove = (which: number[]) => {
    if (ro || !which.length) return;
    change((icon) => [...which].sort((a, b) => b - a).reduce(removePrimAt, icon));
    setPicked([]);
  };
  const reorder = (which: number[], to: number) => {
    if (ro) return;
    // the list is front to back, the drawing back to front
    const front = draft.g.map((_, i) => i).reverse();
    const next = moveItems(front, which.map(String), to, String).reverse();
    change((icon) => ({ ...icon, g: next.map((i) => icon.g[i]!) }));
    setPicked(which.map((i) => next.indexOf(i)));
  };
  const save = async () => {
    try {
      await api.setIcon(sanitizeIconDef(draft, api.model.entries));
      setSaved(true);
      setTimeout(() => setSaved(false), 1200);
    } catch (e) {
      failed?.(e as Error);
    }
  };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      // behind a dialog the keys are the dialog's; one the panel or a list has taken (Esc folding it) is done
      if (e.defaultPrevented || dialogOpen()) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key === "Delete" || e.key === "Backspace") && picked.length) {
        e.preventDefault();
        remove(picked);
      } else if (e.key === "Escape") {
        setTool("select");
        setPicked([]);
        setPreview(null);
      } else if (commandKey(e) && e.key.toLowerCase() === "d" && picked.length) {
        e.preventDefault();
        duplicate(picked);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const editor: IconEditor = {
    readOnly: ro,
    draft,
    ports: draft.ports ?? [],
    picked,
    setPicked,
    port,
    setPort,
    tool,
    setTool,
    grid,
    setGrid,
    snap,
    setSnap,
    preview,
    previewRef,
    setPreview,
    change,
    drags,
    settle,
    patch,
    duplicate,
    remove,
    reorder,
    dirty: !!api.iconDraft,
    saved,
    save,
  };
  return <Context.Provider value={editor}>{children}</Context.Provider>;
}

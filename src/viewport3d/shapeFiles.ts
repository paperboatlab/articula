// The meshes a run's shapes are drawn from: the server finds each file as the run ends and gives its bytes
// (GET /api/shape-file), the kit reads them. What can't be drawn is said once, with the shape's name and its address.
import { meshFiles, type MeshFile, type MeshFiles } from "@paperboatlab/ui/stage";
import { useEffect, useMemo, useRef, useState } from "react";
import { say as words } from "../messages.ts";
import type { Shape } from "./shapes.ts";

/** Says a line in the Console. */
export type Say = (text: string, level: "warn" | "error") => void;

async function bring(name: string): Promise<Blob | null> {
  const r = await fetch(`api/shape-file?name=${encodeURIComponent(name)}`);
  if (r.status === 404) return null; // a file the mesh names and that isn't there; the kit says which
  if (!r.ok) throw new Error(((await r.json()) as { error: string }).error);
  return r.blob();
}

/** Whether a mesh has colours of its own, in any part: the shape's is for one that has none. */
export const coloured = (file: MeshFile) => file.parts.some((p) => p.color ?? p.colors ?? p.texture);

type ShapeMessage = "articula.msg.shape-not-drawn" | "articula.msg.shape-drawn-without" | "articula.msg.shape-as-box";

const told = new WeakSet<Shape>();
const boxes = new Set<string>(); // the shapes said to be boxes, once a window: no run changes that

/** The files of `shapes`, a run's: `files` those read so far, by the shape's `file`; `settled` once each is read or can't
 *  be. A new run reads them anew, as a file may have changed. */
export function useShapeFiles(
  shapes: Shape[],
  say?: Say,
): { meshes: MeshFiles; files: ReadonlyMap<string, MeshFile>; settled: boolean } {
  const meshes = useMemo(() => meshFiles({ bring }), [shapes]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => [...new Set(shapes.flatMap((s) => s.file ?? []))], [shapes]);
  const [read, setRead] = useState({ of: names, files: new Map<string, MeshFile>(), left: names.length });
  const tell = useRef(say);
  tell.current = say;
  useEffect(() => {
    let gone = false;
    setRead({ of: names, files: new Map(), left: names.length });
    const once = (s: Shape, id: ShapeMessage, why: string) => {
      if (told.has(s)) return;
      told.add(s);
      const line = words(id, { shape: s.ident, address: s.type, why });
      tell.current?.(line.title, id === "articula.msg.shape-not-drawn" ? "error" : "warn");
    };
    for (const s of shapes)
      if (s.why !== undefined) once(s, "articula.msg.shape-not-drawn", s.why);
      else if (s.box !== undefined && !boxes.has(`${s.ident} ${s.type}`)) {
        boxes.add(`${s.ident} ${s.type}`);
        once(s, "articula.msg.shape-as-box", s.box);
      }
    const held = names.map((name) => {
      const mesh = meshes.hold(name);
      void mesh.ready.then(() => {
        if (gone) return;
        const { file, error } = mesh.now;
        for (const s of shapes.filter((s) => s.file === name))
          if (error) once(s, "articula.msg.shape-not-drawn", error.message);
          else if (file?.missing.length) once(s, "articula.msg.shape-drawn-without", file.missing.join(", "));
        setRead((r) => ({ of: names, files: file ? new Map(r.files).set(name, file) : r.files, left: r.left - 1 }));
      });
      return mesh;
    });
    return () => {
      gone = true;
      for (const mesh of held) mesh.release();
    };
  }, [shapes, names, meshes]);
  // on a new run's first drawing `read` is still the run's before
  const mine = read.of === names;
  return { meshes, files: mine ? read.files : new Map(), settled: mine ? !read.left : !names.length };
}

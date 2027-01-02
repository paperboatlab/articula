// A library class from the card's menu (gap 08): Open shows it read-only, its diagram (the model reader's) or its text
// (omc's list); Duplicate… and Extend… write a class of the user's from it, as New Class does.
import { useEffect, useMemo, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { Canvas } from "../canvas/Canvas.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import type { Actions } from "../store/index.tsx";
import { readModel } from "../store/read.ts";
import { composing, Dialog, Icon, Key, Segmented, Select } from "@paperboatlab/ui";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import type { Workspace } from "../shell/workspace.ts";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, parseValue } from "@paperboatlab/ui/modelica";
import { extension, fileFor, packageOptions, type NewClassSpec } from "../shell/newClass.ts";
import { CodeView } from "../source/CodeView.tsx";
import { NO_PARTS } from "./found.ts";
import { duplicateText, renamed } from "./duplicate.ts";
import { derivation, type Derivation } from "./extend.ts";
import { HELP } from "../shell/docs.ts";

const short = (cls: string) => cls.slice(cls.lastIndexOf(".") + 1);

/** `base`, or base2, base3… : the first `taken` doesn't hold. */
export function freeName(base: string, taken: string[]): string {
  for (let n = 1; ; n++) if (!taken.includes(n === 1 ? base : `${base}${n}`)) return n === 1 ? base : `${base}${n}`;
}

/** What the dialog shows of a copy named `name`: the whole of a short one, else its head, and the `end` that closes
 *  it where one does (a class on one line has none). */
function shownCopy(copy: string, name: string): string {
  const lines = copy.split("\n");
  if (lines.length <= 10) return copy;
  const end = lines.at(-1) === `end ${name};` ? lines.at(-1) : "";
  return `${lines.slice(0, 8).join("\n")}\n  …\n${end}  // ${lines.length} lines, its names made full`;
}

/** The class of an installed library's file: ".../libraries/Modelica 4.1.0+maint.om/Blocks/Nonlinear.mo" is
 *  Modelica.Blocks.Nonlinear, and a package.mo is its folder's package. */
export function classOfLibraryFile(file: string): string {
  const parts = (file.split("/libraries/").pop() ?? file).split("/");
  parts[0] = parts[0].split(" ")[0]; // "Modelica 4.1.0+maint.om": the library's name
  if (parts.at(-1) === "package.mo") parts.pop();
  else parts[parts.length - 1] = parts.at(-1)!.replace(/\.mo$/, "");
  return parts.join(".");
}

/** The class's text as omc lists it, read-only, under a banner that says so and offers Extend…. With `file`, the file
 *  itself (its lines are the ones a stopped run names), at `line`: its text only. */
export function LibraryClass({
  omc,
  cls,
  file,
  line,
  settings,
  appTheme,
  onDuplicate,
  onExtend,
  onClose,
}: {
  omc: OmcCalls;
  cls: string;
  file?: string;
  line?: number;
  settings: EditorSettings;
  appTheme: "light" | "dark";
  onDuplicate: () => void;
  onExtend: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [view, setView] = useState<"diagram" | "text">("text");
  const [model, setModel] = useState<StudioModel | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  // no Extend… where Modelica takes nothing over from the class
  const [sealed, setSealed] = useState("");
  useEffect(() => {
    if (file) return;
    let live = true;
    derivation(omc, cls).then(
      (d) => live && setSealed(d.by ? "" : cls),
      () => undefined,
    );
    return () => void (live = false);
  }, [omc, cls, file]);
  useEffect(() => {
    let live = true;
    setText(null);
    setModel(null);
    const read = file
      ? omc.op<{ text: string }>("read_file", { file }).then((r) => r.text)
      : omc.call(`list(${cls})`).then((a) => atom(parseValue(a)));
    read.then(
      (t) => live && setText(t),
      (e: Error) => live && setText(`// ${e.message}`),
    );
    if (!file)
      void readModel(omc, cls, undefined, new Map()).then(
        (m) => live && setModel(m),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [omc, cls, file]);
  // the diagram is the canvas, read-only as an example's is: it selects and pans, every edit is refused with these words
  const why = `${short(cls)} is a library class: it opens read-only. Duplicate it to change it`;
  const api = useMemo(
    () =>
      model &&
      ({
        model,
        selection,
        readOnly: why,
        omc,
        status: { state: "ready" },
        select: (names: string[]) => setSelection(names),
        connect: async () => why,
        setParam: async () => undefined,
      } as unknown as StudioApi),
    [model, selection, omc, why],
  );
  const actions = useMemo(
    () =>
      ({
        notice: { text: "" },
        say: () => undefined,
        move: async () => undefined,
        bend: async () => undefined,
        remove: async () => undefined,
        centre: { current: null },
        place: async () => "",
        planSplice: async () => ({ why }),
        draw: async () => undefined,
        wire: async () => undefined,
      }) as unknown as Actions,
    [why],
  );
  return (
    <div className="lib-class">
      <div className="example-banner" role="note" aria-label={`${short(cls)}: a library class, read-only`}>
        <p>
          <Icon name="lock" className="example-banner-mark" />
          <b>{short(cls)}</b>{" "}
          <span>
            {file ? `${file.split("/libraries/").pop()}${line ? `:${line}` : ""}` : cls}: a library{" "}
            {file ? "file" : "class"}, read-only. A change goes to a model of yours.
          </span>
        </p>
        {!file && (
          <>
            <Key size="sm" onClick={onDuplicate}>
              Duplicate…
            </Key>
            {sealed !== cls && (
              <Key size="sm" onClick={onExtend}>
                Extend…
              </Key>
            )}
            <Segmented<"diagram" | "text">
              label="View"
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: "diagram", label: "Diagram" },
                { value: "text", label: "Text" },
              ]}
            />
          </>
        )}
        <Key size="sm" kind="quiet" onClick={onClose}>
          Close
        </Key>
      </div>
      {view === "diagram" && !file ? (
        api ? (
          <div className="lib-canvas" data-f1-class={model!.components.find((c) => selection.includes(c.name))?.class}>
            <ReactFlowProvider>
              <Canvas
                api={api}
                actions={actions}
                classes={NO_PARTS}
                onOpen={() => undefined}
                onEdit={() => undefined}
              />
            </ReactFlowProvider>
          </div>
        ) : (
          <p className="stage-empty">
            <span>Reading {short(cls)}…</span>
          </p>
        )
      ) : text === null ? (
        <p className="stage-empty">
          <span>Reading {short(cls)}…</span>
        </p>
      ) : (
        <CodeView
          code={text}
          lang="mo"
          ariaLabel={`${short(cls)}, read-only`}
          settings={settings}
          appTheme={appTheme}
          line={line}
        />
      )}
    </div>
  );
}

/** Duplicate… or Extend…: a class of the workspace from `cls`. A copy is its text, renamed, its relative names made
 *  full; an extension is a class of the same kind that takes it over, with its comment and nothing else: the user adds to
 *  it. Where Modelica takes nothing over (extend.ts), there is only the copy. */
export function ExtendDialog({
  omc,
  cls,
  workspace,
  as: initial = "extend",
  onCreate,
  onClose,
}: {
  omc: OmcCalls;
  cls: string;
  workspace: Workspace | null;
  as?: "copy" | "extend";
  onCreate: (spec: NewClassSpec) => Promise<void>;
  onClose: () => void;
}) {
  const options = packageOptions(workspace);
  // a name no class of the workspace has yet: MyRevolute, then MyRevolute2…
  const [name, setName] = useState(() =>
    freeName(
      `My${short(cls)}`,
      (workspace?.entries ?? []).filter((e) => e.kind === "class").map((e) => e.name),
    ),
  );
  const [within, setWithin] = useState("");
  const [from, setFrom] = useState<Derivation>(); // what omc says of `cls`: nothing is extended before it did
  const [comment, setComment] = useState(`${short(cls)}, extended`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [chosen, setAs] = useState(initial);
  const as = from && !from.by ? "copy" : chosen;
  // the class's text with its names made full, under its own name: asked of omc once, not at each letter of a name
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setText(null);
    setError("");
    if (as === "copy")
      void duplicateText(omc, cls, short(cls)).then(
        (t) => live && setText(t),
        (e: Error) => live && setError(e.message),
      );
    return () => {
      live = false;
    };
  }, [omc, cls, as]);
  useEffect(() => {
    // a block extends as a block, a type as a type; the class's own words open its comment
    void derivation(omc, cls).then(setFrom, (e: Error) => setError(e.message));
    void omc.call(`getClassComment(${cls})`).then(
      (a) => {
        const words = atom(parseValue(a)).split(/[(,.]/)[0].trim();
        if (words) setComment(`${words}, extended`);
      },
      () => undefined,
    );
  }, [omc, cls]);
  const valid = /^[A-Za-z_]\w*$/.test(name.trim());
  const copy = valid && text !== null ? renamed(text, short(cls), name.trim()) : null; // as it will be written
  const kind = from?.kind ?? "model";
  const aKind = `${/^[aeio]/.test(kind) ? "an" : "a"} ${kind}`;
  const isShort = from?.by === "short";
  const unread = as === "copy" ? copy === null : !from;
  const refused = as === "copy" && text === null && !!error; // the error says why there's no copy to show or to write
  const file = fileFor(workspace, within, name.trim() || "NewClass");
  const go = async () => {
    if (!valid || busy || unread) return;
    setBusy(true);
    setError("");
    try {
      await onCreate(
        as === "copy"
          ? { file, name: name.trim(), kind, within, content: copy as string }
          : { file, name: name.trim(), kind, within, base: cls, comment, bare: true, short: isShort },
      );
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog
      help={HELP.extend}
      title={`${as === "copy" ? "Duplicate" : "Extend"} ${short(cls)}`}
      tags={[cls.split(".")[0]]}
      type="form"
      className="lib-extend"
      onClose={onClose}
      actions={
        <>
          <Key onClick={onClose}>Cancel</Key>
          <Key kind="primary" disabled={!valid || busy || unread} busy={busy} onClick={() => void go()}>
            {as === "copy" ? "Duplicate" : "Extend"}
          </Key>
        </>
      }
    >
      {(!from || from.by) && (
        <div className="set-row">
          <div className="sl">
            <b>As</b>
            <small>a copy to change, or {aKind} that extends it</small>
          </div>
          <Segmented<"copy" | "extend">
            label="As"
            size="sm"
            value={as}
            onChange={setAs}
            options={[
              { value: "copy", label: "Copy" },
              { value: "extend", label: "Extend" },
            ]}
          />
        </div>
      )}
      <div className="set-row">
        <div className="sl">
          <b>Name</b>
          <small>
            {aKind} of yours {as === "copy" ? `copied from ${short(cls)}` : `that extends ${short(cls)}`}
          </small>
        </div>
        <span className="well sm">
          <input
            aria-label="Name"
            value={name}
            spellCheck={false}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !composing(e) && void go()}
          />
        </span>
      </div>
      <div className="set-row">
        <div className="sl">
          <b>Into</b>
          <small>the workspace</small>
        </div>
        <Select label="Into" size="sm" value={within} options={options} onChange={setWithin} />
      </div>
      {!refused && (
        <>
          <pre className="new-class-skeleton" aria-label="The class it writes">
            {as === "extend" && from
              ? extension(kind, isShort, name.trim() || "NewClass", within, cls, comment)
              : as === "extend" || copy === null
                ? `reading ${short(cls)}…`
                : `${within ? `within ${within};\n\n` : ""}${shownCopy(copy, name.trim())}`}
          </pre>
          <p className="lib-extend-file" title={file}>
            {file}
          </p>
        </>
      )}
      {error && (
        <small className="field-error" role="alert">
          {error}
        </small>
      )}
    </Dialog>
  );
}

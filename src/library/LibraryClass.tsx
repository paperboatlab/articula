// A library class from the card's menu (gap 08): Open shows its text read-only, from omc; Extend… writes a model of
// the user's that extends it, as New Class does.
import { useEffect, useState } from "react";
import { Dialog, Icon, Key, Select } from "@paperboatlab/ui";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import type { Workspace } from "../shell/workspace.ts";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, parseValue } from "../omc/parse.ts";
import { KINDS, fileFor, packageOptions, skeleton, type ClassKind, type NewClassSpec } from "../shell/newClass.ts";
import { CodeView } from "../split/CodeView.tsx";

const short = (cls: string) => cls.slice(cls.lastIndexOf(".") + 1);

/** The class of an installed library's file: ".../libraries/Modelica 4.1.0+maint.om/Blocks/Nonlinear.mo" is
 *  Modelica.Blocks.Nonlinear, and a package.mo is its folder's package. */
export function classOfLibraryFile(file: string): string {
  const parts = (file.split("/libraries/").pop() ?? file).split("/");
  parts[0] = parts[0].split(" ")[0];  // "Modelica 4.1.0+maint.om": the library's name
  if (parts.at(-1) === "package.mo") parts.pop();
  else parts[parts.length - 1] = parts.at(-1)!.replace(/\.mo$/, "");
  return parts.join(".");
}

/** The class's text as omc lists it, read-only, under a banner that says so and offers Extend…. With `file`, the file
 *  itself (its lines are the ones a stopped run names), at `line`. */
export function LibraryClass({ omc, cls, file, line, settings, appTheme, onExtend, onClose }: {
  omc: OmcCalls;
  cls: string;
  file?: string;
  line?: number;
  settings: EditorSettings;
  appTheme: "light" | "dark";
  onExtend: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setText(null);
    const read = file ? omc.op<{ text: string }>("read_file", { file }).then((r) => r.text) : omc.call(`list(${cls})`).then((a) => atom(parseValue(a)));
    read.then((t) => live && setText(t), (e: Error) => live && setText(`// ${e.message}`));
    return () => { live = false; };
  }, [omc, cls, file]);
  return (
    <div className="lib-class">
      <div className="example-banner" role="note" aria-label={`${short(cls)}: a library class, read-only`}>
        <p><Icon name="lock" className="example-banner-mark" /><b>{short(cls)}</b> <span>{file ? `${file.split("/libraries/").pop()}${line ? `:${line}` : ""}` : cls}: a library {file ? "file" : "class"}, read-only. A change goes to a model of yours.</span></p>
        {!file && <Key size="sm" onClick={onExtend}>Extend…</Key>}
        <Key size="sm" kind="quiet" onClick={onClose}>Close</Key>
      </div>
      {text === null ? <p className="stage-empty"><span>Reading {short(cls)}…</span></p>
        : <CodeView code={text} lang="mo" ariaLabel={`${short(cls)}, read-only`} settings={settings} appTheme={appTheme} line={line} />}
    </div>
  );
}

/** Extend…: a new model of the workspace that extends `cls`, with its comment and nothing else: the user adds to it. */
export function ExtendDialog({ omc, cls, workspace, onCreate, onClose }: {
  omc: OmcCalls;
  cls: string;
  workspace: Workspace | null;
  onCreate: (spec: NewClassSpec) => Promise<void>;
  onClose: () => void;
}) {
  const options = packageOptions(workspace);
  const [name, setName] = useState(`My${short(cls)}`);
  const [within, setWithin] = useState("");
  const [kind, setKind] = useState<ClassKind>("model");
  const [comment, setComment] = useState(`${short(cls)}, extended`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    // a block extends as a block, a connector as a connector; the class's own words open its comment
    void omc.call(`getClassRestriction(${cls})`).then((a) => {
      const r = atom(parseValue(a)) as ClassKind;
      if (KINDS.some((k) => k.kind === r)) setKind(r);
    }, () => undefined);
    void omc.call(`getClassComment(${cls})`).then((a) => {
      const words = atom(parseValue(a)).split(/[(,.]/)[0].trim();
      if (words) setComment(`${words}, extended`);
    }, () => undefined);
  }, [omc, cls]);
  const valid = /^[A-Za-z_]\w*$/.test(name.trim());
  const file = fileFor(workspace, within, name.trim() || "NewClass");
  const go = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await onCreate({ file, name: name.trim(), kind, within, base: cls, comment, bare: true });
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Extend ${short(cls)}`} tags={[cls.split(".")[0]]} className="lib-extend" onClose={onClose}
      actions={<>
        <Key kind="primary" disabled={!valid || busy} busy={busy} onClick={() => void go()}>Extend</Key>
        <Key onClick={onClose}>Cancel</Key>
      </>}>
      <div className="set-row"><div className="sl"><b>Name</b><small>a {kind} of yours that extends {short(cls)}</small></div>
        <span className="well sm"><input aria-label="Name" value={name} spellCheck={false} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void go()} /></span></div>
      <div className="set-row"><div className="sl"><b>Into</b><small>the workspace</small></div>
        <Select label="Into" size="sm" value={within} options={options} onChange={setWithin} /></div>
      <pre className="new-class-skeleton" aria-label="The class it writes">{skeleton(kind, name.trim() || "NewClass", within, cls, comment, true)}</pre>
      <p className="lib-extend-file" title={file}>{file}</p>
      {error && <p className="new-class-error" role="alert">{error}</p>}
    </Dialog>
  );
}

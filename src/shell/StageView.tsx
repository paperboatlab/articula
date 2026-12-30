// The stage: the open tabs, then the model shown as its diagram, its icon, its text or its last run in 3D,
// or a library class read-only. The tabs and the library class need no model (OpenTabs).
import type { KeyBinding } from "@codemirror/view";
import {
  type Command,
  Icon,
  isEnabled,
  Key,
  type MenuEntry,
  type Message,
  Segmented,
  type useToasts,
} from "@paperboatlab/ui";
import { type DocStates, type EditorSettings, EditorTabs } from "@paperboatlab/ui/editor";
import { baseName } from "@paperboatlab/ui/workspace";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { Canvas } from "../canvas/Canvas.tsx";
import { IconView } from "../icon/IconView.tsx";
import type { ClassIndex } from "../library/classIndex.ts";
import { LibraryClass } from "../library/LibraryClass.tsx";
import type { StudioApi, StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import { usePage } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import { type TextEditorHandle, TextStage } from "../text/TextStage.tsx";
import type { MessageId, Values } from "../messages.ts";
import { type ShapeRun, Viewport3D } from "../viewport3d/Viewport3D.tsx";
import type { Stage, TextView } from "./commands.ts";
import { HELP, toast } from "./docs.ts";
import type { Coming } from "./hubs.ts";
import { classOf, isLib, libId, type LibTab } from "./strip.ts";
import { Glyph } from "./Rail.tsx";
import type { Doc, GitState, WorkspaceEntry } from "./workspace.ts";

export type StageViewProps = {
  actions: Actions;
  /** Edit › Arrange parts, for the key over the Diagram. */
  arrange: Command | undefined;
  api: StudioApi;
  classes: ClassIndex;
  closeDocuments: (asked: string[], autosave?: boolean) => Promise<void>;
  /** The file on its way, and once it is here its own model till all of it is read. */
  coming: Coming | undefined;
  current: string | null;
  docMenu: (file: string) => MenuEntry[];
  docStates: DocStates;
  docs: Doc[];
  editor: EditorSettings;
  editorHandle: RefObject<TextEditorHandle | null>;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  git: GitState | null;
  /** The right panel is closed: the Icon tab's tools stand on its canvas. */
  iconClosed: boolean;
  keep: (id: string | null) => void;
  lastCheck: { reply: string; messages: Message[] } | null;
  libClass: LibTab | null;
  /** How a tab's class is marked, as its row in Files is. */
  markOf: (doc: Doc) => Pick<WorkspaceEntry, "kind" | "classKind">;
  model: StudioModel;
  omc: OmcClient;
  openDocument: (file: string, content?: string, autosave?: boolean, look?: boolean) => Promise<void>;
  openFile: () => void;
  pinned: ReadonlySet<string>;
  preview: string | null;
  readOnly: string | undefined;
  runCheck: (quiet?: boolean) => Promise<unknown>;
  setEditing: Dispatch<SetStateAction<string | null>>;
  setExtending: Dispatch<SetStateAction<{ cls: string; as: "copy" | "extend" } | null>>;
  setPopover: Dispatch<SetStateAction<string | null>>;
  setShownLib: Dispatch<SetStateAction<string | null>>;
  setStageView: Dispatch<SetStateAction<Stage>>;
  setTextDirty: Dispatch<SetStateAction<boolean>>;
  setTextView: Dispatch<SetStateAction<TextView>>;
  shapeRun: ShapeRun | null;
  show: ReturnType<typeof useToasts>["show"];
  saveAs: () => void;
  shown: "light" | "dark";
  shownDocs: Doc[];
  sourceLine: number;
  stageOptions: { value: Stage; label: string; hint: string }[];
  stageView: Stage;
  strip: string[];
  textDirty: boolean;
  textKeys: KeyBinding[];
  textView: TextView;
};

/** What the open tabs and a lock tab's class take: the part of the stage that needs no model. */
export type OpenTabsProps = Pick<
  StageViewProps,
  | "actions"
  | "closeDocuments"
  | "current"
  | "docMenu"
  | "docs"
  | "editor"
  | "keep"
  | "libClass"
  | "markOf"
  | "omc"
  | "openDocument"
  | "openFile"
  | "pinned"
  | "preview"
  | "setExtending"
  | "setShownLib"
  | "shown"
  | "shownDocs"
  | "strip"
  | "textDirty"
> & { model: StudioModel | undefined; children?: ReactNode };

/** The open tabs, and the library class that a lock tab shows. The empty start draws them too, so that a lock tab left
 *  open when the last model has gone stays in view (#910). */
export function OpenTabs(o: OpenTabsProps) {
  const { actions, closeDocuments, current, docMenu, docs, editor, keep, libClass, markOf, model, omc } = o;
  const { openDocument, openFile, pinned, preview, setExtending, setShownLib, shown, shownDocs, strip, textDirty } = o;
  return (
    <>
      <EditorTabs
        label="Open models"
        current={current}
        menu={docMenu}
        onKeep={keep}
        tabs={strip.map((id) => {
          const d = docs.find((x) => x.file === id),
            cls = classOf(id);
          return d
            ? {
                id,
                label: d.name,
                icon: <Glyph entry={markOf(d)} />,
                dirty: id === model?.file && (actions.unsaved || textDirty),
                pinned: pinned.has(id),
                closable: shownDocs.length > 1,
                preview: id === preview,
              }
            : {
                id,
                label: cls.slice(cls.lastIndexOf(".") + 1),
                icon: <Icon name="lock" />,
                pinned: pinned.has(id),
                closable: true,
                preview: id === preview,
              };
        })}
        onShow={(f) => (isLib(f) ? setShownLib(classOf(f)) : void openDocument(f, undefined, true, true))}
        onClose={(f) => void closeDocuments([f])}
      >
        <Key size="sm" kind="quiet" round icon="add" label="Open a .mo file" onClick={openFile} />
        {o.children}
      </EditorTabs>
      {libClass && (
        <LibraryClass
          key={libClass.cls}
          omc={omc}
          cls={libClass.cls}
          file={libClass.file}
          line={libClass.line}
          settings={editor}
          appTheme={shown}
          onDuplicate={() => setExtending({ cls: libClass.cls, as: "copy" })}
          onExtend={() => setExtending({ cls: libClass.cls, as: "extend" })}
          onClose={() => void closeDocuments([libId(libClass.cls)])}
        />
      )}
    </>
  );
}

export function StageView(o: StageViewProps) {
  const { dispatch } = usePage();
  const {
    actions,
    api,
    arrange,
    classes,
    coming,
    docStates,
    editor,
    editorHandle,
    fail,
    git,
    iconClosed,
    lastCheck,
    libClass,
    model,
    readOnly,
    runCheck,
    setEditing,
    setPopover,
    setStageView,
    setTextDirty,
    setTextView,
    shapeRun,
    saveAs,
    show,
    shown,
    sourceLine,
    stageOptions,
    stageView,
    textKeys,
    textView,
  } = o;
  // the class of the part selected here, which F1 opens the documentation of (shell/f1.ts)
  const selected = model.components.find((c) => api?.selection.includes(c.name))?.class;
  return (
    <main className="panel stage" aria-label={model.name} data-focus data-help={HELP.stage}>
      <OpenTabs {...o}>
        {!libClass && stageView === "diagram" && arrange && (
          <span title={isEnabled(arrange) ? "Make room where parts stand on one another" : arrange.why}>
            <Key size="sm" kind="quiet" disabled={!isEnabled(arrange)} onClick={arrange.run}>
              Arrange
            </Key>
          </span>
        )}
        {/* a lock tab has its own Diagram/Text (articula#154) */}
        {!libClass && (
          <Segmented<Stage> label="View" size="sm" value={stageView} onChange={setStageView} options={stageOptions} />
        )}
      </OpenTabs>
      <div className="stage-view" hidden={!!libClass}>
        <div className="stage-pane" hidden={stageView !== "diagram"} data-f1-class={selected}>
          {model.unread ? (
            <p className="stage-empty">
              <span>
                <span className="mono">{baseName(model.file ?? model.name)}</span>{" "}
                {model.unread.line ? `has a mistake on line ${model.unread.line}` : "has no model that can be read"}:
                nothing can be drawn until it is corrected in Text.
              </span>
            </p>
          ) : (
            <Canvas
              front={stageView === "diagram" && !libClass}
              api={api}
              actions={actions}
              classes={classes}
              onOpen={setPopover}
              onEdit={(n) => (setPopover(null), setEditing(n))}
            />
          )}
        </div>
        {stageView === "3d" &&
          (shapeRun?.shapes?.length ? (
            <Viewport3D
              run={shapeRun}
              theme={shown}
              say={(text, level) => dispatch({ type: "console/log", line: { level, text } })}
              onMessages={(messages) => dispatch({ type: "messages/drawn", messages })}
            />
          ) : (
            <p className="stage-empty">
              <span>
                Simulate a <span className="mono">Modelica.Mechanics.MultiBody</span> model to see it here.
              </span>
            </p>
          ))}
        <div className="stage-pane" hidden={stageView !== "text"}>
          <TextStage
            model={model}
            states={docStates}
            readOnly={readOnly}
            onSaveAs={saveAs}
            keys={textKeys}
            onRefused={(why) => show(toast("articula.msg.example-not-saved", { why }))}
            onNotSaved={(e) => fail(e, "articula.msg.not-saved")}
            actions={actions}
            active={stageView === "text"}
            coming={coming?.file === model.file ? undefined : coming}
            view={textView}
            onView={setTextView}
            line={sourceLine}
            theme={shown}
            settings={editor}
            base={model.file ? (git?.head[model.file] ?? null) : null}
            onMessages={(messages) => dispatch({ type: "messages/parsed", messages })}
            checked={lastCheck?.messages}
            onSaved={() => void runCheck(true)}
            onEditor={(handle) => {
              editorHandle.current = handle;
              setTextDirty(handle?.dirty ?? false);
            }}
          />
        </div>
        {stageView === "icon" && <IconView closed={iconClosed} />}
      </div>
    </main>
  );
}

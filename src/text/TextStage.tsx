// The stage's Text view: the model's whole .mo, editable. It reads the file (not omc's list(),
// which is the class body) so `within` and annotations are exactly what Save writes back. In a shared
// hub the text is the file's live one (src/live/): everyone's typing, no Save, and no look at the disk.
// It is the kit's editor (@paperboatlab/ui/editor) with Modelica, editable but in an example. A
// message selects its line. The App routes Save and document switches through the
// registered handle. Its keys: Save (Mod-s, which Vim's and Helix's `:w` runs) and the App's, ahead of the mode.
// Its head also picks what is made of the model, the flat model and the C++ (source/generated.tsx): the editor stays
// mounted behind them, with what is typed.

import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { EditorSelection, Text } from "@codemirror/state";
import { EditorView, type KeyBinding } from "@codemirror/view";
import { composing, commandKey, copyText, DraftKeys, Key, LiveStatus, Segmented } from "@paperboatlab/ui";
import { baseName } from "@paperboatlab/ui/workspace";
import { merge3 } from "@paperboatlab/collab/merge";
import {
  Editor as CodeEditor,
  type DocStates,
  type EditorSettings,
  fileText,
  reloadText,
} from "@paperboatlab/ui/editor";
import { lintGutter, linter, setDiagnostics } from "@codemirror/lint";
import type { Message } from "@paperboatlab/ui";
import { bring, forgetAllSteps, takeIn } from "./steps.ts";
import { diagnosticsOf, notLoaded } from "./textLint.ts";
import { modelica } from "@paperboatlab/ui/editor";
import type { StudioModel } from "../model/types.ts";
import { goneRefused } from "../store/gone.ts";
import { type Actions, notWritten, written } from "../store/index.tsx";
import { endedWords } from "../live/hub.ts";
import { between } from "../live/lines.ts";
import { carriedOf, closedWith, inFile, textHeld, tookCarried } from "../live/host.ts";
import { minimal } from "../live/liveText.ts";
import type { LiveFile } from "../live/types.ts";
import { ChangedOnDisk } from "../shell/ChangedOnDisk.tsx";
import type { TextView } from "../shell/commands.ts";
import { useGuestWhy } from "../shell/guest.ts";
import type { Coming } from "../shell/hubs.ts";
import { CopyKey, type Generated, useGenerated } from "../source/generated.tsx";

/** `save` rejects when the text didn't reach the file (what leaves the page waits for it: a morph). `as`: Save as,
 *  the typed text goes into that file, which the window then shows. `text` is what stands typed now. `goingTo`: a Save as
 *  has begun (undefined: it failed): what is typed from now on goes with the window into that file (#1064). */
export type TextEditorHandle = {
  dirty: boolean;
  text: () => string;
  save: (as?: string) => Promise<void>;
  goingTo: (file: string | undefined) => void;
};

// The kit makes a read-only editor unfocusable; an example's takes the focus while its state stays read-only, so
// Vim's and Helix's keys move about it and `:w` reaches Save, which says why not (the kit's Editor puts `extra`
// ahead of its read-only: the first editable value wins).
const FOCUSABLE = EditorView.editable.of(true);

/** The editor's lines end in "\n", whatever the file's do. */
const lines = (s: string) => s.replace(/\r\n?/g, "\n");
const slashes = (file: string) => file.replace(/\\/g, "/");
/** How the file ends its lines, as its first one does. */
const ending = (s: string) => /\r\n?|\n/.exec(s)?.[0];
/** How often Text reads the file: another program's change has no other way to say itself. A large one, whose reading
 *  took `took` ms, is read less often. */
const lookAfter = (took: number) => Math.min(Math.max(1500, 20 * took), 10_000);

/** What omc says of the text, marked in it and told to `onMessages` on a pause in typing; and the last check's messages
 *  for this file while `isChecked`: the text is the one that was checked. */
function useTextMarks(
  view: EditorView | null,
  opts: {
    parse: Actions["parseText"];
    onMessages?: (messages: Message[]) => void;
    checked?: Message[];
    file?: string;
    isChecked: (doc: Text) => boolean;
  },
) {
  const now = useRef(opts);
  now.current = opts;
  // the text's own lint's last messages
  const parsed = useRef<Message[]>([]);
  const allMarks = (doc: Text) => {
    const { checked, file, isChecked } = now.current;
    const check = isChecked(doc)
      ? (checked ?? []).filter((c) => !c.file || c.file.split("/").pop() === file?.split("/").pop())
      : [];
    return diagnosticsOf(doc, [...parsed.current, ...check]);
  };
  const lint = useMemo(
    () => [
      lintGutter(),
      linter(
        async (v) => {
          const messages = await now.current.parse(v.state.doc.toString()).catch(() => [] as Message[]);
          now.current.onMessages?.(messages);
          parsed.current = messages;
          return allMarks(v.state.doc);
        },
        { delay: 750 },
      ),
    ],
    [],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  // a check's result comes whenever it ends, often after the lint has run: its marks go in at once (forceLinting
  // would wait for a lint that is no longer pending)
  useEffect(
    () => void (view && view.dispatch(setDiagnostics(view.state, allMarks(view.state.doc)))),
    [opts.checked, view],
  ); // eslint-disable-line react-hooks/exhaustive-deps
  return lint;
}

/** A message's line: select it and bring it to the middle. */
function useLineSelect(view: EditorView | null, line: number | undefined) {
  useEffect(() => {
    if (!view || !line) return;
    const doc = view.state.doc;
    const at = doc.line(Math.min(Math.max(line, 1), doc.lines));
    view.dispatch({
      selection: EditorSelection.range(at.from, at.to),
      effects: EditorView.scrollIntoView(at.from, { y: "center" }),
    });
    view.focus();
  }, [line, view]);
}

type Props = {
  model: StudioModel;
  actions: Actions;
  /** Text is the view shown. It follows the file on disk (#418), and so do the other views through it (#615). */
  active: boolean;
  /** Another file on its way to the stage: this one's text takes no more typing, and past a moment the view says what
   *  comes in its place. */
  coming?: Coming;
  /** The model's own text, or what is made of it. */
  view: TextView;
  onView: (v: TextView) => void;
  line?: number;
  /** The app's shown theme, for the editor's "ui" setting. */
  theme: "light" | "dark";
  /** The editor settings (Settings › Editor; the App keeps them in articula.toml). */
  settings: EditorSettings;
  /** HEAD's copy of the file for the git gutter; null when untracked or outside a repository. */
  base?: string | null;
  /** An example opened in place: why the text takes no edit (it reads, selects and copies). */
  readOnly?: string;
  /** Save as…: what Save and Ctrl S do once the file is gone. */
  onSaveAs?: () => void;
  /** The App's keys, ahead of Vim's or Helix's mode; read at mount. */
  keys?: readonly KeyBinding[];
  /** Save in an example (Ctrl S, `:w`): told why it doesn't save. */
  onRefused?: (why: string) => void;
  /** A save from here (Save, Ctrl S, `:w`) whose text didn't reach the file (#412); a caller of the handle's
   *  `save` hears it as the rejection. */
  onNotSaved?: (e: Error) => void;
  onEditor?: (handle: TextEditorHandle | null) => void;
  /** What omc says of the text as it stands (a pause in typing, a Save that couldn't load): for Messages. */
  onMessages?: (messages: Message[]) => void;
  /** The last Check's messages (articula#145): those in this file are marked while the text is the one checked. */
  checked?: Message[];
  /** The text was saved (and loaded): the App checks it. */
  onSaved?: () => void;
  /** The window's kept editor states (paperboat-ui#205): a file's undo, cursor and scroll while another shows. */
  states?: DocStates;
};

const TEXTS: { value: TextView; label: string; hint: string }[] = [
  { value: "model", label: "Model", hint: "The model's own text" },
  { value: "flat", label: "Flat model", hint: "Every equation, written out" },
  { value: "cpp", label: "C++", hint: "The code of the model's station" },
];

const fileOf = (model: StudioModel) => (model.file && baseName(model.file)) || `${model.name}.mo`;

const READING = <p className="code-reading">reading…</p>;

/** The view's head: which text it is, how it stands, the choice of the three, and the keys of the one that shows. */
function Head(o: {
  model: StudioModel;
  /** The file on its way, when the view says so. */
  coming?: string;
  /** The flat model or the C++, when it shows. */
  made: Generated | null;
  view: TextView;
  onView: (v: TextView) => void;
  /** How the model's own text stands. */
  status?: ReactNode;
  /** Its keys. */
  children?: ReactNode;
}) {
  const { model, made, coming } = o;
  // making the C++ runs code: a guest who may not finds it greyed, with the reason
  const cppOff = useGuestWhy("cpp");
  const texts = cppOff
    ? TEXTS.map((t) =>
        t.value === "cpp" ? { ...t, label: <span className="seg-off">{t.label}</span>, hint: cppOff } : t,
      )
    : TEXTS;
  return (
    <header className="code-head">
      <b>{coming ?? made?.name ?? fileOf(model)}</b>
      {!coming && <span className="lbl">· {made ? "read-only" : model.name}</span>}
      <span className="spacer" />
      {!coming && o.status}
      <Segmented<TextView>
        label="Text of the model"
        size="sm"
        value={o.view}
        onChange={(v) => (v === "cpp" && cppOff ? undefined : o.onView(v))}
        options={texts}
      />
      {!coming && (made ? <CopyKey text={made.copy} /> : o.children)}
    </header>
  );
}

type Shown = Omit<Props, "coming"> & {
  /** What the view shows in place of the model's own text, which stays mounted behind it. */
  made: Generated | null;
  /** Another file is on its way: the text takes no typing. */
  leaving: boolean;
  /** Its name, once the view says so. */
  coming?: string;
  handOver: RefObject<Handed | undefined>;
  /** The file Text shows, as of this render. */
  showing: RefObject<string | undefined>;
};

/** What the view of a file hands the next one of it, as the file's live text takes over or lets go: where the person
 *  was, and what they typed that isn't in the file (`typed`, over `base`). */
type Handed = {
  file?: string;
  anchor: number;
  head: number;
  focused: boolean;
  base?: string;
  typed?: string;
  /** Keys typed while the view couldn't take them yet. */
  waiting?: string;
  /** Ends the keeping of keys (`keepKeys`). */
  release?: () => void;
};

/** `kept` with what `e` types put in, and the key taken from the page; undefined: not a key of the text. */
function withKey(kept: string, e: KeyboardEvent) {
  if (e.defaultPrevented || composing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      (target.isContentEditable && !target.closest(".code-editor")))
  )
    return;
  let next: string;
  if (e.key === "Backspace" && kept) next = kept.slice(0, -1);
  else if (e.key === "Enter") next = `${kept}\n`;
  else if (e.key.length === 1) next = kept + e.key;
  else return;
  e.preventDefault();
  return next;
}

/** From the moment a view of the file goes, with the caret in it, until the next one has its editor, what is typed is
 *  kept: it would be lost on the page. A click ends it: the person has moved on. */
function keepKeys(from: Handed) {
  const onKey = (e: KeyboardEvent) => {
    from.waiting = withKey(from.waiting ?? "", e) ?? from.waiting;
  };
  const release = () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPointer, true);
  };
  const onPointer = () => {
    from.focused = false;
    release();
  };
  from.release = release;
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPointer, true);
}

function handed(view: EditorView, file: string | undefined): Handed {
  const { anchor, head } = view.state.selection.main;
  return { file, anchor, head, focused: view.hasFocus };
}

/** The lines of `typed` into the editor, over `base`, the text they were typed into, with what has come in since: typed
 *  here, so Ctrl Z takes it back and a live text sends it. The caret stays where the person had it. */
function typeIn(view: EditorView, base: string, typed: string, at: { anchor: number; head: number }) {
  const { doc } = view.state;
  const merged = Text.of(merge3(lines(base), lines(typed), doc.toString()).text.split("\n"));
  // a read-only view (its file is in the trash) lets in only what is marked as the file read again
  const userEvent = view.state.readOnly ? "reload" : undefined;
  view.dispatch({ changes: minimal(between(doc, merged), doc), ...(userEvent && { userEvent }) });
  const moved = between(Text.of(lines(typed).split("\n")), merged);
  return { anchor: moved.mapPos(at.anchor), head: moved.mapPos(at.head) };
}

/** The person goes on where they were, in the view that takes over. */
function goOn(view: EditorView, from: Handed) {
  from.release?.();
  const at = from.typed === undefined ? from : typeIn(view, from.base!, from.typed, from);
  const end = view.state.doc.length;
  view.dispatch({
    selection: { anchor: Math.min(at.anchor, end), head: Math.min(at.head, end) },
    scrollIntoView: true,
  });
  if (from.waiting) view.dispatch(view.state.replaceSelection(from.waiting));
  if (from.focused) view.focus();
}

/** A shared hub's text is the file's live one; the desktop's, and a file that has none, is read and saved. */
export function TextStage({ coming: next, ...props }: Props) {
  const handOver = useRef<Handed>(undefined);
  const showing = useRef(props.model.file);
  showing.current = props.model.file;
  useEffect(() => () => handOver.current?.release?.(), []);
  const { live } = props.actions;
  const made = useGenerated(props);
  const coming = next?.late && next.file ? baseName(next.file) : undefined;
  const shown: Shown = {
    ...props,
    made: coming ? { body: READING } : made,
    leaving: !!next,
    coming,
    handOver,
    showing,
  };
  if (!live) return <FileStage {...shown} />;
  if (live === "outside") return <FileStage {...shown} readOnly="Only the host can change this file" />;
  if (live === "wait")
    return (
      <section className="stage-text" aria-label={`${props.model.name} text`}>
        <Head {...shown} />
        {shown.made?.body ?? READING}
      </section>
    );
  return <LiveStage key={live.id} {...shown} live={live} />;
}

/** What Articula says of a live text in place of how it stands (the kit's LiveStatus), when it has something to. */
function ownWords(live: LiveFile) {
  const s = live.status();
  if (live.revoked()) return endedWords();
  if (s.off) return "Copy what you need, then reload Articula.";
  if (s.gone) return "This file is gone. Copy what you need.";
}

function LiveStage({
  live,
  model,
  actions,
  line,
  theme,
  settings,
  base,
  keys,
  onMessages,
  checked,
  made,
  leaving,
  coming,
  view: shown,
  onView,
  handOver,
  showing,
  states,
}: Shown & { live: LiveFile }) {
  const [, turn] = useReducer((n: number) => n + 1, 0);
  // Ctrl S and Retry save are answered for themselves: while the hub joins again, the status still has an earlier
  // write's reason. The answer stands until the live text changes.
  const [answered, setAnswered] = useState<string>();
  const save = useCallback(
    () => void live.save().then((r) => setAnswered(r.saved || r.movedOn ? undefined : r.why)),
    [live],
  );
  // the editor made anew: it couldn't follow what came in. One that was typed into hands on the focus and its caret
  const [nth, next] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    turn(); // what came between the render and here
    return live.subscribe(() => {
      setAnswered(undefined);
      turn();
    });
  }, [live]);
  const [view, setView] = useState<EditorView | null>(null);
  const viewNow = useRef<EditorView | null>(null);
  const typedAt = useRef<number>(undefined);
  const again = useCallback(() => {
    if (viewNow.current?.hasFocus) typedAt.current = viewNow.current.state.selection.main.head;
    next();
  }, []);
  const own = useRef(model.file);
  own.current = model.file;
  // where the person is, for the file's own view as the live text lets go
  useLayoutEffect(
    () => () => {
      if (!viewNow.current) return;
      const from = handed(viewNow.current, own.current);
      handOver.current = from;
      if (from.focused && from.file === showing.current) keepKeys(from);
    },
    [handOver, showing],
  );
  const onEditorView = useCallback((view: EditorView | null) => {
    viewNow.current = view;
    setView(view);
    if (!view) return;
    const from = handOver.current;
    handOver.current = undefined;
    from?.release?.();
    if (from && from.file === own.current) {
      // the file's own history is of a text that others change from now on: taking it back would take theirs
      if (from.file) states?.drop(from.file);
      return goOn(view, from);
    }
    if (typedAt.current === undefined) return;
    view.dispatch({ selection: { anchor: Math.min(typedAt.current, view.state.doc.length) }, scrollIntoView: true });
    view.focus();
    typedAt.current = undefined;
  }, []);
  // the text a check's result came for
  const checkedText = useMemo(() => live.state().doc, [checked, live]);
  const lint = useTextMarks(view, {
    parse: actions.parseText,
    onMessages,
    checked,
    file: model.file,
    isChecked: (doc) => doc.eq(checkedText),
  });
  const s = live.status();
  const waits = !s.joined && !view;
  // in the trash, what shows is read and copied, not changed. A file that only looks gone for a moment, as one that is
  // being renamed does, keeps taking what is typed
  const binned = s.trash !== undefined || !!actions.gone?.entry;
  const fixed = !s.joined || s.off || s.gone || s.sealed || live.revoked() || binned;
  const said = ownWords(live);
  const extra = useMemo(() => [FOCUSABLE, live.editing(again), lint], [live, nth]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ctrl S and `:w` have nothing to save: they write what was just typed without waiting
  const editorKeys = useMemo<KeyBinding[]>(
    () => [{ key: "Mod-s", preventDefault: true, run: () => (save(), true) }, ...(keys ?? [])],
    [save, keys],
  );
  useLineSelect(view, line);
  return (
    <section className="stage-text" aria-label={`${model.name} text`}>
      <Head
        model={model}
        coming={coming}
        made={made}
        view={shown}
        onView={onView}
        status={
          !made &&
          said && (
            <span className="lbl sentence" role="status">
              {said}
            </span>
          )
        }
      >
        {/* the kit's line, beside the keys that keep the text; nothing is written to a file in the trash: no Retry save */}
        {!said && (s.joined || s.away) && (
          <LiveStatus status={{ ...s, joined: s.joined && s.trash === undefined }} answered={answered} onSave={save} />
        )}
        <DraftKeys
          size="sm"
          // the text is written out only for a download
          session={{
            path: live.path,
            get text() {
              return live.text();
            },
            status: () => live.status(),
          }}
          recovery={live.recovery}
        />
        <Key size="sm" kind="quiet" icon="copy" onClick={() => void copyText(live.text())}>
          Copy
        </Key>
      </Head>
      {made?.body ?? (waits && READING)}
      {!waits && (
        <div className="code-editor" inert={leaving} hidden={!!made}>
          <CodeEditor
            key={nth}
            value={live.state().doc.toString()}
            readOnly={fixed}
            keys={editorKeys}
            extra={extra}
            settings={settings}
            appTheme={theme}
            ariaLabel="Modelica source editor"
            language={modelica}
            base={base}
            onView={onEditorView}
          />
        </div>
      )}
    </section>
  );
}

function FileStage({
  model,
  actions,
  active,
  line,
  theme,
  settings,
  base,
  readOnly: example,
  onSaveAs,
  keys,
  onRefused,
  onNotSaved,
  onEditor,
  onMessages,
  checked,
  onSaved,
  states,
  made,
  leaving,
  coming,
  view: shown,
  onView,
  handOver,
  showing,
}: Shown) {
  const [text, setText] = useState<string | null>(null);
  // what was typed into the file's live text and may not be in the file, to type in once the editor is there
  const carried = useRef<string>(undefined);
  // the focus came from the live text: taken once the editor takes keys again
  const refocus = useRef(false);
  // the file `text` was read from: the editor mounts only for it, so the next file's editor never starts with the
  // last file's text for a render (its kept states would take that text as the file's)
  const [textOf, setTextOf] = useState<string | undefined>(undefined);
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [view, setView] = useState<EditorView | null>(null);
  const read = useRef(actions.fileText);
  read.current = actions.fileText;
  const write = useRef(actions.saveText);
  write.current = actions.saveText;
  const editorCb = useRef(onEditor);
  editorCb.current = onEditor;
  const refused = useRef(onRefused);
  refused.current = onRefused;
  const notSaved = useRef(onNotSaved);
  notSaved.current = onNotSaved;
  const parse = useRef(actions.parseText);
  parse.current = actions.parseText;
  const said = useRef(onMessages);
  said.current = onMessages;
  const savedCb = useRef(onSaved);
  savedCb.current = onSaved;
  // the buffer and the file's text as they are now, for a save that waits its turn (the state is a render behind)
  const nowText = useRef<string | null>(null);
  nowText.current = text;
  const nowSaved = useRef("");
  nowSaved.current = saved;
  const nowFile = useRef(model.file);
  nowFile.current = model.file;
  const turns = useRef<Promise<unknown>>(Promise.resolve());
  /** The file of a Save as on its way, and the text that goes into it. */
  const going = useRef<{ file: string; sent: string }>(undefined);
  const viewNow = useRef<EditorView | null>(null);
  viewNow.current = view;
  // the caret and the focus as another file shows, while its editor is still there
  const shownFile = useRef(model.file);
  const left = useRef<Handed>(undefined);
  if (shownFile.current !== model.file) {
    shownFile.current = model.file;
    left.current = viewNow.current ? handed(viewNow.current, model.file) : undefined;
  }
  // what the file holds now, when it changed in lines that were typed in here too: the person says which stay
  const [theirs, setTheirs] = useState<string | null>(null);
  const declined = useRef(false); // "Not now": not asked again until a save, whatever they go on to write
  // the file is gone: the text is read and copied, not changed, and a save is Save as
  const away = actions.gone;
  const readOnly = example ?? (away ? goneRefused(away) : undefined);
  const saveAs = useRef(onSaveAs);
  saveAs.current = away ? onSaveAs : undefined;
  const lose = useRef(actions.lose);
  lose.current = actions.lose;
  const last = useRef<() => string>(undefined);
  last.current = away ? actions.lastText : undefined;
  const looks = useRef<Promise<unknown>>(Promise.resolve()); // one read at a time, in the order asked
  const follow = useRef(actions.follow);
  follow.current = actions.follow;
  const wroteNow = useRef(actions.wrote);
  wroteNow.current = actions.wrote;
  // what a file holds that changed while another was shown, for its editor to take as it comes back
  const since = useRef<string | null>(null);
  const missed = useRef(0); // the looks in a row that found no file
  const took = useRef(0); // the last reading of the file, in ms
  const shows = useRef(active);
  shows.current = active;
  // while another view shows, what omc said as that view read the file: a large text isn't parsed twice
  const told = useRef<{ text: string; said: Promise<Message[] | null> }>(undefined);
  // just shown, or another view's edit just saved: the text takes no direct edit until it has been read again;
  // anything typed meanwhile is kept and goes in as soon as it opens (#597)
  const [behind, setBehind] = useState(false);
  const typedWhileWaiting = useRef("");
  /** The file's text becomes the editor's: only what differs is replaced, so the caret and scroll stay. */
  const take = useCallback((disk: string, chosen?: boolean) => {
    const before = nowSaved.current;
    nowText.current = disk;
    nowSaved.current = disk;
    declined.current = false;
    setTheirs(null);
    setText(disk);
    setSaved(disk);
    // the lines that differ, then how the lines end: neither is a step of Ctrl Z, which takes back what was typed here.
    // A person who chose the file's text has nothing typed to take back
    const view = viewNow.current;
    const wrote = wroteNow.current(nowFile.current ?? "");
    if (!view) return;
    if (chosen) {
      forgetAllSteps(view);
      takeIn(view, disk);
    } else bring(view, before, disk, wrote);
    reloadText(view, disk);
  }, []);
  /** What the file says by now goes in with what is typed here: a guest of a shared hub, or another program, wrote it
   *  in other lines. Where both changed the same ones nothing is done (false), unless the person chose what is typed
   *  here (`mine`). Ctrl Z takes back what was typed here, and only that. */
  const join = useCallback((disk: string, mine = false) => {
    const view = viewNow.current;
    const typed = view ? fileText(view.state) : (nowText.current ?? "");
    const { text, clashes } = merge3(nowSaved.current, typed, disk);
    if (!mine && (clashes || ending(disk) !== ending(nowSaved.current))) return false;
    const wrote = wroteNow.current(nowFile.current ?? "");
    if (view) bring(view, nowSaved.current, disk, wrote);
    nowText.current = view ? fileText(view.state) : text;
    nowSaved.current = disk;
    declined.current = false;
    setTheirs(null);
    setText(nowText.current);
    setSaved(disk);
    return true;
  }, []);
  /** Reads the file again: with nothing typed it is shown, here and by the diagram and the icon; with unsaved text, a
   *  change goes in with it, or asks. */
  const look = useCallback(() => {
    const file = nowFile.current;
    const next = looks.current.then(async () => {
      if (nowText.current === null) return;
      try {
        let turn: typeof turns.current, disk: string;
        do {
          turn = turns.current;
          await turn; // a save on its way: what it writes is no change from elsewhere
          const began = performance.now();
          disk = await read.current();
          took.current = performance.now() - began;
        } while (turns.current !== turn); // read before a save wrote it: older than what is typed here
        if (nowFile.current !== file || nowText.current === null) return;
        const back = missed.current > 1;
        missed.current = 0;
        // nothing to take in: what saves wrote meanwhile has come to nothing
        if (disk === nowSaved.current) {
          wroteNow.current(file ?? "");
          return back ? void follow.current() : undefined;
        }
        const typed = lines(nowText.current);
        if (typed === lines(nowSaved.current) || typed === lines(disk)) {
          take(disk);
          told.current = { text: lines(disk), said: follow.current() };
        } else if (join(disk)) void follow.current();
        else if (!declined.current) setTheirs(disk);
      } catch {
        // gone or unreadable, and not for the moment this window or another program moves it
        if (nowFile.current === file && ++missed.current === 2) void follow.current();
      }
    });
    looks.current = next;
    return next;
  }, [take, join]);
  // checked on a pause, not only on Save: marks where omc says, the same as cards in Messages
  const lint = useTextMarks(view, {
    parse: async (value) =>
      (!shows.current && value === told.current?.text ? await told.current.said : null) ?? (await parse.current(value)),
    onMessages: (messages) => said.current?.(messages),
    checked,
    file: model.file,
    isChecked: (doc) => doc.toString() === lines(saved),
  });

  useEffect(() => {
    let live = true;
    // a Save as that the window is on now: what was typed since it was asked for is unsaved text of the new file, and
    // not what that file holds, over which it would be lost
    const saveAs = going.current;
    going.current = undefined;
    const typed = nowText.current;
    const onIt = !!saveAs && !!model.file && slashes(saveAs.file) === slashes(model.file);
    const newer = onIt && typed !== null && lines(typed) !== lines(saveAs.sent);
    // and the person goes on where they were
    if (onIt) handOver.current = left.current;
    setText(null);
    nowText.current = null;
    since.current = null;
    setTheirs(null);
    declined.current = false;
    setError("");
    const over = newer ? { sent: [saveAs.sent], typed } : model.file ? carriedOf(model.file) : undefined;
    carried.current = over?.typed;
    read
      .current()
      // the text it was typed over, so that what came into the file since joins it as any change from outside does
      .then(
        (disk) => (over ? inFile(over.sent, disk) : disk),
        // gone or unreadable: what was typed over it, what showed as it closed as live text, or what was last read
        (e: Error) => over?.sent[0] ?? (model.file && closedWith(model.file)) ?? last.current?.() ?? Promise.reject(e),
      )
      .then(
        (value) => {
          if (!live) return;
          // its editor comes with the text it had, which was saved as the file was left, and takes what came since as a
          // look does: given the new text at once, it would make a step of Ctrl Z of it
          const had = model.file ? states?.take(model.file, value) : undefined;
          if (had && !had.same) since.current = value;
          else if (model.file) wroteNow.current(model.file);
          setText(since.current === null ? value : had!.text);
          setTextOf(model.file);
          setSaved(since.current === null ? value : had!.text);
        },
        (e: Error) => {
          if (!live) return;
          handOver.current?.release?.(); // no editor comes to take the keys
          setError(e.message);
        },
      );
    return () => {
      live = false;
    };
  }, [model.file]);

  // before the page can take a key: with an effect alone, the last text took typing for a moment
  useLayoutEffect(() => {
    if (active) setBehind(true);
  }, [active, actions.dirty, model.file]);
  // when Text comes to show, after a save of another view, on the window's return, and every so often; for the other
  // views too, unless they have something unsaved (#615)
  useEffect(() => {
    if (!active && actions.dirty) return;
    let live = true; // an earlier read says nothing of the edit whose save this one waits for
    const tick = () => void (document.visibilityState === "visible" && look());
    // a turn later: the App has by then asked for the save of another view's edit, and the read comes after it
    const first = setTimeout(() => void look().then(() => live && setBehind(false)));
    let timer: ReturnType<typeof setTimeout>;
    const later = () => {
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") await look();
        if (live) later();
      }, lookAfter(took.current));
    };
    later();
    window.addEventListener("focus", tick);
    return () => {
      live = false;
      clearTimeout(first);
      clearTimeout(timer);
      window.removeEventListener("focus", tick);
    };
  }, [active, actions.dirty, model.file, look]);

  const dirty = text !== null && lines(text) !== lines(saved);
  // A save asked for while another is writing waits for it, then writes the text as it is by then (#134): Ctrl S
  // and `:w` are never dropped, and a caller that awaits one hears why its text didn't reach the file (null: it did).
  const save = useCallback(
    (as?: string): Promise<Error | null> => {
      const kept = () => new Error("Not saved: what you typed is still here");
      if (readOnly) {
        refused.current?.(readOnly);
        return Promise.resolve(kept());
      }
      const file = nowFile.current;
      const attempt = async (joins = 0): Promise<Error | null> => {
        const text = nowText.current;
        if (nowFile.current !== file) return kept(); // another file shows now: this text is not its
        if (text === null || (!as && lines(text) === lines(nowSaved.current))) return null;
        setBusy(true);
        setError("");
        try {
          // written while a run held omc, which reads it later and then can't: said here, if that file still shows
          await write.current(text, nowSaved.current, as, (why) => {
            if (slashes(nowFile.current ?? "") !== slashes(as ?? file ?? "")) return;
            void parse
              .current(text)
              .catch(() => [] as Message[])
              .then((messages) => {
                said.current?.(messages);
                setError(messages.length ? notLoaded(messages) : why.message);
              });
          });
          declined.current = false;
          nowSaved.current = text;
          setSaved(text);
          savedCb.current?.();
          return null;
        } catch (e) {
          // the file changed under the text: in other lines both are saved, else ask which stays; the caller hears why
          // nothing was written
          if ((e as { id?: string }).id === "articula.msg.changed-on-disk") {
            const disk = await read.current().catch(() => null);
            if (disk !== null && nowFile.current === file && joins < 5 && join(disk)) return await attempt(joins + 1);
            if (disk !== null) setTheirs(disk);
            return new Error((e as Error).message);
          }
          if ((e as { id?: string }).id === "articula.msg.file-removed") {
            lose.current();
            saveAs.current?.();
            return new Error((e as Error).message);
          }
          // the file has it: what is typed next was made from it, and the other views hear of the file at once
          if (written(e as Error)) {
            declined.current = false;
            nowSaved.current = text;
            setSaved(text);
            told.current = { text: lines(text), said: follow.current() };
          }
          // a text omc can't read: what it said goes to the marks and Messages; the diagram keeps what last parsed
          const messages = await parse.current(text).catch(() => [] as Message[]);
          said.current?.(messages);
          const why = e as Error;
          // not written: the reason itself, whatever omc would say of the text
          if (notWritten(why)) {
            setError(why.message);
            return why;
          }
          setError(messages.length ? notLoaded(messages) : why.message);
          return "copyWritten" in why ? why : kept();
        } finally {
          setBusy(false);
        }
      };
      const turn = turns.current.then(() => attempt());
      turns.current = turn;
      return turn;
    },
    [readOnly, join],
  );
  const saveRef = useRef(save);
  saveRef.current = save;
  /** A save asked for here: nobody awaits it, so a text that didn't reach the file is said here. */
  const saveHere = useCallback(() => {
    if (saveAs.current) return saveAs.current();
    void saveRef.current().then((why) => {
      if (why && notWritten(why)) notSaved.current?.(why);
    });
  }, []);

  useEffect(() => {
    editorCb.current?.({
      dirty,
      text: () => nowText.current ?? "",
      save: async (as) => {
        const why = await saveRef.current(as);
        if (why) throw why;
      },
      goingTo: (file) => {
        going.current = file ? { file, sent: nowText.current ?? "" } : undefined;
      },
    });
  }, [dirty]);
  useEffect(
    () => () => {
      editorCb.current?.(null);
    },
    [],
  );

  // Ctrl+S saves the buffer, not the stale omc model: capture it before the app's shortcut. Only a buffer with
  // changes: the view stays mounted when hidden, and an edit made elsewhere (the diagram, the setup) is the app's to save
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // for the live text that takes over (live/host.ts): what is typed here, and where the person is
  useEffect(() => {
    textHeld.current = () =>
      dirtyRef.current && viewNow.current
        ? { file: nowFile.current, base: nowSaved.current, typed: viewNow.current.state.doc.toString() }
        : undefined;
    return () => void (textHeld.current = undefined);
  }, []);
  useLayoutEffect(
    () => () => {
      const view = viewNow.current;
      if (!view) return;
      const typed = dirtyRef.current ? { base: nowSaved.current, typed: view.state.doc.toString() } : undefined;
      const from = { ...handed(view, nowFile.current), ...typed, waiting: typedWhileWaiting.current };
      handOver.current = from;
      if (from.focused && from.file === showing.current) keepKeys(from);
    },
    [handOver, showing],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (commandKey(e) && !e.shiftKey && e.key.toLowerCase() === "s" && dirtyRef.current) {
        e.preventDefault();
        e.stopPropagation();
        saveHere();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Mod-s is what Vim's and Helix's `:w` runs (Ctrl S itself is the window's, above)
  const editorKeys = useMemo<KeyBinding[]>(
    () => [{ key: "Mod-s", preventDefault: true, run: () => (saveHere(), true) }, ...(keys ?? [])],
    [keys],
  );

  useEffect(() => {
    if (!active || leaving || readOnly || made) {
      typedWhileWaiting.current = "";
      return;
    }
    if (!behind) return;
    const onKey = (e: KeyboardEvent) => {
      typedWhileWaiting.current = withKey(typedWhileWaiting.current, e) ?? typedWhileWaiting.current;
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, behind, leaving, readOnly, made]);
  useEffect(() => {
    typedWhileWaiting.current = "";
  }, [model.file]);
  useEffect(() => {
    if (behind || leaving || readOnly || made || !view || text === null || textOf !== model.file) return;
    const buffered = typedWhileWaiting.current;
    if (!buffered) return;
    typedWhileWaiting.current = "";
    const { from, to } = view.state.selection.main;
    const caret = from + buffered.length;
    view.dispatch({
      changes: { from, to, insert: buffered },
      selection: { anchor: caret },
      scrollIntoView: true,
    });
    view.focus();
  }, [behind, leaving, readOnly, made, view, text, textOf, model.file]);

  useEffect(() => {
    if (behind || leaving || !view || !refocus.current) return;
    refocus.current = false;
    view.focus();
  }, [behind, leaving, view]);

  useLineSelect(view, line);

  return (
    <section className="stage-text" aria-label={`${model.name} text`}>
      <Head
        model={model}
        coming={coming}
        made={made}
        view={shown}
        onView={onView}
        status={
          dirty && (
            <span className="lbl" title={made ? "Made of the text as it was saved" : undefined}>
              unsaved
            </span>
          )
        }
      >
        <CopyKey text={text ?? undefined} />
        {readOnly ? (
          <span className="lbl" title={readOnly}>
            read-only
          </span>
        ) : (
          <Key size="sm" kind="primary" busy={busy} disabled={!dirty || busy} onClick={saveHere}>
            {busy ? "Saving…" : "Save"}
          </Key>
        )}
      </Head>
      {made?.body}
      {!made && behind && !leaving && text !== null && textOf === model.file && (
        <p className="code-reading">{error || "reading…"}</p>
      )}
      <div className="code-editor" inert={behind || leaving} hidden={!!made}>
        {text === null || textOf !== model.file ? (
          <p className="code-reading">{error || "reading…"}</p>
        ) : (
          <CodeEditor
            key={model.file}
            path={model.file}
            states={states}
            value={text}
            onChange={setText}
            readOnly={!!readOnly}
            keys={editorKeys}
            extra={readOnly ? [FOCUSABLE, lint] : lint}
            settings={settings}
            appTheme={theme}
            ariaLabel="Modelica source editor"
            language={modelica}
            base={base}
            onView={(shown) => {
              setView(shown);
              if (!shown) return;
              viewNow.current = shown;
              if (since.current !== null) {
                take(since.current);
                since.current = null;
              }
              handOver.current?.release?.();
              const from = handOver.current?.file === model.file ? handOver.current : undefined;
              handOver.current = undefined;
              const typed = carried.current;
              carried.current = undefined;
              const base = shown.state.doc.toString();
              if (from || typed !== undefined)
                goOn(shown, { ...(from ?? { anchor: 0, head: 0, focused: false }), base, typed });
              if (typed !== undefined && model.file) tookCarried(model.file);
              refocus.current = !!from?.focused;
            }}
          />
        )}
      </div>
      {error && (
        <p className="studio-var-error code-error" role="alert">
          {error}
        </p>
      )}
      {theirs !== null &&
        createPortal(
          // on the body: a Save from another view asks too, while this one is hidden
          <ChangedOnDisk
            name={fileOf(model)}
            since="Text read it, and what you typed isn't saved"
            joins
            onLoad={() => {
              take(theirs, true);
              // the other views show the file too
              if (model.file) void actions.openFile(model.file).catch((e: Error) => setError(e.message));
            }}
            onKeep={() => {
              // in the lines both changed; what they did in others stays. Changed again meanwhile, it asks again
              join(theirs, true);
              saveHere();
            }}
            onNotNow={() => {
              declined.current = true;
              setTheirs(null);
            }}
          />,
          document.body,
        )}
    </section>
  );
}

// The workspace's flow (the one file workflow): a folder, a hub or none, switched with the open work settled first;
// the documents opened and closed in it, Save as, a new hub, and an example's copy.
import { type Ask, ExampleBanner, exampleFromUrl, examplePackage, type Log, type useToasts } from "@paperboatlab/ui";
import type { Hub } from "@paperboatlab/ui/hub";
import {
  baseName,
  type Opening as OpeningState,
  type Workspace as Place,
  type SharedSettings,
  shell,
  tilde,
  type useOpening,
} from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useEffect } from "react";
import { useExamples } from "../library/examples.ts";
import type { MessageId, Values } from "../messages.ts";
import type { StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import type { Actions, OpenStep } from "../store/index.tsx";
import type { TextEditorHandle } from "../text/TextStage.tsx";
import { HELP, toast } from "./docs.ts";
import { afterTabsClose, classOf, isLib, lastModel, libId } from "./strip.ts";
import { type Doc, inside } from "./workspace.ts";

/** The example this window opened in place, from `paperboat example open`'s URL (paperboat#75): read once, as
 *  the page loads. Its banner tops the stage. */
export const opened = exampleFromUrl(location.search);

/** How long a settled page waits to be gone before it warns on leaving again: past the kit Morph's own wait for a
 *  navigation that never comes (4 s), for a Back whose page is down (the kit says nothing back). */
const LEAVE_MS = 6000;

/** What the server says of a workspace that is an example: its id and name, where its exports go, GitHub's copy. */
export type PlaceExample = { id: string; name: string; exports?: string; cache?: boolean };

/** A hub as the server lists it (`paperboat hub list --json`): the kit's Hub and its folder on this computer. */
export type AppHub = Hub & { root: string };

/** The workflow's dialogs: Open asks, Connect, our picker over the hub, a typed path in a browser. */
export type AskFor = "open" | "connect" | "pickOpen" | "pickSave" | "folder" | "file" | "copyTo";

/** The page asks before the open work goes: what is closing, and what follows. */
export type UnsavedAsk = { closing?: string; then: (autosave: boolean) => Promise<void> | void };

export type PlaceOf = {
  actions: Actions;
  current: string | null;
  docs: Doc[];
  editorHandle: RefObject<TextEditorHandle | null>;
  example: PlaceExample | null;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  fileDirty: boolean;
  home: string | undefined;
  hubs: AppHub[] | null;
  leaving: RefObject<boolean>;
  leftAt: RefObject<number>;
  malachite: boolean;
  model: StudioModel | undefined;
  modelCache: RefObject<Map<string, StudioModel>>;
  omc: OmcClient;
  opener: ReturnType<typeof useOpening>;
  place: Place | null | undefined;
  placeRoot: RefObject<string | null>;
  placeTab: (id: string, look: boolean) => void;
  readHubs: () => Promise<void>;
  readRecent: () => Promise<void | undefined>;
  say: (text: string, level?: Log["level"]) => void;
  setAsk: Dispatch<SetStateAction<AskFor | null>>;
  setDocs: Dispatch<SetStateAction<Doc[]>>;
  setExample: Dispatch<SetStateAction<PlaceExample | null>>;
  setFileOpen: Dispatch<SetStateAction<{ file: string; step?: OpenStep } | null>>;
  setHubs: Dispatch<SetStateAction<AppHub[] | null>>;
  setLibs: Dispatch<SetStateAction<{ cls: string; file?: string; line?: number }[]>>;
  setPinned: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setPlace: Dispatch<SetStateAction<Place | null | undefined>>;
  setQuestion: Dispatch<SetStateAction<Ask | null>>;
  setShownLib: Dispatch<SetStateAction<string | null>>;
  setUnsaved: Dispatch<SetStateAction<UnsavedAsk | null>>;
  setWorkspaceTick: Dispatch<SetStateAction<number>>;
  shared: SharedSettings;
  show: ReturnType<typeof useToasts>["show"];
  strip: string[];
};

export function usePlace(o: PlaceOf) {
  const {
    actions,
    current,
    docs,
    editorHandle,
    example,
    fail,
    fileDirty,
    home,
    hubs,
    leaving,
    leftAt,
    malachite,
    model,
    modelCache,
    omc,
    opener,
    place,
    placeRoot,
    placeTab,
    readHubs,
    readRecent,
    say,
    setAsk,
    setDocs,
    setExample,
    setFileOpen,
    setHubs,
    setLibs,
    setPinned,
    setPlace,
    setQuestion,
    setShownLib,
    setUnsaved,
    setWorkspaceTick,
    shared,
    show,
    strip,
  } = o;
  /** A create/delete/duplicate changed the folder: read its tree again. */
  const refreshWorkspace = () => setWorkspaceTick((t) => t + 1);

  useEffect(() => {
    if (actions.notice.text) say(actions.notice.text, actions.notice.failed ? "error" : "info");
  }, [actions.notice]);

  const saveCurrent = async () => {
    const editor = editorHandle.current;
    if (editor?.dirty) return editor.save();
    return actions.save();
  };

  /** What the workspace is now (the server's word): the tabs and models outside it go. */
  const applyPlace = (next: Place | null) => {
    const root = next?.root ?? null;
    setPlace(next);
    setExample((next as (Place & { example?: PlaceExample }) | null)?.example ?? null);
    void readRecent();
    if (root === placeRoot.current) return;
    placeRoot.current = root;
    const keep = (f: string) => root !== null && inside(f, root);
    setDocs((list) => list.filter((d) => keep(d.file)));
    setPinned((now) => new Set([...now].filter(keep)));
    for (const f of [...modelCache.current.keys()]) if (!keep(f)) modelCache.current.delete(f);
    if (next?.kind === "hub") void readHubs();
  };
  const readPlace = () =>
    omc.op<Place | { kind: null }>("workspace").then((w) => applyPlace(w.kind ? (w as Place) : null));
  useEffect(() => void readPlace().catch((e: Error) => fail(e, "articula.msg.workspace-unreadable")), [omc]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Switch documents: save the current one first (unless it is being let go), so a tab is never a stale
   *  buffer. A file from outside the workspace switches it: the server says where to. */
  const openDocument = async (file: string, content?: string, autosave = true, look = false) => {
    setShownLib(null); // a model picked comes in front of a lock tab (articula#154)
    if (docs.some((d) => d.file === file)) placeTab(file, look);
    if (file === model?.file) return;
    const cached = content === undefined ? modelCache.current.get(file) : undefined;
    if (!cached) setFileOpen({ file }); // before the autosave: it waits on omc too
    try {
      const editor = editorHandle.current;
      if (autosave && editor?.dirty) await editor.save();
      else if (autosave && actions.dirty) await actions.save();
      if (cached) actions.restore(cached);
      else {
        await actions.openFile(file, content, (step) => setFileOpen((o) => (o?.file === file ? { file, step } : o)));
        await readPlace();
      }
      if (!docs.some((d) => d.file === file)) placeTab(file, look);
    } catch (err) {
      fail(err as Error, "articula.msg.model-not-opened");
    } finally {
      setFileOpen((o) => (o?.file === file ? null : o));
    }
  };

  /** Close tabs (the kit's rules: the right neighbour shows, else the left; none left: no model). The
   *  shown one is saved by openDocument before it goes, unless `autosave` is off (Don't save). */
  const closeDocuments = async (asked: string[], autosave = true) => {
    const loaded = model?.file ?? null;
    // the last model stays open (one model at a time in OMC): with one model open, a close that would take it leaves it
    const paths = docs.length < 2 && lastModel(strip, asked) && loaded ? asked.filter((p) => p !== loaded) : asked;
    const after = afterTabsClose(strip, current, loaded, paths);
    setDocs((list) => list.filter((d) => !paths.includes(d.file)));
    setLibs((list) => list.filter((l) => !paths.includes(libId(l.cls))));
    setPinned((now) => new Set([...now].filter((f) => !paths.includes(f))));
    for (const f of paths) if (!autosave) modelCache.current.delete(f);
    if (after.load && after.load !== loaded) await openDocument(after.load, undefined, autosave, true);
    else if (!after.load) actions.close();
    setShownLib(after.current && isLib(after.current) ? classOf(after.current) : null);
  };

  /** Before the window goes to another app (Switch app…, another app's file, Back through a morph): Unsaved asks
   *  first; Save saves (a save that fails stays here, its toast says why), Don't save leaves without the page asking
   *  again (paperboat-ui#129). Cancel stays. */
  const settle = () =>
    new Promise<boolean>((ok) =>
      guard(undefined, async (autosave) => {
        try {
          const editor = editorHandle.current;
          if (autosave && editor?.dirty) await editor.save();
          else if (autosave && actions.dirty) await actions.save();
          // until the page goes; a morph that doesn't (its page down, Back's too, or a New window) gives the warning back
          leaving.current = true;
          clearTimeout(leftAt.current);
          leftAt.current = window.setTimeout(() => {
            leaving.current = false;
          }, LEAVE_MS);
          ok(true);
        } catch (err) {
          fail(err as Error, "articula.msg.not-saved");
          ok(false);
        }
      }),
    );
  /** The window stays here (a New window opened, or the other app's page didn't answer): the page asks again on leaving. */
  const stayed = () => {
    clearTimeout(leftAt.current);
    leaving.current = false;
  };
  const stay = (err: unknown, id: MessageId, params?: Values) => {
    stayed();
    fail(err as Error, id, params);
  };
  /** After a morph that goes: here only when it went elsewhere (New window) or not at all. */
  const went = () => {
    if (shared.open === "window") stayed();
  };
  /** Unsaved changes ask first (Save, Don't save, Cancel) before `then` lets the shown model go. */
  const guard = (closing: string | undefined, then: (autosave: boolean) => Promise<void> | void) =>
    model && fileDirty ? setUnsaved({ closing, then }) : void then(true);
  const closing = place?.kind === "hub" ? "the hub" : "the folder";
  /** Open folder, Connect, Close: the server switches; the model in the old workspace goes (asked first). */
  // `what`: the folder or hub on its way: Start, the well and Connect to a hub say so until it is open
  const switchPlace = (
    what: Omit<OpeningState, "error" | "detail"> | null,
    go: () => Promise<Place | { kind: null }>,
  ) =>
    guard(closing, async () => {
      const work = async () => {
        const w = await go();
        const next = w.kind ? (w as Place) : null;
        applyPlace(next);
        if (model?.file && !(next && inside(model.file, next.root))) actions.close();
      };
      try {
        await (what ? opener.open(what, work) : work());
      } catch (e) {
        fail(e as Error, "articula.msg.open-failed");
        void readRecent();
      }
    });
  const openFolder = (path: string) =>
    switchPlace({ name: baseName(path), path }, () => omc.op("open_folder", { path }));
  const connect = (id: string) =>
    switchPlace({ name: hubs?.find((h) => h.id === id)?.name ?? "the hub", hub: id }, () =>
      omc.op("connect", { hub: id }),
    );
  const closePlace = () => switchPlace(null, () => omc.op("close_workspace"));
  const pickFolder = () => {
    const sh = shell();
    if (!sh) return setAsk("folder");
    void sh.pickFolder("Open folder").then((p) => p && openFolder(p));
  };
  /** The banner's Copy: into the folder the example was opened from, else one picked like Open folder's;
   *  the CLI opens the copy in a new window. */
  const copyExample = (to?: string) => {
    if (!example) return;
    if (!to) {
      const sh = shell();
      if (!sh) return setAsk("copyTo");
      return void sh.pickFolder("Copy the example to").then((p) => p && copyExample(p));
    }
    void omc.op<{ path: string }>("example_copy", { example: example.id, to }).then(
      (r) => show(toast("articula.msg.example-copied", { name: example.name, path: tilde(r.path, home) })),
      (e) => fail(e, "articula.msg.example-not-copied"),
    );
  };
  // its Copy goes to the folder it was opened from (the URL's `to`), else one the user picks
  const exampleTo = opened?.id === example?.id ? opened?.to : undefined;
  // where an example's Copy goes: the open folder; in an example's own window, the folder it came from
  const copyTo = example ? exampleTo : place?.root;
  // the examples for Ctrl K, Open example, and the offer to install the package of one you don't have
  const {
    examples,
    offer,
    offerExample,
    closeOffer,
    openExample,
    installAndOpen,
    footer: exampleFooter,
  } = useExamples(omc, copyTo, show, fail);
  const banner = example && (
    <div data-help={HELP["example-banner"]} style={{ display: "contents" }}>
      <ExampleBanner
        name={example.name}
        pkg={examplePackage(
          examples.find((x) => x.id === example.id && x.source !== "index") ?? { package: null, version: null },
        )}
        folder={exampleTo && tilde(exampleTo, home)}
        cache={example.cache}
        onCopy={() => copyExample(exampleTo)}
      />
    </div>
  );
  /** A local .mo: the system's dialog in a Paperboat window, a typed path in a browser. */
  const pickLocal = () => {
    const sh = shell();
    if (!sh) return setAsk("file");
    void sh.pickFile(["mo"], "Open a model").then((p) => p && void openDocument(p));
  };
  /** File › Open file…: our picker in a hub; outside one, ask (a local file or a hub) when Malachite is here. */
  const openFile = () =>
    place?.kind === "hub" ? setAsk("pickOpen") : malachite ? (setAsk("open"), void readHubs()) : pickLocal();
  const openConnect = () => (setAsk("connect"), void readHubs());
  /** Save as: our picker in a hub; the system's dialog in a Paperboat window; a download in a browser. Then
   *  the new file is the one open (its workspace, when it lies outside). */
  const saveAsTo = async (path: string) => {
    const old = model?.file;
    try {
      await actions.saveAs(path);
      if (old && old !== path) {
        modelCache.current.delete(old);
        setDocs((list) => list.filter((d) => d.file !== old));
      }
      await actions.openFile(path);
      await readPlace();
    } catch (e) {
      fail(e as Error, "articula.msg.not-saved");
    }
  };
  const saveAs = () => {
    if (!model) return;
    const name = model.file ? baseName(model.file) : `${model.name}.mo`;
    if (place?.kind === "hub") return setAsk("pickSave");
    const sh = shell();
    if (sh)
      return void sh.pickSave(name, ["mo"], "Save the model as").then((p) => {
        if (p) void saveAsTo(p);
      });
    void actions.source().then(
      (text) => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
        a.download = name;
        a.click();
        URL.revokeObjectURL(a.href);
      },
      (e: Error) => fail(e, "articula.msg.not-saved"),
    );
  };
  const newHub = () =>
    setQuestion({
      help: HELP["new-hub"],
      title: "New hub",
      label: "Name",
      placeholder: "e.g. tank-lab",
      ok: "Make",
      run: (name) =>
        omc.op<AppHub[] | null>("hub_new", { name }).then(
          (list) => {
            setHubs(Array.isArray(list) ? list : null);
            const made = Array.isArray(list) ? list.find((h) => h.name === name) : undefined;
            if (made) connect(made.id);
          },
          (e) => fail(e, "articula.msg.hub-not-made"),
        ),
    });
  return {
    banner,
    closeDocuments,
    closeOffer,
    closePlace,
    connect,
    copyExample,
    exampleFooter,
    examples,
    guard,
    installAndOpen,
    newHub,
    offer,
    offerExample,
    openConnect,
    openDocument,
    openExample,
    openFile,
    openFolder,
    pickFolder,
    pickLocal,
    readPlace,
    refreshWorkspace,
    saveAs,
    saveAsTo,
    saveCurrent,
    settle,
    stay,
    switchPlace,
    went,
  };
}

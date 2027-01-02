// The workspace's flow (the one file workflow): a folder, a hub or none, switched with the open work settled first;
// the documents opened and closed in it, Save as, a new hub, and an example's copy.
/** The example this window opened in place, from `paperboat example open`'s URL (paperboat#75): read once, as
 *  the page loads. Its banner tops the stage. */
import {
  copyExampleTo,
  download,
  ExampleBanner,
  exampleCopied,
  exampleFooter,
  exampleFromUrl,
  exampleNotCopied,
  examplePackage,
  hubsWindow,
  type Log,
  type SearchItem,
  type useToasts,
} from "@paperboatlab/ui";
import type { DocStates } from "@paperboatlab/ui/editor";
import type { Hub } from "@paperboatlab/ui/hub";
import {
  baseName,
  type Opening as OpeningState,
  type SharedSettings,
  shell,
  tilde,
  type useOpening,
  type Workspace as Place,
} from "@paperboatlab/ui/workspace";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { type Offer, useExamples } from "../library/examples.ts";
import type { MessageId, Values } from "../messages.ts";
import type { StudioModel } from "../model/types.ts";
import type { OmcClient } from "../omc/omc.ts";
import { usePage, useWorkflow } from "../state/page.tsx";
import type { Actions, OpenStep } from "../store/index.tsx";
import type { TextEditorHandle } from "../text/TextStage.tsx";
import { HELP, toast } from "./docs.ts";
import { freePath, treeFiles } from "./guest.ts";
import { afterTabsClose, classOf, isLib, lastModel, libId, type LibTab } from "./strip.ts";
import { type Doc, inside, inWorkspace, type Workspace } from "./workspace.ts";

export const opened = exampleFromUrl(location.search);

/** How long a settled page waits to be gone before it warns on leaving again: past the kit Morph's own wait for a
 *  navigation that never comes (4 s), for a Back whose page is down (the kit says nothing back). */
const LEAVE_MS = 6000;

/** What the server says of a workspace that is an example: its id and name, where its exports go, GitHub's copy. */
export type PlaceExample = { id: string; name: string; exports?: string };

/** A hub as the server lists it (`paperboat hub list --json`): the kit's Hub and its folder on this computer. */
export type AppHub = Hub & { root: string };

export type PlaceOf = {
  actions: Actions;
  current: string | null;
  docStates: DocStates;
  docs: Doc[];
  editorHandle: RefObject<TextEditorHandle | null>;
  example: PlaceExample | null;
  fail: (e: Error, id?: MessageId, params?: Values) => void;
  fileDirty: boolean;
  /** A shared hub's guest: Save as and the examples stay in the hub. */
  guest: boolean;
  home: string | undefined;
  setLeaving: (leaving: boolean) => void;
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
  setDocs: Dispatch<SetStateAction<Doc[]>>;
  setExample: Dispatch<SetStateAction<PlaceExample | null>>;
  setFileOpen: Dispatch<SetStateAction<{ file: string; step?: OpenStep; cached?: boolean } | null>>;
  setLibs: Dispatch<SetStateAction<LibTab[]>>;
  setPinned: Dispatch<SetStateAction<ReadonlySet<string>>>;
  setPlace: Dispatch<SetStateAction<Place | null | undefined>>;
  setShownLib: Dispatch<SetStateAction<string | null>>;
  setWorkspaceTick: Dispatch<SetStateAction<number>>;
  shared: SharedSettings;
  show: ReturnType<typeof useToasts>["show"];
  strip: string[];
  /** Something is still running here (said before closing to update). */
  working?: () => boolean;
};

export function usePlace(o: PlaceOf) {
  const {
    actions,
    current,
    docStates,
    docs,
    editorHandle,
    example,
    fail,
    fileDirty,
    guest,
    home,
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
    setDocs,
    setExample,
    setFileOpen,
    setLeaving,
    setLibs,
    setPinned,
    setPlace,
    setShownLib,
    setWorkspaceTick,
    shared,
    show,
    strip,
    working,
  } = o;
  const { setAsk, setUnsaved, setChanged } = useWorkflow();
  const { state } = usePage();
  /** A create/delete/duplicate changed the folder: read its tree again. */
  const refreshWorkspace = () => setWorkspaceTick((t) => t + 1);

  useEffect(() => {
    if (actions.notice.text) say(actions.notice.text, actions.notice.failed ? "error" : "info");
  }, [actions.notice]);

  /** `base`: the file's text a person was asked about and chose to write over; null: the file is gone, and they chose to
   *  write it again. */
  const saveCurrent = async (asked?: boolean, base?: string | null): Promise<void> => {
    // its file is gone: Save is Save as
    if (actions.gone) return saveAs();
    const editor = editorHandle.current;
    if (editor?.dirty) return editor.save();
    const file = model?.file;
    try {
      await actions.save(undefined, asked, base);
    } catch (e) {
      const { id } = e as { id?: string };
      // gone before the window had heard of it
      if (id === "articula.msg.file-removed") {
        actions.lose();
        return saveAs();
      }
      if (id !== "articula.msg.changed-on-disk" || !file) throw e;
      // the file holds something else than the Diagram's changes were made from: which stays, as Text asks (#420)
      const theirs = await actions.fileText();
      const which = await new Promise<"load" | "keep" | null>((done) => setChanged({ name: baseName(file), done }));
      setChanged(null);
      if (which === "load") return void (await actions.openFile(file));
      // changed again meanwhile, it asks again
      if (which === "keep") return saveCurrent(true, theirs);
      throw e;
    }
  };

  /** The autosave of the shown model before it is let go. False: it couldn't be written, its toast says why, and
   *  whatever wanted it gone stops (#412). */
  const autosaved = async () => {
    try {
      const editor = editorHandle.current;
      if (editor?.dirty) await editor.save();
      await actions.settle();
      return true;
    } catch (err) {
      fail(err as Error, "articula.msg.not-saved");
      return false;
    }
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
  /** `beside`: answered while omc works (a run), which the connection would otherwise wait for. */
  const readPlace = (beside = false) =>
    (beside ? omc.read<Place | { kind: null }>("workspace") : omc.op<Place | { kind: null }>("workspace")).then((w) =>
      applyPlace(w.kind ? (w as Place) : null),
    );
  useEffect(() => void readPlace().catch((e: Error) => fail(e, "articula.msg.workspace-unreadable")), [omc]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The file on its way to be shown, and whether it came: the one asked for last. */
  const coming = useRef<{ file: string; shows: Promise<boolean> } | null>(null);
  /** Switch documents: save the current one first (unless it is being let go), so a tab is never a stale
   *  buffer. A file from outside the workspace switches it: the server says where to. */
  const asked = useRef(false); // a document was asked for: none is opened on the window's own after that
  const openDocument = async (file: string, content?: string, autosave = true, look = false) => {
    asked.current = true;
    setShownLib(null); // a model picked comes in front of a lock tab (articula#154)
    const known = docs.some((d) => d.file === file);
    if (known) placeTab(file, look);
    if (file === model?.file) {
      coming.current = null; // it stays, whatever was on its way
      setFileOpen(null); // and takes letters again: nothing is on its way in its place
      return;
    }
    // a double click asks twice
    const same = content === undefined && coming.current?.file === file ? coming.current : null;
    const me = same ?? { file, shows: Promise.resolve(false) };
    if (!same) {
      coming.current = me;
      me.shows = bring(file, content, autosave, () => coming.current === me);
    }
    if ((await me.shows) && !known) placeTab(file, look);
    if (coming.current === me) coming.current = null;
  };
  /** `last`: whether nothing else was asked for since. */
  const bring = async (file: string, content: string | undefined, autosave: boolean, last: () => boolean) => {
    // omc holds one class of a name: with another open file's class of the same name loaded since, the kept model is
    // no longer what omc has, and an edit or a save would go to the other's class. That file is read again.
    const kept = content === undefined ? modelCache.current.get(file) : undefined;
    const cached = kept && !docs.some((d) => d.file !== file && d.name === kept.name) ? kept : undefined;
    /** The shown model is saved, with what was changed till now, and kept as it is, drawn yet or not. */
    const letGo = async () => {
      if (!last() || !(await autosaved()) || !last()) return false;
      const left = actions.shown();
      if (left?.file && !left.unread) modelCache.current.set(left.file, left);
      return true;
    };
    // before the autosave, which waits on omc too: from here the text on its way out takes no letters (they would be lost)
    setFileOpen({ file, cached: !!cached });
    try {
      if (autosave && !(await letGo())) return false;
      if (cached) actions.restore(cached);
      else {
        const said = (step: OpenStep) => setFileOpen((o) => (o?.file === file ? { file, step } : o));
        if (!(await actions.openFile(file, content, said, autosave ? letGo : undefined))) return false;
        await readPlace();
      }
      return true;
    } catch (err) {
      fail(err as Error, "articula.msg.model-not-opened");
      if ((err as { id?: string }).id === "articula.msg.file-gone") refreshWorkspace(); // its row goes
      return false;
    } finally {
      setFileOpen((o) => (o?.file === file ? null : o));
    }
  };

  /** Close tabs (the kit's rules: the right neighbour shows, else the left; none left: no model). The
   *  shown one is saved by openDocument before it goes, unless `autosave` is off (Don't save). */
  const closeDocuments = async (asked: string[], autosave = true): Promise<void> => {
    const loaded = model?.file ?? null;
    // the last model stays open (one model at a time in OMC): with one model open, a close that would take it leaves it
    const paths = docs.length < 2 && lastModel(strip, asked) && loaded ? asked.filter((p) => p !== loaded) : asked;
    // the shown model's tab goes only once its work is in the file; one that can't be written stays, and it asks
    if (autosave && loaded && paths.includes(loaded) && fileDirty && !(await autosaved()))
      return guard(undefined, (again) => closeDocuments(asked, again));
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
  const settle = () => settled();
  /** `settle`, naming what goes with the window when there is such a thing. */
  const settled = (what?: string) =>
    new Promise<boolean>((ok) =>
      guard(what, async (autosave) => {
        if (autosave && !(await autosaved())) return ok(false);
        // until the page goes; a morph that doesn't (its page down, Back's too, or a New window) gives the warning back.
        // Told at once: what comes next may leave before React draws again
        flushSync(() => setLeaving(true));
        clearTimeout(leftAt.current);
        leftAt.current = window.setTimeout(() => setLeaving(false), LEAVE_MS);
        ok(true);
      }),
    );
  /** The window stays here (a New window opened, or the other app's page didn't answer): the page asks again on leaving. */
  const stayed = () => {
    clearTimeout(leftAt.current);
    setLeaving(false);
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
  /** Open folder, Close: the server switches; the model in the old workspace goes (asked first). */
  // `what`: the folder or hub on its way: Start and the well say so until it is open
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
  const closePlace = () => switchPlace(null, () => omc.op("close_workspace"));
  /** Before the Launcher takes this window to another hub: unsaved work is asked about, as on the way to another app. */
  const leave = (go: () => void) => void settled(closing).then((ok) => ok && go());
  const pickFolder = () => {
    const sh = shell();
    if (!sh) return setAsk("folder");
    void sh.pickFolder("Open folder").then((p) => p && openFolder(p));
  };
  /** The example copied into `to`, or where the kit finds or asks for it; the CLI opens the copy in a new window, and
   *  the kit says how it went. */
  const copyInto = (to: string | undefined) => {
    if (!example) return;
    copyExampleTo({
      name: example.name,
      from: to,
      copy: (to) =>
        omc.op<{ path: string }>("example_copy", { example: example.id, to }).then(
          (r) => tilde(r.path, home),
          (e: Error) => {
            say(e.message, "error");
            throw e;
          },
        ),
      ask: () => setAsk("copyTo"),
      show,
    });
  };
  const copyExample = (to: string) => copyInto(to);
  // its Copy goes to the folder it was opened from (the URL's `to`), else one the user picks
  const exampleTo = opened?.id === example?.id ? opened?.to : undefined;
  // where an example's Copy goes: the open folder; in an example's own window, the folder it came from
  const copyTo = example ? exampleTo : place?.root;
  // the examples for Ctrl K, Open example, and the offer to install the package of one you don't have
  const { examples, offer, offerExample, openExample } = useExamples(
    omc,
    copyTo,
    show,
    fail,
    state.dialogs.search,
    guest,
    working,
  );
  /** A guest's example: a copy in a new folder of the hub, then its model; nothing opens on the host's computer. */
  const copyIntoHub = async (id: string) => {
    const root = place!.root;
    const name = examples.find((x) => x.id === id)?.name ?? id;
    const copy = await omc.op<{ path: string }>("example_copy", { example: id, to: root }).catch((e: Error) => {
      say(e.message, "error");
      show(exampleNotCopied(name, e));
    });
    if (!copy) return;
    refreshWorkspace();
    // from here on it is in the hub: a failure is its own, never "not copied"
    try {
      const folder = inWorkspace(copy.path, root);
      const files = await omc.op<Workspace>("tree").then(treeFiles);
      const main = files.find((f) => f.path.startsWith(`${folder}/`) && f.path.endsWith(".mo"));
      if (main) await openDocument(`${root}/${main.path}`);
      // the Modelica Standard Library is the host's to install: an example that uses it says so where there is none
      let lacks = false;
      if (main) {
        const { text } = await omc.op<{ text: string }>("read_file", { file: `${root}/${main.path}` });
        const { libraries } = await omc.op<{ libraries: { name: string }[] }>("packages", { action: "status" });
        lacks = /\bModelica\./.test(text) && !libraries.some((l) => l.name === "Modelica");
      }
      const without = () => toast("articula.msg.example-without-modelica", { name, path: folder });
      show(lacks ? without() : exampleCopied(name, folder, "hub"));
    } catch (e) {
      fail(e as Error);
    }
  };
  const needsHost = (o: Offer) => show(toast("articula.msg.example-needs", { name: o.name, package: o.package! }));
  const banner = example && (
    <div data-help={HELP["example-banner"]} style={{ display: "contents" }}>
      <ExampleBanner
        name={example.name}
        pkg={examplePackage(
          examples.find((x) => x.id === example.id && x.source !== "index") ?? { package: null, version: null },
        )}
        folder={exampleTo && tilde(exampleTo, home)}
        // into the folder the example was opened from, else one picked like Open folder's, else one typed
        onCopy={() => copyInto(exampleTo)}
      />
    </div>
  );
  /** A local .mo: the system's dialog in a Paperboat window, a typed path in a browser. */
  const pickLocal = () => {
    const sh = shell();
    if (!sh) return setAsk("file");
    void sh.pickFile(["mo"], "Open a model").then((p) => p && void openDocument(p));
  };
  /** File › Open file…: our picker in a hub; outside one, ask (a local file or a hub) when Malachite is here and the
   *  Launcher can draw its Hubs window. */
  const openFile = () =>
    place?.kind === "hub"
      ? setAsk("pickOpen")
      : malachite && hubsWindow(place?.root)
        ? (setAsk("open"), void readHubs())
        : pickLocal();
  const hubFiles = () => omc.op<Workspace>("tree").then(treeFiles);
  /** A guest's Save as: a new file of the hub with the text as it stands, written as a dropped file is (`open` with
   *  its content), which never writes over another one; a taken name is numbered. The model's own name is the file
   *  everyone types into already. The file it is in. */
  const saveCopy = async (path: string) => {
    const root = place!.root;
    const live = typeof actions.live === "object" ? actions.live : undefined;
    const own = model!.file;
    if (path === own) {
      await live?.save();
      return path;
    }
    const asked = inWorkspace(path, root);
    const free = freePath(asked, new Set((await hubFiles()).map((f) => f.path)));
    // the text everyone sees; a library's class has none, so its listing, as the desktop's Save as writes it
    const text = live?.status().joined
      ? live.text()
      : own && inside(own, root)
        ? await actions.fileText()
        : `${await actions.source()}\n`;
    await actions.openFile(`${root}/${free}`, text).catch(async (e: Error) => {
      // the file is written before omc reads it: text that doesn't parse is a copy all the same
      const written = (await hubFiles()).some((f) => f.path === free);
      refreshWorkspace();
      throw written ? Object.assign(e, { copyWritten: true }) : e;
    });
    refreshWorkspace();
    if (free !== asked) show(toast("articula.msg.saved-numbered", { name: baseName(free), taken: baseName(asked) }));
    return `${root}/${free}`;
  };
  /** Save as: our picker in a hub; the system's dialog in a Paperboat window; a download in a browser. Then
   *  the new file is the one open (its workspace, when it lies outside). */
  const saveAsTo = async (path: string) => {
    const old = model?.file;
    const editor = editorHandle.current;
    const from = guest || old === path ? undefined : old;
    if (from) docStates.rename(from, path); // the new file takes its place, and its undo
    // what is typed while it is on its way goes with the window into the new file (#1064)
    if (old !== path) editor?.goingTo(path);
    try {
      if (actions.gone) {
        // there is no file to save from: the text is written into the new one, as a dropped file is (never over another)
        await actions.openFile(path, kept());
        actions.back();
      } else if (guest) path = await saveCopy(path);
      else {
        // text typed in the Text view is saved by it, as Save does (#436); onto the model's own file it is Save
        if (editor?.dirty)
          await editor.save(path === old ? undefined : path).catch(async (e: Error) => {
            if (old) await backTo(old);
            throw e;
          });
        else if (path === old) await saveCurrent(true);
        // written while a run holds omc: the window is on the new file already
        const there = !editor?.dirty && path !== old && (await actions.saveAs(path));
        if (!editor?.dirty && !there) await actions.openFile(path);
      }
      await readPlace(true);
      // last: the save as of the diagram's changes shows the old file once more, and keeps it, before the new one
      if (old && old !== path) {
        modelCache.current.delete(old);
        setDocs((list) => list.filter((d) => d.file !== old));
      }
    } catch (e) {
      editor?.goingTo(undefined);
      if (from) docStates.rename(path, from);
      const id =
        e instanceof Error && "copyWritten" in e ? "articula.msg.save-as-copy-written" : "articula.msg.not-saved";
      fail(e as Error, id);
    }
  };
  /** The server goes to a file's folder before it reads it, and stays there when omc then can't (typed text that
   *  doesn't parse): back to this model's, loaded again, so its Save still works. */
  const backTo = async (file: string) => {
    const root = place?.root;
    try {
      if (!root || (await omc.op<{ root?: string }>("workspace")).root === root) return;
      await omc.op("open_folder", { path: root });
      await omc.op("open", { file });
    } catch (e) {
      fail(e as Error, "articula.msg.model-not-opened");
    }
  };
  /** What is kept of a model whose file is gone: the text as typed, else as it was last read. */
  const kept = () => (editorHandle.current?.dirty ? editorHandle.current.text() : actions.lastText());
  const fileName = () => (model?.file ? baseName(model.file) : `${model?.name}.mo`);
  const downloadText = (text: string) => download(fileName(), new Blob([text], { type: "text/plain" }));
  const downloadCopy = () => downloadText(kept());
  const saveAs = () => {
    if (!model) return;
    const name = fileName();
    if (place?.kind === "hub") return setAsk("pickSave");
    const sh = shell();
    if (sh)
      return void sh.pickSave(name, ["mo"], "Save the model as").then((p) => {
        if (p) void saveAsTo(p);
      });
    if (actions.gone) return downloadCopy();
    const editor = editorHandle.current;
    void (editor?.dirty ? Promise.resolve(editor.text()) : actions.source().then((text) => `${text}\n`)).then(
      downloadText,
      (e: Error) => fail(e, "articula.msg.not-saved"),
    );
  };
  return {
    asked,
    banner,
    downloadCopy,
    closeDocuments,
    closePlace,
    copyExample,
    exampleSays: (sel: SearchItem | undefined) => {
      const said = exampleFooter(examples, sel);
      return said && guest ? "Its package isn't on the host's computer" : said;
    },
    examples,
    guard,
    leave,
    offer,
    offerExample: guest ? needsHost : offerExample,
    openDocument,
    openExample: guest ? copyIntoHub : openExample,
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

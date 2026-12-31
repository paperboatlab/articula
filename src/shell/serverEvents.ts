// The server's events: omc's log lines into the Console, libraries installed or removed anywhere
// (paperboat#258), omc's session lost and back; and the toasts and the Console's say and fail they speak through.
import { engineEventOf, kitToast, type Log, useEngineNotices, useToasts } from "@paperboatlab/ui";
import { type Dispatch, useCallback, useEffect, useRef, useState } from "react";
import { libraryNews } from "../library/news.ts";
import type { MessageId, Values } from "../messages.ts";
import type { OmcClient, OmcStatus } from "../omc/omc.ts";
import type { PageAction } from "../state/page.tsx";
import type { Actions } from "../store/index.tsx";
import { failed, toast } from "./docs.ts";
import { engineSaid, type EngineSaid } from "./engine.ts";
import { type Guest, guestWhy } from "./guest.ts";

export type ServerEventsOf = {
  actions: Actions;
  dispatch: Dispatch<PageAction>;
  guest: Guest | undefined;
  omc: OmcClient;
  status: OmcStatus;
};

export function useServerEvents(o: ServerEventsOf) {
  const { actions, dispatch, guest, omc, status } = o;
  const say = (text: string, level: Log["level"] = "info") => dispatch({ type: "console/log", line: { level, text } });
  // omc's own messages stream into the Console while it works; the server pushes them.
  useEffect(() => {
    omc.onLog((message) => {
      const at = message.file ? ` (${message.file}${message.line ? `:${message.line}` : ""})` : "";
      dispatch({
        type: "console/log",
        line: { level: message.level === "warning" ? "warn" : message.level, text: `${message.text}${at}` },
      });
    });
  }, [omc]);
  // Toasts (kit §10): background work and its end; the Console keeps the log lines. A failure also
  // toasts, as the Console is often hidden.
  const notes = useToasts();
  const { show } = notes;
  // a failure: the Console has its words; the toast is a catalogue message (`{error}` its words), else the kit's
  const fail = (e: Error, id?: MessageId, params?: Values) => {
    say(e.message, "error");
    if (id) show(failed(id, e, params));
    else notes.fail(e);
  };
  // the Launcher didn't open: the kit's words for it, as its own windows say it
  const launcherFailed = (e: Error) => {
    say(e.message, "error");
    show(kitToast("kit.msg.launcher-not-opened", { error: e.message }));
  };
  // a Modelica library installed or removed anywhere (paperboat#258): an added one is loaded at once and the Library
  // reads it again, with no restart; the toast says what and from where
  const [libraries, setLibraries] = useState(0); // bumped by each library loaded: the Library reads omc again
  const recheckNeeds = useRef(() => {});
  const loadLibrary = useRef(actions.loadLibrary);
  loadLibrary.current = actions.loadLibrary;
  useEffect(
    () =>
      omc.onPackages((change) => {
        const news = libraryNews(change);
        const said = { ...toast(news.said.id), title: news.said.title, detail: news.said.detail };
        // the news says the library is here: said once omc has loaded it (#277)
        const id = show(
          news.load.length
            ? { ...toast("articula.msg.library-loading", { library: news.load.join(", ") }), state: "working" }
            : said,
        );
        void Promise.allSettled(news.load.map((lib) => loadLibrary.current(lib))).then((done) => {
          setLibraries((n) => n + 1);
          if (!news.load.length) return;
          const failed = done.flatMap((d, i) => (d.status === "rejected" ? [news.load[i]] : []));
          show({
            id,
            ...(failed.length
              ? toast("articula.msg.libraries-not-loaded", { title: news.said.title, names: failed.join(", ") })
              : said),
          });
          recheckNeeds.current(); // a model's needs notice: a library it lacked may be here now
        });
      }),
    [omc, show],
  );
  // A toolkit with boards installed, updated or removed anywhere: omc has its parts by now. The model and the Library
  // read them again; nothing is said, as whatever installed it has.
  const renewParts = useRef(actions.renewParts);
  renewParts.current = actions.renewParts;
  useEffect(
    () =>
      omc.onParts(() => {
        void renewParts.current().finally(() => {
          setLibraries((n) => n + 1);
          recheckNeeds.current();
        });
      }),
    [omc],
  );
  // The engine's news (paperboat#663): Podman starting or failed, its machine missing (made only by the key, through the
  // server), a failed pull, a runtime run natively or emulated. The kit says each once; the splash says "Starting Podman".
  const listen = useCallback(
    (on: (msg: unknown) => void) => omc.onRuntime((event) => on({ type: "runtime", event })),
    [omc],
  );
  useEngineNotices(listen, {
    show,
    dismiss: notes.dismiss,
    app: "articula",
    makeMachine: guestWhy(guest, "make-machine") ? undefined : () => omc.op("make_machine"),
  });
  const [engine, setEngine] = useState<EngineSaid>(null);
  useEffect(
    () =>
      omc.onRuntime((event) => {
        const e = engineEventOf({ type: "runtime", event });
        if (e) setEngine((was) => engineSaid(e, was));
      }),
    [omc],
  );
  // omc's session: a loss after it was up stays until dismissed; its return turns the same toast done.
  const session = useRef<{ up: boolean; id?: number }>({ up: false });
  useEffect(() => {
    const s = session.current;
    if (status.state === "ready" && s.id !== undefined) {
      show({ id: s.id, ...toast("articula.msg.omc-back") });
      s.id = undefined;
    } else if (status.state === "failed" && s.up && s.id === undefined) {
      s.id = show(toast("articula.msg.omc-stopped"));
    }
    if (status.state === "ready") s.up = true;
  }, [status.state, show]);
  // a shared hub's page that lost its server (the kit's NoConnection says it once that lasts a moment)
  const [cut, setCut] = useState(false);
  useEffect(() => omc.onLine?.((up) => setCut(!up)), [omc]);
  return { cut, engine, fail, launcherFailed, libraries, loadLibrary, notes, recheckNeeds, say, setLibraries, show };
}

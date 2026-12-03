// The run notch (articula#100): Simulate, the model's check and the station in the stage bay's foot, on the kit's Notch as
// Simplicial's run player, so the canvas keeps its full height. At rest its key visual: ✓ balanced, ⚠ N errors, checking, a
// run's ring and time, an export's progress. Open (hover, focus, its key, Ctrl . or a run's start): Simulate or Stop with the
// stop time and the solver (Simulate's own, in `onSlot`), the check (the balance, or an error with its Fix; 2 or more in a
// popover), and ⋯ (Export station…, Start in Simplicial, Check). It never covers the canvas tools; the minimap steps aside.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from "react";
import { createPortal } from "react-dom";
import { Key, Menu, Notch, NotchKey, pageZoom, useDismiss, type MenuEntry, type NotchAvoid, type NotchHandle } from "@paperboatlab/ui";
import { useStudio, type ExportMode, type ExportProgress } from "../model/types.ts";
import { openElsewhere, type OpenMode } from "@paperboatlab/ui/workspace";
import {
  checkModelBalance,
  balanceOf,
  checkedBalance,
  findDanglingFlowPorts,
  notchErrors,
  fixDanglingPort,
  openAfterSave,
  peekOf,
  runStationExport,
  undrawnNote,
  type BalanceResult,
  type DanglingPort,
  type ExportOutcome,
} from "./dock.ts";
import "./dock.css";

/** What the open notch drops, in turn, when its room is short: the word in an error, the solver, the error inline
 *  (behind its key, the popover has it whole), the minor keys' words (Simulate and Revert beside Re-simulate), the words
 *  (Simulate's, the model, the station's), the stop time, then the separator and the balance (the notch's key at rest says it),
 *  and last the main key's word (Re-simulate's: the change it runs is what the notch is open for). */
export const DROPS = ["wide", "solver", "inline", "minor", "words", "stop", "tight", "bare"];

/** The notch's key at rest; a run's clock ticks here, so the open row isn't drawn and measured again every 100 ms. */
function Peek({ simulating, ...rest }: Omit<Parameters<typeof peekOf>[0], "simulating"> & { simulating: boolean }) {
  const [since, setSince] = useState(0);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!simulating) return;
    const t0 = Date.now();
    setSince(t0), setNow(t0);
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [simulating]);
  const look = peekOf({ ...rest, simulating: simulating ? (now - since) / 1000 : null });
  const key = <NotchKey icon={look.icon} tone={look.tone} ring={look.spin ? 0.3 : undefined} progress={look.progress}>{look.text}{look.unit && <i> {look.unit}</i>}</NotchKey>;
  return look.spin ? <span className="run-spin">{key}</span> : key;
}

const AVOID: NotchAvoid[] = [".hub-fly", ".canvas-tools", { selector: ".react-flow__minimap", yieldTo: true }];

export function RunNotch({
  canExport = true,
  why = "",
  beforeExport,
  onExport,
  onLog,
  openMode,
  running: simulating = false,
  checking = false,
  onCheck,
  onSlot,
  handle,
  changed = 0,
  stopped,
  waits,
  checked,
  unchecked,
}: {
  /** The last Check's result (Model › Check, or after a save of the text): the balance says what it said. */
  checked?: { reply: string; messages: { level: string; text: string }[] } | null;
  /** The text has edits no check has seen yet: the key at rest says "not checked". */
  unchecked?: boolean;
  /** The last run stopped (Simulate's, articula#124): the key at rest says when, in the danger tone. */
  stopped?: string;
  /** Why Simulate waits (the text doesn't parse, gap 09): the key at rest and the open row say so. */
  waits?: string;
  /** Parameters changed since the last run (Simulate's, articula#109): the key at rest says Re-simulate. */
  changed?: number;
  /** A simulation is running (Simulate's): the key visual is its ring and time. */
  running?: boolean;
  /** Model › Check is running. */
  checking?: boolean;
  /** Model › Check (⋯). */
  onCheck?: () => void;
  /** Where Simulate puts its Simulate or Stop key, the stop time and the solver. */
  onSlot?: (el: HTMLElement | null) => void;
  /** For View › Simulate and check (Ctrl ., the page's registry). */
  handle?: Ref<NotchHandle>;
  canExport?: boolean;
  /** How Simplicial opens on a started station: a morph of this window or a new one (Settings › General). */
  openMode?: OpenMode;
  /** Export station…: the export dialog on Station, writing into the workspace. */
  onExport?: () => void;
  why?: string;
  beforeExport?: () => Promise<void>;
  onLog?: (text: string, level?: "info" | "warn" | "error") => void;
}) {
  const api = useStudio();
  const [balancing, setBalancing] = useState(true);
  const [balance, setBalance] = useState<BalanceResult>({
    kind: "balanced",
    equations: 0,
    unknowns: 0,
    ratio: "… / …",
    words: "checking balance…",
  });
  const [running, setRunning] = useState<{ port: number; up: boolean; ready?: boolean; line?: string; stage?: string; elapsed?: number; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  // an export's or a station's last word goes to the Console
  const report = (res: ExportOutcome) => onLog?.(res.line, res.ok ? "info" : "error");
  const [revision, setRevision] = useState(0);
  // The station build writes a log; follow it from this byte and send each new line to the console.
  const logOffset = useRef(0);
  const logPending = useRef("");

  const modelSignature = JSON.stringify({
    name: api.model.name,
    components: api.model.components,
    connections: api.model.connections,
    params: api.model.params,
    entries: api.model.entries,
    revision,
  });

  // Keyed on the model and omc only: api itself is rebuilt on every status push, and
  // checkModel causes one, so depending on api re-checks forever.
  const omc = api.omc;
  const modelName = api.model.name;
  useEffect(() => {
    let cancelled = false;
    setBalancing(true);
    const timer = setTimeout(() => {
      void checkModelBalance({ omc, model: { name: modelName } }).then((res) => {
        if (!cancelled) (setBalance(res), setBalancing(false));
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [omc, modelName, modelSignature]);

  useEffect(() => {
    if (!checked) return;
    let live = true;
    const res = checkedBalance(checked);
    // Revolute's fewer equations: a component's (#144)
    void (res.kind === "under" ? balanceOf(checked.reply, omc, modelName) : Promise.resolve(res)).then((b) => live && (setBalance(b), setBalancing(false)));
    return () => { live = false; };
  }, [checked]);  // eslint-disable-line react-hooks/exhaustive-deps

  const dangling = findDanglingFlowPorts(api.model);
  const undrawn = undrawnNote(api.model);
  const isBalanced = balance.kind === "balanced";

  const handleFix = async (item: DanglingPort) => {
    const err = await fixDanglingPort(api, item);
    if (err) onLog?.(err, "error");
    setRevision((r) => r + 1);
  };

  const handleExport = async (mode: ExportMode) => {
    if (!isBalanced || busy || !canExport) return;
    setBusy(true);
    await beforeExport?.();
    logOffset.current = 0;
    logPending.current = "";
    onLog?.("starting the station: building…", "info");
    const again = mode === "serve" ? running?.port : undefined; // a restart keeps its port
    if (again) await runStationExport(api, "stop", () => {}, again);
    setRunning(null);
    setProgress({ stage: "check", fraction: 0 });
    const res = await runStationExport(api, mode, (p) => {
      setProgress({ ...p });
    }, again);
    setProgress(null);
    if (!(mode === "serve" && res.ok)) report(res); // a started station reports in the notch as it comes up
    if (mode === "serve" && res.ok && res.result.port) {
      logOffset.current = 0;
      setRunning({ port: res.result.port, up: false });
    }
    setBusy(false);
  };

  // A started station builds first (minutes, cold): poll until it listens or exits.
  const pollPort = running && !running.up ? running.port : null;
  const apiRef = useRef(api);
  apiRef.current = api; // api is rebuilt on every status push: keep the timer off it
  useEffect(() => {
    if (!pollPort) return;
    const timer = setInterval(() => {
      void runStationExport(apiRef.current, "status", () => {}, pollPort, logOffset.current).then((res) => {
        // Stream the log: the poll returns only what was written since the last one.
        const chunk = res.result?.log ?? "";
        if (chunk) {
          logPending.current += chunk;
          for (let at; (at = logPending.current.indexOf("\n")) >= 0;) {
            const line = logPending.current.slice(0, at).trimEnd();
            logPending.current = logPending.current.slice(at + 1);
            if (line) onLog?.(line, "info");
          }
          if (res.result?.offset !== undefined) logOffset.current = res.result.offset;
        }
        if (res.ok && res.result.state === "building") {
          const line = (logPending.current || chunk).trim().split("\n").pop();
          const { stage, elapsed, error } = res.result;
          return setRunning((r) => (r && r.port === pollPort ? { ...r, line, stage, elapsed, error: res.result.failed ? error : undefined } : r));
        }
        if (!res.ok) {
          if (res.result?.tail && !chunk.includes(res.result.tail)) onLog?.(res.result.tail.trimEnd(), "error");
          report(res); // it exited: the log says why
        }
        setRunning(res.ok ? { port: pollPort, up: true } : null);
      });
    }, 1500);
    return () => clearInterval(timer);
  }, [pollPort]);

  // Listening is not ready: wait for the station's own hello over its WebSocket.
  const probePort = running?.up && !running.ready ? running.port : null;
  useEffect(() => {
    if (!probePort) return;
    let ws: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    const tryOnce = () => {
      ws = new WebSocket(`ws://localhost:${probePort}`);
      ws.onmessage = () => {
        done = true;
        ws?.close();
        setRunning((r) => (r && r.port === probePort ? { ...r, ready: true } : r));
      };
      ws.onclose = () => {
        if (!done) timer = setTimeout(tryOnce, 1000);
      };
    };
    tryOnce();
    return () => {
      done = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [probePort]);
  // Ready: Simplicial opens on it (its starter), and again from the key.
  // a click opens it as the setting says; the open on its own when the station is ready always takes a new window
  // (a morph leaves this page, which only the user's own click may do)
  const openSimplicial = (port: number, mode: OpenMode = "window") =>
    void openAfterSave(mode, beforeExport, () => omc.op<{ url: string }>("open_simplicial", { port }).then((r) => openElsewhere(r.url, { app: "simplicial", label: "Simplicial" }, mode)))
      .catch((e: Error) => onLog?.(e.message, "error"));
  const readyPort = running?.ready ? running.port : null;
  useEffect(() => {
    if (readyPort) openSimplicial(readyPort);
  }, [readyPort]); // eslint-disable-line react-hooks/exhaustive-deps -- once per started station

  const handleStop = async () => {
    if (!running || busy) return;
    setBusy(true);
    const res = await runStationExport(api, "stop", () => {}, running.port);
    report(res);
    if (res.ok) setRunning(null);
    setBusy(false);
  };

  // While it builds, paperboat's own stage and clock (pb#332), else the log's last line.
  const STAGE: Record<string, string> = { prepare: "preparing", configure: "configuring", compile: "compiling", waiting: "starting" };
  const stationWords = !running
    ? null
    : running.error
      ? `the station failed: ${running.error}`
      : !running.up && running.stage
        ? `${STAGE[running.stage] ?? "building"} the station for :${running.port}…${running.elapsed !== undefined ? ` ${Math.floor(running.elapsed)}s` : ""}`
        : !running.up
      ? `building for :${running.port}${running.line ? `: ${running.line.slice(0, 90)}` : "…"}`
      : !running.ready
        ? `started on :${running.port}, waiting for it to answer…`
        : `running in Simplicial on :${running.port}`;

  // the key visual at rest, the busiest state first
  const errors = notchErrors(dangling.length, isBalanced);
  const peek = <Peek simulating={simulating} exporting={progress ? progress.fraction : null} errors={errors} checking={balancing || checking} changed={changed} stopped={stopped} unchecked={unchecked} unparsed={!!waits}
    building={running && !running.up && !running.error ? { elapsed: running.elapsed } : null} />;

  // ⋯ and the errors' list float over the page (portals, fixed, as Simplicial's ⋯): the notch's content may scroll and clip them
  const [pop, setPop] = useState<null | "more" | "errors">(null);
  const [popAt, setPopAt] = useState<CSSProperties>({});
  const popRef = useRef<HTMLDivElement>(null), moreRef = useRef<HTMLDivElement>(null), errKey = useRef<HTMLButtonElement>(null), moreKey = useRef<HTMLSpanElement>(null);
  useDismiss(popRef, () => setPop(null), { enabled: pop === "errors", triggerRef: errKey });
  const openPop = (which: "more" | "errors", key: HTMLElement | null) => {
    if (pop === which) return setPop(null);
    const r = key?.getBoundingClientRect(), z = pageZoom();
    if (r) setPopAt({ left: r.right / z, top: r.top / z, visibility: "hidden" });
    setPop(which);
  };
  // it ends at its key's right edge, held inside the window (a narrow one: it would run off its left)
  useLayoutEffect(() => {
    const el = (pop === "more" ? moreRef : popRef).current;
    if (!el || popAt.visibility !== "hidden") return;
    setPopAt({ ...popAt, left: Math.max(8, Number(popAt.left) - el.offsetWidth), visibility: undefined });
  }, [pop, popAt]);
  const fixKey = (item: DanglingPort) => item.fix && (
    <button type="button" className="run-fix" onClick={() => void handleFix(item)}>Fix: {item.fix.buttonLabel.replace(/^Fix:\s*/, "")}</button>
  );
  const blocked = !isBalanced || busy || !canExport;
  const more: MenuEntry[] = [
    { id: "export", label: "Export station…", disabled: blocked || !onExport, why: !canExport ? why : !onExport ? "open a folder or a hub first: an export goes into it" : balance.words, run: () => onExport?.() },
    { id: "start", label: running ? "Restart the station" : "Start in Simplicial", disabled: blocked, why: !canExport ? why : balance.words, run: () => void handleExport("serve") },
    ...(running?.ready ? [{ id: "open", label: "Open in Simplicial", disabled: busy, run: () => openSimplicial(running.port, openMode) }] : []),
    ...(running ? [{ id: "stop", label: `Stop the station :${running.port}`, disabled: busy, run: () => void handleStop() }] : []),
    "-",
    { id: "check", label: "Check model", shortcut: "Ctrl Shift C", disabled: checking || !onCheck, run: () => onCheck?.() },
    ...(undrawn ? [{ note: `${undrawn.label} · ${undrawn.title}` }] : []),
  ];

  const pill = (
    <output className={`run-balance${isBalanced ? "" : " unbalanced"}${balancing ? " wait" : ""}`} aria-label="Equation and unknown balance" title={balance.words}>
      <span className="dot" aria-hidden="true" />
      <span>{balancing ? "checking…" : isBalanced ? `${balance.equations} / ${balance.unknowns}` : balance.words}</span>
    </output>
  );
  const errorsKey = (
    <button ref={errKey} type="button" className={`run-errors${isBalanced ? " hint" : ""}`} aria-expanded={pop === "errors"} aria-label={`${dangling.length} unconnected: Fix them`} onClick={() => openPop("errors", errKey.current)}>
      {dangling.length}<span className="run-word"> unconnected</span> ▾
    </button>
  );
  // what fits the notch's room, measured: what drops first goes first (DROPS); Simulate and ⋯ always stay, and the
  // check in the middle shrinks last (articula#100)
  const row = useRef<HTMLSpanElement>(null), mid = useRef<HTMLSpanElement>(null);
  const fit = useRef(() => {});
  fit.current = () => {
    const el = row.current, m = mid.current, content = el?.closest<HTMLElement>(".notch-content");
    if (!el || !m || !content) return;
    for (let n = 0; n <= DROPS.length; n++) {
      el.dataset.drop = DROPS.slice(0, n).join(" ");
      if (m.scrollWidth <= m.clientWidth + 1 && content.scrollWidth <= content.clientWidth + 1) break;
    }
  };
  // every render (what it holds changes with the state), and when its room changes: watched once the kit has drawn it
  const watched = useRef<{ el: Element; ro: ResizeObserver } | null>(null);
  useLayoutEffect(() => {
    fit.current();
    const full = row.current?.closest(".notch-full");
    if (!full || watched.current?.el === full) return;
    watched.current?.ro.disconnect();
    const ro = new ResizeObserver(() => fit.current());
    ro.observe(full);
    watched.current = { el: full, ro };
  });
  useEffect(() => () => watched.current?.ro.disconnect(), []);

  return (
    <>
      <span className="run-said" role="status" aria-live="polite">{simulating ? "simulating" : progress ? progress.stage : `${balance.words}${dangling.length ? ` · ${dangling.length} unconnected` : ""}`}</span>
      <Notch label="Simulate and check" shortcut={null} keys="Ctrl ." handle={handle} openOn={progress ? "export" : simulating || (changed ? `changed ${changed}` : undefined)} avoid={AVOID} peek={peek}>
        <span ref={row} className="run-notch" data-own-keys>
          <span ref={onSlot} className="run-sim" />
          <i className="sep" />
          <span ref={mid} className="run-mid">
          {waits && <span className="run-err one run-waits" title={waits}><span>{waits}</span></span>}
          {(!dangling.length || !isBalanced) && pill}
          {dangling.length === 1 && <span className={`run-err one${isBalanced ? " hint" : ""}`} title={dangling[0].label}><span>{dangling[0].portPath}<span className="run-wide"> unconnected</span></span>{fixKey(dangling[0])}</span>}
          {dangling.length > 0 && <span className={dangling.length === 1 ? "run-err-narrow" : ""}>{errorsKey}</span>}
          {progress && <span className="run-stage">{progress.stage}</span>}
          {stationWords && !progress && (
            <span className={`run-stage station-${running?.error ? "failed" : running?.ready ? "ready" : "wait"}`} title={stationWords}>
              {running && !running.up && !running.error && <span className="wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>}
              {stationWords}
            </span>
          )}
          </span>
          <span ref={moreKey} className="run-more">
            <Key kind="quiet" round icon="kebab-vertical" label="More: Export station…, Start in Simplicial, Check" aria-expanded={pop === "more"} onClick={() => openPop("more", moreKey.current)} />
          </span>
        </span>
      </Notch>
      {pop === "more" && createPortal(
        <div ref={moreRef} className="run-pop" style={popAt}><Menu label="Station and check" items={more} triggerRef={moreKey} onClose={() => setPop(null)} /></div>, document.body,
      )}
      {pop === "errors" && createPortal(
        <div ref={popRef} className="popover run-pop run-errs" role="group" aria-label="Unconnected connectors" style={popAt}>
          {dangling.map((item) => <span key={item.portPath} className={`run-err${isBalanced ? " hint" : ""}`}><span>{item.label}</span>{fixKey(item)}</span>)}
        </div>, document.body,
      )}
    </>
  );
}

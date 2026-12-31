// The run notch (articula#100): Simulate, the model's check and the station in the stage bay's foot, on the kit's Notch as
// Simplicial's run player, so the canvas keeps its full height. At rest its key visual: ✓ balanced, ⚠ N errors, checking, a
// run's ring and time, an export's progress. Open (hover, focus, its key, Ctrl . or a run's start): Simulate or Stop with the
// stop time and the solver (Simulate's own, in `onSlot`), the check (the balance, or an error with its Fix; 2 or more in a
// popover), and ⋯ (Export station…, Start in Simplicial, Check). It never covers the canvas tools; the minimap steps aside.
import { useEffect, useRef, useState, type Ref } from "react";
import {
  MenuKey,
  Notch,
  NotchKey,
  NotchSep,
  Popover,
  useTicker,
  type MenuEntry,
  type NotchAvoid,
  type NotchHandle,
  type NotchOwner,
} from "@paperboatlab/ui";
import { useStudio, type ExportMode, type ExportProgress } from "../model/types.ts";
import { openElsewhere, type OpenMode } from "@paperboatlab/ui/workspace";
import {
  checkModelBalance,
  needsWords,
  requiredParams,
  countedWords,
  balanceOf,
  checkedBalance,
  findDanglingFlowPorts,
  notchErrors,
  fixDanglingPort,
  openAfterSave,
  peekOf,
  UNPARSED,
  runStationExport,
  undrawnNote,
  type BalanceResult,
  type DanglingPort,
  type ExportOutcome,
  type Need,
} from "./notch.ts";
import "./notch.css";
import { HELP } from "../shell/docs.ts";
import { useGuestWhy } from "../shell/guest.ts";

/** What the open notch drops, in turn, when its room is short (the kit's `drops`): the word in an error, the solver, the
 *  error inline (behind its key, the popover has it whole), the minor keys' words (Simulate and Revert beside
 *  Re-simulate), the words (Simulate's, the model, the station's), the stop time, then the separator and the balance (the
 *  notch's key at rest says it), and last the main key's word (Re-simulate's: the change it runs is what the notch is open
 *  for). Simulate and ⋯ always stay, and the check in the middle shrinks last. */
export const DROPS = ["wide", "solver", "inline", "minor", "words", "stop", "tight", "bare"];

/** The notch's key at rest; a run's clock ticks here, so the open row isn't drawn and measured again every 100 ms. */
function Peek({ simulating, ...rest }: Omit<Parameters<typeof peekOf>[0], "simulating"> & { simulating: boolean }) {
  const now = useTicker(simulating);
  // when it started: set as the run starts, in the same render
  const [since, setSince] = useState<number | null>(null);
  if (simulating && since === null) setSince(Date.now());
  if (!simulating && since !== null) setSince(null);
  return <NotchKey {...peekOf({ ...rest, simulating: simulating ? (now - (since ?? now)) / 1000 : null })} />;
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
  owner,
  checking = false,
  onCheck,
  onSlot,
  handle,
  changed = 0,
  stopped,
  waits,
  checked,
  unchecked,
  onUnbalanced,
  libraries,
}: {
  /** Bumped by each library loaded: the model is checked again with it. */
  libraries?: number;
  /** The last Check's result (Model › Check, or after a save of the text): the balance says what it said. */
  checked?: { reply: string; messages: { level: string; text: string }[] } | null;
  /** Whether a check found the model unbalanced, as the badge says it: Simulate's (#275). Not while one runs. */
  onUnbalanced?: (unbalanced: boolean) => void;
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
  /** Whose run of a shared hub that is, when this window watches it: their disc comes first. */
  owner?: NotchOwner;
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
  // parameters with no value: omc balances the model, assuming 0, so the balance doesn't say (#253)
  const [required, setRequired] = useState<Need[]>([]);
  const needs = required.map((n) => n.name);
  const [running, setRunning] = useState<{
    port: number;
    up: boolean;
    ready?: boolean;
    line?: string;
    stage?: string;
    elapsed?: number;
    error?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const serveOff = useGuestWhy("station.serve"); // a station answers on the host's own computer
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
    libraries,
  });

  // Keyed on the model and omc only: api itself is rebuilt on every status push, and
  // checkModel causes one, so depending on api re-checks forever. The model object too: it is read again after each
  // edit, and one that the signature doesn't show (a redeclare in a part) changes the balance all the same.
  const omc = api.omc;
  const modelName = api.model.name;
  useEffect(() => {
    let cancelled = false;
    setBalancing(true);
    const timer = setTimeout(() => {
      void checkModelBalance({ omc, model: { name: modelName }, onFile: api.onFile }).then((res) => {
        // a shared hub's page lost its line, which says nothing of the count: it is asked again once the line is back
        if (!cancelled && !(res.kind === "error" && omc.down)) setBalance(res), setBalancing(false);
      });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [omc, modelName, modelSignature, api.model]);

  // "not checked" for code that omc was not to evaluate: once the server may evaluate it (Allow, or a run or an export,
  // which allow it), the count is asked for
  const heldNow = useRef(false);
  useEffect(() => omc.onCode((refused) => void (!refused && heldNow.current && setRevision((r) => r + 1))), [omc]);

  const parts = api.model.components;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () =>
        void requiredParams(omc, parts).then(
          (n) => live && setRequired((was) => (JSON.stringify(was) === JSON.stringify(n) ? was : n)),
        ),
      300,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [omc, parts]);

  useEffect(() => {
    if (!checked) return;
    let live = true;
    const res = checkedBalance(checked);
    // Revolute's fewer equations: a component's (#144)
    void (
      res.kind === "under" || res.kind === "over" ? balanceOf(checked.reply, omc, modelName) : Promise.resolve(res)
    ).then((b) => live && (setBalance(b), setBalancing(false)));
    return () => {
      live = false;
    };
  }, [checked]); // eslint-disable-line react-hooks/exhaustive-deps

  const dangling = findDanglingFlowPorts(api.model);
  const undrawn = undrawnNote(api.model);
  const isBalanced = balance.kind === "balanced";
  // omc wasn't asked (the folder's code is held): no count to be wrong, and a run, which allows the code, isn't kept back
  const held = balance.kind === "error" && !!balance.held;
  heldNow.current = held;
  const unbalanced = !isBalanced && !held && !balancing;
  useEffect(() => onUnbalanced?.(unbalanced), [unbalanced]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFix = async (item: DanglingPort) => {
    const err = await fixDanglingPort(api, item);
    if (err) onLog?.(err, "error");
    setRevision((r) => r + 1);
  };

  const handleExport = async (mode: ExportMode) => {
    if (!isBalanced || busy || !canExport) return;
    setBusy(true);
    try {
      await beforeExport?.();
    } catch {
      return setBusy(false); // the save said why
    }
    logOffset.current = 0;
    logPending.current = "";
    onLog?.("starting the station: building…", "info");
    const again = mode === "serve" ? running?.port : undefined; // a restart keeps its port
    if (again) await runStationExport(api, "stop", () => {}, again);
    setRunning(null);
    setProgress({ stage: "check", fraction: 0 });
    const res = await runStationExport(
      api,
      mode,
      (p) => {
        setProgress({ ...p });
      },
      again,
    );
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
          for (let at: number; (at = logPending.current.indexOf("\n")) >= 0; ) {
            const line = logPending.current.slice(0, at).trimEnd();
            logPending.current = logPending.current.slice(at + 1);
            if (line) onLog?.(line, "info");
          }
          if (res.result?.offset !== undefined) logOffset.current = res.result.offset;
        }
        if (res.ok && res.result.state === "building") {
          const line = (logPending.current || chunk).trim().split("\n").pop();
          const { stage, elapsed, error } = res.result;
          return setRunning((r) =>
            r && r.port === pollPort ? { ...r, line, stage, elapsed, error: res.result.failed ? error : undefined } : r,
          );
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
    void openAfterSave(mode, beforeExport, () =>
      omc
        .op<{ url: string }>("open_simplicial", { port })
        .then((r) => openElsewhere(r.url, { app: "simplicial", label: "Simplicial" }, mode)),
    ).catch((e: Error) => onLog?.(e.message, "error"));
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
  const STAGE: Record<string, string> = {
    prepare: "preparing",
    configure: "configuring",
    compile: "compiling",
    waiting: "starting",
  };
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
  // while the text doesn't parse, what the last check found is about another text: only the reason shows
  const found = waits ? [] : dangling;
  const errors = held ? 0 : notchErrors(found.length, isBalanced);
  const peek = (
    <Peek
      simulating={simulating}
      owner={owner}
      exporting={progress ? progress.fraction : null}
      errors={errors}
      checking={balancing || checking}
      changed={changed}
      stopped={stopped}
      unchecked={unchecked || held}
      unparsed={!!waits}
      needs={needs}
      building={running && !running.up && !running.error ? { elapsed: running.elapsed } : null}
    />
  );

  // ⋯ (a MenuKey) and the errors' list (a Popover) float over the page above their keys, ending at their right edge:
  // the notch's content may scroll and clip them
  const [errorsOpen, setErrorsOpen] = useState(false);
  const errKey = useRef<HTMLButtonElement>(null);
  const fixKey = (item: DanglingPort) =>
    item.fix && (
      <button type="button" className="run-fix" onClick={() => void handleFix(item)}>
        Fix: {item.fix.buttonLabel.replace(/^Fix:\s*/, "")}
      </button>
    );
  const blocked = !(isBalanced || held) || busy || !canExport;
  const more: MenuEntry[] = [
    {
      id: "export",
      label: "Export station…",
      disabled: blocked || !onExport,
      why: !canExport ? why : !onExport ? "open a folder or a hub first: an export goes into it" : balance.words,
      run: () => onExport?.(),
    },
    {
      id: "start",
      label: running ? "Restart the station" : "Start in Simplicial",
      disabled: !!serveOff || blocked,
      why: serveOff ?? (!canExport ? why : balance.words),
      run: () => void handleExport("serve"),
    },
    ...(running?.ready
      ? [{ id: "open", label: "Open in Simplicial", disabled: busy, run: () => openSimplicial(running.port, openMode) }]
      : []),
    ...(running
      ? [{ id: "stop", label: `Stop the station :${running.port}`, disabled: busy, run: () => void handleStop() }]
      : []),
    "-",
    {
      id: "check",
      label: "Check model",
      shortcut: "Ctrl Shift C",
      disabled: checking || !onCheck,
      run: () => onCheck?.(),
    },
    ...(undrawn ? [{ note: `${undrawn.label} · ${undrawn.title}` }] : []),
  ];

  // a balanced count with a parameter unset is not ready: the pill says that, not the count (#253)
  const missing = !waits && isBalanced && !balancing ? needsWords(needs) : "";
  // of the counts' words, those in brackets go first where the room is small
  const [short, rest] = balance.equations === null ? [balance.words] : balance.words.split(/(?= \()/);
  const pill = (
    <output
      className={`run-balance${held || (isBalanced && !missing) ? "" : " unbalanced"}${balancing || held ? " wait" : ""}`}
      aria-label="Equation and unknown balance"
      title={missing ? `${countedWords(required)} · ${balance.words}` : balance.words}
    >
      <span className="dot" aria-hidden="true" />
      <span>
        {balancing ? (
          "checking…"
        ) : missing || isBalanced ? (
          missing || `${balance.equations} / ${balance.unknowns}`
        ) : (
          <>
            {short}
            {rest && <span className="run-wide">{rest}</span>}
          </>
        )}
      </span>
    </output>
  );
  const errorsKey = (
    <button
      ref={errKey}
      type="button"
      className={`run-errors${isBalanced || held ? " hint" : ""}`}
      aria-expanded={errorsOpen}
      aria-label={`${found.length} unconnected: Fix them`}
      onClick={() => setErrorsOpen((o) => !o)}
    >
      {found.length}
      <span className="run-word"> unconnected</span> ▾
    </button>
  );

  return (
    <>
      <span className="pb-said" role="status" aria-live="polite">
        {simulating
          ? owner
            ? `${owner.label}: simulating`
            : "simulating"
          : progress
            ? progress.stage
            : (waits ?? `${missing || balance.words}${found.length ? ` · ${found.length} unconnected` : ""}`)}
      </span>
      <Notch
        help={HELP.notch}
        label="Simulate and check"
        shortcut={null}
        keys="Ctrl ."
        handle={handle}
        openOn={progress ? "export" : simulating || (changed ? `changed ${changed}` : undefined)}
        avoid={AVOID}
        peek={peek}
        drops={DROPS}
      >
        <span className="run-notch" data-own-keys>
          <span ref={onSlot} className="run-sim" />
          <NotchSep />
          <span className="run-mid" data-notch-fit>
            {waits && (
              <span className="run-err run-waits" title={waits}>
                <span className="run-long">{waits}</span>
                <span className="run-short">{UNPARSED}</span>
              </span>
            )}
            {!waits && (!found.length || !isBalanced || needs.length > 0) && pill}
            {found.length === 1 && (
              <span className={`run-err one${isBalanced ? " hint" : ""}`} title={found[0].label}>
                <span>
                  {found[0].portPath}
                  <span className="run-wide"> unconnected</span>
                </span>
                {fixKey(found[0])}
              </span>
            )}
            {found.length > 0 && <span className={found.length === 1 ? "run-err-narrow" : ""}>{errorsKey}</span>}
            {progress && <span className="run-stage">{progress.stage}</span>}
            {stationWords && !progress && (
              <span
                className={`run-stage station-${running?.error ? "failed" : running?.ready ? "ready" : "wait"}`}
                title={stationWords}
              >
                {running && !running.up && !running.error && (
                  <span className="wave" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                )}
                {stationWords}
              </span>
            )}
          </span>
          <MenuKey
            kind="quiet"
            round
            icon="kebab-vertical"
            label="More: Export station…, Start in Simplicial, Check"
            menu="Station and check"
            items={more}
            side="above"
            align="end"
            gap={12}
          />
        </span>
      </Notch>
      {errorsOpen && found.length > 0 && (
        <Popover
          anchor={errKey}
          label="Unconnected connectors"
          side="above"
          align="end"
          gap={12}
          className="run-errs"
          onClose={() => setErrorsOpen(false)}
        >
          {found.map((item) => (
            <span key={item.portPath} className={`run-err${isBalanced ? " hint" : ""}`}>
              <span>{item.label}</span>
              {fixKey(item)}
            </span>
          ))}
        </Popover>
      )}
    </>
  );
}

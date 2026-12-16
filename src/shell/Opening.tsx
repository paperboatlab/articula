// The wait while omc starts and the first model opens (REBRAND "Splash", agent-docs/rebrand/apps/splash):
// the kit's Splash, one line per step the open waits on (omc's session, the MSL, the file, reading the
// model) and its specifics in mono; it finishes the unfold before the window shows (`onReady`). Failed:
// Retry and Show log (omc's messages so far and why it failed, under the splash); slow: the kit's "Taking longer than
// usual".
import { useState } from "react";
import { Splash } from "@paperboatlab/ui";
import type { OmcLog, OmcStatus } from "../omc/omc.ts";
import type { OpenStep } from "../store/index.tsx";
import type { EngineSaid } from "./engine.ts";

/** The splash's two lines for a step: what is happening, then the specifics. */
export function openingWords(
  status: OmcStatus,
  stage: OpenStep,
  error: string,
  /** What the engine last said of itself (paperboat#663): Podman's machine starting is why omc waits. */
  engine: EngineSaid = null,
): { say: string; detail: string } {
  const version = /\d+\.\d+\.\d+/.exec(status.version)?.[0];
  const omc = version ? `omc ${version}${status.mode ? ` · ${status.mode}` : ""}` : "paperboatd · the omc runtime";
  // an error before omc's first answer is its session's: paperboatd's words for how it ended (#69)
  if (error)
    return { say: stage.step === "omc" ? "OpenModelica didn't start" : "The model didn't open", detail: error };
  // failed: paperboatd's words for why (no podman or docker, no omc: #268; the engine's own when it says them and
  // paperboatd's are none); none, the server itself went away
  if (status.state === "failed")
    return {
      say: "OpenModelica didn't start",
      detail:
        status.error ||
        (engine?.state === "failed" && engine.error ? `${engine.engine}: ${engine.error}` : "") ||
        "the Articula server went away",
    };
  if (engine?.state === "starting" && status.state !== "ready")
    return { say: `Starting ${engine.engine}`, detail: "its virtual machine, then OpenModelica" };
  if (stage.step === "library") return { say: "Loading the Modelica Standard Library", detail: omc };
  if (stage.step === "file") return { say: "Opening the model", detail: omc };
  if (stage.step === "read")
    return {
      say: `Reading ${stage.model.split(".").pop()}`,
      detail: `${stage.file.split("/").pop()} · ${stage.part ? `part ${stage.part[0] + 1} of ${stage.part[1]}` : "parts, icons and wires"}`,
    };
  return { say: "Starting OpenModelica", detail: omc };
}

/** Show log's lines: omc's messages so far, then why it failed when none of them says so (#268: omc that never started
 *  said nothing, and the cause is paperboatd's). */
export function openingLog(log: OmcLog[], status: OmcStatus, error: string): OmcLog[] {
  const why = error || (status.state === "failed" ? (status.error ?? "") : "");
  return why && !log.some((m) => m.text === why) ? [...log, { level: "error", text: why }] : log;
}

export function Opening({
  status,
  stage,
  error,
  ready,
  onReady,
  onRetry,
  log,
  engine = null,
}: {
  engine?: EngineSaid;
  status: OmcStatus;
  stage: OpenStep;
  error: string;
  ready: boolean;
  onReady: () => void;
  onRetry: () => void;
  /** omc's messages so far, for Show log. */
  log: () => OmcLog[];
}) {
  const [shown, setShown] = useState<OmcLog[] | null>(null);
  const failed = !!error || status.state === "failed";
  const { say, detail } = openingWords(status, stage, error, engine);
  return (
    <div className="opening">
      <Splash
        app="articula"
        say={say}
        detail={detail}
        failed={failed}
        ready={ready && !failed}
        onReady={onReady}
        onRetry={onRetry}
        onLog={() => setShown((s) => (s ? null : openingLog(log(), status, error)))}
      />
      {shown && (
        <pre className="opening-log" aria-label="omc's messages">
          {shown.length
            ? shown.map((m, i) => (
                <span key={i} className={m.level}>
                  {m.text}
                  {"\n"}
                </span>
              ))
            : "omc has said nothing yet."}
        </pre>
      )}
    </div>
  );
}

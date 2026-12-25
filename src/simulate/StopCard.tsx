// A run that stopped before its end (articula#124), in words and as a card: when and why, the line it happened at, the
// variables to plot, and omc's log.
import { Key, type Message, MessageCard } from "@paperboatlab/ui";
import { useState } from "react";
import type { RunFailure } from "../store/index.tsx";

/** A run that stopped, in words (articula#124): its card's head, and the notch's key. */
export function stopWords(f: RunFailure): { head: string; key: string } {
  const at = f.time !== undefined ? String(+f.time.toPrecision(6)) : "";
  if (f.kind === "assert" && at) return { head: `Simulation stopped at t = ${at} s`, key: `Stopped at ${at} s` };
  if (f.kind === "init") return { head: "Initialization failed", key: "Init failed" };
  return { head: "The simulation stopped", key: "Stopped" };
}

/** Where a stopped run's line is, for its card: the file's name, or a library's file from the library ("Modelica 4.1.0/Blocks/Nonlinear.mo"). */
export const stopWhere = (f: RunFailure) =>
  f.readonly ? f.file?.split("/libraries/").pop() : f.file?.split("/").pop();

/** A stopped run's card in the Messages list: its head and its words, at its line. */
export const stopCard = (f: RunFailure): Message => ({
  level: "error",
  text: `${stopWords(f).head}: ${f.text}`,
  ...(f.file ? { file: stopWhere(f), line: f.line, column: f.column } : {}),
});

/** The variables of an assert's condition that the run has: "h < hmax" plots h. */
export const conditionVars = (f: RunFailure, names: string[]) =>
  [...new Set((f.condition ?? "").match(/[A-Za-z_][\w.]*(\[\d+\])?/g) ?? [])].filter((n) => names.includes(n));

/** A stopped run's card (the kit's MessageCard): when and why, the line as a link; under it, plot to the stop, open the
 *  line, and omc's log folded. */
export function StopCard({
  failure,
  names,
  onPlot,
  onOpen,
}: {
  failure: RunFailure;
  names: string[];
  onPlot: (vars: string[]) => void;
  onOpen?: () => void;
}) {
  const [log, setLog] = useState(false);
  const words = stopWords(failure),
    vars = conditionVars(failure, names);
  const where = failure.file ? { file: stopWhere(failure), line: failure.line, column: failure.column } : {};
  return (
    <div className="stop-card" role="alert">
      <MessageCard
        message={{ level: "error", text: `${words.head}: ${failure.text}`, ...where }}
        onOpen={onOpen && (() => onOpen())}
      />
      <div className="stop-keys">
        {vars.length > 0 && (
          <Key size="sm" onClick={() => onPlot(vars)}>
            Plot {vars.join(", ")}
            {failure.time !== undefined ? ` to ${+failure.time.toPrecision(6)} s` : ""}
          </Key>
        )}
        {failure.line !== undefined && onOpen && (
          <Key size="sm" title={failure.readonly ? "A library's file: read-only" : undefined} onClick={onOpen}>
            Open line {failure.line}
          </Key>
        )}
        <Key size="sm" kind="quiet" aria-expanded={log} onClick={() => setLog(!log)}>
          {log ? "Hide" : "Show"} the log ({failure.log.split("\n").length} lines)
        </Key>
      </div>
      {log && <pre className="stop-log">{failure.log}</pre>}
    </div>
  );
}

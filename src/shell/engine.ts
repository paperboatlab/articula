// What the engine said last of itself, for the splash: Podman starting (its machine can take a while), or why it didn't.
// The toasts are the kit's (useEngineNotices); this is the one line the splash shows while omc waits on it.
import { engineName } from "@paperboatlab/ui";

export type EngineSaid = { state: "starting" | "failed"; engine: string; error: string } | null;

type Event = { event: string; [key: string]: unknown };

/** `was` with an engine event taken in: starting, then started (nothing to say) or failed (its words). */
export function engineSaid(e: Event, was: EngineSaid): EngineSaid {
  const engine = engineName(e.engine);
  if (e.event === "engine.starting") return { state: "starting", engine, error: "" };
  if (e.event === "engine.start_failed")
    return { state: "failed", engine, error: typeof e.error === "string" ? e.error : "" };
  if (e.event === "engine.started") return null;
  return was;
}

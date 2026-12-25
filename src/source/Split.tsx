// The split view: the generated artifacts beside the canvas. `flat` is
// instantiateModel's text, `causal ODE c++` the generated station from a dry-run generate; both
// read-only. The model's own .mo is the stage's Text view, not a pane here.

import { useEffect, useRef, useState } from "react";
import type { StudioModel } from "../model/types.ts";
import { isHeld } from "../omc/omc.ts";
import type { Actions } from "../store/index.tsx";
import { CodeView } from "./CodeView.tsx";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import { Key, Segmented, Tabs } from "@paperboatlab/ui";
import { useGuestWhy } from "../shell/guest.ts";
import { goneTitle } from "../store/gone.ts";

export type View = "flat" | "cpp";
const OPTIONS: { value: View; label: string }[] = [
  { value: "flat", label: "Flat model" },
  { value: "cpp", label: "Causal ODE (C++)" },
];

type Preview = Awaited<ReturnType<Actions["preview"]>>;

/** `held`: not asked of omc, the folder's code not being allowed (shell/codeNotice.tsx). */
type Later<T> = { value: T | null; error: string; busy: boolean; held?: boolean };
const NOT_FLATTENED = "// Not flattened: the folder's code isn't allowed.";

/** Runs `load` after the model settles; the text it returns, "…" while it runs, the words it failed with. */
function useLater<T>(model: StudioModel, load: () => Promise<T>, on: boolean): Later<T> {
  const [state, setState] = useState<Later<T>>({ value: null, error: "", busy: false });
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!on) return;
    let live = true;
    setState((s) => ({ ...s, busy: true }));
    const timer = window.setTimeout(() => {
      latest.current().then(
        (value) => live && setState({ value, error: "", busy: false }),
        (e: Error) => live && setState({ value: null, error: e.message, busy: false, held: isHeld(e) }),
      );
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [model, on]);
  return state;
}

export function Split({
  model,
  actions,
  view,
  onView,
  settings,
  appTheme,
}: {
  model: StudioModel;
  actions: Actions;
  view: View;
  onView: (v: View) => void;
  /** The editor settings, so the read-only views read like the text editor. */
  settings: EditorSettings;
  appTheme: "light" | "dark";
}) {
  // with its file gone nothing is asked of omc: the pane keeps what it last had
  const away = actions.gone;
  const flat = useLater<string>(model, actions.flatModel, view === "flat" && !away);
  const cppOff = useGuestWhy("cpp"); // generating it runs code
  const cpp = useLater<Preview>(model, actions.preview, view === "cpp" && !cppOff && !away);
  const [file, setFile] = useState("");
  const names = Object.keys(cpp.value?.files ?? {});
  const shown = names.includes(file)
    ? file
    : (names.find((n) => n.endsWith(".cpp") && n.startsWith("domain/")) ?? names[0] ?? "");

  return (
    <section className="source-pane" aria-label="Source">
      <header>
        <Segmented<View> label="Source view" value={view} onChange={onView} options={OPTIONS} />
      </header>
      {view === "flat" ? (
        <>
          <p className="code-about" role="status">
            <b>flat model</b> · instantiateModel({model.name}) · read-only
            {flat.value !== null && (
              <Key
                size="sm"
                kind="quiet"
                icon="copy"
                style={{ marginLeft: "auto" }}
                onClick={() => void navigator.clipboard?.writeText(flat.value ?? "")}
              >
                Copy
              </Key>
            )}
          </p>
          <CodeView
            code={
              flat.value ?? (away ? `// ${goneTitle(away)}` : flat.held ? NOT_FLATTENED : flat.error || "flattening…")
            }
            lang="mo"
            ariaLabel="Flat Modelica"
            settings={settings}
            appTheme={appTheme}
          />
        </>
      ) : (
        <>
          <p className="code-about" role="status">
            {(cppOff ?? cpp.error) ? (
              (cppOff ?? cpp.error)
            ) : cpp.value ? (
              <>
                <b>{cpp.value.path}</b> · {cpp.value.reason}
              </>
            ) : away ? (
              goneTitle(away)
            ) : (
              "checking…"
            )}
          </p>
          {names.length > 1 && shown && (
            <Tabs
              label="Generated files"
              value={shown}
              onChange={setFile}
              tabs={names.map((n) => ({ value: n, label: n }))}
            />
          )}
          <CodeView
            code={
              shown ? (cpp.value?.files[shown] ?? "") : cpp.value && !names.length ? (cpp.value.notices[0] ?? "") : ""
            }
            lang="cpp"
            ariaLabel="Generated C++"
            settings={settings}
            appTheme={appTheme}
          />
        </>
      )}
    </section>
  );
}

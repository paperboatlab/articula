// What is made of the model, for the Text view: its flat model (OpenModelica's instantiateModel) and its station's
// C++, from a dry-run generate. Both are read-only, and asked for only while they show.

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Key, Tabs } from "@paperboatlab/ui";
import type { EditorSettings } from "@paperboatlab/ui/editor";
import { goneTitle } from "@paperboatlab/ui/files";
import type { StudioModel } from "../model/types.ts";
import { isHeld } from "../omc/omc.ts";
import { useGuestWhy } from "../shell/guest.ts";
import type { TextView } from "../shell/commands.ts";
import type { Actions } from "../store/index.tsx";
import { CodeView } from "./CodeView.tsx";

type Preview = Awaited<ReturnType<Actions["preview"]>>;

/** `held`: not asked of omc, the folder's code not being allowed (shell/codeNotice.tsx). */
type Later<T> = { of?: string; value: T | null; error: string; held?: boolean };
const NOTHING = { value: null, error: "" };
const NOT_FLATTENED = "// Not flattened: the folder's code isn't allowed.";

/** Runs `load` after the model settles; the text it returns (the last one while it runs again), null before this
 *  model's first, and the words it failed with. */
function useLater<T>(model: StudioModel, load: () => Promise<T>, on: boolean): Later<T> {
  const [state, setState] = useState<Later<T>>(NOTHING);
  const of = `${model.file}#${model.name}`;
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!on) return;
    let live = true;
    const timer = window.setTimeout(() => {
      latest.current().then(
        (value) => live && setState({ of, value, error: "" }),
        (e: Error) => live && setState({ of, value: null, error: e.message, held: isHeld(e) }),
      );
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [model, on]);
  return state.of === of ? state : NOTHING;
}

/** What the Text view shows in place of the model's own text: the head's name and what Copy takes, and the text. */
export type Generated = { name?: string; copy?: string; body: ReactNode };

export function useGenerated(o: {
  model: StudioModel;
  actions: Actions;
  /** The Text view is the one shown. */
  active: boolean;
  view: TextView;
  /** The editor settings, so these read like the model's own text. */
  settings: EditorSettings;
  theme: "light" | "dark";
}): Generated | null {
  const { model, actions, active, view, settings, theme } = o;
  // with its file gone nothing is asked of omc: both keep what they last had
  const away = actions.gone;
  const flat = useLater<string>(model, actions.flatModel, active && view === "flat" && !away);
  const cppOff = useGuestWhy("cpp"); // generating it runs code
  const cpp = useLater<Preview>(model, actions.preview, active && view === "cpp" && !cppOff && !away);
  const [file, setFile] = useState("");
  if (view === "model") return null;
  if (view === "flat")
    return {
      copy: flat.value ?? undefined,
      body: (
        <CodeView
          code={
            flat.value ??
            (away ? `// ${goneTitle(!!away.entry)}` : flat.held ? NOT_FLATTENED : flat.error || "flattening…")
          }
          lang="mo"
          ariaLabel="Flat Modelica"
          settings={settings}
          appTheme={theme}
        />
      ),
    };
  const files = cpp.value?.files ?? {};
  const names = Object.keys(files);
  const shown = names.includes(file)
    ? file
    : (names.find((n) => n.endsWith(".cpp") && n.startsWith("domain/")) ?? names[0] ?? "");
  const why = cppOff ?? cpp.error;
  return {
    name: shown.split("/").pop(),
    copy: files[shown],
    body: (
      <>
        <p className="code-about" role="status">
          {why ||
            (cpp.value ? (
              <>
                <b>{cpp.value.path}</b> · {cpp.value.reason}
              </>
            ) : away ? (
              goneTitle(!!away.entry)
            ) : (
              "checking…"
            ))}
        </p>
        {names.length > 1 && (
          <Tabs
            label="Generated files"
            value={shown}
            onChange={setFile}
            tabs={names.map((n) => ({ value: n, label: n }))}
          />
        )}
        <CodeView
          code={shown ? files[shown] : (cpp.value?.notices[0] ?? "")}
          lang="cpp"
          ariaLabel="Generated C++"
          settings={settings}
          appTheme={theme}
        />
      </>
    ),
  };
}

/** Copy, for a text that has come. */
export const CopyKey = ({ text }: { text?: string }) =>
  text === undefined ? null : (
    <Key size="sm" kind="quiet" icon="copy" onClick={() => void navigator.clipboard?.writeText(text)}>
      Copy
    </Key>
  );

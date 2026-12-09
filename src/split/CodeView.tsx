// A read-only code view (the flat model, the generated C++): the shared Studio editor, so it
// follows the user's editor theme and font, with Modelica or C++ highlighting.
import { useEffect, useState } from "react";
import { StreamLanguage } from "@codemirror/language";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { cpp } from "@codemirror/legacy-modes/mode/clike";
import { Editor as CodeEditor, modelica, type EditorSettings, type Language } from "@paperboatlab/ui/editor";

const CPP: Language = {
  id: "cpp",
  label: "C++",
  extensions: ["cpp", "hpp"],
  grammar: () => StreamLanguage.define(cpp),
};
const LANGUAGES = { mo: modelica, cpp: CPP };

export function CodeView({
  code,
  lang,
  ariaLabel,
  settings,
  appTheme,
  line,
}: {
  code: string;
  /** A line to select and bring to the middle (a stopped run's line in a library's file), as the Text view does. */
  line?: number;
  lang: "mo" | "cpp";
  ariaLabel: string;
  settings: EditorSettings;
  appTheme: "light" | "dark";
}) {
  const [view, setView] = useState<EditorView | null>(null);
  useEffect(() => {
    if (!view || !line) return;
    const at = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
    view.dispatch({
      selection: EditorSelection.range(at.from, at.to),
      effects: EditorView.scrollIntoView(at.from, { y: "center" }),
    });
    view.focus();
  }, [line, view]);
  return (
    <div className="code-view" role="region" aria-label={ariaLabel}>
      {/* The editor owns its text after mount: a new text is a new view. */}
      <CodeEditor
        key={code}
        value={code}
        settings={settings}
        appTheme={appTheme}
        ariaLabel={ariaLabel}
        language={LANGUAGES[lang]}
        readOnly
        onView={setView}
      />
    </div>
  );
}

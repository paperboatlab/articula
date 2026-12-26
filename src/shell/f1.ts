// What F1 opens: a class's own documentation where the keys are on one (a part of the diagram, a class in the Library,
// a name in the Text view), else the docs window's page about where one is (shell/docs.ts). A Library card or row and a
// diagram with a part selected name their class with `data-f1-class`; the text is read from the editor.
import { EditorView } from "@codemirror/view";

/** A Modelica name, dotted or not. */
const NAMES = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;
/** Modelica's reserved words: none names a class. */
const KEYWORDS = new Set(
  (
    "algorithm and annotation block break class connect connector constant constrainedby der discrete each else " +
    "elseif elsewhen encapsulated end enumeration equation expandable extends external false final flow for function " +
    "if import impure in initial inner input loop model not operator or outer output package parameter partial " +
    "protected public pure record redeclare replaceable return stream then true type when while within"
  ).split(" "),
);

/** The name at `column` of `line`: the one the column is in or just after. */
export function nameAt(line: string, column: number): string | undefined {
  for (const m of line.matchAll(NAMES))
    if (m.index <= column && column <= m.index + m[0].length) return KEYWORDS.has(m[0]) ? undefined : m[0];
}

/** The selected text's first line, else the name at the caret. A selection of one character is a caret (Helix). */
function textName(view: EditorView): string | undefined {
  const { from, to } = view.state.selection.main;
  if (to - from > 1) return view.state.sliceDoc(from, to).trim().split("\n")[0].slice(0, 120) || undefined;
  const line = view.state.doc.lineAt(from);
  return nameAt(line.text, from - line.from);
}

/** The class F1 opens with the keys at `el`; undefined where F1 is the docs window's. With nothing focused it is the
 *  part selected in the diagram that shows. */
export function classAt(el: Element): string | undefined {
  const at =
    el === el.ownerDocument.body
      ? [...el.querySelectorAll(".stage [data-f1-class]")].find((e) => !e.closest("[hidden]"))
      : el;
  const editor = at?.closest(".stage .cm-editor");
  if (editor) {
    const view = EditorView.findFromDOM(editor as HTMLElement);
    return view ? textName(view) : undefined;
  }
  return at?.closest("[data-f1-class]")?.getAttribute("data-f1-class") || undefined;
}

// The Text view's marks (gap 09): what omc says of the text, checked on a pause (parseString, never loaded), as the
// editor's diagnostics: a dot in the gutter, the place underlined, omc's words in a tip, and a quick fix when it is
// that simple. The same messages go to Messages as cards.
import type { Diagnostic } from "@codemirror/lint";
import { Text } from "@codemirror/state";
import type { Message } from "@paperboatlab/ui";

/** omc's messages as diagnostics. omc puts a missing `;` at the next token (7:1); the mark goes where the `;` belongs:
 *  the end of the code before it, and says where omc pointed. */
export function diagnosticsOf(doc: Text, messages: Message[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const m of messages) {
    if (!m.line) continue;
    const line = doc.line(Math.min(Math.max(m.line, 1), doc.lines));
    const at = Math.min(line.from + Math.max((m.column ?? 1) - 1, 0), line.to);
    const severity = m.level === "error" ? "error" : m.level === "warning" ? "warning" : "info";
    if (/SEMICOLON/.test(m.text)) {
      let end = at;
      while (end > 0 && /\s/.test(doc.sliceString(end - 1, end))) end--;
      out.push({
        from: Math.max(end - 1, 0),
        to: end,
        severity,
        message: `${m.text} (omc points at ${m.line}:${m.column ?? 1}, the next token): a ; is missing here.`,
        actions: [{ name: "Add ;", apply: (view, _from, to) => view.dispatch({ changes: { from: to, insert: ";" } }) }],
      });
    } else {
      out.push({ from: at, to: Math.min(at + 1, line.to), severity, message: m.text });
    }
  }
  return out;
}

/** The line of the mark that diagnosticsOf sets for `m` in `text`: the one the diagram names, too. */
export function markedLine(text: string, m: Message): number {
  const doc = Text.of(text.split(/\r\n?|\n/));
  return doc.lineAt(diagnosticsOf(doc, [m])[0].from).number;
}

/** The first error's words for under the editor, when Save couldn't load what it wrote. */
export function notLoaded(messages: Message[]): string {
  const e = messages.find((m) => m.level === "error");
  return `Saved, but omc can't read it${e ? ` (${e.text})` : ""}: see the mark in the text. The diagram keeps the last version that parsed.`;
}

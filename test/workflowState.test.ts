// The workflow's dialogs (src/state/workflow.ts) through the page's reducer (src/state/page.tsx).
import assert from "node:assert/strict";
import { test } from "node:test";
import { firstPage, type PageAction, pageReducer } from "../src/state/page.tsx";
import { NO_WORKFLOW, type WorkflowAction, workflowReducer, workflowSetters } from "../src/state/workflow.ts";

test("a dialog shows while it holds what it asks for, and shuts with null", () => {
  let s = workflowReducer(NO_WORKFLOW, { type: "workflow/show", dialog: "ask", holds: "connect" });
  assert.equal(s.ask, "connect");
  assert.equal(workflowReducer(s, { type: "workflow/show", dialog: "ask", holds: "connect" }), s);
  s = workflowReducer(s, { type: "workflow/show", dialog: "making", holds: ["Tank.mo", "Valve.mo"] });
  assert.deepEqual(s.making, ["Tank.mo", "Valve.mo"]);
  s = workflowReducer(s, { type: "workflow/show", dialog: "ask", holds: null });
  assert.deepEqual([s.ask, s.making], [null, ["Tank.mo", "Valve.mo"]]);
});

test("a picker keeps its answer, called once the dialog says", () => {
  const answers: (string | null)[] = [];
  const pick = { title: "Make the package in", done: (p: string | null) => answers.push(p) };
  const s = workflowReducer(NO_WORKFLOW, { type: "workflow/show", dialog: "makeFolder", holds: pick });
  s.makeFolder?.done("/home/me/pkgs");
  assert.deepEqual(answers, ["/home/me/pkgs"]);
});

test("each setter dispatches its own dialog", () => {
  const sent: WorkflowAction[] = [];
  const set = workflowSetters((a) => sent.push(a));
  set.setAsk("file");
  set.setUnsaved(null);
  set.setTransfer({ mode: "export", kind: "fmu" });
  set.setSwitcher([]);
  assert.deepEqual(
    sent.map((a) => [a.dialog, a.holds]),
    [
      ["ask", "file"],
      ["unsaved", null],
      ["transfer", { mode: "export", kind: "fmu" }],
      ["switcher", []],
    ],
  );
});

test("the page routes workflow/ actions to the workflow, and leaves the other parts as they were", () => {
  const page = firstPage();
  const question = { title: "Move Tank.mo to the trash?", ok: "Move to trash", run: () => undefined };
  const show: PageAction = { type: "workflow/show", dialog: "question", holds: question };
  const next = pageReducer(page, show);
  assert.equal(next.workflow.question, question);
  assert.equal(next.dialogs, page.dialogs);
  assert.equal(next.messages, page.messages);
  assert.equal(pageReducer(next, show), next);
});

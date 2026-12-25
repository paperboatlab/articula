// An example's popover and icon editor (articula#57's gap): their fields show, read-only, and their actions are greyed
// with the example's words; a normal model's are live.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { StudioContext, type StudioApi } from "../src/model/types.ts";
import { ComponentPopover } from "../src/component/index.tsx";
import { IconEditorProvider } from "../src/icon/editor.tsx";
import { IconPanel } from "../src/icon/IconPanel.tsx";
import { IconView } from "../src/icon/IconView.tsx";
import { PaperboatBlock } from "../src/variables/PaperboatBlock.tsx";

const WORDS = "03 Tank loop is an example: it opens read-only. Copy it to a folder to change it";
const ICON = {
  w: 40,
  h: 40,
  g: [{ t: "rect", x: 10, y: 10, w: 20, h: 20 }],
  ports: [{ id: "p", side: "left", at: 50 }],
};
const api = (readOnly?: string) =>
  ({
    readOnly,
    selection: [],
    status: { state: "ready" },
    model: {
      name: "Basics.Loop",
      entries: [{ name: "p", kind: "connector", class: "FluidPort" }],
      params: [],
      connectors: {},
      connections: [],
      icon: ICON,
      components: [
        {
          name: "tank",
          class: "Basics.Tank",
          params: { area: "1.0" },
          defaults: { area: "1" },
          placement: { x: 0, y: 0, rotation: 0 },
          ports: [],
        },
      ],
    },
  }) as unknown as StudioApi;
const render = (view: () => unknown, readOnly?: string) =>
  renderToStaticMarkup(
    createElement(
      StudioContext.Provider,
      { value: api(readOnly) },
      createElement(ReactFlowProvider, null, createElement(view as never)),
    ),
  );
/** The icon editor as the app has it: the canvas (its panel closed, so its tool bar too) and the panel. */
const IconTab = () =>
  createElement(
    IconEditorProvider,
    { failed: () => undefined },
    createElement(IconView, { closed: true }),
    createElement(IconPanel),
  );
/** Every opening tag in `html` that has all of `has`. */
const tags = (html: string, ...has: string[]) =>
  (html.match(/<[a-z]+\b[^>]*>/g) ?? []).filter((t) => has.every((h) => t.includes(h)));

test("an example's popover: the values read-only, Bind greyed with the example's words", () => {
  const view = () => createElement(ComponentPopover, { component: "tank", onClose: () => undefined });
  const live = render(view),
    example = render(view, WORDS);
  assert.deepEqual(tags(live, "readOnly"), []);
  assert.equal(tags(example, 'aria-label="tank.area"', "readOnly", "read-only").length, 1);
  assert.equal(tags(example, "<button", "disabled", `title="${WORDS}"`).length, 1, "Bind (=) greyed, saying why");
});

test("an example's icon editor: only Select, every field read-only, nothing to add or save", () => {
  const live = render(IconTab),
    example = render(IconTab, WORDS);
  assert.deepEqual(tags(live, "icon-tool", "disabled"), []);
  assert.ok(tags(example, "icon-tool", "disabled").length >= 3, "every drawing tool but Select");
  assert.deepEqual(tags(example, 'aria-label="select"', "disabled"), []);
  assert.equal(
    tags(example, 'aria-label="Size"', 'aria-readonly="true"').length,
    1,
    "the plate's size shows but doesn't change",
  );
  assert.equal(
    tags(example, 'aria-label="p side"', "read-only", 'aria-readonly="true"').length,
    1,
    "the pin's side: the kit Select, read-only",
  );
  assert.equal(tags(example, 'aria-label="p at"', "readOnly").length, 1);
  assert.equal(tags(example, 'aria-label="New connector name"', "readOnly").length, 1);
  assert.equal(tags(example, 'aria-label="Add the connector', "disabled").length, 1);
  assert.deepEqual(tags(live, 'aria-label="New connector name"', "readOnly"), []);
});

test("an example's Paperboat block: the pins show, read-only", () => {
  const example = render(PaperboatBlock, WORDS);
  assert.equal(tags(example, 'aria-label="p side"', "read-only", 'aria-readonly="true"').length, 1);
  assert.equal(tags(example, "studio-look-at-input read-only", "readOnly").length, 1);
  assert.deepEqual(tags(render(PaperboatBlock), "readOnly"), []);
});

test("a Paperboat block lists the pins it has from the classes it extends, which their class places", () => {
  // as Child, which only extends a base with an input and an output: no part and no entry of its own
  const port = (id: string, cls: string, side: string) => ({ id, class: cls, side, at: 50 });
  const icon = { w: 1, h: 1, g: [], ports: [port("u", "RealInput", "left"), port("y", "RealOutput", "right")] };
  const studio = api();
  const child = {
    ...studio,
    model: { ...studio.model, name: "Child", entries: [], components: [], icon },
  } as unknown as StudioApi;
  const html = renderToStaticMarkup(
    createElement(StudioContext.Provider, { value: child }, createElement(PaperboatBlock)),
  );
  assert.doesNotMatch(html, /No pins yet/);
  for (const [id, kind] of [
    ["u", "input"],
    ["y", "output"],
  ]) {
    assert.match(html, new RegExp(`<span class="paperboat-block-name">${id}</span><span class="var-tag">${kind}<`));
    assert.equal(tags(html, `aria-label="${id} side"`, 'aria-readonly="true"').length, 1, "placed by its class");
    assert.equal(tags(html, `aria-label="${id} at"`, "readOnly").length, 1);
  }
});

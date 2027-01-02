// OM's side of the shared Help window: the pages of the guides (Articula's open in the docs window; the other apps'
// come from paperboatlab.org when somebody types), the canvas gestures, and every Modelica class omc has loaded, with
// its documentation annotation (Documentation(info=…)).
import { combineHelp, keyWords, matches, type HelpItem, type HelpPage, type HelpProvider } from "@paperboatlab/ui";
import { atom, list, parseValue } from "@paperboatlab/ui/modelica";
import type { OmcCalls } from "../omc/omc.ts";
import { flat, search } from "../library/classes.ts";
import { GESTURES } from "../canvas/gestures.ts";
import { guideHelp } from "./docs.ts";

const GUIDES: (HelpItem & { text: string })[] = [
  {
    id: "guide:canvas",
    title: "On the canvas",
    kind: "guide",
    summary: "gestures and keys",
    text: keyWords(GESTURES.map(([what, how]) => `- ${what}: ${how}`).join("\n")),
  },
  {
    id: "guide:docs",
    title: "Class documentation",
    kind: "guide",
    summary: "F1 on a part, or type a class name",
    text: `Press \`F1\` on a part of the diagram, a class in the Library or a name in the text to read the class's documentation.

Type a class name (\`Resistor\`) or a full path (\`Modelica.Blocks.Continuous.PID\`) to look one up. The pages are the library's own Documentation annotations.`,
  },
];

/** A library's documentation names its pictures by modelica://, which no browser loads: each is asked of the server
 *  (GET /api/library-picture, articula#866), by a whole address, as the kit's sanitizer lets a picture through. */
function withPictures(html: string): string {
  const page = new DOMParser().parseFromString(html, "text/html");
  const named = page.querySelectorAll('img[src^="modelica:" i]');
  for (const img of named) {
    const name = encodeURIComponent(img.getAttribute("src")!);
    img.setAttribute("src", new URL(`api/library-picture?name=${name}`, document.baseURI).href);
  }
  return named.length ? page.body.innerHTML : html;
}

const CLASS = "class:";
const NAME = /^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)*$/;

/** The Help provider: the guides' pages, the canvas's words, then loaded classes found by short name or path. */
export function omHelp(omc: OmcCalls, docs: HelpProvider = guideHelp()): HelpProvider {
  return combineHelp(docs, classHelp(omc));
}

function classHelp(omc: OmcCalls): HelpProvider {
  let names: Promise<string[]> | null = null;
  const loadNames = () => {
    names ??= (async () => {
      const tops = list(parseValue(await omc.call("getClassNames()"))).map(atom);
      if (!tops.includes("Modelica")) names = null; // not loaded yet: asked again
      return (await Promise.all(tops.map((t) => flat(omc, t).catch(() => [] as string[])))).flat();
    })().catch(() => {
      names = null;
      return [];
    });
    return names;
  };
  return {
    async items(query) {
      const guides = GUIDES.filter((g) => matches(g, query));
      if (!query) return guides;
      const hits = search(await loadNames(), query, 200);
      const items: HelpItem[] = hits.map((full) => ({
        id: CLASS + full,
        title: full.slice(full.lastIndexOf(".") + 1),
        kind: "class",
        summary: full,
      }));
      if (NAME.test(query) && query.includes(".") && !hits.includes(query))
        items.unshift({ id: CLASS + query, title: query, kind: "look up" });
      return [...guides, ...items];
    },
    // modelica://Modelica.Blocks.Types.Init (a class, maybe with a #section) opens that class here.
    link: (href) => /^modelica:\/\/([\w.]+)/i.exec(href)?.[1] ?? null,
    async page(id): Promise<HelpPage | null> {
      const guide = GUIDES.find((g) => g.id === id);
      if (guide) return { title: guide.title, kind: "guide", text: guide.text };
      const cls = id.slice(CLASS.length);
      if (!NAME.test(cls)) return null;
      const [comment, docs, restriction] = await Promise.all([
        omc
          .call(`getClassComment(${cls})`)
          .then((r) => atom(parseValue(r)))
          .catch(() => ""),
        omc
          .call(`getDocumentationAnnotation(${cls})`)
          .then((r) => list(parseValue(r)).map(atom))
          .catch(() => [] as string[]),
        omc
          .call(`getClassRestriction(${cls})`)
          .then((r) => atom(parseValue(r)))
          .catch(() => ""),
      ]);
      const [info = "", revisions = ""] = docs;
      if (!comment && !info && !restriction) return null;
      const html = [
        comment && `<p><em>${comment.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</em></p>`,
        info,
        revisions && `<h3>Revisions</h3>${revisions}`,
      ]
        .filter(Boolean)
        .join("\n");
      return {
        title: cls,
        kind: restriction || "class",
        ...(html ? { html: withPictures(html) } : { text: "No documentation in this class." }),
      };
    },
  };
}

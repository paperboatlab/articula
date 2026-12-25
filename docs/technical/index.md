# Inside Articula

How Articula is built and how its guide is written, for people who work on either.

Articula is a window in the browser and a small server beside it. The mathematics is OpenModelica's, and the station generator turns its equations into the C++ of a station.

## Topics

```toctree hidden
[[technical/architecture]]
[[technical/files]]
[[technical/station-generator]]
```

- [[technical/architecture|Architecture]]: the window, the server and OpenModelica, and how to build them
- [[technical/files|What the server reads and writes]]: the rules for your files
- [[technical/station-generator|The station generator]]: how a model becomes a C++ program

## Write the guide

The folder `docs` of the [repository](https://github.com/paperboatlab/articula) is a hub. You can open it in Malachite, or change its Markdown files in any editor. [Write docs](pb:paperboat/develop/writing-docs) has what is the same for all guides, such as links, keys and pictures. Three things are special in Articula:

**The start page** is `getting-started.md`, as `docs/.paperboat/reader.toml` says. The `index.md` of each folder names its pages twice: in a hidden block `toctree`, which makes the contents at the left, and in a list with a few words on each page. A new page needs a line in both.

**Lists that come from the code.** The keys, the commands, the settings and the messages are drawn from `docs/export`, which `npm run docs:export` writes. Run it after you change a menu, a key, a setting, a panel or a message. The checks fail when it is out of date.

**The page behind F1.** Every panel, dialog and message has a help id. The page that explains one names it at its top, with the heading:

```yaml
---
help: ["articula.panel.files#files", "articula.panel.library#library"]
---
```

{kbd}`F1` and **Learn more** then open that section. The names are in `src/shell/docs.ts` and `src/messages.ts`.

### Check it

```sh
malachite hub site docs /tmp/articula-docs --check
node scripts/docs-offline.ts /tmp/articula-docs
```

The first line writes the guide as a website. It fails when a link or a picture leads nowhere, when a help id has no page, or when a picture has no dark version. The second line reads that website in Chrome and refuses every request to another computer. So it finds a page that would need something from elsewhere, such as a font or a script. Set the variable `CHROME` to the program.

### Repair the guide of a released version

The website shows the guide of the latest version, from the branch `release`. To correct a mistake there, make a pull request to `release`, and another one to `main`. What describes something that isn't released yet belongs on `main` only. [Release branches](https://github.com/paperboatlab/paperboatlab.github.io#release-branches-docs-fixes-after-a-release) has the steps.

## Related information

- **Concepts:** [[concepts/openmodelica|OpenModelica and Articula]], [[concepts/stations|Stations]]
- **Reference:** [[reference/commands|Commands]], [[reference/formats|File formats]]
- **Paperboat:** [Develop for Paperboat](pb:paperboat/develop/index)

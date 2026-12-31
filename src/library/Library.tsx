// The component browser: a package tree, and the cards of the chosen package (or of a search)
// in a column beside it: vector thumbnails, docstrings, connector summaries, drag-and-drop.

import { composing, ActionMenu, type ActionPoint, copyText, Icon, Key, RemoveKey } from "@paperboatlab/ui";
import type { IconPort } from "@paperboatlab/ui/canvas";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { OmcClient } from "../omc/omc.ts";
import { short } from "../store/looks.ts";
import { ClassArt } from "./ClassArt.tsx";
import { type ClassIcon, classIcon, forgetIcons } from "./classIcon.ts";
import { indexWords } from "./classIndex.ts";
import { derivation } from "./extend.ts";
import { holding, type Parts, readInstalled } from "./found.ts";
import { MSL } from "./needs.ts";
import { atom, list, parseValue } from "../omc/parse.ts";
import {
  children,
  flat,
  makeComponentItem,
  opensOnly,
  packageCounts,
  searchComponents,
  treeCounts,
  type ComponentCardItem,
  type ComponentPortSummary,
} from "./classes.ts";

/** A library class dragged onto the canvas. */
export const DRAG_TYPE = "application/x-articula-class";

type Props = {
  omc: OmcClient;
  /** The Modelica Standard Library's parts. */
  index: Parts;
  model: string;
  onPlace: (cls: string) => void;
  /** A card's menu (gap 08): the class read-only, a model that extends it, its Documentation. */
  onOpenClass?: (cls: string) => void;
  onExtend?: (cls: string, as?: "copy" | "extend") => void;
  onHelp?: (cls: string) => void;
  /** Bumped when a library was loaded (here, or by a package installed anywhere, paperboat#258): the tree reads omc's
   *  classes again. */
  loaded?: number;
};

/** A part's icon, fetched lazily when its card scrolls into view. */
export function Thumb({
  omc,
  cls,
  onLoaded,
}: {
  omc: OmcClient;
  cls: string;
  onLoaded?: (ports?: IconPort[]) => void;
}) {
  const [got, setGot] = useState<ClassIcon>();
  const [seen, setSeen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const watch = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) {
        setSeen(true);
        watch.disconnect();
      }
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (!seen) return;
    let live = true;
    classIcon(omc, cls).then(
      (r) => {
        if (!live) return;
        setGot(r);
        if (r.icon?.ports) onLoaded?.(r.icon.ports);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [omc, cls, seen, onLoaded]);

  return (
    <span className="thumb" ref={box} aria-hidden>
      <ClassArt cls={cls} got={got} />
    </span>
  );
}

/** Summarizes connector ports: causal inputs -> outputs or acausal pins/flanges. */
export function PortSummary({ ports }: { ports?: ComponentPortSummary[] }) {
  if (!ports || ports.length === 0) return null;
  const ins = ports.filter((p) => p.kind === "input" || short(p.class ?? "").includes("Input"));
  const outs = ports.filter((p) => p.kind === "output" || short(p.class ?? "").includes("Output"));
  const isCausal = ins.length > 0 || outs.length > 0;

  if (isCausal) {
    return (
      <div className="card-ports">
        <span className="ins">
          {ins.length ? (
            ins.map((p) => (
              <span key={p.id} className="card-port in">
                <i />
                {p.id}
              </span>
            ))
          ) : (
            <span className="none">–</span>
          )}
        </span>
        <span className="arrow">→</span>
        <span className="outs">
          {outs.length ? (
            outs.map((p) => (
              <span key={p.id} className="card-port out">
                {p.id}
                <i />
              </span>
            ))
          ) : (
            <span className="none">–</span>
          )}
        </span>
      </div>
    );
  }

  return (
    <div className="card-connectors">
      {ports.slice(0, 5).map((p) => (
        <span key={p.id} className="connector-pill" title={`${p.id} (${short(p.class ?? "port")})`}>
          <span className="pin-dot" />
          {p.id}
        </span>
      ))}
      {ports.length > 5 && <span className="connector-more">+{ports.length - 5}</span>}
    </div>
  );
}

/** A single rich component card matching Paperboat's Browser.tsx aesthetic. */
export function ComponentCard({
  item,
  omc,
  onPlace,
  opens,
  onMenu,
  unsaid,
}: {
  item: ComponentCardItem;
  omc: OmcClient;
  onPlace: (cls: string) => void;
  /** For a class that is opened and not placed (`opensOnly`): what a double-click and Enter do, instead. */
  opens?: (cls: string) => void;
  /** The library whose list this is, where it is one library's: its name isn't said again on the card. */
  unsaid?: string;
  /** Right-click or ⋯: the card's menu, at a point on screen. */
  onMenu?: (cls: string, at: ActionPoint) => void;
}) {
  const [livePorts, setLivePorts] = useState<ComponentPortSummary[] | undefined>(item.ports);

  const handlePortsLoaded = useCallback((ports?: IconPort[]) => {
    if (ports && ports.length > 0) {
      setLivePorts(
        ports.map((p) => ({
          id: p.id,
          side: p.side,
          class: p.class,
          kind: short(p.class).includes("Input") ? "input" : short(p.class).includes("Output") ? "output" : "acausal",
        })),
      );
    }
  }, []);

  const act = () => (opens ?? onPlace)(item.full);
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      act();
    }
  };

  const handleAddClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onPlace(item.full);
  };

  return (
    <div
      className="card library-card"
      data-f1-class={item.full}
      draggable
      tabIndex={0}
      title={`${opens ? "Double-click to open (read-only)" : "Drag onto canvas, or double-click to place"}\n${item.full}${item.comment ? `\n\n${item.comment}` : ""}`}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, item.full);
        e.dataTransfer.effectAllowed = "copy";
        setTimeout(() => document.body.classList.add("dragging-card"));
      }}
      onDragEnd={() => {
        document.body.classList.remove("dragging-card");
      }}
      onDoubleClick={act}
      onContextMenu={(e) => {
        if (!onMenu) return;
        e.preventDefault();
        onMenu(item.full, { x: e.clientX, y: e.clientY });
      }}
      onKeyDown={handleKeyDown}
      role="listitem"
    >
      <div className="card-head">
        <Thumb omc={omc} cls={item.full} onLoaded={handlePortsLoaded} />
        {/* the whole class on every card, one library's list too */}
        <div className="card-title-col" title={item.full}>
          <b className="card-name">{item.name}</b>
          {item.subpackage !== unsaid && <span className="card-sub">{item.subpackage}</span>}
        </div>
        {item.category !== unsaid && (
          <span className="lbl card-badge" title={item.category}>
            {item.category}
          </span>
        )}
      </div>

      {item.comment ? <p className="card-desc">{item.comment}</p> : null}

      <PortSummary ports={livePorts} />

      <div className="card-foot">
        <span className="lbl card-hint">{item.name}</span>
        {onMenu && (
          <Key
            size="sm"
            kind="quiet"
            round
            icon="kebab-vertical"
            label={`More for ${item.name}`}
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              onMenu(item.full, { x: r.left, y: r.bottom + 4 });
            }}
          />
        )}
        {!opens && (
          <Key size="sm" kind="quiet" icon="add" title={`Add ${item.name} to canvas`} onClick={handleAddClick}>
            Add
          </Key>
        )}
      </div>
    </div>
  );
}

type Node = { name: string; full: string };

/** One package row; its sub-packages load when it opens. Parts never show in the tree. */
function TreeNode({
  omc,
  node,
  depth,
  chosen,
  hits,
  counts,
  inTree,
  expandable,
  onChoose,
  unread,
}: {
  /** An installed library omc hasn't read: opening its row reads it (false: it couldn't). */
  unread?: { busy: boolean; read: () => Promise<boolean> };
  omc: OmcClient;
  node: Node;
  depth: number;
  chosen: string | null;
  hits: Set<string>;
  counts: Map<string, number>;
  /** The packages with a class to list under them, and those of them with a package inside. */
  inTree: Map<string, number>;
  expandable: Set<string>;
  onChoose: (full: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [kids, setKids] = useState<Node[] | null>(node.full === PROJECT ? [] : null);
  const toRead = !!unread;
  useEffect(() => {
    if (!open || kids || toRead) return;
    children(omc, node.full).then(
      (es) => setKids(es.filter((e) => e.kind === "package" && (!inTree.has(node.full) || inTree.has(e.full)))),
      () => setKids([]),
    );
  }, [open, kids, toRead, omc, node.full, inTree]);
  // none were found before the library was loaded: looked for again now
  useEffect(() => setKids((k) => (k?.length === 0 && node.full !== PROJECT ? null : k)), [inTree, node.full]);
  const leaf = !unread && (kids?.length === 0 || (inTree.has(node.full) && !expandable.has(node.full)));
  const read = () => {
    setOpen(true);
    if (unread && !unread.busy) void unread.read().then((ok) => ok || setOpen(false));
  };
  const toggle = () => (unread ? read() : setOpen((o) => !o));
  return (
    <>
      <div
        role="treeitem"
        aria-expanded={leaf ? undefined : open}
        aria-selected={chosen === node.full}
        className={`tree-row${chosen === node.full ? " on" : ""}${hits.has(node.full) ? " hit" : ""}`}
        style={{ paddingLeft: 8 + depth * 12 }}
        data-f1-class={node.full === PROJECT ? undefined : node.full}
      >
        <button type="button" className="tree-caret" tabIndex={-1} aria-hidden="true" onClick={toggle}>
          {!leaf && <Icon name={open ? "chevron-down" : "chevron-right"} />}
        </button>
        <button
          type="button"
          className="tree-name"
          onClick={() => (unread && read(), onChoose(node.full))}
          onDoubleClick={toggle}
        >
          {node.name}
        </button>
        {counts.has(node.full) && <span className="tree-num">{counts.get(node.full)}</span>}
        {unread?.busy && <span className="tree-num">reading…</span>}
      </div>
      {open &&
        kids?.map((k) => (
          <TreeNode
            key={k.full}
            omc={omc}
            node={k}
            depth={depth + 1}
            chosen={chosen}
            hits={hits}
            counts={counts}
            inTree={inTree}
            expandable={expandable}
            onChoose={onChoose}
          />
        ))}
    </>
  );
}

/** The component browser: a tree of packages; choosing one, or searching, opens the
 *  cards of its parts in a second column to the right. A search lights the packages holding a hit. */
export function Library({ omc, index, model, onPlace, onOpenClass, onExtend, onHelp, loaded = 0 }: Props) {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ cls: string; at: ActionPoint; from: Element | null } | null>(null);
  // the class last found to give nothing over to another (extend.ts): its menu offers no Extend
  const [sealed, setSealed] = useState("");
  const menuFor = menu?.cls;
  useEffect(() => {
    if (!menuFor) return;
    let live = true;
    derivation(omc, menuFor).then(
      (d) => live && setSealed(d.by ? "" : menuFor),
      () => undefined,
    );
    return () => void (live = false);
  }, [omc, menuFor]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [mine, setMine] = useState<string[]>([]);
  const [minePackages, setMinePackages] = useState<Record<string, string[]>>({});
  // what omc has loaded (null: not known yet), and the libraries that are installed, each with its versions
  const [have, setHave] = useState<string[] | null>(null);
  const [installed, setInstalled] = useState<Record<string, string[]>>({});
  // those being read; a count of the ones read
  const [busy, setBusy] = useState<string[]>([]);
  const [reads, setReads] = useState(0);
  const reading = index.state === "reading";
  const words = indexWords(index);

  useEffect(() => {
    if (reading) return; // omc answers one at a time: this would hold up what else the window asks until it is read
    let live = true;
    const tops = async () => list(parseValue(await omc.call("getClassNames()"))).map(atom);
    /** What omc has loaded, shown. */
    const show = async () => {
      const loadedNow = await tops();
      const own = loadedNow.filter(
        (n) => n && !["Modelica", "ModelicaServices", "Complex", "OpenModelica", model].includes(n),
      );
      const pkgs: Record<string, string[]> = {};
      const plain: string[] = [];
      for (const n of own) {
        const restriction = atom(parseValue(await omc.call(`getClassRestriction(${n})`).catch(() => '""')));
        if (restriction === "package") pkgs[n] = await flat(omc, n).catch(() => []);
        else plain.push(n);
      }
      if (live) setMine(plain), setMinePackages(pkgs), setHave(loadedNow);
    };
    show().catch(() => {}); // offline or mock
    return () => {
      live = false;
    };
  }, [omc, model, loaded, reading, reads]);

  // omc loads an installed library only once a model names it: yours are all here, after a restart too, each read when
  // its row is opened. Listed once, and again when one was loaded, installed or removed: never for each model that
  // opens, as the list costs a container.
  const listed = useRef(-1);
  useEffect(() => {
    if (reading || listed.current === loaded) return;
    let live = true;
    omc
      .installed()
      .then((libraries) => {
        if (!live) return;
        setInstalled(Object.fromEntries(libraries.map((l) => [l.name, l.versions])));
        listed.current = loaded;
      })
      .catch(() => {}); // offline or mock: asked again once the parts are read again
    return () => void (live = false);
  }, [omc, loaded, reading]);
  /** The installed libraries omc hasn't read, each with its versions. */
  const unread = useMemo(
    () => Object.fromEntries(Object.entries(installed).filter(([n]) => have && !have.includes(n) && !MSL.has(n))),
    [installed, have],
  );

  /** Has omc read an installed library: the version the open model's uses() names, else the newest. */
  const read = async (name: string) => {
    setBusy((b) => [...b, name]);
    try {
      await readInstalled(omc, name, unread[name] ?? [], model);
      // a search drew its parts from their text: omc's drawing has their connectors too
      forgetIcons(omc, (cls) => cls.startsWith(`${name}.`));
      setReads((n) => n + 1);
      // omc may have found nothing to read: the row closes again, and why is in the Console
      return list(parseValue(await omc.call("getClassNames()")))
        .map(atom)
        .includes(name);
    } catch {
      return false;
    } finally {
      setBusy((b) => b.filter((n) => n !== name));
    }
  };

  // the open model goes into itself no more than a model that holds it (found.ts)
  const held = useMemo(() => holding(model, index.found.holds), [model, index.found.holds]);
  const offered = useMemo(() => mine.filter((n) => !held.has(n)), [mine, held]);

  const roots = useMemo<Node[]>(() => {
    // by name, read or not: a row stays where it is while it is read
    const yours = [...new Set([...Object.keys(minePackages), ...Object.keys(unread)])].sort();
    return [
      { name: "Modelica", full: "Modelica" },
      ...yours.map((n) => ({ name: n, full: n })),
      ...(offered.length ? [{ name: "Project", full: PROJECT }] : []),
    ];
  }, [minePackages, unread, offered.length]);

  const allItems = useMemo<ComponentCardItem[]>(
    () => [
      ...offered.map((cls) => ({
        name: cls,
        full: cls,
        category: "Project",
        subpackage: "Project",
        comment: "Model in this project",
      })),
      ...Object.values(minePackages)
        .flat()
        .filter((cls) => !held.has(cls))
        .map((cls) => makeComponentItem(cls)),
      ...index.names.map((cls) => makeComponentItem(cls)),
      // after the parts: of two names that fit as well, the part's card comes first
      ...index.open.map((cls) => makeComponentItem(cls)),
    ],
    [index, offered, held, minePackages],
  );

  const projectSet = useMemo(() => new Set(offered), [offered]);
  // of the classes an Examples, Interfaces or Types package has, the connectors are among the parts, and placed (classes.ts)
  const placed = useMemo(() => new Set(index.names), [index.names]);
  const onlyOpened = (cls: string) => opensOnly(cls) && !placed.has(cls);
  const paths = useMemo(
    () => allItems.map((i) => (projectSet.has(i.full) ? `${PROJECT}.${i.full}` : i.full)),
    [allItems, projectSet],
  );
  const counts = useMemo(() => treeCounts(paths), [paths]);
  const inTree = useMemo(() => packageCounts(paths), [paths]);
  const expandable = useMemo(() => new Set(packageCounts([...inTree.keys()]).keys()), [inTree]);

  const searching = query.trim() !== "";
  const results = useMemo(() => (searching ? searchComponents(allItems, query) : []), [allItems, query, searching]);
  const hits = useMemo(
    () => new Set(packageCounts(results.map((i) => (projectSet.has(i.full) ? `${PROJECT}.${i.full}` : i.full))).keys()),
    [results, projectSet],
  );
  const shown = useMemo(() => {
    if (searching) return chosen ? results.filter((i) => inPackage(i.full, chosen, projectSet)) : results;
    if (!chosen) return [];
    // a package's cards are its parts; what is only opened is under its own Examples, Interfaces or Types
    const ofOpened = opensOnly(`${chosen}.X`);
    return allItems.filter((i) => inPackage(i.full, chosen, projectSet) && (ofOpened || !opensOnly(i.full)));
  }, [searching, results, allItems, chosen, projectSet]);
  const panel = searching || chosen !== null;
  const unsaid = shown.every((i) => libraryOf(i.full) === libraryOf(shown[0]!.full))
    ? libraryOf(shown[0]?.full ?? "")
    : undefined;

  return (
    <nav className={`library${panel ? " with-cards" : ""}`} aria-label="Component library">
      <div className="lib-tree-col">
        <div className="lib-search-bar">
          <span className="well">
            <Icon name="search" />
            <input
              placeholder="Search components, ports, domains…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && !composing(e) && (setQuery(""), setChosen(null))}
              aria-label="Search components"
            />
            {query && <RemoveKey label="Clear search" onClick={() => setQuery("")} />}
          </span>
        </div>
        <div className="lib-tree" role="tree" aria-label="Packages">
          {roots.map((r) => (
            <TreeNode
              key={r.full}
              omc={omc}
              node={r}
              depth={0}
              chosen={chosen}
              hits={hits}
              counts={counts}
              inTree={inTree}
              expandable={expandable}
              unread={
                unread[r.full] && !minePackages[r.full]
                  ? { busy: busy.includes(r.full), read: () => read(r.full) }
                  : undefined
              }
              onChoose={(full) => setChosen((c) => (c === full ? null : full))}
            />
          ))}
          {words && (
            <p className="lib-note" role="status" title={words[1]}>
              {words[0]}
            </p>
          )}
        </div>
      </div>

      {panel && (
        <section className="lib-cards-col" aria-label="Components">
          <header className="lib-cards-head">
            <span className="lib-cards-title" title={chosen ?? undefined}>
              {searching ? `“${query.trim()}”${chosen ? ` in ${shortPkg(chosen)}` : ""}` : shortPkg(chosen!)}
            </span>
            <span className="lbl lib-count">{shown.length}</span>
            <RemoveKey label="Close components" onClick={() => (setQuery(""), setChosen(null))} />
          </header>
          <div className="lib-cards" role="list" aria-label="Components list">
            {shown.length > 0 ? (
              shown
                .slice(0, 300)
                .map((item) => (
                  <ComponentCard
                    key={item.full}
                    item={item}
                    omc={omc}
                    onPlace={onPlace}
                    opens={onlyOpened(item.full) ? (cls) => onOpenClass?.(cls) : undefined}
                    unsaid={unsaid}
                    onMenu={onOpenClass && ((cls, at) => setMenu({ cls, at, from: document.activeElement }))}
                  />
                ))
            ) : (
              <div className="lib-empty">
                <p className="empty-title">
                  {searching
                    ? `Nothing matches “${query.trim()}”${reading ? " yet" : ""}`
                    : busy.includes(chosen!)
                      ? `Reading ${shortPkg(chosen!)}…`
                      : "No parts here"}
                </p>
                {chosen && searching && (
                  <Key size="sm" onClick={() => setChosen(null)}>
                    Search everywhere
                  </Key>
                )}
              </div>
            )}
          </div>
        </section>
      )}
      {menu && (
        <ActionMenu
          open
          aria-label={menu.cls.slice(menu.cls.lastIndexOf(".") + 1)}
          point={menu.at}
          restoreFocusTo={menu.from as HTMLElement | null}
          onClose={() => setMenu(null)}
          entries={[
            ...(onlyOpened(menu.cls)
              ? []
              : [
                  {
                    id: "add",
                    label: model ? `Add to ${model}` : "Add",
                    meta: "double-click",
                    disabled: !model,
                    run: () => onPlace(menu.cls),
                  },
                  "-" as const,
                ]),
            {
              id: "open",
              label: "Open (read-only)",
              meta: onlyOpened(menu.cls) ? "double-click" : undefined,
              run: () => onOpenClass?.(menu.cls),
            },
            { id: "duplicate", label: "Duplicate into the workspace…", run: () => onExtend?.(menu.cls, "copy") },
            ...(sealed === menu.cls
              ? []
              : [{ id: "extend", label: "Extend into a new model…", run: () => onExtend?.(menu.cls) }]),
            "-",
            { id: "docs", label: "Documentation", run: () => onHelp?.(menu.cls) },
            { id: "copy", label: "Copy name", run: () => void copyText(menu.cls) },
          ]}
        />
      )}
    </nav>
  );
}

const PROJECT = "\u0000project";
const libraryOf = (full: string) => full.split(".")[0]!;
const shortPkg = (full: string) => (full === PROJECT ? "Project" : full.replace(/^Modelica\./, ""));
const inPackage = (full: string, pkg: string, project: Set<string>) =>
  pkg === PROJECT ? project.has(full) : full.startsWith(`${pkg}.`);

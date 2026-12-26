// The right card's Variables side (Alt V): the model's own variables, by what they are, each a row of the kit's that
// opens to be edited, and under them every part with its variables (OMEdit's browser). What is changed here is written
// into the model.

import { Fragment, useDeferredValue, useEffect, useMemo, useState } from "react";
import { NumberField, PictureCardGroup, RemoveKey, typeLine, VariableGroup, VariableRow } from "@paperboatlab/ui";
import type { OmcClient } from "../omc/omc.ts";
import { atom, list, parseValue } from "../omc/parse.ts";
import type { ComponentInst, EntryPoint, ModelVar, Param } from "../model/types.ts";
import { useStudio } from "../model/types.ts";
import "./variables.css";

const shortName = (cls: string) => cls.slice(cls.lastIndexOf(".") + 1);
const PRIMITIVE = new Set(["Real", "Integer", "Boolean", "String"]);

type ClassVar = {
  name: string;
  type: string;
  variability: string;
  causality: string;
  visibility: "public" | "protected";
  comment?: string;
};

// One getComponents per class, once per session: a component's variables do not change under us.
const classVars = new Map<string, Promise<ClassVar[]>>();
const restrictions = new Map<string, Promise<string>>();

function restrictionOf(omc: OmcClient, cls: string): Promise<string> {
  let got = restrictions.get(cls);
  if (!got) {
    got = omc.call(`getClassRestriction(${cls})`).then(
      (raw) => atom(parseValue(raw)),
      () => "",
    );
    restrictions.set(cls, got);
  }
  return got;
}

function loadClassVars(omc: OmcClient, cls: string): Promise<ClassVar[]> {
  let got = classVars.get(cls);
  if (got) return got;
  got = (async () => {
    const rows = list(parseValue(await omc.call(`getComponents(${cls})`).catch(() => "{}")));
    const out: ClassVar[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const c = list(row);
      const type = atom(c[0]);
      const name = atom(c[1]);
      if (!type || !name || seen.has(name)) continue;
      const variability = atom(c[8]);
      const isPrimitive = PRIMITIVE.has(type);
      if (!isPrimitive && variability !== "parameter" && variability !== "constant") {
        const restriction = await restrictionOf(omc, type);
        if (restriction !== "type" && restriction !== "connector") continue;
      }
      seen.add(name);
      out.push({
        name,
        type: shortName(type),
        variability,
        causality: atom(c[10]),
        visibility: atom(c[3]) === "protected" ? "protected" : "public",
        ...(atom(c[2]) ? { comment: atom(c[2]) } : {}),
      });
    }
    return out;
  })().catch(() => [] as ClassVar[]);
  classVars.set(cls, got);
  return got;
}

function kindOf(v: Pick<ModelVar, "causality" | "variability">): string {
  if (v.causality === "input" || v.causality === "output") return v.causality;
  if (v.variability && v.variability !== "unspecified") return v.variability;
  return "variable";
}

/** A variable's type as the rows of every app say it: the units of Modelica's SI are numbers. */
const typeOf = (type: string): "number" | "boolean" | "text" =>
  type === "Boolean" ? "boolean" : type === "String" ? "text" : "number";

const GROUPS = ["Parameters", "Inputs", "Outputs", "Variables"] as const;
const groupOf = (v: ModelVar): (typeof GROUPS)[number] =>
  v.causality === "input"
    ? "Inputs"
    : v.causality === "output"
      ? "Outputs"
      : v.variability === "parameter"
        ? "Parameters"
        : "Variables";

/** The field that changes a parameter's value: written as it is left, or Enter. */
function Value({ param, onError }: { param: Param; onError: (words: string) => void }) {
  const api = useStudio();
  const ro = api.readOnly; // an example: the value shows, it doesn't change
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (next: string) => {
    setDraft(null);
    if (next === String(param.default)) return;
    void api.setParam(param.id, next).catch((e: Error) => onError(e.message));
  };
  if (param.type === "boolean") {
    return (
      <input
        type="checkbox"
        aria-label={`Value of ${param.id}`}
        disabled={!!ro}
        title={ro}
        checked={param.default === true}
        onChange={(e) =>
          void api.setParam(param.id, String(e.target.checked)).catch((err: Error) => onError(err.message))
        }
      />
    );
  }
  if (param.type === "number") {
    return (
      <label className="well sm var-edit-value">
        <NumberField
          aria-label={`Value of ${param.id}`}
          readOnly={!!ro}
          title={ro}
          value={Number(param.default)}
          onChange={(v) => setDraft(String(v))}
          onBlur={() => draft !== null && commit(draft)}
        />
        {param.unit && <em>{param.unit}</em>}
      </label>
    );
  }
  return (
    <label className="well sm var-edit-value">
      <input
        aria-label={`Value of ${param.id}`}
        readOnly={!!ro}
        title={ro}
        value={draft ?? String(param.default)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== null && commit(draft)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
    </label>
  );
}

/** What an open row of a parameter shows: its name, its value and its ×. */
function Edit({ param, onError }: { param: Param; onError: (words: string) => void }) {
  const api = useStudio();
  const ro = api.readOnly;
  return (
    <div className="var-edit">
      <label className="well sm">
        <input
          aria-label={`Name of ${param.id}`}
          readOnly={!!ro}
          title={ro}
          defaultValue={param.id}
          spellCheck={false}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={(e) => {
            const to = e.currentTarget.value.trim();
            if (to && to !== param.id)
              void api.renameVariable(param.id, to).catch((err: Error) => onError(err.message));
            else e.currentTarget.value = param.id;
          }}
        />
      </label>
      <Value param={param} onError={onError} />
      <RemoveKey
        label={`Remove ${param.id}`}
        disabled={!!ro}
        title={ro}
        onClick={() => void api.removeVariable(param.id).catch((e: Error) => onError(e.message))}
      />
    </div>
  );
}

/** A part's variables, a line each: a parameter with its value, any other with what it is. */
function PartRows({ component, needle }: { component: ComponentInst; needle: string }) {
  const api = useStudio();
  const [vars, setVars] = useState<ClassVar[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadClassVars(api.omc, component.class).then((rows) => live && setVars(rows));
    return () => {
      live = false;
    };
  }, [api.omc, component.class]);
  if (!vars) return <p className="vars-none">reading {shortName(component.class)}…</p>;
  if (!vars.length) return <p className="vars-none">No variables in {shortName(component.class)}.</p>;
  // a part that is looked for by one of its values shows that line; one looked for by its name, all of them
  const hits = needle && !`${component.name} ${component.class}`.toLowerCase().includes(needle);
  return (
    <div className="vals">
      {vars
        .filter(
          (v) =>
            !hits ||
            `${v.name} ${component.params[v.name] ?? component.defaults?.[v.name] ?? ""}`
              .toLowerCase()
              .includes(needle),
        )
        .map((v) => {
          const has = v.variability === "parameter" || v.variability === "constant";
          return (
            <div
              className="val two"
              key={v.name}
              title={[v.comment, v.type, kindOf(v), v.visibility === "protected" && "protected"]
                .filter(Boolean)
                .join(" · ")}
            >
              <span className="val-name">
                <span>{v.name}</span>
              </span>
              <span className={has ? "val-value" : "val-of"}>
                {has ? (component.params[v.name] ?? component.defaults?.[v.name] ?? "—") : kindOf(v)}
              </span>
            </div>
          );
        })}
    </div>
  );
}

export function VariablesTree() {
  const api = useStudio();
  const model = api.model;
  const ro = api.readOnly;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState("");
  const needle = useDeferredValue(query.trim().toLowerCase());
  const params = useMemo(() => new Map(model.params.map((p) => [p.id, p])), [model.params]);
  const vars = useMemo<ModelVar[]>(
    () =>
      model.vars ??
      model.params.map(
        (p): ModelVar => ({
          name: p.id,
          type: p.modelica ?? p.type,
          variability: "parameter",
          causality: "",
          visibility: p.private ? "protected" : "public",
          value: String(p.default),
        }),
      ),
    [model.vars, model.params],
  );
  const shownVars = vars.filter((v) => {
    if (!needle) return true;
    const p = params.get(v.name);
    return `${v.name} ${v.type} ${kindOf(v)} ${v.comment ?? ""} ${p ? String(p.default) : (v.value ?? "")}`
      .toLowerCase()
      .includes(needle);
  });
  // the connectors of the model that are its inputs and outputs: what drives it and what it gives
  const entries = model.entries.filter(
    (e) => !needle || `${e.name} ${e.kind} ${e.target}`.toLowerCase().includes(needle),
  );
  const parts = model.components.filter((c) => {
    if (!needle) return true;
    const values = Object.entries({ ...c.defaults, ...c.params })
      .map(([k, v]) => `${k} ${v}`)
      .join(" ");
    return `${c.name} ${c.class} ${values}`.toLowerCase().includes(needle);
  });
  const row = (id: string) => ({
    open: open === id,
    onOpen: () => setOpen((o) => (o === id ? null : id)),
    onDismiss: () => setOpen(null),
  });
  const variable = (v: ModelVar) => {
    const param = params.get(v.name);
    const valued = v.variability === "parameter" || v.variability === "constant";
    return (
      <VariableRow
        key={v.name}
        name={v.name}
        type={[
          typeLine({ type: typeOf(v.type), unit: param?.type === "number" ? param.unit : undefined }),
          v.variability === "constant" && "constant",
          v.visibility === "protected" && "protected",
          v.inherited && `from ${shortName(v.inherited)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
        value={valued ? String(param?.default ?? v.value ?? "–") : undefined}
        why={v.comment}
        {...(param ? row(v.name) : {})}
      >
        {param && <Edit param={param} onError={setError} />}
      </VariableRow>
    );
  };
  const entry = (e: EntryPoint) => {
    const cls = model.components.find((c) => c.name === e.name)?.class ?? "";
    return (
      <VariableRow
        key={e.name}
        name={e.name}
        type={typeLine({
          type: typeOf(shortName(cls).replace(/(Input|Output)$/, "")),
          unit: e.unit,
        })}
        why={e.target ? `wired to ${e.target}` : "wired to nothing"}
        {...row(e.name)}
      >
        <div className="var-edit">
          <span>{e.target ? `wired to ${e.target}` : "wired to nothing"}</span>
          <RemoveKey
            label={`Remove ${e.name}`}
            disabled={!!ro}
            title={ro}
            onClick={() => void api.removeEntry(e.name).catch((err: Error) => setError(err.message))}
          />
        </div>
      </VariableRow>
    );
  };

  return (
    <div className="modelvars">
      <div className="modelvars-head">
        <label className="well vars-find">
          <input
            type="search"
            placeholder="Filter variables"
            aria-label="Filter variables"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="key sm"
          disabled={!!ro}
          title={ro}
          onClick={() => {
            const taken = new Set([...vars, ...model.components].map((x) => x.name));
            let n = 1;
            while (taken.has(`var${n}`)) n++;
            void api.addVariable(`var${n}`, "0", false).catch((e: Error) => setError(e.message));
          }}
        >
          + variable
        </button>
      </div>
      {error && (
        <p className="studio-var-error" role="alert">
          {error}
        </p>
      )}
      {GROUPS.map((title) => {
        const own = shownVars.filter((v) => groupOf(v) === title);
        const ins = entries.filter((e) => title === (e.kind === "input" ? "Inputs" : "Outputs"));
        if (!own.length && !ins.length) return null;
        return (
          <VariableGroup key={title} title={title} detail={own.length + ins.length}>
            {ins.map(entry)}
            {own.map(variable)}
          </VariableGroup>
        );
      })}
      {parts.length > 0 && (
        <>
          <h3 className="var-group-title" title="Each part's variables; edit a part's parameter on the diagram">
            Components<span>{parts.length}</span>
          </h3>
          {parts.map((c) => {
            const shown = !!needle || unfolded.has(c.name);
            return (
              <Fragment key={c.name}>
                <PictureCardGroup
                  name={c.name}
                  count={shortName(c.class)}
                  open={shown}
                  onFold={() =>
                    setUnfolded((was) => {
                      const next = new Set(was);
                      if (!next.delete(c.name)) next.add(c.name);
                      return next;
                    })
                  }
                >
                  <PartRows component={c} needle={needle} />
                </PictureCardGroup>
              </Fragment>
            );
          })}
        </>
      )}
      {!shownVars.length && !entries.length && !parts.length && (
        <p className="vars-none">{needle ? "No variables match." : "No variables."}</p>
      )}
    </div>
  );
}

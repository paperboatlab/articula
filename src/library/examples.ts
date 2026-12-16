// The examples (paperboat#72): paperboat-examples' Modelica ones for Ctrl K's Open example, read at the start ([] without
// Paperboat), again after an install and whenever Ctrl K opens. Open example opens one where it is, in a new window (paperboat example
// open); one of a package you don't have, from the indexes or a link, is offered first (paperboat#296, the kit's
// ExampleOffer: what the package adds, from its install's dry run), and Install and open installs it as every
// install does (package_install), then opens it.
import { useCallback, useEffect, useState } from "react";
import {
  EXAMPLES_TO_INSTALL_LABEL,
  exampleLine,
  installOffer,
  offeredAddons,
  type Example,
  type OfferedAddon,
  type SearchItem,
  type useToasts,
} from "@paperboatlab/ui";
import type { MessageId } from "../messages.ts";
import type { OmcClient } from "../omc/omc.ts";
import { failed, toast } from "../shell/docs.ts";
import { waitJob } from "./make.ts";

/** The offer to install the package of an example you don't have: which, and what the package adds. */
export type Offer = {
  id: string;
  name: string;
  pkg: string;
  version?: string;
  index?: string;
  adds?: OfferedAddon[];
};

export function useExamples(
  omc: OmcClient,
  /** where an example's Copy goes: the open folder; in an example's own window, the folder it came from */
  copyTo: string | undefined,
  show: ReturnType<typeof useToasts>["show"],
  fail: (e: Error, id?: MessageId) => void,
  /** Ctrl K is open: the examples are read again, as the cache may have come since the page asked (#276) */
  searching = false,
) {
  const [examples, setExamples] = useState<Example[]>([]);
  const readExamples = useCallback(
    () =>
      omc.op<Example[]>("examples").then(
        (l) => setExamples(Array.isArray(l) ? l : []),
        () => {},
      ),
    [omc],
  );
  useEffect(() => void readExamples(), [readExamples]);
  useEffect(() => void (searching && readExamples()), [searching, readExamples]);
  const [offer, setOffer] = useState<Offer | null>(null);
  const offerExample = (o: Offer) => {
    setOffer(o);
    const said = (adds: OfferedAddon[]) => setOffer((x) => (x && x.id === o.id ? { ...x, adds } : x));
    omc.op("package_plan", { package: o.pkg }).then(
      (plan) => said(offeredAddons(plan)),
      () => said([]),
    );
  };
  const openExample = (id: string) =>
    omc.op("example_open", copyTo ? { example: id, to: copyTo } : { example: id }).then(
      (r) => {
        const i = installOffer(r);
        if (i)
          offerExample({
            id,
            name: examples.find((x) => x.id === id)?.name ?? id.split("/").pop()!,
            pkg: i.package,
            version: i.version || undefined,
          });
      },
      (e) => fail(e, "articula.msg.example-not-opened"),
    );
  const installAndOpen = (o: Offer) => {
    const version = o.version ?? examples.find((x) => x.id === o.id)?.version ?? "";
    const t = show({
      ...toast("articula.msg.library-installing", { package: o.pkg, line: `for the example ${o.name}` }),
      state: "working",
    });
    omc
      .op<{ job: number }>("package_install", { package: o.pkg, version })
      .then(({ job }) =>
        waitJob(
          omc,
          job,
          (line) =>
            show({ id: t, ...toast("articula.msg.library-installing", { package: o.pkg, line }), state: "working" }),
          o.pkg,
        ),
      )
      .then(
        async () => {
          await readExamples();
          show({
            id: t,
            ...toast("articula.msg.library-installed", {
              package: o.pkg,
              version: version ? ` ${version}` : "",
              example: o.name,
            }),
          });
          await openExample(o.id);
        },
        (e) => show({ id: t, ...failed("articula.msg.library-not-installed", e, { package: o.pkg }) }),
      );
  };
  // Ctrl K's line over the keys for an example of a package you don't have: what Enter does
  const footer = (sel: SearchItem | undefined) => {
    const e =
      sel?.group === EXAMPLES_TO_INSTALL_LABEL
        ? examples.find((x) => `example:${x.id}` === sel.id && x.source === "index")
        : undefined;
    return e ? exampleLine(e) : undefined;
  };
  return { examples, offer, offerExample, closeOffer: () => setOffer(null), openExample, installAndOpen, footer };
}

// The examples (paperboat#72): paperboat-examples' Modelica ones for Ctrl K's Open example, read at the start ([] without
// Paperboat), again after an install and whenever Ctrl K opens. Open example opens one where it is, in a new window (paperboat example
// open); one of a package you don't have, from the indexes or a link, is offered first (paperboat#296, the kit's
// ExampleOffer: what the package adds, from its install's dry run), and Install and open installs it as every
// install does (package_install), then opens it.
import { useCallback, useEffect, useState } from "react";
import { kitToast, offeredVersion, useExampleOffer, type Example, type useToasts } from "@paperboatlab/ui";
import type { MessageId } from "../messages.ts";
import type { OmcClient } from "../omc/omc.ts";
import { failed, toast } from "../shell/docs.ts";
import { waitJob } from "./make.ts";

/** An example to offer with the package to install for it. */
export type Offer = Pick<Example, "id" | "name" | "package" | "version" | "index">;

/** Installs a package as every install does, to its end; without a version, the one the dry run gives. */
export async function installPackage(
  omc: Pick<OmcClient, "op">,
  pkg: string,
  version: string | undefined,
  line: (text: string) => void,
) {
  const { job } = await omc.op<{ job: number }>("package_install", {
    package: pkg,
    version: version || (offeredVersion(await omc.op("package_plan", { package: pkg })) ?? ""),
  });
  await waitJob(omc, job, line, pkg);
}

export function useExamples(
  omc: OmcClient,
  /** where an example's Copy goes: the open folder; in an example's own window, the folder it came from */
  copyTo: string | undefined,
  show: ReturnType<typeof useToasts>["show"],
  fail: (e: Error, id?: MessageId) => void,
  /** Ctrl K is open: the examples are read again, as the cache may have come since the page asked (#276) */
  searching = false,
  /** A shared hub's guest: never offered to update or reopen the host's app. */
  guest = false,
  /** Something is still running here (said before closing to update). */
  working?: () => boolean,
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
  // one of a package you don't have is offered first, then installed and opened (the kit's useExampleOffer)
  const { offer, offerExample, openExample } = useExampleOffer({
    examples,
    open: (id) => omc.op("example_open", copyTo ? { example: id, to: copyTo } : { example: id }),
    plan: (pkg) => omc.op("package_plan", { package: pkg }),
    install: async (o, line) => {
      await installPackage(omc, o.pkg, o.version, line);
      await readExamples();
    },
    show,
    said: {
      installing: (o, line) =>
        toast("articula.msg.library-installing", { package: o.pkg, line: line ?? `for the example ${o.name}` }),
      installed: (o) =>
        toast("articula.msg.library-installed", {
          package: o.pkg,
          version: o.version ? ` ${o.version}` : "",
          example: o.name,
        }),
      notInstalled: (o, e) => failed("articula.msg.library-not-installed", e, { package: o.pkg }),
    },
    failed: (e) => fail(e instanceof Error ? e : new Error(String(e)), "articula.msg.example-not-opened"),
    // one that needs a newer Articula, or Paperboat first: the kit's dialog, whose key updates and reopens where Paperboat can
    app: {
      guest,
      open: (needs) =>
        void omc
          .op("open_packages", { page: needs.paperboat ? "update" : "apps" })
          .catch((e: Error) => show(kitToast("kit.msg.launcher-not-opened", { error: e.message }))),
      ...(guest
        ? {}
        : {
            reopen: {
              app: "articula",
              plan: (needs) => omc.op("app_reopen", { action: needs.action, app: needs.app, dry: true }),
              run: (needs, example) => omc.op("app_reopen", { action: needs.action, app: needs.app, example }),
              ...(working && { working }),
            },
          }),
    },
  });
  return { examples, offer, offerExample, openExample };
}

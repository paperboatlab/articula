// The Modelica libraries, in the kit's package panel (@paperboatlab/ui/packages) that Julix
// shows Julia in and Paperboat its toolkits: OpenModelica is the runtime, the installed libraries
// the environment, the OpenModelica package index the registry. Your libraries, in every workspace (the owner,
// 2026-12-06): the server's `packages` op lists and installs them through paperboat's packages (`paperboat package
// list|add omc`, its user scope).
import { useEffect, useState } from "react";
import { PackagePanel, type RegistryItem } from "@paperboatlab/ui/packages";
import type { OmcClient } from "../omc/omc.ts";
import { PACKAGES_WHY, useGuestWhy } from "../shell/guest.ts";

type Status = { version: string; path: string; libraries: { name: string; versions: string[] }[] };
type Index = { libraries: { name: string; repo: string; versions: string[] }[] };

const message = (failure: unknown) => String((failure as Error).message ?? failure);

export function Packages({ omc }: { omc: Pick<OmcClient, "call" | "op" | "onPackages"> }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [index, setIndex] = useState<RegistryItem[]>([]);
  const [indexState, setIndexState] = useState({ loading: "", error: "", loaded: false });
  const off = !!useGuestWhy("libraries.change"); // a guest reads the list; installing and the index are the host's

  const run = async (label: string, job: () => Promise<Status>) => {
    setBusy(label);
    setError("");
    try {
      setStatus(await job());
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy("");
    }
  };

  useEffect(() => {
    void run("reading the libraries", () => omc.op<Status>("packages", { action: "status" }));
  }, [omc]);

  // A library installed, upgraded or removed anywhere (a terminal's `paperboat package add`, another window): the list
  // reads it again, quietly, without a busy mark over the panel (#277)
  useEffect(
    () =>
      omc.onPackages(() => {
        void omc.op<Status>("packages", { action: "status" }).then(setStatus, () => {});
      }),
    [omc],
  );

  // The index downloads once per open of the panel (updatePackageIndex); retry reads it again.
  useEffect(() => {
    if (indexState.loaded || off) return;
    let live = true;
    setIndexState((s) => ({ ...s, loading: "updating the package index", error: "" }));
    omc
      .op<Index>("packages", { action: "index" })
      .then((found) => {
        if (!live) return;
        setIndex(
          found.libraries.map((l) => ({
            name: l.name,
            latest: l.versions[0],
            versions: l.versions,
            repo: l.repo,
            note: l.repo.replace(/^https?:\/\/(www\.)?github\.com\//, "").replace(/\.git$/, ""),
          })),
        );
        setIndexState({ loading: "", error: "", loaded: true });
      })
      .catch((failure) => live && setIndexState({ loading: "", error: message(failure), loaded: false }));
    return () => {
      live = false;
    };
  }, [omc, indexState.loaded, off]);

  const panel = (
    <PackagePanel
      noun="library"
      busy={busy}
      error={error}
      loading={busy || undefined}
      runtime={status && { title: "openmodelica", tag: status.version.replace(/^OpenModelica\s*/, "") }}
      environment={
        status && {
          path: off ? "on the host's computer" : status.path, // the server's words are the host's own
          packages: status.libraries.map((l) => ({ name: l.name, version: l.versions.join(", ") })),
          // a guest is told of those the hub uses, Paperboat's and the ones loaded (shared.cpp), not of every one there is
          empty: off ? "None of the libraries this hub uses is installed." : "No libraries installed.",
          actions: [
            {
              label: "Reload",
              run: () => void run("reading the libraries", () => omc.op<Status>("packages", { action: "status" })),
            },
            {
              label: "Upgrade all",
              title: "Install the newest version of every installed library",
              run: () => void run("upgrading the libraries", () => omc.op<Status>("packages", { action: "upgrade" })),
            },
          ],
        }
      }
      registry={{
        from: "the OpenModelica index",
        items: index,
        itemsLabel: `${index.length} libraries`,
        loading: indexState.loading,
        error: indexState.error,
        retry: () => setIndexState((s) => ({ ...s, loaded: false })),
        pickVersion: true,
        add: (name, version) =>
          // its toast is the package change's (App's onPackages: added, in the Library now), not one of its own
          void run(`installing ${name}${version ? ` ${version}` : ""}`, () =>
            omc.op<Status>("packages", { action: "install", name, version: version ?? "" }),
          ),
      }}
    />
  );
  if (!off) return panel;
  return (
    <>
      <p className="host-only-why">{PACKAGES_WHY}</p>
      <fieldset className="host-only" disabled>
        {panel}
      </fieldset>
    </>
  );
}

// The first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4; the owner's mockup
// articula-msl-offer-p8-b4e1): asked once omc's session is up, once a window. The kit's Dialog, as its ExampleOffer:
// the question, what the package removes and adds, from where. Install and Replace are the install every install is
// (package_install, its toast; Replace with --replace, paperboat#453: if it fails, yours is put back). Not now, Keep
// mine and Esc are answered to the server, which never asks again. The Libraries panel and a model's needs line still
// offer the library after a no.
import { useEffect, useRef, useState } from "react";
import { Dialog, HelpScope, Key, type Toast } from "@paperboatlab/ui";
import { HELP, failed, toast } from "../shell/docs.ts";
import type { OmcCalls } from "../omc/omc.ts";
import { waitJob } from "./make.ts";
import { mslDialog, type MslOffer as Offer } from "./mslOffer.ts";

/** A failed Replace's error, saying yours is kept (paperboat put it back), with the server's Learn more if it had one */
const keptToo = (e: unknown) =>
  Object.assign(
    new Error(`${(e instanceof Error ? e.message : String(e)).trim()} · yours is kept`),
    e instanceof Error ? { help: (e as Error & { help?: string }).help, msg: (e as Error & { msg?: string }).msg } : {},
  );

export function MslOffer({
  omc,
  ready,
  show,
}: {
  omc: Pick<OmcCalls, "op">;
  /** omc's session is up: the server can ask paperboat */
  ready: boolean;
  show: (t: Omit<Toast, "id"> & { id?: number }) => number;
}) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!ready || asked.current) return;
    asked.current = true;
    omc.op<Offer>("packages", { action: "msl-offer" }).then(setOffer, () => {}); // can't tell: not asked
  }, [ready, omc]);
  const d = mslDialog(offer);
  if (!d || !offer) return null;
  const decline = () => {
    setOffer(null);
    void omc.op("packages", { action: "msl-answer", answer: d.decline }).catch(() => {});
  };
  const install = () => {
    setOffer(null);
    const what = `${offer.package} ${offer.version}`;
    const where = d.replace ? `in place of your Modelica ${offer.yours}` : "for every workspace";
    const t = show({ ...toast("articula.msg.msl-installing", { package: what, line: where }), state: "working" });
    omc
      .op<{ job: number }>("package_install", {
        package: offer.package,
        version: offer.version,
        ...(d.replace ? { replace: true } : {}),
      })
      .then(({ job }) =>
        waitJob(
          omc,
          job,
          (line) => show({ id: t, ...toast("articula.msg.msl-installing", { package: what, line }), state: "working" }),
          offer.package,
        ),
      )
      .then(
        () =>
          show({
            id: t,
            ...toast("articula.msg.msl-installed", {
              package: what,
              where: d.replace ? where : "the Modelica Standard Library, for every workspace",
            }),
          }),
        (e) =>
          show({
            id: t,
            ...failed("articula.msg.msl-not-installed", d.replace ? keptToo(e) : e, { package: offer.package }),
          }),
      );
  };
  return (
    <HelpScope id={HELP["msl-offer"]}>
      <Dialog
        title={d.title}
        className="msl-offer"
        onClose={decline}
        foot={d.foot}
        actions={
          <>
            <Key kind="primary" onClick={install}>
              {d.ok}
            </Key>
            <Key shortcut="Esc" onClick={decline}>
              {d.no}
            </Key>
          </>
        }
      >
        <p>{d.say.map((s, i) => (i % 2 ? <b key={i}>{s}</b> : s))}</p>
        <ul className="msl-offer-adds" aria-label="What it removes and adds">
          {d.rows.map(([what, which]) => (
            <li key={what}>
              <span>{what}</span>
              <code>{which}</code>
            </li>
          ))}
        </ul>
      </Dialog>
    </HelpScope>
  );
}

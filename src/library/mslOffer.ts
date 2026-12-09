// The first run's offer of the index's Modelica Standard Library (paperboat's QA of P8, B4; the owner's mockup
// articula-msl-offer-p8-b4e1), in words. The server's `packages` op, action msl-offer, says what to offer: "install"
// when you have none, "replace" when a Modelica of yours is in the package's way (Articula 0.3.0 added 4.1.0 loose),
// with what the package adds (its install's dry run). Install and Replace are the install every install is
// (package_install; Replace with --replace, paperboat#453: if it fails, yours is put back); Not now and Keep mine are
// kept (action msl-answer) and never asked again.

export type MslOffer = {
  offer: "" | "install" | "replace";
  package: string;
  version: string;
  adds: { what: string; name: string }[];
  yours: string;
};

export type MslDialog = {
  title: string;
  /** The question; its odd parts are bold (the versions). */
  say: string[];
  /** What it removes and adds: [what, which]. */
  rows: [string, string][];
  foot: string;
  ok: string;
  no: string;
  replace: boolean;
  decline: "not-now" | "keep-mine";
};

/** Articula 0.3.0's own: what a first model added for you, loose */
const EARLIER = "4.1.0+maint.om";
const short = (version: string) => version.split("+")[0];

export function mslDialog(o: MslOffer | null): MslDialog | null {
  if (!o || (o.offer !== "install" && o.offer !== "replace")) return null;
  const rows: [string, string][] = [
    ["Package", `${o.package} ${o.version}`.trim()],
    ...o.adds.map((a): [string, string] => [a.what, a.name]),
  ];
  // the paperboatlab index is the one that has it (the official one); the dialog says where the package comes from
  const foot = "From paperboatlab's index";
  if (o.offer === "install")
    return {
      title: "Install the Modelica Standard Library?",
      foot,
      ok: "Install",
      no: "Not now",
      replace: false,
      decline: "not-now",
      rows,
      say: [
        "Most models use the Modelica Standard Library, and you don't have it yet. Install it once, for every workspace?",
      ],
    };
  const lib = o.adds.find((a) => a.name.startsWith("Modelica "));
  const pins = short(lib ? lib.name.slice("Modelica ".length) : o.version);
  return {
    title: "Use the index's Modelica Standard Library?",
    foot,
    ok: "Replace",
    no: "Keep mine",
    replace: true,
    decline: "keep-mine",
    rows: [["Yours, removed", `Modelica ${o.yours}`], ...rows],
    say: [
      "You have Modelica ",
      short(o.yours),
      `${o.yours === EARLIER ? ", added for you by an earlier Articula" : ""}. The index's package pins `,
      pins,
      ", and it can't go in beside yours. Put it in place of yours?",
    ],
  };
}

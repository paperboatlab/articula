// What a part is, in its library's own words, in the search's line of help: asked as the row is picked, once for each.
import { useEffect, useState } from "react";
import type { OmcCalls } from "../omc/omc.ts";
import { atom, parseValue } from "@paperboatlab/ui/modelica";

const said = new Map<string, string>();

export function PartSays({ omc, cls }: { omc: OmcCalls; cls: string }) {
  const [text, setText] = useState(said.get(cls) ?? "");
  useEffect(() => {
    let live = true;
    if (!said.has(cls))
      omc.call(`getClassComment(${cls})`).then(
        (r) => {
          said.set(cls, atom(parseValue(r)));
          if (live) setText(said.get(cls)!);
        },
        () => undefined, // it says nothing then
      );
    return () => {
      live = false;
    };
  }, [omc, cls]);
  return <p className="part-says">{text}</p>;
}

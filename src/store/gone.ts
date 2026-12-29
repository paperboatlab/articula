// A shown model's file that isn't in its place any more: what was last read stays, and nothing changes it.
import { goneTitle } from "@paperboatlab/ui/files";

/** `entry`: the trash's entry that holds it, where the trash has it. */
export type Gone = { file: string; entry?: string };

/** What a change is told. */
export const goneRefused = (gone: Gone) =>
  `${goneTitle(!!gone.entry)}: ${gone.entry ? "Restore it, or " : ""}Save as… to go on`;

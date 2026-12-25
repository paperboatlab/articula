// A shown model's file that isn't in its place any more: what was last read stays, and nothing changes it.

/** `entry`: the trash's entry that holds it, where the trash has it. */
export type Gone = { file: string; entry?: string };

/** The banner's words, the same as Simplicial's. */
export const goneTitle = ({ entry }: Gone) => (entry ? "Moved to the trash" : "This file is no longer there");

/** What a change is told. */
export const goneRefused = (gone: Gone) =>
  `${goneTitle(gone)}: ${gone.entry ? "Restore it, or " : ""}Save as… to go on`;

/** The newest entry of the trash (`list`, newest first, its paths from `root`) that holds `file`. */
export const trashedAs = (list: { id: string; path: string }[], root: string, file: string): string | undefined =>
  list.find(({ path }) => {
    const at = `${root.replace(/[\\/]+$/, "")}/${path}`;
    return file === at || file.startsWith(`${at}/`);
  })?.id;

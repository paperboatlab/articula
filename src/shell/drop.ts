// A file or folder dropped on Files from outside (the kit's tree, paperboat-ui's drop.ts), written into the open folder
// or hub: POST api/add.
import { type DropWrite, sendInParts } from "@paperboatlab/ui/files";

/** The server holds a request whole in memory, so a file goes in parts of this size. */
const PART = 2 * 1024 * 1024;

export function dropWrite(root: string, headers: () => Record<string, string>): DropWrite {
  return async (path, file, job) => {
    // the tree's paths are whole ones; a drop at the top is a bare name
    const inside = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
    const url = `api/add?path=${encodeURIComponent(inside)}`;
    const answer = file
      ? await sendInParts(url, file, { ...job, headers: headers(), part: PART })
      : await fetch(`${url}&dir=1`, { method: "POST", headers: headers(), signal: job.signal });
    if (!answer.ok) {
      const said = (await answer.json().catch(() => null)) as { error?: string } | null;
      throw Object.assign(new Error(said?.error ?? answer.statusText), {
        reason: answer.status === 412 ? "taken" : "refused",
      });
    }
    return { path: `${root}/${inside}` };
  };
}

// The trash, for Files › ⋯ › Trash (n)… and its dialog: read as the folder opens and again after every step that
// changes it (`changed()`). None for a read-only folder.
import { useCallback, useEffect, useState } from "react";
import type { TrashItem } from "@paperboatlab/ui/files";

export type TrashList = { list: TrashItem[]; keep: number | null };

export function useTrash(
  read: () => Promise<TrashList>,
  folder: unknown,
  readOnly: boolean,
): { trash: TrashList | null; changed: () => void } {
  const [trash, setTrash] = useState<TrashList | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (folder && !readOnly) read().then(setTrash, () => setTrash(null));
  }, [folder, readOnly, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const changed = useCallback(() => setVersion((n) => n + 1), []);
  return { trash, changed };
}

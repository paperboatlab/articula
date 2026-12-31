// The window's settings: every app's (settings.json through the kit's schema, read and written by the server, live: a
// change anywhere shows here), its scale, and the editor's (theme, font, keys: Standard, Vim or Helix).
import { type Theme, useScale } from "@paperboatlab/ui";
import { editorFromToml, editorOf, editorPatch, type EditorSettings } from "@paperboatlab/ui/editor";
import {
  browserSettingsIO,
  type LoadedSettings,
  serverFetch,
  type SettingsIO,
  useSettings,
} from "@paperboatlab/ui/workspace";
import { useCallback, useMemo } from "react";
import { inSharedHub } from "../live/hub.ts";
import type { OmcClient } from "../omc/omc.ts";

// A shared hub's page: what a person picks (theme, size, editor) stays in their own browser, in the one place the hub's
// page and all its apps read, and the host's settings.json is neither read nor written.
let guest: SettingsIO | undefined;

/** The window's settings: a guest's own, or the host's. */
export const settingsIO = (omc: OmcClient, pageServer: string): SettingsIO =>
  inSharedHub(globalThis.location?.pathname ?? "") ? (guest ??= browserSettingsIO()) : hostSettingsIO(omc, pageServer);

/** settings.json (every app's settings, the kit's schema) through the server: `paperboat settings set` writes it,
 *  and the server pushes it ({op: "settings"}) as it changes anywhere. `pageServer`: the server that served the page,
 *  for the flush (App's PAGE_SERVER). */
const hostSettingsIO = (omc: OmcClient, pageServer: string): SettingsIO => ({
  get: () => omc.op("settings"),
  put: (patch) => omc.op("settings_write", { patch }),
  // the page going (a morph, a close): what is picked and not yet written, in a request that outlives the page (the
  // socket's ops wait in turn and go with it)
  flush: (patch) =>
    void serverFetch(
      "api/settings", // as every request of the page: relative, under whatever path it came from
      { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(patch) },
      pageServer,
    ).catch(() => {}),
  watch: (on) => omc.onSettings(on),
  // articula.toml's [editor] and [themes.*], what the user set there: moved into settings.json once
  legacy: () => omc.op<{ text: string | null }>("config").then((c) => editorFromToml(c.text)),
  legacyName: "articula.toml", // moved once, then never read again
});

/** The settings, live, with the theme and the editor's settings read from them and written back. */
export function useStudioSettings(omc: OmcClient, pageServer: string, loaded: LoadedSettings) {
  const io = useMemo(() => settingsIO(omc, pageServer), [omc, pageServer]);
  const [shared, set] = useSettings(io, loaded);
  const theme = shared.theme;
  const setTheme = useCallback((t: Theme) => set("theme", t), [set]);
  useScale(shared.scale);
  // the editor settings: settings.json's, every app's and window's
  const editor = useMemo(() => editorOf(shared), [shared]);
  const setEditor = useCallback(
    (next: EditorSettings) => {
      for (const [k, v] of Object.entries(editorPatch(next, editor))) set(k, v);
    },
    [editor, set],
  );
  return { shared, set, theme, setTheme, editor, setEditor };
}

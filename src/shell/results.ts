// Paperboat's results service (paperboat's docs/pbr/api.md) on this window's folder or hub: every .pbr the page reads or
// writes. The server passes each request on (server/src/results.cpp).
import { type PbrClient, pbrClient } from "@paperboatlab/ui/pbr";
import { serverFetch } from "@paperboatlab/ui/workspace";
import type { OmcClient } from "../omc/omc.ts";

export const resultsService = (omc: OmcClient): PbrClient =>
  pbrClient({
    base: "__paperboat/pbr",
    fetch: (url, init) => {
      const headers = new Headers(init?.headers);
      for (const [name, value] of Object.entries(omc.headers)) headers.set(name, value);
      return serverFetch(String(url), { ...init, headers });
    },
  });

// The guard every test with paperboatd or podman goes through (scripts/sandbox.sh): with nothing set it refuses or
// makes a sandbox of its own, never the user's home, daemon or podman store.
import "./ownFolders.ts";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

test("scripts/sandbox.sh: refuses outside a sandbox, -- makes one where nothing is yours", { timeout: 120_000 }, () => {
  execFileSync("scripts/sandbox-test.sh", { stdio: "inherit" }); // scripts/test.ts runs the bundle from the checkout
});

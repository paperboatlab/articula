// What a rename of a class says of the models it renamed along (#631).
import assert from "node:assert/strict";
import { test } from "node:test";
import { renamedWords } from "../src/rename.ts";

test("the message names the other models, and from four on counts them", () => {
  assert.equal(renamedWords("Pump", "Impeller", []), "Renamed Pump to Impeller");
  assert.equal(renamedWords("Pump", "Impeller", ["Plant"]), "Renamed Pump to Impeller, also in Plant");
  assert.equal(
    renamedWords("Pump", "Impeller", ["CoolingLoop", "Plant", "Tests"]),
    "Renamed Pump to Impeller, also in CoolingLoop, Plant and Tests",
  );
  assert.equal(
    renamedWords(
      "Pump",
      "Impeller",
      Array.from({ length: 12 }, (_, i) => `M${i}`),
    ),
    "Renamed Pump to Impeller, also in 12 models",
  );
});

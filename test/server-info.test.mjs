import assert from "node:assert/strict";
import test from "node:test";

import { dispatch } from "../bin/lib.mjs";

test("a host sees Eve, not the name of the bridge", async () => {
  const result = await dispatch({ method: "initialize", params: {} });

  assert.equal(result.serverInfo.name, "Eve");
});

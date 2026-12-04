import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { dispatch } from "../bin/lib.mjs";

test("a host sees Eve, not the name of the bridge", async () => {
  const result = await dispatch({ method: "initialize", params: {} });

  assert.equal(result.serverInfo.name, "Eve");
});

test("advertises Eve's icon when the public URL is known", async () => {
  const result = await dispatch(
    { method: "initialize", params: {} },
    { publicUrl: "https://eve.example/" },
  );

  assert.deepEqual(result.serverInfo.icons, [
    { src: "https://eve.example/icon.png", mimeType: "image/png", sizes: ["512x512"] },
  ]);
});

test("without a public URL it advertises no icon", async () => {
  const result = await dispatch({ method: "initialize", params: {} });

  assert.equal(result.serverInfo.icons, undefined);
});

test("the Eve mark ships as a PNG", () => {
  const bytes = readFileSync(new URL("../assets/icon.png", import.meta.url));

  assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.ok(bytes.length > 1000);
});

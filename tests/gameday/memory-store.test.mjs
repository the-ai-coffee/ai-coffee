import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStore } from "../helpers/memory-store.mjs";

test("onlyIfNew writes once", async () => {
  const s = memoryStore();
  assert.equal((await s.setJSON("k", 1, { onlyIfNew: true })).modified, true);
  assert.equal((await s.setJSON("k", 2, { onlyIfNew: true })).modified, false);
  assert.equal(await s.get("k", { type: "json" }), 1);
});

test("onlyIfMatch needs the current etag", async () => {
  const s = memoryStore();
  const { etag } = await s.setJSON("k", 1);
  assert.equal((await s.setJSON("k", 2, { onlyIfMatch: "stale" })).modified, false);
  assert.equal((await s.setJSON("k", 2, { onlyIfMatch: etag })).modified, true);
  assert.equal((await s.setJSON("k", 3, { onlyIfMatch: etag })).modified, false);
  const meta = await s.getWithMetadata("k", { type: "json" });
  assert.equal(meta.data, 2);
  assert.notEqual(meta.etag, etag);
});

test("onlyIfMatch on a missing key fails", async () => {
  assert.equal((await memoryStore().setJSON("x", 1, { onlyIfMatch: '"1"' })).modified, false);
});

test("getWithMetadata on a missing key is null", async () => {
  assert.equal(await memoryStore().getWithMetadata("nope", { type: "json" }), null);
});

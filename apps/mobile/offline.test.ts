import { test } from "node:test";
import assert from "node:assert/strict";
import { send, ready, type Draft } from "./outbox";
test("lost acknowledgement retries with stable ID and retains photos", async () => {
  const d: Draft = {
    clientId: "stable",
    order: { id: "one", number: "PO1", supplier: "A", version: 2, lines: [] },
    lines: [{ itemId: "it", received: "1", damaged: "0" }],
    photos: ["file.jpg"],
    state: "pending",
  };
  const saved: Draft[] = [];
  const save = async (v: Draft) => {
    saved.push(v);
  };
  const sent = new Set<string>();
  await send(d, save, async (v) => {
    sent.add(v.clientId);
    throw Error("offline");
  });
  assert.equal(saved.at(-1)?.state, "failed");
  await send(saved.at(-1)!, save, async (v) => {
    sent.add(v.clientId);
    assert.deepEqual(v.photos, d.photos);
  });
  assert.equal(sent.size, 1);
  assert.equal(saved.at(-1)?.state, "synced");
  await send(d, save, async () => {
    throw Object.assign(Error("Cancelled"), { status: 409 });
  });
  assert.equal(saved.at(-1)?.state, "conflict");
  assert.deepEqual(saved.at(-1)?.lines, d.lines);
  assert(ready(d));
  assert(
    !ready({ ...d, lines: [{ itemId: "it", received: "", damaged: "0" }] }),
  );
});

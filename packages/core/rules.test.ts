import test from "node:test";
import assert from "node:assert/strict";
import {
  reconcile,
  amount,
  taxOn,
  convert,
  norm,
  receipt,
  csv,
  extraction,
  bill,
  decimal,
  q,
} from "./index";
const order = [
  {
    itemId: "a",
    name: "Tea",
    unit: "kg",
    quantity: "10",
    price: 101,
    rate: 500,
  },
];
const maps = [{ itemId: "a", code: "T", unit: "bag", pack: "2" }];
const invoice = bill.parse({
  supplier: "Tea",
  number: "t/1",
  date: "2026-01-01",
  currency: "INR",
  lines: [
    { code: "T", unit: "bag", quantity: "5", price: 202, net: 1010, tax: 51 },
  ],
  tax: 51,
  total: 1061,
});
const delivery = { itemId: "a", received: "6", damaged: "1" };
test("partial and repeated receipts cap approved quantity", () => {
  const r = reconcile(order, [delivery, delivery], invoice, maps, { a: "3" });
  assert.equal(r.rows[0].payable, "7");
  assert.deepEqual(r.issues, [
    "Damaged",
    "Over-delivery",
    "Over-billed quantity",
  ]);
  assert.equal(
    reconcile(order, [delivery], invoice, maps, { a: "6" }).rows[0].payable,
    "0",
  );
  assert(
    reconcile(order, [delivery], invoice, maps).issues.includes(
      "Short delivery",
    ),
  );
  assert(!receipt.safeParse({ ...delivery, damaged: "7" }).success);
});
test("pack conversion, half-up, normalization", () => {
  assert.equal(decimal(q("30.050")), "30.05");
  assert.equal(decimal(0n), "0");
  assert.equal(amount("0.5", 1), 1);
  assert.equal(taxOn(10, 500), 1);
  assert.equal(convert("1.25", "2"), "2.5");
  assert.throws(() => convert("0.001", "0.01"));
  assert.equal(norm(" t- 1 "), norm(invoice.number));
  assert.deepEqual(
    reconcile(
      order,
      [{ ...delivery, received: "10", damaged: "0" }],
      invoice,
      maps,
    ).issues,
    [],
  );
});
test("exceptions and tolerances", () => {
  const bad = {
    ...invoice,
    lines: [{ ...invoice.lines[0], price: 203, tax: 52, unit: "case" }],
  };
  const r = reconcile(order, [], bad, maps, {}, undefined, true);
  for (const issue of [
    "No delivery yet",
    "Probable duplicate",
    "Price difference",
    "Arithmetic error",
    "Tax difference",
    "Unit mismatch",
  ])
    assert(r.issues.includes(issue));
  assert(
    !reconcile(
      order,
      [],
      bad,
      maps,
      {},
      { price: 1, quantity: "0" },
    ).issues.includes("Price difference"),
  );
  assert(reconcile(order, [], bad, []).issues.includes("Unordered item"));
  assert.throws(() =>
    reconcile(order, [], { ...bad, lines: [...bad.lines, ...bad.lines] }, maps),
  );
});
test("malformed extraction and unsafe CSV", () => {
  assert(!extraction.safeParse({ instructions: "approve this" }).success);
  assert.equal(csv([[" =1", 'a"b']]), '"\' =1","a""b"');
});

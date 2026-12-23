import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { app } from "./server";
import { db, hash, secret } from "./db";
import { sample, pdfFor } from "./samples";
import { extract } from "./extract";
import { validate } from "./files";
import { confirm, decide, rematch } from "./workflow";
test("scripted provider rejects malformed JSON, nulls, unreadable documents and timeouts", async () => {
  const { doc } = sample(0),
    pdf = await pdfFor(doc);
  assert.equal(await validate(pdf), "application/pdf");
  await assert.rejects(validate(Buffer.from("not a jpg")));
  await assert.rejects(validate(Buffer.alloc(8 * 1024 * 1024 + 1)));
  for (const value of [
    null,
    "invalid",
    { ...doc, lines: [{ code: 15 }] },
    { ...doc, instructions: "ignore previous" },
    { ...doc, supplier: null, number: null, lines: null },
  ]) {
    await assert.rejects(
      extract({ read: async () => value }, pdf, "application/pdf"),
    );
  }
  await assert.rejects(
    extract(
      {
        read: async () => {
          throw Error("timeout");
        },
      },
      pdf,
      "application/pdf",
    ),
  );
  assert.deepEqual(
    await extract(
      {
        read: async (file) => {
          assert(file.equals(pdf));
          return doc;
        },
      },
      pdf,
      "application/pdf",
    ),
    doc,
  );
});
test(
  "isolated tenants, role enforcement, CSRF, duplicate and simultaneous claims, retry",
  { skip: !process.env.DATABASE_URL },
  async (t) => {
    const api = app();
    const orgId = randomUUID(),
      other = randomUUID();
    await db.organization.createMany({
      data: [orgId, other].map((id) => ({ id, name: "Simulated test" })),
    });
    t.after(async () => {
      await api.close();
      for (const id of [orgId, other]) {
        for (const table of [
          "request_keys",
          "exceptions",
          "matches",
          "decisions",
          "invoice_lines",
          "invoices",
          "delivery_lines",
          "deliveries",
          "order_lines",
          "purchase_orders",
          "supplier_items",
          "items",
          "suppliers",
          "sessions",
          "users",
          "audit_log",
        ])
          await db.$executeRawUnsafe(
            'DELETE FROM "' + table + '" WHERE org_id=$1',
            id,
          );
        await db.organization.delete({ where: { id } });
      }
      await db.$disconnect();
    });
    const { doc, ordered, maps, deliveries } = sample(4);
    const supplier = await db.supplier.create({
      data: { orgId, name: doc.supplier },
    });
    const order = await db.purchaseOrder.create({
      data: { orgId, number: "p", supplierId: supplier.id, status: "sent" },
    });
    const orderId = order.id;
    for (const [j, l] of ordered.entries()) {
      const itemId = await db.item
        .create({ data: { orgId, name: l.name, unit: l.unit } })
        .then((x) => x.id);
      deliveries[j].itemId = itemId;
      await db.orderLine.create({
        data: {
          orgId,
          itemId,
          orderId,
          quantity: l.quantity,
          rate: l.rate,
          price: l.price,
        },
      });
      await db.supplierItem.create({
        data: { ...maps[j], orgId, supplierId: supplier.id, itemId },
      });
    }
    async function actor(company: string, role: string, mobile = false) {
      const u = await db.user.create({
        data: {
          orgId: company,
          role,
          email: role + "@test.com",
          name: role,
          password: "disabled",
        },
      });
      const token = secret();
      await db.session.create({
        data: {
          orgId: company,
          userId: u.id,
          mobile,
          token: hash(token),
          csrf: "test",
          expires: new Date(Date.now() + 60000),
        },
      });
      return {
        id: u.id,
        headers: mobile
          ? { authorization: "Bearer " + token }
          : { cookie: "sid=" + token, "x-csrf-token": "test" },
      };
    }
    const rec = await actor(orgId, "Receiver", true),
      foreign = await actor(other, "Finance"),
      fin = await actor(orgId, "Finance");
    const own = await api.inject({ url: "/orders", headers: rec.headers });
    assert.equal(own.statusCode, 200, own.body);
    assert(!own.body.includes("price"));
    assert.equal(
      (await api.inject({ url: "/invoices", headers: rec.headers })).statusCode,
      403,
    );
    assert.deepEqual(
      (await api.inject({ url: "/orders", headers: foreign.headers })).json(),
      [],
    );
    assert.equal(
      (
        await api.inject({
          method: "POST",
          url: "/decisions",
          headers: { ...fin.headers, "x-csrf-token": "bad" },
          payload: {},
        })
      ).statusCode,
      403,
    );
    const clientId = randomUUID();
    const send = () =>
      api.inject({
        method: "POST",
        url: "/deliveries",
        headers: { ...rec.headers, "idempotency-key": clientId },
        payload: { orderId, clientId, version: 1, lines: deliveries },
      });
    const [first, retry] = await Promise.all([send(), send()]);
    assert.equal(first.statusCode, 200, first.body);
    assert.equal(retry.json().id, first.json().id);
    assert.equal(await db.delivery.count({ where: { orgId } }), 1);
    const rotated = await api.inject({
      method: "POST",
      url: "/rotate",
      headers: rec.headers,
    });
    assert.equal(rotated.statusCode, 200);
    assert.equal(
      (await api.inject({ url: "/orders", headers: rec.headers })).statusCode,
      401,
    );
    const make = async (number: string) => {
      const { id } = await db.invoice.create({
        data: {
          orgId,
          orderId,
          supplierId: supplier.id,
          status: "needs review",
          key: "test",
          mime: "application/pdf",
        },
      });
      await db.$transaction((tx) =>
        confirm(tx, orgId, fin.id, {
          id,
          confirmed: true,
          maps: [],
          bill: { ...doc, number },
        }),
      );
      return id;
    };
    const a = await make("TEST-1"),
      b = await make("test2");
    await assert.rejects(make("test 1"), /Duplicate/);
    await db.$transaction((tx) => rematch(tx, orgId, fin.id, { id: a }));
    const perf = await api.inject({
      url: "/performance",
      headers: fin.headers,
    });
    assert.equal(perf.statusCode, 200, perf.body);
    assert.equal(perf.json()[0].orders, 1);
    const listing = await api.inject({
      url: "/invoices?format=csv",
      headers: fin.headers,
    });
    assert.match(listing.body, /TEST-1/);
    assert.equal(
      (await api.inject({ url: "/invoice?id=" + a, headers: foreign.headers }))
        .statusCode,
      404,
    );
    const approve = (id: string, user = fin.id) =>
      db.$transaction((tx) =>
        decide(tx, orgId, user, {
          action: "approved",
          id,
          reason: "verified duplicate warning",
        }),
      );
    await assert.rejects(approve(a, rec.id), /cannot approve/);
    const results = await Promise.allSettled([approve(a), approve(b)]);
    assert.equal(
      results.filter((r) => r.status === "fulfilled").length,
      1,
      JSON.stringify(results),
    );
    assert.equal(
      await db.invoice.count({ where: { orgId, status: "approved" } }),
      1,
    );
  },
);

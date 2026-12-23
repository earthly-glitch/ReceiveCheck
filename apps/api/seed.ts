import argon from "argon2";
import { randomUUID } from "node:crypto";
import { db, audit, json } from "./db";
import { bucket, put } from "./files";
import { sample, pdfFor } from "./samples";
import { confirm } from "./workflow";
import { decimal, q } from "@rc/core";
export async function seed() {
  if (
    process.env.DEMO !== "true" ||
    process.env.NODE_ENV === "production" ||
    (process.env.DEMO_PASSWORD?.length ?? 0) < 12
  )
    throw Error(
      "Development only. Set a local demo password of 12+ characters.",
    );
  const orgId = "demo";
  if (await db.organization.findUnique({ where: { id: orgId } })) return;
  await bucket();
  const password = await argon.hash(process.env.DEMO_PASSWORD!);
  const files = await Promise.all(
    Array.from({ length: 16 }, async (_, i) =>
      put(orgId, await pdfFor(sample(i).doc)),
    ),
  );
  await db.$transaction(
    async (tx) => {
      await tx.organization.create({
        data: { id: orgId, name: "Orchard Kitchens" },
      });
      for (const [role, name] of Object.entries({
        Admin: "Dev Patel",
        Finance: "Ananya Rao",
        Purchaser: "Meera Shah",
        Receiver: "Arun Das",
      }))
        await tx.user.create({
          data: {
            id: "sim-" + role,
            orgId,
            role,
            name,
            email: role.toLowerCase() + "@demo.local",
            password,
          },
        });
      for (let i = 0; i < files.length; i++) {
        const { doc, maps, ordered, deliveries } = sample(i);
        const supplierId = "supplier-" + (i % 8),
          orderId = "order-" + i,
          id = "invoice-" + i;
        const createdAt = new Date(
          Date.now() -
            [9, 8, 7, 6, 5, 5, 4, 3, 3, 2, 2, 1, 1, 1, 0, 0][i] * 86400000 +
            i * 1000 -
            60000,
        );
        if (i < 8) {
          await tx.supplier.create({
            data: { orgId, id: supplierId, name: doc.supplier },
          });
          await tx.item.createMany({
            data: ordered.map((l) => ({
              id: l.itemId,
              orgId,
              name: l.name,
              unit: l.unit,
            })),
          });
          await tx.supplierItem.createMany({
            data: maps.map((m) => ({ ...m, orgId, supplierId })),
          });
        }
        await tx.purchaseOrder.create({
          data: {
            orgId,
            id: orderId,
            supplierId,
            number: "PO-" + (3240 + i),
            createdAt,
            status: !deliveries.length
              ? "sent"
              : deliveries.some(
                    (d, j) =>
                      q(d.received) - q(d.damaged) < q(ordered[j].quantity),
                  )
                ? "partly received"
                : "received",
          },
        });
        await tx.orderLine.createMany({
          data: ordered.map(({ quantity, price, itemId, rate }) => ({
            orgId,
            orderId,
            itemId,
            quantity,
            price,
            rate,
          })),
        });
        if (deliveries.length) {
          const d = await tx.delivery.create({
            data: {
              orgId,
              orderId,
              clientId: randomUUID(),
              version: 1,
              userId: "sim-Receiver",
              createdAt,
            },
          });
          await tx.deliveryLine.createMany({
            data: deliveries.map((l) => ({
              ...l,
              orgId,
              deliveryId: d.id,
              accepted: decimal(q(l.received) - q(l.damaged)),
            })),
          });
        }
        await tx.invoice.create({
          data: {
            orgId,
            id,
            orderId,
            supplierId,
            ...files[i],
            status: "needs review",
            createdAt,
          },
        });
        await tx.extractionRun.create({
          data: {
            orgId,
            invoiceId: id,
            state: "needs review",
            output: json(doc),
          },
        });
        if (![2, 7, 11, 13].includes(i))
          await confirm(tx, orgId, "sim-Finance", {
            id,
            bill: doc,
            maps: [],
            confirmed: true,
          });
      }
      await audit(tx, orgId, "seed", "Created simulated records", orgId);
    },
    { timeout: 120000 },
  );
}
if (process.argv[1]?.endsWith("seed.ts")) {
  await seed();
  await db.$disconnect();
}

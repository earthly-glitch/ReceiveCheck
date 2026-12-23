import {
  bill,
  decimal,
  label,
  mapping,
  norm,
  orderLine,
  q,
  receipt,
  reconcile,
  type Bill,
  type Ordered,
} from "@rc/core";
import { z } from "zod";
import { audit, fail, json, locked, type Tx } from "./db";
import type { Invoice, PurchaseOrder } from "@prisma/client";
export const reason = z.string().trim().min(4).max(500);
const correction = { previous: label.optional(), reason: reason.optional() };
export const newOrder = z.object({
  supplierId: label,
  assigned: label.optional(),
  lines: z.array(orderLine).min(1).max(200),
  send: z.boolean(),
  ...correction,
});
export const newDelivery = z.object({
  orderId: label,
  clientId: z.uuid(),
  version: z.int().positive(),
  lines: z.array(receipt).min(1).max(200),
  photos: z.array(z.string().max(11200000)).max(3).default([]),
  ...correction,
});
export const confirmation = z.object({
  id: label,
  bill,
  maps: z.array(mapping).max(200),
  confirmed: z.literal(true),
});
export const decision = z.object({
  id: label,
  action: z.enum(["approved", "held", "disputed"]),
  reason: reason.optional(),
});
export const upload = z.object({
  orderId: label,
  file: z.string().min(1).max(11200000),
  ...correction,
});
export async function orderDetails(tx: Tx, order: PurchaseOrder, hide = false) {
  const { orgId, id } = order;
  const [lines, supplier] = await Promise.all([
    tx.orderLine.findMany({ where: { orgId, orderId: id } }),
    tx.supplier.findFirstOrThrow({ where: { orgId, id: order.supplierId } }),
  ]);
  const items = await tx.item.findMany({
    where: { orgId, id: { in: lines.map((l) => l.itemId) } },
  });
  return {
    ...order,
    supplier: supplier.name,
    lines: lines.map((l) => {
      const item = items.find((i) => i.id === l.itemId)!;
      return {
        itemId: l.itemId,
        name: item.name,
        unit: item.unit,
        quantity: l.quantity,
        ...(hide ? {} : { price: Number(l.price), rate: l.rate }),
      };
    }),
  };
}
export async function activeReceipts(tx: Tx, orgId: string, orderId: string) {
  const deliveries = await tx.delivery.findMany({ where: { orgId, orderId } });
  const replaced = new Set(deliveries.map((x) => x.previous));
  return tx.deliveryLine.findMany({
    where: {
      orgId,
      deliveryId: {
        in: deliveries.filter((x) => !replaced.has(x.id)).map((x) => x.id),
      },
    },
  });
}
export async function lockOrder(tx: Tx, orgId: string, id: string) {
  await locked(tx, orgId + "order" + id);
  return tx.purchaseOrder.findFirstOrThrow({ where: { orgId, id } });
}
export async function calculate(tx: Tx, invoice: Invoice, doc: Bill) {
  const { orgId, orderId, supplierId } = invoice;
  const order = await lockOrder(tx, orgId, orderId);
  if (["draft", "cancelled", "closed"].includes(order.status))
    fail("This order is no longer open.");
  const { supplier, lines } = await orderDetails(tx, order);
  if (doc.supplier !== supplier) fail("The supplier must match the order.");
  const approved: Record<string, string> = {};
  const prior = await tx.invoice.findMany({
    where: { orgId, orderId, status: "approved" },
    select: { id: true },
  });
  for (const l of await tx.invoiceLine.findMany({
    where: { orgId, invoiceId: { in: prior.map((i) => i.id) } },
  })) {
    if (l.itemId)
      approved[l.itemId] = decimal(q(approved[l.itemId] ?? "0") + q(l.baseQty));
  }
  const maps = await tx.supplierItem.findMany({ where: { orgId, supplierId } });
  const settings = await tx.organization.findUniqueOrThrow({
    where: { id: orgId },
  });
  const probable = await tx.invoice.findFirst({
    where: {
      orgId,
      supplierId,
      date: doc.date,
      total: doc.total,
      id: { not: invoice.id },
      normalized: { not: null },
    },
  });
  return reconcile(
    lines as Ordered[],
    await activeReceipts(tx, orgId, orderId),
    doc,
    maps,
    approved,
    { price: Number(settings.price), quantity: settings.quantity },
    !!probable,
  );
}
async function recordMatch(tx: Tx, invoice: Invoice, doc: Bill) {
  const result = await calculate(tx, invoice, doc);
  const orgId = invoice.orgId;
  const m = await tx.match.create({
    data: { orgId, invoiceId: invoice.id, result: json(result) },
  });
  await tx.exception.createMany({
    data: result.issues.map((type) => ({ orgId, matchId: m.id, type })),
  });
  return result;
}
export async function confirm(
  tx: Tx,
  orgId: string,
  userId: string,
  input: z.infer<typeof confirmation>,
) {
  const { id, bill: doc, maps } = input;
  await locked(tx, orgId + "invoice" + id);
  const invoice = await tx.invoice.findFirstOrThrow({ where: { orgId, id } });
  if (!["needs review", "failed"].includes(invoice.status))
    fail("This invoice is not awaiting review.");
  const { supplierId } = invoice;
  await locked(tx, orgId + "supplier" + supplierId);
  const normalized = norm(doc.number);
  if (await tx.invoice.findFirst({ where: { orgId, supplierId, normalized } }))
    fail("Duplicate invoice number for this supplier.");
  for (const m of maps) {
    if (!doc.lines.some((l) => l.code === m.code))
      fail("Code is missing from the invoice.");
    await tx.item.findFirstOrThrow({ where: { orgId, id: m.itemId } });
    await tx.supplierItem.create({ data: { orgId, supplierId, ...m } });
    await audit(tx, orgId, userId, "Supplier code mapped", supplierId, m);
  }
  const result = await recordMatch(tx, invoice, doc);
  const { lines, ...header } = doc;
  await tx.invoiceLine.createMany({
    data: lines.map((l, i) => ({
      ...l,
      orgId,
      invoiceId: id,
      itemId: result.rows[i].itemId,
      baseQty: result.rows[i].billed,
    })),
  });
  const status = result.issues.length ? "has exceptions" : "matched";
  await tx.invoice.update({
    where: { orgId, id },
    data: {
      status,
      normalized,
      number: header.number,
      currency: header.currency,
      date: header.date,
      tax: header.tax,
      total: header.total,
      risk: result.risk,
    },
  });
  await audit(tx, orgId, userId, "Invoice confirmed", id, {
    status,
    issues: result.issues,
  });
  return { id, status, result };
}
export async function decide(
  tx: Tx,
  orgId: string,
  userId: string,
  input: z.infer<typeof decision>,
) {
  const { id, action, reason } = input;
  await locked(tx, orgId + "invoice" + id);
  const invoice = await tx.invoice.findFirstOrThrow({ where: { orgId, id } });
  if (
    !["matched", "has exceptions", "held", "disputed"].includes(invoice.status)
  )
    fail("This invoice is not awaiting a decision.");
  if (
    action === "approved" &&
    (await tx.delivery.findFirst({
      where: { orgId, orderId: invoice.orderId, userId },
    }))
  )
    fail("You cannot approve goods you recorded.", 403);
  if (action === "approved") {
    const result = await recheck(tx, invoice);
    await tx.invoice.update({
      where: { orgId, id },
      data: { risk: result.risk },
    });
    if (result.blocked)
      fail(
        "Approval blocked. Check available quantities, units and item codes.",
      );
    if (result.issues.length && !reason)
      fail("Give a reason for overriding exceptions.");
  } else if (!reason) fail("Give a reason for this decision.");
  await tx.decision.create({
    data: { orgId, invoiceId: id, userId, action, reason },
  });
  await tx.invoice.update({ where: { id, orgId }, data: { status: action } });
  await audit(tx, orgId, userId, "Invoice " + action, id, { reason });
  return { id, status: action };
}

async function recheck(tx: Tx, invoice: Invoice) {
  const { orgId, id } = invoice;
  await locked(tx, orgId + "supplier" + invoice.supplierId);
  const supplier = await tx.supplier.findFirstOrThrow({
    where: { orgId, id: invoice.supplierId },
  });
  const lines = await tx.invoiceLine.findMany({
    where: { orgId, invoiceId: id },
  });
  const doc = bill.parse({
    ...invoice,
    supplier: supplier.name,
    tax: Number(invoice.tax),
    total: Number(invoice.total),
    lines: lines.map((l) => ({
      ...l,
      price: Number(l.price),
      net: Number(l.net),
      tax: Number(l.tax),
    })),
  });
  const result = await recordMatch(tx, invoice, doc);
  if (
    lines.some(
      (l, j) =>
        l.itemId !== (result.rows[j].itemId ?? null) ||
        l.baseQty !== result.rows[j].billed,
    )
  )
    fail("Item mapping changed. Replace and confirm the invoice again.");
  return result;
}
export async function rematch(
  tx: Tx,
  orgId: string,
  _userId: string,
  { id }: { id: string },
) {
  await locked(tx, orgId + "invoice" + id);
  const invoice = await tx.invoice.findFirstOrThrow({
    where: {
      orgId,
      id,
      status: { in: ["held", "disputed", "has exceptions", "matched"] },
    },
  });
  const result = await recheck(tx, invoice);
  const status = ["held", "disputed"].includes(invoice.status)
    ? invoice.status
    : result.issues.length
      ? "has exceptions"
      : "matched";
  await tx.invoice.update({
    where: { orgId, id },
    data: { risk: result.risk, status },
  });
  return { id, status };
}

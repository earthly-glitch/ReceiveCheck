import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import limit from "@fastify/rate-limit";
import { z } from "zod";
import argon from "argon2";
import {
  amount,
  taxOn,
  csv,
  decimal,
  label,
  money,
  quantity,
  q,
  role,
  type Role,
} from "@rc/core";
import {
  audit,
  db,
  fail,
  hash,
  json,
  locked,
  secret,
  serialize,
  type Tx,
} from "./db";
import { bucket, get, put, sign, url } from "./files";
import {
  rematch,
  activeReceipts,
  confirmation,
  confirm,
  decision,
  decide,
  lockOrder,
  newDelivery,
  newOrder,
  orderDetails,
  upload,
} from "./workflow";
import { performanceReport } from "./report";
import type { User } from "@prisma/client";
const all: Role[] = ["Admin", "Purchaser", "Receiver", "Finance"],
  office: Role[] = ["Finance", "Purchaser", "Admin"],
  finance: Role[] = ["Finance"],
  admin: Role[] = ["Admin"],
  buyers: Role[] = ["Purchaser"];
const page = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  size: z.coerce.number().int().min(1).max(200).default(100),
});
const paging = ({ page: current, size }: z.infer<typeof page>) => ({
  skip: (current - 1) * size,
  take: size,
});
const byId = z.object({ id: label });
const credentials = z.object({
  org: label,
  email: z.email().toLowerCase(),
  password: z.string().min(1).max(256),
  mobile: z.boolean().default(false),
});
const publicUser = {
  id: true,
  role: true,
  name: true,
  email: true,
  active: true,
};
const paths: Record<string, Record<string, unknown>> = {};
const secure = process.env.COOKIE_SECURE !== "false";
function describe(
  path: string,
  method: string,
  schema: z.ZodType,
  roles: Role[],
) {
  const body = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  const parameters: unknown[] =
    method === "get"
      ? Object.entries(body.properties ?? {}).map(([name, schema]) => ({
          name,
          in: "query",
          schema,
          required: body.required?.includes(name),
        }))
      : [];
  if (
    method === "post" &&
    roles.length &&
    !["/logout", "/rotate"].includes(path)
  )
    parameters.push({
      in: "header",
      name: "Idempotency-Key",
      required: true,
      schema: { type: "string" },
    });
  paths[path] ??= {};
  paths[path][method] = {
    description: roles.length
      ? "Allowed roles • " + roles.join(", ")
      : "Public",
    parameters,
    ...(method === "post"
      ? { requestBody: { content: { "application/json": { schema: body } } } }
      : {}),
    security: roles.length ? [{ cookie: [], csrf: [] }, { bearer: [] }] : [],
    responses: {
      200: { description: "Success" },
      default: {
        description: "Error",
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["code", "message", "requestId"],
              properties: {
                code: { type: "string" },
                message: { type: "string" },
                requestId: { type: "string" },
              },
            },
          },
        },
      },
    },
  };
}
async function session(req: FastifyRequest, roles: Role[]) {
  const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  const s = await db.session.findUnique({
    where: { token: hash(bearer || req.cookies.sid || "") },
  });
  if (!s || s.expires <= new Date() || s.mobile !== !!bearer)
    fail("Sign in again.", 401);
  if (
    req.method !== "GET" &&
    !s.mobile &&
    req.headers["x-csrf-token"] !== s.csrf
  )
    fail("Invalid security token.", 403);
  const user = await db.user.findFirst({
    where: { orgId: s.orgId, id: s.userId, active: true },
  });
  if (!user || !roles.includes(role.parse(user.role)))
    fail("Access denied.", 403);
  return { user, s };
}
async function issue(tx: Tx, user: User, mobile: boolean, reply: FastifyReply) {
  const token = secret(),
    csrf = secret(),
    orgId = user.orgId;
  const maxAge = mobile ? 86400 * 7 : 28800;
  await tx.session.create({
    data: {
      orgId,
      userId: user.id,
      token: hash(token),
      csrf,
      mobile,
      expires: new Date(Date.now() + maxAge * 1000),
    },
  });
  if (!mobile)
    reply.setCookie("sid", token, {
      secure,
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      maxAge,
    });
  await audit(tx, orgId, user.id, "Session issued", user.id);
  return {
    name: user.name,
    id: user.id,
    orgId,
    role: user.role,
    ...(mobile ? { token } : { csrf }),
  };
}
export function app() {
  const api = Fastify({
    bodyLimit: 35 * 1024 * 1024,
    logger: false,
    requestTimeout: 60000,
  });
  api.register(cookie);
  api.register(limit, {
    max: 300,
    timeWindow: "1 minute",
    errorResponseBuilder: () => ({
      statusCode: 429,
      message: "Too many requests.",
    }),
  });
  api.addHook("onRequest", async (_req, rep) => {
    rep
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff");
  });
  api.setReplySerializer(serialize);
  api.setErrorHandler(
    (
      err: Error & { code?: string; status?: number; statusCode?: number },
      req,
      reply,
    ) => {
      const status =
        err.status ??
        err.statusCode ??
        (err instanceof z.ZodError || err instanceof RangeError
          ? 400
          : err.code === "P2002"
            ? 409
            : err.code === "P2025"
              ? 404
              : 500);
      const message = err.status
        ? err.message
        : err instanceof z.ZodError
          ? err.issues[0].path.join(".") + " " + err.issues[0].message
          : err instanceof RangeError
            ? err.message
            : status === 409
              ? "Record already exists."
              : status === 404
                ? "Record not found."
                : status === 429
                  ? "Too many requests. Try again shortly."
                  : status < 500
                    ? "Check the request and file size."
                    : "Unable to complete the request. Try again.";
      if (status >= 500) console.error(req.id, err.name, err.code);
      reply
        .status(status)
        .send({ message, requestId: req.id, code: "RC_" + status });
    },
  );
  api.setNotFoundHandler((_req, _rep) => fail("Route not found.", 404));
  api.get("/openapi.json", async () => ({
    openapi: "3.1.0",
    info: { title: "ReceiveCheck", version: "1.0.0" },
    paths,
    components: {
      securitySchemes: {
        cookie: { type: "apiKey", in: "cookie", name: "sid" },
        csrf: { type: "apiKey", in: "header", name: "X-CSRF-Token" },
        bearer: { type: "http", scheme: "bearer" },
      },
    },
  }));
  describe("/login", "post", credentials, []);
  api.post(
    "/login",
    { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } },
    async (req, reply) => {
      if (
        req.headers["sec-fetch-site"] === "cross-site" ||
        req.headers["sec-fetch-site"] === "same-site" ||
        !req.headers["content-type"]?.startsWith("application/json")
      )
        fail("Invalid origin.", 403);
      const b = credentials.parse(req.body);
      const user = await db.user.findFirst({
        where: { orgId: b.org, email: b.email, active: true },
      });
      if (!user) await argon.hash(b.password);
      if (!user || !(await argon.verify(user.password, b.password)))
        fail("Check your company, email and password.", 401);
      if (b.mobile && user.role !== "Receiver")
        fail("Receiver account required.", 403);
      return db.$transaction((tx) => issue(tx, user, b.mobile, reply));
    },
  );
  for (const path of ["/logout", "/rotate"]) {
    describe(path, "post", z.object({}), all);
    api.post(path, async (req, reply) => {
      const { s, user } = await session(req, all);
      if (path === "/rotate" && !s.mobile)
        fail("Mobile session required.", 403);
      return db.$transaction(async (tx) => {
        await tx.session.delete({ where: { orgId: s.orgId, id: s.id } });
        await audit(tx, s.orgId, user.id, "Session revoked", user.id);
        if (path === "/rotate") return issue(tx, user, true, reply);
        reply.clearCookie("sid", { path: "/" });
        return { ok: true };
      });
    });
  }
  function read<S extends z.ZodType>(
    path: string,
    roles: Role[],
    schema: S,
    run: (
      orgId: string,
      b: z.output<S>,
      user: User,
      reply: FastifyReply,
      csrf: string,
    ) => Promise<unknown>,
  ) {
    describe(path, "get", schema, roles);
    api.get(path, async (req, rep) => {
      const { user, s } = await session(req, roles);
      return run(user.orgId, schema.parse(req.query), user, rep, s.csrf);
    });
  }
  function write<S extends z.ZodType>(
    path: string,
    roles: Role[],
    schema: S,
    run: (
      tx: Tx,
      orgId: string,
      userId: string,
      b: z.output<S>,
    ) => Promise<{ id: string }>,
  ) {
    describe(path, "post", schema, roles);
    api.post(path, async (req) => {
      const { user } = await session(req, roles);
      const orgId = user.orgId,
        userId = user.id;
      const b = schema.parse(req.body);
      const key = z
        .string()
        .min(8)
        .max(150)
        .parse(req.headers["idempotency-key"]);
      const fingerprint = hash(path + serialize(b));
      return db.$transaction(
        async (tx) => {
          await locked(tx, orgId + userId + key);
          const hit = await tx.requestKey.findFirst({
            where: { orgId, userId, key },
          });
          if (hit) {
            if (hit.fingerprint !== fingerprint)
              fail("This submission ID was already used with different data.");
            return hit.response;
          }
          const data = await run(tx, orgId, userId, b);
          await audit(
            tx,
            orgId,
            userId,
            path.slice(1).replaceAll("/", " • "),
            data.id,
          );
          await tx.requestKey.create({
            data: { orgId, userId, key, fingerprint, response: json(data) },
          });
          return data;
        },
        { timeout: 40000 },
      );
    });
  }
  read("/me", all, z.object({}), async (orgId, _b, u, _r, csrf) => ({
    org: await db.organization.findUnique({
      where: { id: orgId },
      select: { name: true },
    }),
    name: u.name,
    id: u.id,
    role: u.role,
    csrf,
    demo: process.env.DEMO === "true",
  }));
  read("/users", admin, page, async (orgId, b) =>
    db.user.findMany({
      where: { orgId },
      select: publicUser,
      ...paging(b),
      orderBy: { name: "asc" },
    }),
  );
  read("/receivers", buyers, page, async (orgId, b) =>
    db.user.findMany({
      where: { orgId, active: true, role: "Receiver" },
      select: { id: true, name: true },
      ...paging(b),
    }),
  );
  write(
    "/users",
    admin,
    z.object({
      name: label,
      email: z.email().toLowerCase(),
      role,
      password: z.string().min(12).max(256),
    }),
    async (tx, orgId, _u, b) =>
      tx.user.create({
        data: { orgId, ...b, password: await argon.hash(b.password) },
        select: publicUser,
      }),
  );
  write(
    "/users/change",
    admin,
    z.object({ id: label, role, active: z.boolean() }),
    async (tx, orgId, userId, b) => {
      if (userId === b.id) fail("You cannot change your own access.");
      await tx.session.deleteMany({ where: { orgId, userId: b.id } });
      return tx.user.update({
        where: { orgId, id: b.id },
        data: { role: b.role, active: b.active },
        select: publicUser,
      });
    },
  );
  read("/settings", office, z.object({}), async (orgId) =>
    db.organization.findUniqueOrThrow({ where: { id: orgId } }),
  );
  write(
    "/settings",
    admin,
    z.object({ price: money, quantity }),
    async (tx, id, userId, b) => {
      await audit(tx, id, userId, "Tolerances changed", id, b);
      return tx.organization.update({ where: { id }, data: b });
    },
  );
  read("/audit", admin, page, async (orgId, b) =>
    db.auditLog.findMany({
      where: { orgId },
      orderBy: { createdAt: "desc" },
      ...paging(b),
    }),
  );
  read("/suppliers", office, page, async (orgId, b) =>
    db.supplier.findMany({
      where: { orgId },
      orderBy: { name: "asc" },
      ...paging(b),
    }),
  );
  write(
    "/suppliers",
    admin,
    z.object({ name: label }),
    async (tx, orgId, _u, b) => tx.supplier.create({ data: { orgId, ...b } }),
  );
  read("/items", office, page, async (orgId, b) =>
    db.item.findMany({
      where: { orgId },
      orderBy: { name: "asc" },
      ...paging(b),
    }),
  );
  write(
    "/items",
    admin,
    z.object({ name: label, unit: label }),
    async (tx, orgId, _u, b) => tx.item.create({ data: { orgId, ...b } }),
  );
  read("/performance", office, page, async (orgId, b) =>
    performanceReport(orgId, paging(b)),
  );
  read("/orders", all, page, async (orgId, b, u) => {
    const receiver = u.role === "Receiver";
    const orders = await db.purchaseOrder.findMany({
      where: {
        orgId,
        ...(receiver
          ? {
              OR: [{ assigned: null }, { assigned: u.id }],
              status: { in: ["sent", "partly received"] },
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      ...paging(b),
    });
    const [lines, companies] = await Promise.all([
      db.orderLine.findMany({
        where: { orgId, orderId: { in: orders.map((o) => o.id) } },
      }),
      db.supplier.findMany({
        where: { orgId, id: { in: orders.map((o) => o.supplierId) } },
      }),
    ]);
    const items = await db.item.findMany({
      where: { orgId, id: { in: lines.map((l) => l.itemId) } },
    });
    const index = new Map(items.map((i) => [i.id, i]));
    return orders.map((o) => ({
      ...o,
      supplier: companies.find((s) => s.id === o.supplierId)?.name,
      lines: lines
        .filter((l) => l.orderId === o.id)
        .map((l) => ({
          itemId: l.itemId,
          name: index.get(l.itemId)?.name,
          unit: index.get(l.itemId)?.unit,
          quantity: l.quantity,
          ...(receiver ? {} : { price: l.price, rate: l.rate }),
        })),
    }));
  });
  write("/orders", buyers, newOrder, async (tx, orgId, userId, b) => {
    for (const line of b.lines) {
      const net = amount(line.quantity, line.price);
      money.parse(net + taxOn(net, line.rate));
    }
    if (b.assigned)
      await tx.user.findFirstOrThrow({
        where: { orgId, id: b.assigned, role: "Receiver", active: true },
      });
    await tx.supplier.findFirstOrThrow({ where: { orgId, id: b.supplierId } });
    if (
      (await tx.item.count({
        where: { orgId, id: { in: b.lines.map((l) => l.itemId) } },
      })) !== b.lines.length
    )
      fail("Use one row for each company item.");
    let version = 1;
    if (b.previous) {
      const old = await lockOrder(tx, orgId, b.previous);
      if (
        !b.reason ||
        !["draft", "sent"].includes(old.status) ||
        (await tx.invoice.count({ where: { orgId, orderId: old.id } }))
      )
        fail("Only unused orders can be revised with a reason.");
      version = old.version + 1;
      await tx.purchaseOrder.update({
        where: { orgId, id: old.id },
        data: { status: "cancelled" },
      });
    }
    await locked(tx, orgId + "number");
    const number =
      "PO-" + (1001 + (await tx.purchaseOrder.count({ where: { orgId } })));
    const order = await tx.purchaseOrder.create({
      data: {
        orgId,
        number,
        assigned: b.assigned,
        supplierId: b.supplierId,
        status: b.send ? "sent" : "draft",
        previous: b.previous,
        reason: b.reason,
        version,
      },
    });
    await tx.orderLine.createMany({
      data: b.lines.map((l) => ({ ...l, orgId, orderId: order.id })),
    });
    return order;
  });
  write(
    "/orders/status",
    buyers,
    z.object({ id: label, status: z.enum(["sent", "closed", "cancelled"]) }),
    async (tx, orgId, _u, b) => {
      const old = await lockOrder(tx, orgId, b.id);
      const allowed: Record<string, string[]> = {
        sent: ["draft"],
        closed: ["received", "partly received"],
        cancelled: ["draft", "sent"],
      };
      if (
        !allowed[b.status].includes(old.status) ||
        (await tx.invoice.count({
          where: {
            orgId,
            orderId: b.id,
            status: { notIn: ["approved", "superseded"] },
          },
        }))
      )
        fail("Check order status and outstanding invoices.");
      return tx.purchaseOrder.update({
        where: { orgId, id: b.id },
        data: { status: b.status, version: { increment: 1 } },
      });
    },
  );
  read("/deliveries", office, page, async (orgId, b) => {
    const deliveries = await db.delivery.findMany({
      where: { orgId },
      orderBy: { createdAt: "desc" },
      ...paging(b),
    });
    return Promise.all(
      deliveries.map(async (d) => ({
        ...d,
        lines: await db.deliveryLine.findMany({
          where: { orgId, deliveryId: d.id },
        }),
        photos: (
          await db.deliveryPhoto.findMany({
            where: { orgId, deliveryId: d.id },
          })
        ).map((p) => url(p.key)),
      })),
    );
  });
  write(
    "/deliveries",
    ["Receiver"],
    newDelivery,
    async (tx, orgId, userId, b) => {
      const order = await lockOrder(tx, orgId, b.orderId);
      if (order.assigned && order.assigned !== userId)
        fail("Order assigned to another receiver.", 403);
      const exists = await tx.delivery.findFirst({
        where: { orgId, clientId: b.clientId },
      });
      if (exists)
        fail("Submission already recorded. Check the original delivery.");
      if (
        order.version !== b.version ||
        ![
          "sent",
          "partly received",
          ...(b.previous ? ["received"] : []),
        ].includes(order.status)
      )
        fail("Order changed or cancelled. Review the saved delivery.");
      const orderId = order.id;
      const lines = await tx.orderLine.findMany({ where: { orgId, orderId } });
      if (
        !b.lines.some((l) => q(l.received) > 0n) ||
        b.lines.some((l) => !lines.some((o) => o.itemId === l.itemId))
      )
        fail("Enter received quantities for ordered items.");
      if (b.previous) {
        await tx.delivery.findFirstOrThrow({
          where: { orgId, userId, orderId, id: b.previous },
        });
        if (
          !b.reason ||
          (await tx.invoice.count({
            where: { orgId, orderId, status: "approved" },
          }))
        )
          fail("A reason and unapproved order are required.");
      }
      const d = await tx.delivery.create({
        data: {
          orgId,
          userId,
          orderId,
          version: b.version,
          clientId: b.clientId,
          reason: b.reason,
          previous: b.previous,
        },
      });
      await tx.deliveryLine.createMany({
        data: b.lines.map((l) => ({
          ...l,
          orgId,
          deliveryId: d.id,
          accepted: decimal(q(l.received) - q(l.damaged)),
        })),
      });
      for (const file of b.photos)
        await tx.deliveryPhoto.create({
          data: {
            orgId,
            deliveryId: d.id,
            ...(await put(orgId, Buffer.from(file, "base64"), true)),
          },
        });
      const active = await activeReceipts(tx, orgId, orderId);
      const full = lines.every(
        (l) =>
          active
            .filter((r) => r.itemId === l.itemId)
            .reduce((n, r) => n + q(r.accepted), 0n) >= q(l.quantity),
      );
      await tx.purchaseOrder.update({
        where: { orgId, id: orderId },
        data: { status: full ? "received" : "partly received" },
      });
      return d;
    },
  );
  read(
    "/document",
    office,
    z.object({
      key: label,
      expires: z.coerce.number().int(),
      signature: label,
    }),
    async (orgId, b, u, rep) => {
      if (
        b.expires < Date.now() ||
        !b.key.startsWith(orgId + "/") ||
        sign(b.key, b.expires) !== b.signature
      )
        fail("File link expired. Refresh the page.", 403);
      const file =
        (u.role === "Finance" &&
          (await db.invoice.findFirst({ where: { orgId, key: b.key } }))) ||
        (await db.deliveryPhoto.findFirst({ where: { orgId, key: b.key } }));
      if (!file) fail("File unavailable.", 404);
      return rep
        .type(file.mime)
        .header("Content-Disposition", "inline")
        .header(
          "Content-Security-Policy",
          "default-src 'none'; frame-ancestors 'self'",
        )
        .send(await get(b.key));
    },
  );
  write("/invoices", finance, upload, async (tx, orgId, _u, b) => {
    let version = 1;
    if (b.previous) await locked(tx, orgId + "invoice" + b.previous);
    const order = await lockOrder(tx, orgId, b.orderId);
    if (!["sent", "partly received", "received"].includes(order.status))
      fail("Select an open order.");
    if (b.previous) {
      const old = await tx.invoice.findFirstOrThrow({
        where: { orgId, id: b.previous, orderId: b.orderId },
      });
      if (
        !b.reason ||
        ["approved", "superseded", "extracting", "uploaded"].includes(
          old.status,
        )
      )
        fail("Cannot replace this invoice. Check the reason and status.");
      await tx.invoice.update({
        where: { orgId, id: old.id },
        data: { status: "superseded", normalized: null },
      });
      version = old.version + 1;
    }
    const file = await put(orgId, Buffer.from(b.file, "base64"));
    const invoice = await tx.invoice.create({
      data: {
        orgId,
        orderId: b.orderId,
        supplierId: order.supplierId,
        status: "uploaded",
        ...file,
        version,
        previous: b.previous,
        reason: b.reason,
      },
    });
    await tx.extractionRun.create({
      data: { orgId, invoiceId: invoice.id, state: "pending" },
    });
    return { id: invoice.id };
  });
  write("/retry", finance, byId, async (tx, orgId, _u, { id }) => {
    await tx.invoice.update({
      where: { orgId, id, status: "failed" },
      data: { status: "uploaded" },
    });
    await tx.extractionRun.create({
      data: { orgId, invoiceId: id, state: "pending" },
    });
    return { id };
  });
  write("/confirm", finance, confirmation, confirm);
  write("/rematch", finance, byId, rematch);
  write("/decisions", finance, decision, decide);
  read(
    "/invoices",
    finance,
    page.extend({
      history: z.enum(["yes", "no"]).default("no"),
      format: z.enum(["json", "csv"]).default("json"),
    }),
    async (orgId, b, _u, rep) => {
      const list = await db.invoice.findMany({
        where: {
          orgId,
          ...(b.history === "yes"
            ? {}
            : { status: { notIn: ["approved", "superseded"] } }),
        },
        omit: { key: true },
        orderBy: [
          { createdAt: "asc" },
          { risk: { sort: "desc", nulls: "last" } },
          { id: "asc" },
        ],
        ...paging(b),
      });
      const matches = await db.match.findMany({
        where: { orgId, invoiceId: { in: list.map((i) => i.id) } },
        orderBy: { createdAt: "desc" },
        distinct: ["invoiceId"],
      });
      const rows = list.map((i) => ({
        ...i,
        result: matches.find((m) => m.invoiceId === i.id)?.result,
      }));
      if (b.format === "csv")
        return rep
          .type("text/csv")
          .header(
            "Content-Disposition",
            'attachment; filename="receivecheck.csv"',
          )
          .send(
            csv([
              ["Invoice", "Date", "Status", "Paise", "At risk (paise)"],
              ...rows.map((i) => [i.number, i.date, i.status, i.total, i.risk]),
            ]),
          );
      return rows;
    },
  );
  read("/invoice", finance, byId, async (orgId, { id }) => {
    const i = await db.invoice.findFirstOrThrow({ where: { orgId, id } });
    const where = { orgId, invoiceId: id };
    return {
      ...i,
      url: url(i.key),
      order: await orderDetails(
        db,
        await db.purchaseOrder.findFirstOrThrow({
          where: { orgId, id: i.orderId },
        }),
      ),
      lines: await db.invoiceLine.findMany({ where }),
      run: await db.extractionRun.findFirst({
        where,
        orderBy: { createdAt: "desc" },
      }),
      maps: await db.supplierItem.findMany({
        where: { orgId, supplierId: i.supplierId },
      }),
      result: (
        await db.match.findFirst({ where, orderBy: { createdAt: "desc" } })
      )?.result,
      decisions: await db.decision.findMany({ where }),
    };
  });
  return api;
}
if (process.argv[1]?.endsWith("server.ts")) {
  await bucket();
  await app().listen({
    port: Number(process.env.PORT || 4000),
    host: "0.0.0.0",
  });
}

import { PrismaClient, Prisma } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { createHash, randomBytes } from "node:crypto";
export const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
export type Tx = Prisma.TransactionClient;
export function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}
export const hash = (input: string) =>
  createHash("sha256").update(input).digest("hex");
export const secret = () => randomBytes(32).toString("hex");
export const serialize = (v: unknown) =>
  JSON.stringify(v, (_, value) =>
    typeof value === "bigint" ? Number(value) : value,
  );
export const json = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(serialize(v));
export function audit(
  tx: Tx,
  orgId: string,
  userId: string,
  action: string,
  entity: string,
  detail: unknown = {},
) {
  return tx.auditLog.create({
    data: { orgId, userId, action, entity, detail: json(detail) },
  });
}
export const locked = (tx: Tx, key: string) =>
  tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${key},0))`;

import { q, receipt, type Receipt } from "@rc/core";
export type Order = {
  id: string;
  number: string;
  supplier: string;
  version: number;
  lines: { name: string; itemId: string; quantity: string; unit: string }[];
};
export type Draft = {
  clientId: string;
  order: Order;
  lines: Receipt[];
  photos: string[];
  state: "draft" | "pending" | "syncing" | "synced" | "failed" | "conflict";
  message?: string;
};
export function ready(d: Draft) {
  return (
    d.lines.every((l) => receipt.safeParse(l).success) &&
    d.lines.some((l) => q(l.received) > 0n)
  );
}
export async function send(
  d: Draft,
  save: (v: Draft) => Promise<void>,
  upload: (d: Draft) => Promise<void>,
) {
  if (!["pending", "failed", "syncing"].includes(d.state)) return;
  await save({ ...d, state: "syncing", message: undefined });
  try {
    await upload(d);
  } catch (e) {
    const error = e as Error & { status?: number };
    await save({
      ...d,
      state:
        error.status === 409 || error.status === 403 ? "conflict" : "failed",
      message: error.message || "Retry when connected.",
    });
    return;
  }
  await save({ ...d, state: "synced", message: undefined });
}

import { setTimeout as pause } from "node:timers/promises";
import { db, audit, json } from "./db";
import { get } from "./files";
import { extract, Responses } from "./extract";
export async function work() {
  const job = await db.$transaction(async (tx) => {
    const [next] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM extraction_runs WHERE state='pending' OR (state='running' AND lease<NOW()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!next) return;
    const run = await tx.extractionRun.update({
      where: next,
      data: {
        state: "running",
        attempts: { increment: 1 },
        lease: new Date(Date.now() + 120000),
      },
    });
    const invoice = await tx.invoice.update({
      where: { id: run.invoiceId, orgId: run.orgId },
      data: { status: "extracting" },
    });
    await audit(tx, run.orgId, "worker", "Extraction started", invoice.id);
    return { run, invoice };
  });
  if (!job) return false;
  const { run, invoice } = job;
  let output;
  try {
    if (run.attempts > 3) throw Error("Attempts exhausted");
    output = await extract(
      new Responses(),
      await get(invoice.key),
      invoice.mime,
    );
  } catch {
    output = null;
  }
  const status = output ? "needs review" : "failed";
  await db.$transaction(async (tx) => {
    const changed = await tx.extractionRun.updateMany({
      where: {
        id: run.id,
        orgId: run.orgId,
        state: "running",
        attempts: run.attempts,
      },
      data: {
        state: status,
        output: output ? json(output) : undefined,
        error: output
          ? null
          : "Could not extract this invoice. Retry or enter the fields manually.",
      },
    });
    if (!changed.count) return;
    await tx.invoice.updateMany({
      where: { orgId: run.orgId, id: invoice.id, status: "extracting" },
      data: { status },
    });
    await audit(tx, run.orgId, "worker", "Extraction " + status, invoice.id);
  });
  return true;
}
if (process.argv[1]?.endsWith("worker.ts"))
  for (;;) {
    try {
      if (!(await work())) await pause(1500);
    } catch {
      console.error("Worker unavailable. Retrying.");
      await pause(5000);
    }
  }

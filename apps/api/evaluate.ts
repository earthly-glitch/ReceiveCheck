import { mkdir, writeFile } from "node:fs/promises";
import { reconcile, type Bill } from "@rc/core";
import { sample, pdfFor } from "./samples";
import { extract, Responses } from "./extract";
const folder = "../../docs/";
await mkdir(folder + "corpus", { recursive: true });
const truth = [];
const results = {
  simulated: true,
  documents: 40,
  errorsCaught: 0,
  missed: 0,
  falseAlarms: 0,
  extraction: {
    attempted: 0,
    failures: 0,
    fieldsCorrected: 0 as number | null,
    skipped: 0,
  },
};
function diff(a: unknown, b: unknown): number {
  if (a && typeof a === "object")
    return Object.entries(a).reduce(
      (n, [k, v]) =>
        n +
        diff(
          v,
          b && typeof b === "object"
            ? (b as Record<string, unknown>)[k]
            : undefined,
        ),
      0,
    );
  return Number(a !== b);
}
for (let i = 0; i < 40; i++) {
  const data = sample(i);
  truth.push(data);
  const { doc, deliveries, expected, ordered, maps } = data;
  const pdf = await pdfFor(doc);
  await writeFile(folder + "corpus/" + doc.number + ".pdf", pdf);
  const { issues } = reconcile(ordered, deliveries, doc, maps);
  results.errorsCaught += expected.filter((s) => issues.includes(s)).length;
  results.missed += expected.filter((s) => !issues.includes(s)).length;
  results.falseAlarms += issues.filter((s) => !expected.includes(s)).length;
  const e = results.extraction;
  if (!process.env.LLM_KEY) {
    e.skipped++;
    e.fieldsCorrected = null;
    continue;
  }
  e.attempted++;
  try {
    const parsed = await extract(new Responses(), pdf, "application/pdf");
    e.fieldsCorrected! += diff(doc satisfies Bill, parsed);
  } catch {
    e.failures++;
  }
}
await writeFile(folder + "ground-truth.json", JSON.stringify(truth, null, 2));
await writeFile(folder + "results.json", JSON.stringify(results, null, 2));
console.log(results);

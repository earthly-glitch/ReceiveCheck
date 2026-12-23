import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { sample, pdfFor } from "./samples";
import { extract, type Provider } from "./extract";
import { validate } from "./files";
import { hash } from "./db";

test("scripted provider pipeline on 40 simulated PDFs reports injected field corrections and failures", async (t) => {
  const responses = new Map<string, unknown>();
  const fake: Provider = {
    async read(bytes, mime) {
      assert.equal(mime, "application/pdf");
      return responses.get(hash(bytes.toString("base64")));
    },
  };
  let failed = 0,
    corrected = 0;
  for (let n = 0; n < 40; n++) {
    const { doc } = sample(n);
    const pdf = await pdfFor(doc);
    const scripted =
      n % 10 === 0
        ? "unreadable"
        : n % 5 === 0
          ? { ...doc, number: null }
          : doc;
    responses.set(hash(pdf.toString("base64")), scripted);
    const mime = await validate(pdf);
    try {
      const output = await extract(fake, pdf, mime);
      if (output.number !== doc.number) {
        corrected++;
        output.number = doc.number;
      }
      assert.deepEqual(output, doc);
    } catch (e) {
      if (!(e instanceof Error) || e.name !== "ZodError") throw e;
      failed++;
    }
  }
  t.diagnostic(
    JSON.stringify({ simulated: true, scripted: true, failed, corrected }),
  );
  assert.equal(failed, 4);
  assert.equal(corrected, 4);
});

test("image content validation and PDF page limits", async () => {
  const input = sharp({
    create: { width: 12, height: 12, channels: 3, background: "#ffffff" },
  });
  assert.equal(await validate(await input.png().toBuffer(), true), "image/png");
  assert.equal(
    await validate(await input.jpeg().toBuffer(), true),
    "image/jpeg",
  );
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 13; i++) pdf.addPage();
  await assert.rejects(validate(Buffer.from(await pdf.save())));
  await assert.rejects(validate(await pdfFor(sample(0).doc), true));
});

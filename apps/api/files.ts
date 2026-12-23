import {
  S3Client,
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  HeadBucketCommand,
} from "@aws-sdk/client-s3";
import { createHmac, randomUUID } from "node:crypto";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { fail } from "./db";
const env = process.env;
const s3 = new S3Client({
  endpoint: env.S3_ENDPOINT,
  region: "us-east-1",
  forcePathStyle: true,
  credentials: { accessKeyId: env.S3_ACCESS!, secretAccessKey: env.S3_SECRET! },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});
const Bucket = env.S3_BUCKET!;
export async function bucket() {
  try {
    await s3.send(new HeadBucketCommand({ Bucket }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket }));
  }
}
export async function validate(bytes: Buffer, photo = false) {
  if (!bytes.length || bytes.length > 8 * 1024 * 1024)
    fail("Files must be between 1 byte and 8 MB.", 400);
  try {
    if (!photo && bytes.subarray(0, 5).toString() === "%PDF-") {
      const pdf = await PDFDocument.load(bytes, { throwOnInvalidObject: true });
      if (pdf.getPageCount() >= 1 && pdf.getPageCount() <= 12)
        return "application/pdf";
    } else {
      const img = sharp(bytes, {
        limitInputPixels: 24000000,
        failOn: "warning",
      });
      const { format, pages } = await img.metadata();
      if ((format === "jpeg" || format === "png") && (!pages || pages === 1)) {
        await img.stats();
        return "image/" + format;
      }
    }
  } catch {
    fail("Cannot read this file. Check its format and size.", 400);
  }
  fail(
    photo
      ? "Select a JPG or PNG."
      : "Select a JPG, PNG or PDF with 1–12 pages.",
    400,
  );
}
export async function put(orgId: string, bytes: Buffer, photo = false) {
  const mime = await validate(bytes, photo);
  const key = orgId + "/" + randomUUID();
  await s3.send(
    new PutObjectCommand({ Bucket, Key: key, Body: bytes, ContentType: mime }),
  );
  return { key, mime };
}
export async function get(key: string) {
  const obj = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
  return Buffer.from(await obj.Body!.transformToByteArray());
}
export function sign(key: string, expires: number) {
  if (!env.FILE_SECRET || env.FILE_SECRET.length < 32)
    fail("File signing is unavailable.", 503);
  return createHmac("sha256", env.FILE_SECRET)
    .update(key + "|" + expires)
    .digest("hex");
}
export function url(key: string) {
  const expires = Date.now() + 300000;
  return (
    "/api/document?key=" +
    encodeURIComponent(key) +
    "&expires=" +
    expires +
    "&signature=" +
    sign(key, expires)
  );
}

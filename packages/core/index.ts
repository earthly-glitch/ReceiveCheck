import { z } from "zod";
export const role = z.enum(["Admin", "Purchaser", "Receiver", "Finance"]);
export type Role = z.infer<typeof role>;
export const label = z.string().trim().min(1).max(120);
export const quantity = z
  .string()
  .regex(
    /^(0|[1-9]\d{0,8})(\.\d{1,3})?$/,
    "Enter a nonnegative quantity with up to three decimals",
  );
export function q(s: string) {
  const [a, b = ""] = quantity.parse(s).split(".");
  return BigInt(a) * 1000n + BigInt(b.padEnd(3, "0"));
}
export function decimal(n: bigint) {
  if (n < 0n) throw RangeError("Negative quantity");
  return quantity
    .parse(n / 1000n + "." + (n % 1000n).toString().padStart(3, "0"))
    .replace(/\.?0+$/, "");
}
export const positive = quantity.refine(
  (s) => quantity.safeParse(s).success && q(s) > 0n,
  "Quantity must be positive",
);
export const money = z.int().min(0).max(999999999999);
export const rate = z.int().min(0).max(10000);
export const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
export const orderLine = z.object({
  itemId: label,
  quantity: positive,
  price: money,
  rate,
});
export const receipt = z
  .object({ itemId: label, received: quantity, damaged: quantity })
  .refine(
    (l) =>
      quantity.safeParse(l.received).success &&
      quantity.safeParse(l.damaged).success &&
      q(l.received) >= q(l.damaged),
    "Damage exceeds receipt",
  );
export const billLine = z.object({
  code: label,
  unit: label,
  quantity: positive,
  price: money,
  net: money,
  tax: money,
});
export const bill = z.object({
  supplier: label,
  number: label.refine((n) => !!norm(n)),
  date: z.iso.date(),
  currency: z.literal("INR"),
  lines: z.array(billLine).min(1).max(200),
  tax: money,
  total: money,
});
export const extraction = z.strictObject({
  supplier: label.nullable(),
  number: label.nullable(),
  date: z.iso.date().nullable(),
  currency: label.nullable(),
  tax: money.nullable(),
  total: money.nullable(),
  lines: z
    .array(
      z.strictObject({
        code: label.nullable(),
        unit: label.nullable(),
        quantity: quantity.nullable(),
        price: money.nullable(),
        net: money.nullable(),
        tax: money.nullable(),
      }),
    )
    .max(200)
    .nullable(),
});
export type Extraction = z.infer<typeof extraction>;
export type Bill = z.infer<typeof bill>;
export const mapping = z.object({
  code: label,
  itemId: label,
  unit: label,
  pack: positive,
});
export type Mapping = z.infer<typeof mapping>;
export type Ordered = z.infer<typeof orderLine> & {
  name: string;
  unit: string;
};
export type Receipt = z.infer<typeof receipt>;
export type Tolerance = { price: number; quantity: string };
export const strict = { price: 0, quantity: "0" };
export const round = (a: bigint, b: bigint) =>
  money.parse(Number((a + b / 2n) / b));
export const amount = (qty: string, price: number) =>
  round(q(qty) * BigInt(price), 1000n);
export const taxOn = (net: number, bps: number) =>
  round(BigInt(net) * BigInt(bps), 10000n);
export function convert(count: string, pack: string) {
  const v = q(count) * q(pack);
  if (v % 1000n)
    throw RangeError("Pack conversion requires more than three decimal places");
  return decimal(v / 1000n);
}
export function reconcile(
  order: Ordered[],
  receipts: Receipt[],
  invoice: Bill,
  maps: Mapping[],
  approved: Record<string, string> = {},
  tolerance: Tolerance = strict,
  probable = false,
) {
  const issues: string[] = probable ? ["Probable duplicate"] : [];
  let net = 0,
    tax = 0,
    declaredTax = 0,
    declaredNet = 0,
    risk = 0,
    blocked = false;
  const used = new Set<string>();
  const rows = invoice.lines.map((line) => {
    const flags: string[] = [];
    const m = maps.find((x) => x.code === line.code);
    const o = order.find((x) => x.itemId === m?.itemId);
    const itemId = m?.itemId;
    if (itemId && used.has(itemId))
      throw RangeError("Combine repeated item lines before matching");
    if (itemId) used.add(itemId);
    const deliveries = receipts.filter((x) => x.itemId === itemId);
    const received = deliveries.reduce((a, l) => a + q(l.received), 0n);
    const damaged = deliveries.reduce((a, l) => a + q(l.damaged), 0n);
    const accepted = received - damaged;
    const ordered = q(o?.quantity ?? "0");
    const prior = q(approved[itemId ?? ""] ?? "0");
    const left = (ordered < accepted ? ordered : accepted) - prior;
    const available = left < 0n ? 0n : left;
    const count = convert(line.quantity, m?.pack ?? "1");
    const billed = q(count);
    const expected = o && m ? amount(m.pack, o.price) : 0;
    const calc = amount(line.quantity, line.price);
    const due = o ? taxOn(calc, o.rate) : line.tax;
    if (!o) {
      flags.push("Unordered item");
      blocked = true;
    } else {
      if (!deliveries.length) flags.push("No delivery yet");
      else if (ordered - accepted > q(tolerance.quantity))
        flags.push("Short delivery");
      if (damaged > 0n) flags.push("Damaged");
      if (received - ordered > q(tolerance.quantity))
        flags.push("Over-delivery");
      if (billed > available) {
        flags.push("Over-billed quantity");
        blocked = true;
      }
      if (Math.abs(expected - line.price) > tolerance.price)
        flags.push("Price difference");
      if (line.tax !== due) flags.push("Tax difference");
    }
    if (m && m.unit !== line.unit) {
      flags.push("Unit mismatch");
      blocked = true;
    }
    if (calc !== line.net) flags.push("Arithmetic error");
    net += calc;
    tax += due;
    declaredNet += line.net;
    declaredTax += line.tax;
    const fair = o
      ? amount(decimal(available < billed ? available : billed), o.price)
      : 0;
    risk += Math.max(
      0,
      line.net + line.tax - fair - (o ? taxOn(fair, o.rate) : 0),
    );
    issues.push(...flags);
    return {
      itemId,
      name: o?.name ?? line.code,
      unit: o?.unit ?? line.unit,
      ordered: decimal(ordered),
      received: decimal(received),
      damaged: decimal(damaged),
      accepted: decimal(accepted),
      approved: decimal(prior),
      payable: decimal(available),
      billed: count,
      price: line.price,
      expected,
      pack: m?.pack ?? "1",
      net: calc,
      tax: due,
      flags,
    };
  });
  if (declaredTax !== invoice.tax || tax !== invoice.tax)
    issues.push("Tax difference");
  if (
    declaredNet + invoice.tax !== invoice.total ||
    net + tax !== invoice.total
  )
    issues.push("Arithmetic error");
  const total = money.parse(net + tax);
  return {
    rows,
    issues: [...new Set(issues)],
    blocked,
    net,
    tax,
    total,
    risk: probable
      ? invoice.total
      : Math.min(
          invoice.total,
          risk + Math.max(0, invoice.total - declaredNet - declaredTax),
        ),
    tolerance,
  };
}
export type Result = ReturnType<typeof reconcile>;
export function csv(values: unknown[][]) {
  return values
    .map((row) =>
      row
        .map((cell) => {
          const raw = String(cell ?? "");
          return (
            '"' +
            (/^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" : "") +
            raw.replaceAll('"', '""') +
            '"'
          );
        })
        .join(","),
    )
    .join("\r\n");
}

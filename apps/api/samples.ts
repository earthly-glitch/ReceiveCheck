import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { amount, taxOn, type Ordered, type Bill, type Receipt } from "@rc/core";
export const suppliers = [
  "Green Valley Farms",
  "Amul Dairy",
  "Golden Grain Traders",
  "Malabar Spices",
  "Coastal Fisheries",
  "Sunrise Foods",
  "Fresh Basket",
  "Harvest Oils",
];
const groups = [
  ["Tomatoes", "Red onions", "Potatoes", "Green capsicum"],
  ["Full cream milk", "Paneer", "Butter", "Fresh curd"],
  ["Basmati rice", "Wheat flour", "Toor dal", "Chickpeas"],
  ["Turmeric powder", "Chilli powder", "Coriander seeds", "Black pepper"],
  ["King prawns", "Pomfret", "Seer fish", "Squid"],
  ["Sourdough bread", "Burger buns", "Pita bread", "Puff pastry"],
  ["Royal apples", "Bananas", "Oranges", "Pineapple"],
  ["Sunflower oil", "Mustard oil", "Coconut oil", "Groundnut oil"],
];
export function sample(i: number) {
  const group = i % 8;
  const supplier = suppliers[group];
  const ordered: Ordered[] = groups[group].map((name, j) => ({
    name,
    itemId: "sim-" + group + "-" + j,
    unit:
      group === 7 || (group === 1 && !j) ? "L" : group === 5 ? "pack" : "kg",
    quantity: String([100, 80, 50, 30][j] + Math.floor(i / 8) * 5),
    price: ([48, 38, 32, 85][j] + group * 13 + i * 2) * 100,
    rate: 500,
  }));
  const maps = ordered.map((l, j) => ({
    itemId: l.itemId,
    code:
      ["GV", "AM", "GG", "MS", "CF", "SF", "FB", "HO"][group] + "-" + (210 + j),
    pack: "1",
    unit: l.unit,
  }));
  const deliveries: Receipt[] = ordered.map((l) => ({
    itemId: l.itemId,
    received: l.quantity,
    damaged: "0",
  }));
  const expected: string[] = [];
  const lines = ordered.map((o, j) => ({
    code: maps[j].code,
    quantity: o.quantity,
    price: o.price,
    unit: o.unit,
    net: 0,
    tax: 0,
  }));
  const kind = i % 10;
  if (kind === 0) {
    deliveries[0].received = String(Number(ordered[0].quantity) - 20);
    expected.push("Short delivery", "Over-billed quantity");
  }
  if (kind === 1) {
    lines[1].price += 1200;
    expected.push("Price difference");
  }
  if (kind === 3) {
    deliveries[2].damaged = "6";
    expected.push("Short delivery", "Damaged", "Over-billed quantity");
  }
  if (kind === 5) {
    lines[2].unit = "box";
    expected.push("Unit mismatch");
  }
  if (kind === 6) {
    deliveries[1].received = "120";
    expected.push("Over-delivery");
  }
  if (kind === 7) {
    lines[3].code = "NEW-018";
    expected.push("Unordered item");
  }
  if (kind === 8) {
    deliveries.splice(0);
    expected.push("No delivery yet", "Over-billed quantity");
  }
  let net = 0,
    tax = 0;
  for (const l of lines) {
    l.net = amount(l.quantity, l.price);
    l.tax = taxOn(l.net, 500);
    net += l.net;
    tax += l.tax;
  }
  if (kind === 9) {
    tax += 200;
    expected.push("Tax difference", "Arithmetic error");
  }
  const doc: Bill = {
    supplier,
    number: "INV-" + (4821 + i * 7),
    currency: "INR",
    date: new Date(Date.UTC(2026, 2, 4 + i)).toISOString().slice(0, 10),
    lines,
    tax,
    total: net + tax,
  };
  return { simulated: true, ordered, maps, deliveries, expected, doc };
}
export async function pdfFor(doc: Bill) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([540, 640]),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const draw = (str: string, x: number, y: number, size = 11, strong = false) =>
    page.drawText(str, {
      x,
      y,
      size,
      font: strong ? bold : undefined,
      color: rgb(0.08, 0.18, 0.14),
    });
  draw(doc.supplier, 32, 588, 20, true);
  draw("SIMULATED INVOICE", 355, 588, 12, true);
  draw(doc.number, 32, 538, 14, true);
  draw(doc.date, 217, 538);
  draw(doc.currency, 470, 538);
  const row = (cells: string[], y: number) =>
    cells.forEach((s, j) => draw(s, [32, 130, 200, 264, 340, 438][j], y));
  row(["Code", "Unit", "Qty", "Price", "Net", "Tax"], 475);
  const cash = (v: number) => (v / 100).toFixed(2);
  doc.lines.forEach((l, j) =>
    row(
      [l.code, l.unit, l.quantity, cash(l.price), cash(l.net), cash(l.tax)],
      440 - j * 32,
    ),
  );
  draw("Tax    INR " + cash(doc.tax), 320, 247);
  draw("Total  INR " + cash(doc.total), 320, 210, 14, true);
  return Buffer.from(await pdf.save());
}

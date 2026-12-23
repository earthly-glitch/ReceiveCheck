import { db } from "./db";
export function performanceReport(
  orgId: string,
  { skip, take }: { skip: number; take: number },
) {
  return db.$queryRaw`
 WITH receipts AS (
 SELECT d.order_id,dl.item_id,SUM(dl.accepted::numeric) qty
 FROM deliveries d JOIN delivery_lines dl ON dl.delivery_id=d.id AND dl.org_id=d.org_id
 WHERE d.org_id=${orgId} AND NOT EXISTS(SELECT FROM deliveries r WHERE r.org_id=d.org_id AND r.previous=d.id)
 GROUP BY d.order_id,dl.item_id
 ), shortages AS (
 SELECT o.supplier_id,o.id,bool_or(COALESCE(r.qty,0)<l.quantity::numeric) short
 FROM purchase_orders o JOIN order_lines l ON o.id=l.order_id AND o.org_id=l.org_id
 LEFT JOIN receipts r ON o.id=r.order_id AND l.item_id=r.item_id
 WHERE o.org_id=${orgId} AND o.status IN ('received','partly received','closed') GROUP BY o.id
 ), differences AS (
 SELECT DISTINCT i.id FROM invoices i
 JOIN LATERAL (SELECT id FROM matches WHERE org_id=i.org_id AND invoice_id=i.id ORDER BY created_at DESC LIMIT 1) m ON true
 JOIN exceptions e ON e.match_id=m.id AND e.org_id=i.org_id AND e.type='Price difference'
 WHERE i.org_id=${orgId} AND i.status!='superseded'
 )
 SELECT s.id,s.name,(SELECT count(*)::int FROM shortages WHERE supplier_id=s.id) orders,
 COALESCE((SELECT round(100*avg(short::int),1)::text FROM shortages WHERE supplier_id=s.id),'—') short,
 count(d.id)::int differences,COALESCE(sum(i.total) FILTER(WHERE i.status='disputed'),0)::text disputed
 FROM suppliers s LEFT JOIN invoices i ON s.id=i.supplier_id AND i.org_id=s.org_id
 LEFT JOIN differences d ON i.id=d.id WHERE s.org_id=${orgId}
 GROUP BY s.id ORDER BY s.name LIMIT ${take} OFFSET ${skip}`;
}

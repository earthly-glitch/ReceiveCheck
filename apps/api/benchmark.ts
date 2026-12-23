import pg from "pg";
import { writeFile } from "node:fs/promises";
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query(
    "CREATE TEMP TABLE simulated_lines (LIKE invoice_lines INCLUDING DEFAULTS) ON COMMIT DROP",
  );
  await client.query(`INSERT INTO simulated_lines(id,org_id,invoice_id,code,unit,quantity,base_qty,price,net,tax)
 SELECT n::text,'simulated', (n%10000)::text,'OIL','L','2','2',13000,26000,1300 FROM generate_series(1,100000) n`);
  await client.query("ANALYZE simulated_lines");
  const query =
    "SELECT * FROM simulated_lines WHERE org_id='simulated' AND invoice_id='3456'";
  async function measure() {
    const plan = (
      await client.query("EXPLAIN (ANALYZE,BUFFERS) " + query)
    ).rows.map((x) => x["QUERY PLAN"]);
    const times = [];
    for (let i = 0; i < 31; i++) {
      const start = performance.now();
      const result = await client.query(query);
      if (result.rowCount !== 10) throw Error("Missing lines");
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    return { medianMs: times[15], p95Ms: times[29], plan };
  }
  const before = await measure();
  await client.query("CREATE INDEX ON simulated_lines(org_id,invoice_id)");
  const after = await measure();
  await writeFile(
    "../../docs/benchmark.json",
    JSON.stringify(
      { simulated: true, query, runs: 31, before, after },
      null,
      2,
    ),
  );
} finally {
  await client.query("ROLLBACK");
  await client.end();
}

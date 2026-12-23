import { openDatabaseSync } from "expo-sqlite";
import * as Secure from "expo-secure-store";
import * as Files from "expo-file-system/legacy";
import { send, type Draft, type Order } from "./outbox";
const base = process.env.EXPO_PUBLIC_API_URL;
const db = openDatabaseSync("receiving.db");
db.execSync(
  "PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS cache (owner TEXT PRIMARY KEY, orders TEXT); CREATE TABLE IF NOT EXISTS outbox(owner TEXT, id TEXT, data TEXT, PRIMARY KEY(owner,id))",
);
export type Account = {
  id: string;
  name: string;
  orgId: string;
  token: string;
};
export const owner = (a: Account) => JSON.stringify([base, a.orgId, a.id]);
const key = "receiver-v1";
export async function restore() {
  const value = await Secure.getItemAsync(key);
  if (value) {
    const item = JSON.parse(value);
    if (item.base === base) return item.account as Account;
  }
}
export async function api<T>(
  path: string,
  a?: Account,
  body?: unknown,
  id?: string,
): Promise<T> {
  if (!base || (!base.startsWith("https://") && !__DEV__))
    throw Error("Configure a secure API address.");
  const r = await fetch(base + "/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(a ? { Authorization: "Bearer " + a.token } : {}),
      ...(id ? { "Idempotency-Key": id } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(40000),
  });
  const json = await r.json();
  if (!r.ok) throw Object.assign(Error(json.message), { status: r.status });
  return json;
}
export async function authenticate(path: string, a?: Account, b: unknown = {}) {
  const account = await api<Account>(path, a, b);
  await Secure.setItemAsync(key, JSON.stringify({ base, account }));
  return account;
}
export async function logout(a: Account) {
  await Secure.deleteItemAsync(key);
  void api("logout", a, {}).catch(() => {});
}
export function cached(a: Account): Order[] {
  return JSON.parse(
    db.getFirstSync<{ orders: string }>(
      "SELECT orders FROM cache WHERE owner=?",
      owner(a),
    )?.orders ?? "[]",
  );
}
export async function refresh(a: Account) {
  const list: Order[] = [];
  for (let n = 1; ; n++) {
    const batch = await api<Order[]>("orders?page=" + n + "&size=100", a);
    list.push(...batch);
    if (batch.length < 100) break;
  }
  db.runSync(
    "INSERT OR REPLACE INTO cache VALUES(?,?)",
    owner(a),
    JSON.stringify(list),
  );
  return list;
}
export function records(a: Account): Draft[] {
  return db
    .getAllSync<{ data: string }>(
      "SELECT data FROM outbox WHERE owner=? ORDER BY rowid DESC",
      owner(a),
    )
    .map((x) => JSON.parse(x.data));
}
export function persist(a: Account, d: Draft) {
  db.runSync(
    "INSERT OR REPLACE INTO outbox VALUES(?,?,?)",
    owner(a),
    d.clientId,
    JSON.stringify(d),
  );
}
export async function sync(a: Account, d: Draft, update: () => void) {
  await send(
    d,
    async (v) => {
      persist(a, v);
      update();
    },
    async (v) => {
      const photos = await Promise.all(
        v.photos.map((name) =>
          Files.readAsStringAsync(Files.documentDirectory + name, {
            encoding: Files.EncodingType.Base64,
          }),
        ),
      );
      await api(
        "deliveries",
        a,
        {
          clientId: v.clientId,
          orderId: v.order.id,
          version: v.order.version,
          lines: v.lines,
          photos,
        },
        v.clientId,
      );
    },
  );
}

import type {
  Extraction,
  Mapping,
  Ordered,
  Receipt,
  Result,
  Role,
} from "@rc/core";
import {
  CircleCheck,
  TriangleAlert,
  Clock3,
  PauseCircle,
  FileSearch,
  LoaderCircle,
} from "lucide-react";
import { useState } from "react";
export type Entity = { id: string; name: string };
export type Person = Entity & { role: Role; email: string; active: boolean };
export type Me = Person & {
  org: { name: string };
  csrf: string;
  demo: boolean;
};
export type Item = Entity & { unit: string };
export type Order = {
  id: string;
  number: string;
  status: string;
  supplierId: string;
  supplier: string;
  lines: Ordered[];
  createdAt: string;
  assigned?: string;
  version: number;
};
export type Delivery = {
  id: string;
  orderId: string;
  createdAt: string;
  lines: (Receipt & { accepted: string })[];
  photos: string[];
  previous?: string;
};
export type Invoice = {
  id: string;
  orderId: string;
  number: string | null;
  status: string;
  createdAt: string;
  total: number | null;
  risk: number | null;
  date: string | null;
  result?: Result;
};
export type Detail = Invoice & {
  url: string;
  mime: string;
  order: Order;
  maps: Mapping[];
  run?: { output?: Extraction; error?: string };
  decisions: { action: string; reason?: string }[];
  version: number;
};
export type Action = (
  path: string,
  body: unknown,
  next?: string,
  notice?: string,
) => Promise<void>;
export type Model = {
  user: Me;
  orders: Order[];
  suppliers: Entity[];
  items: Item[];
  receivers: Entity[];
  deliveries: Delivery[];
  invoices: Invoice[];
  users: Person[];
  audit: {
    id: string;
    userId: string;
    action: string;
    createdAt: string;
    entity: string;
    detail: unknown;
  }[];
  performance: (Entity & {
    orders: number;
    short: string;
    differences: number;
    disputed: string;
  })[];
  settings?: { price: number; quantity: string };
  detail?: Detail;
};
export type Props = { data: Model; act: Action; busy: boolean };
export const cash = (v: number | string | null) =>
  v == null
    ? "—"
    : "₹" +
      (Number(v) / 100).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
export const date = (s: string) =>
  new Date(s).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const age = (i: Invoice) =>
  Math.max(0, Math.floor((Date.now() - Date.parse(i.createdAt)) / 86400000));
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const initials = (s: string) =>
  s
    .split(" ")
    .slice(0, 2)
    .map((w) => w[0])
    .join("");
export function Status({ value: v }: { value: string }) {
  const [kind, Icon] = (
    ["has exceptions", "failed", "cancelled", "disputed"].includes(v)
      ? ["red", TriangleAlert]
      : ["needs review", "held", "partly received"].includes(v)
        ? ["gold", v === "held" ? PauseCircle : FileSearch]
        : ["approved", "matched", "received", "sent"].includes(v)
          ? ["green", CircleCheck]
          : ["neutral", v === "extracting" ? LoaderCircle : Clock3]
  ) as constTuple;
  return (
    <span className={"badge " + kind}>
      <Icon size={14} />
      {v === "has exceptions" ? "Exceptions" : cap(v)}
    </span>
  );
}
type constTuple = [string, typeof CircleCheck];
export function Empty({
  children = "No records yet.",
}: {
  children?: React.ReactNode;
}) {
  return <div className="empty">{children}</div>;
}
export function Heading({
  title,
  children,
  sub,
}: {
  title: string;
  sub?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="heading">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}
export function Table({
  headers,
  children,
}: {
  headers: string[];
  children: React.ReactNode;
}) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export function Field({
  label,
  ...props
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label>
      {label}
      <input required {...props} />
    </label>
  );
}
export function Select({
  label,
  values,
  blank = "Select…",
  ...props
}: {
  label: string;
  values: Entity[];
  blank?: string;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label>
      {label}
      <select aria-label={label} required {...props}>
        <option value="">{blank}</option>
        {values.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export let csrf = "";
export function setCsrf(v: string) {
  csrf = v;
}
export async function request<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    "/api/" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrf,
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify(body),
        },
  );
  const json = await r.json().catch(() => null);
  if (!r.ok)
    throw Object.assign(
      Error(json?.message || "Unable to connect. Please retry."),
      { status: r.status },
    );
  return json;
}
export async function list<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  for (let n = 1; ; n++) {
    const chunk = await request<T[]>(
      path + (path.includes("?") ? "&" : "?") + "page=" + n + "&size=200",
    );
    out.push(...chunk);
    if (chunk.length < 200) return out;
  }
}
export function useFilter<T>(rows: T[]) {
  const [search, set] = useState("");
  return {
    input: (
      <input
        aria-label="Filter records"
        type="search"
        placeholder="Filter records"
        value={search}
        onChange={(e) => set(e.target.value)}
      />
    ),
    rows: rows.filter((x) =>
      JSON.stringify(x).toLowerCase().includes(search.toLowerCase()),
    ),
  };
}

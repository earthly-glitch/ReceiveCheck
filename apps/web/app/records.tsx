import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { amount, decimal, q, taxOn, role } from "@rc/core";
import {
  Heading,
  Empty,
  Status,
  Table,
  Select,
  Field,
  cash,
  date,
  cap,
  useFilter,
  type Props,
  type Order,
  type Person,
  type Delivery,
} from "./shared";
function OrderForm({ data, act, busy, old }: Props & { old?: Order }) {
  const [lines, set] = useState(old?.lines.map((_, i) => i) ?? [0]);
  return (
    <>
      <Heading
        title={old ? "Revise " + old.number : "New purchase order"}
        sub="Prices in paise. Enter tax in basis points (500 = 5%)."
      />
      <form
        className="panel pad"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void act(
            "orders",
            {
              supplierId: f.get("supplierId"),
              assigned: f.get("assigned") || undefined,
              previous: old?.id,
              reason: f.get("reason") || undefined,
              send: (e.nativeEvent as SubmitEvent).submitter?.id === "send",
              lines: lines.map((k) => ({
                itemId: f.get("item" + k),
                quantity: f.get("quantity" + k),
                price: Number(f.get("price" + k)),
                rate: Number(f.get("rate" + k)),
              })),
            },
            "order/:id",
            "Order saved.",
          );
        }}
      >
        <div className="grid">
          <Select
            label="Supplier"
            name="supplierId"
            values={data.suppliers}
            defaultValue={old?.supplierId}
          />
          <Select
            required={false}
            name="assigned"
            label="Receiver"
            blank="Any receiver"
            values={data.receivers}
            defaultValue={old?.assigned ?? ""}
          />
        </div>
        {lines.map((k) => (
          <div key={k} className="line">
            <Select
              label="Item"
              name={"item" + k}
              values={data.items.map((i) => ({
                ...i,
                name: i.name + " · " + i.unit,
              }))}
              defaultValue={old?.lines[k]?.itemId}
            />
            <Field
              name={"quantity" + k}
              label="Quantity"
              inputMode="decimal"
              defaultValue={old?.lines[k]?.quantity}
            />
            <Field
              name={"price" + k}
              type="number"
              min={0}
              label="Price (paise)"
              defaultValue={old?.lines[k]?.price}
            />
            <Field
              name={"rate" + k}
              type="number"
              min={0}
              max={10000}
              label="Tax (bps)"
              defaultValue={old?.lines[k]?.rate}
            />
            <button
              type="button"
              disabled={lines.length === 1}
              aria-label="Remove item"
              onClick={() => set(lines.filter((n) => n !== k))}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => set([...lines, Math.max(...lines) + 1])}
        >
          <Plus />
          Add item
        </button>
        {old && (
          <Field label="Reason for correction" name="reason" minLength={4} />
        )}
        <div className="actions">
          <button disabled={busy}>Save draft</button>
          <button id="send" disabled={busy} className="primary">
            Send order
          </button>
        </div>
      </form>
    </>
  );
}
function Receipts({ rows, data }: { rows: Delivery[]; data: Props["data"] }) {
  return !rows.length ? (
    <Empty>No deliveries recorded.</Empty>
  ) : (
    <Table
      headers={[
        "Order",
        "Received on",
        "Item",
        "Received",
        "Damaged",
        "Accepted",
        "Evidence",
      ]}
    >
      {rows.flatMap((d) =>
        d.lines.map((l) => {
          const o = data.orders.find((o) => o.id === d.orderId);
          return (
            <tr key={d.id + l.itemId}>
              <td>
                <a className="doc" href={"#order/" + o?.id}>
                  {o?.number}
                </a>
                {rows.some((r) => r.previous === d.id) && " (replaced)"}
              </td>
              <td>{date(d.createdAt)}</td>
              <td>{data.items.find((i) => i.id === l.itemId)?.name}</td>
              <td>{l.received}</td>
              <td>{l.damaged}</td>
              <td>{l.accepted}</td>
              <td>
                {d.photos.length
                  ? d.photos.map((url, k) => (
                      <a key={url} href={url} target="_blank" rel="noreferrer">
                        Photo {k + 1}{" "}
                      </a>
                    ))
                  : "—"}
              </td>
            </tr>
          );
        }),
      )}
    </Table>
  );
}
export function Orders(props: Props & { path: string; id?: string }) {
  const { data, act, busy, id, path } = props;
  const { rows, input } = useFilter(data.orders);
  const order = data.orders.find((o) => o.id === id);
  const buyer = data.user.role === "Purchaser";
  if (path === "new" && buyer) return <OrderForm {...props} old={order} />;
  if (path === "order") {
    if (!order) return <Empty>Order not found.</Empty>;
    const deliveries = data.deliveries.filter((d) => d.orderId === id);
    const active = deliveries.filter(
      (d) => !deliveries.some((r) => r.previous === d.id),
    );
    return (
      <>
        <Heading
          title={order.number}
          sub={
            order.supplier +
            " · " +
            date(order.createdAt) +
            " · Version " +
            order.version
          }
        >
          <Status value={order.status} />
          {buyer && ["draft", "sent"].includes(order.status) && (
            <a className="button" href={"#new/" + id}>
              Revise
            </a>
          )}
          {buyer &&
            (["draft", "sent"].includes(order.status)
              ? ["cancelled", ...(order.status === "draft" ? ["sent"] : [])]
              : ["partly received", "received"].includes(order.status)
                ? ["closed"]
                : []
            ).map((s) => (
              <button
                key={s}
                disabled={busy}
                onClick={() => {
                  if (s === "sent" || confirm("Mark this order as " + s + "?"))
                    void act("orders/status", { id, status: s });
                }}
              >
                {s === "sent"
                  ? "Send order"
                  : s === "closed"
                    ? "Close order"
                    : "Cancel order"}
              </button>
            ))}
        </Heading>
        <section className="panel">
          <Table
            headers={[
              "Item",
              "Ordered",
              "Accepted",
              "Unit price",
              "Net",
              "Tax",
            ]}
          >
            {order.lines.map((l) => {
              const accepted = active
                .flatMap((d) => d.lines)
                .filter((r) => r.itemId === l.itemId)
                .reduce((n, r) => n + q(r.accepted), 0n);
              const net = amount(l.quantity, l.price);
              return (
                <tr key={l.itemId}>
                  <td>{l.name}</td>
                  <td>
                    {l.quantity} {l.unit}
                  </td>
                  <td>
                    {decimal(accepted)} {l.unit}
                  </td>
                  <td>{cash(l.price)}</td>
                  <td>{cash(net)}</td>
                  <td>{cash(taxOn(net, l.rate))}</td>
                </tr>
              );
            })}
          </Table>
        </section>
        <h2>Deliveries</h2>
        <section className="panel">
          <Receipts rows={deliveries} data={data} />
        </section>
      </>
    );
  }
  return (
    <>
      <Heading title="Purchase orders">
        {buyer && (
          <a className="button primary" href="#new">
            <Plus />
            New order
          </a>
        )}
      </Heading>
      <section className="panel">
        <div className="tools">{input}</div>
        {!rows.length ? (
          <Empty />
        ) : (
          <Table headers={["Order", "Supplier", "Created", "Items", "Status"]}>
            {rows.map((o) => (
              <tr key={o.id}>
                <td>
                  <a className="doc" href={"#order/" + o.id}>
                    {o.number}
                  </a>
                </td>
                <td>{o.supplier}</td>
                <td>{date(o.createdAt)}</td>
                <td>{o.lines.length}</td>
                <td>
                  <Status value={o.status} />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </section>
    </>
  );
}
function UserRow({
  u,
  act,
  busy,
}: {
  u: Person;
  act: Props["act"];
  busy: boolean;
}) {
  const [r, set] = useState(u.role);
  return (
    <tr>
      <td>{u.name}</td>
      <td>{u.email}</td>
      <td>
        <select
          value={r}
          aria-label={"Role for " + u.name}
          onChange={(e) => set(role.parse(e.target.value))}
        >
          {role.options.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </td>
      <td>
        <button
          disabled={busy || r === u.role}
          onClick={() =>
            act("users/change", { id: u.id, role: r, active: u.active })
          }
        >
          Save role
        </button>{" "}
        <button
          disabled={busy}
          onClick={() =>
            act("users/change", { id: u.id, role: u.role, active: !u.active })
          }
        >
          {u.active ? "Deactivate" : "Activate"}
        </button>
      </td>
    </tr>
  );
}
export function Records({ page, data, act, busy }: Props & { page: string }) {
  const admin = data.user.role === "Admin";
  const directory = page === "items" || page === "suppliers";
  const rows = page === "items" ? data.items : data.suppliers;
  const { input, rows: found } = useFilter(rows);
  const title =
    (
      { performance: "Supplier performance", audit: "Audit log" } as Record<
        string,
        string
      >
    )[page] ?? cap(page);
  if (
    ![
      "items",
      "suppliers",
      "performance",
      "deliveries",
      ...(admin ? ["users", "audit", "settings"] : []),
    ].includes(page)
  )
    return <Empty>This view is unavailable for your account.</Empty>;
  return (
    <>
      <Heading title={title} />
      {admin && (directory || ["users", "settings"].includes(page)) && (
        <form
          className="panel pad"
          onSubmit={(e) => {
            e.preventDefault();
            const b = Object.fromEntries(new FormData(e.currentTarget));
            void act(
              page,
              page === "settings" ? { ...b, price: Number(b.price) } : b,
            );
          }}
        >
          <div className="grid">
            {page === "settings" ? (
              <>
                <Field
                  name="price"
                  type="number"
                  min={0}
                  label="Price tolerance (paise per pack)"
                  defaultValue={data.settings?.price}
                />
                <Field
                  name="quantity"
                  label="Delivery tolerance (base units)"
                  defaultValue={data.settings?.quantity}
                />
              </>
            ) : (
              <Field label="Name" name="name" />
            )}
            {page === "items" && <Field label="Unit" name="unit" />}
            {page === "users" && (
              <>
                <Field label="Email" type="email" name="email" />
                <Field
                  label="Initial password"
                  type="password"
                  minLength={12}
                  name="password"
                />
                <Select
                  name="role"
                  values={role.options.map((id) => ({ id, name: id }))}
                  label="Role"
                />
              </>
            )}
            <button className="primary" disabled={busy}>
              {page === "settings"
                ? "Save tolerances"
                : "Add " + page.slice(0, -1)}
            </button>
          </div>
        </form>
      )}
      {page !== "settings" && (
        <section className="panel">
          {directory && (
            <>
              <div className="tools">{input}</div>
              {!found.length ? (
                <Empty />
              ) : (
                <Table
                  headers={page === "items" ? ["Item", "Unit"] : ["Supplier"]}
                >
                  {found.map((i) => (
                    <tr key={i.id}>
                      <td>{i.name}</td>
                      {page === "items" && (
                        <td>{data.items.find((l) => l.id === i.id)?.unit}</td>
                      )}
                    </tr>
                  ))}
                </Table>
              )}
            </>
          )}
          {page === "users" && (
            <Table headers={["Name", "Email", "Role", "Access"]}>
              {data.users.map((u) => (
                <UserRow
                  key={u.id}
                  u={u}
                  act={act}
                  busy={busy || u.id === data.user.id}
                />
              ))}
            </Table>
          )}
          {page === "deliveries" && (
            <Receipts rows={data.deliveries} data={data} />
          )}
          {page === "audit" &&
            (!data.audit.length ? (
              <Empty />
            ) : (
              <Table headers={["Time", "Actor", "Action", "Record", "Detail"]}>
                {data.audit.map((e) => (
                  <tr key={e.id}>
                    <td>{new Date(e.createdAt).toLocaleString()}</td>
                    <td>
                      {data.users.find((u) => u.id === e.userId)?.name ??
                        e.userId}
                    </td>
                    <td>{e.action}</td>
                    <td>{e.entity}</td>
                    <td>{JSON.stringify(e.detail)}</td>
                  </tr>
                ))}
              </Table>
            ))}
          {page === "performance" &&
            (!data.performance.length ? (
              <Empty />
            ) : (
              <Table
                headers={[
                  "Supplier",
                  "Orders with receipts",
                  "Short-delivery rate",
                  "Invoices with price differences",
                  "Disputed value",
                ]}
              >
                {data.performance.map((s) => (
                  <tr key={s.id}>
                    <td>{s.name}</td>
                    <td>{s.orders}</td>
                    <td>
                      {s.short}
                      {s.orders ? "%" : ""}
                    </td>
                    <td>{s.differences}</td>
                    <td>{cash(s.disputed)}</td>
                  </tr>
                ))}
              </Table>
            ))}
        </section>
      )}
    </>
  );
}

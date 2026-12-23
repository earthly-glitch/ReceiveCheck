import { useState } from "react";
import { Plus, Trash2, ExternalLink, FileUp } from "lucide-react";
import {
  amount,
  bill,
  quantity,
  type Extraction,
  type Mapping,
} from "@rc/core";
import { Compare } from "./queue";
import {
  Heading,
  Field,
  Select,
  cash,
  Empty,
  Status,
  type Detail,
  type Props,
} from "./shared";
export function UploadForm({ data, act, busy }: Props) {
  const old = data.detail;
  const [file, setFile] = useState(""),
    [error, setError] = useState("");
  return (
    <>
      <Heading
        title={old ? "Replace invoice" : "Upload invoice"}
        sub="Choose a PDF (up to 12 pages), JPG or PNG. Maximum 8 MB."
      />
      <form
        className="panel pad"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void act(
            "invoices",
            {
              orderId: old?.orderId ?? form.get("orderId"),
              file,
              previous: old?.id,
              reason: form.get("reason") || undefined,
            },
            "invoice/:id",
            "Invoice uploaded.",
          );
        }}
      >
        {old ? (
          <Field label="Reason for replacement" name="reason" minLength={4} />
        ) : (
          <Select
            label="Purchase order"
            name="orderId"
            values={data.orders
              .filter((o) =>
                ["sent", "partly received", "received"].includes(o.status),
              )
              .map((o) => ({ id: o.id, name: o.number + " · " + o.supplier }))}
          />
        )}
        <Field
          type="file"
          label="Invoice document"
          accept="image/jpeg,image/png,application/pdf"
          onChange={(e) => {
            setFile("");
            setError("");
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 8388608)
              return setError("Choose a document under 8 MB.");
            const reader = new FileReader();
            reader.onload = () => setFile(String(reader.result).split(",")[1]);
            reader.onerror = () => setError("Cannot read this file.");
            reader.readAsDataURL(f);
          }}
        />
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
        <button disabled={!file || busy} className="primary">
          <FileUp />
          {busy ? "Uploading…" : "Upload invoice"}
        </button>
      </form>
    </>
  );
}
type Line = NonNullable<Extraction["lines"]>[number];
const blank: Line = {
  code: null,
  quantity: null,
  price: null,
  unit: null,
  net: null,
  tax: null,
};
function Review({ data, act, busy, i }: { i: Detail } & Props) {
  const output = i.run?.output;
  const [lines, setLines] = useState<Line[]>(
    output?.lines?.length ? output.lines : [blank],
  );
  const [maps, setMaps] = useState<Record<string, Partial<Mapping>>>({});
  const [error, setError] = useState("");
  const known = (code: string | null) => i.maps.find((m) => m.code === code);
  function incorrect(l: Line) {
    if (
      l.price === null ||
      l.net === null ||
      !quantity.safeParse(l.quantity).success
    )
      return false;
    try {
      return amount(l.quantity!, l.price) !== l.net;
    } catch {
      return true;
    }
  }
  return (
    <div className="review">
      <section className="panel source">
        {i.mime === "application/pdf" ? (
          <iframe title="Original invoice" src={i.url} />
        ) : (
          <img src={i.url} alt="Invoice document" />
        )}
      </section>
      <form
        className="panel pad"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const result = bill.safeParse({
            ...Object.fromEntries(form),
            lines,
            tax: Number(form.get("tax")),
            total: Number(form.get("total")),
          });
          if (!result.success)
            return setError(
              result.error.issues[0].path.join(".") +
                " · " +
                result.error.issues[0].message,
            );
          const selected = lines
            .filter((l) => !known(l.code) && maps[l.code!]?.itemId)
            .map((l) => ({
              code: l.code,
              itemId: maps[l.code!].itemId,
              unit: l.unit,
              pack: maps[l.code!].pack,
            }));
          void act(
            "confirm",
            { id: i.id, bill: result.data, maps: selected, confirmed: true },
            undefined,
            "Invoice matched.",
          );
        }}
      >
        <h2>Check invoice fields</h2>
        <p>
          {i.order.number} · {i.order.supplier}. Enter amounts in paise.
        </p>
        {i.run?.error && (
          <div className="alert">
            {i.run.error}
            <button
              type="button"
              disabled={busy}
              onClick={() => act("retry", { id: i.id })}
            >
              Retry
            </button>
          </div>
        )}
        <div className="grid">
          {(
            ["supplier", "number", "date", "currency", "tax", "total"] as const
          ).map((k, j) => (
            <Field
              key={k}
              name={k}
              label={
                [
                  "Supplier",
                  "Invoice number",
                  "Invoice date",
                  "Currency",
                  "Tax (paise)",
                  "Total (paise)",
                ][j]
              }
              type={j >= 4 ? "number" : j === 2 ? "date" : "text"}
              defaultValue={output?.[k] ?? ""}
            />
          ))}
        </div>
        {lines.map((l, j) => {
          const code = l.code ?? "";
          const update = (patch: Partial<Mapping>) =>
            setMaps({ ...maps, [code]: { ...maps[code], ...patch } });
          return (
            <div key={j} className="billLine">
              <div className="between">
                <b>Line {j + 1}</b>
                <button
                  className="bare"
                  type="button"
                  aria-label="Remove line"
                  disabled={lines.length === 1}
                  onClick={() => setLines(lines.filter((_, k) => k !== j))}
                >
                  <Trash2 />
                </button>
              </div>
              <div className="grid">
                {(
                  ["code", "unit", "quantity", "price", "net", "tax"] as const
                ).map((k, n) => (
                  <Field
                    key={k}
                    label={
                      [
                        "Supplier code",
                        "Unit",
                        "Quantity",
                        "Price",
                        "Net",
                        "Tax",
                      ][n]
                    }
                    type={n >= 3 ? "number" : "text"}
                    value={l[k] ?? ""}
                    onChange={(e) =>
                      setLines(
                        lines.map((entry, index) =>
                          j === index
                            ? {
                                ...entry,
                                [k]:
                                  e.target.value === ""
                                    ? null
                                    : n >= 3
                                      ? Number(e.target.value)
                                      : e.target.value,
                              }
                            : entry,
                        ),
                      )
                    }
                  />
                ))}
              </div>
              {incorrect(l) && (
                <p className="danger">
                  Quantity × price differs from the line net.
                </p>
              )}
              {code && !known(code) ? (
                <>
                  <p className="danger">
                    Unknown supplier code. Map it once or flag it as unordered.
                  </p>
                  <div className="grid">
                    <Select
                      required={false}
                      label="Item"
                      blank="Flag unordered"
                      values={data.items}
                      value={maps[code]?.itemId ?? ""}
                      onChange={(e) => update({ itemId: e.target.value })}
                    />
                    {maps[code]?.itemId && (
                      <Field
                        label="Base units per pack"
                        value={maps[code]?.pack ?? ""}
                        onChange={(e) => update({ pack: e.target.value })}
                      />
                    )}
                  </div>
                </>
              ) : (
                code && (
                  <p>
                    {data.items.find((x) => x.id === known(code)?.itemId)?.name}{" "}
                    · {known(code)?.pack} per {known(code)?.unit}
                  </p>
                )
              )}
            </div>
          );
        })}
        <button type="button" onClick={() => setLines([...lines, blank])}>
          <Plus />
          Add line
        </button>
        <label className="check">
          <input type="checkbox" required />I checked these fields against the
          document.
        </label>
        {error && (
          <div role="alert" className="danger">
            {error}
          </div>
        )}
        <button className="primary" disabled={busy}>
          Confirm and match
        </button>
      </form>
    </div>
  );
}
export function InvoiceView(props: Props) {
  const { data, act, busy } = props;
  const i = data.detail;
  const [reason, set] = useState("");
  if (!i) return <Empty>Invoice unavailable.</Empty>;
  const r = i.result,
    waiting = ["uploaded", "extracting"].includes(i.status),
    final = ["approved", "superseded"].includes(i.status);
  return (
    <>
      <Heading
        title={i.number ?? "Invoice review"}
        sub={
          i.order.supplier + " · " + i.order.number + " · Version " + i.version
        }
      >
        <Status value={i.status} />
        <a className="button" href={i.url} target="_blank" rel="noreferrer">
          Document
          <ExternalLink />
        </a>
        {!waiting && !final && (
          <a className="button" href={"#upload/" + i.id}>
            Replace
          </a>
        )}
      </Heading>
      {waiting ? (
        <Empty>Reading the document. This view refreshes automatically.</Empty>
      ) : r ? (
        <>
          <section className="panel">
            <div className="pad">
              <div className="between">
                <h2>Three-way match</h2>
                {!final && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        "rematch",
                        { id: i.id },
                        undefined,
                        "Match updated with current receipts.",
                      )
                    }
                  >
                    Recheck deliveries
                  </button>
                )}
              </div>
              <p>
                Received shows accepted quantities after damage. Prices are per
                supplier pack. Tolerances are {cash(r.tolerance.price)} for
                price and {r.tolerance.quantity} units for delivery.
              </p>
            </div>
            <Compare r={r} />
            <div className="pad">
              <p className={r.issues.length ? "danger" : "ok"}>
                {r.issues.join(" · ") || "All lines agree."}
              </p>
              {r.rows.map((l, k) => (
                <p key={k}>
                  {l.name} · Received {l.received}, damaged {l.damaged},
                  previously approved {l.approved} {l.unit}. Pack size {l.pack}.
                </p>
              ))}
              <div className="summary">
                <span>
                  Net <b>{cash(r.net)}</b>
                </span>
                <span>
                  Tax <b>{cash(r.tax)}</b>
                </span>
                <span>
                  Computed <b>{cash(r.total)}</b>
                </span>
                <span>
                  Invoice <b>{cash(i.total)}</b>
                </span>
                <span>
                  At risk <b>{cash(r.risk)}</b>
                </span>
              </div>
            </div>
          </section>
          <section className="panel pad">
            <h2>Payment decision</h2>
            {i.decisions.map((d, k) => (
              <p key={k}>
                {d.action} · {d.reason}
              </p>
            ))}
            {!final && (
              <>
                {r.blocked && (
                  <p className="danger">
                    Approval blocked. Resolve quantities, item codes or units
                    first. Approval rechecks current receipts.
                  </p>
                )}
                <Field
                  label="Reason for hold, dispute or override"
                  required={false}
                  value={reason}
                  onChange={(e) => set(e.target.value)}
                />
                <div className="actions">
                  {(["held", "disputed", "approved"] as const).map(
                    (action, k) => (
                      <button
                        key={action}
                        className={k === 2 ? "primary" : ""}
                        disabled={
                          busy ||
                          i.status === action ||
                          ((k !== 2 || !!r.issues.length) &&
                            reason.trim().length < 4) ||
                          (k === 2 && r.blocked)
                        }
                        onClick={() =>
                          act(
                            "decisions",
                            { id: i.id, action, reason: reason || undefined },
                            "queue",
                            "Invoice " + action + ".",
                          )
                        }
                      >
                        {["Hold", "Dispute", "Approve payment"][k]}
                      </button>
                    ),
                  )}
                </div>
              </>
            )}
          </section>
        </>
      ) : final ? (
        <Empty>Replaced by a corrected invoice.</Empty>
      ) : (
        <Review {...props} i={i} />
      )}
    </>
  );
}

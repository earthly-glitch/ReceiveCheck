import { Fragment, useState } from "react";
import {
  ArrowRight,
  ArrowDownWideNarrow,
  ChevronDown,
  ChevronUp,
  Search,
  Download,
  Upload,
  TriangleAlert,
  CheckCircle2,
  SlidersHorizontal,
  ArrowDown,
  ArrowUp,
} from "lucide-react";
import {
  age,
  Heading,
  Status,
  Empty,
  cash,
  date,
  initials,
  type Model,
  type Invoice,
} from "./shared";
import { csv, decimal, q, type Result } from "@rc/core";
export function Compare({
  r,
  compact = false,
}: {
  r: Result;
  compact?: boolean;
}) {
  return (
    <div className="scroll">
      <table className={"compare " + (compact ? "compact" : "")}>
        <thead>
          <tr>
            <th>Item</th>
            <th>Ordered</th>
            <th>Received</th>
            <th>Billed</th>
            {!compact && (
              <>
                <th>Payable qty</th>
                <th>PO price / pack</th>
                <th>Billed price</th>
                <th>Net</th>
                <th>Tax</th>
                <th>Finding</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {r.rows.map((l, i) => (
            <tr key={i}>
              <td>{l.name}</td>
              {[l.ordered, l.accepted, l.billed].map((v, j) => {
                const d = q(v) - q(j === 2 ? l.payable : l.ordered);
                const warn = (j === 1 && d !== 0n) || (j === 2 && d > 0n);
                return (
                  <td key={j} className={warn ? "diff" : ""}>
                    {warn &&
                      (d < 0n ? (
                        <ArrowDown size={13} />
                      ) : (
                        <ArrowUp size={13} />
                      ))}
                    {v} {l.unit}
                  </td>
                );
              })}
              {!compact && (
                <>
                  <td>
                    {l.payable} {l.unit}
                  </td>
                  <td>{cash(l.expected)}</td>
                  <td className={l.price !== l.expected ? "diff" : ""}>
                    {cash(l.price)}
                  </td>
                  <td>{cash(l.net)}</td>
                  <td>{cash(l.tax)}</td>
                  <td>{l.flags.join(" · ") || "Agrees"}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Expanded({ i }: { i: Invoice }) {
  const r = i.result;
  const line = r?.rows.find((x) => x.flags.length);
  const detail =
    line && q(line.billed) > q(line.payable)
      ? line.name +
        " · " +
        decimal(q(line.billed) - q(line.payable)) +
        " " +
        line.unit +
        " billed above the payable quantity."
      : line
        ? line.name + " · " + line.flags.join(", ")
        : r?.issues.join(", ");
  return (
    <div className="expanded">
      {r && <Compare compact r={r} />}
      <div className="finding">
        {r?.issues.length ? (
          <>
            <strong className="danger">
              <TriangleAlert size={16} />
              {r.issues[0]}
            </strong>
            <p>{detail}</p>
          </>
        ) : r ? (
          <strong className="ok">
            <CheckCircle2 size={16} />
            All billed lines agree
          </strong>
        ) : (
          <p>Check the source document and confirm the invoice fields.</p>
        )}
        <a className="link" href={"#invoice/" + i.id}>
          {r ? "View match" : "Review invoice"}
          <ArrowRight size={16} />
        </a>
      </div>
    </div>
  );
}
export default function Queue({
  data,
  history = false,
}: {
  data: Model;
  history?: boolean;
}) {
  const { orders, invoices, suppliers } = data;
  const [tab, setTab] = useState(""),
    [term, setTerm] = useState(""),
    [filter, setFilter] = useState(""),
    [sort, setSort] = useState("Oldest first");
  const [open, setOpen] = useState<string | null | undefined>();
  const order = (i: Invoice) => orders.find((o) => o.id === i.orderId);
  const rows = invoices
    .filter(
      (i) =>
        (!tab || tab === i.status) &&
        (!filter || order(i)?.supplierId === filter) &&
        [i.number, order(i)?.supplier, order(i)?.number]
          .join(" ")
          .toLowerCase()
          .includes(term.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "Highest risk"
        ? (b.risk ?? 0) - (a.risk ?? 0)
        : sort === "Newest first"
          ? Date.parse(b.createdAt) - Date.parse(a.createdAt)
          : age(b) - age(a) || (b.risk ?? 0) - (a.risk ?? 0),
    );
  const total = invoices.reduce((n, i) => n + (i.risk ?? 0), 0);
  function download() {
    const contents = csv([
      [
        "Invoice",
        "Supplier",
        "PO",
        "Status",
        "Total (paise)",
        "At risk (paise)",
      ],
      ...rows.map((i) => [
        i.number,
        order(i)?.supplier,
        order(i)?.number,
        i.status,
        i.total,
        i.risk,
      ]),
    ]);
    const link = document.createElement("a");
    link.download = "receivecheck.csv";
    link.href = URL.createObjectURL(
      new Blob([contents], { type: "text/csv;charset=utf-8" }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }
  const tabs = history
    ? {
        "": "All invoices",
        approved: "Approved",
        held: "Held",
        disputed: "Disputed",
      }
    : {
        "": "All open",
        "has exceptions": "Exceptions",
        "needs review": "Needs review",
        matched: "Matched",
      };
  return (
    <>
      <Heading
        title={history ? "Invoices" : "Work queue"}
        sub={
          history
            ? "All supplier invoices and their decisions."
            : invoices.length + " open invoices  ·  " + cash(total) + " at risk"
        }
      >
        <button disabled={!rows.length} onClick={download}>
          <Download />
          Export CSV
        </button>
        <a className="button primary" href="#upload">
          <Upload />
          Upload invoice
        </a>
      </Heading>
      <section className="panel queue">
        <div className="tabs">
          {Object.entries(tabs).map(([v, n]) => (
            <button
              key={v}
              aria-pressed={tab === v}
              onClick={() => {
                setTab(v);
                setOpen(undefined);
              }}
            >
              {n}
              <span>{invoices.filter((i) => !v || i.status === v).length}</span>
            </button>
          ))}
        </div>
        <div className="tools">
          <label className="search">
            <Search />
            <input
              type="search"
              aria-label="Search invoices"
              value={term}
              placeholder="Search invoice, supplier or PO"
              onChange={(e) => setTerm(e.target.value)}
            />
          </label>
          <label className="filter">
            <SlidersHorizontal />
            <select
              aria-label="Supplier"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">All suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
          <label className="filter">
            <ArrowDownWideNarrow />
            <select
              aria-label="Sort by"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
            >
              {["Oldest first", "Newest first", "Highest risk"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <ChevronDown />
          </label>
        </div>
        {!rows.length ? (
          <Empty>No invoices match this view.</Empty>
        ) : (
          <table className="ledger">
            <thead>
              <tr>
                {[
                  "Invoice",
                  "Supplier",
                  "Purchase order",
                  "Age",
                  "Total",
                  "At risk",
                  "Status",
                  "",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const o = order(i),
                  expanded =
                    (open === undefined && !history ? rows[0].id : open) ===
                    i.id;
                const name = o?.supplier ?? "Unknown";
                const toggle = () => setOpen(expanded ? null : i.id);
                return (
                  <Fragment key={i.id}>
                    <tr
                      className={"entry " + (expanded ? "selected" : "")}
                      onClick={toggle}
                    >
                      <td>
                        <button className="doc" aria-expanded={expanded}>
                          {i.number || "Review fields"}
                        </button>
                        {history && <small>{date(i.createdAt)}</small>}
                      </td>
                      <td>
                        <span
                          className={
                            "monogram m" +
                            (suppliers.findIndex(
                              (s) => s.id === o?.supplierId,
                            ) %
                              6)
                          }
                        >
                          {initials(name)}
                        </span>
                        {name}
                      </td>
                      <td>
                        <a
                          className="doc"
                          onClick={(e) => e.stopPropagation()}
                          href={"#order/" + o?.id}
                        >
                          {o?.number}
                        </a>
                      </td>
                      <td>{age(i) === 0 ? "Today" : age(i) + "d"}</td>
                      <td>{cash(i.total)}</td>
                      <td className={i.risk ? "danger" : "muted"}>
                        {i.risk ? cash(i.risk) : "—"}
                      </td>
                      <td>
                        <Status value={i.status} />
                      </td>
                      <td>{expanded ? <ChevronUp /> : <ChevronDown />}</td>
                    </tr>
                    {expanded && (
                      <tr className="ext">
                        <td colSpan={8}>
                          <Expanded i={i} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

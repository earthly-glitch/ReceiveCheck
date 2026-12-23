"use client";
import { useCallback, useEffect, useState } from "react";
import {
  Inbox,
  Files,
  ClipboardList,
  Truck,
  ChartNoAxesCombined,
  Package,
  Building2,
  Users,
  Settings,
  ScrollText,
  LogOut,
  Menu,
  X,
  Store,
  FlaskConical,
  ChevronRight,
  PanelLeft,
} from "lucide-react";
import {
  request,
  list,
  setCsrf,
  Field,
  initials,
  type Me,
  type Model,
  type Action,
  type Props,
} from "./shared";
import Queue from "./queue";
import { Orders, Records } from "./records";
import { InvoiceView, UploadForm } from "./invoice";
const nav = [
  [
    "Workspace",
    [
      ["queue", "Work queue", Inbox],
      ["invoices", "Invoices", Files],
      ["orders", "Purchase orders", ClipboardList],
      ["deliveries", "Deliveries", Truck],
    ],
  ],
  ["Reports", [["performance", "Supplier performance", ChartNoAxesCombined]]],
  [
    "Directory",
    [
      ["suppliers", "Suppliers", Building2],
      ["items", "Items", Package],
    ],
  ],
  [
    "Administration",
    [
      ["users", "Users", Users],
      ["settings", "Settings", Settings],
      ["audit", "Audit log", ScrollText],
    ],
  ],
] as const;
function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true">
        <rect width="36" height="36" rx="7" fill="#0F5C4A" />
        <path
          d="M10 26V9h16v17l-4-2-4 2-4-2z"
          fill="none"
          stroke="white"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="m13.5 16.5 3.2 3.2 6-6"
          stroke="white"
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
        />
      </svg>
      ReceiveCheck
    </div>
  );
}
function Login({
  busy,
  login,
  error,
}: {
  busy: boolean;
  login: (body: unknown) => void;
  error: string;
}) {
  return (
    <main className="login">
      <section className="panel">
        <Brand />
        <h1>Sign in</h1>
        <p>Access your company workspace.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            login(Object.fromEntries(new FormData(e.currentTarget)));
          }}
        >
          <Field label="Company ID" name="org" autoComplete="organization" />
          <Field
            type="email"
            label="Email"
            name="email"
            autoComplete="username"
          />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete="current-password"
          />
          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </section>
    </main>
  );
}
export default function Page() {
  const [user, setUser] = useState<Me | null>(),
    [data, setData] = useState<Model>(),
    [route, setRoute] = useState(""),
    [refresh, setRefresh] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [menu, setMenu] = useState(false),
    [collapsed, collapse] = useState(false);
  const [path, id] = route.split("/");
  const load = useCallback(async () => {
    try {
      const me = await request<Me>("me");
      setCsrf(me.csrf);
      setUser(me);
      setRoute(
        location.hash.slice(1) || (me.role === "Finance" ? "queue" : "orders"),
      );
    } catch (e) {
      setUser(null);
      if ((e as { status: number }).status !== 401)
        setError("Unable to connect. Try signing in again.");
    }
  }, []);
  useEffect(() => {
    void load();
    const change = () => {
      setRoute(location.hash.slice(1));
      setMenu(false);
      setError("");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [load]);
  const home = user?.role === "Finance" ? "queue" : "orders";
  const page = path || home;
  useEffect(() => {
    if (!user) return;
    let current = true;
    setData(undefined);
    const fin = user.role === "Finance",
      admin = user.role === "Admin",
      buyer = user.role === "Purchaser";
    const get = <T,>(p: string, needed = true) =>
      needed ? list<T>(p) : Promise.resolve([]);
    async function fetchData() {
      if (!user) return;
      const [
        orders,
        suppliers,
        items,
        invoices,
        deliveries,
        receivers,
        users,
        audit,
        performance,
        settings,
        detail,
      ] = await Promise.all([
        get<Model["orders"][number]>("orders"),
        get<Model["suppliers"][number]>("suppliers"),
        get<Model["items"][number]>("items"),
        get<Model["invoices"][number]>(
          "invoices" + (page === "invoices" ? "?history=yes" : ""),
          fin,
        ),
        get<Model["deliveries"][number]>(
          "deliveries",
          ["order", "deliveries"].includes(page),
        ),
        get<Model["receivers"][number]>("receivers", buyer),
        get<Model["users"][number]>("users", admin),
        get<Model["audit"][number]>("audit", admin && page === "audit"),
        get<Model["performance"][number]>(
          "performance",
          page === "performance",
        ),
        page === "settings"
          ? request<Model["settings"]>("settings")
          : undefined,
        fin && id && ["invoice", "upload"].includes(page)
          ? request<Model["detail"]>("invoice?id=" + encodeURIComponent(id))
          : undefined,
      ]);
      if (current)
        setData({
          orders,
          suppliers,
          items,
          invoices,
          deliveries,
          receivers,
          users,
          audit,
          performance,
          settings,
          detail,
          user,
        });
    }
    if (user.role !== "Receiver")
      fetchData().catch((e) => {
        if (current) {
          if (e.status === 401) setUser(null);
          setError(e.message);
        }
      });
    return () => {
      current = false;
    };
  }, [user, route, page, path, id, refresh]);
  useEffect(() => {
    if (!data) return;
    const waiting = (s: string) => s === "uploaded" || s === "extracting";
    if (
      data.detail
        ? waiting(data.detail.status)
        : ["queue", "invoices"].includes(page) &&
          data.invoices.some((i) => waiting(i.status))
    ) {
      const t = setTimeout(() => setRefresh((v) => v + 1), 4000);
      return () => clearTimeout(t);
    }
  }, [data, page]);
  const act: Action = async (p, b, next, msg) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await request<{ id: string }>(p, b);
      if (p === "login") {
        history.replaceState(null, "", "/");
        await load();
        return;
      }
      if (p === "logout") {
        setUser(null);
        setData(undefined);
        history.replaceState(null, "", "/");
        return;
      }
      setNotice(msg ?? "Changes saved.");
      if (next) location.hash = next.replace(":id", response.id);
      setRefresh((v) => v + 1);
      setTimeout(() => setNotice(""), 4500);
    } catch (e) {
      setError((e as Error).message);
      if ((e as { status: number }).status === 401) setUser(null);
      window.scrollTo(0, 0);
    } finally {
      setBusy(false);
    }
  };
  if (user === undefined)
    return (
      <main className="login" role="status">
        Loading workspace…
      </main>
    );
  if (!user)
    return <Login error={error} busy={busy} login={(b) => act("login", b)} />;
  const admin = user.role === "Admin",
    finance = user.role === "Finance";
  const active =
    page === "order" || page === "new"
      ? "orders"
      : page === "invoice" || page === "upload"
        ? "invoices"
        : page;
  const props: Props | undefined = data ? { data, act, busy } : undefined;
  return (
    <div
      className={
        "shell " + (menu ? "show " : "") + (collapsed ? "collapse" : "")
      }
    >
      <header>
        <button
          className="bare menu"
          aria-label="Toggle navigation"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X /> : <Menu />}
        </button>
        <Brand />
        <button
          className="bare fold"
          aria-label="Toggle sidebar"
          onClick={() => collapse(!collapsed)}
        >
          <PanelLeft />
        </button>
        <div className="org">
          <Store />
          {user.org.name}
        </div>
        <div className="grow" />
        {user.demo && (
          <div className="demo">
            <FlaskConical />
            Simulated data
          </div>
        )}
        <div className="profile">
          <b>{initials(user.name)}</b>
          <div>
            {user.name}
            <small>{user.role}</small>
          </div>
        </div>
        <button
          className="bare"
          aria-label="Sign out"
          title="Sign out"
          disabled={busy}
          onClick={() => act("logout", {})}
        >
          <LogOut />
        </button>
      </header>
      {user.role === "Receiver" ? (
        <main>
          <p>Use the ReceiveCheck mobile app to record deliveries.</p>
        </main>
      ) : (
        <>
          {menu && (
            <button
              className="shade"
              aria-label="Close menu"
              onClick={() => setMenu(false)}
            />
          )}
          <aside>
            {nav.map(([section, entries]) => {
              const visible = entries.filter(([k]) =>
                ["invoices", "queue"].includes(k)
                  ? finance
                  : ["users", "audit", "settings"].includes(k)
                    ? admin
                    : true,
              );
              return (
                !!visible.length && (
                  <nav key={section}>
                    <h2>{section}</h2>
                    {visible.map(([key, label, Icon]) => (
                      <a
                        key={key}
                        href={"#" + key}
                        aria-current={active === key ? "page" : undefined}
                        onClick={() => setMenu(false)}
                      >
                        <Icon />
                        {label}
                        {key === "queue" && data && (
                          <span>
                            {page === "invoices"
                              ? data.invoices.filter(
                                  (i) =>
                                    !["approved", "superseded"].includes(
                                      i.status,
                                    ),
                                ).length
                              : data.invoices.length}
                          </span>
                        )}
                      </a>
                    ))}
                  </nav>
                )
              );
            })}
          </aside>
          <main>
            <div className="content">
              {error && (
                <div className="alert" role="alert">
                  {error}
                  <button
                    onClick={() => {
                      setError("");
                      if (!data) setRefresh((v) => v + 1);
                    }}
                  >
                    {data ? "Dismiss" : "Retry"}
                  </button>
                </div>
              )}
              {notice && (
                <div className="success" role="status">
                  {notice}
                </div>
              )}
              {id && (
                <a
                  className="back"
                  href={
                    page === "order" || page === "new" ? "#orders" : "#" + home
                  }
                >
                  {page === "order" || page === "new"
                    ? "Purchase orders"
                    : "Work queue"}
                  <ChevronRight />
                  {page === "order"
                    ? "Order detail"
                    : page === "new"
                      ? "Revision"
                      : "Invoice"}
                </a>
              )}
              {props ? (
                <div key={route}>
                  {finance && ["queue", "invoices"].includes(page) ? (
                    <Queue data={props.data} history={page === "invoices"} />
                  ) : finance && page === "invoice" ? (
                    <InvoiceView {...props} />
                  ) : finance && page === "upload" ? (
                    <UploadForm {...props} />
                  ) : ["order", "orders", "new"].includes(page) ? (
                    <Orders {...props} path={page} id={id} />
                  ) : (
                    <Records {...props} page={page} />
                  )}
                </div>
              ) : (
                !error && <p role="status">Loading records…</p>
              )}
            </div>
          </main>
        </>
      )}
    </div>
  );
}

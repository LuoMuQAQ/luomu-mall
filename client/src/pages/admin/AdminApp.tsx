import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardList,
  FolderTree,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Package,
  TicketPercent,
  Users,
  X,
} from "lucide-react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { api, ApiError, useAction } from "../../lib/api";
import { CatalogPage, CategoriesPage, CouponsPage } from "./CatalogPages";
import { CustomersPage, LogsPage } from "./CustomerPages";
import { EmailsPage, OrdersPage, ReviewsPage } from "./OrderPages";
import { Feedback } from "./ui";
import "../../styles/admin.css";
import "../../styles/admin-catalog.css";
import "../../styles/admin-records.css";

const DashboardPage = lazy(() => import("./DashboardPage"));

type AdminUser = { nickname: string; email: string; role: "ADMIN" | "STAFF" | "CUSTOMER" };

const navGroups = [
  {
    label: "运营",
    links: [
      { path: "/admin", name: "经营概览", icon: LayoutDashboard },
      { path: "/admin/orders", name: "订单管理", icon: ClipboardList },
      { path: "/admin/customers", name: "顾客管理", icon: Users },
    ],
  },
  {
    label: "目录",
    links: [
      { path: "/admin/products", name: "商品管理", icon: Package },
      { path: "/admin/categories", name: "商品分类", icon: FolderTree },
      { path: "/admin/coupons", name: "优惠券", icon: TicketPercent },
    ],
  },
  {
    label: "记录",
    links: [
      { path: "/admin/reviews", name: "评价管理", icon: MessageSquare },
      { path: "/admin/logs", name: "行为日志", icon: ChartNoAxesCombined },
      { path: "/admin/emails", name: "邮件记录", icon: Mail },
    ],
  },
];

function AdminBrand() {
  return (
    <span className="adm-brand">
      <BrandMark compact />
      <span>
        落木 <small>LUOMU</small>
      </span>
    </span>
  );
}

function AdminLogin({ loggedIn }: { loggedIn: (user: AdminUser) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(async () => {
      const user = await api<AdminUser>("/admin/auth/login", {
        method: "POST",
        manualAuth: true,
        json: { email: email.trim(), password },
      });
      if (user.role === "CUSTOMER") throw new Error("请使用管理员或员工账号登录后台。");
      loggedIn(user);
    });
  }

  return (
    <main className="admin-root adm-login-shell">
      <section className="adm-surface adm-login-card" aria-labelledby="admin-login-title">
        <header className="adm-login-head">
          <AdminBrand />
          <h1 id="admin-login-title">管理后台</h1>
          <p>使用管理员或员工账号管理商品、订单与经营报表。</p>
        </header>
        <form className="adm-login-form" onSubmit={submit}>
          <label className="adm-field">
            邮箱
            <input
              type="email"
              autoComplete="username"
              value={email}
              required
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="adm-field">
            密码
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              required
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <Feedback error={action.error} />
          <button className="adm-btn primary adm-btn-full" disabled={action.busy}>
            {action.busy ? "正在登录…" : "登录后台"}
            <ArrowRight size={16} aria-hidden="true" />
          </button>
          {import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_QUICKFILL !== "false" && (
            <button
              className="adm-btn adm-btn-full"
              type="button"
              onClick={() => {
                setEmail("admin@luomu.demo");
                setPassword("LuoMu@Admin2026");
              }}
            >
              一键填入演示管理员账号
            </button>
          )}
        </form>
      </section>
      <Link className="adm-back-store" to="/">
        返回商城前台 <ArrowUpRight size={14} aria-hidden="true" />
      </Link>
    </main>
  );
}

export default function AdminApp() {
  const [user, setUser] = useState<AdminUser | null>();
  const [initialError, setInitialError] = useState("");
  const [revision, setRevision] = useState(0);
  const [menu, setMenu] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const menuClose = useRef<HTMLButtonElement>(null);
  const signout = useAction();
  const location = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    if (menu) menuClose.current?.focus();
  }, [menu]);

  function closeMenu() {
    setMenu(false);
    if (menu) menuToggle.current?.focus();
  }

  useEffect(() => {
    const controller = new AbortController();
    function handleSignout() {
      setMenu(false);
      setUser(null);
    }
    window.addEventListener("luomu:admin-signout", handleSignout);
    api<AdminUser>("/admin/auth/me", { signal: controller.signal, manualAuth: true })
      .then((account) => {
        if (!controller.signal.aborted) setUser(account.role === "CUSTOMER" ? null : account);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) setUser(null);
        else setInitialError("暂时无法连接后台服务，请重试。");
      });
    return () => {
      controller.abort();
      window.removeEventListener("luomu:admin-signout", handleSignout);
    };
  }, [revision]);

  if (initialError) {
    return (
      <div className="admin-root adm-boot" role="alert">
        <span>{initialError}</span>
        <button
          type="button"
          className="adm-btn"
          onClick={() => {
            setInitialError("");
            setRevision((value) => value + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  }
  if (user === undefined) {
    return (
      <div className="admin-root adm-boot" role="status">
        正在验证后台会话…
      </div>
    );
  }
  if (!user) return <AdminLogin loggedIn={setUser} />;

  const entry = navGroups
    .flatMap((group) => group.links)
    .find((link) => link.path === location.pathname);

  return (
    <div
      className="admin-root adm-shell"
      onKeyDown={(event) => {
        if (menu && event.key === "Escape" && !event.defaultPrevented) closeMenu();
      }}
    >
      {menu && (
        <button
          type="button"
          className="adm-backdrop"
          tabIndex={-1}
          aria-label="收起导航"
          onClick={closeMenu}
        />
      )}

      <aside id="admin-rail" className={menu ? "adm-rail expanded" : "adm-rail"}>
        <div className="adm-rail-head">
          <Link className="adm-rail-brand" to="/admin" onClick={closeMenu}>
            <AdminBrand />
          </Link>
          <button
            ref={menuClose}
            className="adm-icon-btn adm-mobile-close"
            type="button"
            aria-label="收起导航"
            onClick={closeMenu}
          >
            <X size={19} />
          </button>
        </div>

        <nav className="adm-nav" aria-label="管理导航">
          {navGroups.map((group) => (
            <div className="adm-nav-group" key={group.label}>
              <span className="adm-nav-label">{group.label}</span>
              {group.links.map(({ path, name, icon: Icon }) => (
                <NavLink end key={path} to={path} onClick={closeMenu}>
                  <Icon aria-hidden="true" size={16} strokeWidth={1.8} />
                  <span>{name}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="adm-rail-user">
          <span className="adm-avatar">{user.nickname.trim().slice(0, 1)}</span>
          <div className="adm-rail-user-meta">
            <strong>{user.nickname}</strong>
            <small>{user.role === "ADMIN" ? "管理员" : "员工"}</small>
          </div>
          <button
            type="button"
            className="adm-icon-btn"
            aria-label="退出登录"
            title="退出登录"
            disabled={signout.busy}
            onClick={() =>
              void signout.run(async () => {
                await api("/admin/auth/logout", { method: "POST" });
                setMenu(false);
                setUser(null);
              })
            }
          >
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <div className="adm-workspace">
        <header className="adm-topbar">
          <button
            ref={menuToggle}
            className="adm-icon-btn adm-mobile-menu"
            type="button"
            aria-label="打开导航"
            aria-controls="admin-rail"
            aria-expanded={menu}
            onClick={() => setMenu((open) => !open)}
          >
            <Menu size={19} />
          </button>
          <div className="adm-crumb">
            <span>落木后台</span>
            <ChevronRight aria-hidden="true" size={14} />
            <strong>{entry?.name ?? "经营概览"}</strong>
          </div>
          <Link to="/" className="adm-top-store">
            返回商城前台 <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </header>

        <main className="adm-content">
          <Feedback error={signout.error} />
          <Suspense fallback={<div className="adm-surface adm-state" role="status">正在载入模块…</div>}>
            <Routes>
              <Route index element={<DashboardPage />} />
              <Route path="products" element={<CatalogPage />} />
              <Route path="categories" element={<CategoriesPage />} />
              <Route path="coupons" element={<CouponsPage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="reviews" element={<ReviewsPage />} />
              <Route path="logs" element={<LogsPage />} />
              <Route path="emails" element={<EmailsPage />} />
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
          </Suspense>
        </main>
      </div>
    </div>
  );
}

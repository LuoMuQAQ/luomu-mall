import { useEffect, useRef, useState, Suspense, lazy } from "react";
import type { FormEvent } from "react";
import { ArrowRight, ChartNoAxesCombined, ChevronRight, ClipboardList, FolderTree, LayoutDashboard,
  LogOut, Mail, Menu, MessageSquare, Package, TicketPercent, Users, X } from "lucide-react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { api, ApiError, useAction } from "../../lib/api";
import { Feedback } from "./ui";
import { CatalogPage, CategoriesPage, CouponsPage } from "./CatalogPages";
import { OrdersPage, ReviewsPage, EmailsPage } from "./OrderPages";
import { CustomersPage, LogsPage } from "./CustomerPages";
import "../../styles/tokens.css";
import "../../styles/admin.css";

const DashboardPage = lazy(() => import("./DashboardPage"));
const dashboard = "/admin";
type User = { nickname: string; email: string; role: "ADMIN" | "STAFF" | "CUSTOMER" };
const groups = [
  { label: "运营", links: [
    { path: dashboard, name: "经营概览", icon: LayoutDashboard },
    { path: "/admin/orders", name: "订单管理", icon: ClipboardList },
    { path: "/admin/customers", name: "顾客管理", icon: Users },
  ] },
  { label: "目录", links: [
    { path: "/admin/products", name: "商品管理", icon: Package },
    { path: "/admin/categories", name: "商品分类", icon: FolderTree },
    { path: "/admin/coupons", name: "优惠券", icon: TicketPercent },
  ] },
  { label: "记录", links: [
    { path: "/admin/reviews", name: "评价管理", icon: MessageSquare },
    { path: "/admin/logs", name: "行为日志", icon: ChartNoAxesCombined },
    { path: "/admin/emails", name: "邮件记录", icon: Mail },
  ] },
];

function AdminBrand() {
  return <span className="admin-brand"><BrandMark /><span>落木 <span className="brand-latin">LUOMU</span></span></span>;
}

function Login({ loggedIn }: { loggedIn: (user: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(async () => {
      const user = await api<User>("/auth/login", { method: "POST", json: { email, password } });
      if (user.role === "CUSTOMER") throw new Error("请使用管理员或员工账号登录。");
      loggedIn(user);
    });
  }
  return <main className="admin-root login-shell">
    <section className="surface login-panel" aria-labelledby="admin-login-title">
      <header><AdminBrand /><h1 id="admin-login-title">管理后台</h1><p>使用管理员或员工账号处理商品、订单和报表。</p></header>
      <form onSubmit={submit}>
        <label>邮箱<input type="email" autoComplete="username" value={email} required onChange={(event) => setEmail(event.target.value)} /></label>
        <label>密码<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <Feedback error={action.error} />
        <button className="button primary login-submit" disabled={action.busy}>{action.busy ? "正在登录…" : "登录后台"}<ArrowRight aria-hidden="true" size={17} /></button>
        {import.meta.env.DEV && import.meta.env.VITE_ENABLE_DEMO_QUICKFILL !== "false" &&
          <button className="text-button demo-button" type="button" onClick={() => { setEmail("admin@luomu.demo"); setPassword("LuoMu@Admin2026"); }}>填入本地演示账号</button>}
      </form>
    </section>
    <Link className="text-button" to="/">返回商城前台 <ArrowRight aria-hidden="true" size={15} /></Link>
  </main>;
}

export default function AdminApp() {
  const [user, setUser] = useState<User | null>();
  const [initialError, setInitialError] = useState("");
  const [revision, setRevision] = useState(0);
  const [menu, setMenu] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const menuClose = useRef<HTMLButtonElement>(null);
  const signout = useAction();
  const location = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [location.pathname]);
  useEffect(() => { if (menu) menuClose.current?.focus(); }, [menu]);
  function closeMenu() {
    setMenu(false);
    if (menu) menuToggle.current?.focus();
  }
  useEffect(() => {
    const controller = new AbortController();
    function handleSignout() { setMenu(false); setUser(null); }
    window.addEventListener("luomu:admin-signout", handleSignout);
    api<User>("/auth/me", { signal: controller.signal }).then((account) => {
      if (!controller.signal.aborted) setUser(account.role === "CUSTOMER" ? null : account);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) setUser(null);
      else setInitialError("暂时无法连接后台，请重试。");
    });
    return () => { controller.abort(); window.removeEventListener("luomu:admin-signout", handleSignout); };
  }, [revision]);
  if (initialError) return <div className="admin-root start-state" role="alert">{initialError}<button className="button" onClick={() => { setInitialError(""); setRevision(revision + 1); }}>重试</button></div>;
  if (user === undefined) return <div className="admin-root start-state" role="status">正在检查账号…</div>;
  if (!user) return <Login loggedIn={setUser} />;
  const entry = groups.flatMap((group) => group.links).find((link) => link.path === location.pathname);

  return <div className="admin-root admin-shell" onKeyDown={(event) => {
    if (menu && event.key === "Escape" && !event.defaultPrevented) closeMenu();
  }}>
    {menu && <button type="button" className="mobile-backdrop" tabIndex={-1} aria-label="收起导航" onClick={closeMenu} />}
    <aside id="admin-rail" className={`admin-rail${menu ? " expanded" : ""}`}>
      <Link className="rail-brand" to={dashboard} onClick={closeMenu}><AdminBrand /></Link>
      <button ref={menuClose} className="icon-button mobile-close" type="button" aria-label="收起导航" onClick={closeMenu}><X size={21} /></button>
      <nav aria-label="管理导航">{groups.map((group) => <div className="nav-group" key={group.label}>
        <span className="nav-label">{group.label}</span>
        {group.links.map(({ path, name, icon: Icon }) => <NavLink end key={path} to={path} onClick={closeMenu}>
          <Icon aria-hidden="true" size={18} strokeWidth={1.8} />{name}</NavLink>)}
      </div>)}</nav>
      <div className="rail-account"><span className="avatar">{user.nickname.trim().slice(0, 1)}</span>
        <div><strong>{user.nickname}</strong><small>{user.role === "ADMIN" ? "管理员" : "员工"}</small></div>
        <button className="icon-button" aria-label="退出登录" title="退出登录" disabled={signout.busy}
          onClick={() => void signout.run(async () => { await api("/auth/logout", { method: "POST" }); setMenu(false); setUser(null); })}><LogOut size={18} /></button>
      </div>
    </aside>
    <div className="admin-workspace">
      <header className="admin-topbar"><button ref={menuToggle} className="icon-button mobile-menu" type="button" aria-label="打开导航" aria-controls="admin-rail" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu size={21} /></button>
        <div className="admin-breadcrumb"><span>管理后台</span><ChevronRight aria-hidden="true" size={14} /><strong>{entry?.name ?? "经营概览"}</strong></div>
        <Link to="/" className="top-link">返回商城前台 <ArrowRight aria-hidden="true" size={15} /></Link>
      </header>
      <main className="admin-content">
        <Feedback error={signout.error} />
        <Suspense fallback={<div className="surface empty" role="status">正在载入…</div>}>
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
            <Route path="*" element={<Navigate to={dashboard} replace />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  </div>;
}

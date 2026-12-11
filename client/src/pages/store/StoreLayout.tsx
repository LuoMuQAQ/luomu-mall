import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowUpRight, ChevronDown, Menu, Search, ShoppingBag, X } from "lucide-react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { query, useAction } from "../../lib/api";
import { memberTier, money, number } from "../../lib/format";
import { useStore } from "./StoreContext";
import { couponValue, Feedback, Modal } from "./StoreUI";

function SearchForm({ initial, autoFocus, onSubmit }: { initial: string; autoFocus?: boolean; onSubmit?: () => void }) {
  const [keyword, setKeyword] = useState(initial);
  const field = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  useEffect(() => { if (autoFocus) field.current?.focus(); }, [autoFocus]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    navigate("/products" + query({ keyword: keyword.trim() }));
    onSubmit?.();
  }
  return <form className="store-search" role="search" aria-label="搜索商城" onSubmit={submit}>
    <input ref={field} value={keyword} aria-label="搜索商品名称" placeholder="搜索商品名称…" maxLength={160}
      onChange={(event) => setKeyword(event.target.value)} />
    {keyword && <button type="button" aria-label="清空搜索词" onClick={() => { setKeyword(""); field.current?.focus(); }}><X size={15} /></button>}
    <button type="submit" aria-label="搜索"><Search size={18} /></button>
  </form>;
}

export function StoreLayout() {
  const { categories, coupons, user, loading, cartCount, logout } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [search, setSearch] = useState(false);
  const [menu, setMenu] = useState(false);
  const [account, setAccount] = useState(false);
  const signout = useAction();
  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const params = new URLSearchParams(location.search);
  const keyword = location.pathname === "/products" ? params.get("keyword") ?? "" : "";
  const listedCategory = categories.find((category) => category.id === Number(params.get("categoryId")));
  const categoryId = location.pathname === "/products" ? listedCategory?.parentId ?? listedCategory?.id : undefined;
  const promo = coupons[0];

  useEffect(() => { if (!location.hash) window.scrollTo(0, 0); }, [location.pathname, location.hash]);
  function signOut() {
    void signout.run(async () => {
      await logout();
      setAccount(false);
      setMenu(false);
      navigate("/");
    });
  }

  const categoryLinks = <><Link to="/products" aria-current={categoryId === undefined && location.pathname === "/products" ? "page" : undefined}>全部商品</Link>
    {topCategories.map(({ id, name }) => <Link key={id} to={`/products?categoryId=${id}`} aria-current={categoryId === id ? "page" : undefined}>{name}</Link>)}</>;
  const profileLinks = user ? <><Link to="/account">个人中心</Link><Link to="/orders">我的订单</Link><Link to="/account?tab=favorites">我的收藏</Link>
    <button type="button" disabled={signout.busy} onClick={signOut}>退出登录</button></> : <><Link to="/login">登录</Link><Link to="/register">注册</Link></>;

  return <div className="store-root">
    <a className="store-skip" href="#store-main">跳转到主要内容</a>
    <div className="store-service"><div className="store-container">
      <span>落木生活百货 · 全场免运费{promo && <> · 满 {money(promo.minOrderCents)} 享优惠码 {promo.code} {couponValue(promo)}</>}</span>
      <Link to="/admin">管理后台 <ArrowUpRight size={13} /></Link>
    </div></div>
    <header className="store-header"><div className="store-container store-nav">
      <button type="button" className="store-icon store-mobile-toggle" aria-label="打开分类菜单" aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={22} /></button>
      <Link className="store-brand" to="/" aria-label="落木商城首页"><BrandMark /><span>落木 <b>LUOMU</b></span></Link>
      <nav className="store-nav-categories" aria-label="商品分类">{categoryLinks}</nav>
      <div className="store-desktop-search"><SearchForm key={keyword} initial={keyword} /></div>
      <div className="store-nav-tools">
        <button type="button" className="store-icon store-mobile-toggle" aria-label="打开搜索" aria-expanded={search} onClick={() => setSearch(!search)}>{search ? <X size={21} /> : <Search size={21} />}</button>
        <Link to="/cart" className="store-bag store-icon" aria-label={`购物袋，${cartCount} 件商品`}><ShoppingBag size={22} />
          {cartCount > 0 && <span aria-hidden="true">{cartCount > 99 ? "99+" : number(cartCount)}</span>}</Link>
        <Link className="store-orders-link" to="/orders">我的订单</Link>
        <div className="store-nav-account">{!loading && (user ? <div className="store-account-menu">
          <Link to="/account" className="store-profile-link"><span>{user.nickname}</span><b>{memberTier[user.memberTier]}</b></Link>
          <button type="button" className="store-account-toggle" aria-label="账户操作" aria-expanded={account} onClick={() => setAccount(!account)}><ChevronDown size={16} /></button>
          {account && <nav className="store-account-popover" aria-label="账户操作" onClick={(event) => { if ((event.target as Element).closest("a")) setAccount(false); }}>{profileLinks}<Feedback error={signout.error} /></nav>}
        </div> : <div className="store-auth-links">{profileLinks}</div>)}</div>
      </div>
    </div>{search && <div className="store-mobile-search store-container"><SearchForm key={keyword} initial={keyword} autoFocus onSubmit={() => setSearch(false)} /></div>}</header>
    {menu && <Modal title="商城导航" onClose={() => setMenu(false)}>
      <nav className="store-drawer-links" aria-label="商城菜单" onClick={(event) => { if ((event.target as Element).closest("a")) setMenu(false); }}>
        {categoryLinks}{!user && <Link to="/orders">我的订单</Link>}{profileLinks}<Link to="/admin">管理后台</Link>
      </nav><Feedback error={signout.error} />
    </Modal>}
    <main id="store-main" tabIndex={-1}><Outlet /></main>
    <footer className="store-footer"><div className="store-container">
      <div className="store-footer-main">
        <div><Link to="/" className="store-brand"><BrandMark compact /><span>落木 <b>LUOMU</b></span></Link><p>简洁实用的日常生活百货。</p></div>
        <nav aria-label="页脚商品分类">{topCategories.map(({ id, name }) => <Link key={id} to={`/products?categoryId=${id}`}>{name}</Link>)}</nav>
        <nav aria-label="页脚服务链接"><Link to="/account">个人中心</Link><Link to="/orders">我的订单</Link><Link to="/admin">管理后台 <ArrowUpRight size={14} /></Link></nav>
      </div><p className="store-footer-credit">落木 · LUOMU　课程项目</p>
    </div></footer>
  </div>;
}

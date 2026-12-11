import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Grid2X2,
  Menu,
  Search,
  ShoppingBag,
  X,
} from "lucide-react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { query, useAction } from "../../lib/api";
import { memberTier, number } from "../../lib/format";
import { categoryIcons } from "./ProductCard";
import { useStore } from "./StoreContext";
import { Feedback, Modal } from "./StoreUI";

const hotKeywords = ["无线键盘", "调光台灯", "双肩包", "手冲咖啡杯", "便携笔记本"];

function SearchBar({
  initial,
  autoFocus,
  compact = false,
  onSubmit,
}: {
  initial: string;
  autoFocus?: boolean;
  compact?: boolean;
  onSubmit?: () => void;
}) {
  const [keyword, setKeyword] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    navigate("/products" + query({ keyword: keyword.trim() }));
    onSubmit?.();
  }

  return (
    <form
      className={compact ? "lm-search compact" : "lm-search"}
      role="search"
      aria-label="搜索商城商品"
      onSubmit={submit}
    >
      <Search size={17} className="lm-search-lead" aria-hidden="true" />
      <input
        ref={inputRef}
        value={keyword}
        aria-label="搜索商品名称"
        placeholder="搜索日常器物，如 无线键盘、台灯、咖啡杯…"
        maxLength={160}
        onChange={(event) => setKeyword(event.target.value)}
      />
      {keyword && (
        <button
          type="button"
          className="lm-search-clear"
          aria-label="清空搜索词"
          onClick={() => {
            setKeyword("");
            inputRef.current?.focus();
          }}
        >
          <X size={15} />
        </button>
      )}
      <button type="submit" className="lm-search-submit">
        搜索
      </button>
    </form>
  );
}

export function StoreLayout() {
  const { categories, categoryCounts, user, loading, cartCount, logout } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileSearch, setMobileSearch] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const signout = useAction();

  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const params = new URLSearchParams(location.search);
  const keyword = location.pathname === "/products" ? params.get("keyword") ?? "" : "";
  const listedCategory = categories.find((item) => item.id === Number(params.get("categoryId")));
  const activeTopId =
    location.pathname === "/products"
      ? listedCategory?.parentId ?? listedCategory?.id
      : undefined;
  const showHotTerms = location.pathname === "/" || location.pathname === "/products";
  const showCategoryRibbon =
    location.pathname === "/" ||
    location.pathname === "/products" ||
    location.pathname.startsWith("/products/");

  useEffect(() => {
    if (!location.hash) window.scrollTo(0, 0);
    setAccountOpen(false);
    setMobileSearch(false);
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    if (!accountOpen) return;
    function onPointerDown(event: MouseEvent) {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) {
        setAccountOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [accountOpen]);

  function handleSignOut() {
    void signout.run(async () => {
      await logout();
      setAccountOpen(false);
      setMenuOpen(false);
      navigate("/");
    });
  }

  return (
    <div className="store-root">
      <a className="lm-skip" href="#store-main">
        跳转到主要内容
      </a>

      <div className="lm-service-bar">
        <div className="lm-container lm-service-inner">
          <span>落木生活百货 · 全场免运费 · 未付款订单 30 分钟锁库</span>
          <div className="lm-service-links">
            <Link to="/orders">我的订单</Link>
            <Link to="/account">个人中心</Link>
            <Link to="/admin">
              管理后台 <ArrowUpRight size={12} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>

      <header className="lm-header">
        <div className="lm-container lm-header-inner">
          <div className="lm-header-left">
            <button
              type="button"
              className="lm-icon-btn lm-mobile-only"
              aria-label="打开商城导航"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
            >
              <Menu size={21} />
            </button>
            <Link className="lm-brand" to="/" aria-label="落木商城首页">
              <BrandMark />
              <span className="lm-brand-text">
                落木 <small>LUOMU</small>
              </span>
            </Link>
          </div>

          <div className="lm-header-center">
            <SearchBar key={keyword} initial={keyword} />
            {showHotTerms && (
              <div className="lm-hot-terms" aria-label="热门搜索">
                <span>热搜：</span>
                {hotKeywords.map((term) => (
                  <Link key={term} to={`/products${query({ keyword: term })}`}>
                    {term}
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="lm-header-tools">
            {!showHotTerms && (
              <button
                type="button"
                className="lm-icon-btn lm-mobile-only"
                aria-label="打开搜索"
                aria-expanded={mobileSearch}
                onClick={() => setMobileSearch((open) => !open)}
              >
                {mobileSearch ? <X size={20} /> : <Search size={20} />}
              </button>
            )}

            <Link
              to="/cart"
              className="lm-bag-link"
              aria-label={`购物袋，${cartCount} 件商品`}
            >
              <ShoppingBag size={19} aria-hidden="true" />
              <span className="lm-bag-label">购物袋</span>
              {cartCount > 0 && (
                <em className="lm-bag-count" aria-hidden="true">
                  {cartCount > 99 ? "99+" : number(cartCount)}
                </em>
              )}
            </Link>

            <Link to="/orders" className="lm-tool-link">
              我的订单
            </Link>

            <div className="lm-account-slot" ref={accountRef}>
              {!loading &&
                (user ? (
                  <div className="lm-account-wrap">
                    <Link to="/account" className="lm-user-chip">
                      <span>{user.nickname}</span>
                      <b>{memberTier[user.memberTier]}</b>
                    </Link>
                    <button
                      type="button"
                      className="lm-account-caret"
                      aria-label="展开账户菜单"
                      aria-expanded={accountOpen}
                      onClick={() => setAccountOpen((open) => !open)}
                    >
                      <ChevronDown size={15} />
                    </button>
                    {accountOpen && (
                      <nav className="lm-popover" aria-label="账户操作">
                        <Link to="/account">个人中心</Link>
                        <Link to="/orders">我的订单</Link>
                        <Link to="/account?tab=favorites">我的收藏</Link>
                        <button type="button" disabled={signout.busy} onClick={handleSignOut}>
                          退出登录
                        </button>
                        <Feedback error={signout.error} />
                      </nav>
                    )}
                  </div>
                ) : (
                  <div className="lm-auth-group">
                    <Link to="/login">登录</Link>
                    <span aria-hidden="true">/</span>
                    <Link to="/register">注册</Link>
                  </div>
                ))}
            </div>
          </div>
        </div>

        {(showHotTerms || mobileSearch) && (
          <div className="lm-mobile-search lm-container">
            <SearchBar
              key={keyword}
              initial={keyword}
              autoFocus={mobileSearch && !showHotTerms}
              compact
              onSubmit={() => setMobileSearch(false)}
            />
          </div>
        )}
      </header>

      {showCategoryRibbon && topCategories.length > 0 && (
        <nav className="lm-cat-ribbon" aria-label="商品分类导航">
          <div className="lm-container lm-cat-grid">
            {topCategories.map(({ id, slug, name }) => {
              const Icon = categoryIcons[slug] ?? Grid2X2;
              const current = activeTopId === id;
              const count = categoryCounts[id];
              return (
                <Link
                  key={id}
                  to={`/products?categoryId=${id}`}
                  aria-current={current ? "page" : undefined}
                >
                  <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{name}</span>
                  {count !== undefined && <small className="lm-cat-count">{count} 件</small>}
                </Link>
              );
            })}
          </div>
        </nav>
      )}

      {menuOpen && (
        <Modal title="商城导航" onClose={() => setMenuOpen(false)}>
          <div className="lm-drawer-stack">
            <nav
              className="lm-drawer-nav"
              aria-label="移动端商品分类"
              onClick={(event) => {
                if ((event.target as Element).closest("a")) setMenuOpen(false);
              }}
            >
              <Link to="/products">全部商品</Link>
              {topCategories.map(({ id, name }) => (
                <Link key={id} to={`/products?categoryId=${id}`}>
                  {name}
                </Link>
              ))}
            </nav>
            <nav
              className="lm-drawer-nav lm-drawer-account"
              aria-label="移动端账户入口"
              onClick={(event) => {
                if ((event.target as Element).closest("a")) setMenuOpen(false);
              }}
            >
              <Link to="/orders">我的订单</Link>
              {user ? (
                <>
                  <Link to="/account">个人中心（{user.nickname}）</Link>
                  <Link to="/account?tab=favorites">我的收藏</Link>
                  <button type="button" disabled={signout.busy} onClick={handleSignOut}>
                    退出登录
                  </button>
                </>
              ) : (
                <>
                  <Link to="/login">登录</Link>
                  <Link to="/register">注册账号</Link>
                </>
              )}
              <Link to="/admin">
                管理后台 <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            </nav>
            <Feedback error={signout.error} />
          </div>
        </Modal>
      )}

      <main id="store-main" tabIndex={-1}>
        <Outlet />
      </main>

      <footer className="lm-footer">
        <div className="lm-container lm-footer-grid">
          <div className="lm-footer-brand">
            <Link to="/" className="lm-brand">
              <BrandMark compact />
              <span className="lm-brand-text">
                落木 <small>LUOMU</small>
              </span>
            </Link>
            <p>克制、耐用、适合每天使用的日常器物。</p>
          </div>

          <nav className="lm-footer-links" aria-label="页脚商品分类">
            <Link to="/products">全部商品</Link>
            {topCategories.map(({ id, name }) => (
              <Link key={id} to={`/products?categoryId=${id}`}>
                {name}
              </Link>
            ))}
          </nav>

          <nav className="lm-footer-links" aria-label="页脚服务链接">
            <Link to="/cart">购物袋</Link>
            <Link to="/orders">我的订单</Link>
            <Link to="/account">个人中心</Link>
            <Link to="/admin">
              管理后台 <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

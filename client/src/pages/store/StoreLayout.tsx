import { useEffect, useRef, useState } from "react";
import type { FormEvent, RefObject } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Heart,
  Menu,
  Search,
  ShoppingBag,
  UserRound,
  X,
} from "lucide-react";
import { Link, Outlet, useLocation, useNavigate } from "react-router";
import { BrandMark } from "../../components/BrandMark";
import { query, useAction } from "../../lib/api";
import { memberTier, number } from "../../lib/format";
import { useStore } from "./StoreContext";
import { Feedback, Modal } from "./StoreUI";

const hotKeywords = ["无线键盘", "调光台灯", "双肩包", "手冲咖啡杯", "便携笔记本"];

function SearchBar({
  initial,
  autoFocus,
  compact = false,
  suggestions = false,
  onSubmit,
}: {
  initial: string;
  autoFocus?: boolean;
  compact?: boolean;
  suggestions?: boolean;
  onSubmit?: () => void;
}) {
  const [keyword, setKeyword] = useState(initial);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const showSuggestions = suggestions && !suggestionsDismissed && !keyword;

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    navigate("/products" + query({ keyword: keyword.trim() }));
    onSubmit?.();
  }

  return (
    <div
      className="lm-search-wrap"
      onFocus={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setSuggestionsDismissed(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && showSuggestions) {
          setSuggestionsDismissed(true);
          inputRef.current?.focus();
        }
      }}
    >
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
          placeholder="搜索商品"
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
      {showSuggestions && (
        <nav className="lm-hot-terms" aria-label="推荐搜索">
          <span>推荐搜索</span>
          <div>
            {hotKeywords.map((term) => (
              <Link key={term} to={`/products${query({ keyword: term })}`}>
                {term}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}

/** 账户菜单：匿名时给出登录与注册，登录后给出个人中心、订单与退出。 */
function AccountMenu({
  open,
  setOpen,
  anchorRef,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  anchorRef: RefObject<HTMLDivElement | null>;
}) {
  const { user, loading, logout } = useStore();
  const navigate = useNavigate();
  const signout = useAction();

  function handleSignOut() {
    void signout.run(async () => {
      await logout();
      setOpen(false);
      navigate("/");
    });
  }

  if (!loading && user) {
    return (
      <div className="lm-account-wrap" ref={anchorRef}>
        <Link to="/account" className="lm-user-chip">
          <span>{user.nickname}</span>
          <b>{memberTier[user.memberTier]}</b>
        </Link>
        <button
          type="button"
          className="lm-account-caret"
          aria-label="展开账户菜单"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown size={15} />
        </button>
        {open && (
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
    );
  }

  return (
    <div ref={anchorRef}>
      <button
        type="button"
        className="lm-account-trigger"
        aria-label="账户与订单"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <UserRound size={21} strokeWidth={1.6} aria-hidden="true" />
      </button>
      {open && (
        <nav className="lm-popover" aria-label="账户操作">
          <div className="lm-auth-group">
            <Link to="/login">登录</Link>
            <span aria-hidden="true">/</span>
            <Link to="/register">注册</Link>
          </div>
          <Link to="/orders">我的订单</Link>
          <Link to="/account?tab=favorites">我的收藏</Link>
        </nav>
      )}
    </div>
  );
}

export function StoreLayout() {
  const { categories, user, cartCount, logout } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const [mobileSearch, setMobileSearch] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const signout = useAction();

  function handleSignOut() {
    void signout.run(async () => {
      await logout();
      setAccountOpen(false);
      setMenuOpen(false);
      navigate("/");
    });
  }

  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const params = new URLSearchParams(location.search);
  const keyword = location.pathname === "/products" ? params.get("keyword") ?? "" : "";
  const home = location.pathname === "/";
  const activeCategory = location.pathname === "/products" ? Number(params.get("categoryId")) : NaN;
  const allProducts =
    location.pathname === "/products" && !params.get("categoryId") && !params.get("keyword") && !params.get("topic");
  const showHotTerms = home || location.pathname === "/products";

  const prevPathname = useRef(location.pathname);

  useEffect(() => {
    const pathnameChanged = prevPathname.current !== location.pathname;
    prevPathname.current = location.pathname;
    if (pathnameChanged && !location.hash) window.scrollTo(0, 0);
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

  return (
    <div className={home ? "store-root is-home" : "store-root"}>
      <a className="lm-skip" href="#store-main">
        跳转到主要内容
      </a>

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

          <nav className="lm-primary-nav" aria-label="商品分类导航">
            <Link to="/" aria-current={home ? "page" : undefined}>
              首页
            </Link>
            <Link to="/products" aria-current={allProducts ? "page" : undefined}>
              全部商品
            </Link>
            {topCategories.map(({ id, name }) => (
              <Link key={id} to={`/products?categoryId=${id}`} aria-current={activeCategory === id ? "page" : undefined}>
                {name}
              </Link>
            ))}
          </nav>

          <div className="lm-header-center">
            <SearchBar key={keyword} initial={keyword} suggestions={showHotTerms} />
          </div>

          <div className="lm-header-tools">
            <button
              type="button"
              className="lm-icon-btn lm-search-toggle"
              aria-label="打开搜索"
              aria-expanded={mobileSearch}
              onClick={() => setMobileSearch((open) => !open)}
            >
              {mobileSearch ? <X size={20} /> : <Search size={20} />}
            </button>

            <div className="lm-account-slot">              <AccountMenu open={accountOpen} setOpen={setAccountOpen} anchorRef={accountRef} />
            </div>

            <Link className="lm-wishlist" to="/account?tab=favorites" aria-label="我的收藏">
              <Heart size={21} strokeWidth={1.6} aria-hidden="true" />
            </Link>

            <Link to="/cart" className="lm-bag-link" aria-label={`购物袋，${cartCount} 件商品`}>
              <ShoppingBag size={19} aria-hidden="true" />
              <span className="lm-bag-label">购物袋</span>
              {cartCount > 0 && (
                <em className="lm-bag-count" aria-hidden="true">
                  {cartCount > 99 ? "99+" : number(cartCount)}
                </em>
              )}
            </Link>
          </div>
        </div>

        {mobileSearch && (
          <div className="lm-mobile-search lm-container">
            <SearchBar
              key={keyword}
              initial={keyword}
              autoFocus={mobileSearch}
              suggestions={showHotTerms}
              compact
              onSubmit={() => setMobileSearch(false)}
            />
          </div>
        )}
      </header>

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
            <p>全场免运费 · 下单后为你保留 30 分钟</p>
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

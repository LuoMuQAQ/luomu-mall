import { useState } from "react";
import { ArrowDown, ArrowRight, Check, Copy, Grid2X2, ShoppingBag } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { api, useAction, useResource } from "../../lib/api";
import { money, number } from "../../lib/format";
import { categoryIcons, ProductsGrid, SectionHeading, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, ResourceState } from "./StoreUI";
import type { Page, ProductDetail, ProductSummary } from "./types";

type HomeSort = "sales" | "rating" | "price_asc" | "newest";

const homeSorts: { value: HomeSort; label: string }[] = [
  { value: "sales", label: "销量优先" },
  { value: "rating", label: "评分最高" },
  { value: "price_asc", label: "价格从低到高" },
  { value: "newest", label: "最新上架" },
];

const commitments = [
  { title: "全场免运费", detail: "全站订单统一 ¥0 运费，无需凑单门槛。" },
  { title: "30 分钟锁库", detail: "下单自动锁定库存，超时未付自动回滚。" },
  { title: "白银会员 98 折", detail: "累计实付满 ¥500 升级，叠加券后享 98 折。" },
  { title: "黄金会员 95 折", detail: "累计实付满 ¥2,000 升级，全站长期享 95 折。" },
];

export function HomePage() {
  const {
    user,
    loading: authLoading,
    loginHref,
    refreshCart,
    categories,
    categoryCounts,
    coupons,
    couponResource,
  } = useStore();
  const navigate = useNavigate();
  const [sort, setSort] = useState<HomeSort>("sales");
  const leadRes = useResource<Page<ProductSummary>>("/catalog/products?sort=sales&pageSize=1");
  const shelf = useResource<Page<ProductSummary>>(`/catalog/products?sort=${sort}&pageSize=8`);
  const discover = useResource<Page<ProductSummary>>("/catalog/products?sort=default&pageSize=16");
  const copy = useCopyCoupon();
  const quickAdd = useAction();

  const lead = leadRes.data?.items[0];
  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const shelfIds = new Set(shelf.data?.items.map((item) => item.id) ?? []);
  const moreItems = (discover.data?.items ?? []).filter((item) => !shelfIds.has(item.id)).slice(0, 8);

  function handleQuickAdd() {
    if (!lead) return;
    if (!user) {
      navigate(loginHref);
      return;
    }
    void quickAdd.run(async () => {
      const detail = await api<ProductDetail>(`/catalog/products/${lead.id}`);
      const sku = detail.skus.find((option) => option.stock > 0);
      if (!sku) throw new Error("该商品当前暂时售罄，请查看其他款式。");
      await api("/cart/items", {
        method: "POST",
        json: { skuId: sku.id, quantity: 1 },
      });
      await refreshCart();
    }, `已将「${lead.title}」加入购物袋。`);
  }

  return (
    <div className="lm-container lm-home">
      <header className="lm-home-intro">
        <h1>日常器物</h1>
        <div className="lm-home-intro-meta">
          <p>克制、耐用，适合每天使用。</p>
          <a className="lm-section-more lm-home-offer-link" href="#home-offers">
            热销与优惠 <ArrowDown size={15} aria-hidden="true" />
          </a>
        </div>
        {topCategories.length > 0 && (
          <nav className="lm-home-categories" aria-label="商品分类导航">
            {topCategories.map(({ id, slug, name }) => {
              const Icon = categoryIcons[slug] ?? Grid2X2;
              const count = categoryCounts[id];
              return (
                <Link key={id} to={`/products?categoryId=${id}`}>
                  <Icon size={17} strokeWidth={1.6} aria-hidden="true" />
                  <span>{name}</span>
                  {count !== undefined && <small>{number(count)} 件</small>}
                </Link>
              );
            })}
          </nav>
        )}
      </header>

      <section className="lm-shelf-section" aria-labelledby="home-catalog-title">
        <div className="lm-shelf-head">
          <div className="lm-shelf-title-row">
            <h2 id="home-catalog-title">在售商品</h2>
            <Link className="lm-section-more" to={`/products?sort=${sort}`}>
              查看全部 <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
          <label className="lm-sort-select">
            <span className="lm-filter-label">排序</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as HomeSort)}>
              {homeSorts.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
        </div>
        <ResourceState {...shelf} retry={shelf.reload} />
        {shelf.data &&
          (shelf.data.items.length > 0 ? (
            <ProductsGrid products={shelf.data.items} eager />
          ) : (
            <Empty title="暂无在售商品" />
          ))}
      </section>

      <section
        className="lm-home-band lm-home-offers"
        id="home-offers"
        tabIndex={-1}
        aria-labelledby="home-offers-title"
      >
        <h2 id="home-offers-title">热销与优惠</h2>
        <div className="lm-offer-body">
          <div className="lm-offer-lead">
            {lead ? (
              <>
                <div className="lm-offer-info">
                  <h3>今日热销</h3>
                  <Link to={`/products/${lead.id}`} className="lm-offer-title">
                    {lead.title}
                  </Link>
                  <strong className="lm-price lm-offer-price">
                    {money(lead.minPriceCents)}
                    {lead.maxPriceCents > lead.minPriceCents && <small> 起</small>}
                  </strong>
                </div>
                <button
                  type="button"
                  className="lm-btn lm-offer-cta"
                  disabled={authLoading || quickAdd.busy}
                  onClick={handleQuickAdd}
                >
                  <ShoppingBag size={14} aria-hidden="true" />
                  {quickAdd.busy ? "加入中…" : "加入购物袋"}
                </button>
              </>
            ) : (
              <span className="lm-muted">
                {leadRes.loading ? "正在加载今日推荐…" : "浏览落木全部在售日常器物"}
              </span>
            )}
          </div>

          <div className="lm-offer-coupons" aria-labelledby="home-coupons-title">
            <h3 id="home-coupons-title">商城优惠券</h3>
            <ResourceState {...couponResource} retry={couponResource.reload} />
            {couponResource.data && coupons.length === 0 && <p className="lm-muted">暂无可用优惠券。</p>}
            <ul>
              {coupons.slice(0, 3).map((coupon) => {
                const isCopied = copy.copied === coupon.code;
                return (
                  <li className="lm-voucher" key={coupon.code}>
                    <strong className="lm-voucher-val">{couponValue(coupon)}</strong>
                    <span className="lm-voucher-cond">
                      {coupon.minOrderCents > 0 ? `满 ${Math.floor(coupon.minOrderCents / 100)}` : "无门槛"}
                    </span>
                    <code className="lm-voucher-code">{coupon.code}</code>
                    <button
                      type="button"
                      className="lm-voucher-btn"
                      disabled={copy.busy}
                      aria-label={`复制优惠码 ${coupon.code}`}
                      onClick={() => copy.copy(coupon.code)}
                    >
                      {isCopied ? (
                        <>
                          <Check size={12} aria-hidden="true" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy size={12} aria-hidden="true" />
                          复制
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
        {(quickAdd.error || quickAdd.notice || copy.error || copy.copied) && (
          <div className="lm-home-feedback">
            <Feedback
              error={quickAdd.error || copy.error}
              notice={
                quickAdd.notice || (copy.copied ? `优惠码 ${copy.copied} 已复制，结算页可直接粘贴使用。` : undefined)
              }
            />
          </div>
        )}
      </section>

      <section className="lm-home-band" aria-label="更多日常器物">
        <SectionHeading title="更多日常器物" to="/products" />
        <ResourceState {...discover} retry={discover.reload} />
        {discover.data &&
          (moreItems.length > 0 ? (
            <ProductsGrid products={moreItems} eager />
          ) : (
            <Empty title="已展示全部在售商品" />
          ))}
      </section>

      <section className="lm-home-band lm-commitments" aria-label="服务与会员权益">
        {commitments.map((item) => (
          <div key={item.title} className="lm-commitment">
            <h3>{item.title}</h3>
            <p>{item.detail}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

import { useState } from "react";
import { ArrowRight, Check, Copy, Grid2X2, ShoppingBag } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { api, useAction, useResource } from "../../lib/api";
import { date, money, number } from "../../lib/format";
import { categoryIcons, ProductsGrid, SectionHeading, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, ProductImage, ResourceState } from "./StoreUI";
import type { Page, ProductSummary } from "./types";

type HomeSort = "sales" | "rating" | "price_asc" | "newest";

const homeSorts: { value: HomeSort; label: string }[] = [
  { value: "sales", label: "销量优先" },
  { value: "rating", label: "评分最高" },
  { value: "price_asc", label: "价格从低到高" },
  { value: "newest", label: "最新上架" },
];

const commitments = [
  { title: "全场免运费", detail: "全站订单统一 ¥0 运费，无需凑单门槛。" },
  { title: "下单后为你保留 30 分钟", detail: "提交订单后为你保留所选库存 30 分钟，逾期未付款订单会自动取消。" },
  { title: "白银会员 98 折", detail: "累计实付满 ¥500 升级，叠加券后享 98 折。" },
  { title: "黄金会员 95 折", detail: "累计实付满 ¥2,000 升级，全站长期享 95 折。" },
];

/** 本期书桌主题按 SPU 编码组织，展示时只保留当前在售且有库存的商品。 */
const deskCodes = ["LM-SPU-01", "LM-SPU-02", "LM-SPU-03", "LM-SPU-06"] as const;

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
  const lead = leadRes.data?.items[0];
  const shelf = useResource<Page<ProductSummary>>(`/catalog/products?sort=${sort}&pageSize=8`, {
    keepPreviousData: true,
  });
  const catalog = useResource<Page<ProductSummary>>("/catalog/products?pageSize=100");
  const copy = useCopyCoupon();
  const quickAdd = useAction();

  const singleSku = lead?.quickBuySku ?? undefined;
  const leadSoldOut = Boolean(lead && lead.totalStock <= 0);

  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const byCode = new Map((catalog.data?.items ?? []).map((item) => [item.spuCode, item]));
  const deskItems = deskCodes
    .map((code) => byCode.get(code))
    .filter((item): item is ProductSummary => Boolean(item && item.totalStock > 0));
  const shelfIds = new Set(shelf.data?.items.map((item) => item.id) ?? []);
  const deskIds = new Set(deskItems.map((item) => item.id));
  const moreItems = (catalog.data?.items ?? [])
    .filter((item) => !shelfIds.has(item.id) && !deskIds.has(item.id))
    .slice(0, 8);
  const officeCategory = topCategories.find(({ slug }) => slug === "tech-office");

  function handleQuickAdd() {
    if (!lead || !singleSku) return;
    if (!user) {
      navigate(loginHref);
      return;
    }
    void quickAdd.run(async () => {
      await api("/cart/items", {
        method: "POST",
        json: { skuId: singleSku.id, quantity: 1 },
      });
      await refreshCart();
    }, `已将「${lead.title}」（${singleSku.specSummary}，${money(singleSku.priceCents)}）加入购物袋。`);
  }

  return (
    <div className="lm-container lm-home">
      <section className="lm-hero" aria-labelledby="home-hero-title">
        <div className="lm-hero-copy">
          <h1 id="home-hero-title">让书桌更利落</h1>
          <p className="lm-hero-sub">键盘、支架、理线盒和台灯，凑齐一套顺手好用的桌面。</p>
          {catalog.loading ? (
            <p className="lm-muted lm-hero-status" role="status">
              正在加载本期书桌推荐…
            </p>
          ) : catalog.error && !catalog.data ? (
            <ResourceState error={catalog.error} retry={catalog.reload} />
          ) : deskItems.length > 0 ? (
            <>
              <div className="lm-hero-actions">
                <Link className="lm-btn primary lm-hero-cta" to="/products?topic=desk">
                  选购书桌好物 <ArrowRight size={16} aria-hidden="true" />
                </Link>
                {officeCategory && (
                  <Link className="lm-hero-more" to={`/products?categoryId=${officeCategory.id}`}>
                    先逛数码办公
                  </Link>
                )}
              </div>
              {deskItems.length < deskCodes.length && (
                <p className="lm-muted lm-hero-status">
                  本期 {number(deskCodes.length)} 款书桌好物中，当前 {number(deskItems.length)} 款在售有货（其余暂缺或已下架）。
                </p>
              )}
            </>
          ) : (
            <p className="lm-muted lm-hero-status">本期书桌主题暂无可售商品，可从下方分类开始逛。</p>
          )}
        </div>
        {deskItems.length > 0 && (
          <ul className="lm-hero-items" aria-label="本期书桌主题商品">
            {deskItems.map((item) => (
              <li key={item.id}>
                <Link className="lm-hero-item" to={`/products/${item.id}`}>
                  <span className="lm-hero-thumb">
                    <ProductImage src={item.coverUrl} alt="" eager />
                  </span>
                  <span className="lm-hero-item-copy">
                    <strong>{item.title}</strong>
                    <small>{item.subtitle}</small>
                  </span>
                  <span className="lm-hero-item-price lm-price">
                    {money(item.minPriceCents)}
                    {item.maxPriceCents > item.minPriceCents && <small> 起</small>}
                  </span>
                  <ArrowRight size={16} className="lm-hero-item-arrow" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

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

      <section className="lm-shelf-section" aria-labelledby="home-catalog-title">
        <div className="lm-shelf-head">
          <div className="lm-shelf-title-row">
            <h2 id="home-catalog-title">在售商品</h2>
            <Link className="lm-section-more" to={`/products?sort=${sort}`}>
              查看全部 <ArrowRight size={15} aria-hidden="true" />
            </Link>
            {shelf.refreshing && (
              <span className="lm-refresh-note" role="status">正在更新…</span>
            )}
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
        <div className="lm-shelf-region" aria-busy={shelf.refreshing || undefined}>
          {shelf.error && shelf.data && shelf.stale ? (
            <div className="lm-stale-banner" role="alert">
              <div className="lm-stale-copy">
                <strong>当前显示上次结果</strong>
                <span>{shelf.error}</span>
              </div>
              <button type="button" className="lm-btn compact" onClick={shelf.reload}>
                重试
              </button>
            </div>
          ) : (
            <ResourceState loading={shelf.loading} error={shelf.error} retry={shelf.reload} />
          )}
          {shelf.data &&
            (shelf.data.items.length > 0 ? (
              <div className={shelf.stale && !shelf.refreshing ? "lm-grid-stale" : undefined}>
                <ProductsGrid products={shelf.data.items} eager />
              </div>
            ) : (
              !shelf.error && <Empty title="暂无在售商品" />
            ))}
        </div>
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
                  <h3>热销单品</h3>
                  <Link to={`/products/${lead.id}`} className="lm-offer-title">
                    {lead.title}
                  </Link>
                  <strong className="lm-price lm-offer-price">
                    {money(lead.minPriceCents)}
                    {lead.maxPriceCents > lead.minPriceCents && <small> 起</small>}
                  </strong>
                  {lead.subtitle && <span className="lm-offer-sub">{lead.subtitle}</span>}
                </div>
                {leadSoldOut ? (
                  <Link className="lm-btn lm-offer-cta" to={`/products/${lead.id}`}>
                    暂时售罄 · 查看详情 <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                ) : singleSku ? (
                  <button
                    type="button"
                    className="lm-btn lm-offer-cta"
                    disabled={authLoading || quickAdd.busy}
                    onClick={handleQuickAdd}
                  >
                    <ShoppingBag size={14} aria-hidden="true" />
                    {quickAdd.busy
                      ? "加入中…"
                      : `加入购物袋 · ${singleSku.specSummary} · ${money(singleSku.priceCents)}`}
                  </button>
                ) : (
                  <Link className="lm-btn lm-offer-cta" to={`/products/${lead.id}`}>
                    选择规格后购买 <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                )}
              </>
            ) : leadRes.error ? (
              <ResourceState error={leadRes.error} retry={leadRes.reload} />
            ) : (
              <span className="lm-muted">
                {leadRes.loading ? "正在加载热销单品…" : "浏览落木全部在售日常器物"}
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
                      {coupon.minOrderCents > 0 ? `满 ${money(coupon.minOrderCents)}` : "无门槛"}
                      {coupon.maxDiscountCents !== null && ` · 最高减 ${money(coupon.maxDiscountCents)}`}
                      {" · 至 "}
                      {date(coupon.endsAt)}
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

      <section className="lm-home-band" aria-label="其余在售商品">
        <SectionHeading title="其余在售商品" to="/products" />
        <p className="lm-section-note">上方主题与货架之外的在售商品，可直接进入目录继续筛选。</p>
        <ResourceState {...catalog} retry={catalog.reload} />
        {catalog.data &&
          (moreItems.length > 0 ? (
            <ProductsGrid products={moreItems} eager />
          ) : (
            <Empty title="其余商品已在上方展示" />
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

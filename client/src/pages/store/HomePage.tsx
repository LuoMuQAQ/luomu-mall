import { useState } from "react";
import { ArrowRight, Check, Copy, ShoppingBag } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { api, useAction, useResource } from "../../lib/api";
import { money } from "../../lib/format";
import { ProductsGrid, SectionHeading, useCopyCoupon } from "./ProductCard";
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
  const { user, loading: authLoading, loginHref, refreshCart, coupons, couponResource } = useStore();
  const navigate = useNavigate();
  const [sort, setSort] = useState<HomeSort>("sales");
  const leadRes = useResource<Page<ProductSummary>>("/catalog/products?sort=sales&pageSize=1");
  const shelf = useResource<Page<ProductSummary>>(`/catalog/products?sort=${sort}&pageSize=8`);
  const discover = useResource<Page<ProductSummary>>("/catalog/products?sort=default&pageSize=16");
  const copy = useCopyCoupon();
  const quickAdd = useAction();

  const lead = leadRes.data?.items[0];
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
      <section className="lm-offer-bar" aria-label="今日主推与可用优惠券">
        <div className="lm-offer-lead">
          {lead ? (
            <>
              <div className="lm-offer-info">
                <span className="lm-offer-tag">今日热销</span>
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
                className="lm-btn primary lm-offer-cta"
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

        <div className="lm-offer-coupons" aria-label="商城可用优惠券">
          {couponResource.error && <Feedback error={couponResource.error} />}
          {coupons.slice(0, 3).map((coupon) => {
            const isCopied = copy.copied === coupon.code;
            return (
              <div className="lm-voucher" key={coupon.code}>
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
              </div>
            );
          })}
        </div>
      </section>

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

      <section className="lm-shelf-section" aria-labelledby="home-catalog-title">
        <div className="lm-shelf-head">
          <div className="lm-shelf-title-row">
            <h1 id="home-catalog-title">全部在售精选</h1>
            <Link className="lm-section-more lm-mobile-more" to={`/products?sort=${sort}`}>
              查看全部 <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
          <div className="lm-shelf-controls">
            <div className="lm-sort-pills" role="group" aria-label="首页商品排序">
              {homeSorts.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="lm-pill"
                  aria-pressed={sort === item.value}
                  onClick={() => setSort(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <Link className="lm-section-more lm-desktop-more" to={`/products?sort=${sort}`}>
              查看全部 <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
        </div>

        <ResourceState {...shelf} retry={shelf.reload} />
        {shelf.data &&
          (shelf.data.items.length > 0 ? (
            <ProductsGrid products={shelf.data.items} eager />
          ) : (
            <Empty title="暂无在售商品" />
          ))}
      </section>

      <section className="lm-home-band" aria-labelledby="home-more-title">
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

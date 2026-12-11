import { ArrowRight, ChevronRight, Grid2X2, Ticket } from "lucide-react";
import { Link } from "react-router";
import { useResource } from "../../lib/api";
import { date, money } from "../../lib/format";
import { CatalogHeading, categoryIcons, ProductsGrid, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, ProductImage, ResourceState } from "./StoreUI";
import type { Page, ProductSummary } from "./types";

export function HomePage() {
  const { categories, coupons, categoryResource, couponResource } = useStore();
  const sales = useResource<Page<ProductSummary>>("/catalog/products?sort=sales&pageSize=8");
  const ratings = useResource<Page<ProductSummary>>("/catalog/products?sort=rating&pageSize=4");
  const copy = useCopyCoupon();
  const lead = sales.data?.items[0];
  const categoriesOnHome = categories.filter(({ parentId }) => parentId === null);
  const leadHref = lead ? `/products/${lead.id}` : "/products";

  return <div className="store-container store-home">
    <section aria-labelledby="store-home-title" className="store-hero">
      <div className="store-hero-copy">
        <h1 id="store-home-title">简洁实用的<br />日常生活百货</h1>
        <div className="store-hero-summary"><p>{lead?.subtitle ? `${lead.title}：${lead.subtitle}` : "从桌面到出行，挑选适合每天使用的器物。"}</p><span className="store-hero-shipping">全场免运费。</span></div>
        <div className="store-actions"><Link className="store-button primary" to={leadHref}>立即选购 <ArrowRight size={16} /></Link>
          <Link className="store-button" to="/products">浏览全部商品</Link></div>
      </div>
      {lead ? <Link to={leadHref} className="store-hero-product" aria-label={`查看热销商品 ${lead.title}`}>
        <ProductImage src={lead.coverUrl} eager />
        <div><strong>{lead.title}</strong><span>{lead.brand && `${lead.brand} · `}{lead.categoryName}</span><b className="store-price">{money(lead.minPriceCents)}{lead.maxPriceCents > lead.minPriceCents && <small> 起</small>}</b></div>
        <ChevronRight className="store-hero-arrow" size={20} />
      </Link> : <div className="store-hero-product store-hero-state">{!sales.data ? <ResourceState {...sales} retry={sales.reload} /> : <p>暂未上架商品，欢迎稍后再来。</p>}</div>}
    </section>
    <nav aria-label="按品类逛商城" className="store-category-strip">
      <ResourceState {...categoryResource} retry={categoryResource.reload} />
      {categoriesOnHome.map(({ id, slug, name }) => {
        const Icon = categoryIcons[slug] ?? Grid2X2;
        return <Link to={`/products?categoryId=${id}`} key={id}><Icon size={20} /><span>{name}</span><ChevronRight size={15} /></Link>;
      })}
    </nav>
    <section className="store-coupons" aria-label="商城可用优惠券">
      <ResourceState {...couponResource} retry={couponResource.reload} />
      {coupons.slice(0, 3).map((coupon) => <article className="store-coupon" key={coupon.code}>
        <Ticket size={20} aria-hidden="true" />
        <div><strong>{couponValue(coupon)}</strong><p>满 {money(coupon.minOrderCents)} 可用{coupon.maxDiscountCents !== null && ` · 最高减 ${money(coupon.maxDiscountCents)}`}</p>
          <small>有效至 {date(coupon.endsAt)}</small></div>
        <div className="store-coupon-copy"><code>{coupon.code}</code><button type="button" disabled={copy.busy} className="store-button" onClick={() => copy.copy(coupon.code)}>{copy.copied === coupon.code ? "已复制" : "复制券码"}</button></div>
      </article>)}
      <Feedback notice={copy.copied ? `${copy.copied} 已复制，结算页可用。` : undefined} error={copy.error} />
    </section>
    <section className="store-home-section"><CatalogHeading title="热销精选" to="/products?sort=sales" />
      <ResourceState {...sales} retry={sales.reload} />
      {sales.data && (sales.data.items.length ? <ProductsGrid products={sales.data.items} eager /> : <Empty title="暂无在售商品" />)}
    </section>
    <section className="store-home-section"><CatalogHeading title="高分好评" to="/products?sort=rating" />
      <ResourceState {...ratings} retry={ratings.reload} />
      {ratings.data && (ratings.data.items.some(({ reviewCount }) => reviewCount > 0) ? <ProductsGrid products={ratings.data.items.filter(({ reviewCount }) => reviewCount > 0)} eager /> : <Empty title="暂无已评分商品" />)}
    </section>
  </div>;
}

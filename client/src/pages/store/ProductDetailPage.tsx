import { useState } from "react";
import { ChevronRight, ShoppingBag, Ticket } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { api, useAction, useResource } from "../../lib/api";
import { date, money, number } from "../../lib/format";
import { FavoriteButton, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, Pagination, ProductImage, Quantity, Rating, ResourceState, ReviewPhotos } from "./StoreUI";
import type { Page, ProductDetail, Review } from "./types";

interface ProductReviews extends Page<Review & { nickname: string }> {
  distribution: { rating: number; count: number }[];
}

function Reviews({ product }: { product: ProductDetail }) {
  const [page, setPage] = useState(1);
  const reviews = useResource<ProductReviews>(`/catalog/products/${product.id}/reviews?page=${page}&pageSize=10`);
  return <section className="store-reviews" aria-labelledby="product-reviews-title">
    <div className="store-section-heading"><h2 id="product-reviews-title">顾客评价</h2><span className="store-muted">{number(reviews.data?.total ?? product.reviewCount)} 条评价</span></div>
    <ResourceState {...reviews} retry={reviews.reload} />
    {reviews.data && (reviews.data.total ? <>
      <div className="store-rating-summary">
        <div><strong>{product.avgRating.toFixed(1)}</strong><Rating value={product.avgRating} /><span>综合评分</span></div>
        <div className="store-rating-spread">{[...reviews.data.distribution].reverse().map(({ rating, count }) => <div key={rating}>
          <span>{rating} 星</span><meter min={0} max={reviews.data!.total} value={count} aria-label={`${rating} 星评价占比`} /><span>{number(count)}</span>
        </div>)}</div>
      </div>
      {reviews.data.items.map((review) => <article key={review.id} className="store-review">
        <header><strong>{review.nickname}</strong><Rating value={review.rating} /><time dateTime={review.createdAt}>{date(review.createdAt)}</time></header>
        <p className="store-muted">购买规格：{review.specSummary}</p><p className="store-review-copy">{review.content}</p>
        <ReviewPhotos images={review.images} />
        {review.adminReply && <div className="store-review-reply"><div><strong>商家回复</strong> <time>{date(review.repliedAt)}</time></div><p>{review.adminReply}</p></div>}
      </article>)}
      <Pagination page={page} totalPages={reviews.data.totalPages} onChange={setPage} />
    </> : <Empty title="暂无顾客评价" />)}
  </section>;
}

function ProductView({ product }: { product: ProductDetail }) {
  const { user, loading, loginHref, refreshCart, coupons } = useStore();
  const navigate = useNavigate();
  const [skuId, setSkuId] = useState<number>();
  const [quantity, setQuantity] = useState(1);
  const [photo, setPhoto] = useState(0);
  const [showCoupons, setShowCoupons] = useState(false);
  const action = useAction();
  const copy = useCopyCoupon();
  const sku = product.skus.find(({ id, stock }) => id === skuId && stock > 0) ?? product.skus.find(({ stock }) => stock > 0);
  const priceSku = sku ?? product.skus[0];
  const pictures = [...new Set([product.coverUrl, ...(product.gallery ?? [])].filter((src): src is string => Boolean(src)))];
  const attributes = { ...product.attributes, ...sku?.specs };
  const skuLabel = sku ? sku.stock <= 10 ? `仅剩 ${number(sku.stock)} 件` : `库存 ${number(sku.stock)} 件` : "暂时售罄";

  function buy(immediate: boolean) {
    if (!sku || !sku.stock) return;
    if (!user) { navigate(loginHref); return; }
    void action.run(async () => {
      const item = await api<{ id: number }>("/cart/items", {
        method: "POST", json: { skuId: sku.id, quantity, ...(immediate && { selected: true }) },
      });
      void refreshCart();
      if (immediate) navigate(`/checkout?items=${item.id}`);
    }, immediate ? "" : "已加入购物车。");
  }

  return <>
    <nav className="store-breadcrumb" aria-label="面包屑">
      <Link to="/">首页</Link><ChevronRight size={14} /><Link to={`/products?categoryId=${product.categoryId}`}>{product.categoryName}</Link><ChevronRight size={14} /><span aria-current="page">{product.title}</span>
    </nav>
    <div className="store-detail-grid">
      <div>
        <div className="store-detail-image"><ProductImage src={pictures[photo]} alt={product.title} eager /></div>
        {pictures.length > 1 && <div className="store-thumbnails" aria-label="商品图集">
          {pictures.map((src, index) => <button key={src} type="button" aria-pressed={index === photo} aria-label={`查看商品图 ${index + 1}`} onClick={() => setPhoto(index)}><ProductImage src={src} /></button>)}
        </div>}
      </div>
      <section className="store-detail-info" aria-label="商品购买信息">
        <h1>{product.title}</h1>
        {product.subtitle && <p className="store-detail-subtitle">{product.subtitle}</p>}
        <div className="store-detail-meta"><span>{product.brand && `${product.brand} · `}{product.spuCode}</span><span>已售 {number(product.salesCount)}</span>
          {product.reviewCount > 0 ? <a href="#product-reviews-title"><Rating value={product.avgRating} /> ({number(product.reviewCount)} 条)</a> : <span>暂无评分</span>}</div>
        <div className="store-detail-price">
          <div>{priceSku && <strong className="store-price">{money(priceSku.priceCents)}</strong>}
            {priceSku?.originalPriceCents != null && priceSku.originalPriceCents > priceSku.priceCents && <del>{money(priceSku.originalPriceCents)}</del>}</div>
          <div><span>全场免运费</span>{coupons.length > 0 && <button type="button" className="store-text-button" aria-expanded={showCoupons} onClick={() => setShowCoupons(!showCoupons)}><Ticket size={16} /> 查看可用优惠券</button>}</div>
          {showCoupons && <ul className="store-detail-coupons">{coupons.map((coupon) => <li key={coupon.code}>
            <span>{couponValue(coupon)} · 满 {money(coupon.minOrderCents)} 可用</span>
            <button type="button" className="store-button" disabled={copy.busy} onClick={() => copy.copy(coupon.code)}>{copy.copied === coupon.code ? "已复制" : coupon.code}</button>
          </li>)}</ul>}
          <Feedback notice={copy.copied ? `${copy.copied} 已复制，结算页可用。` : undefined} error={copy.error} />
        </div>
        <fieldset className="store-sku-options"><legend>选择规格</legend>
          <div className="store-actions">{product.skus.map((option) => <button type="button" key={option.id} className="store-chip" disabled={option.stock <= 0 || action.busy}
            aria-pressed={sku?.id === option.id} onClick={() => { setSkuId(option.id); setQuantity(1); }}>{option.specSummary}{option.stock <= 0 && " · 售罄"}</button>)}</div>
        </fieldset>
        <div className="store-stock"><Quantity key={sku?.id} value={quantity} max={sku?.stock ?? 0} onChange={setQuantity} disabled={!sku || action.busy} />
          <span role="status" className={sku && sku.stock > 10 ? "store-muted" : "stock-low"}>{skuLabel}{sku && ` · ${sku.skuCode}`}</span></div>
        <div className="store-actions store-buy-actions">
          <button type="button" className="store-button primary" disabled={!sku || loading || action.busy} onClick={() => buy(false)}><ShoppingBag size={18} /> 加入购物车</button>
          <button type="button" className="store-button" disabled={!sku || loading || action.busy} onClick={() => buy(true)}>立即购买</button>
          <FavoriteButton id={product.id} labeled />
        </div>
        <Feedback error={action.error} notice={action.notice} />
      </section>
    </div>
    <section className="store-product-description" aria-labelledby="product-description-title">
      <h2 id="product-description-title">商品详情</h2>{product.description && <p>{product.description}</p>}
      {Object.keys(attributes).length > 0 && <dl className="store-attributes">{Object.entries(attributes).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
    </section>
    <Reviews product={product} />
  </>;
}

export function ProductDetailPage() {
  const { id } = useParams();
  const valid = id && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const product = useResource<ProductDetail>(valid ? `/catalog/products/${id}` : null);
  return <div className="store-container store-page store-product-detail">
    {!valid ? <Empty title="商品不存在"><Link className="store-button" to="/products">返回商品列表</Link></Empty> : <>
      <ResourceState {...product} retry={product.reload} />
      {product.data && <ProductView key={product.data.id} product={product.data} />}
    </>}
  </div>;
}

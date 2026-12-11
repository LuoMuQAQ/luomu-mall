import { useState } from "react";
import { Check, ChevronRight, Copy, ShoppingBag, Ticket } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router";
import { api, newSubmissionKey, query, useAction, useResource } from "../../lib/api";
import { date, money, number } from "../../lib/format";
import { markCheckoutBegin } from "./checkoutStorage";
import { FavoriteButton, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import {
  couponValue,
  Empty,
  Feedback,
  Pagination,
  ProductImage,
  Quantity,
  Rating,
  ResourceState,
  ReviewPhotos,
} from "./StoreUI";
import type { Page, ProductDetail, Review, Sku } from "./types";

const swatches: Record<string, string> = {
  岩灰: "#6b6f76",
  米白: "#efe6d4",
  墨黑: "#232327",
  白色: "#ffffff",
  黑色: "#171717",
  灰色: "#9a9da3",
  蓝色: "#31597f",
  绿色: "#4d7a52",
  红色: "#a33b32",
  棕色: "#7a5636",
  粉色: "#e3a7b8",
  黄色: "#d9b441",
};

/** 有可靠颜色对应时给出色样，避免凭空猜测未知的规格配色。 */
function skuSwatch(sku: Sku): string | undefined {
  const values = [...Object.values(sku.specs), sku.specSummary];
  return values.map((value) => swatches[value.trim()]).find(Boolean);
}

interface ProductReviews extends Page<Review & { nickname: string }> {
  distribution: { rating: number; count: number }[];
}

function ReviewsSection({ product }: { product: ProductDetail }) {
  const [page, setPage] = useState(1);
  const reviews = useResource<ProductReviews>(
    `/catalog/products/${product.id}/reviews?page=${page}&pageSize=10`,
    { keepPreviousData: true },
  );

  return (
    <section className="lm-detail-section" aria-labelledby="product-reviews-title">
      <div className="lm-section-head">
        <h2 id="product-reviews-title">顾客评价</h2>
        <span className="lm-muted">{number(reviews.data?.total ?? product.reviewCount)} 条评价</span>
      </div>
      <ResourceState {...reviews} retry={reviews.reload} />
      {reviews.data &&
        (reviews.data.total > 0 ? (
          <>
            <div className="lm-rating-overview">
              <div className="lm-rating-big">
                <strong>{product.avgRating.toFixed(1)}</strong>
                <Rating value={product.avgRating} />
                <span>综合评分</span>
              </div>
              <div className="lm-rating-bars">
                {[...reviews.data.distribution].reverse().map(({ rating, count }) => (
                  <div key={rating}>
                    <span>{rating} 星</span>
                    <meter
                      min={0}
                      max={reviews.data!.total}
                      value={count}
                      aria-label={`${rating} 星评价占比`}
                    />
                    <span>{number(count)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lm-review-list">
              {reviews.data.items.map((review) => (
                <article key={review.id} className="lm-review-item">
                  <header className="lm-review-head">
                    <strong>{review.nickname}</strong>
                    <Rating value={review.rating} />
                    <span className="lm-muted">{review.specSummary}</span>
                    <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
                  </header>
                  <p className="lm-review-body">{review.content}</p>
                  <ReviewPhotos images={review.images} />
                  {review.adminReply && (
                    <div className="lm-review-reply">
                      <div>
                        <strong>商家回复</strong>
                        {review.repliedAt && <time>{date(review.repliedAt)}</time>}
                      </div>
                      <p>{review.adminReply}</p>
                    </div>
                  )}
                </article>
              ))}
            </div>
            <Pagination page={page} totalPages={reviews.data.totalPages} onChange={setPage} />
          </>
        ) : (
          <Empty title="暂无顾客评价">
            <p>确认收货后即可在订单详情中分享使用体验。</p>
          </Empty>
        ))}
    </section>
  );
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

  const sku =
    product.skus.find(({ id, stock }) => id === skuId && stock > 0) ??
    product.skus.find(({ stock }) => stock > 0);
  const priceSku = sku ?? product.skus[0];
  const pictures = [
    ...new Set([product.coverUrl, ...(product.gallery ?? [])].filter((src): src is string => Boolean(src))),
  ];
  const attributes = {
    ...product.attributes,
    ...sku?.specs,
    ...(sku ? { "SKU 编码": sku.skuCode } : {}),
  };
  const stockNote = sku
    ? sku.stock <= 10
      ? `仅剩 ${number(sku.stock)} 件`
      : `库存充足（${number(sku.stock)} 件）`
    : "暂时售罄";

  function buy(immediate: boolean) {
    if (!sku || !sku.stock) return;
    const targetQuantity = Math.max(1, Math.min(quantity, sku.stock, 999));
    if (immediate) {
      // 每次明确点击「立即购买」都开启一次新的购买尝试，即使 SKU 与件数完全相同。
      const submission = newSubmissionKey();
      // 标记本标签页刚发起的新购买：登录回跳或刷新后不应把结算页误判成恢复链接。
      markCheckoutBegin(submission, user?.id);
      const checkoutUrl =
        "/checkout" +
        query({ skuId: sku.id, quantity: targetQuantity, submission });
      if (!user) {
        navigate("/login" + query({ redirect: checkoutUrl }));
        return;
      }
      navigate(checkoutUrl);
      return;
    }
    if (!user) {
      navigate(loginHref);
      return;
    }
    void action.run(async () => {
      await api<{ id: number }>("/cart/items", {
        method: "POST",
        json: { skuId: sku.id, quantity: targetQuantity },
      });
      await refreshCart();
    }, "已加入购物袋。");
  }

  return (
    <>
      <nav className="lm-breadcrumb" aria-label="面包屑导航">
        <Link to="/">首页</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <Link to={`/products?categoryId=${product.categoryId}`}>{product.categoryName}</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span aria-current="page">{product.title}</span>
      </nav>

      <div className="lm-detail-layout">
        <div className="lm-detail-gallery">
          <div className="lm-detail-stage">
            <ProductImage src={pictures[photo]} alt={product.title} eager />
          </div>
          {pictures.length > 1 && (
            <div className="lm-detail-thumbs" aria-label="商品图集">
              {pictures.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  aria-pressed={index === photo}
                  aria-label={`查看商品图 ${index + 1}`}
                  onClick={() => setPhoto(index)}
                >
                  <ProductImage src={src} />
                </button>
              ))}
            </div>
          )}
        </div>

        <section className="lm-detail-buy" aria-label="商品购买信息">
          <h1>{product.title}</h1>
          {product.subtitle && <p className="lm-detail-sub">{product.subtitle}</p>}

          <div className="lm-detail-meta">
            {product.brand && <span>{product.brand}</span>}
            <span>已售 {number(product.salesCount)}</span>
            {product.reviewCount > 0 ? (
              <a href="#product-reviews-title">
                <Rating value={product.avgRating} /> ({number(product.reviewCount)} 条评价)
              </a>
            ) : (
              <span>暂无评分</span>
            )}
          </div>

          <div className="lm-detail-price-box">
            <div className="lm-detail-price-row">
              {priceSku && <strong className="lm-price lm-price-lg">{money(priceSku.priceCents)}</strong>}
              {priceSku?.originalPriceCents != null &&
                priceSku.originalPriceCents > priceSku.priceCents && (
                  <del>{money(priceSku.originalPriceCents)}</del>
                )}
            </div>
            <div className="lm-detail-perks">
              <span>全场免运费</span>
              {coupons.length > 0 && (
                <button
                  type="button"
                  className="lm-text-btn"
                  aria-expanded={showCoupons}
                  onClick={() => setShowCoupons((open) => !open)}
                >
                  <Ticket size={15} aria-hidden="true" />
                  {showCoupons ? "收起可用优惠券" : `查看可用优惠券（${coupons.length}）`}
                </button>
              )}
            </div>
            {showCoupons && (
              <ul className="lm-detail-coupons">
                {coupons.map((coupon) => (
                  <li key={coupon.code}>
                    <span>
                      <strong className="lm-price">{couponValue(coupon)}</strong>
                      {coupon.maxDiscountCents !== null && `（最高减 ${money(coupon.maxDiscountCents)}）`}
                      {" · "}
                      {coupon.title} ·{" "}
                      {coupon.minOrderCents ? `满 ${money(coupon.minOrderCents)} 可用` : "无门槛"} · 至{" "}
                      {date(coupon.endsAt)}
                    </span>
                    <button
                      type="button"
                      className="lm-voucher-btn"
                      disabled={copy.busy}
                      onClick={() => copy.copy(coupon.code)}
                    >
                      {copy.copied === coupon.code ? (
                        <>
                          <Check size={12} aria-hidden="true" /> 已复制
                        </>
                      ) : (
                        <>
                          <Copy size={12} aria-hidden="true" /> {coupon.code}
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <Feedback
              notice={copy.copied ? `${copy.copied} 已复制，结算页可用。` : undefined}
              error={copy.error}
            />
          </div>

          <fieldset className="lm-sku-group">
            <legend>
              选择规格{sku ? <span className="lm-sku-selected">：已选 {sku.specSummary}</span> : "：暂无可选规格"}
            </legend>
            <div className="lm-actions">
              {product.skus.map((option) => {
                const selected = sku?.id === option.id;
                const swatch = skuSwatch(option);
                return (
                  <button
                    type="button"
                    key={option.id}
                    className={option.stock <= 0 ? "lm-sku-btn is-soldout" : "lm-sku-btn"}
                    disabled={option.stock <= 0 || action.busy}
                    aria-pressed={selected}
                    onClick={() => {
                      setSkuId(option.id);
                      setQuantity(1);
                    }}
                  >
                    {selected && <Check size={14} aria-hidden="true" />}
                    {swatch && (
                      <span className="lm-sku-swatch" style={{ backgroundColor: swatch }} aria-hidden="true" />
                    )}
                    <span>{option.specSummary}</span>
                    {option.stock <= 0 && <span className="lm-sku-soldout">售罄</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="lm-detail-qty-row">
            <Quantity
              key={sku?.id}
              value={quantity}
              max={sku?.stock ?? 0}
              onChange={setQuantity}
              disabled={!sku || action.busy}
            />
            <span role="status" className={sku && sku.stock > 10 ? "lm-muted" : "lm-stock-warn"}>
              {stockNote}
              {sku && quantity > 1 && ` · 合计 ${money(sku.priceCents * quantity)}`}
            </span>
          </div>

          <div className="lm-actions lm-detail-cta">
            <button
              type="button"
              className="lm-btn primary lm-btn-lg"
              disabled={!sku || loading || action.busy}
              onClick={() => buy(false)}
            >
              <ShoppingBag size={17} aria-hidden="true" /> 加入购物袋
            </button>
            <button
              type="button"
              className="lm-btn lm-btn-lg"
              disabled={!sku || loading || action.busy}
              onClick={() => buy(true)}
            >
              立即购买
            </button>
            <FavoriteButton id={product.id} labeled />
          </div>

          <Feedback error={action.error} notice={action.notice} />

          <dl className="lm-detail-assurances">
            <div>
              <dt>配送运费</dt>
              <dd>全场免运费，下单后为你保留库存 30 分钟</dd>
            </div>
            <div>
              <dt>会员折扣</dt>
              <dd>白银满 ¥500 享 98 折 · 黄金满 ¥2,000 享 95 折</dd>
            </div>
            <div>
              <dt>评价机制</dt>
              <dd>确认收货后支持星级评分与最多 5 张晒图</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="lm-detail-section" aria-labelledby="product-description-title">
        <h2 id="product-description-title">商品详情与规格</h2>
        {product.description && <p className="lm-detail-desc">{product.description}</p>}
        {Object.keys(attributes).length > 0 && (
          <dl className="lm-spec-table">
            {Object.entries(attributes).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <ReviewsSection product={product} />
    </>
  );
}

export function ProductDetailPage() {
  const { id } = useParams();
  const valid = id && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const productId = valid ? Number(id) : undefined;
  const product = useResource<ProductDetail>(valid ? `/catalog/products/${id}` : null);
  const matched = Boolean(product.data && product.data.id === productId);
  return (
    <div className="lm-container lm-page lm-detail-page">
      {!valid ? (
        <Empty title="商品不存在">
          <Link className="lm-btn primary" to="/products">
            返回商品列表
          </Link>
        </Empty>
      ) : (
        <>
          <ResourceState
            loading={product.loading}
            error={product.error}
            retry={product.reload}
          />
          {matched && product.data && (
            <ProductView key={product.data.id} product={product.data} />
          )}
        </>
      )}
    </div>
  );
}

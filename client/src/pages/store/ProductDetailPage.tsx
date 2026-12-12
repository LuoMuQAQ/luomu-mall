import { useEffect, useRef, useState } from "react";
import {
  BadgePercent,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  MessageSquare,
  ShoppingBag,
  Ticket,
  Truck,
} from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { api, newSubmissionKey, query, useAction, useResource } from "../../lib/api";
import { date, money, number } from "../../lib/format";
import { ProductPhoto } from "../../components/ProductPhoto";
import { markCheckoutBegin } from "./checkoutStorage";
import { FavoriteButton, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import {
  couponValue,
  Empty,
  Feedback,
  Pagination,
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

interface RestoredPick {
  skuId?: number;
  quantity: number;
  notice: string;
}

/**
 * 登录回跳时按商品与规格校验恢复选择：只接受当前商品、仍然有货的 SKU，
 * 数量夹在 1–999 与库存之间。失败的恢复会给出说明，不静默套用。
 */
function readRestoredPick(params: URLSearchParams, product: ProductDetail): RestoredPick | null {
  if (!params.has("pick")) return null;
  const pickId = Number(params.get("pick"));
  const skuId = Number(params.get("sku"));
  const rawQuantity = Number(params.get("qty"));
  if (!Number.isSafeInteger(pickId) || pickId !== product.id) {
    return { quantity: 1, notice: "登录回跳的商品与当前页面不一致，请重新选择规格。" };
  }
  const sku = product.skus.find((option) => option.id === skuId);
  if (!sku || sku.stock <= 0 || !Number.isSafeInteger(rawQuantity) || rawQuantity < 1) {
    return { quantity: 1, notice: "登录前的规格或数量已不可用，请重新选择后再加入购物袋。" };
  }
  const quantity = Math.min(rawQuantity, sku.stock, 999);
  return {
    skuId: sku.id,
    quantity,
    notice: `已恢复登录前的选择：${sku.specSummary} × ${quantity}。确认后点「加入购物袋」。`,
  };
}

function ReviewsSection({ product }: { product: ProductDetail }) {
  const [page, setPage] = useState(1);
  const reviews = useResource<ProductReviews>(
    `/catalog/products/${product.id}/reviews?page=${page}&pageSize=10`,
    { keepPreviousData: true },
  );
  const total = reviews.data?.total ?? product.reviewCount;

  return (
    <section className="dtl-section" aria-labelledby="product-reviews-title">
      <div className="dtl-section-head">
        <h2 id="product-reviews-title">购买评价</h2>
        <span className="dtl-section-note">
          {reviews.data ? (total > 0 ? `${number(total)} 条评价` : "暂无评价") : "评价载入中"}
        </span>
      </div>
      <ResourceState {...reviews} retry={reviews.reload} />
      {reviews.data &&
        (total > 0 ? (
          <>
            <div className="dtl-rating-overview">
              <div className="dtl-rating-big">
                <strong>{product.avgRating.toFixed(1)}</strong>
                <Rating value={product.avgRating} />
                <span>综合评分</span>
              </div>
              <div className="dtl-rating-bars">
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

            <div className="dtl-review-list">
              {reviews.data.items.map((review) => (
                <article key={review.id} className="dtl-review">
                  <header className="dtl-review-head">
                    <strong>{review.nickname}</strong>
                    <Rating value={review.rating} />
                    <span className="dtl-review-spec">{review.specSummary}</span>
                    <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
                  </header>
                  <p className="dtl-review-body">{review.content}</p>
                  <ReviewPhotos images={review.images} />
                  {review.adminReply && (
                    <div className="dtl-review-reply">
                      <div className="dtl-reply-head">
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
          <div className="dtl-reviews-empty">
            <MessageSquare size={20} aria-hidden="true" />
            <div>
              <strong>还没有顾客评价</strong>
              <p>确认收货后，可以在订单详情里分享使用体验与晒图。</p>
            </div>
          </div>
        ))}
    </section>
  );
}

function ProductView({ product }: { product: ProductDetail }) {
  const { user, loading, refreshCart, coupons } = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [restored] = useState(() => readRestoredPick(params, product));
  const [skuId, setSkuId] = useState<number | undefined>(restored?.skuId);
  const [quantity, setQuantity] = useState(restored?.quantity ?? 1);
  const [restoreNotice, setRestoreNotice] = useState(restored?.notice ?? "");
  const [photo, setPhoto] = useState(0);
  const [showCoupons, setShowCoupons] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const action = useAction();
  const copy = useCopyCoupon();

  // 回跳参数只用于恢复一次选择；清掉它们但保留路径上的其他筛选与定位。
  useEffect(() => {
    if (!params.has("pick") && !params.has("sku") && !params.has("qty")) return;
    const next = new URLSearchParams(params);
    for (const key of ["pick", "sku", "qty"]) next.delete(key);
    setParams(next, { replace: true });
  }, [params, setParams]);

  // 接近页面底部时收起移动端购买栏，避免遮住页脚。
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => setAtEnd(entries[0]?.isIntersecting ?? false),
      { rootMargin: "0px 0px -40px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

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

  function chooseSku(option: Sku) {
    setSkuId(option.id);
    setQuantity(1);
    setRestoreNotice("");
    action.clear();
  }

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
      // 登录前把当前商品、规格与数量编码进回跳地址；回跳后由详情页校验恢复，等顾客确认再写入。
      const next = new URLSearchParams(location.search);
      next.set("pick", String(product.id));
      next.set("sku", String(sku.id));
      next.set("qty", String(targetQuantity));
      const redirect = location.pathname + (next.size ? `?${next}` : "") + location.hash;
      navigate("/login" + query({ redirect }));
      return;
    }
    setRestoreNotice("");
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
      <nav className="lm-breadcrumb dtl-breadcrumb" aria-label="面包屑导航">
        <Link to="/">首页</Link>
        <ChevronRight size={13} aria-hidden="true" />
        <Link to={`/products?categoryId=${product.categoryId}`}>{product.categoryName}</Link>
        <ChevronRight size={13} aria-hidden="true" />
        <span aria-current="page">{product.title}</span>
      </nav>

      <div className="lm-detail-layout dtl-layout">
        <div className="lm-detail-gallery dtl-gallery">
          <div className="lm-detail-stage dtl-stage">
            <ProductPhoto
              product={{ spuCode: product.spuCode, coverUrl: pictures[photo] ?? product.coverUrl }}
              eager
            />
          </div>
          {pictures.length > 1 && (
            <div className="lm-detail-thumbs dtl-thumbs" role="group" aria-label="商品图集">
              {pictures.map((src, index) => (
                <button
                  key={src}
                  type="button"
                  aria-pressed={index === photo}
                  aria-label={`查看商品图 ${index + 1}`}
                  onClick={() => setPhoto(index)}
                >
                  <ProductPhoto product={{ spuCode: product.spuCode, coverUrl: src }} />
                </button>
              ))}
            </div>
          )}
        </div>

        <section className="lm-detail-buy dtl-buy" aria-label="商品购买信息">
          <header className="dtl-title">
            <p className="dtl-kicker">
              <span>{product.categoryName}</span>
              {product.brand && <span>{product.brand}</span>}
            </p>
            <h1>{product.title}</h1>
            {product.subtitle && <p className="dtl-sub">{product.subtitle}</p>}
          </header>

          <div className="dtl-price-block">
            <div className="dtl-price-row">
              {priceSku && <strong className="lm-price dtl-price">{money(priceSku.priceCents)}</strong>}
              {priceSku?.originalPriceCents != null && priceSku.originalPriceCents > priceSku.priceCents && (
                <del className="dtl-was">{money(priceSku.originalPriceCents)}</del>
              )}
            </div>
            <div className="dtl-meta">
              {product.reviewCount > 0 ? (
                <a className="dtl-rating-link" href="#product-reviews-title">
                  <Rating value={product.avgRating} />
                  <span>{number(product.reviewCount)} 条评价</span>
                </a>
              ) : (
                <span className="dtl-no-rating">暂无评价</span>
              )}
              <span>已售 {number(product.salesCount)}</span>
            </div>
          </div>

          {restoreNotice && (
            <p className="dtl-restore" role="status">
              <Check size={15} aria-hidden="true" />
              <span>{restoreNotice}</span>
            </p>
          )}

          <div className="dtl-offers">
            <div className="dtl-offer-line">
              <Truck size={16} aria-hidden="true" />
              <span>全场免运费</span>
              <span className="dtl-offer-note">下单后为你保留库存 30 分钟</span>
            </div>
            {coupons.length > 0 && (
              <div className="dtl-coupon">
                <button
                  type="button"
                  className="dtl-coupon-toggle"
                  aria-expanded={showCoupons}
                  onClick={() => setShowCoupons((open) => !open)}
                >
                  <Ticket size={16} aria-hidden="true" />
                  {showCoupons ? "收起可用优惠券" : `查看可用优惠券（${coupons.length}）`}
                  <ChevronDown
                    className={showCoupons ? "dtl-coupon-caret is-open" : "dtl-coupon-caret"}
                    size={15}
                    aria-hidden="true"
                  />
                </button>
                {showCoupons && (
                  <ul className="dtl-coupons">
                    {coupons.map((coupon) => (
                      <li key={coupon.code}>
                        <span className="dtl-coupon-copy">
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
              </div>
            )}
            <Feedback
              notice={copy.copied ? `${copy.copied} 已复制，结算页可用。` : undefined}
              error={copy.error}
            />
          </div>

          <fieldset className="dtl-specs">
            <legend>
              选择规格
              <span className="dtl-spec-selected">{sku ? `已选 ${sku.specSummary}` : "暂无可选规格"}</span>
            </legend>
            <div className="dtl-spec-list">
              {product.skus.map((option) => {
                const selected = sku?.id === option.id;
                const swatch = skuSwatch(option);
                const soldOut = option.stock <= 0;
                return (
                  <button
                    type="button"
                    key={option.id}
                    className={soldOut ? "dtl-spec is-soldout" : "dtl-spec"}
                    disabled={soldOut || action.busy}
                    aria-pressed={selected}
                    onClick={() => chooseSku(option)}
                  >
                    {selected && <Check size={15} aria-hidden="true" />}
                    {swatch && (
                      <span
                        className="dtl-swatch"
                        style={{ backgroundColor: swatch }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="dtl-spec-name">{option.specSummary}</span>
                    {soldOut && <span className="dtl-spec-out">售罄</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="dtl-qty">
            <div className="dtl-qty-main">
              <Quantity
                key={sku?.id}
                value={quantity}
                max={sku?.stock ?? 0}
                onChange={setQuantity}
                disabled={!sku || action.busy}
              />
              <span role="status" className={sku && sku.stock > 10 ? "dtl-stock" : "dtl-stock is-low"}>
                {stockNote}
              </span>
            </div>
            {sku && (
              <span className="dtl-subtotal">
                合计 <strong className="lm-price">{money(sku.priceCents * quantity)}</strong>
              </span>
            )}
          </div>

          <div className="dtl-purchase">
            <div className="dtl-cta">
              <button
                type="button"
                className="lm-btn primary dtl-buy-now"
                disabled={!sku || loading || action.busy}
                onClick={() => buy(true)}
              >
                立即购买
              </button>
              <button
                type="button"
                className="lm-btn dtl-add-cart"
                disabled={!sku || loading || action.busy}
                onClick={() => buy(false)}
              >
                <ShoppingBag size={17} aria-hidden="true" /> 加入购物袋
              </button>
            </div>
            <FavoriteButton id={product.id} labeled />
          </div>

          <Feedback error={action.error} notice={action.notice} />

          <dl className="dtl-services">
            <div>
              <dt>
                <Truck size={15} aria-hidden="true" /> 配送运费
              </dt>
              <dd>全场免运费，下单后为你保留库存 30 分钟</dd>
            </div>
            <div>
              <dt>
                <BadgePercent size={15} aria-hidden="true" /> 会员折扣
              </dt>
              <dd>白银满 ¥500 享 98 折 · 黄金满 ¥2,000 享 95 折</dd>
            </div>
            <div>
              <dt>
                <MessageSquare size={15} aria-hidden="true" /> 评价机制
              </dt>
              <dd>确认收货后支持星级评分与最多 5 张晒图</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="dtl-section" aria-labelledby="product-description-title">
        <div className="dtl-section-head">
          <h2 id="product-description-title">材质与属性</h2>
          {sku && <span className="dtl-section-note">当前规格：{sku.specSummary}</span>}
        </div>
        {product.description && product.description !== product.subtitle && (
          <p className="dtl-desc">{product.description}</p>
        )}
        {Object.keys(attributes).length > 0 ? (
          <dl className="dtl-attrs">
            {Object.entries(attributes).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="dtl-empty-note">该商品暂未提供更多材质与属性信息，可参考上方规格与商品说明。</p>
        )}
      </section>

      <ReviewsSection product={product} />
      <div ref={sentinelRef} className="dtl-bar-sentinel" aria-hidden="true" />

      <div className="dtl-buybar" data-hidden={atEnd ? "true" : undefined}>
        <div className="dtl-buybar-inner">
          <div className="dtl-buybar-price">
            <span>
              合计{sku && <small>{sku.specSummary}</small>}
            </span>
            <strong className="lm-price">{sku ? money(sku.priceCents * quantity) : "—"}</strong>
          </div>
          <div className="dtl-buybar-actions">
            <button
              type="button"
              className="lm-btn dtl-buybar-add"
              aria-label="加入购物袋"
              disabled={!sku || loading || action.busy}
              onClick={() => buy(false)}
            >
              <ShoppingBag size={17} aria-hidden="true" />
              <span>购物袋</span>
            </button>
            <button
              type="button"
              className="lm-btn primary dtl-buybar-buy"
              disabled={!sku || loading || action.busy}
              onClick={() => buy(true)}
            >
              立即购买
            </button>
          </div>
        </div>
      </div>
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
    <div className="lm-container narrow lm-page lm-detail-page">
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

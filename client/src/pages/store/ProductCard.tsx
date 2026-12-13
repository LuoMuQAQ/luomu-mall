import { Heart, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useAction } from "../../lib/api";
import { money, number } from "../../lib/format";
import { ProductPhoto } from "../../components/ProductPhoto";
import { useStore } from "./StoreContext";
import { Feedback, Rating } from "./StoreUI";
import type { ProductSummary } from "./types";

export function FavoriteButton({ id, labeled = false }: { id: number; labeled?: boolean }) {
  const { favoriteIds, favoritePending, toggleFavorite } = useStore();
  const action = useAction();
  const saved = favoriteIds.has(id);
  return (
    <div className={labeled ? "lm-fav labeled" : "lm-fav"}>
      <button
        type="button"
        className={labeled ? "lm-btn" : "lm-fav-icon"}
        aria-pressed={saved}
        aria-label={saved ? "取消收藏" : "收藏商品"}
        disabled={favoritePending.has(id) || action.busy}
        onClick={() => void action.run(() => toggleFavorite(id))}
      >
        <Heart size={16} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
        {labeled && (saved ? "已收藏" : "收藏")}
      </button>
      <Feedback error={action.error} />
    </div>
  );
}

/**
 * 商品卡：方图、留白、名称与价格组成同一套基线。
 * 图片和标题进入详情，右下角独立的加号按钮打开快捷选购。
 */
export function ProductCard({
  product,
  eager = false,
  onQuickShop,
  compact = false,
}: {
  product: ProductSummary;
  eager?: boolean;
  onQuickShop?: (id: number, trigger: HTMLElement) => void;
  compact?: boolean;
}) {
  const {
    id,
    title,
    subtitle,
    minPriceCents,
    maxPriceCents,
    avgRating,
    reviewCount,
    salesCount,
    totalStock,
  } = product;

  const soldOut = totalStock <= 0;

  return (
    <article className={compact ? "lm-card compact" : "lm-card"}>
      <div className="lm-card-stage">
        <Link to={`/products/${id}`} className="lm-card-media" aria-label={`查看 ${title}`}>
          <ProductPhoto product={product} eager={eager} />
        </Link>
        {soldOut && <span className="lm-card-stock">暂时售罄</span>}
        <FavoriteButton id={id} />
      </div>
      <div className="lm-card-body">
        <h3>
          <Link to={`/products/${id}`} title={title}>
            {title}
          </Link>
        </h3>
        {!compact && subtitle && (
          <p className="lm-card-sub" title={subtitle}>
            {subtitle}
          </p>
        )}
        <div className="lm-card-foot">
          <strong className="lm-price">
            {money(minPriceCents).replace(/\.00$/, "")}
            {maxPriceCents > minPriceCents && <small> 起</small>}
          </strong>
          {onQuickShop ? (
            <button
              type="button"
              className="lm-card-add"
              aria-label={`选择${title}的规格`}
              aria-haspopup="dialog"
              data-pick-id={id}
              data-pick-entry="catalog"
              disabled={soldOut}
              onClick={(event) => onQuickShop(id, event.currentTarget)}
            >
              <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {!compact && (reviewCount > 0 || salesCount > 0) && (
          <span className="lm-card-stats">
            {reviewCount > 0 && (
              <span className="lm-card-rating-group">
                <Rating value={avgRating} />
                <span>（{number(reviewCount)} 条评价）</span>
              </span>
            )}
            {salesCount > 0 && <span className="lm-card-sales">已售 {number(salesCount)}</span>}
          </span>
        )}
      </div>
    </article>
  );
}

export function ProductsGrid({
  products,
  eager = false,
  onQuickShop,
}: {
  products: ProductSummary[];
  eager?: boolean;
  onQuickShop?: (id: number, trigger: HTMLElement) => void;
}) {
  return (
    <div className="lm-grid">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} eager={eager} onQuickShop={onQuickShop} />
      ))}
    </div>
  );
}

export function useCopyCoupon() {
  const [copied, setCopied] = useState("");
  const action = useAction();
  return {
    copied,
    error: action.error,
    busy: action.busy,
    copy: (code: string) =>
      void action.run(async () => {
        setCopied("");
        try {
          await navigator.clipboard.writeText(code);
        } catch {
          throw new Error(`未能访问剪贴板，请手动复制优惠码 ${code}。`);
        }
        setCopied(code);
      }),
  };
}

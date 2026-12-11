import { ArrowRight, Backpack, BookOpen, Heart, House, Laptop, Utensils } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useAction } from "../../lib/api";
import { money, number } from "../../lib/format";
import { useStore } from "./StoreContext";
import { Feedback, ProductImage, Rating } from "./StoreUI";
import type { ProductSummary } from "./types";

export const categoryIcons: Partial<Record<string, LucideIcon>> = {
  "tech-office": Laptop,
  "home-living": House,
  "carry-wear": Backpack,
  "kitchen-table": Utensils,
  "stationery-books": BookOpen,
};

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

export function ProductCard({ product, eager = false }: { product: ProductSummary; eager?: boolean }) {
  const {
    id,
    coverUrl,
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
    <article className="lm-card">
      <div className="lm-card-stage">
        <Link to={`/products/${id}`} className="lm-card-media" aria-label={`查看 ${title}`}>
          <ProductImage src={coverUrl} eager={eager} />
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
        <p className="lm-card-sub" title={subtitle ?? undefined}>
          {subtitle || "落木日常百货"}
        </p>
        <div className="lm-card-foot">
          <strong className="lm-price">
            {money(minPriceCents)}
            {maxPriceCents > minPriceCents && <small> 起</small>}
          </strong>
          <span className="lm-card-stats">
            {reviewCount > 0 && (
              <span className="lm-card-rating-group">
                <Rating value={avgRating} />
                <span>（{number(reviewCount)} 条评价）</span>
              </span>
            )}
            <span className="lm-card-sales">已售 {number(salesCount)}</span>
          </span>
        </div>
      </div>
    </article>
  );
}

export function ProductsGrid({ products, eager = false }: { products: ProductSummary[]; eager?: boolean }) {
  return (
    <div className="lm-grid">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} eager={eager} />
      ))}
    </div>
  );
}

export function SectionHeading({
  title,
  to,
  actionLabel = "查看全部",
  controls,
}: {
  title: string;
  to?: string;
  actionLabel?: string;
  controls?: React.ReactNode;
}) {
  return (
    <div className="lm-section-head">
      <h2>{title}</h2>
      <div className="lm-section-right">
        {controls}
        {to && (
          <Link className="lm-section-more" to={to}>
            {actionLabel} <ArrowRight size={15} aria-hidden="true" />
          </Link>
        )}
      </div>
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

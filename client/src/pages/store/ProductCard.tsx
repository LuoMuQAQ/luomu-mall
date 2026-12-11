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
  "tech-office": Laptop, "home-living": House, "carry-wear": Backpack,
  "kitchen-table": Utensils, "stationery-books": BookOpen,
};

export function FavoriteButton({ id, labeled = false }: { id: number; labeled?: boolean }) {
  const { favoriteIds, favoritePending, toggleFavorite } = useStore();
  const action = useAction();
  const saved = favoriteIds.has(id);
  return <div className={labeled ? "store-favorite labeled" : "store-favorite"}>
    <button type="button" className={labeled ? "store-button" : "store-icon"} aria-pressed={saved}
      aria-label={saved ? "取消收藏" : "收藏商品"} disabled={favoritePending.has(id) || action.busy}
      onClick={() => void action.run(() => toggleFavorite(id))}>
      <Heart size={18} fill={saved ? "currentColor" : "none"} />{labeled && (saved ? "已收藏" : "收藏")}
    </button><Feedback error={action.error} />
  </div>;
}

export function ProductCard({ product, eager = false }: { product: ProductSummary; eager?: boolean }) {
  const { id, coverUrl, categoryName, brand, title, subtitle, minPriceCents, maxPriceCents, avgRating, reviewCount, salesCount } = product;
  return <article className="store-product-card">
    <Link to={`/products/${id}`} className="store-product-media" aria-label={`查看 ${title}`}>
      <ProductImage src={coverUrl} eager={eager} />
    </Link>
    <FavoriteButton id={id} />
    <div className="store-product-copy">
      <h3><Link to={`/products/${id}`} title={title}>{title}</Link></h3>
      <span className="store-product-meta">{brand && `${brand} · `}{categoryName}</span>
      <p title={subtitle ?? undefined}>{subtitle}</p>
      <div className="store-product-bottom"><strong className="store-price">{money(minPriceCents)}{maxPriceCents > minPriceCents && <small> 起</small>}</strong>
        <span>{reviewCount > 0 ? <Rating value={avgRating} /> : "暂无评分"}<span>已售 {number(salesCount)}</span></span>
      </div>
    </div>
  </article>;
}

export function ProductsGrid({ products, eager = false }: { products: ProductSummary[]; eager?: boolean }) {
  return <div className="store-product-grid">{products.map((product) => <ProductCard key={product.id} product={product} eager={eager} />)}</div>;
}

export function CatalogHeading({ title, to }: { title: string; to: string }) {
  return <div className="store-section-heading"><h2>{title}</h2><Link to={to}>查看全部 <ArrowRight size={16} /></Link></div>;
}

export function useCopyCoupon() {
  const [copied, setCopied] = useState("");
  const action = useAction();
  return {
    copied, error: action.error, busy: action.busy,
    copy: (code: string) => void action.run(async () => {
      setCopied("");
      try { await navigator.clipboard.writeText(code); }
      catch { throw new Error(`未能访问剪贴板，请手动复制优惠码 ${code}。`); }
      setCopied(code);
    }),
  };
}

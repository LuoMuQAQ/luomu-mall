export type { Page } from "../../lib/api";
export type { MemberTier, OrderStatus } from "../../lib/format";
import type { MemberTier } from "../../lib/format";

export interface User {
  id: number;
  email: string;
  nickname: string;
  phone: string | null;
  role: "CUSTOMER" | "STAFF" | "ADMIN";
  memberTier: MemberTier;
  totalSpentCents: number;
}

export interface Category {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  sortOrder: number;
}

export interface Coupon {
  code: string;
  title: string;
  discountType: "FIXED" | "PERCENT";
  discountValue: number;
  minOrderCents: number;
  maxDiscountCents: number | null;
  endsAt: string;
}

export interface Address {
  id: number;
  recipientName: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
  isDefault: number;
}

export interface CartItem {
  id: number;
  skuId: number;
  quantity: number;
  selected: boolean;
  productId: number;
  title: string;
  coverUrl: string | null;
  specSummary: string;
  skuCode: string;
  priceCents: number;
  stock: number;
  available: boolean;
}

export interface Favorite {
  productId: number;
  title: string;
  coverUrl: string | null;
  createdAt: string;
  available: number;
  minPriceCents: number | null;
}

export interface Review {
  id: number;
  productId: number;
  rating: number;
  content: string;
  specSummary: string;
  images: string[];
  adminReply: string | null;
  repliedAt: string | null;
  createdAt: string;
}

export interface Product {
  id: number;
  spuCode: string;
  title: string;
  subtitle: string | null;
  brand: string | null;
  categoryId: number;
  categoryName: string;
  coverUrl: string | null;
  salesCount: number;
  viewCount: number;
  avgRating: number;
  reviewCount: number;
}

export interface QuickBuySku {
  id: number;
  specSummary: string;
  priceCents: number;
  stock: number;
}

export interface ProductSummary extends Product {
  minPriceCents: number;
  maxPriceCents: number;
  /** Sum of stock across active SKUs; 0 means every spec is sold out. */
  totalStock: number;
  inStockSkuCount: number;
  quickBuySku: QuickBuySku | null;
}

export interface Sku {
  id: number;
  skuCode: string;
  specs: Record<string, string>;
  specSummary: string;
  priceCents: number;
  originalPriceCents: number | null;
  stock: number;
}

export interface ProductDetail extends Product {
  description: string | null;
  gallery: string[] | null;
  attributes: Record<string, string> | null;
  skus: Sku[];
}

import type { MemberTier } from "../services/auth.service.ts";

export type CouponAmount = {
  discountType: "FIXED" | "PERCENT";
  discountValue: number;
  minOrderCents: number;
  maxDiscountCents: number | null;
};

function percentageOf(cents: number, percent: number) {
  return Math.floor(cents / 100) * percent + Math.floor((cents % 100) * percent / 100);
}

export function calculateTotals(subtotalCents: number, tier: MemberTier, coupon?: CouponAmount) {
  const eligible = coupon && subtotalCents >= coupon.minOrderCents ? coupon : undefined;
  const discount = eligible?.discountType === "PERCENT"
    ? percentageOf(subtotalCents, eligible.discountValue)
    : eligible?.discountValue ?? 0;
  const couponDiscountCents = Math.min(discount, eligible?.maxDiscountCents ?? subtotalCents, subtotalCents);
  const afterCoupon = subtotalCents - couponDiscountCents;
  const memberPercent = { BRONZE: 0, SILVER: 2, GOLD: 5 }[tier];
  const memberDiscountCents = percentageOf(afterCoupon, memberPercent);
  return {
    subtotalCents,
    couponDiscountCents,
    memberDiscountCents,
    shippingFeeCents: 0,
    payableAmountCents: afterCoupon - memberDiscountCents,
  };
}

export function memberTierFor(totalSpentCents: number): MemberTier {
  if (totalSpentCents >= 200_000) return "GOLD";
  return totalSpentCents >= 50_000 ? "SILVER" : "BRONZE";
}

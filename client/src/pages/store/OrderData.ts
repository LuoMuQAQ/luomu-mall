import { useCallback, useEffect, useRef, useState } from "react";
import { api, message } from "../../lib/api";
import { number } from "../../lib/format";
import type { Address, OrderStatus } from "./types";

interface OrderHeader {
  orderNo: string;
  status: OrderStatus;
  createdAt: string;
  expiresAt: string;
  paidAt: string | null;
  payableAmountCents: number;
}

export interface OrderSummary extends OrderHeader {
  firstProductTitle: string | null;
  itemCount: number | string | null;
}

export interface OrderItem {
  id: number;
  title: string;
  specSummary: string;
  imageUrl: string | null;
  unitPriceCents: number;
  quantity: number;
  subtotalCents: number;
  isReviewed: number;
}

export type MailType = "PAYMENT_RECEIPT" | "SHIPMENT_CONFIRM" | "DELIVERY_CONFIRM";

export interface OrderMail {
  type: MailType;
  subject: string;
  status: "SENT" | "MOCKED" | "FAILED";
  createdAt: string;
  sentAt: string | null;
}

export interface OrderDetail extends OrderHeader {
  subtotalCents: number;
  couponDiscountCents: number;
  memberDiscountCents: number;
  shippingFeeCents: number;
  couponCode: string | null;
  shippedAt: string | null;
  completedAt: string | null;
  address: Omit<Address, "id" | "isDefault">;
  buyerRemark: string | null;
  paymentMethod: string | null;
  paymentTxnNo: string | null;
  shippingCarrier: string | null;
  trackingNo: string | null;
  cancelReason: string | null;
  items: OrderItem[];
  events: {
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    operatorRole: "CUSTOMER" | "STAFF" | "ADMIN" | "SYSTEM";
    remark: string | null;
    createdAt: string;
  }[];
  emails: OrderMail[];
}

export function paymentDeadline(order: OrderHeader): number {
  return order.status === "PENDING_PAYMENT" ? Date.parse(order.expiresAt) : 0;
}

export function orderAmountLabel(order: OrderHeader): string {
  return order.paidAt ? "实付金额" : order.status === "CANCELLED" ? "订单金额" : "应付金额";
}

/**
 * 订单详情第一屏要回答「下一步做什么」：
 * 文案只描述当前状态之后会发生的事，不承诺时效，也不虚构优惠。
 */
export const orderNextSteps: Record<OrderStatus, string> = {
  PENDING_PAYMENT: "在倒计时结束前完成模拟付款，商家随后开始备货。",
  PAID: "等待商家发货，发货后可在此页查看物流并确认收货。",
  SHIPPED: "收到商品后确认收货，即可评价本订单中的商品。",
  COMPLETED: "订单已完成，可继续评价未评价的商品。",
  CANCELLED: "订单已关闭，如需购买请重新下单。",
};

/** 已完成订单里还有几件商品没有评价；其它状态下恒为 0。 */
export function unreviewedCount(order: Pick<OrderHeader, "status"> & { items: OrderItem[] }) {
  return order.status === "COMPLETED" ? order.items.filter((item) => !item.isReviewed).length : 0;
}

/** 列表与详情共用的「共 N 件商品」描述，避免各处口径不一致。 */
export function orderItemSummary(itemCount: number | string | null): string {
  const count = Number(itemCount);
  return `共 ${number(Number.isFinite(count) ? count : 0)} 件商品`;
}

export function useOrderClock(deadline: number): number {
  const [, setTick] = useState(0);
  const now = Date.now();
  const running = deadline > now;
  useEffect(() => {
    if (!running) return;
    let timer: number;
    function schedule(time: number) {
      timer = window.setTimeout(tick, Math.max(0, Math.min(1000 - (time % 1000), deadline - time)));
    }
    function tick() {
      window.clearTimeout(timer);
      const time = Date.now();
      setTick((previous) => previous + 1);
      if (time < deadline) schedule(time);
    }
    schedule(Date.now());
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [deadline, running]);
  return now;
}

export function useExpiryRefresh(expired: boolean, refresh: () => Promise<void>) {
  useEffect(() => {
    if (!expired) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 8000);
    return () => window.clearInterval(timer);
  }, [expired, refresh]);
}

type OrderResourceState<T> = { path: string; data?: T; error?: string; loading: boolean };

export function useOrderResource<T>(path: string) {
  const [state, setState] = useState<OrderResourceState<T>>();
  const activePath = useRef<string | null>(null);
  const request = useRef<{ controller: AbortController; pending: Promise<void> } | null>(null);

  const refresh = useCallback((force = false) => {
    const key = activePath.current;
    if (key === null) return Promise.resolve();
    if (request.current && !force) return request.current.pending;
    request.current?.controller.abort();
    const controller = new AbortController();
    setState((previous) =>
      previous?.path === key ? { ...previous, loading: true } : { path: key, loading: true },
    );
    const pending = api<T>(key, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ path: key, data, loading: false });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState((previous) => ({
            path: key,
            data: previous?.path === key ? previous.data : undefined,
            error: message(error),
            loading: false,
          }));
        }
      })
      .finally(() => {
        if (request.current?.controller === controller) request.current = null;
      });
    request.current = { controller, pending };
    return pending;
  }, []);

  const update = useCallback((apply: (data: T) => T) => {
    const key = activePath.current;
    if (key === null) return;
    request.current?.controller.abort();
    request.current = null;
    setState((previous) =>
      previous?.path === key && previous.data !== undefined
        ? { path: key, data: apply(previous.data), loading: false }
        : previous,
    );
  }, []);

  useEffect(() => {
    activePath.current = path;
    void refresh();
    const revalidate = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", revalidate);
    return () => {
      window.removeEventListener("focus", revalidate);
      activePath.current = null;
      request.current?.controller.abort();
      request.current = null;
    };
  }, [path, refresh]);

  const current = state?.path === path ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: current?.loading ?? true,
    refresh,
    update,
  };
}

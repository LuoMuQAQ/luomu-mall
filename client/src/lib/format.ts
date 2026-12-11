export type MemberTier = "BRONZE" | "SILVER" | "GOLD";
export type OrderStatus = "PENDING_PAYMENT" | "PAID" | "SHIPPED" | "COMPLETED" | "CANCELLED";

const currency = new Intl.NumberFormat("zh-CN", { style: "currency", currency: "CNY" });
const decimal = new Intl.NumberFormat("zh-CN");
const localDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function money(cents: number): string {
  return currency.format(cents / 100).replace("CN¥", "¥");
}

export function number(value: number): string {
  return decimal.format(value);
}

export function date(value: string | null | undefined): string {
  return value ? localDate.format(new Date(value)) : "—";
}

export function countdown(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(left / 3600);
  const pad = (value: number) => String(value).padStart(2, "0");
  const time = `${pad(Math.floor(left / 60) % 60)}:${pad(left % 60)}`;
  return hours ? `${pad(hours)}:${time}` : time;
}

export const orderStatus: Record<OrderStatus, string> = {
  PENDING_PAYMENT: "待付款",
  PAID: "待发货",
  SHIPPED: "已发货",
  COMPLETED: "已完成",
  CANCELLED: "已取消",
};

export const memberTier: Record<MemberTier, string> = {
  BRONZE: "青铜",
  SILVER: "白银",
  GOLD: "黄金",
};

export const memberDiscount: Record<MemberTier, string> = {
  BRONZE: "无会员折扣",
  SILVER: "98 折",
  GOLD: "95 折",
};

export function validPassword(password: string): boolean {
  return (
    password.length >= 8 &&
    /[a-z]/i.test(password) &&
    /\d/.test(password) &&
    new TextEncoder().encode(password).length <= 72
  );
}

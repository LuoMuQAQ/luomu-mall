/**
 * 结算恢复记录的本地存储。
 *
 * 记录按「账户 + submissionKey」隔离：另一个账户打开同一链接时既读不到原账户的
 * 商品/地址，也不会在显式结束恢复时删除原账户的记录。旧的单键记录仍可读取，
 * 但所有新写入都使用带 user id 的键。
 */
export interface OrderPayloadCart {
  kind: "cart";
  cartItemIds: number[];
  addressId: number;
  couponCode?: string;
  buyerRemark?: string;
}

export interface OrderPayloadDirect {
  kind: "direct";
  skuId: number;
  quantity: number;
  addressId: number;
  couponCode?: string;
  buyerRemark?: string;
}

export type OrderPayload = OrderPayloadCart | OrderPayloadDirect;

export interface SubmissionItemSnapshot {
  title: string;
  specSummary: string;
  quantity: number;
  priceCents: number;
  subtotalCents: number;
}

export interface SubmissionAddressSnapshot {
  recipientName: string;
  phone: string;
  province: string;
  city: string;
  district: string;
  detail: string;
}

export interface SubmissionSnapshot {
  items: SubmissionItemSnapshot[];
  address: SubmissionAddressSnapshot;
  couponCode: string | null;
  subtotalCents: number;
  couponDiscountCents: number;
  memberDiscountCents: number;
  shippingFeeCents: number;
  payableAmountCents: number;
  createdAt: string;
}

export interface PendingSubmission {
  key: string;
  userId: number;
  /** 写入这条记录的前端提交尝试；旧版本恢复记录可能没有。 */
  attemptId?: string;
  payload: OrderPayload;
  createdAt: string;
  lastError?: string;
  /** 提交时服务端回报的只读快照；旧版本恢复记录可能没有。 */
  snapshot?: SubmissionSnapshot;
}

const SUBMISSION_PREFIX = "luomu.checkout.submission.v2.";
const LEGACY_SUBMISSION_PREFIX = "luomu.checkout.submission.";
const BEGIN_PREFIX = "luomu.checkout.begin.";
const RESUME_PREFIX = "luomu.checkout.resume.";

/**
 * 「本标签页刚发起的新购买」标记除 sessionStorage 外，还保留在当前 JS 实例的内存中。
 * 浏览器禁止 sessionStorage（getter 抛错或写入失败）时，立即购买/去结算仍能进入正常
 * 试算；新标签页、关闭重开和复制链接没有这份内存标记，仍按历史链接只读查单。
 */
interface BeginMarker {
  userId?: number | null;
  at: number;
}
const memoryBegins = new Map<string, BeginMarker>();

function storage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

function readJson<T>(box: Storage, name: string): T | undefined {
  try {
    const raw = box.getItem(name);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(box: Storage, name: string, value: unknown) {
  try {
    box.setItem(name, JSON.stringify(value));
  } catch {
    /* 浏览器禁用存储时，提交标识仍由 URL 保持；只是无法跨刷新恢复原参数。 */
  }
}

function remove(box: Storage, name: string) {
  try {
    box.removeItem(name);
  } catch {
    /* 忽略存储异常。 */
  }
}

function isSafeId(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

function validPayload(payload: unknown): payload is OrderPayload {
  if (!payload || typeof payload !== "object") return false;
  const value = payload as Partial<OrderPayload>;
  if (!isSafeId(value.addressId)) return false;
  if (value.kind === "cart") {
    return (
      Array.isArray(value.cartItemIds) &&
      value.cartItemIds.length > 0 &&
      value.cartItemIds.length <= 100 &&
      value.cartItemIds.every(isSafeId) &&
      new Set(value.cartItemIds).size === value.cartItemIds.length
    );
  }
  if (value.kind === "direct") {
    return isSafeId(value.skuId) && isSafeId(value.quantity) && value.quantity <= 999;
  }
  return false;
}

function validSnapshot(snapshot: unknown): snapshot is SubmissionSnapshot {
  if (!snapshot || typeof snapshot !== "object") return false;
  const value = snapshot as Partial<SubmissionSnapshot>;
  const address = value.address as Partial<SubmissionAddressSnapshot> | undefined;
  return (
    Array.isArray(value.items) &&
    value.items.every((item) => item && typeof item.title === "string") &&
    Boolean(address) &&
    typeof address?.recipientName === "string" &&
    typeof address?.phone === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.subtotalCents === "number" &&
    typeof value.payableAmountCents === "number"
  );
}

function parsePending(raw: unknown, key: string): PendingSubmission | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Partial<PendingSubmission>;
  if (value.key !== key || !isSafeId(value.userId) || !validPayload(value.payload)) return undefined;
  return {
    key,
    userId: value.userId,
    attemptId: typeof value.attemptId === "string" ? value.attemptId : undefined,
    payload: value.payload,
    createdAt: typeof value.createdAt === "string" ? value.createdAt : new Date(0).toISOString(),
    lastError: typeof value.lastError === "string" ? value.lastError : undefined,
    snapshot: validSnapshot(value.snapshot) ? value.snapshot : undefined,
  };
}

function ownKey(userId: number, key: string) {
  return `${SUBMISSION_PREFIX}${userId}.${key}`;
}

/** 返回该标识下保存过恢复信息的账户；用于识别「别的账户的记录」而不读取其内容。 */
export function pendingOwners(key: string): number[] {
  const box = storage();
  if (!box) return [];
  const owners = new Set<number>();
  try {
    for (let index = 0; index < box.length; index++) {
      const name = box.key(index);
      if (!name || !name.startsWith(SUBMISSION_PREFIX)) continue;
      // 键格式为前缀 + userId + "." + submissionKey；submissionKey 本身可以包含点，
      // 因此只按第一个点切分账户 id，避免把带点的标识误判为其他账户。
      const rest = name.slice(SUBMISSION_PREFIX.length);
      const separator = rest.indexOf(".");
      if (separator <= 0 || rest.slice(separator + 1) !== key) continue;
      const owner = Number(rest.slice(0, separator));
      if (isSafeId(owner)) owners.add(owner);
    }
  } catch {
    /* 存储枚举失败时按无记录处理。 */
  }
  const legacy = readJson<Partial<PendingSubmission>>(box, LEGACY_SUBMISSION_PREFIX + key);
  if (legacy && isSafeId(legacy.userId)) owners.add(legacy.userId);
  return [...owners];
}

export function readPendingSubmission(key: string, userId: number): PendingSubmission | undefined {
  const box = storage();
  if (!box) return undefined;
  const current = parsePending(readJson<unknown>(box, ownKey(userId, key)), key);
  if (current) return current;
  // 第三轮版本的记录没有账户键；只有记录内 userId 与当前账户一致时才读取，
  // 不匹配时保留原记录，避免另一个账户打开同一链接时误删。
  const legacy = parsePending(readJson<unknown>(box, LEGACY_SUBMISSION_PREFIX + key), key);
  return legacy?.userId === userId ? legacy : undefined;
}

export function writePendingSubmission(value: PendingSubmission) {
  const box = storage();
  if (!box) return;
  writeJson(box, ownKey(value.userId, value.key), value);
}

/**
 * 恢复记录是否仍由指定的前端尝试写入。记录已被新尝试覆盖、已被只读查询确认清除，
 * 或存储不可用时均返回 false；迟到的回调据此禁止更新或重建记录。
 */
export function pendingSubmissionBelongsTo(
  key: string,
  userId: number,
  attemptId: string,
): boolean {
  return readPendingSubmission(key, userId)?.attemptId === attemptId;
}

/** 只清除当前账户的记录；省略 userId 时用于调用方已经验证归属的场景。 */
export function clearPendingSubmission(key: string, userId?: number) {
  const box = storage();
  if (!box) return;
  if (userId !== undefined) remove(box, ownKey(userId, key));
  const legacy = parsePending(readJson<unknown>(box, LEGACY_SUBMISSION_PREFIX + key), key);
  if (legacy && (userId === undefined || legacy.userId === userId)) {
    remove(box, LEGACY_SUBMISSION_PREFIX + key);
  }
}

function storageBegin(key: string): Partial<BeginMarker> | undefined {
  const box = storage();
  return box ? readJson<Partial<BeginMarker>>(box, BEGIN_PREFIX + key) : undefined;
}

export function markCheckoutBegin(key: string, userId?: number) {
  // 内存标记先写入：即使随后 sessionStorage 写入被禁止，本次新购买仍然成立。
  memoryBegins.set(key, { userId: userId ?? null, at: Date.now() });
  const box = storage();
  if (!box) return;
  writeJson(box, BEGIN_PREFIX + key, { userId: userId ?? null, at: Date.now() });
}

/** 只有同一账户（或在登录前创建）的标记才算「本标签页刚发起的新购买」。 */
export function isCheckoutBegin(key: string, userId: number): boolean {
  const memory = memoryBegins.get(key);
  if (memory && (memory.userId === null || memory.userId === undefined || memory.userId === userId)) {
    return true;
  }
  const marker = storageBegin(key);
  if (!marker || typeof marker.at !== "number") return false;
  return marker.userId === null || marker.userId === undefined || marker.userId === userId;
}

/** 登录回跳后把登录前发起的标记绑定到当前账户，避免同一标签页换个账户仍被当成新购买。 */
export function claimCheckoutBegin(key: string, userId: number) {
  const memory = memoryBegins.get(key);
  if (memory && (memory.userId === null || memory.userId === undefined)) memory.userId = userId;
  const box = storage();
  if (!box) return;
  const marker = readJson<Partial<BeginMarker>>(box, BEGIN_PREFIX + key);
  if (marker && (marker.userId === null || marker.userId === undefined)) {
    writeJson(box, BEGIN_PREFIX + key, { ...marker, userId });
  }
}

export function clearCheckoutBegin(key: string) {
  memoryBegins.delete(key);
  const box = storage();
  if (box) remove(box, BEGIN_PREFIX + key);
}

interface ResumeMarker {
  userId?: number;
  at: number;
}

/** 查询遇到 401 时写入；原账户重新登录回到同一链接后自动续查一次。 */
export function markCheckoutResume(key: string, userId?: number) {
  const box = storage();
  if (!box) return;
  writeJson(box, RESUME_PREFIX + key, { userId, at: Date.now() });
}

export function shouldResumeCheckout(key: string, userId: number): boolean {
  const box = storage();
  if (!box) return false;
  const marker = readJson<Partial<ResumeMarker>>(box, RESUME_PREFIX + key);
  if (!marker || typeof marker.at !== "number") return false;
  if (marker.userId !== userId) return false;
  return Date.now() - marker.at <= 30 * 60 * 1000;
}

export function clearCheckoutResume(key: string, userId?: number) {
  const box = storage();
  if (!box) return;
  if (userId !== undefined) {
    const marker = readJson<Partial<ResumeMarker>>(box, RESUME_PREFIX + key);
    if (marker?.userId !== undefined && marker.userId !== userId) return;
  }
  remove(box, RESUME_PREFIX + key);
}

/**
 * 会话作用域判定：登录会话代次与请求序号共同决定一次响应是否仍可作用于当前界面。
 *
 * 购物袋刷新会在下单成功、查询原单成功、账户切换等多种时机发起。旧会话（退出、
 * 切换账户或重新登录）晚到的响应既不得更新角标，也不得触发全局退出；只有仍属
 * 当前会话、仍是当前请求且未被取消的认证错误，才沿用项目现有的登录失效流程。
 */
export interface CartRefreshScope {
  /** 发起请求时的登录会话代次。 */
  generation: number;
  /** 响应到达时的登录会话代次。 */
  currentGeneration: number;
  /** 发起请求时取得的购物袋请求序号。 */
  request: number;
  /** 响应到达时的最新购物袋请求序号。 */
  currentRequest: number;
  /** 请求是否已被取消。 */
  aborted: boolean;
}

export function isCartRefreshCurrent(scope: CartRefreshScope): boolean {
  return (
    !scope.aborted &&
    scope.generation === scope.currentGeneration &&
    scope.request === scope.currentRequest
  );
}

export type CartRefreshOutcome = "apply" | "ignore" | "signout";

/**
 * 购物袋刷新落定后的处理方式：
 * - 成功且仍属当前会话 → `apply`，更新购物袋数量；
 * - 仍属当前会话的真实 `401 AUTH_REQUIRED` → `signout`，沿用现有登录失效流程；
 * - 迟到、已被更新的刷新取代或已取消 → `ignore`，不改角标也不退出；
 * - 网络错误、`5xx` 与其他业务错误 → `ignore`，由购物袋页面自行展示。
 */
export function resolveCartRefresh(
  scope: CartRefreshScope,
  settled: { ok: true } | { ok: false; status?: number; code?: string },
): CartRefreshOutcome {
  if (!isCartRefreshCurrent(scope)) return "ignore";
  if (settled.ok) return "apply";
  return settled.status === 401 && settled.code === "AUTH_REQUIRED" ? "signout" : "ignore";
}

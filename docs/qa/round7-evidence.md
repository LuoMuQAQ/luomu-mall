# 第七轮整改验收证据（2026-12-11）

基线提交：`a2af880`。本轮只处理两件事：

1. 下单成功或查询原单成功后的购物袋刷新，不再把旧会话的响应作用到当前账户；
2. 仓库自带的 Chrome 回归不再在「回到购物袋再返回」处超时。

服务端计价、幂等提交、只读查单与订单快照语义均未改动。浏览器写操作与夹具只存在于
隔离库 `luomu_mall_qa6`；集成测试继续使用 `luomu_mall_test`，两者互不覆盖。

## 结论

| 项目 | 实际结果 |
| --- | --- |
| P1 下单成功后的迟到购物袋 `401`（A → B） | 通过。释放旧 `401 AUTH_REQUIRED` 后，页头、`/api/auth/me` 与受保护的订单页均为账户 B，未派发退出事件，下单 `POST` 增量为 0。 |
| P1 同账户退出再登录后的旧购物袋 `401` | 通过。新会话的购物袋刷新返回 `200`；旧 `401` 到达后页头、`/api/auth/me` 与订单页仍是新会话账户，未退出。 |
| P1 查询原单成功触发的迟到购物袋 `401` | 通过。只读查询只发 `GET`；刷新被延迟后切换账户，释放旧 `401` 后 B 的页头、角标、订单页与 `/api/auth/me` 均保持。 |
| P1 迟到的旧购物袋 `200` | 通过。账户 A 的旧响应携带 3 件商品，账户 B 自己的刷新先完成（角标 1）；旧 `200` 到达后角标仍为 1。 |
| P1 当前会话真实购物袋 `401` | 通过。服务端真实失效后派发 1 次退出事件并跳到 `/login?redirect=…`；重新登录回到原订单，期间下单 `POST` 增量为 0。 |
| P1 购物袋网络失败 / `5xx` | 通过。不派发退出事件，账户与受保护订单页保持，`POST /api/orders` 只有下单当次 1 次。 |
| P2 Chrome 回归导航等待 | 通过。最终脚本连续两次独立运行均 23/23；第六轮曾超时的 `P1-1-late-5xx` 与 `P1-1-late-network` 稳定通过。 |
| 第六轮关键用例 | 通过。旧 `409` 保留新记录、旧下单 `POST 401` 保留当前会话、同键并发只落一单、真实 20 秒超时后只读恢复，以及无 `attemptId` 的旧记录读取。 |
| 自动化 | `pnpm typecheck` 通过；`pnpm build` 通过；`pnpm test:unit` 8/8；`pnpm test:integration` 24/24；Chrome 回归 23/23（两次）。 |

## 环境与夹具

```powershell
# 初始化隔离库（脚本只写 QA_DB，拒绝开发库/生产库）
$env:DB_NAME = "luomu_mall_qa6"
$env:MAIL_MODE = "mock"
$env:CHECKOUT_QUOTE_SECRET = "local-qa7-stable-secret"
pnpm db:init

# 后端（独立实例，端口 3106）
$env:PORT = "3106"
node server/src/index.ts

# 另一个终端：前端（Vite 代理到 3106）
cd client
$env:PORT = "3106"
pnpm exec vite --port 5186 --strictPort --bypass-lock
```

```powershell
# 在仓库根目录运行完整回归
node docs/qa/round6/browser-regression.mjs

# 只跑指定场景
node docs/qa/round6/browser-regression.mjs --only=P1-cart-late-401-b,P1-1-real-timeout
```

- 浏览器：本机 Chrome `159.0.8154.58`，无头；桌面 `1440×1000`，禁用存储用例
  `390×844`。
- 账户：隔离库固定账户 `qa6-a@luomu.demo`（id 25）、`qa6-b@luomu.demo`（id 26）；
  每轮使用新的 `submissionKey`、商品 SKU 与优惠券编码，避免历史订单干扰。
- 账户 B 在夹具阶段常驻 1 件购物袋商品，用于验证账户切换后的角标来自当前账户。
- 地址、收货人、电话、商品、优惠券均为虚构测试值。
- 浏览器脚本：[`browser-regression.mjs`](./round6/browser-regression.mjs)；原始请求、
  记录与数据库计数见 [`browser-report.json`](./round6/browser-report.json)。

脚本登录夹具会命中「每 IP 10 次/分钟」的登录限流（连续切换账户时尤其明显），
命中后等待窗口结束并重试一次；两次独立完整运行之间重启后端实例以清空限流计数。

## 实现要点

### 1. 购物袋刷新按会话结算

`client/src/lib/sessionScope.ts` 新增一个纯函数模块，用四个状态判断响应归属：

- `generation` / `currentGeneration`：发起请求时的登录会话代次与响应到达时的代次；
- `request` / `currentRequest`：本次购物袋刷新序号与最新序号；
- `aborted`：请求是否已被取消。

`resolveCartRefresh()` 只在三项都仍匹配时返回 `apply`（更新角标）或 `signout`
（当前会话真实 `401 AUTH_REQUIRED`），否则一律 `ignore`。该模块不依赖浏览器或
React，因此由 `pnpm test:unit` 直接覆盖决策表。

`StoreContext.refreshCart()` 改为：

- `api("/cart", { signal, manualAuth: true })`：认证错误由购物袋刷新自行处理，
  不再触发 `api.ts` 的全局 `401` 分发；
- 成功回调先经 `resolveCartRefresh(..., { ok: true })` 判断，再更新 `cartCount`；
- 失败回调只在当前会话真实 `401 AUTH_REQUIRED` 时派发既有的
  `luomu:store-signout`，网络错误、`5xx`、被取代或已取消的响应全部忽略。

`CheckoutPage` 中「下单成功」与「查询原单成功」后的 `refreshCart()` 仍是
`navigate(...)` 之后的 fire-and-forget 调用：不等待、不重试，刷新失败、超时或挂起
都不会阻塞已确认订单打开；恢复入口仍只发送只读 `GET`。

### 2. `backToCartAndReturn()` 的可观察同步

原实现点击「返回购物车」后只等待 URL 变为 `/cart`，随即执行 `page.goBack()`。
URL 变化早于 React 提交路由：此时路由当前位置仍可能是 `/checkout`，浏览器返回
`/checkout` 对路由器而言是原地不动，页面停留在购物袋路由而 URL 已是结算页，
恢复卡片永远不会出现。

现在的顺序是：

1. 点击返回购物车，等待 URL 与 `h1:has-text("购物车")` 可见；
2. 等待购物袋页面自己的 `GET /api/cart` 响应完成；
3. 等待 `.lm-checkout-page` 数量为 0，确认结算界面已卸载；
4. 执行浏览器返回，等待 URL 为 `/checkout`；
5. 等待 `.lm-recovery-card` 渲染后再继续断言。

全程仍使用同一标签页，不改变任何竞态断言。

### 3. 回归脚本新增能力

- `network.cartQueue` 请求门与 `holdResponse()`：可暂缓、真实代理、断开或伪造
  `GET /api/cart` 的响应；`server-logout-then-continue` 动作先真实注销服务端会话
  再放行请求，得到真实 `401`。
- 页面内 fetch 记录器同时记录 `POST /api/orders` 与 `GET /api/cart`，用于证明迟到
  响应确实到达旧实例；每次场景开始时清空，避免旧场景记录误判。
- 退出事件计数器 `window.__qaSignouts`：直接证明旧 `401` 没有派发
  `luomu:store-signout`。
- 角标读取器读取 `.lm-bag-link` 的 `aria-label`，比较账户 A 与 B 的购物袋数量。
- 报告为每个迟到场景记录 `delayedCartRequest`（方法、路径、触发时机、持有页面）、
  `accountSwitch`、`releasedAt`、`lateClientResponse`、最终登录状态字段
  （`afterLateCart401` 中的 `header` / `me` / `protectedOrdersPage` / `signoutEvents`）
  与 `requestSequence`，并在备注中明确「延迟的是购物袋 `GET /api/cart` 的 `401`，
  不是第六轮的下单 `POST /api/orders` `401`」。

## 关键请求顺序：下单成功后的迟到购物袋 `401`

```text
POST /api/orders                                  → 201  14:42:51.052  账户 A，订单 LMDDEAB54D7D6A5BE0B8C2AF22
GET  /api/cart（下单成功触发的刷新）                → 暂缓（请求发起于 14:42:51.079，保持未完成）
POST /api/auth/logout                             → 204  14:42:51.130  同一标签页退出账户 A
POST /api/auth/login（账户 B）                      → 200  14:42:51.214
GET  /api/cart（账户 B 自己的刷新）                 → 200  14:42:51.298
GET  /api/auth/me                                 → 200  14:42:51.331/363  账户 B
（14:42:51.375 释放被暂缓的旧 A 购物袋请求）
GET  /api/cart（旧 A）                             → 401 AUTH_REQUIRED（客户端于 14:42:51.376 收到）
GET  /api/auth/me                                 → 200  14:42:52.296  仍为账户 B
GET  /api/orders（受保护的订单页）                  → 200  14:42:52.340
```

延迟的是**购物袋 `GET /api/cart`** 的 `401 AUTH_REQUIRED`，不是第六轮的
**下单 `POST /api/orders`** 的 `401`。两者在报告中的字段也分开记录：
`delayedCartRequest` / `lateClientResponse` 与第六轮的 `firstResponse` /
`lateClientResponse` 不共用请求门（`network.cartQueue` vs `network.orderQueue`）。


## 响应到达后的核验结果

| 核验项 | 释放旧 `401` 后的实际值 |
| --- | --- |
| 页头 `.lm-user-chip` | `QA6 顾客 B`（青铜） |
| `GET /api/auth/me` | `200`，`id = 26`（账户 B） |
| 受保护的订单页 | `GET /api/orders` → `200`；URL 为 `http://127.0.0.1:5186/orders`，未跳转登录页 |
| 全局退出事件 | `[]`（0 次 `luomu:store-signout`） |
| 购物袋角标 | `1`（账户 B 自己的数据，不是账户 A 的 3 件） |
| 旧请求的客户端结果 | `401`，响应体 `{"code":"AUTH_REQUIRED","error":"QA7 模拟旧会话购物袋 401"}` |
| `POST /api/orders` 增量 | `0`（释放后到场景结束） |

同一场景中，被暂缓的请求在账户切换完成、账户 B 的购物袋刷新返回 `200` 之后才释放，
因此这不是「请求尚未发出」或「请求已被浏览器取消」的情形：页面内 fetch 记录器确实在
账户 B 的页面上下文中收到了这条旧 `401`，但会话代次与请求序号都已变化，响应被忽略。


## P2 回归稳定性

修改前，原脚本独立重跑两次分别在 `P1-1-late-5xx` 与 `P1-1-late-network` 的
「返回购物袋再返回」处超时。修改后：

| 运行 | 脚本 | 结果 |
| --- | --- | --- |
| 第一次（导航修复后） | 21 个场景 | 21/21 |
| 第二次（导航修复后） | 21 个场景 | 21/21 |
| 第三次（加入无 `attemptId` 兼容与真实超时用例） | 23 个场景 | 23/23 |
| 第四次（提交版本，独立后端实例） | 23 个场景 | 23/23 |

前两次针对的是本轮 P2 的导航等待；第三次、第四次是提交版本的完整回归，
其中 `P1-1-real-timeout` 会真实等待约 20 秒的 `ORDER_TIMEOUT_MS`。

## 第六轮关键用例回归

| 用例 | 结果 |
| --- | --- |
| 旧 `409` 只修改所属尝试 | 通过。旧 `409 QUOTE_CHANGED` 到达后第二次尝试的 `attemptId`、备注与 `lastError` 均保留，刷新后仍可查询。 |
| 旧 `201` 与新记录并存 | 通过。旧 `201` 不跳转、不清理新记录，只读查询打开原单，查询阶段 `POST /api/orders` 增量为 0。 |
| 迟到 `503` / 网络失败 | 通过。页面停留在当前订单，已清除的待确认记录未被重建。 |
| 同标识并发 | 通过。两次请求返回同一订单号，订单、明细、事件、提交记录各 1 条，库存只扣 2，优惠券只使用 1 次，购物袋条目清零。 |
| 旧下单 `POST 401`（账户 B） | 通过。页头、`/orders` 与 `/api/auth/me` 均为 B，A 的待确认记录仍在。 |
| 旧下单 `POST 401`（同账户重登） | 通过。旧会话 `401` 不影响新会话。 |
| 真实 20 秒超时 | 通过。真实等待 20 秒后进入恢复页，记录 `lastError` 为「订单请求超时…」；同标识只读查询打开原单，查询期间 `POST` 增量为 0。 |
| 无 `attemptId` 的旧记录 | 通过。第三轮格式（无 `attemptId`、无快照、无账户键）仍显示原购买方式与地址编号，只读查询不改业务数据，刷新后仍可读取。 |

## 自动化回归

实际运行（2026-12-11）：

```text
pnpm typecheck          通过（client + server）
pnpm build              通过（tsc + vite build）
pnpm test:unit          8/8 通过
pnpm test:integration   24/24 通过
浏览器回归              23/23 通过（连续两次，隔离库 luomu_mall_qa6）
```

浏览器报告中的 `consoleErrors` 包含本轮注入的 `401`、`409`、`503`、一次网络中断
与登录限流的 `429`，均为故障注入或夹具重试的预期结果。

## 截图

- [下单成功后旧购物袋 401，账户 B 仍在受保护订单页](./round6/p1-cart-late-401-b-keeps-b.png)
- [同账户重登后旧购物袋 401 不影响新会话](./round6/p1-cart-late-401-relogin-stays-logged-in.png)
- [查询原单成功触发的旧购物袋 401 不影响账户 B](./round6/p1-cart-query-late-401-keeps-b.png)
- [旧购物袋 200 到达后 B 的角标仍为 1](./round6/p1-cart-late-200-keeps-b-badge.png)
- [当前会话真实 401 后重新登录打开原单](./round6/p1-cart-real-401-relogin.png)
- [购物袋网络失败不注销当前账户](./round6/p1-cart-network-ignored.png)
- [购物袋 5xx 不注销当前账户](./round6/p1-cart-5xx-ignored.png)
- [真实 20 秒超时后只读恢复原单](./round6/p1-1-real-timeout-recovered.png)
- [无 attemptId 的旧记录仍可读取](./round6/p1-legacy-record.png)

## 未覆盖项与限制

- 浏览器证据只使用 Chrome 159；未在 Firefox / Safari 上复跑同一竞态。
- 除真实 20 秒超时、真实服务端 `401` 与真实 `409` 外，迟到响应使用 Playwright
  路由暂缓/伪造；这是浏览器侧唯一可控的注入方式。
- 浏览器脚本使用固定 QA 账户与同一隔离库；重复运行会累积历史订单与商品夹具，
  但启动时会清理购物袋与非默认地址、停用旧测试券；每个用例使用新的
  `submissionKey`，不影响断言。
- 登录限流为每 IP 10 次/分钟：脚本命中后等待窗口并重试一次；两次独立运行之间
  重启后端实例。
- 「购物袋刷新超时/挂起」依赖刷新调用不阻塞导航；脚本覆盖了网络失败与 `5xx`，
  未单独等待浏览器网络层的永久挂起。

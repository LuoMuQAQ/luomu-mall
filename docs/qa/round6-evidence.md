# 第六轮整改验收证据（2026-12-11）

基线提交：`c37b01d`。本轮只收紧结算请求的归属判断，不改变服务端计价、幂等提交、
只读查单与订单快照语义。所有浏览器写操作、夹具与订单只存在于隔离库
`luomu_mall_qa6`；集成测试继续使用 `luomu_mall_test`，两者互不覆盖。

## 结论

| 项目 | 实际结果 |
| --- | --- |
| P1-1 旧下单响应只能修改所属尝试 | 通过。旧 `409 QUOTE_CHANGED` 晚到后，第二次尝试的记录、备注与 `attemptId` 均保留；刷新后仍可查询并继续恢复。 |
| P1-1 迟到网络失败 / `5xx` | 通过。原单已由只读查询打开并清除记录后，旧请求的 `503` 与网络失败都没有重建记录，页面停留在当前订单。 |
| P1-1 旧 `200/201` 与新记录并存 | 通过。旧请求真实返回 `201` 并创建原单，旧回调不跳转、不清理新记录；当前页通过原标识 `GET` 打开原单，查询期间 `POST /api/orders` 增量为 0。 |
| P1-1 同标识真实并发 | 通过。页面请求与独立请求同时使用同一 `submissionKey`，返回 `201`/`200` 同一订单号；订单、明细、事件、提交记录各 1 条，库存只扣 2，优惠券只使用 1 次，购物袋条目清零。 |
| P1-2 旧账户 `401` 与账户 B | 通过。A 的迟到 `401` 不再触发全局退出；页头、`/orders` 与 `/api/auth/me` 均为 B，A 的待确认记录仍在。 |
| P1-2 同账户退出再登录 | 通过。旧会话的迟到 `401` 不影响新会话，页头、`/api/auth/me` 与记录均保持。 |
| P1-2 当前会话真实失效 | 通过。服务端真实 `401` 后保留记录、`submissionKey` 与恢复标记；重新登录回跳只发 1 次 `GET /api/orders/submissions/:key`，打开已成立订单，`POST /api/orders` 数量前后不变。 |
| 第五轮与常规路径 | 通过。地址正文漂移、同 SKU 改规格、禁用存储、继续购买后查询、正常购物袋、立即购买、新标签页 URL-only 恢复均复验。 |
| 自动化 | `pnpm typecheck` 通过；`pnpm build` 通过；`pnpm test:unit` 5/5；`pnpm test:integration` 24/24；浏览器脚本 14/14。 |

## 环境与夹具

```powershell
# 初始化与启动指向同一隔离库
$env:DB_NAME = "luomu_mall_qa6"
$env:MAIL_MODE = "mock"
$env:CHECKOUT_QUOTE_SECRET = "local-qa6-stable-secret"
pnpm db:init

# 后端
$env:PORT = "3106"
node server/src/index.ts

# 另一个终端启动前端（Vite 代理到 3106）
cd client
$env:PORT = "3106"
pnpm exec vite --port 5186 --strictPort --bypass-lock
```

浏览器脚本按以下顺序解析 Playwright：本地 `playwright` / `playwright-core`、
`PLAYWRIGHT_MODULE`，最后是全局 `@playwright/cli/node_modules/playwright`。
默认 Chrome 路径为 `C:/Program Files/Google/Chrome/Application/chrome.exe`，可用
`CHROME_PATH` 覆盖。

- 浏览器：本机 Chrome `159.0.8154.58`，无头；桌面 `1440×1000`，禁用存储用例
  `390×844`。
- 账户：隔离库固定账户 `qa6-a@luomu.demo`、`qa6-b@luomu.demo`；每轮使用新的
  `submissionKey`、商品 SKU 与优惠券编码，避免历史订单干扰。
- 地址、收货人、电话、商品、优惠券均为虚构测试值；截图中的地址不再来自真实用户。
- 浏览器脚本：[`browser-regression.mjs`](./round6/browser-regression.mjs)。
  原始步骤、请求顺序、记录内容与数据库计数见
  [`browser-report.json`](./round6/browser-report.json)。

```bash
node docs/qa/round6/browser-regression.mjs
# 或只跑指定场景
node docs/qa/round6/browser-regression.mjs --only=P1-1-409,P1-2-real-401
```

脚本拒绝在 `QA_DB` 等于 `DB_NAME` / `DB_TEST_NAME` 或名称不像隔离库时运行。
连续多次运行可能触发登录限流（10 次/分钟）；重启后端或等待一分钟后重跑。

## 实现要点

### 1. 每次提交尝试独立身份

- `PendingSubmission` 新增 `attemptId`；提交前与记录一起落 `sessionStorage`。
- `pendingSubmissionBelongsTo(key, userId, attemptId)` 判断记录是否仍属于本次尝试。
- 没有 `attemptId` 的旧恢复记录仍按原格式读取、展示和恢复；只是不会被任何新尝试的
  迟到回调当成自己的记录。旧链接与旧记录保持兼容。
- `submit()` 的成功、明确失败、网络失败/超时/`5xx` 回调：
  - **界面**只在 `active.current`（结算实例仍挂载）且
    `isSessionCurrent(generation)`（登录会话代次未变）时执行；
  - **记录**只在 `pendingSubmissionBelongsTo(...)` 为真时更新或清除；
  - 已清除的记录不会被迟到失败重建，被新尝试覆盖的记录不会被旧尝试改写。
- 旧请求若实际创建了订单，当前页面通过始终保留的 `submissionKey` 查询入口打开它。

### 2. 下单认证错误由结算实例处理

- `postOrder()` 使用 `api(..., { manualAuth: true })`：迟到的下单 `401` 不再派发
  `luomu:store-signout`，不会把当前登录的 B（或重新登录的 A）注销。
- `StoreContext` 暴露 `sessionGeneration` 与 `isSessionCurrent`；账户切换、退出后
  重新登录都会递增代次。
- 当前会话真实 `401` 时，结算实例把恢复状态设为 `error + auth`，保留原记录、
  `submissionKey` 与恢复标记，并显示「重新登录并继续查询」。回跳后以 `GET`
  查询原标识，不补发 `POST /api/orders`。
- 恢复摘要新增「买家备注」，便于刷新后核对第二次尝试的备注。

## 关键请求顺序

### P1-1 旧 `409` 晚到

```text
POST /api/orders                     → 浏览器暂缓（第一次尝试，备注为空）
GET  /api/orders/submissions/:key    → 200 { found: false }
POST /api/orders                     → 第二次尝试，浏览器模拟网络中断（记录已保存，备注为新备注）
（修改夹具价格，使第一次报价失效）
POST /api/orders（释放第一次）        → 409 { code: QUOTE_CHANGED }
刷新页面
GET  /api/orders/submissions/:key    → 200 { found: false }
```

结果：第二次记录的 `attemptId`、备注与 `lastError` 均未变化；页面仍在恢复页，
刷新后可继续购买。该场景没有创建订单（`business.order = null`）。

### P1-1 已解决后收到迟到失败

```text
POST /api/orders                     → 浏览器暂缓
POST /api/orders（独立 API，同标识/同报价）→ 201（真实订单）
GET  /api/orders/submissions/:key    → 200 { found: true, orderNo }
GET  /api/orders/:orderNo            → 200
（记录已清除）
POST /api/orders（释放旧请求）        → 503 或浏览器网络失败
```

结果：URL 仍为 `/orders/:orderNo`，记录保持 `null`；旧响应没有重建待确认记录。

### P1-1 旧 `201` 与新记录并存

```text
POST /api/orders                     → 浏览器暂缓（第一次尝试）
GET  /api/orders/submissions/:key    → 200 { found: false }
POST /api/orders                     → 第二次尝试，浏览器网络中断（记录保存）
POST /api/orders（释放第一次）        → 201（唯一订单）
GET  /api/orders/submissions/:key    → 200 { found: true }
GET  /api/orders/:orderNo            → 200
```

结果：旧 `201` 到达时 URL 仍为结算链接、提交按钮仍为「正在提交…」、第二次记录与
`attemptId` 不变、「查询原提交」入口仍在；该入口只发 `GET` 并打开原单，随后第二次
响应丢失也没有重建记录或离开原单。查询阶段 `POST /api/orders` 增量为 0。

### P1-2 账户 B / 同账户重登

```text
POST /api/orders                     → 浏览器暂缓（账户 A）
POST /api/auth/logout                → 204（退出 A）
POST /api/auth/login（B / 或 A）     → 200
GET  /api/auth/me                    → 200（B / 或 A）
GET  /api/orders                     → 200
POST /api/orders（释放旧 A 请求）     → 401 AUTH_REQUIRED
GET  /api/auth/me                    → 200（仍为 B / 或 A）
```

结果：页头、受保护页面与 `/api/auth/me` 保持一致；A 的待确认记录仍在；没有出现
全局退出事件导致的登录页跳转。

### P1-2 当前会话真实失效

```text
POST /api/orders/preview             → 200（签名报价）
POST /api/orders（独立 API，同标识/同报价）→ 201（预置真实订单）
POST /api/auth/logout（浏览器 Cookie）→ 204（服务端会话失效）
POST /api/orders（页面当前尝试）      → 401 AUTH_REQUIRED
写入待确认记录与 resume 标记
点击「重新登录并继续查询」
POST /api/auth/login                 → 200
GET  /api/orders/submissions/:key    → 200 { found: true }
GET  /api/orders/:orderNo            → 200
```

结果：登录回跳后恢复只发 `GET`；`POST /api/orders` 数量保持 10，与登录前相同；
记录在打开订单后清除。

## 真实订单与副作用

同标识并发场景（购物袋 1 行 × 2 件，优惠券 `FIXED 700`）：

| 指标 | 结果 |
| --- | --- |
| 两次请求状态 | `201` + `200` |
| 订单号 | `LMEB0118DDA85854BA1988E4C1`（相同） |
| 订单明细 | 1 行 |
| 订单事件 | 1 条 |
| 提交记录 | 1 条 |
| SKU 库存 | 200 → 198 |
| 优惠券 `used_count` | 1 |
| 购物袋条目 | 0 |

旧 `201` 真实创建的原单：`LM9EBA66425D2B1B9623CD7E4E`，状态
`PENDING_PAYMENT`，明细 1 行、事件 1 条、提交记录 1 条。旧 `201` 到达时第二次
提交仍挂起、按钮为「正在提交…」、记录与 `attemptId` 不变、「查询原提交」入口仍在；
直接从该入口只发 `GET` 打开原单并清除记录，随后才放行第二次尝试的丢失响应，
记录保持已解决、页面停在原单。

迟到失败的两笔真实订单：`LM240E1211959E532D75CAC657`（迟到 `503`）与
`LM3918A30A4590E4EE85C5D4CD`（迟到网络失败），均保持“打开原单、记录已清除”。
真实 `401` 预置订单 `LM9ED86F977DDCAA83B74C220F`；当前报价变化订单
`LM90FBC445A3447D04095BE6F3`；地址漂移订单 `LMD446EE2DDED7B7E5D05C2C1E`；
禁用存储订单 `LM21003936FB77F168E5377E6D`。

## 第五轮与常规路径回归

| 路径 | 实际结果 |
| --- | --- |
| 地址列表旧正文 + 报价新正文 | 提交按钮禁用；确认区显示报价中的新地址；点击「我已核对最新收货信息」后 `201`，订单地址快照为 `QA6 地址新正文` / `QA6 虚构地址漂移新正文 2 号`。 |
| 同 SKU 同价改规格 | 旧报价 `409 QUOTE_CHANGED`，库存 200 不变、无订单；页面展示「墨黑 · 胡桃木」后再次提交 `201`，库存只扣 1，订单明细为新规格。 |
| 禁用 `sessionStorage` | 从商品详情「立即购买」进入正常试算，`recovery = 0`，提交 `201`；没有因读取不到记录而清除或阻塞成功流程。 |
| 继续购买后保留原提交查询 | 查询明确无记录后才出现「继续购买」；继续后仍保留查询入口，旧 `201` 到达后只通过 `GET` 打开原单。 |
| 正常购物袋结算 | 订单 `LM24AB663B0106AB6A9628C811`，购物袋条目被消费。 |
| 正常立即购买 | 订单 `LM7F95F18F27AF7358D56A1D56`，只发 1 次下单 `POST`。 |
| 新标签页 URL-only 恢复 | 订单 `LM9EBA66425D2B1B9623CD7E4E`；新标签页只发 1 次 `GET /submissions`，`POST /api/orders` 为 0。 |

## 自动化回归

实际运行（2026-12-11）：

```text
pnpm typecheck          通过（client + server）
pnpm build              通过（tsc + vite build）
pnpm test:unit          5/5 通过
pnpm test:integration   24/24 通过
浏览器回归              14/14 通过（Chrome 159 headless，隔离库 luomu_mall_qa6）
```

浏览器报告中的 `consoleErrors` 包含 `401`、`409`、`503` 与一次网络中断，均为本轮
故障注入的预期结果，不是页面未处理异常。

> 第七轮在同一脚本上增加了迟到购物袋 `GET /api/cart`、真实 20 秒超时与无 `attemptId`
> 旧记录场景，并将报告写入同一 `browser-report.json`；本文件的 14/14 是第六轮基线结果，
> 当前完整结果（23 个场景）见 [`round7-evidence.md`](./round7-evidence.md)。

## 截图

- [旧 `409` 后新记录与备注仍在](./round6/p1-1-old-409-keeps-new-record.png)
- [旧 `201` 后查询打开原单](./round6/p1-1-old-201-recovered-order.png)
- [迟到 `503` 后停留在当前订单](./round6/p1-1-late-5xx-stays-on-order.png)
- [迟到网络失败后停留在当前订单](./round6/p1-1-late-network-stays-on-order.png)
- [同标识并发只产生一笔订单](./round6/p1-1-concurrent-single-order.png)
- [旧账户 `401` 后账户 B 仍登录](./round6/p1-2-late-401-account-b-keeps-b.png)
- [同账户重新登录后旧 `401` 不影响新会话](./round6/p1-2-same-account-relogin-stays-logged-in.png)
- [真实 `401` 后重新登录打开原单](./round6/p1-2-real-401-recovered-order.png)
- [地址漂移确认后下单](./round6/r5-address-drift-confirmed.png)
- [禁用存储时正常结算](./round6/r5-storage-blocked-checkout.png)

## 未覆盖项

- `ORDER_TIMEOUT_MS = 20s` 的真实超时分支没有等到 20 秒；迟到网络失败与 `503`
  已覆盖同一个 `isAmbiguousFailure` 分支，前端超时也会进入该分支。未单独跑满
  20 秒的用例。
- 浏览器证据只使用 Chrome 159；未在 Firefox / Safari 上复跑同一竞态。
- 浏览器脚本使用固定 QA 账户和同一隔离库；重复运行会累积历史订单与商品/SKU
  夹具，但启动时会清理非默认地址、停用旧测试券、清空购物袋；每个用例使用新的
  `submissionKey`，不会影响断言。连续运行过快可能触发登录限流。
- 「旧 `409`」用例中服务端 `409` 是真实的（改价导致报价失效），第二次尝试的
  网络中断是浏览器侧模拟；两类证据在 `browser-report.json` 中分别以
  `firstServerResponse` / `firstResponse` 与 `lateClientResponse` 标注。

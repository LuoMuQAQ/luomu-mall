# 第五轮整改验收证据（2026-12-11）

基线提交：`c5d6776`。本轮在隔离测试库 `luomu_mall_test` 中完成复现与复验；服务端以
`DB_NAME=luomu_mall_test` 启动，初始化与启动指向同一个库，报价密钥使用固定的
`CHECKOUT_QUOTE_SECRET`。测试账户 A/B、商品夹具、优惠券和订单只存在于该库。

复现/故障注入脚本与夹具说明见 [`round4/fault-injection.md`](./round4/fault-injection.md)。
本轮截图统一遮盖测试收货人、完整手机号和详细地址；请求顺序、响应状态、报价 /
订单快照哈希及库存 / 券 / 购物袋前后值以
[`round5/browser-report.json`](./round5/browser-report.json) 和数据库查询为准。

## 结论

| 项目 | 结果 |
| --- | --- |
| P1-1 确认内容 = 报价 = 订单快照 | 通过：地址列表仍是旧正文时，确认区取自签名报价的新正文并阻止提交；用户明确确认后 `201`，报价/订单/数据库快照三者地址哈希一致。报价后改地址返回 `409 QUOTE_CHANGED`，订单、明细、事件、库存、购物袋均不变。 |
| P1-2 同 SKU 改规格旧报价失效 | 通过：同 ID、同价、同件数下改 `spec_summary` / `spec_json` 或商品标题，旧报价返回 `409 QUOTE_CHANGED`；库存、券、购物袋、事件不变。前端展示最新规格后由用户再次提交才创建订单；已创建订单改规格后按提交标识重放仍返回原单快照。 |
| P1-3 禁用存储仍可开始新购买 | 通过：`sessionStorage` getter 抛错和写入抛错两种情况下，「立即购买」「去结算」「开始新的购买」和登录回跳都能进入正常试算并显式提交；新标签页只凭原 URL 仍只读查单。 |
| P1-4 继续购买后仍可查原提交 | 通过：查询无记录后「继续购买」，购物袋空、`500`、永久挂起或试算失败时，当前页面始终保留「查询原提交」；原 POST 晚到并消费条目后，只发 `GET` 即打开原单，`postsAfterContinue = 0`。 |
| 自动化 | `pnpm typecheck`、`pnpm build` 通过；`test:unit` 5/5；`test:integration` 24/24。 |
| 桌面 / 手机 | 桌面 `1440×1000` 与手机 `390×844` 均覆盖；手机截图见 P1-3、P1-4。 |

## 修复前复现（摘要）

在修改代码前，以同一隔离库和真实 Chrome 按原步骤复现：

| P1 | 复现结果 |
| --- | --- |
| P1-1 | `/api/addresses` 返回旧地址后，在试算前修改同一地址 ID。试算响应地址已是新正文，页面地址卡仍显示旧正文；点击提交返回 `201`，订单 `LM56EE1C1D5CDAEFA5CEE9795C` 的快照为**新**地址。 |
| P1-2 | 拿到「岩灰」报价后只改 `spec_summary` / `spec_json`，SKU ID、件数、售价不变；旧报价提交 `201`，订单 `LM11153C308167CB3A5ECDA4A3` 保存「墨黑」。只改商品标题时订单 `LMB55B83B3138AD37B63636FF8` 保存新标题。 |
| P1-3 | 页面加载前禁用 `sessionStorage` 后点击「立即购买」，直接进入「暂未查到订单」；点击「开始新的购买」生成新标识后仍回到相同恢复页，无法进入试算。 |
| P1-4 | 延迟原 POST，先查询得到无记录；继续购买后放行原 POST，服务端订单 `LM3FD1F5286E198FB4BB239C2B` 已创建且购物袋条目被消费，页面只显示「原购物袋商品已变化」和「返回购物车」，没有查询入口。 |

## P1-1 页面确认的地址 = 报价 = 订单快照

### 旧地址列表 + 试算前改正文

请求顺序：

```text
GET  /api/addresses                       → 200（旧正文快照）
POST /api/orders/preview                 → 200（路由放行前修改同一地址 ID；签名报价为新正文）
POST /api/orders（用户点击提交）          → 201
GET  /api/orders/:orderNo                 → 200
```

界面结果：

- 地址列表卡片仍为旧正文；
- 「收货信息（本次报价）」显示报价中的新收货人、电话、地区和完整地址；
- 出现「收货地址已更新，请重新确认」，提交按钮为「请先确认收货信息」且禁用；
- 点击「我已核对最新收货信息」后才开放提交。

订单结果：

| 指标 | 结果 |
| --- | --- |
| 订单号 | `LM0DE1559794DCCD0D69B4803C` |
| 状态 / 实付 | `PENDING_PAYMENT` / `¥334.00`（SKU 2「米白」× 1） |
| 报价地址哈希 | `028662cf714d2724` |
| API 订单地址哈希 | `028662cf714d2724` |
| 数据库 `address_snapshot_json` 哈希 | `028662cf714d2724` |
| 三者一致 | 是 |

截图：[旧地址列表与报价确认区、禁用提交](./round5/p1-1-address-drift-desktop.png)、
[提交后的订单详情（地址已遮盖）](./round5/p1-1-order-desktop.png)。

### 报价返回后再改地址正文

请求顺序：

```text
POST /api/orders/preview                 → 200
（修改同一地址 ID 的收件人、电话、省、市、区、详细地址）
POST /api/orders                         → 409 QUOTE_CHANGED
POST /api/orders/preview                 → 200（最新正文）
POST /api/orders（用户再次明确提交）      → 201
```

业务数据前后对照：

| 指标 | 失败前 | 失败后 |
| --- | --- | --- |
| 该用户 + SKU 订单数 | 0 | 0 |
| 订单事件 | 0 | 0 |
| SKU 库存 | 10 | 10 |
| 购物袋条目 / 件数 | 1 / 1 | 1 / 1 |

页面在 `409` 后立即展示最新地址，提交按钮重新可用；再次明确提交后订单
`LM7CD6F91C308D466C629F2A14` 的地址快照哈希与最新报价哈希均为 `c768012330b73da7`。

截图：[`409` 后展示最新地址并等待再次确认](./round5/p1-1-address-changed-after-quote.png)。

## P1-2 同 SKU 改规格后旧报价必须失效

### 购物袋路径：规格摘要 + 结构化规格

夹具：`sku_code = QA5E-e4f0be67-SPEC-c7eb00-S`，SKU ID、售价 `¥150.00`、件数 1 保持不变。
报价后把 `spec_summary` 从「岩灰」改为「墨黑」，`spec_json` 从
`{"颜色":"岩灰","材质":"铝合金"}` 改为 `{"颜色":"墨黑","材质":"铝合金"}`。

请求顺序：

```text
POST /api/orders/preview                 → 200（签名含岩灰）
（同 SKU 同价改规格）
POST /api/orders                         → 409 QUOTE_CHANGED
POST /api/orders/preview                 → 200（签名含墨黑）
POST /api/orders（用户再次明确提交）      → 201
```

失败前后对照：

| 指标 | 失败前 | 失败后 |
| --- | --- | --- |
| 订单数 | 0 | 0 |
| 订单事件 | 0 | 0 |
| SKU 库存 | 10 | 10 |
| 购物袋条目 / 件数 | 1 / 1 | 1 / 1 |
| 测试券 `used_count` | 0 | 0 |

再次提交后订单 `LM0941AAF777D7EEF21C46677B` 的明细为「墨黑」× 1，SKU 库存变为 9；
测试券只在本单使用一次。页面先显示「岩灰」，失败后显示「墨黑」并要求再次点击提交。

截图：[旧报价被拒后显示最新规格](./round5/p1-2-spec-changed.png)。

### 立即购买路径：同 ID 同价只改标题

`skuId`、件数、售价均不变，只把商品标题改为「QA5E 标题已改 …」。旧报价返回
`409 QUOTE_CHANGED`，库存保持 10；新报价后提交 `201`，订单
`LM2806E64F924D7C3E9D0C5849` 的明细标题为新标题。

随后再次修改该 SKU 的规格，并用同一 `submissionKey` + 旧报价重放：

```text
POST /api/orders  → 200 { idempotentReplay: true, orderNo: LM2806E64F924D7C3E9D0C5849 }
GET  /api/orders/LM2806E64F924D7C3E9D0C5849 → 明细规格仍为「白色」
```

即已创建订单仍优先返回原单，不受后来改规格影响。

### 缺少 / 过期报价凭据

前端对两种异常试算响应均禁用下单：

| 异常 | 页面结果 |
| --- | --- |
| `200` 但无 `quoteToken` | 显示「本次试算没有返回报价凭据，不能提交」，按钮「请重新试算」禁用；点击「重新试算」后恢复为「提交订单」。 |
| `quoteExpiresAt` 已过期 | 显示「本次报价已过期，请重新试算并确认最新金额后再提交」，按钮禁用；重新试算后恢复。 |

截图：[缺少报价凭据](./round5/p1-2-missing-token.png)、
[报价已过期](./round5/p1-2-expired.png)。

服务端仍保留旧客户端兼容：不发送 `quoteToken` 的请求可以正常下单（集成测试 `R5-2`
覆盖）；新前端始终发送凭据。

## P1-3 禁用会话存储时，正常购买仍可开始

### getter 抛错

在页面脚本前执行：

```js
Object.defineProperty(window, 'sessionStorage', {
  get() { throw new DOMException('sessionStorage disabled', 'SecurityError'); },
});
```

结果：

| 动作 | 结果 |
| --- | --- |
| 商品详情「立即购买」 | 进入 `/checkout?skuId=1&quantity=1&submission=…`，商品「岩灰」× 1、`¥329.00`，`recovery = 0`，提交可用；显式提交 `201`，订单 `LM9ECFFB0F70CD3321174D90ED`。 |
| 购物袋「去结算」 | 进入正常试算，商品「米白」× 1、`¥334.00`，提交可用。 |
| 登录回跳（`390×844`） | 「立即购买」→ 登录页 `redirect` 保留完整结算链接 → 登录后回到结算，商品「岩灰」× 1，提交可用。 |
| 恢复页「开始新的购买」 | 旧标识 `0cbcca30a93509663e495ad8` → 新标识 `8fcf120a-…`，进入正常试算，提交可用。 |
| 新标签页只凭 URL | 打开原结算链接，只发 `GET /api/orders/submissions/…` 并进入原单 `LM9ECFFB0F70CD3321174D90ED`。 |

### 写入抛错

`sessionStorage` 读取正常，但 `setItem` 抛 `QuotaExceededError`：点击「立即购买」仍进入
正常试算，`writeFails = true`、`recovery = 0`、提交可用。

截图：

- [立即购买（禁用 getter）](./round5/p1-3-storage-blocked-buy-now.png)
- [购物袋去结算（禁用 getter）](./round5/p1-3-storage-blocked-cart.png)
- [登录回跳 `390×844`](./round5/p1-3-login-return-mobile.png)
- [写入失败](./round5/p1-3-write-failure.png)
- [开始新的购买](./round5/p1-3-start-new.png)
- [新标签页只凭 URL 恢复](./round5/p1-3-new-tab-url-only.png)

两种存储故障注入后的界面相同，因此「立即购买」与「写入失败」两张截图内容一致是预期结果；
注入方式的差异由报告字段 `storageAccess: "throws"` 与 `writeFails: true` 区分。

## P1-4 查询未找到后，继续购买仍能查原提交

### 先查不到 → 继续购买 → 原 POST 成功 → 条目消失

```text
POST /api/orders（浏览器延迟 5 秒补交，页面先进入待确认）
GET  /api/orders/submissions/:key        → 200 { found: false }
（点击「继续购买」；购物袋 GET 延迟到原 POST 成功之后返回空）
GET  /api/orders/submissions/:key        → 200 { found: true, orderNo: LMC1EEFAD87421AC047C15208A }
GET  /api/orders/LMC1EEFAD87421AC047C15208A → 200
```

页面状态：

- 查询无记录前 `idleContinue = 0`，查询返回无记录后 `missingContinue = 1`；
- 购物袋条目已消失，页面仍显示「原购物袋商品已变化」，但同时保留「查询原提交」入口；
- 点击查询只发 `GET`，`postsAfterContinue = 0`，直接打开原单；
- 原单 `LMC1EEFAD87421AC047C15208A` 状态 `PENDING_PAYMENT`。

截图：[继续购买后保留查询原提交入口](./round5/p1-4-continue-query-panel.png)、
[手机 `390×844` 打开原单](./round5/p1-4-order-mobile.png)。

### 购物袋空、错误、挂起与试算失败

| 购物袋 / 试算状态 | 页面保留查询入口 | 查询结果 |
| --- | --- | --- |
| 原 POST 成功、条目消失（空） | 是 | 打开 `LMC1EEFAD87421AC047C15208A` |
| `/api/cart` 返回 `500` | 是，同时显示「重试」 | 打开 `LMA2E5905A2C340E2464AB81D5` |
| `/api/cart` 永久挂起 | 是，显示「正在加载…」 | 打开 `LMDD1A9488B70A5E43329E265B` |
| 地址被删除 / 试算失败 | 是 | 打开原单（独立于购物袋和试算） |

截图：[购物袋 `500` 时保留查询](./round5/p1-4-cart-error.png)、
[购物袋挂起时保留查询](./round5/p1-4-cart-hang.png)。

### 迟到 401 与账户 B

账户 A 的查询请求被挂起，期间在同一上下文登录账户 B，再放行 A 的 `401`：

| 检查项 | 结果 |
| --- | --- |
| `GET /api/auth/me` | 账户 B，`accountB = true` |
| 页面 | 保留 A 的待确认提示和「重新登录并继续查询」，未跳转 |
| A 的待确认记录 | 仍为 1 条，未被旧响应清除 |
| A 的迟到 `401` | 只标记本次查询未授权，不触发全局登出 |

截图：[迟到 `401` 不注销账户 B](./round5/p1-4-late-401-account-b.png)。

### 查询网络失败

`GET /api/orders/submissions/:key` 首次网络失败时，页面显示「重新查询」，不出现
「继续购买」；再次查询成功后才打开原单。集成测试 `R4-1` 同时断言重复只读查询前后
订单、明细、事件、提交记录、库存、券和购物袋完全一致。

## 第四轮回归

| 路径 | 结果 |
| --- | --- |
| 购物袋已消费后恢复 | 原单 `LME749CCBA49E601AD87DD145D` 通过 `GET` 打开；购物袋空/错/挂起均不影响已确认订单跳转。 |
| 登录失效回跳 | 清除 Cookie 后查询返回 `401`，页面保留完整结算链接；登录 A 后自动续查，打开 `LME749CCBA49E601AD87DD145D`。请求日志只含两次 `GET /api/orders/submissions/:key`。 |
| 新标签页只凭原链接恢复 | 只输入 `/checkout?items=999999&submission=…`，只发 `GET` 并打开 `LM9ECFFB0F70CD3321174D90ED`；没有 `POST /api/orders`。 |
| 确认结果只发 GET | 查询/再次查询均只调用 `GET /api/orders/submissions/:key`；晚到原 POST 由服务端处理，不由页面补发。 |
| 正常立即购买隔离 | 立即购买订单 `LM76FC1ECAE2510CCBB749811C` 成功后，购物袋仍保留 SKU 2、SKU 3 各 1 件且勾选状态不变。 |
| 正常购物袋结算 | 订单 `LM0317153E90B0209C996B09FF` 只含购物袋中的 SKU 2、SKU 3；结算后购物袋 0 条。 |
| 账户隔离 | 集成测试 `R4-1` 覆盖未知标识与其他账户标识返回相同 `{found:false}`；本轮迟到 `401` 用例确认账户 B 登录状态未被 A 的旧响应注销、A 的恢复记录未被清除。 |
| 手机视口 | 登录回跳、继续购买查询、订单详情均在 `390×844` 完成。 |

截图：[登录失效回跳后的原单](./round5/regression-401-login-return.png)、
[正常购物袋结算订单](./round5/regression-cart-order.png)。

## 自动化回归

新增或扩展的测试：

- `R5-1`：同一地址 ID 的收件人、电话、省、市、区、详细地址逐个变化均使旧报价返回
  `409 QUOTE_CHANGED`，订单/事件/库存/购物袋不变；最新报价可 `201`，订单
  `address_snapshot_json` 与报价地址六字段逐一相等。
- `R5-2`：同 SKU 同价改 `spec_summary` + `spec_json` 返回 `409`；只调整规格 JSON 字段
  顺序不误判；改商品标题返回 `409`；失败时库存、券、购物袋、事件不变；下单后改规格
  按同一 `submissionKey` 重放返回 `200` 原单原快照；立即购买路径同样校验；无
  `quoteToken` 的旧客户端仍可下单。
- 单元测试新增规格 JSON 规范化：键顺序不同得到相同结果，内容不同得到不同结果。
- 既有 `R4-1`、`R4-2`、`R4-3a`、`R4-3b`、`P1-4`～`P1-6` 继续覆盖只读查询、地址/价格/
  券/过期报价、晚到 POST 两种顺序、同键并发和旧客户端兼容。

实际运行（2026-12-11）：

```text
pnpm typecheck          通过
pnpm build              通过
pnpm test:unit          5/5 通过
pnpm test:integration   24/24 通过
```

## 隔离库最终状态

本次证据账户 `qa5-evidence-e4f0be67-a@luomu.demo`（A）与
`qa5-evidence-e4f0be67-b@luomu.demo`（B）：

| 指标 | A | B |
| --- | ---: | ---: |
| 订单 | 12 | 0 |
| 订单明细 | 13 | 0 |
| 订单事件 | 12 | 0 |
| 提交记录 | 12 | 0 |
| 购物袋条目 | 0 | 0 |

12 笔订单均为 `PENDING_PAYMENT`，每笔只有 1 条事件；晚到/并发用例没有产生重复订单。
夹具 SKU `QA5E-e4f0be67-SPEC-c7eb00-S` 库存从 10 降到 9，测试券
`QA5E-e4f0be67-C` 只使用 1 次；失败路径前后库存、券和购物袋保持不变。

为避免历史验收订单耗尽演示 SKU，本轮在隔离库把演示 SKU 1/2/3 的库存统一补足到 50
后再执行浏览器证据；这只影响 `luomu_mall_test`，不涉及开发库或生产库。

## 剩余限制

- 报价签名密钥默认是进程内随机值。生产环境必须设置稳定的 `CHECKOUT_QUOTE_SECRET`，
  否则进程重启后未过期的旧报价会要求重新试算（不会创建错误订单）。本轮升级后旧版本
  签发的报价会因指纹字段增加而返回 `409 QUOTE_CHANGED`，需要重新试算。
- 不发送 `submissionKey` / `quoteToken` 的旧客户端保持原有兼容语义；新前端始终发送。
- 禁用存储时刷新/重开页面会失去「刚发起」标记和原提交参数；用户仍可只读查单或从
  恢复页「开始新的购买」重新试算，但无法自动还原原购买范围。
- 同一标识不会自动换键重发；只有用户明确「开始新的购买」才生成新标识。
- 地址列表与报价正文不一致时，确认区以签名报价为准并要求显式核对；地址列表本身不会
  被自动改写为报价内容，避免用当前地址掩盖历史报价。

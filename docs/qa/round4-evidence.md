# 第四轮整改验收证据（2026-12-11）

基线提交：`d3a79dc`。本轮在隔离测试库 `luomu_mall_test` 中完成浏览器验收；测试账户 A、B、
测试优惠券与测试订单只存在于该库。复现步骤、故障注入 harness 与截图遮盖方法见
[`round4/fault-injection.md`](./round4/fault-injection.md)。

## 结论

| 项目 | 结果 |
| --- | --- |
| P1-1 确认提交结果只读 | 通过：首次 POST 被拦截后，「确认提交结果」只发 `GET /api/orders/submissions/:key`；订单数保持 0；继续购买显示最新 3 件后才由用户明确提交 |
| P1-1 原单快照 / 报价变化 | 通过：价格改变后查询打开原订单快照；原单不存在时地址、优惠变化先展示最新信息并禁用提交，清除失效券后才允许再次提交 |
| P1-2 购物袋已消费 | 通过：`/cart` 返回空、`500`、永久挂起时，刷新原链接仍显示恢复入口；查询打开同一订单；带 `items=` 的旧链接同样按原标识恢复 |
| P1-3 会话失效 / 换账户 / 新标签页 | 通过：`401` 后登录回跳并自动续查；新标签页与禁止 `sessionStorage` 的上下文仅凭 URL 恢复；账户 B 查询同标识得到 `{found:false}`，A 的恢复记录未被清除 |
| P1-3 晚到原 POST | 通过：查询先返回无记录，原 POST 5 秒后补交，再次查询打开该原订单；同一标识只有一笔订单 |
| 既有幂等与旧客户端 | 通过：同键并发只落一笔；原单取消后查询返回 `CANCELLED`；不传 `submissionKey` / `quoteToken` 的旧客户端仍可正常下单 |
| 自动化 | `typecheck`、`build` 通过；`test:unit` 4/4；`test:integration` 22/22 |
| P2 交付补正 | 第三轮 17 个图片链接已补 `round3/` 前缀；手机视口标注已按实际尺寸更正；新增格式无效与格式有效但不存在两张独立截图；晚到保存失败使用红色错误样式并保留抽屉、草稿、焦点 |

## 实际请求与响应

| 场景 | 实际请求 | 响应 | 订单 / 界面结果 |
| --- | --- | --- | --- |
| 首次提交被拦截 | `POST /api/orders`（浏览器 `block-once`） | 未到服务端 | 页面进入待确认，订单数 0 |
| 确认提交结果 | `GET /api/orders/submissions/3eeffa15-2b7c-4e10-b9e3-e19aa6b487de` | `200 {found:false}` | 显示「暂未查到订单」，不创建订单 |
| 继续购买 | `POST /api/orders/preview` | `200`（3 件、¥1,002.00） | 显示最新报价，提交按钮可用 |
| 明确提交 | `POST /api/orders` | `201` | 订单 `LMDE0849DAE328CA65B346E0F2` |
| 原单已创建、价格变化 | `POST /api/orders`（服务端 `201`，浏览器丢弃响应）→ `GET /api/orders/submissions/:key` | `200 found` | 打开 `LM3B4032339568EBFE789E78FE` 原快照 |
| 原单不存在、地址/券变化 | `GET .../submissions/:key` → `POST /api/orders/preview` | `200 {found:false}` → `409 COUPON_UNAVAILABLE` | 显示最新地址，提交禁用；清除券后新报价 |
| 购物袋已消费 | `GET /api/orders/submissions/:key` | `200 found` | 打开 `LM4B6BBB020E38A1128DB53C1C`；同时 `/api/cart` 可为 `200 []`、`500` 或挂起 |
| 旧 items 链接 | `GET /api/orders/submissions/:key` | `200 found` | 打开同一订单 `LM4B6BBB020E38A1128DB53C1C` |
| 401 恢复 | `GET /api/orders/submissions/17e9e510-d3b5-481a-8a88-cae0b8cf1c89` → 登录 → 再次 `GET` | `401` → 登录 `200` → `200 found` | 打开 `LM6134BD5039580F2BCD7304B0` |
| 新标签页 / 禁止存储 | `GET /api/orders/submissions/:key` | `200 found` | 打开同一订单 `LM6134BD5039580F2BCD7304B0` |
| 两个实例 | 两个标签页分别 `GET /api/orders/submissions/:key` | 均 `200 found` | 均打开 `LM35F2F0AA87663428F1F094B7` |
| 账户 B 查询 A 的标识 | `GET /api/orders/submissions/:key`（账户 B） | `200 {found:false}` | 不显示 A 的商品/地址/订单号 |
| 查询无记录后原 POST 晚到 | `GET ...` → 延迟 `POST /api/orders` → `GET ...` | `200 false` → `201` → `200 found` | 打开 `LMF5FA4A2165CEF33BB815CB98` |
| 正常立即购买 + 券 | `POST /api/orders` | `201` | 订单 `LMAE4907DAD39DDBA45426EDBD`，实付 `¥309.00`；支付后 `PAID` |
| 正常购物袋 + 换地址 | `POST /api/orders` | `201` | 订单 `LM9972561F44A114D84B7C29E4`，地址 A2，实付 `¥358.00` |

## P1-1 确认提交结果只读

### 复现与请求记录

1. 账户 A 购物袋放入 SKU 2「薄雾无线键盘 / 米白」1 件，从购物袋进入结算。
2. 注入 `block-once`：`POST /api/orders` 在浏览器侧被拦截，不进入服务端。页面进入
   「订单提交结果待确认」，原提交快照为 1 件、`¥334.00`。
3. 在另一个标签页把同一购物袋条目从 1 件改为 3 件。
4. 点击「确认提交结果」。实际请求日志只有：

   ```text
   GET /api/orders/submissions/3eeffa15-2b7c-4e10-b9e3-e19aa6b487de  (查不到记录)
   ```

   没有第二次 `POST /api/orders`。数据库订单数仍为 `0`，提交记录仍为 `0`，
   购物袋条目仍为 1 条、数量 3。
5. 点击「继续购买（刷新并试算）」，页面显示最新报价：
   `薄雾无线键盘 / 米白 · ¥334.00 × 3 = ¥1,002.00`。此时仍未创建订单。
6. 用户明确点击「提交订单」后才出现 `POST /api/orders` `201`。订单：

   | 指标 | 结果 |
   | --- | --- |
   | 订单号 | `LMDE0849DAE328CA65B346E0F2` |
   | 明细 | SKU 2 × 3，单价 `¥334.00`，小计 `¥1,002.00` |
   | 订单事件 | 1 条 `PENDING_PAYMENT` |
   | 提交记录 | 1 条，`submission_key` 与首次被拦截的标识一致 |
   | 库存 | 本次订单扣减 3 件（脚本断言提交后库存 = 提交前 − 3） |
   | 购物袋 | 结算条目已消费，账户 A 剩余 0 条 |

截图：

- [首次 POST 被拦截，原提交 1 件](round4/p1-1-pending-original-one.png)
- [确认提交结果只查询，暂未查到订单](round4/p1-1-missing-query.png)
- [继续购买后显示最新 3 件与金额](round4/p1-1-latest-three.png)
- [用户明确提交后创建订单（3 件）](round4/p1-1-order-created.png)

### 原单已创建：价格变化后进入原快照

立即购买 SKU 16「晨光调光台灯」1 件，`drop-201-once` 让服务端完成订单但浏览器丢失响应。
待确认期间把 SKU 单价从 `¥289.00` 调整为 `¥299.00`，再点击「确认提交结果」。页面直接打开原订单：

- 订单号 `LM3B4032339568EBFE789E78FE`；
- 明细单价仍为 `¥289.00`，实付 `¥289.00`；
- 库存扣减 1 件，订单事件 1 条。

查询不重新计算价格，也不因 SKU 当前价格变化而创建新订单。价格随后已恢复。

截图：[价格变化后仍进入原订单快照](round4/p1-1-b1-original-snapshot.png)

### 原单不存在：地址正文与优惠券变化后先展示最新信息

购物袋结算 SKU 4 1 件，输入 QA4 测试券后首次 POST 被拦截。待确认期间：

- 将同一地址 ID（`addressA1`）的 `detail` 改为「测试路 1 号 101 室（已修改）」；
- 把该券 `used_count` 从 0 改为 1，占满唯一名额。

点击「确认提交结果」仍只查询，返回无记录。点击「继续购买」后：

- 地址显示最新正文；
- 试算返回 `COUPON_UNAVAILABLE`，页面显示「优惠券已失效或名额已用完」，实付为「—」，
  提交按钮禁用；
- 点击「不使用优惠券」后才生成新报价并允许提交。

用户明确提交后的订单 `LMFBCF2D2988CFD6D79CC87AFB`：

- 地址快照为修改后的正文；
- `coupon_code` 为 `NULL`；
- 实付 `¥159.00`，订单明细 1 条、事件 1 条。

截图：

- [原提交地址与测试券只读摘要](round4/p1-1-b2-original-address-coupon.png)
- [地址/优惠变化后展示最新内容并禁用提交](round4/p1-1-b2-address-coupon-changed.png)
- [清除失效券并明确提交后的订单](round4/p1-1-b2-latest-address-order.png)

### 报价签名绑定

服务端 `POST /api/orders/preview` 返回 `quoteToken`；`POST /api/orders` 在同一创建事务内
重算商品、件数、地址正文、券、会员折扣与金额，并与签名中的报价指纹比较：

- 件数、地址正文、SKU 价格变化返回 `409 QUOTE_CHANGED`；
- 券名额被占满返回 `409 COUPON_UNAVAILABLE`；
- 超过 `CHECKOUT_QUOTE_TTL_SECONDS` 返回 `409 QUOTE_EXPIRED`；
- 以上情况事务回滚，不扣库存、不增加券次数、不删除购物袋。

集成测试 `R4-2` 覆盖上述四种变化；旧客户端不发送 `quoteToken` 时保持原有兼容语义。

## P1-2 购物袋已清空时恢复原订单

购物袋结算 SKU 7 1 件，`drop-201-once` 让服务端创建订单 `LM4B6BBB020E38A1128DB53C1C`
（实付 `¥59.00`）但丢弃响应；购物袋条目已被首单消费。刷新原结算链接，分别注入：

| `/api/cart` 行为 | 页面结果 | 查询结果 |
| --- | --- | --- |
| `200 { items: [] }` | 显示「订单提交结果待确认」，不出现「没有待结算的商品」 | `GET /api/orders/submissions/:key` 返回原订单 |
| `500 INTERNAL_ERROR` | 同样显示恢复入口与待确认信息 | 返回原订单 |
| 永不返回（挂起） | 同样显示恢复入口；移动端 `390×844` 可操作 | 返回原订单 |

恢复阶段不等待购物袋加载。`StoreContext` 的全局购物袋刷新可能在后台发请求，但即使该
请求挂起或失败，恢复按钮和查询也不受影响。收到订单号后直接进入订单详情，购物袋数量
刷新独立执行。

另用旧链接
`/checkout?items=<已消费条目 id>&submission=<原标识>` 在新标签页打开，仍直接查询并
进入同一订单 `LM4B6BBB020E38A1128DB53C1C`。

截图：

- [购物袋返回空时的恢复入口](round4/p1-2-cart-empty-recovery.png)
- [购物袋返回 500 时的恢复入口](round4/p1-2-cart-error-recovery.png)
- [手机 390×844：购物袋挂起仍可恢复](round4/p1-2-mobile-recovery.png)
- [购物袋挂起时查询打开同一订单（手机）](round4/p1-2-cart-hang-recovered-order.png)
- [带明确 items 的旧结算链接恢复](round4/p1-2-legacy-items-link.png)

## P1-3 会话失效、换账户与新标签页

### 401 登录回跳

购物袋结算 SKU 10 1 件，`drop-201-once` 创建订单 `LM6134BD5039580F2BCD7304B0`
（`¥209.00`）。清除登录 Cookie 后点击「确认提交结果」：

```text
GET /api/orders/submissions/17e9e510-d3b5-481a-8a88-cae0b8cf1c89  → 401
登录回跳：/login?redirect=%2Fcheckout%3Fsubmission%3D17e9e510-d3b5-481a-8a88-cae0b8cf1c89
```

登录页保留完整结算链接。重新登录账户 A 后自动续查，最终进入
`/orders/LM6134BD5039580F2BCD7304B0`。恢复记录在 `401` 时未被删除。

截图：[401 登录回跳后打开原订单](round4/p1-3-401-login-return.png)

### 新标签页、清空存储与禁止存储

在同一个浏览器上下文新开标签页，只输入原
`/checkout?submission=17e9e510-d3b5-481a-8a88-cae0b8cf1c89`（没有 `sessionStorage`），
页面自动 `GET /api/orders/submissions/:key` 并打开同一订单。

另建一个仅复制登录 Cookie、并在页面脚本前禁止 `sessionStorage` 的上下文，打开同一
URL，仍自动查询并打开订单。说明恢复不依赖标签页存储，只依赖原 URL 中的 `submissionKey`
和当前登录账户。

截图：

- [新标签页仅凭原 URL 恢复](round4/p1-3-new-tab-url-only.png)
- [禁止 sessionStorage 时仍恢复](round4/p1-3-storage-blocked.png)

### 两个结算实例与账户隔离

账户 A 用购物袋结算 SKU 13 1 件，`drop-201-once` 创建订单
`LM35F2F0AA87663428F1F094B7`（`¥189.00`），保留待确认记录。随后：

- 同一上下文的新标签页只凭 URL 恢复，打开同一订单；
- 账户 B 在独立上下文打开同一链接，页面显示「暂未查到订单」，不显示 A 的商品、地址或
  订单号；B 的查询响应为 `{ "found": false }`，与未知标识完全相同；
- 在 B 访问前后读取 A 的标签页存储，恢复键
  `luomu.checkout.submission.v2.233.<key>` 始终存在；B 没有删除 A 的记录；
- A 的第一个实例最后点击「确认提交结果」，仍打开
  `LM35F2F0AA87663428F1F094B7`。

截图：

- [两个结算实例的第二个实例恢复](round4/p1-3-two-instances.png)
- [账户 B 查询同一标识：无记录且看不到 A 的参数](round4/p1-3-other-account-isolated.png)
- [账户 A 的第一个实例随后恢复同一订单](round4/p1-3-two-instances-first-tab.png)

### 晚到原 POST

购物袋结算 SKU 19 1 件，`late-post-once` 让原 `POST /api/orders` 延迟 5 秒补交：

1. 页面进入待确认，立即点击「确认提交结果」；
2. 第一次查询返回 `{found:false}`，数据库暂无订单；
3. 5 秒后原 POST 到达服务端，创建订单 `LMF5FA4A2165CEF33BB815CB98`（`¥99.00`）；
4. 点击「再次查询」，打开该订单。

同一标识最终只有 1 笔订单、1 条明细、1 条事件、1 条提交记录。原 POST 先到与用户重新
确认后的 POST 先到两种顺序，分别由集成测试 `R4-3a`、`R4-3b` 覆盖，均最多一笔订单。

截图：[查询无记录后原 POST 晚到，再次查询打开原订单](round4/p1-3-late-original-post.png)

## 自动化回归

新增针对性测试：

- `R4-1`：只读状态查询；未知标识与账户 B 查询同标识均返回 `{found:false}`；重复查询
  不改变订单、明细、事件、提交记录、库存、券或购物袋；已支付订单查询返回 `PAID`，
  另一笔订单取消后查询返回 `CANCELLED`。
- `R4-2`：报价签名绑定件数、地址正文、SKU 价格、券名额与有效期；变化时 `409` 且事务
  回滚，重新试算后可成功创建。
- `R4-3a` / `R4-3b`：查询无记录后原 POST 先到 / 新确认先到，两种顺序都只产生一笔订单。
- 既有 `P1-4`、`P1-5`、`P1-6` 继续覆盖同键并发、原单取消后查询、旧客户端不传标识和
  不传报价凭据的下单语义。

实际运行：

```text
pnpm typecheck          通过
pnpm build              通过
pnpm test:unit          4/4 通过
pnpm test:integration   22/22 通过
```

## 正常链路回归

| 链路 | 结果 |
| --- | --- |
| 立即购买 + `WELCOME20` | 订单 `LMAE4907DAD39DDBA45426EDBD`，商品小计 `¥329.00`，券减 `¥20.00`，实付 `¥309.00`；随后模拟付款状态变为 `PAID`，订单事件 2 条 |
| 购物袋结算 + 换地址 | 订单 `LM9972561F44A114D84B7C29E4`，选用非默认地址 A2，SKU 22 × 2，实付 `¥358.00`，订单快照使用 A2 |
| 订单详情 | 待付款倒计时、模拟付款、状态时间线与金额明细正常 |

截图：

- [立即购买 + 优惠券](round4/regression-buy-now-coupon.png)
- [购物袋结算 + 非默认地址](round4/regression-cart-address-two.png)
- [订单详情模拟付款](round4/regression-order-paid.png)

## P2 交付补正

- `docs/qa/round3-evidence.md` 的 17 个图片链接已全部指向 `round3/` 目录；新增
  `p2-4-invalid-format.png` 后共 18 个可打开链接。
- 手机视口标注已按实际尺寸更正：`p2-mobile-coupon-recovered.png` 为 `390×844`，
  `p2-mobile-coupon-applied.png` 与 `p2-mobile-coupon-rejected.png` 实际为 `1380×704`
  桌面视口记录。
- 后台订单号明确区分：
  - 格式无效：`NOT-A-VALID!` → 「订单号无效」；
  - 格式有效但不存在：`LM-DEMO-9999` → 「订单不存在」。
- 晚到商品保存失败使用 `.adm-feedback.error`（红色，`role="alert"`），当前商品抽屉、
  草稿「QA4 当前草稿 B」与标题输入焦点均保留。

截图：

- [格式无效](round3/p2-4-invalid-format.png)
- [格式有效但订单不存在](round3/p2-4-order-not-found.png)
- [晚到保存失败的错误样式，保留抽屉与草稿](round4/p2-late-save-error.png)

## 数据库最终状态（账户 A）

账户 A 共 9 笔验收订单（含 1 笔模拟付款），9 条提交记录，购物袋 0 条：

| 订单号 | 状态 | 实付（分） | 件数 | 事件 |
| --- | --- | ---: | ---: | ---: |
| `LMDE0849DAE328CA65B346E0F2` | PENDING_PAYMENT | 100200 | 3 | 1 |
| `LM3B4032339568EBFE789E78FE` | PENDING_PAYMENT | 28900 | 1 | 1 |
| `LMFBCF2D2988CFD6D79CC87AFB` | PENDING_PAYMENT | 15900 | 1 | 1 |
| `LM4B6BBB020E38A1128DB53C1C` | PENDING_PAYMENT | 5900 | 1 | 1 |
| `LM6134BD5039580F2BCD7304B0` | PENDING_PAYMENT | 20900 | 1 | 1 |
| `LM35F2F0AA87663428F1F094B7` | PENDING_PAYMENT | 18900 | 1 | 1 |
| `LMF5FA4A2165CEF33BB815CB98` | PENDING_PAYMENT | 9900 | 1 | 1 |
| `LMAE4907DAD39DDBA45426EDBD` | PAID | 30900 | 1 | 2 |
| `LM9972561F44A114D84B7C29E4` | PENDING_PAYMENT | 35800 | 2 | 1 |

每个订单明细各 1 行；每个 `submission_key` 只对应一笔订单。测试账户 B 没有订单，
使用 A 的标识查询返回 `{found:false}`。原始浏览器报告见
[`round4/browser-report.json`](./round4/browser-report.json)（地址、手机号与全量请求日志已遮盖/
裁剪），后台迟到失败报告见 [`round4/admin-report.json`](./round4/admin-report.json)。

## 剩余限制

- 报价签名密钥默认是进程内随机值。生产环境应设置稳定的
  `CHECKOUT_QUOTE_SECRET`，否则进程重启后未过期的旧报价会要求重新试算（不会创建错误订单）。
- 不发送 `submissionKey` / `quoteToken` 的旧客户端保持原有兼容语义；新前端始终发送。
- 恢复参数保存在当前标签页的 `sessionStorage`，按账户与标识隔离；关闭标签页、清空存储或
  禁止存储后，仍可凭原 URL 中的 `submissionKey` 查询已创建订单，但无法自动还原原购买范围，
  页面会要求重新选购或确认购物袋。
- 同一标识不会自动换键重发；用户明确开始另一笔购买时才生成新标识。

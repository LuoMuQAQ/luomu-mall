# 落木商城验收修复与订单邮件重设计交付记录

日期：2026-12-30 · 隔离环境：`luomu_mall_test`（集成测试）、`luomu_mall_qa6`（API `:3106` / 前端 `:5186`）、`MAIL_MODE=mock`。未发送真实邮件，未连接 S1/S3，未提交、推送或部署。

## 范围变更说明

按本轮用户明确指示（“改动代码移除站内预览”），本轮同时移除了**顾客端「订单详情 → 预览邮件」弹窗**及**管理端「邮件记录 → 预览」抽屉与 iframe**；服务端只读接口 `GET /api/orders/:orderNo/emails/:type` 与 `GET /api/admin/emails/:id` 继续保留用于审计与自动化核对，`lm_email_outbox.html_body` 仍按生成时快照保存且不覆盖历史记录。

## 复现证据（修复前）

复现脚本输出保存在 `docs/qa/artifacts/order-email/repro-before/repro-before.json`，截图为 `repro-1-stale-count.png`、`repro-2-completed-copy.png`：

1. **后台待付款/待发货计数未同步**：打开 `/admin/orders` 时基线为 `["5", "0"]`，另一标签页下单后按新单号 `LMFDD3690D2530596F03828AA3` 筛选，表格已显示 1 笔待付款，顶部仍停留在 `["5", "0"]`。
2. **已完成订单评价提示不符**：详情抽屉文案为“订单已完成，评价与邮件记录见下方。”，实际分区列表为 `当前无需处理 → 商品明细 → 收货信息 → 顾客备注 → 物流信息 → 状态时间线 → 关联邮件`，下方并无评价面板。
3. **收货邮件暴露 UTC ISO 时间与内部等级枚举**：`hasIsoUtc: true`（`...T...Z`）、`hasRawEnum: true`（`BRONZE`），且三封邮件均为无品牌样式的简陋 `<main><h1>` HTML。

## 修复与设计实现

### 1. 后台订单页两处修复（`client/src/pages/admin/OrderPages.tsx`）

- **计数与列表同步**：提交筛选、重复提交相同条件、快捷筛选、清除条件以及页面重新可见（`visibilitychange`）或聚焦（`focus`）时，同步刷新列表与全局待发货/待付款总数；保留发货、取消、超时处理后的刷新。
  - `toShip` / `toPay` 始终查询全站 `status=PAID` / `PENDING_PAYMENT`、`pageSize=1`，筛选出 1 行或 0 行均不会把全局计数改成筛选行数。
  - 重复提交相同筛选条件时通过 `list.reload()` 强制重查；筛选变化仍回到第 1 页；自动刷新不重置筛选条件、页码、订单详情抽屉或正在填写的物流草稿。
  - 使用 60ms 合并定时器合并同轮 `visibilitychange` / `focus` 重复触发，显式操作会取消待执行自动定时器；卸载时清理事件监听与定时器；未增加高频轮询。
  - 依赖 `useResource` 的 `AbortController` 与请求序号丢弃迟到响应。
  - 任一计数请求失败时显示 `—`（不会误显示为 `0`），并展示 `role="alert"` 提示与「重试」按钮。
- **已完成订单评价提示**：改为“订单已完成。下方可查看关联邮件，顾客评价请前往「评价管理」查看。”，其他状态文案与操作保持不变，未新增评价面板。

### 2. 收货邮件时间、会员等级与三封交易邮件重设计

- **独立纯模板模块**：`server/src/services/orderEmailTemplate.ts`（无数据库依赖，可单测），由 `server/src/services/email.service.ts` 调用。
- **北京时间格式化**：使用 `Intl.DateTimeFormat` + `formatToParts`（`timeZone: "Asia/Shanghai"`, `hourCycle: "h23"`，午夜 `24` 归一为 `00`），精确到秒并标注“（北京时间）”。`2026-12-30T12:16:58.000Z` 输出 `2026-12-30 20:16:58（北京时间）`，不依赖宿主机 `TZ`，不重复加八小时。
- **中文等级与安全兜底**：`BRONZE` / `SILVER` / `GOLD` 映射为 `青铜会员` / `白银会员` / `黄金会员`（`hasOwnProperty` 防原型键）；金额按分以 `BigInt` 安全格式化为人民币两位小数（含千分位与 `−` 负号）。缺失或未知字段安全省略或显示 `暂未提供`，避免出现内部枚举、原始 ISO 串、`Invalid Date`、`null` 或 `undefined`。
- **视觉语言与对照旧版改动**：
  - 旧版（验收截图 41、44 及 `邮件1-付款成功实收.png`）：无页眉、无品牌印记、无纸面层次、无金额分解、暴露 `T...Z` 与 `BRONZE`。
  - 新版：延续落木 `#f8f7f4` 暖灰背景、居中 600px 白纸、`#28271f` 墨色正文、`#666459` 次要文字、`#e7e6df` 细分隔线、橡木褐 `#784535` 边框方块“木”字印记 + 宋体“落木” + 小号疏排 `LUOMU`（纯文本与边框实现，关图仍可识别），陶红 `#a0412e` 仅强调实付金额与优惠减免。
  - **付款成功 `PAYMENT_RECEIPT`**：保留主题“落木订单付款成功”，首屏突出实付金额并明确注明“模拟付款 / 未产生实际扣款”，下方列订单号、北京时间付款时间、待发货状态、商品明细与费用分解（商品小计、优惠券/会员折扣、运费/免运费、实付金额）；不含收货地址。
  - **已发货 `SHIPMENT_CONFIRM`**：保留主题“落木订单已发货”，将物流公司与可完整复制的等宽运单号放在商品明细之前，附北京时间发货时间、订单地址快照与确认收货提示；不虚构物流轨迹、承运商链接或到货日期。
  - **已确认收货 `DELIVERY_CONFIRM`**：保留主题“落木订单已确认收货”，首屏清晰区分“本单实付”与“累计实付（含本单）”，突出中文会员等级与北京时间确认收货时间，保留商品摘要、本单金额与评价提示；不承诺未实际获得的权益。
  - **收件箱摘要与页脚**：简短 preheader（隐藏容器 `display:none;visibility:hidden;mso-hide:all`），不含姓名、电话、地址或完整运单号；页脚说明为自动通知邮件并给出“商城 → 我的订单”路径，无硬编码域名、备用 IP、按钮或外链。
- **兼容性**：完整 UTF-8 HTML、`role="presentation"` 布局表格、关键内联样式、无 CSS 变量/外链字体/远程图片/脚本/SVG/Flex/Grid/渐变/厚阴影/胶囊标签；所有动态字段经 `escapeHtml` 转义。
- **快照与历史兼容**：`server/src/services/email.service.ts` 扩展查询读取订单及明细快照字段（`subtotal_cents`、`coupon_code`、`coupon_discount_cents`、`member_discount_cents`、`shipping_fee_cents`、`payment_method`、`paid_at`、`shipped_at`、`unit_price_cents` 等），不修改数据库结构，不覆盖历史邮件，保持去重、事务提交后投递、失败重试与 mock/SMTP 规则不变。
- **自查修复记录**：初版样例截图核对时发现 `font-family` 内含双引号导致 `style="..."` 属性提前截断（致使字号、颜色、`word-break` 失效，且 320px 压力样例横向溢出至 623px），以及 390px 下 4 字标签折行。已统一改为单引号、为表格补充 `table-layout: fixed` 与合适的标签列宽，并在 `order-email.unit.test.mjs` 新增内联 `style` 完整性断言；复跑后 11/11 检查通过、320px 零溢出。

### 3. 移除前后台站内邮件预览

- `client/src/pages/store/OrderDetailPage.tsx`：移除 `EmailPreview` 弹窗、`预览邮件` 按钮与 `useResource`/`Modal` 依赖，保留邮件回执列表（类型、主题、状态、时间）；`MOCKED` 文案由“本地预览”改为“本地模拟”。
- `client/src/pages/admin/OrderPages.tsx`（`EmailsPage`）：移除 `预览` 按钮、预览抽屉与沙箱 iframe，保留筛选、记录列表与失败邮件 `重发` 操作，并在失败状态下方直接展示失败原因。
- `client/src/pages/admin/ui.tsx`、`client/src/styles/store-account.css`、`client/src/styles/admin-records.css`、`client/src/styles/admin.css`：同步“本地模拟”文案，调整 `.acc-mail` 为三列布局，清理已无引用的预览容器样式。

## 交付物清单（`docs/qa/artifacts/order-email/`）

- 独立 HTML 样例（由本地隔离 mock 订单通过真实 API 生成）：
  - `payment-receipt.html`（晨光调光台灯 · 米白 × 1，WELCOME20 −¥20.00，免运费，实付 ¥274.00）
  - `shipment-confirm.html`（模拟物流 · `LMTEST202612302012`，地址快照）
  - `delivery-confirm.html`（本单实付 ¥274.00，起始累计 ¥300.00 青铜 → 确认后累计 ¥574.00 白银会员）
- 邮件桌面与手机截图（共 6 张主样例 + 2 张 320px 压力样例）：
  - `payment-receipt-desktop.png` / `payment-receipt-mobile-390.png`
  - `shipment-confirm-desktop.png` / `shipment-confirm-mobile-390.png`
  - `delivery-confirm-desktop.png` / `delivery-confirm-mobile-390.png`
  - `stress-shipment-320.png` / `stress-delivery-320.png`（多商品、长中英文、长地址、63 位运单号、特殊字符转义）
- 页面验证截图：
  - `fixed-admin-orders-count.png`（筛选出 1 笔待付款时顶部仍显示全局 `待发货 5 / 待付款 2`）
  - `fixed-admin-completed-copy.png`（已完成订单详情准确提示文案）
  - `store-order-no-preview.png` / `store-order-no-preview-390.png`（顾客端无预览按钮与 iframe）
  - `admin-emails-no-preview.png`（后台邮件记录页无预览按钮、抽屉与 iframe）
- 报告与日志：
  - `samples-report.json`（11 项自动核对全部通过，0 失败）
  - `checks.log`、`browser-regression.log`、`browser/browser-report.json`、`purchase.log`、`purchase/purchase-report.json`
  - `repro-before/repro-before.json` 及复现截图

## 全量回归结果

所有命令在仓库根目录执行，结束后已停止本轮启动的 QA API（`:3106`）与 Vite 前端（`:5186`）。

| 检查项 | 结果 | 备注 |
| --- | --- | --- |
| `pnpm typecheck` | 通过 | 前后端 `tsc --noEmit` 无错误 |
| `pnpm build` | 通过 | `server tsc` 与 `client vite build` 完成 |
| `pnpm test:unit` | **65 / 65** 通过 | 原 60 项 + 新增 `order-email.unit.test.mjs` 5 项（含多 TZ、跨日跨年、三等级、兼容约束、style 双引号完整性、缺失字段与 XSS 转义） |
| `pnpm test:integration` | **29 / 29** 通过 | 专用 `luomu_mall_test`；原 28 项 + 新增优惠券快照改价/转义测试，并强化重复操作幂等、前后一致与旧邮件保留断言 |
| `node docs/qa/browser-regression.mjs --out=docs/qa/artifacts/order-email/browser` | **34 / 34** 通过 | 原 32 项 + 新增 `P3-admin-orders-sync`（`baseToShip=5`, `baseToPay=19`, 重复提交与事件合并各 1 次请求、草稿保留、迟到 0 不覆盖、失败显示 `—` 并重试恢复）与 `P3-admin-completed-copy-and-no-mail-preview` |
| `node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/order-email/purchase` | **174 / 174** 通过 | 全部保留断言通过 |
| `git diff --check` | 通过 | 仅 Git CRLF 提示，无空白/冲突标记错误 |
| 样例与页面核对 `samples-report.json` | **11 / 11** 通过 | 无横向溢出、无 preheader 外露、无金额换行截断、无枚举/ISO/null/undefined、前后台无预览按钮与 iframe |

## 未验证项与剩余风险

- **真实邮箱客户端收件效果待验证**：本轮仅使用 `MAIL_MODE=mock` 与本地 Chrome 截图，未实际发送到 Outlook、QQ 邮箱、Apple Mail 或真机邮件客户端，也未在真实客户端复验深色模式和关图效果。待用户确认样式后另行安排受控真实收件验证。
- **未执行提交、推送与部署**：全部改动留在本地工作区等待确认。
- **后端邮件正文只读接口仍保留**：为保留审计能力与既有集成测试覆盖，`GET /api/orders/:orderNo/emails/:type` 与 `GET /api/admin/emails/:id` 未删除；如需一并下线可在后续确认后移除并调整对应接口测试。
- **历史旧邮件保持不变**：已有历史记录仍保留生成时的旧 HTML，不会自动重写或重发。
- **浏览器回归仅覆盖本机 Chrome**，未复跑 Firefox / WebKit 或真机验收。

# 落木商城五项修复交付与迁移回退说明

日期：2026-12-30 · 范围：只处理《落木商城五项修复计划》中的五项及最终收尾两项（跨标签身份同步竞态、交付文档本地链接），沿用现有工作区，不提交、不推送、不部署。所有写入仅在本机隔离库 `luomu_mall_test`、`luomu_mall_qa6` 及三个临时演练库中进行。

## 基线

开工前已记录现有工作区状态与差异：

- `docs/qa/artifacts/five-fixes/baseline/git-status.txt`：原有 22 个已修改文件全部保留。
- `docs/qa/artifacts/five-fixes/baseline/worktree-before.patch`：开工前差异快照。

## 交付结果

| 顺序 | 问题 | 结果 | 改动文件（含新增） |
| --- | --- | --- | --- |
| 1 | 旧标签页跨账号保存 | 已修复并通过集成与浏览器双标签页验证 | `client/src/lib/storeSessionSync.ts`（新）、`client/src/pages/store/StoreContext.tsx`、`client/src/pages/store/AuthPages.tsx`、`client/src/pages/store/AccountPage.tsx`、`server/src/routes/auth.ts`、`server/test/integration.test.mjs`、`docs/qa/browser-regression.mjs` |
| 2 | 分类删除判断与数据库约束不一致 | 已修复并通过 API 与后台页面验证 | `server/src/routes/admin-catalog.ts`、`client/src/pages/admin/CatalogPages.tsx`、`server/test/integration.test.mjs`、`server/test/unit.test.mjs`、`docs/qa/browser-regression.mjs` |
| 3 | 历史品类贡献随当前分类漂移 | 已修复并完成空库、旧库升级与回退演练 | `database/schema.sql`、`database/seed.sql`、`database/migrations/2026-12-30_order_item_category_snapshots.sql`（新）、`server/src/services/categorySnapshot.service.ts`（新）、`server/src/services/order.service.ts`、`server/src/services/report.service.ts`、`server/src/utils/reportCsv.ts`、`server/src/scripts/migrateCategorySnapshots.ts`（新）、`client/src/pages/admin/DashboardPage.tsx`、`client/src/styles/admin-catalog.css`、`package.json`、`server/package.json`、`server/test/integration.test.mjs`、`server/test/unit.test.mjs` |
| 4 | 手机端底部按钮不应用价格条件 | 已修复并通过多宽度浏览器验证 | `client/src/pages/store/ProductsPage.tsx`、`docs/qa/round4-purchase.mjs` |
| 5 | 登录限流测试依赖共享额度 | 已拆为独立可重复测试 | `server/test/auth-rate-limit.integration.test.mjs`（新）、`server/test/integration.test.mjs`、`server/package.json` |

### 1. 阻止旧标签页跨账号保存

- 商城标签页间只广播/触发无信息量的“身份可能变化”通知（优先 `BroadcastChannel`，回退 `storage` 事件），不包含 Cookie、顾客 ID 或资料；后台独立入口不监听、不发送。
- `StoreContext` 在通知、`visibilitychange`（可见时）和 `focus` 时单飞合并核对 `/api/auth/me`；核对期间 `identityChecking` 置位，资料表单与密码表单暂停提交。换号或退出时由现有会话代次清理购物袋角标、收藏状态并让旧表单卸载；同一顾客只更新资料字段，不递增代次，保留草稿。旧请求响应按发起时的会话代次忽略。
- `AccountPage` 在表单挂载时记录 `expectedUserId`，保存资料和修改密码都携带；收到 409 时提示“登录账号已变化，已刷新当前身份，请重新填写”，随后刷新身份，不自动重发旧内容。
- 服务端 `PATCH /api/auth/profile` 先由 Cookie 确认当前用户，再校验 `expectedUserId`：
  - 未登录返回 `401 AUTH_REQUIRED`；
  - 缺少标识返回 `409 PROFILE_REFRESH_REQUIRED`；
  - 与当前 Cookie 用户不符返回 `409 ACCOUNT_CHANGED`；
  - 写入对象始终取当前 Cookie 用户，请求中的 ID 只用于比对。
- 复现记录：`docs/qa/artifacts/five-fixes/repro-fix1-before.log` 中原实现返回 200 并改写了 B 的昵称。
- 验证证据：
  - 集成测试 `资料与密码修改校验预期顾客 ID，旧标签页不得写入新账号` 通过（A/B 临时顾客数据库核对、密码散列与会话核对）。
  - 浏览器 `P2-store-tabs-switch`、`P2-store-tabs-logout`、`P2-store-tabs-same-account`、`P2-store-tabs-no-notice`、`P2-store-tabs-late-request`、`P2-store-tabs-switch-while-checking` 均通过；覆盖 A 换 B、只退出、同账号重复触发合并核对并保留草稿、核对响应延迟期间换号、未收到通知直接提交旧表单、旧请求迟到（换号后才到达返回 409）。
  - 原有商城/后台独立登录、拒绝串用、刷新与分别退出集成用例继续通过。

### 2. 统一分类删除判断

- `GET /admin/categories` 保留原有 `productCount`（仅可见商品），新增 `archivedProductCount`、`descendantCount`（递归统计全部子分类）、`canDelete`、`deleteBlockedReason`；阻止原因计入可见商品、已移除商品与所有子分类。
- `DELETE /admin/categories/:id` 在事务内锁定分类行后重新核对商品、已移除商品和子分类，再执行删除并保留外键；`ER_ROW_IS_REFERENCED` 与 `ER_ROW_IS_REFERENCED_2` 统一转换为 `409 CATEGORY_IN_USE`，其他数据库异常正常上报。
- 后台 `CatalogPages.tsx` 使用后端 `canDelete/deleteBlockedReason` 决定删除按钮和原因，保留“停用/启用”入口；收到 `CATEGORY_IN_USE` 后刷新列表并提示。
- 复现记录：`docs/qa/artifacts/five-fixes/repro-fix2-before.log` 中移除最后一件商品后删除分类返回 `500 INTERNAL_ERROR`、驱动代码 `ER_ROW_IS_REFERENCED`。
- 验证证据：集成测试 `分类能否删除与数据库约束一致…` 覆盖空分类 204、重复删除 404、在售/已移除商品 409、启用/停用子分类 409、列表加载后新建关联 409、列表原因字段；浏览器 `P2-admin-category-blocked` 覆盖页面阻止原因、停用入口、冲突后刷新列表；单元测试覆盖两种外键错误代码识别。

### 3. 固定历史品类贡献

- 新表 `lm_order_item_category_snapshots`：`order_item_id` 唯一并关联订单明细（`ON DELETE CASCADE`），记录历史 `category_id`（不设分类外键）、当时的 `category_name` 与 `category_source`（`PAYMENT` / `MIGRATION_ESTIMATE` / `MIGRATION_UNCATEGORIZED`）。`database/schema.sql` 与 `database/migrations/2026-12-30_order_item_category_snapshots.sql` 结构一致；`database/seed.sql` 为已付款演示订单补齐 `PAYMENT` 快照。
- 首次付款在 `payOrder` 同一事务内写入快照：按商品 ID 顺序锁商品行、按 ID 顺序共享锁分类行，与后台改商品分类/分类关系串行化；付款失败或快照写入失败一起回滚；重复付款在状态检查处返回，且 `ON DUPLICATE KEY UPDATE` 不覆盖既有快照。未付款与已取消订单不生成快照。
- 旧数据迁移只补缺失的已付款订单明细：有分类时按迁移时一级分类固定并标记 `MIGRATION_ESTIMATE`，缺失分类标记 `MIGRATION_UNCATEGORIZED` 且归入“未归类”；绝不覆盖已有 `PAYMENT` 快照，可重复执行。`pnpm db:migrate:category-snapshots` 输出迁移前后已付款订单数、实付金额、快照数、估算/未归类数与本次新增数。
- 报表 `report.service.ts` 仅按快照分类 ID 与历史名称分组（同名不同 ID 不合并、同一 ID 改名后保留历史名称），不再动态查当前分类。缺少快照的明细仍按原分摊规则计入总额，并以 `缺少分类快照`（`categoryId=null`、`missingSnapshotGmvCents`、`missingSnapshotItemCount`）单独识别。响应新增 `categoryBasis`，页面 `DashboardPage.tsx` 与 `reportCsv.ts` 共用同一份分类数据；CSV 新增“分类来源”“其中估算金额（分）”两列与“口径”说明行，明确迁移估算、迁移未归类、缺少快照金额与数量。
- 复现记录：`docs/qa/artifacts/five-fixes/repro-fix3-before.log` 中原报表在商品移类后甲类金额消失。
- 验证证据：集成测试覆盖付款后移类（甲类 329 元、乙类 0→新付款归乙类）、付款前换类、父级改名、多品类折扣单逐分分摊、重复付款不覆盖、同名不同 ID、同 ID 改名、缺失快照仍计入总额、页面 API 与 CSV 逐项对账；单元测试覆盖 CSV 新列与口径说明。
- 隔离库验证记录：
  - QA6 迁移：`migrate-qa6.log`，迁移前 15 笔已付款/413000 分/0 快照，迁移后 15 快照（15 估算、0 未归类），订单与实付不变。
  - 空库初始化：`db-empty-init.log` / `db-empty-migrate.log`，15 笔已付款/413000 分/15 条 `PAYMENT` 快照，重复迁移新增 0。
  - 旧库升级：`db-legacy-validation.log`，升级前 16 笔/414234 分/无快照表；`pnpm db:init` 只建空表；首次迁移新增 16 条（15 估算、1 未归类），订单数与实付金额不变；重复迁移新增 0。

### 4. 手机端一次应用价格筛选

- `PriceForm` 支持独立表单 ID、提交隐藏、草稿变更回调；桌面工具栏与手机抽屉各自渲染独立实例，互不提交。
- `FilterDrawer` 在草稿有变化时底部按钮变为“应用并查看”，通过 `form` 属性复用抽屉表单的同一提交；校验通过才更新 URL（沿用 `update()` 回到第 1 页）并关闭抽屉；无变化时保留“查看 X 件商品”。无效输入保留原值、展示原因且不关闭。关闭按钮、遮罩与 Esc 只关闭抽屉丢弃本次草稿；重开显示 URL 中已应用值。
- 复现记录：`docs/qa/artifacts/five-fixes/repro-fix4-before.log` 中 390px 底部按钮仍为“查看 88 件商品”，点击后不更新 URL。
- 验证证据：`round4-purchase.mjs` 新增 `R7-01…R7-04`，在 320/390/680/1440 宽度覆盖最低价 70 → `minPrice=70` 且按 `minPriceCents=7000` 只查询一次、单最高价、双边范围、上下限反转、清空、X/Esc/遮罩取消、浏览器后退、保留关键词/分类/专题/排序、重开回显已应用值、桌面表单独立提交；全部 36 项断言通过。

### 5. 登录限流测试独立可靠

- 将原共享登录状态的限流用例从 `server/test/integration.test.mjs` 移除，新增 `server/test/auth-rate-limit.integration.test.mjs`：全新应用实例、连接 `DB_TEST_NAME` 隔离测试库，并加入 `server/package.json` 的 `test:integration` 命令。
- 保留原限流策略（10 次/60 秒，错误与成功尝试都计数），不调大额度、不跳过断言、不等待一分钟。用例逐次断言商城前 10 次错误凭据均为 401，第 11 次为 `429 RATE_LIMITED` 且 `Retry-After` 为有效整数秒；后台入口同样验证；通过 Node 可控时间（mock Date）推进 60,001 ms 验证两边窗口到期均恢复为 401，并确认商城与后台额度互不影响。
- 复现记录：`docs/qa/artifacts/five-fixes/repro-fix5-before.log` 显示额度耗尽时旧用例第 1 次即 429、循环提前退出仍判定通过。
- 验证证据：`fix5-standalone.log` 单独运行通过；最终 `pnpm test:integration` 与另一集成文件一起运行通过。

## 最终收尾修复（定版候选）

本轮仅处理两项收尾问题，未新增功能、未调整界面、未提交/推送/部署。

### 跨标签页身份同步竞态

- 复现：旧实现 `reconcileIdentity` 在 `/auth/me` 进行中收到新通知时直接复用旧请求，通知被丢弃。新增浏览器用例 `P2-store-tabs-switch-while-checking` 先让旧身份查询以 A 返回但延迟交付，期间共享 Cookie 换成 B 并发送身份变化通知；旧代码在旧响应返回后仍停留在 A，无法同步 B。复现记录：`docs/qa/artifacts/final-pass/repro-fix1-race-before.log`。
- 修复：`StoreContext.tsx` 增加进行中补查标记。同一轮并发通知、聚焦和可见性触发仍共用一个 `/auth/me` 请求；若请求进行中又收到触发，只排队一次补查，待当前请求结束后继续核对最新身份，`identityChecking` 覆盖到补查结束。原有会话代次丢弃迟到响应、同账号保留草稿、换号清理购物袋与收藏、商城与后台会话独立逻辑保持不变。
- 验证：`P2-store-tabs-switch-while-checking` 首轮修复后通过（`/auth/me` 2 次，先旧响应 A 后补查 B，表单改为 B 且旧草稿丢弃）；`P2-store-tabs-same-account` 调整为验证“同一轮重复触发合并为 1 次、进行中重复通知只合并为 1 次补查、同账号草稿保留”，`P2-store-tabs-switch`、`logout`、`no-notice`、`late-request` 及 `P2-admin-category-blocked` 回归通过。记录：`docs/qa/artifacts/final-pass/p2-browser.log`。

### 交付文档本地链接

- 修复 `docs/five-fixes-delivery.md` 数据库升级说明中的迁移文件相对链接，由 `database/migrations/...` 改为 `../database/migrations/2026-12-30_order_item_category_snapshots.sql`。
- 检查文档内全部本地 Markdown 链接（共 1 条）均存在；同时检查根目录 `readme.md` 的 12 条本地链接均存在。

### 本轮修改文件

- `client/src/pages/store/StoreContext.tsx`：进行中身份核对的补查合并。
- `docs/qa/browser-regression.mjs`：新增 `P2-store-tabs-switch-while-checking`，并更新 `P2-store-tabs-same-account` 的并发合并断言。
- `docs/five-fixes-delivery.md`：修正迁移相对链接，补充最终收尾与回归记录。

## 最终回归

在仓库根目录执行（仅使用本地隔离库，未提交/推送/部署）：

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 通过 |
| `pnpm test:unit` | 60/60 通过 |
| `pnpm test:integration` | 28/28 通过（含独立限流文件；原集成测试 27 项 + 限流 1 项） |
| `git diff --check` | 通过（只有 Git 换行提示，无空白错误） |
| `node docs/qa/browser-regression.mjs --out=docs/qa/artifacts/final-pass/browser` | 30/30 场景通过（保留 23 项原场景 + 7 项新增场景，含本轮延迟响应期间换号） |
| `node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/final-pass/purchase` | 174/174 项通过（保留 138 项 + 36 项新断言） |

浏览器回归环境：`QA_DB=luomu_mall_qa6`、`QA_API=http://127.0.0.1:3106`、`QA_WEB=http://127.0.0.1:5186`，API 为 `MAIL_MODE=mock`，均指向本机。相关日志与报告位于 `docs/qa/artifacts/five-fixes/` 与 `docs/qa/artifacts/final-pass/`（该目录被 `.gitignore` 忽略，仅本地留存）。

## 定版候选最后复验

本轮仅修复首次加载的身份同步竞态和浏览器报告计数。沿用现有工作区，保留此前改动；未新增功能、未改 UI、未改服务端校验、未提交/推送/部署。以下结果与上一轮 `final-pass` 记录分开。

### 先复现，再修复

- 新增 `P2-store-tabs-initial-switch` 与 `P2-store-tabs-initial-logout`。两个用例均拦住服务端已按 A 返回的首次 `/api/auth/me` 响应，由另一标签页用真实退出/登录请求切换共享会话，再发出三次通知；放行旧响应并暂扣补查响应，断言旧表单不会出现。修复前两例均失败：只发出 1 次身份查询，首次旧响应使 A 的表单出现；修复后各为 2 次串行查询，三次通知仅产生 1 次补查。换号只显示 B 的表单；退出则进入登录页，旧表单和顾客标识均不显示。
- `client/src/pages/store/StoreContext.tsx` 让首次加载、显式刷新及后续核对共用 `/auth/me` 单飞流程；进行中收到新触发时丢弃当前响应，通过一次排队补查确认身份。首次加载和表单的核对状态不会因过期响应提前结束，组件卸载会取消查询。保持原有会话代次、同账号草稿、换号清理及服务端 `expectedUserId` 校验。
- `docs/qa/browser-regression.mjs` 将 `P2-store-tabs-no-notice` 的 `patchesBeforeRefill` 移至重新填写前取值。原断言不变：旧表单返回 `409 ACCOUNT_CHANGED`，不得自动重发，重填只写入 B。修复前报告为 `2`，修复后为 `1`。

### 完整验证（本机隔离环境）

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm build` | 生产构建通过 |
| `pnpm test:unit` | 60/60 通过 |
| `pnpm test:integration` | 28/28 通过，使用 `luomu_mall_test` |
| `node docs/qa/browser-regression.mjs` | 32/32 场景通过，保留原有 30 个，新增首次加载换号与退出 2 个 |
| `node docs/qa/round4-purchase.mjs` | 174/174 项通过，购买用例 ID 与上一轮一致 |
| `git diff --check` | 通过；已核对本轮范围之外的工作区差异未变 |

浏览器使用本机 Chrome，API `127.0.0.1:3106`、前端 `127.0.0.1:5186`、数据库 `luomu_mall_qa6`、`MAIL_MODE=mock`。复现日志、专项结果和完整报告保存在 `docs/qa/artifacts/rc-final/`（Git 忽略）：`repro-P2-store-tabs-*/`、`focused/`、`browser-rerun/browser-report.json`、`purchase-rerun/purchase-report.json`。购买脚本首次运行触及命令工具时限，未生成完整报告；延长等待后的完整运行结果见上表。

完整浏览器回归首跑在既有 `R5-quote-change` 用例观察到一次 `409` 已记录、但校验读到响应体 `code` 为 `undefined`。记录器异步解析响应体，可能晚于断言读取；未修改该用例或断言。完整复跑通过，保留首跑日志 `browser-regression.log` 供后续排查。

## 数据库升级说明

1. 升级前先备份数据库与 `database/` 当前版本，确认没有其他迁移正在运行。
2. 全新空库：直接执行 `pnpm db:init`。`schema.sql` 会创建 `lm_order_item_category_snapshots`，`seed.sql` 会为已付款演示订单写入 `PAYMENT` 快照。
3. 已有旧库：
   - 推荐执行 `pnpm db:init --schema-only`（或直接执行迁移 SQL）在旧库创建新表；`schema.sql` 全部使用 `IF NOT EXISTS`，不会改动现有订单、库存、分类或演示数据。
   - 再执行 `pnpm db:migrate:category-snapshots`（对应 [database/migrations/2026-12-30_order_item_category_snapshots.sql](../database/migrations/2026-12-30_order_item_category_snapshots.sql)）。脚本可重复执行，只补缺失快照，并打印迁移前后已付款订单数、实付金额、快照总数及估算/未归类数量。
   - 也可以让数据库管理员直接执行迁移 SQL；执行后应核对：已付款订单数与实付总额在迁移前后完全一致；`缺快照明细` 为 0；旧补录快照来源为 `MIGRATION_ESTIMATE` 或 `MIGRATION_UNCATEGORIZED`，新付款订单来源为 `PAYMENT`。
4. 未执行迁移前，新报表不会错误回填当前分类：缺失快照金额仍计入总额，并在 `categories` 中显示为“缺少分类快照”，页面与 CSV 会明确提示。迁移估算只代表迁移时的一级分类，不代表付款时真实分类，报表与导出均显式标注。
5. 本次未对任何线上服务器执行迁移，仅在本机 QA6 与临时演练库验证。

## 应用回退说明

1. 回退前先备份并保留 `lm_order_item_category_snapshots` 表及其全部已有快照，不得通过清库、重导种子或删除订单回退。
2. 允许把应用代码回退到旧版本；旧版本不会读写快照表，但新表与已有快照继续保留。回退期间旧版本新付款的订单明细不会生成快照，需要记录补录范围，可执行：

```sql
SELECT o.order_no, i.id AS order_item_id, i.product_id, i.subtotal_cents
FROM lm_order_items i
JOIN lm_orders o ON o.id = i.order_id
LEFT JOIN lm_order_item_category_snapshots s ON s.order_item_id = i.id
WHERE o.status IN ('PAID', 'SHIPPED', 'COMPLETED')
  AND o.paid_at IS NOT NULL
  AND s.id IS NULL
ORDER BY o.paid_at, i.id;
```

3. 重新部署包含快照修复的版本后，执行 `pnpm db:migrate:category-snapshots`；迁移只补上述缺失明细并标记估算来源，已有 `PAYMENT` 快照不会被覆盖。运行前后核对已付款订单数、实付总额与快照总数，新增条数应等于回退期间记录的缺失明细数。
4. 已在隔离库演练（`db-rollback-rehearsal.log`）：保留 15 条迁移快照，模拟回退期间新增 1 笔已付款订单无快照（订单 16 笔、实付 445900 分不变、缺失 1 条）；重新前滚迁移后仅新增 1 条估算快照，原有快照指纹 `c6d5a1652a0a9d55ae097e990365df4c` 未变，订单与实付金额保持 16 笔/445900 分。

## 未验证项与剩余风险

- 未提交、未推送、未部署，未对线上主站/备用站执行迁移；线上升级与回退需另行安排。
- 旧库历史订单无法还原真实付款时分类，所有迁移补录记录均为按迁移时分类估算；报表与 CSV 已明确标注，但解释历史数据时仍不能把估算当作真实归属。
- 浏览器回归仅运行本机 Chrome；未重新运行 Firefox/WebKit、真机键盘、压力测试或完整视觉走查脚本。
- 邮件仍为 mock 模式，未做真实 SMTP 投递；支付仍为模拟付款。
- QA6 为隔离测试库，浏览器回归会继续积累夹具与临时账号/会话；不影响开发库与线上。
- 若浏览器未送达跨标签通知，页面仍在重新可见或聚焦时核对；资料写入继续由服务端拒绝身份不匹配的表单。本轮不改变通知通道或服务端保护。

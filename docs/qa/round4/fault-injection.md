# 第四轮浏览器复验：隔离库、测试数据与故障注入（2026-12-11 修订）

本文件说明如何从隔离数据库复现订单恢复浏览器验收，并补充第五轮复核时的修正：

- 初始化与启动使用**同一个明确指定的隔离库**，支持自定义库名；
- 夹具按稳定的商品 / SKU 编码查找，并说明创建与清理；
- 故障注入 harness 不再用 `sessionStorage` 保存模式或日志，禁用存储用例改用
  Playwright 路由 / 页面内存；
- 「丢弃成功响应」先断言真正的 `POST /api/orders` 返回 `201`，再丢弃；
- 截图遮盖测试收货人、完整手机号和详细地址，网络行为以请求日志、响应状态和数据库
  快照证明。

所有写操作只应在独立测试库完成，不要对开发库或生产库执行。

## 1. 隔离环境：初始化和启动指向同一个库

根目录 `.env` 中的 `DB_NAME` 用于应用启动和普通 `db:init`；`DB_TEST_NAME` 只用于
`test:integration` 的自动化测试。浏览器复验不要混用两者。选择自定义测试库名时，在
两个命令上重复同一个 `DB_NAME`：

```powershell
# Windows PowerShell：初始化与启动都使用 luomu_mall_qa5
$env:DB_NAME = "luomu_mall_qa5"
$env:MAIL_MODE = "mock"
$env:CHECKOUT_QUOTE_SECRET = "local-qa-stable-secret"
pnpm db:init

# 另开终端，保持相同的 DB_NAME
$env:DB_NAME = "luomu_mall_qa5"
$env:MAIL_MODE = "mock"
$env:CHECKOUT_QUOTE_SECRET = "local-qa-stable-secret"
pnpm --filter server dev

# 第三个终端
pnpm --filter client dev
```

```bash
# macOS / Linux
DB_NAME=luomu_mall_qa5 MAIL_MODE=mock pnpm db:init
DB_NAME=luomu_mall_qa5 MAIL_MODE=mock pnpm --filter server dev
pnpm --filter client dev
```

`DB_NAME` 对应的库必须与 `DB_TEST_NAME` 不同（`env.ts` 会在 `NODE_ENV=test` 时拒绝相同
值）。DBA 需为目标库授予建表与增删改查权限；自定义库名不会自动继承
`luomu_mall_test` 的权限。打开 `http://127.0.0.1:5173/`。

不要使用下面这种「初始化一个库、启动另一个库」的写法：

```text
pnpm db:init --test          # 初始化 DB_TEST_NAME
DB_NAME=luomu_mall_test pnpm dev  # 只在两者恰好同名时有效
```

若确实要用 `--test` 初始化，启动时必须显式指向 `DB_TEST_NAME` 的值，或直接统一用
`DB_NAME` + `pnpm db:init`。`pnpm test:integration` 自己会执行 `pnpm db:init --test`
并通过 `NODE_ENV=test` 使用 `DB_TEST_NAME`，与浏览器复验互不影响。

浏览器验收使用两个独立账户 A、B：

```http
POST /api/auth/register
{ "email": "qa5a-<时间戳>@luomu.demo", "nickname": "QA5 顾客 A", "password": "QALuomu2026" }

POST /api/auth/login
{ "email": "qa5a-<时间戳>@luomu.demo", "password": "QALuomu2026" }

POST /api/addresses
{ "recipientName": "QA5 顾客 A", "phone": "13800000001", "province": "上海市",
  "city": "上海市", "district": "徐汇区", "detail": "测试路 1 号 101 室（虚构）", "isDefault": true }
```

账户 B 使用不同邮箱注册，不要与 A 共用提交标识的恢复记录。

## 2. 夹具：按稳定编码查找，说明创建和清理

不要依赖演示数据中的自增 ID。浏览器脚本先按 `sku_code` 查实际 ID：

```sql
SELECT s.id AS sku_id, s.product_id, s.sku_code, s.spec_summary, s.price_cents,
       s.stock, p.title
FROM lm_product_skus s
JOIN lm_products p ON p.id = s.product_id
WHERE s.sku_code = 'LM-SPU-01-A';
```

- 演示 SKU 的库存可能被历史验收订单耗尽。隔离库复验前可按需补足库存，并在报告中
  记录补足前后的值；也可以为每个用例新建独立夹具。
- 新建夹具时使用本次运行独有的 SPU / SKU 编码前缀，例如 `QA5-<时间戳>-...`，并同时
  记录商品标题、`spec_json`、`spec_summary`、售价与库存。
- 优惠券使用独立编码前缀和足够的 `total_quota`，避免与历史券互相占名额：

```sql
INSERT INTO lm_coupons
  (code, title, discount_type, discount_value, min_order_cents, max_discount_cents,
   total_quota, used_count, starts_at, ends_at, is_active)
VALUES
  ('QA5-<时间戳>-C', 'QA5 报价变化测试券', 'FIXED', 500, 0, NULL,
   5, 0, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY, TRUE);
```

- 清理顺序：先删夹具用户的订单明细、事件、邮件、提交记录，再删订单、用户、优惠券和
  夹具商品。`lm_order_submissions` 只在确认没有未完成恢复链接后删除；日常复验保留
  历史去重记录更安全。示例：

```sql
-- 先确认夹具用户与订单范围
SELECT id, email FROM lm_users WHERE email LIKE 'qa5a-%@luomu.demo';
SELECT id, order_no FROM lm_orders WHERE user_id IN
  (SELECT id FROM lm_users WHERE email LIKE 'qa5a-%@luomu.demo');

-- 清理（按实际表关系调整；生产/开发库不要执行）
DELETE FROM lm_email_outbox WHERE order_id IN (...);
DELETE FROM lm_order_events WHERE order_id IN (...);
DELETE FROM lm_reviews WHERE order_id IN (...);
DELETE FROM lm_order_items WHERE order_id IN (...);
DELETE FROM lm_order_submissions WHERE user_id IN (...);
DELETE FROM lm_purchase_logs WHERE user_id IN (...);
DELETE FROM lm_browse_logs WHERE user_id IN (...);
DELETE FROM lm_orders WHERE user_id IN (...);
DELETE FROM lm_cart_items WHERE user_id IN (...);
DELETE FROM lm_addresses WHERE user_id IN (...);
DELETE FROM lm_users WHERE email LIKE 'qa5a-%@luomu.demo';
DELETE FROM lm_coupons WHERE code LIKE 'QA5-%';
DELETE FROM lm_product_skus WHERE product_id IN
  (SELECT id FROM lm_products WHERE spu_code LIKE 'QA5-%');
DELETE FROM lm_products WHERE spu_code LIKE 'QA5-%';
```

集成测试的夹具使用 `FIX-<随机码>` 前缀，并在 `server/test/integration.test.mjs` 的
`after()` 中按用户邮箱域、分类、SPU/SKU 编码和上传文件清理；测试库名由
`DB_TEST_NAME` 指定。

## 3. 浏览器故障注入 harness（不依赖 sessionStorage）

模式与请求日志都放在页面内存中；禁用 `sessionStorage` 的用例通过 Playwright 路由或
页面内存注入，不依赖被禁用的存储：

```js
await context.addInitScript(() => {
  window.__qa = { mode: 'pass', log: [] };
  window.__qaSetMode = (mode) => { window.__qa.mode = mode; };
  window.__qaLog = () => window.__qa.log;
  window.__qaPush = (entry) => window.__qa.log.push({ ...entry, at: Date.now() });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(
      (init && init.method) || (typeof input === 'object' && input.method) || 'GET',
    ).toUpperCase();
    const path = new URL(url, location.href).pathname;
    const mode = window.__qa.mode;
    window.__qaPush({ path, method, mode });

    const isOrderCreate = path === '/api/orders' && method === 'POST';
    const isQuery = path.startsWith('/api/orders/submissions/') && method === 'GET';

    if (isOrderCreate && mode === 'block-once') {
      window.__qaSetMode('pass');
      window.__qaPush({ injected: 'blocked-order-post' });
      throw new TypeError('Failed to fetch');
    }
    if (isOrderCreate && mode === 'drop-201-once') {
      window.__qaSetMode('pass');
      const response = await realFetch(input, init);
      // 先断言真正的 POST 已返回 201，再让浏览器丢失这个成功响应。
      if (response.status !== 201) {
        throw new Error(`expected 201 from POST /api/orders, got ${response.status}`);
      }
      window.__qaPush({ droppedResponse: response.status });
      throw new TypeError('Failed to fetch');
    }
    if (isOrderCreate && mode === 'late-post-once') {
      window.__qaSetMode('pass');
      setTimeout(() => { realFetch(input, init).catch(() => {}); }, 5000);
      window.__qaPush({ heldOrderPostMs: 5000 });
      throw new TypeError('Failed to fetch');
    }
    if (isQuery && mode === '401-query-once') {
      window.__qaSetMode('pass');
      window.__qaPush({ injected: 401 });
      return new Response(JSON.stringify({ code: 'AUTH_REQUIRED', error: '请先登录。' }), {
        status: 401, headers: { 'Content-Type': 'application/json' },
      });
    }
    return realFetch(input, init);
  };
});
```

模式：

| 模式 | 用途 |
| --- | --- |
| `block-once` | 首次 `POST /api/orders` 不进入服务端，验证「确认提交结果」只查询。 |
| `drop-201-once` | 先断言服务端 `201`，再让浏览器丢失响应；验证刷新、登录回跳与新标签页恢复。 |
| `late-post-once` | 原 POST 延迟 5 秒补交，验证「查询无记录 → 原请求稍后到达」。 |
| `401-query-once` | 只让查询返回 `401`，验证保留恢复记录与登录回跳；也可清除 Cookie 让服务端真实返回 `401`。 |

购物袋读取失败用 Playwright 路由，不经过任何浏览器存储：

```js
await page.route('**/api/cart', async (route) => {
  if (route.request().method() !== 'GET') return route.continue();
  const mode = currentMode(); // 由测试脚本的内存变量决定
  if (mode === 'cart-empty') {
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"items":[]}' });
  }
  if (mode === 'cart-error') {
    return route.fulfill({
      status: 500, contentType: 'application/json',
      body: JSON.stringify({ code: 'INTERNAL_ERROR', error: '模拟购物袋读取失败' }),
    });
  }
  if (mode === 'cart-hang') return new Promise(() => {});
  return route.continue();
});
```

禁用 `sessionStorage` 的两种注入方式：

```js
// 1. getter 抛错
await context.addInitScript(() => {
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    get() { throw new DOMException('sessionStorage disabled', 'SecurityError'); },
  });
});

// 2. 读取正常、写入失败（QuotaExceededError）
await context.addInitScript(() => {
  const box = window.sessionStorage;
  Object.defineProperty(box, 'setItem', {
    configurable: true,
    value() { throw new DOMException('quota', 'QuotaExceededError'); },
  });
});
```

这两种情况下，断网、购物袋空/错/挂起和 401 都通过 Playwright 路由注入；请求日志用
`page.evaluate(() => window.__qa.log)` 读取或由 Node 侧记录，不使用 `sessionStorage`。

每次操作后输出实际请求顺序，例如：

```js
console.log(await page.evaluate(() => window.__qa.log()));
```

## 4. 主链路复验步骤

1. **首次未到服务端且件数变化**：购物袋 1 件 → 结算 → `block-once` → 提交 → 待确认 →
   另一个标签页把同一条目改成 3 件 → 点击「确认提交结果」，日志只应出现
   `GET /api/orders/submissions/:key`，订单数为 0 → 查询返回无记录后才出现「继续购买」
   → 展示最新 3 件与金额 → 明确点击「提交订单」后才出现 `201`。
2. **立即购买丢响应后恢复**：商品详情「立即购买」→ `drop-201-once`（断言服务端 `201`
   后丢弃）→ 待确认 → 刷新 → 点击「确认提交结果」→ 直接打开原订单详情。
3. **购物袋已消费后刷新恢复**：购物袋结算 → `drop-201-once` → 待确认 → 分别以
   `cart-empty`、`cart-error`、`cart-hang` 刷新原链接。三种情况下都应出现原提交查询
   入口；查询都应打开同一订单；带 `items=` 的旧链接也应以原 `submission` 为准。
4. **登录失效后恢复**：`drop-201-once` → 待确认 → 清除登录 Cookie 或
   `401-query-once` → 查询返回 `401` → 页面保留恢复记录并显示「重新登录并继续查询」→
   登录页 `redirect` 保留 `/checkout?submission=...` → 原账户登录后自动续查。
5. **新标签页只凭原链接恢复**：在 A 的上下文新开标签页，只输入原
   `/checkout?submission=...`（没有 `sessionStorage`）→ 自动查询并打开订单。另开一个
   禁止 `sessionStorage` 的上下文重复同一 URL；再用账户 B 打开同一 URL，应显示
   「暂未查到订单」，且不显示 A 的商品、地址或订单号。
6. **查询无记录后继续购买**：`late-post-once` → 查询返回无记录 → 继续购买 → 在购物袋
   空/错/挂起或试算失败时，仍从当前页面保留「查询原提交」入口，点击后只发 `GET` 并
   打开已创建的原订单。
7. **迟到 401 与换账户**：账户 A 的查询请求被路由挂起 → 在同一浏览器上下文登录账户 B →
   放行 A 的 `401`。B 的会话必须保持有效，A 的待确认记录不得被删除，旧页面不得跳转。
8. **后台迟到失败**：在 Playwright 中拦截首个 `PUT /api/admin/products/:id`，延迟 5 秒后
   返回 `500`；保存商品 A 后立即关闭抽屉并打开商品 B 输入草稿。迟到的失败应显示红色
   `.adm-feedback.error`，B 的抽屉、草稿和焦点保持不变。

```js
await page.route('**/api/admin/products/*', async (route) => {
  if (route.request().method() === 'PUT' && !intercepted) {
    intercepted = true;
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'INTERNAL_ERROR', error: '模拟保存失败' }),
    });
    return;
  }
  await route.continue();
});
```

## 5. 数据库取证查询

以下查询以测试账户 A 的 `user_id` 和本次 `submissionKey` 替换占位符：

```sql
-- 订单、明细、事件与提交记录
SELECT o.id, o.order_no, o.status, o.payable_amount_cents
FROM lm_orders o
JOIN lm_order_submissions s ON s.order_id = o.id
WHERE s.user_id = ? AND s.submission_key = ?;

SELECT sku_id, product_title, spec_summary, quantity, unit_price_cents, subtotal_cents
FROM lm_order_items WHERE order_id = ?;

SELECT COUNT(*) AS events FROM lm_order_events WHERE order_id = ?;
SELECT stock FROM lm_product_skus WHERE id = ?;
SELECT used_count FROM lm_coupons WHERE code = ?;
SELECT COUNT(*) AS cart_rows FROM lm_cart_items WHERE user_id = ?;
```

对同一标识重复执行只读查询前后，上述订单、明细、事件、提交记录、库存、券和购物袋
结果必须完全一致。报价/订单快照的地址需要在同一事务内按六个正文字段逐字段比较；
`JSON_OBJECT` 或 MySQL JSON 的键顺序不应参与比较。

## 6. 截图遮盖

截图前用文本替换遮盖测试收货人、完整手机号、地区和详细地址。至少覆盖以下模式，且
第五轮测试账户与地址变体也要加入：

```js
const masks = [
  ['QA4 顾客 A（备用）', '顾客 A（备用）'],
  ['QA4 顾客 A', '顾客 A'],
  ['QA5E 顾客 A', '顾客 A'],
  ['QA5E 顾客 B', '顾客 B'],
  ['测试收货人 A（新）', '测试收货人（已遮盖）'],
  ['测试收货人 A（改后）', '测试收货人（已遮盖）'],
  ['13800000001', '1*********'],
  ['13800000003', '1*********'],
  ['13800000009', '1*********'],
  ['13900000009', '1*********'],
  ['13700000009', '1*********'],
  ['测试路 1 号 101 室（虚构）', '（地址已遮盖）'],
  ['测试路 2 号 202 室（虚构）', '（地址已遮盖）'],
  ['测试路 9 号 A 室（虚构）', '（地址已遮盖）'],
  ['测试路 18 号 1808 室（虚构·新）', '（地址已遮盖）'],
  ['测试路 20 号 2020 室（虚构）', '（地址已遮盖）'],
  ['上海市 上海市 徐汇区', '（地区已遮盖）'],
  ['浙江省 杭州市 西湖区', '（地区已遮盖）'],
  ['广东省 广州市 天河区', '（地区已遮盖）'],
];
```

```js
await page.evaluate((masks) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    let text = node.nodeValue;
    for (const [value, replacement] of masks) {
      if (value && text.includes(value)) text = text.split(value).join(replacement);
    }
    if (text !== node.nodeValue) node.nodeValue = text;
  }
}, masks);
```

第四轮三张仍能看到完整信息的截图已按上述规则重新遮盖：

- `round4/p1-1-b2-latest-address-order.png`
- `round4/regression-buy-now-coupon.png`
- `round4/regression-cart-address-two.png`

第五轮截图见 [`../round5-evidence.md`](../round5-evidence.md)。截图只用于证明界面状态；
请求顺序、响应状态码、报价/订单快照哈希和库存/券/购物袋前后值以
[`../round5/browser-report.json`](../round5/browser-report.json) 与数据库查询为准。

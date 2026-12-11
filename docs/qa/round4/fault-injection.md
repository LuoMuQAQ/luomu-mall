# 第四轮浏览器复验：隔离库、测试数据与故障注入

本文件说明如何从隔离数据库复现第四轮订单恢复浏览器验收。所有写操作只应在
`DB_TEST_NAME` 指向的独立测试库完成，不要对开发库或生产库执行。

## 1. 隔离环境

在仓库根目录准备独立测试库（表结构与演示数据均可重复初始化）：

```bash
pnpm db:init --test
DB_NAME=luomu_mall_test MAIL_MODE=mock pnpm --filter server dev
pnpm --filter client dev
```

PowerShell：

```powershell
pnpm db:init --test
$env:DB_NAME = "luomu_mall_test"
$env:MAIL_MODE = "mock"
pnpm --filter server dev
# 另一个终端
pnpm --filter client dev
```

打开 `http://127.0.0.1:5173/`。浏览器验收使用两个独立账户 A、B，避免账户隔离测试互相污染：

```http
POST /api/auth/register
{ "email": "qa4a-<时间戳>@luomu.demo", "nickname": "QA4 顾客 A", "password": "QA4Luomu2026" }

POST /api/auth/login
{ "email": "qa4a-<时间戳>@luomu.demo", "password": "QA4Luomu2026" }

POST /api/addresses
{ "recipientName": "QA4 顾客 A", "phone": "13800000001", "province": "上海市",
  "city": "上海市", "district": "徐汇区", "detail": "测试路 1 号 101 室（虚构）", "isDefault": true }
```

可再新增一个非默认地址用于「换地址」回归。账户 B 使用同样的方式注册，但不要与 A 共用
`submissionKey` 的恢复记录。

需要验证「优惠券在待确认期间被耗尽」时，可在测试库插入一张仅本流程使用的券：

```sql
INSERT INTO lm_coupons
  (code, title, discount_type, discount_value, min_order_cents, max_discount_cents,
   total_quota, used_count, starts_at, ends_at, is_active)
VALUES
  ('QA4-<时间戳>', 'QA4 报价变化测试券', 'FIXED', 1000, 0, NULL,
   1, 0, NOW() - INTERVAL 1 DAY, NOW() + INTERVAL 1 DAY, TRUE);
```

复验结束后删除该测试券及测试账户产生的订单。不要删除 `lm_order_submissions` 中的
历史去重记录，除非已确认没有未完成的提交链接。

## 2. 浏览器故障注入 harness

在页面加载前安装一个 `window.fetch` 包装器。模式存放在当前标签页的
`sessionStorage["qa.mode"]`，请求日志存放在 `sessionStorage["qa.log"]`，刷新后仍可读取。
以下代码可直接作为 Playwright `context.addInitScript` 使用：

```js
const realFetch = window.fetch.bind(window);
window.__qaMode = () => sessionStorage.getItem('qa.mode') || 'pass';
window.__qaSetMode = (mode) => sessionStorage.setItem('qa.mode', mode);
window.__qaLog = () => JSON.parse(sessionStorage.getItem('qa.log') || '[]');
window.__qaResetLog = () => sessionStorage.removeItem('qa.log');
window.__qaPush = (entry) => {
  const log = JSON.parse(sessionStorage.getItem('qa.log') || '[]');
  log.push({ ...entry, at: Date.now() });
  sessionStorage.setItem('qa.log', JSON.stringify(log));
};

window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  const method = String((init && init.method) || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
  const mode = window.__qaMode();
  const isOrderCreate = url.includes('/api/orders') && !url.includes('/preview') && method === 'POST';
  const isQuery = url.includes('/api/orders/submissions/') && method === 'GET';
  const isCart = url.includes('/api/cart') && method === 'GET';
  window.__qaPush({ url, method, mode });

  if (isOrderCreate && mode === 'block-once') {
    window.__qaSetMode('pass');
    window.__qaPush({ injected: 'blocked-order-post' });
    throw new TypeError('Failed to fetch');
  }
  if (isOrderCreate && mode === 'drop-201-once') {
    window.__qaSetMode('pass');
    const response = await realFetch(input, init);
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
  if (isCart && mode === 'cart-empty') {
    return new Response(JSON.stringify({ items: [] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }
  if (isCart && mode === 'cart-error') {
    return new Response(JSON.stringify({ code: 'INTERNAL_ERROR', error: '模拟购物袋读取失败' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
  if (isCart && mode === 'cart-hang') return new Promise(() => {});
  return realFetch(input, init);
};
```

模式说明：

| 模式 | 用途 |
| --- | --- |
| `block-once` | 首次 `POST /api/orders` 不进入服务端，验证「确认提交结果」只查询。 |
| `drop-201-once` | 服务端已创建订单但浏览器丢弃 `201`，验证刷新、登录回跳与新标签页恢复。 |
| `late-post-once` | 原 POST 延迟 5 秒补交，验证「查询无记录 → 原请求稍后到达」。 |
| `401-query-once` | 只让查询返回 `401`，验证保留恢复记录与登录回跳；也可直接清除 Cookie 让服务端真实返回 `401`。 |
| `cart-empty` / `cart-error` / `cart-hang` | 让购物袋读取返回空、错误或永不返回，验证恢复入口优先于购物袋空态。 |

每次操作后用 `sessionStorage["qa.log"]` 读取实际请求；报告中的请求均为
`GET /api/orders/submissions/:key`（查询）与 `POST /api/orders`（首次提交/明确提交）两类。

## 3. 五条主链路复验步骤

1. **首次未到服务端且件数变化**：购物袋 1 件 → 结算 → `block-once` → 提交 → 待确认 →
   用另一个标签页或 API 把同一购物袋条目改成 3 件 → 点击「确认提交结果」，此时日志只应
   出现查询请求，订单数为 0 → 「继续购买（刷新并试算）」显示最新 3 件与金额 →
   明确点击「提交订单」后才出现 `201`。
2. **立即购买丢响应后恢复**：商品详情「立即购买」→ `drop-201-once` → 待确认 → 刷新 →
   点击「确认提交结果」→ 直接打开原订单详情。
3. **购物袋已消费后刷新恢复**：购物袋结算 → `drop-201-once` → 待确认 → 分别以
   `cart-empty`、`cart-error`、`cart-hang` 刷新原链接。三种情况下恢复入口都应出现，
   点击查询都应打开同一订单；带 `items=` 的旧链接也应以原 `submission` 查询为准。
4. **登录失效后恢复**：`drop-201-once` → 待确认 → 清除登录 Cookie 或 `401-query-once` →
   点击「确认提交结果」→ 服务端 `401` → 登录页 `redirect` 保留 `/checkout?submission=...` →
   重新登录 A → 自动续查并打开原订单。
5. **新标签页只凭原链接恢复**：在 A 的上下文新开标签页，只输入原
   `/checkout?submission=...`（没有 `sessionStorage`）→ 自动查询并打开订单。另开一个
   禁止 `sessionStorage` 的上下文重复同一 URL；再用账户 B 打开同一 URL，应显示
   「暂未查到订单」，且不显示 A 的商品、地址或订单号。

后台迟到失败：在 Playwright 中拦截首个 `PUT /api/admin/products/:id`，延迟 5 秒后返回
`500`；保存商品 A 后立即关闭抽屉并打开商品 B 输入草稿。迟到的失败应显示红色
`.adm-feedback.error`（而非绿色成功样式），B 的抽屉、草稿和焦点保持不变。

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

## 4. 数据库取证查询

以下查询以测试账户 A 的 `user_id` 和本次 `submissionKey` 替换占位符：

```sql
-- 订单、明细、事件与提交记录
SELECT o.id, o.order_no, o.status, o.payable_amount_cents
FROM lm_orders o
JOIN lm_order_submissions s ON s.order_id = o.id
WHERE s.user_id = ? AND s.submission_key = ?;

SELECT sku_id, quantity, unit_price_cents, subtotal_cents
FROM lm_order_items WHERE order_id = ?;

SELECT COUNT(*) AS events FROM lm_order_events WHERE order_id = ?;
SELECT stock FROM lm_product_skus WHERE id = ?;
SELECT used_count FROM lm_coupons WHERE code = ?;
SELECT COUNT(*) AS cart_rows FROM lm_cart_items WHERE user_id = ?;
```

对同一标识重复执行只读查询前后，上述订单、明细、事件、提交记录、库存、券和购物袋
结果必须完全一致。

## 5. 截图遮盖

截图前用文本替换遮盖收货人、手机号和地址正文，例如：

```js
const masks = [
  ['QA4 顾客 A（备用）', '顾客 A（备用）'],
  ['QA4 顾客 A', '顾客 A'],
  ['13800000001', '1*********'],
  ['13800000003', '1*********'],
  ['测试路 1 号 101 室（虚构）', '（地址已遮盖）'],
  ['测试路 2 号 202 室（虚构）', '（地址已遮盖）'],
  ['上海市 上海市 徐汇区', '（地区已遮盖）'],
  ['浙江省 杭州市 西湖区', '（地区已遮盖）'],
];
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

订单号可以保留；收货人、手机号、详细地址和地区不在截图中展示。测试账户、测试商品与
测试券只存在于隔离测试库。

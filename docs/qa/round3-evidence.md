# 第三轮整改验收证据（2026-12-11）

基线提交：`5bdd8cf`。以下证据来自隔离的浏览器验收数据；验收结束后临时商品、优惠券、地址与订单已从开发库清理，截图保留在本目录。

## P1 同一次立即购买只产生一笔订单

### 复现方式

1. 以验收顾客登录，从商品详情点击「立即购买」，进入
   `/checkout?skuId=65&quantity=1&submission=500a8171-072b-4cad-8a57-913877a2dd06`。
2. 选用 `Q3IDEM` 优惠券，试算实付 `¥103.00`。
3. 在浏览器中包装 `window.fetch`：真实发出 `POST /api/orders` 并让服务端完成 `201`，
   但在读取响应前抛出 `TypeError: Failed to fetch`，模拟「浏览器收到响应前断网」。
4. 页面进入「订单提交结果待确认」，原提交参数写入 `sessionStorage`：
   `skuId=65`、`quantity=1`、`addressId=12`、`couponCode=Q3IDEM`、同一 `submissionKey`。
5. 刷新结算页，待确认状态与同一标识仍在；点击「确认提交结果」后直接打开
   `/orders/LM4384B5B2B9CF5DDA1D4F3688`。

### 数据库结果（恢复前后一致）

| 指标 | 结果 |
| --- | --- |
| 该顾客订单数 | 1 |
| 订单号 / 实付 | `LM4384B5B2B9CF5DDA1D4F3688` / `¥103.00` |
| 订单明细数 | 1 |
| 订单事件数 | 1（`PENDING_PAYMENT`） |
| 提交记录数 | 1（`submission_key=500a8171-…`） |
| SKU 65 库存 | `4 → 3`，恢复后仍为 `3` |
| 优惠券 `Q3IDEM` 已用 | `0 → 1`，恢复后仍为 `1` |
| 购物袋 | 立即购买前后均保持原记录，未被下单流程改动 |

截图：

- [待确认状态](round3/p1-pending.png)
- [刷新后仍待确认](round3/p1-pending-refresh.png)
- [恢复到原订单详情](round3/p1-recovered-order.png)

## 服务端集成回归

`server/test/integration.test.mjs` 新增 3 项 MySQL 集成测试，覆盖：

- `P1-4`：同标识同请求重放返回原订单；库存、优惠券、订单明细与事件各处理一次；原订单取消后重放返回 `CANCELLED`。
- `P1-5`：并发同标识只落一笔订单；改件数/地址/购买方式返回 `409 SUBMISSION_CONFLICT`；新标识与另一用户相同标识均互不影响。
- `P1-6`：首次事务失败（库存不足）后同标识重试成功；购物袋条目已被首单删除、库存已耗尽时，重放仍返回原订单。

`pnpm test:integration`：18/18 通过。

## P2-1 晚到的商品保存结果不关闭另一个抽屉

- A（商品 34）保存成功后延迟 6 秒返回；页面在 A 保存中关闭 A、打开 B（商品 35）并输入
  `B 当前草稿`。A 的成功响应到达后：B 抽屉仍打开、草稿与焦点保留，列表刷新，
  顶部提示「商品已保存；当前编辑未关闭，草稿保持不变。」。
- 关闭 A 后重新打开 A：旧实例保存 `A 第一实例草稿` 迟到返回，新实例的 `A 重开草稿`
  仍在输入框中，抽屉未关闭。
- 晚到失败：A 的保存延迟 5 秒返回 `500`，B 抽屉、`B 失败场景草稿` 与焦点保持，
  顶部显示「商品保存失败：模拟保存失败」。

截图：

- [A→B 迟到成功](round3/p2-1-late-save-keeps-b-draft.png)
- [关闭重开 A 迟到成功](round3/p2-1-reopen-a-keeps-new-draft-final.png)
- [迟到失败](round3/p2-1-late-failure-keeps-b-draft.png)

## P2-2 「重新试算」确实发送新报价

- 删除当前地址后更换优惠券触发 `ADDRESS_NOT_FOUND`；点击「重新试算」时拦截第一次
  `GET /api/addresses` 失败，页面显示「收货地址刷新失败：模拟地址刷新失败」，提交保持禁用。
- 再次点击后地址刷新成功，原地址已不存在，页面显示「原收货地址已不可用，请重新选择收货地址后再试算。」，
  未用旧地址继续试算。
- 选择地址 B 后记录到新请求：
  `{"cartItemIds":[13],"addressId":13,"couponCode":"Q3IDEM"}`，试算成功、提交恢复可用。
- 购物袋条目与地址均未变化时，模拟一次 `preview` `500` 后点击「重新试算」，新请求成功并恢复价格。
- 模拟 `preview` 挂起 15 秒触发客户端超时：「试算请求超时，请重新试算。」，提交禁用；
  点击「重新试算」后成功恢复。
- 先发慢请求（`Q3PERCENT` 延迟 3 秒），随后切换 `Q3IDEM` 并先返回；慢响应到达后页面仍显示
  `Q3IDEM` 的 `-¥20.00 / ¥103.00`，旧响应未覆盖新报价。

截图：

- [地址不可用要求重选](round3/p2-address-reselect-required.png)
- [试算超时](round3/p2-quote-timeout.png)
- [迟到报价被忽略](round3/p2-2-late-quote-ignored.png)

## P2-3 优惠券真实减免

- 在 `390×844` 手机视口完成连续切换 `Q3PERCENT → Q3IDEM → Q3QUOTA1`，券卡与费用明细同步：
  `-¥5.60 → -¥20.00 → -¥20.00`；底栏同时显示 `¥92.00` 与「已减 ¥20.00」。
  下列截图中 `p2-mobile-coupon-recovered.png` 为 `390×844` 手机视口；`p2-mobile-coupon-applied.png`
  与 `p2-mobile-coupon-rejected.png` 实际尺寸为 `1380×704`，是同一流程的桌面视口记录，并非手机截图。
- 外部耗尽 `Q3QUOTA1` 名额后更换地址触发试算失败：选中券卡显示「未抵扣 · 本单试算未完成」，
  费用明细显示「未抵扣」，实付为「—」，提交按钮禁用。
- 恢复券名额后点击「重新试算」：券卡恢复「已使用 · 本单实减 ¥20.00」，实付 `¥92.00`，提交可用。
- 再次耗尽名额后点击「不使用优惠券」：试算实付 `¥112.00`，可用券列表移除耗尽券，提交可用。

截图：

- [手机端真实减免](round3/p2-mobile-coupon-applied.png)
- [名额耗尽未抵扣](round3/p2-mobile-coupon-rejected.png)
- [恢复后真实实减](round3/p2-mobile-coupon-recovered.png)

## P2-4 小写订单号、订单号格式与慢网切换

- `/admin/orders?order=lm-demo-0001`：抽屉标题为 `订单 LM-DEMO-0001`，正文完整显示已取消订单、
  收货信息、商品明细、状态时间线与邮件区。
- `/admin/orders?order=not-a-valid%21`：订单号**格式无效**。标题规范为 `NOT-A-VALID!`，正文提示
  「订单号无效，请检查链接中的订单编号。」，不会发起订单查询。
- `/admin/orders?order=LM-DEMO-9999`：订单号**格式有效但订单不存在**。正文「订单不存在。」并提供重试。
  两种状态使用不同文案，不能混为同一种错误。
- 慢网从 `LM3B66FA…` 切换到 `LM4384B5…`：加载期间标题已是新订单，正文为「正在载入…」，
  不显示上一笔订单；3 秒后只显示新订单内容与操作。

截图（均为桌面视口 `1380×704`）：

- [小写订单号](round3/p2-4-lowercase-order-link.png)
- [格式无效](round3/p2-4-invalid-format.png)
- [格式有效但订单不存在](round3/p2-4-order-not-found.png)
- [慢网切换加载态](round3/p2-4-slow-switch-loading.png)

## 回归与升级

- 正常购物袋结算：订单 `LM3B66FA233B2E9667804D9A55`，地址 B、`Q3IDEM`、实付 `¥92.00`，
  下单后购物袋条目清空。
- 正常立即购买：新 `submissionKey` 创建 `LMF7CFF72B5344E4AE3BBFB746`，实付 `¥123.00`；
  结算页新增地址 C 后自动选中，订单快照使用地址 C。
- 订单切换、商品删除/上下架等既有集成回归全部通过。
- 已有开发库重复执行 `pnpm db:init`：订单 `31`、用户 `11`、商品 `19`、提交记录 `3` 均保持不变，
  25 笔 `LM-DEMO-*` 历史订单可正常打开。

| 截图 | 说明 |
| --- | --- |
| [正常购物袋结算](round3/p2-cart-order-created.png) | 订单详情使用地址 B 与优惠券 |
| [保存新地址](round3/p2-new-address-selected.png) | 新地址 C 自动选中并试算 |

## 剩余限制

- 待确认参数保存在当前标签页的 `sessionStorage`。刷新可恢复；关闭标签页或清空存储后，
  URL 中的 `submissionKey` 仍能防止服务端重复下单，但客户端无法自动还原原提交参数。
- 不传 `submissionKey` 的旧客户端保持原有不去重语义，便于渐进升级。

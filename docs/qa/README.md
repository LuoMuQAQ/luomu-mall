# 测试与验收

在仓库根目录运行。数据库连接沿用根目录 `.env`。集成测试使用 `DB_TEST_NAME`，首次运行前按 [本地启动](../../readme.md#本地启动) 创建并授权测试库。

全站视觉改造的覆盖表、截图与未完成项见 [视觉验收记录](./VISUAL-ACCEPTANCE.md)。

```powershell
pnpm typecheck
pnpm build
pnpm test:unit
pnpm test:integration
```

## Chrome 回归

使用本地 Chrome 和可解析的 Playwright。脚本依次尝试 `PLAYWRIGHT_MODULE`、仓库可解析的 Playwright，以及全局 `@playwright/cli` 自带的 Playwright。非默认 Chrome 路径可通过 `CHROME_PATH` 指定。

在执行浏览器脚本前，用数据库管理员创建和授权专用 QA 库 `luomu_mall_qa6`。方法同本地启动中的开发库授权。浏览器回归会写入夹具和测试订单。QA 库独立于开发库及 `DB_TEST_NAME`，API 与脚本使用同一个 QA 库。

```powershell
# 终端一，仓库根目录，初始化并启动隔离 API
$env:DB_NAME = "luomu_mall_qa6"
$env:MAIL_MODE = "mock"
$env:CHECKOUT_QUOTE_SECRET = "local-qa-checkout-secret"
$env:PORT = "3106"
pnpm db:init
node server/src/index.ts
```

```powershell
# 终端二，仓库根目录，启动前端
$env:PORT = "3106"
pnpm --filter client exec vite --port 5186 --strictPort --bypass-lock
```

```powershell
# 终端三，仓库根目录，运行回归
$env:QA_DB = "luomu_mall_qa6"
$env:QA_API = "http://127.0.0.1:3106"
$env:QA_WEB = "http://127.0.0.1:5186"
node docs/qa/browser-regression.mjs

# 单独复跑指定用例
node docs/qa/browser-regression.mjs --only=P1-cart-late-401-b,P1-1-real-timeout
```

每次运行自动建立测试夹具，结果写入本目录下的 `artifacts/`，包括 `browser-report.json` 和截图。当前 QA 账号是专用测试数据。连续运行时脚本会等待登录限流窗口，也可以重启隔离 API 后再跑。

## 视觉走查

[视觉走查脚本](./visual-walk.mjs)按「首页 → 快捷选购 → 登录回跳 → 购物袋 → 结算 → 订单 → 个人中心 → 后台」走一遍，检查主标题唯一、场景可点、登录回跳携带规格与数量等结构性约定，并把桌面与窄屏截图写入 `artifacts/visual/`。

```powershell
# 在仓库根目录，使用演示数据（开发库与 pnpm dev）
$env:QA_WEB = "http://127.0.0.1:5173"
node docs/qa/visual-walk.mjs

# 只跑其中一段
node docs/qa/visual-walk.mjs --only=home,quickshop,checkout
```

视觉走查只截图与读取，不提交订单。隔离 QA 库被浏览器回归写入了大量夹具商品，首页场景白点依赖演示商品，因此视觉走查指向演示数据更贴近交付状态。

## 第二轮精修脚本

第二轮（快捷选购登录回跳、商品图与颜色、后台指标、目录首屏、详情场景、购物袋结算文案）新增了一组可重复运行的脚本，桌面与手机截图统一写入 `docs/qa/artifacts/round2/`。

| 脚本 | 用途 | 典型命令 |
| --- | --- | --- |
| [round2-shots.mjs](./round2-shots.mjs) | 1440×900 / 768×1024 / 390×844 的首页、目录、专题、两款详情、购物袋、结算、后台概览截图，并量目录第一排图起点、首屏商品数、详情分区位置 | `node docs/qa/round2-shots.mjs --out=docs/qa/artifacts/round2/before` |
| [round2-quickshop.mjs](./round2-quickshop.mjs) | T1–T8 真实浏览器路径：目录来源与筛选保留、中文关键词多条件、售罄规格、过期响应、注册回跳、只写一次、首页与详情各自回原入口 | `node docs/qa/round2-quickshop.mjs --only=T1,T2` |
| [round2-photos.mjs](./round2-photos.mjs) | 商品图与颜色：示意图说明、替代文本、不合规则编码、错配封面、样板资源失败回退、后台样板图标记 | `node docs/qa/round2-photos.mjs` |
| [round2-admin-metric.mjs](./round2-admin-metric.mjs) | 后台「每百次详情浏览支付订单数」：拦截注入 200 / 0 / 无分母三例并截图 | `node docs/qa/round2-admin-metric.mjs` |
| [round2-copy.mjs](./round2-copy.mjs) | 购物袋与结算文案、金额术语、手机固定栏与费用展开可达性、三种非常态界面 | `node docs/qa/round2-copy.mjs` |
| [round2-detail.mjs](./round2-detail.mjs) | 详情页结构：场景只给已核对商品、未确认时先引导、固定栏不遮挡、同类在售不虚构 | `node docs/qa/round2-detail.mjs` |
| [round2-breakpoints.mjs](./round2-breakpoints.mjs) | 14 个宽度 × 24 条路由的横向溢出扫描 + 手机固定栏遮挡检查 | `node docs/qa/round2-breakpoints.mjs` |

注意事项：

- `round2-quickshop.mjs` 的 T5（注册回跳）会创建一个测试账号，请在隔离 QA 库运行；T7（首页白点）依赖演示商品，需在演示数据环境运行，脚本会在没有白点时明确失败而不是跳过。
- `round2-copy.mjs` 不提交订单，下单请求在浏览器层 abort；`round2-admin-metric.mjs` 的数值是用 `page.route` 注入的合成数据，截图与 JSON 都标注了「拦截验证」。
- 所有脚本都通过 `PLAYWRIGHT_MODULE` / 仓库内 Playwright / 全局 `@playwright/cli` 三级解析，并可用 `CHROME_PATH` 指定浏览器。


## 文案与选择器约定

视觉改造后顾客端统一使用「购物袋」。交易保护逻辑未变，回归脚本已同步：

- 购物袋页面标题断言改为 `h1:has-text("购物袋")`。
- 页头账户区按需展开：匿名时点「账户与订单」，登录后点「展开账户菜单」，再从 `.lm-popover` 进入登录或我的订单。
- 详情页在窄屏有固定购买栏，`立即购买` 按钮同时存在桌面与底栏两份，定位使用 `:visible` 取当前可见的那个。
- 结算页保留 `.lm-summary-submit`、`.lm-sticky-submit`、`.lm-recovery-card`、`.lm-recovery-summary-box`、`.lm-recovery-actions`、`.lm-original-query`、`.lm-addr-option`、`.lm-addr-drift`、`.lm-confirm-box`、`.lm-code-form`、`.lm-checkout-items`、`.lm-remark-details` 作为稳定锚点，视觉分层不依赖这些类名。

## 验收基线

功能提交 `e56c740` 独立复验通过类型检查、生产构建、8 项单元测试、24 项 MySQL 集成测试和 23 项 Chrome 回归。回归重点包括报价过期与变更、同键并发只落一单、丢响应与真实超时后的只读恢复、禁用会话存储、迟到下单响应，以及账户切换后购物袋刷新隔离。

全站视觉改造后复验：类型检查与生产构建通过，8 项单元测试通过，23 项 Chrome 回归全部通过，视觉走查 11 项结构检查通过并输出 30 张截图。首页与确认版基线逐张对照，首屏一致，整页存在累计 4–5px 的亚像素行高漂移。

第二轮精修复验（2026-12-12 晚实测）：类型检查与生产构建通过，**22 项单元测试**通过，**23 项 Chrome 回归全部通过**（隔离 QA 库），视觉走查 11/11 并输出 30 张截图；新增的 `round2-*.mjs` 六组断言脚本共 **223 项断言**（快捷选购 47、商品图 27、详情结构 69、购物袋结算 42、后台指标 38）全部通过，另有断点扫描 **336 个组合**（14 个宽度 × 24 条路由）横向溢出 0、手机固定栏遮挡 0；首页与改前基线**像素差 0**（无位移校正）；目录第一排商品图在 1440×900 从 y=422 上移到 y=314（−108px）。两轮数字分开引用，不要混用。

`round2-quickshop.mjs` 的 T7（首页白点回跳）依赖演示商品，必须在演示数据环境跑；T1–T6 在隔离 QA 库跑。第二轮把回归里两处「旧记录应显示 `SKU`」的断言同步到新文案（改成 `商品编号`，仍断言规格编号与件数）。

[浏览器回归脚本](./browser-regression.mjs)包含可运行的复现步骤。旧版验收文档、请求记录和截图可通过 `git ls-tree -r e56c740 docs/qa` 在对应历史版本中查阅。

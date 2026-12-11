# 测试与验收

在仓库根目录运行。数据库连接沿用根目录 `.env`。集成测试使用 `DB_TEST_NAME`，首次运行前按 [本地启动](../../readme.md#本地启动) 创建并授权测试库。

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

## 验收基线

功能提交 `e56c740` 独立复验通过类型检查、生产构建、8 项单元测试、24 项 MySQL 集成测试和 23 项 Chrome 回归。回归重点包括报价过期与变更、同键并发只落一单、丢响应与真实超时后的只读恢复、禁用会话存储、迟到下单响应，以及账户切换后购物袋刷新隔离。

[浏览器回归脚本](./browser-regression.mjs)包含可运行的复现步骤。旧版验收文档、请求记录和截图可通过 `git ls-tree -r e56c740 docs/qa` 在对应历史版本中查阅。

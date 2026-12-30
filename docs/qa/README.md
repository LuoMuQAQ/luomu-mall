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
| [round2-quickshop.mjs](./round2-quickshop.mjs) | T1–T15 真实浏览器路径：目录来源与筛选保留、中文关键词多条件、失效规格不换色、库存减少保留修改、登录/注册/详情成功反馈、锚点、入口焦点、失败重试与迟到响应 | `node docs/qa/round2-quickshop.mjs --only=T1,T2` |
| [round2-photos.mjs](./round2-photos.mjs) | 商品图与颜色：示意图说明、替代文本、不合规则编码、错配封面、样板资源失败回退、后台样板图标记 | `node docs/qa/round2-photos.mjs` |
| [round2-admin-metric.mjs](./round2-admin-metric.mjs) | 后台「每百次详情浏览支付订单数」：拦截注入 200 / 0 / 无分母三例并截图 | `node docs/qa/round2-admin-metric.mjs` |
| [round2-copy.mjs](./round2-copy.mjs) | 购物袋与结算文案、金额术语、手机固定栏与费用展开可达性、三种非常态界面 | `node docs/qa/round2-copy.mjs` |
| [round2-detail.mjs](./round2-detail.mjs) | 详情页结构：场景只给已核对商品、未确认时先引导、固定栏不遮挡、同类在售不虚构 | `node docs/qa/round2-detail.mjs` |
| [round2-breakpoints.mjs](./round2-breakpoints.mjs) | 14 个宽度 × 24 条路由的横向溢出扫描，另按真实断点测详情规格/数量/评价、购物袋最后控件、结算费用展开/备注/提交按钮与页脚收起 | `node docs/qa/round2-breakpoints.mjs` |

注意事项：

- `round2-quickshop.mjs` 的 T5（注册回跳）会创建一个测试账号，请在隔离 QA 库运行；T7（首页白点）在干净的 QA 演示数据上也能跑，若 QA 库已被 `browser-regression.mjs` 写入大量夹具，请先重置到种子数据或改在演示环境运行。
- `round2-copy.mjs` 不提交订单，下单请求在浏览器层 abort；`round2-admin-metric.mjs` 的数值是用 `page.route` 注入的合成数据，截图与 JSON 都标注了「拦截验证」。
- 所有脚本都通过 `PLAYWRIGHT_MODULE` / 仓库内 Playwright / 全局 `@playwright/cli` 三级解析，并可用 `CHROME_PATH` 指定浏览器。

## 第三轮精修脚本与批次

第三轮继续复用上面两个脚本，但改成了「分环境、分批次、按用例去重」的输出结构，避免覆盖第二轮基线：

```powershell
# 每批开始前：清空隔离库买家购物袋、重启隔离 API（重置 10 次/分钟的登录限流）
$env:DB_NAME = "luomu_mall_qa6"; $env:MAIL_MODE = "mock"
$env:CHECKOUT_QUOTE_SECRET = "local-qa-checkout-secret"; $env:PORT = "3106"
pnpm db:init
node server/src/index.ts

$env:QA_WEB = "http://127.0.0.1:5186"; $env:QA_ENV = "qa6"
$env:QA_BATCH = "T9-T10-final"
node docs/qa/round2-quickshop.mjs --only=T9,T10
node docs/qa/round2-quickshop.mjs --summary
```

- 输出：`docs/qa/artifacts/round3/quickshop/<环境>/<批次>/<时间戳>/report.json` 与截图；`--summary` 读取所有 `report.json`，按用例取最近一次结论，写出 `summary.json` 并列出未执行用例。
- 每份报告记录 `env`、`web`、`batch`、`commit`、`dirty`、`startedAt`、`finishedAt`、用例 ID、执行/跳过原因、失败项与截图清单。
- 购物袋写入会让库存按已有条目占用；连续跑完整套件时，买家购物袋累计数量会逼近演示库存。建议按 T1–T4、T5–T8、T9–T10、T11–T12、T13–T15 分批，批间清空购物袋并重启 API。清空命令（仅隔离 QA 库）：
  ```sql
  DELETE FROM lm_cart_items
  WHERE user_id = (SELECT id FROM lm_users WHERE email = 'buyer@luomu.demo');
  ```
- 断点报告：`QA_ALLOW_WRITES=1` 允许在隔离库补一件购物袋商品以进入结算；`QA_FIXED_ONLY=1` 只跑固定栏专项，不写 `breakpoints.json`；`QA_SKIP_FIXED_BAR=1` 只跑 336 组合。固定栏专项按真实断点判定：详情固定栏只在 ≤680 出现，购物袋/结算固定栏在 ≤920 出现，其余宽度记为「不适用」而不是失败。

第三轮实测（2026-12-13，隔离库 `luomu_mall_qa6`，API `:3106` + 前端 `:5186`）：

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` / `pnpm build` | 通过 |
| `pnpm test:unit` | 33/33 通过 |
| `pnpm test:integration` | 24/24 通过（专用 `luomu_mall_test`） |
| `node docs/qa/browser-regression.mjs` | 23/23 场景通过 |
| `node docs/qa/visual-walk.mjs` | 11/11，30 张截图 |
| `round2-quickshop.mjs` | 15 个用例、128 项检查全部通过（分 5 批） |
| `round2-detail.mjs` | 75/75 通过 |
| `round2-photos.mjs` | 27/27 通过 |
| `round2-breakpoints.mjs` | 336 个组合横向溢出 0；固定栏专项 52 项（通过 44、失败 0、不适用 8） |
| 首页像素对照 | 同环境（旧版 `:5187` / 新版 `:5186`、同一 QA 库）文档高度 2306/2453/2688 不变；1440 与 768 像素差 **0**，390 仅 108 个像素差 ≤2（0.0103%），无布局回退 |

`round2-copy.mjs` 本轮最终 **42/42** 通过。该脚本按「购物袋里最便宜的一件」制造未达门槛的场景；若购物袋只有一件高价商品，三项差额断言会自然不适用。本轮在隔离库保留一件 ¥99 与一件 ¥294，最低一件低于券门槛、合计高于中档门槛，三个场景都可复现。此前在高金额购物袋上的 39/42 不作为通过数引用。

## 文案与选择器约定

视觉改造后顾客端统一使用「购物袋」。交易保护逻辑未变，回归脚本已同步：

- 购物袋页面标题断言改为 `h1:has-text("购物袋")`。
- 页头账户区按需展开：匿名时点「账户与订单」，登录后点「展开账户菜单」，再从 `.lm-popover` 进入登录或我的订单。
- 详情页在窄屏有固定购买栏，`立即购买` 按钮同时存在桌面与底栏两份，定位使用 `:visible` 取当前可见的那个。
- 结算页保留 `.lm-summary-submit`、`.lm-sticky-submit`、`.lm-recovery-card`、`.lm-recovery-summary-box`、`.lm-recovery-actions`、`.lm-original-query`、`.lm-addr-option`、`.lm-addr-drift`、`.lm-confirm-box`、`.lm-code-form`、`.lm-checkout-items`、`.lm-remark-details` 作为稳定锚点，视觉分层不依赖这些类名。

## 验收基线

功能提交 `e56c740` 独立复验通过类型检查、生产构建、8 项单元测试、24 项 MySQL 集成测试和 23 项 Chrome 回归。回归重点包括报价过期与变更、同键并发只落一单、丢响应与真实超时后的只读恢复、禁用会话存储、迟到下单响应，以及账户切换后购物袋刷新隔离。

全站视觉改造后复验：类型检查与生产构建通过，8 项单元测试通过，23 项 Chrome 回归全部通过，视觉走查 11 项结构检查通过并输出 30 张截图。首页与确认版基线逐张对照，首屏一致，整页存在累计 4–5px 的亚像素行高漂移。

第二轮精修复验（2026-12-12 晚实测）：类型检查与生产构建通过，**22 项单元测试**通过，**23 项 Chrome 回归全部通过**（隔离 QA 库），视觉走查 11/11 并输出 30 张截图；新增的 `round2-*.mjs` 六组断言脚本共 **223 项断言**（快捷选购 47、商品图 27、详情结构 69、购物袋结算 42、后台指标 38）全部通过，另有断点扫描 **336 个组合**（14 个宽度 × 24 条路由）横向溢出 0、手机固定栏遮挡 0；首页与改前基线**像素差 0**（无位移校正）；目录第一排商品图在 1440×900 从 y=422 上移到 y=314（−108px）。

第三轮精修复验（2026-12-13 实测）：类型检查与生产构建通过，**33 项单元测试**、**24 项 MySQL 集成测试**、**23 项 Chrome 回归**全部通过；`round2-quickshop.mjs` 扩展为 **15 个用例、128 项检查**（分 5 批、按用例汇总）全部通过；详情结构 75/75、商品图 27/27、购物袋结算 42/42；断点 **336 个组合**横向溢出 0、固定栏专项 52 项（44 通过、0 失败、8 不适用）；同环境首页对照 1440/768 像素差 0、390 仅 108 个像素差 ≤2；目录单行标题从 45px/42px 收到 23.3px/21px，第一排图起点 314/269/220 不变。三轮数字分开引用，不要混用。详见[第三轮精修验收](./VISUAL-ACCEPTANCE.md#第三轮精修验收)。

`round2-quickshop.mjs` 的 T7（首页白点回跳）需要干净的演示数据：可在重置后的隔离 QA 库跑，也可在演示环境跑；若 QA 库已被浏览器回归写入大量夹具，先重置种子数据。T1–T15 的最终批次均在重置后的隔离库 `luomu_mall_qa6` 上完成。第二轮把回归里两处「旧记录应显示 `SKU`」的断言同步到新文案（改成 `商品编号`，仍断言规格编号与件数）。

[浏览器回归脚本](./browser-regression.mjs)包含可运行的复现步骤。旧版验收文档、请求记录和截图可通过 `git ls-tree -r e56c740 docs/qa` 在对应历史版本中查阅。

## 第四轮精修脚本与批次

第四轮（商品视觉素材、图库与查看大图、目录混排对齐、数量与规格确认）新增三组脚本，并在既有脚本上加了 `--out`，让本轮结果落到 `docs/qa/artifacts/round4/`：

| 脚本 | 用途 | 典型命令 |
| --- | --- | --- |
| [round4-shots.mjs](./round4-shots.mjs) | 1440×900 / 768×1024 / 390×844 的首页、目录与**三件商品详情**截图，并测量目录每排价格中心差、详情分区位置、图库张数与图旁说明。商品 ID 按 SPU 编码从接口读取，不写死 | `node docs/qa/round4-shots.mjs --out=docs/qa/artifacts/round4/before` |
| [round4-catalog-row.mjs](./round4-catalog-row.mjs) | 用响应拦截构造「两行标题 / 无副标题 / 售罄 / 长价格 / 无评分」的混排第一排，量同一排价格中心差与卡内加号对齐 | `node docs/qa/round4-catalog-row.mjs --out=docs/qa/artifacts/round4/after-row` |
| [round4-purchase.mjs](./round4-purchase.mjs) | R4-01…R4-16：输入值被静默替换、规格与数量确认绕过、旧会话反馈泄漏；用 `page.route` 构造库存变化、请求挂起与登录失效，报告记录请求次数与已脱敏请求体 | `node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/round4/purchase-after` |
| [round4-network.mjs](./round4-network.mjs) | 首页、目录与三件详情的图片请求数量与解码后字节数，验证首页不预载详情页的局部图与场景图 | `node docs/qa/round4-network.mjs --out=docs/qa/artifacts/round4/network` |

注意事项：

- `round4-purchase.mjs` 只在隔离库写入加购；库存调整、请求挂起、登录失效都是浏览器层拦截，报告里写明「拦截构造」。R4-15 / R4-16 会注册临时账号（`qa4*@luomu.qa`），跑完可留在隔离库。
- 既有脚本新增 `--out`：`browser-regression.mjs`、`visual-walk.mjs`、`round2-shots.mjs`、`round2-photos.mjs`、`round2-detail.mjs`、`round2-copy.mjs`、`round2-breakpoints.mjs`（默认值不变，仍是各自原来写入的目录）。
- `round2-detail.mjs` 的「无场景商品」样本改为 `LM-SPU-05 山影陶瓷花器`：原木收纳托盘在第四轮登记了使用场景（玄关），**但素材缺失，页面仍不渲染场景区**，脚本另有一条「缺场景时不渲染占位图」的断言盯着它。
- `round2-photos.mjs` 的台灯 / 白釉杯断言改为「使用该商品的专属素材」；编码不合规则、封面错配、素材加载失败三条负向断言保留，并改成同时打断专属素材与样板拼图，确认会一次回退到真实封面。

第四轮实测（2026-12-13 下午，隔离库 `luomu_mall_qa6` + 演示库 `luomu_mall`）：

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` / `pnpm build` | 通过 |
| `pnpm test:unit` | 49/49 通过 |
| `pnpm test:integration` | 24/24 通过（专用 `luomu_mall_test`） |
| `node docs/qa/browser-regression.mjs` | 23/23 场景通过 |
| `node docs/qa/visual-walk.mjs` | 11/11，30 张截图 |
| `round2-quickshop.mjs` | 15 个用例、128 项检查全部通过（分 3 批） |
| `round2-detail.mjs` | 76/76 通过 |
| `round2-photos.mjs` | 30/30 通过 |
| `round2-copy.mjs` | 42 项：40 通过、2 项不适用（库内有无门槛券，构造不出「未达门槛」） |
| `round2-breakpoints.mjs` | 350 个组合横向溢出 0；固定栏专项 52 项（44 通过、0 失败、8 不适用） |
| `round4-purchase.mjs` | 改前 27 项失败 / 54 项；改后 57/57 通过 |
| `round4-catalog-row.mjs` | 同排价格中心差 23.25px（1440）/ 21px（390）→ 0px / 0px |
| `round4-network.mjs` | 首页 6 张 572.9 kB、目录 7 张 368.3 kB、三件详情 4–5 张 132–257 kB |


## 第五轮精修脚本与实测

第五轮（全站单图/拼图修复、购物袋并发结算校验、快捷选购首次点击命中、商家图库/PhotoViewer 交互与高分辨率局部近摄）保留第三、第四轮历史脚本与基线，把本轮基线、截图与校验报告写入 `docs/qa/artifacts/round5/`：

| 脚本 / 测试 | 第五轮扩展内容 | 实测命令 |
| --- | --- | --- |
| [round5-unit.test.mjs](../../server/test/round5-unit.test.mjs) | 新增 8 项纯函数单测：商家封面/相册优先级去重、标准商品不借用样板、`frameNotice` 角标不重复、第五轮高分辨率 3:2 近摄与缺口诚实记录 | `node --test server/test/round5-unit.test.mjs` |
| [round4-purchase.mjs](./round4-purchase.mjs) | 新增 `R5-01…R5-08`：购物袋桌面/手机非法数量拦截与「定位」、合法改数直点等待 `PATCH`、未勾选不阻塞与重选重校验/移除清错、慢 `PATCH`/500/跨账户迟到、快捷选购四路径（普通、登录回跳、库存变化、非法→合法）鼠标与触控首击命中及双击/拖出 | `node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/round5/purchase-after` |
| [round4-evidence.mjs](./round4-evidence.mjs) | 扩展 18 项图库与视觉断言：全站各表面单图 `100%` / 拼图 `200%` 比例、单图失败 1 次请求切拼图、双失败回退封面、5 种商家上传矩阵、`PhotoViewer` 方向键与焦点/滚动恢复、`390×844` 仅单指大角度横滑、快速切色先发后至 | `node docs/qa/round4-evidence.mjs --out=docs/qa/artifacts/round5/evidence` |
| [round4-shots.mjs](./round4-shots.mjs) | 新增首页与目录卡片 `photoKind` / `imgRatio` 实测采集，对照 `round5/before/` 与 `round5/after/` | `node docs/qa/round4-shots.mjs --out=docs/qa/artifacts/round5/after --tag=round5-after` |
| [round4-catalog-row.mjs](./round4-catalog-row.mjs) | 补充 `320×680` 超窄双列混排对齐检查（`1440×900` / `390×844` / `320×680`） | `node docs/qa/round4-catalog-row.mjs --out=docs/qa/artifacts/round5/after-row` |
| [round2-copy.mjs](./round2-copy.mjs) | 库内存在 `0` 门槛测试券时自动加挂明确标注「仅保留门槛券」的路由夹具探针，不再把未达门槛校验标成不适用 | `node docs/qa/round2-copy.mjs --out=docs/qa/artifacts/round5/after-copy` |
| [round2-breakpoints.mjs](./round2-breakpoints.mjs) | 在 `320px` 与 `390px` 下追加购物袋数量错误条（`.bag-bar-note.is-error`）显示时的固定栏遮挡与横向溢出验证 | `node docs/qa/round2-breakpoints.mjs --out=docs/qa/artifacts/round5/breakpoints` |

第五轮实测汇总（隔离库 `luomu_mall_qa6` + 演示库 `luomu_mall` + 专用测试库 `luomu_mall_test`）：

| 检查 | 结果 |
| --- | --- |
| `tsc --noEmit`（前后端） / `vite build` | 通过，构建产物正常输出到 `client/dist` |
| `pnpm --filter server test:unit` | **57/57** 通过（含 `unit` + `round2` + `round4` + `round5`） |
| `pnpm --filter server test:integration` | **24/24** 通过（专用 `luomu_mall_test`） |
| `git diff --check` | 无空白与冲突标记错误（仅 Git CRLF 提示） |
| `node docs/qa/round4-purchase.mjs` | **118/118** 通过（`R4-01…R4-16` + `R5-01…R5-08`） |
| `node docs/qa/round4-evidence.mjs` | **18/18** 通过，截图 9 张（含全站单图/拼图比例 `bad=[]`） |
| `node docs/qa/round4-catalog-row.mjs` | `1440` / `390` / `320` 同排价格中心最大差均 **0px**，加号对齐 **0px** |
| `node docs/qa/round4-network.mjs` | 首页 6 张 `572.9 kB`、目录 7 张 `368.3 kB`、台灯 5 张 `168.7 kB`、白釉杯 5 张 `257.2 kB`、托盘 4 张 `186.5 kB` |
| `node docs/qa/round2-copy.mjs` | **42/42** 全部通过（含「仅保留门槛券」夹具实测「还差 ¥110.00 / 满 ¥199.00 可用」） |
| `node docs/qa/round2-breakpoints.mjs` | **350/350** 组合横向溢出 **0**、遮挡 **0**；固定栏专项 **54** 项（通过 **46**、失败 **0**、跳过 **8**，含 `320/390` 异常提示条） |
| `node docs/qa/browser-regression.mjs` | **23/23** 场景通过 |
| `node docs/qa/round2-quickshop.mjs` | **15/15** 用例、**128** 项检查全部通过（`T7` 跑在洁净演示库 `:5173`，`T1–T6`/`T8–T15` 跑在 `:5186` 并在 `T15` 前清理购物袋） |
| `node docs/qa/round2-detail.mjs` / `round2-photos.mjs` | **76/76** 通过 / **30/30** 通过 |
| `node docs/qa/visual-walk.mjs` | **11/11** 通过，30 张截图 |
| 首页像素对照（`compare_round5.py`） | 与第五轮前基线相比，仅货架区误裁图复原（1440/768/390 差异 `3.812% / 9.084% / 3.918%`）；对照第三轮干净基线（`round4/before`），差异仅 **`0.466% / 0.648% / 0.301%`** |

## 第六轮购买回归与商品图

先按上文启动隔离库 QA6 服务。完整购买回归会重建测试买家的购物袋，不能指向开发库。只运行 R6 时，浏览器拦截会话、购物袋和写请求，商品目录与库存从本地 API 读取。每个内核的报告写入独立目录。

```powershell
$env:QA_WEB = "http://127.0.0.1:5186"
$env:QA_API = "http://127.0.0.1:3106"
$env:QA_DB = "luomu_mall_qa6"
node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/round6/full-final
foreach ($engine in @("chromium", "firefox", "webkit")) {
  node docs/qa/round4-purchase.mjs --only=R6-01,R6-02,R6-03,R6-04 --engine=$engine --out=docs/qa/artifacts/round6/$engine
}
```

默认 Chromium 使用本机 Chrome。Firefox 和 WebKit 需要与本机 Playwright 版本匹配的测试浏览器。如果装在工作区上层的 `.visual-qa`，先在仓库中执行 `$env:PLAYWRIGHT_BROWSERS_PATH = (Resolve-Path ../.visual-qa).Path`。Firefox 使用窄视口和触控事件，未启用其不支持的移动设备模拟。

- R4-06 先准备库存足够的白釉杯 1 件。前例的加购可能使购物袋首行已经是 2 件，重复输入相同值不会发请求。用例验证非法值不写入、有效修改仅保存一次。
- R6-01 注入数量回退、变价、换规格、增加和取消勾选。必须保留在购物袋，并提供重新确认提示。
- R6-02 在 390×844 视口连续 10 次验证首击，每次只允许一次数量保存与一次导航。
- R6-03 验证已加购后再次编辑清除成功提示，直到再次点击才新增商品。
- R6-04 验证未改数时重新取购物袋、变价后明确确认，以及点击结算时等待已在进行的保存。

商品图、详情页和图库证据使用演示环境，保证首屏商品及后台样板条目固定。QA6 还包含回归造出的额外商品，不能拿它的首屏样板数量做对照。

```powershell
$env:QA_WEB = "http://127.0.0.1:5173"
node docs/qa/round2-photos.mjs --out=docs/qa/artifacts/round6/demo/photos
node docs/qa/round2-detail.mjs --out=docs/qa/artifacts/round6/demo/detail
node docs/qa/round4-evidence.mjs --out=docs/qa/artifacts/round6/demo/evidence
node docs/qa/round4-network.mjs --out=docs/qa/artifacts/round6/demo/network
```

## 五项修复复验（2026-12-30）

在隔离库 `luomu_mall_test`（集成测试）和 `luomu_mall_qa6`（浏览器回归，API `:3106` + 前端 `:5186`，`MAIL_MODE=mock`）上完成：

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` / `pnpm build` | 通过 |
| `pnpm test:unit` | 60/60 通过 |
| `pnpm test:integration` | 28/28 通过（含独立限流文件 `server/test/auth-rate-limit.integration.test.mjs`） |
| `node docs/qa/browser-regression.mjs --out=docs/qa/artifacts/five-fixes/browser` | 29/29 场景通过（保留 23 项原场景 + 6 项标签页/分类后台场景） |
| `node docs/qa/round4-purchase.mjs --out=docs/qa/artifacts/five-fixes/purchase` | 174/174 项通过（保留 138 项 + 36 项手机/桌面价格筛选断言） |
| `git diff --check` | 通过（仅 Git CRLF 提示） |
| 空库初始化 / 旧库升级 / 回退演练 | 见 `docs/qa/artifacts/five-fixes/db-*.log` 与 `docs/five-fixes-delivery.md` |

新增分类快照迁移入口：`pnpm db:migrate:category-snapshots`（执行 `database/migrations/2026-12-30_order_item_category_snapshots.sql`，只补缺失快照并可重复执行）。

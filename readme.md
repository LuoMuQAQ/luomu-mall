# 落木 · LUOMU

「落木」是一个生活方式百货购物网站课程项目，使用 React、Express 和 MySQL。本项目以 MIT 许可证开源，见 [LICENSE](./LICENSE)。
自托管的 Manrope 可变字体采用 [SIL Open Font License 1.1](./client/public/fonts/OFL.txt)。

胡喆 · 202430452451 · 网络工程

## 项目状态

- **已完成 M1、M2、M3 与 M4 主体功能及双端白色视觉重塑**。顾客前台（首页、目录搜索筛选、多规格 SKU 详情与评价、收藏、购物车、结算与优惠券/会员折扣试算、30 分钟倒计时与模拟收银台、订单详情与邮件预览、晒图评价、个人中心与注册登录）及现代化白色 SaaS 管理后台均已通过类型检查、构建、4 项单元测试、15 项 MySQL 集成测试与真实浏览器全链路功能验收。
- **双端前端整包重建与独立终审验收通过（2026-12-11）**：保留后端 `server/`、`database/` 与 16 张本地 `480×480` 商品占位图不变，清空并从零重建 `client/src/` 全部前台与管理后台页面及设计系统文档（[`client/DESIGN.md`](./client/DESIGN.md)）：
  - **顾客前台（「全宽搜索直达 · 即时品类货架」）**：重构为极简纯白百货布局，首屏由顶部服务栏、吸顶居中全宽搜索胶囊（配热搜词与移动端内联搜索栏）、5 栏实数品类导购条、今日热销一键加购与虚线优惠券条，以及 1:1 完整无裁切暖石底（`#f4f3ef`）无边框 4 列货架组成；全部 16 件商品分「全部在售精选」与「更多日常器物」展示且零重复；详情页统一「加入购物袋」话术并补充配送/会员/评价保障行。
  - **管理后台（现代白色 SaaS 工作台）**：彻底重建纯白左侧导览栏（`#ffffff`）、浅灰工作画布（`#f7f7f8`）、6 栏细线 KPI 指标条、灰度 Recharts 成交趋势与品类环形图、带高亮态的时间范围按钮（`近 7 天`/`近 30 天`）、热销前 10 与低库存预警列表，并完整保留全部 9 个业务模块及 `<dialog>` 侧滑抽屉编辑能力。
  - **字体与验证**：切换自托管 `Manrope` 可变字体（含完整 OFL 协议）驱动拉丁字符与等宽表格数字；首屏露出验证（`1440×900` 70% / `390×844` 51%）、独立终审复测（`disposition: ship`）、前后端 `typecheck`、生产构建（`vite build`）、4 项单元测试与 11 项 MySQL 集成测试全部通过。
- **第二轮验收整改已完成并验证（2026-12-11）**：以一致的页面标题、当前选择、显示金额和写入对象为核心，修复三项 P1 与四项 P2 验收缺口：
  - **P1 身份与数据一致性**：`useResource` 默认严格匹配当前路径（列表页显式开启 `keepPreviousData`），后台订单/商品/顾客抽屉与前台详情切换或重开时隔离旧数据、按当前记录身份启用写操作并按商品身份重置编辑表单；结算保存新地址后保持显式选中且等待地址刷新与试算均完成再开放提交，手机底栏与桌面汇总统一显示等待/缺地址/失败重试，展开明细后键盘 Tab 可自然到达恢复按钮且实付更新带 `aria-live` 播报；「立即购买」改为独立的 `skuId + quantity` 试算与下单语义，全流程保留原购物袋数量与勾选状态。
  - **P2 体验与精度补齐**：目录内筛选/排序保留阅读位置，加载中显示「正在更新…」、失败保留旧网格时标注「当前显示上次结果」并隐藏旧总数与分页；首页改用目录摘要 `quickBuySku` 判断热销快捷加购（打开首页零 `PRODUCT_DETAIL` 日志增长），「选购书桌好物」进入 `/products?topic=desk` 可浏览主题范围并区分加载/失败/空状态/部分下架，可购起价与价格筛选统一按有货规格计算；商品卡口碑行在 `320px`/`390px` 下自动换行并保留价格基线；结算优惠券卡片同时显示券名、门槛、最高减免上限、本单实减金额与精确到分钟的到期时间；后台修复 `.adm-kpi strong` 层叠覆盖使 `1440px`/`1024px`/`390px` 主次指标清晰分层，「处理低库存」直达 `/admin/products?lowStock=1` 筛选视图，零待办呈现正常状态并逐 SKU 展示各自预警阈值。
  - **验证**：`pnpm typecheck`、`pnpm build`、`pnpm test:unit`（4 项）、`pnpm test:integration`（15 项，含针对 P1/P2 的隔离写库回归）及独立测试库无头 Chrome 慢网/乱序/失败重试与 `1440×900`/`1024×768`/`390×844`/`320×800` 浏览器全链路复验全部通过。
- **下一阶段**：推进 **M5 上线部署与真实 SMTP 联调**。

## 本地启动

需要 Node.js 24+、pnpm 11.8.0 和 MySQL 8.0。由数据库管理员创建开发库与测试库，并给专用账号分配两库权限。以下 SQL 适用于通过本机 TCP 连接的开发环境，执行前替换示例口令。

```sql
CREATE DATABASE IF NOT EXISTS luomu_mall CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE IF NOT EXISTS luomu_mall_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'luomu_app'@'127.0.0.1' IDENTIFIED BY '<替换为自选密码>';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON luomu_mall.* TO 'luomu_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON luomu_mall_test.* TO 'luomu_app'@'127.0.0.1';
```

在仓库根目录将 `.env.example` 复制为 `.env`，填写 `DB_PASSWORD` 等本地配置。对本机使用 `caching_sha2_password` 的 MySQL 实例，将 `DB_SERVER_PUBLIC_KEY` 指向可信的服务端 RSA 公钥文件（默认位于 MySQL 数据目录的 `public_key.pem`）。配置路径可以是绝对路径，也可以相对于仓库根目录。

```powershell
pnpm install --frozen-lockfile
pnpm db:init
pnpm db:init --test
pnpm dev
```

打开 `http://127.0.0.1:5173/` 进入顾客商城前台，打开 `http://127.0.0.1:5173/admin` 进入管理后台。开发后端默认监听 3000，Vite 将 `/api` 和 `/uploads` 代理到后端。

## 顾客前台

前台覆盖完整购物与会员链路，本地开发登录页提供演示顾客一键填入（`buyer@luomu.demo` / `LuoMu@Buyer2026`，设置 `VITE_ENABLE_DEMO_QUICKFILL=false` 可隐藏）：

- 首页以「让书桌更利落」真实主题导购开场（「选购书桌好物」进入 `/products?topic=desk` 可浏览主题范围，分类入口与在售货架紧随其后），顶栏搜索聚焦时显示「推荐搜索」，「在售商品」支持即时排序且切换时保留货架，「热销与优惠」呈现累计销量第一的热销单品（依据列表摘要 `quickBuySku` 判断唯一有货规格直接加购，首页打开不计详情浏览，多规格进入详情选款）与带上限及分钟精度的优惠券。商品列表支持一二级分类、专题、价格区间（按可购有货规格起价筛选）、关键词搜索、排序与分页，目录内更新保留阅读位置并对失败回退显示「当前显示上次结果」。
- 商品详情支持多图切换、多规格 SKU 实时联动价格与库存（售罄禁用）、收藏切换、加入购物车、单品「立即购买」直达结算、规格参数及星级分布/晒图评价。
- 购物车与结算支持单选/全选、失效或库存不足提示、地址簿内联新增、优惠券点选或手输试算、青铜/白银/黄金会员折扣重算及备注提交。
- 订单页支持 6 状态筛选与搜索、30 分钟实时支付倒计时、模拟收银台付款与取消回滚、物流查看与确认收货、沙箱 `iframe` 邮件回执预览及完成后带图评价上传；个人中心提供资料改密、会员升级进度条、地址簿、收藏夹与我的评价。

## 管理后台

打开 `http://127.0.0.1:5173/admin`，用管理员或员工账号登录。本地开发页提供演示管理员账号填充，设置 `VITE_ENABLE_DEMO_QUICKFILL=false` 可隐藏入口。

- 目录支持商品和 SKU 联合编辑、主图与多图拖拽上传、即时库存调整、上下架以及保护订单快照的软删除。分类最多两级，关联过订单的优惠券移除时会停用。
- 订单支持筛选、查看时间线、发货、取消待付款订单和导出。管理端还提供顾客启停及行为时间线、搜索热词、评价回复与可见性管理、邮件预览与重发。
- 经营概览以清晰主次层级呈现成交总额/已支付订单与次级指标，首屏低库存预警按各 SKU 阈值统计并直达 `/admin/products?lowStock=1` 筛选处理（零待办显示正常状态）；成交趋势可切换成交额/订单量口径，品类贡献为降序横条（占比与成交额），销售排行等表格数值列右对齐；订单/商品/顾客抽屉严格绑定当前记录身份。日报按北京时间统计付款日期。商品收入按订单明细分摊实付金额，品类按当前一级分类归集。转化率按已支付订单数除以商品详情浏览次数计算。
- CSV 支持经营报表、订单和两类行为日志，包含 UTF-8 BOM。订单与日志导出时间字段使用 UTC。

`pnpm db:init` 创建 16 张表并导入本地演示数据。重复执行会保留已初始化的数据。`--test` 使用独立的测试库，`--schema-only` 只建表。设置 `NODE_ENV=production` 时也只建表。

## 源码目录

| 路径 | 内容 |
| --- | --- |
| `client/` | React 前端、Vite 配置和 16 张本地商品占位图 |
| `server/` | Express API、数据库连接和初始化命令 |
| `database/` | MySQL 表结构及演示数据 |

运行 `pnpm typecheck` 检查类型，运行 `pnpm build` 构建应用。在 PowerShell 中设置 `$env:NODE_ENV = "production"` 并运行 `pnpm start`，Express 将从同一个端口提供前端和 API。

## M2 接口与验证

| 路径前缀 | 用法 |
| --- | --- |
| `/api/auth` | 注册、登录、注销、当前用户、编辑资料。登录后浏览器通过 `lm_session` 保持会话。 |
| `/api/catalog` | 商品列表支持 `page`、`pageSize`、`keyword`、`categoryId`、`minPriceCents`、`maxPriceCents` 和 `sort`。详情返回可售规格，公开评价返回评分分布。 |
| `/api/addresses`、`/api/cart` | 管理收货地址、默认地址和购物车。加购使用 `skuId`、`quantity`，购物车详情返回库存可用状态及勾选状态。 |
| `/api/orders` | 试算与下单支持购物车条目 `cartItemIds` 或立即购买 `skuId` + `quantity`（二选一隔离边界），接收 `addressId` 和可选的 `couponCode`、`buyerRemark`。金额由后端用整数分计算，先减优惠券，再减会员折扣。下单返回 `expiresAt` 供前端倒计时。 |
| `/api/favorites`、`/api/reviews` | 收藏按商品 ID 操作。评价按已完成订单的明细提交。上传使用 `POST /api/reviews/upload` 的 multipart `image` 字段，单张 JPEG、PNG 或 WebP 上限 5 MB。提交评价时可通过 `images` 传入最多 5 个返回的图片地址。 |
| `/api/admin` | 管理账号可查询订单、发货、取消和手动扫超时单，也可隐藏或回复评价，查看邮件及重试失败的 SMTP 投递。 |

开发默认使用 `MAIL_MODE=mock`，付款、发货和收货邮件可预览。启用真实投递时设置 `MAIL_MODE=smtp` 并填入 `SMTP_*`。反向代理环境根据实际部署设置 `TRUST_PROXY_HOPS` 和 `APP_ORIGIN`。

```powershell
pnpm test:unit
pnpm test:integration
```

集成测试使用 `DB_TEST_NAME` 对应的 MySQL 库，启动临时 API 服务并清理本次测试创建的数据与图片。

## 版本管理

- 主仓库 `origin`：[GitHub（公开）](https://github.com/LuoMuQAQ/luomu-mall)
- 镜像 `gitee`：[Gitee（公开）](https://gitee.com/luomuqwq/luomu-mall)
- 每完成一项改动（含文档），验证后提交 Git，并将同一提交推送到两个远程仓库。推送失败时记录失败的平台和原因，解决后补推。
- 原始课件、报告模板和含真实密钥的配置不提交。

在本仓库内同步 `main`：

```bash
git push origin main
git push gitee main
```

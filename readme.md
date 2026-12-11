# 落木 · LUOMU

「落木」是一个生活方式百货购物网站课程项目，使用 React、Express 和 MySQL。本项目以 MIT 许可证开源，见 [LICENSE](./LICENSE)。
自托管的 DM Sans 字体采用 [SIL Open Font License 1.1](./client/public/fonts/OFL.txt)。

胡喆 · 202430452451 · 网络工程

## 项目状态

- **已完成 M1、M2、M3 与 M4 主体功能及双端白色视觉重塑**。顾客前台（首页、目录搜索筛选、多规格 SKU 详情与评价、收藏、购物车、结算与优惠券/会员折扣试算、30 分钟倒计时与模拟收银台、订单详情与邮件预览、晒图评价、个人中心与注册登录）及现代化白色 SaaS 管理后台均已通过类型检查、构建、4 项单元测试、11 项 MySQL 集成测试与真实浏览器全链路功能验收。
- **M3 视觉终审整改（P1/P2）已完成并复验通过（2026-12-11）**：`1024px` 视口顶栏保留「我的订单」且账户菜单补入口；购物车与结算页主标题外边距恢复（`24px`）；商品卡标题、顶栏登录/注册、面包屑与页脚链接收敛为悬停下划线；移除商品卡与主推卡标题上方小标签（品牌·分类移至标题下方）、桌面端隐藏与顶栏重复的品类条（移动端改为可横滑胶囊条）、收紧首页首屏构图使 `1440×900` 首屏露出第一行商品价格、副标题不再孤字折行；结算优惠券卡改为白底分层（仅面额红色、选中态粉底红框+内嵌环）、评价晒图改为自定义虚线上传区（支持点击与拖放、键盘可达）；管理端 Recharts Tooltip 定制样式、品类环形图改中性灰阶配色；品牌英文统一为 `LUOMU`；首页图片改 `eager` 加载；自托管 DM Sans 可变字体（拉丁子集）用于字标、价格与经营指标数字。复验：类型检查与构建通过、4 项单元测试与 11 项 MySQL 集成测试通过、`impeccable detect` 零告警，`ego-browser` 在 `1440×900`、`1024×768`、`390×844` 三种视口及登录/加购/结算选券/晒图上传/后台图表全链路实测零未捕获异常。
- **M3 独立复验补修**。`901–1000px` 的顶栏通过分类菜单收纳品类，并保留搜索、购物袋、订单与账户入口。移动菜单只显示一个「我的订单」。已在 `320–1440px` 的 12 个视口宽度验证登录态顶栏无横向溢出，生产构建随字体分发完整 OFL 正文。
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

- 首页提供主推商品橱窗、可用优惠券一键复制、热销精选与高分好评画廊；商品列表支持一二级分类、价格区间、关键词搜索、6 维排序与分页。
- 商品详情支持多图切换、多规格 SKU 实时联动价格与库存（售罄禁用）、收藏切换、加入购物车、单品「立即购买」直达结算、规格参数及星级分布/晒图评价。
- 购物车与结算支持单选/全选、失效或库存不足提示、地址簿内联新增、优惠券点选或手输试算、青铜/白银/黄金会员折扣重算及备注提交。
- 订单页支持 6 状态筛选与搜索、30 分钟实时支付倒计时、模拟收银台付款与取消回滚、物流查看与确认收货、沙箱 `iframe` 邮件回执预览及完成后带图评价上传；个人中心提供资料改密、会员升级进度条、地址簿、收藏夹与我的评价。

## 管理后台

打开 `http://127.0.0.1:5173/admin`，用管理员或员工账号登录。本地开发页提供演示管理员账号填充，设置 `VITE_ENABLE_DEMO_QUICKFILL=false` 可隐藏入口。

- 目录支持商品和 SKU 联合编辑、主图与多图拖拽上传、即时库存调整、上下架以及保护订单快照的软删除。分类最多两级，关联过订单的优惠券移除时会停用。
- 订单支持筛选、查看时间线、发货、取消待付款订单和导出。管理端还提供顾客启停及行为时间线、搜索热词、评价回复与可见性管理、邮件预览与重发。
- 经营概览提供六项指标、成交趋势、热销商品前 10、品类贡献与低库存预警。日报按北京时间统计付款日期。商品收入按订单明细分摊实付金额，品类按当前一级分类归集。转化率按已支付订单数除以商品详情浏览次数计算。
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
| `/api/orders` | 试算与下单接收 `cartItemIds`、`addressId` 和可选的 `couponCode`、`buyerRemark`。金额由后端用整数分计算，先减优惠券，再减会员折扣。下单返回 `expiresAt` 供前端倒计时。 |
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

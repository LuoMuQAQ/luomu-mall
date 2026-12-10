# 落木 · LuoMu

「落木」是一个生活方式百货购物网站课程项目，使用 React、Express 和 MySQL。

胡喆 · 202430452451 · 网络工程

## 项目状态

- **已完成 M1、M2、M4**。前后端骨架和数据库、顾客 API、管理后台及报表已通过本地验证。
- **下一阶段是 M3 顾客前台**。根据前台设计稿完成商品浏览、结算和订单页面。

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

打开 `http://127.0.0.1:5173/`，页面会显示健康检查结果。开发后端默认监听 3000，Vite 将 `/api` 和 `/uploads` 代理到后端。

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
- 镜像 `gitee`：[Gitee（私有）](https://gitee.com/luomuqwq/luomu-mall)
- 每完成一项改动（含文档），验证后提交 Git，并将同一提交推送到两个远程仓库。推送失败时记录失败的平台和原因，解决后补推。
- 原始课件、报告模板和含真实密钥的配置不提交。

在本仓库内同步 `main`：

```bash
git push origin main
git push gitee main
```

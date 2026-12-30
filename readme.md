# 落木 · LUOMU

「落木」是一个基于 React、Express 和 MySQL 的生活方式百货商城课程项目。

胡喆 · 202430452451 · 网络工程

- **顾客端**支持商品搜索筛选、规格选择、购物袋与立即购买、优惠与会员试算、模拟付款、物流跟踪和晒图评价。
- **管理端**支持商品与库存、分类与优惠券、订单发货、顾客与评价、邮件发送记录与失败重发、经营报表和 CSV 导出。

商城和后台支持同一浏览器分别登录。付款与验收物流均采用课程模拟流程；前后台已移除站内邮件正文预览，保留邮件发送记录、投递状态查询及后台失败重发功能。本机开发与隔离测试默认使用 `MAIL_MODE=mock`（仅本地模拟落库，不外发），线上主站与备用站均已启用真实 SMTP 投递。

## 在线部署与封版版本

主站和备用站均部署了应用版本 `b257e49`。GitHub 与 Gitee 的 `main` 分支同步维护，单独更新文档不改变线上应用版本。

- **主站（S3，HTTPS）**：[https://mall.luomuqaq.com](https://mall.luomuqaq.com)（管理后台：[https://mall.luomuqaq.com/admin](https://mall.luomuqaq.com/admin)）
- **备用站（S1，HTTP 备用入口）**：[http://42.194.229.185:8787](http://42.194.229.185:8787)（管理后台：[http://42.194.229.185:8787/admin](http://42.194.229.185:8787/admin)）

两站各自独立运行应用容器与 MySQL 数据库，账号、订单、库存、优惠券核销与上传文件均不互通；教师评审请使用主站入口及实验报告中提供的专用测试账号。

## 本地启动

需要 Node.js 24+、pnpm 11.8.0 和 MySQL 8.0。先由数据库管理员创建开发库和测试库，并为项目配置专用账户。执行前替换示例密码。

```sql
CREATE DATABASE IF NOT EXISTS luomu_mall CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE DATABASE IF NOT EXISTS luomu_mall_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'luomu_app'@'127.0.0.1' IDENTIFIED BY '<替换为自选密码>';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON luomu_mall.* TO 'luomu_app'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON luomu_mall_test.* TO 'luomu_app'@'127.0.0.1';
```

首次启动时复制 [环境变量模板](.env.example) 为 `.env`，填写 `DB_PASSWORD` 等连接配置。使用 `caching_sha2_password` 时，可用 `DB_SERVER_PUBLIC_KEY` 指向可信的 MySQL RSA 公钥，例如数据目录下的 `public_key.pem`。

```powershell
pnpm install --frozen-lockfile
pnpm db:init
pnpm dev
```

打开 [顾客商城](http://127.0.0.1:5173/) 或 [管理后台](http://127.0.0.1:5173/admin)。开发登录页可一键填入演示账户。设定 `VITE_ENABLE_DEMO_QUICKFILL=false` 可隐藏该入口。Vite 默认代理 `/api` 和 `/uploads` 到 `127.0.0.1:3000`。

## 商城和后台登录

顾客使用商城的 `/api/auth`，管理员和员工使用后台的 `/api/admin/auth`。两个入口均提供 `POST /login`、`GET /me` 和 `POST /logout`。服务端按入口核对角色，登录或退出只影响当前入口。顾客注册和资料修改仍使用商城接口。

商城沿用 `lm_session`，后台使用路径为 `/api/admin` 的 `lm_admin_session`。从旧版升级后，已登录的顾客可继续使用原会话。后台需刷新页面并重新登录一次。

## 结算与订单恢复

- `POST /api/orders/preview` 按购物袋条目 `cartItemIds` 或立即购买的 `skuId + quantity` 试算，返回 `quoteToken` 和 `quoteExpiresAt`。签名报价绑定当前规格、件数、地址、优惠及实付。报价变化或过期时，页面重新试算并要求核对。
- `POST /api/orders` 使用 `submissionKey` 去重。首次创建返回 `201`，同一账户以同一标识重发相同内容返回 `200` 和原单，内容变化返回 `409 SUBMISSION_CONFLICT`。前端同时发送 `quoteToken`，旧客户端省略这两个参数时保持原有行为。立即购买保留购物袋内容。
- `GET /api/orders/submissions/:submissionKey` 按当前账户只读查单，查不到返回 `{ found: false }`。断网、超时或重新登录后，可从原结算链接查询。查询未找到订单时，继续购买需要重新试算，再由顾客确认提交。

## 构建、升级与部署

```powershell
pnpm build
$env:NODE_ENV = "production"
pnpm db:init --schema-only
pnpm start
```

生产模式由 Express 同源提供页面、API 和上传文件。建议通过 [健康检查](http://127.0.0.1:3000/api/health) 核对服务是否启动。

- `pnpm db:init` 可重复执行，保留已初始化的数据，开发模式可导入演示数据。已有库可执行 [订单提交表迁移](database/migrations/2026-12-11_order_submissions.sql)，历史订单无需回填。回滚应用时保留 `lm_order_submissions` 及去重记录。
- 已有库升级历史品类归属：可执行 [分类快照迁移](database/migrations/2026-12-30_order_item_category_snapshots.sql)，或先 `pnpm db:init --schema-only` 再运行 `pnpm db:migrate:category-snapshots` 补录缺失的已付款订单明细（可重复执行，会输出补录与未归类数量）。回退应用时保留 `lm_order_item_category_snapshots` 与已写入快照，记录回退期间新付款明细，重新升级后再运行迁移补齐；详见 [五项修复交付与迁移回退说明](docs/five-fixes-delivery.md)。
- 生产环境设置稳定的 `CHECKOUT_QUOTE_SECRET`。报价有效期由 `CHECKOUT_QUOTE_TTL_SECONDS` 控制，默认 600 秒。部署后遇到旧报价失效时，顾客可重新试算。
- 本地开发与隔离测试默认使用 `MAIL_MODE=mock` 进行本地模拟记录（状态记为 `MOCKED`，不对外发信）。真实投递需设置 `MAIL_MODE=smtp` 和 `SMTP_*`（线上主站与备用站均已启用真实 SMTP 投递，付款、发货、确认收货三类通知在事务提交后投递，失败可在后台重发）。有反向代理时按部署配置 `APP_ORIGIN` 与 `TRUST_PROXY_HOPS`。

## 开发与验证

| 入口 | 内容 |
| --- | --- |
| [client](client/) | React 商城和管理后台 |
| [server](server/) | Express API 和交易服务 |
| [database](database/) | 表结构、迁移与演示数据 |
| [产品说明](client/PRODUCT.md) · [设计规范](client/DESIGN.md) | 用户任务和双端 UI 约定 |
| [测试与验收](docs/qa/README.md) | 自动化命令、隔离库和 Chrome 回归 |

开发库与测试库分别通过 `DB_NAME` 和 `DB_TEST_NAME` 配置。集成测试使用测试库和临时 API 服务。

每次改动验证后提交 Git，并将同一提交同步到 [GitHub](https://github.com/LuoMuQAQ/luomu-mall) 和 [Gitee](https://gitee.com/luomuqwq/luomu-mall)。课件、报告模板、真实凭据和运行时上传资料保存在本地。

项目代码使用 [MIT](LICENSE) 许可证。Manrope 字体使用 [SIL OFL 1.1](client/public/fonts/OFL.txt)。

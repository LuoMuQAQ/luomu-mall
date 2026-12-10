# 落木 · LuoMu

「落木」是一个生活方式百货购物网站课程项目，使用 React、Express 和 MySQL。

胡喆 · 202430452451 · 网络工程

## 项目状态

- **已完成 M1**。前后端骨架可本地启动，开发库和测试库均已验证建表及演示数据初始化。
- **下一步是 M2**。实现会话认证、商品查询、购物车、订单事务、超时关单、收藏评价和订单邮件。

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

`pnpm db:init` 创建 16 张表并导入本地演示数据。重复执行会保留已初始化的数据。`--test` 使用独立的测试库，`--schema-only` 只建表。设置 `NODE_ENV=production` 时也只建表。

## 源码目录

| 路径 | 内容 |
| --- | --- |
| `client/` | React 前端、Vite 配置和 16 张本地商品占位图 |
| `server/` | Express API、数据库连接和初始化命令 |
| `database/` | MySQL 表结构及演示数据 |

运行 `pnpm typecheck` 检查类型，运行 `pnpm build` 构建应用。在 PowerShell 中设置 `$env:NODE_ENV = "production"` 并运行 `pnpm start`，Express 将从同一个端口提供前端和 API。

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

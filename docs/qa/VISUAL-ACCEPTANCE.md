# 全站视觉改造 · 验收记录

商城与管理后台的视觉改造已完成并复验。本文件记录覆盖范围、实测结果、截图位置与未完成项。
设计规则见 [client/DESIGN.md](../../client/DESIGN.md)，启动与部署见 [readme.md](../../readme.md)。

- 改造基线：首页 `/`「给书桌留点白」为已确认的视觉方向，其余页面按同一套令牌、字号、色温与控件细节推广。
- 未改动：交易规则、权限、金额计算、接口契约、URL 参数、路由与懒加载策略。
- 未执行：`git commit`、推送、部署、真实 SMTP 投递。

## 一、验证命令与结果

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（client、server 均无输出） |
| `pnpm build` | 通过（client 生产构建，CSS 149 kB / gzip 25 kB；后台 79 kB / gzip 12 kB） |
| `pnpm test:unit` | 8/8 通过 |
| `node docs/qa/browser-regression.mjs` | 23/23 通过（隔离 QA 库 `luomu_mall_qa6`） |
| `node docs/qa/visual-walk.mjs` | 11 项结构检查通过，输出 30 张截图 |
| `git diff --check` | 无空白错误 |
| 横向溢出扫描 | 匿名 110/110、登录顾客 88/88、管理员 99/99（11 个宽度 × 全部路由） |
| 首页像素对照 | 首屏一致；整页 1440×2306 对基线 1440×2311，差异像素 0.42%，全部为 1–6px 内边距级漂移 |

`pnpm test:integration` 未运行：它需要先用 DBA 账号初始化测试库，本次改动只涉及前端，交易服务未改动。

## 二、断点实测

每个路由都在 320 / 375 / 390 / 680 / 681 / 768 / 920 / 921 / 1024 / 1280 / 1440 / 1920 下检查了横向溢出与折行，结果全部通过。

| 视口 | 实测表现 |
| --- | --- |
| ≥1281 | 商城单行完整导航、目录四列、详情 56∶44；交易双列；账户窄侧栏；后台常驻侧栏 |
| 1081–1280 | 分类保留、间距收紧；登录态页头自动压缩导航字号与账户胶囊，搜索框与分类同时完整可见 |
| 921–1080 | 分类收进菜单，搜索框保留，账户胶囊与收藏/购物袋并存 |
| 681–920 | 首页横幅 + 双列精选；目录两到三列；交易与账户单列；后台收起侧栏改抽屉导航 |
| 320–680 | 5vw 边距、首页独立竖幅、双列商品、详情单列 + 底部购买栏；后台表格切成带字段名的条目 |

## 三、覆盖表

截图目录：[`docs/qa/artifacts/visual/`](./artifacts/visual/)。以下「已测」指在浏览器实测并看过截图。

### 顾客端

| 路由 | 主要变化 | 桌面 | 手机 | 已测状态 | 截图 |
| --- | --- | --- | --- | --- | --- |
| `/` | 保持样板；令牌与页头改由共享层提供；商品图统一走 `ProductPhoto` | 与基线一致 | 与基线一致 | 三场景切换、白点选购、排序换组、收藏、复制优惠码、加购与登录回跳 | `home-full-1440.png`、`home-full-768.png`、`home-full-390.png`、`home-diff-1440.png` |
| `/products` | 面包屑 → 标题与结果数 → 细线筛选 → 四列商品；骨架、保留旧结果、失败、无结果分开 | 四列 | 两列 + 筛选抽屉 | 加载、失败重试、stale、空结果、价格校验、分页、前进后退 | `products-1440.png`、`products-fold-1440.png`、`products-390.png` |
| `/products?topic=desk` | 仅专题使用节制裁片 | 横幅 + 四列 | 竖版裁片 | 专题计数与退出入口 | `products-topic-1440.png` |
| `/products/:id` | 左图右文 56∶44；去掉灰底价格卡；主按钮「立即购买」 | 两栏 | 先图后价 + 底部购买栏 | 规格切换、售罄禁用、数量上限、合计同步、登录回跳恢复选择 | `detail-1440.png`、`detail-390.png`、`detail-full-390.png`、`detail-login-restored-1440.png` |
| 快捷选购弹窗 | 图文摘要 + 规格 + 数量 + 合计 + 加购 | 560px 弹窗 | 全宽弹窗 | 打开、切规格、关闭、登录回跳 | `quickshop-1440.png` |
| `/cart` | 左商品行右费用汇总；手机分层 + 底部栏 | 两列 | 单列 + 固定栏 | 空袋、访客、未勾选、库存不足、已下架、失败、超限 | `cart-1440.png`、`cart-390.png`、`cart-empty-1440.png` |
| `/checkout` | 01–05 编号分区；最终核对；报价变化闸门 | 双列 | 单列 + 可展开费用栏 | 可提交、报价过期、金额变化需核对、地址漂移 | `checkout-1440.png`、`checkout-amount-review-1440.png` |
| 结算恢复 | 「正在查询原订单，查询不会重复下单」；只读查询 | 双列 | 单列 | 待确认、查询未找到、原提交与当前表单边界 | `checkout-pending-1440.png`、`checkout-resume-1440.png` |
| `/login`、`/register` | 安静窄表单，左侧场景局部，右侧纯白 | 两列 | 单列无配图 | 凭据错误、邮箱已注册、网络失败、注册成功但自动登录失败 | `login-390.png`、`login-390-full.png` |
| `/orders` | 三件套首行 + 订单行；订单号可复制 | 列表 | 条目式 | 状态筛选、关键词、分页 | `orders-1440.png`、`orders-390.png` |
| `/orders/:orderNo` | 第一屏状态/金额/下一步；进度时间线 | 双列 | 单列 | 已取消、待付款、待发货、已发货、已完成 | `order-detail-1440.png`、`order-pending-1440.png` |
| `/account?tab=profile` | 窄侧栏 + 会员卡 + 资料/密码分组 | 侧栏 + 内容 | 横向栏目 | 青铜会员升级条件；顶级会员不展示虚构目标 | `account-profile-1440.png`、`account-390.png` |
| `?tab=addresses`、`?tab=favorites`、`?tab=reviews` | 一致的表单、商品卡与评价版式 | 同上 | 同上 | 默认地址、可售/失效收藏、评价晒图 | `account-addresses-1440.png`、`account-favorites-1440.png`、`account-favorites-mixed-1440.png`、`account-reviews-1440.png` |
| 评价弹窗 | 星级、正文、晒图、匿名 | 560px | 全宽 | 非图片格式被拒、上传中拦截关闭、提交冲突 | `modal-review-1440.png` |
| `*` 未找到 | 一个标题、一句解释、两条返回路径 | 单栏 | 单栏 | 直接访问 | `notfound-1440.png`、`notfound-390.png` |
| 目录异常态 | 骨架、保留旧结果、失败重试 | — | — | 用响应拦截验证 | `state-loading-1440.png`、`state-stale-1440.png`、`state-error-1440.png` |

### 管理后台

| 路由 | 主要变化 | 桌面 | 手机 | 已测状态 | 截图 |
| --- | --- | --- | --- | --- | --- |
| `/admin`（未登录） | 品牌印记 + 短标题 + 408px 表单 | 居中 | 全宽 | 登录失败、一键填入 | `admin-login-1440.png` |
| `/admin` | 三层首屏：核心 KPI → 指标带 → 趋势/品类 → 低库存 + Top10 | 1440 | 单列 | 无成交、库存正常、接口失败三种含义 | `admin-dashboard-1440.png`、`admin-dashboard-390.png`、`admin-dashboard-narrow-full-390.png` |
| `/admin/products` | 缩略图 + 名称 + SPU 成组；表头 40、行 52 | 表格 | 字段名条目 | 搜索/分类/状态/低库存筛选、分页、编辑直达 | `admin-products-1440.png`、`admin-products-390.png`、`admin-products-narrow-full-390.png` |
| 商品编辑抽屉 | 基本资料 / 主图与图集 / 销售规格三节，840px | 抽屉 | 全宽 | 图片状态区分、10 张上限、SKU 单独保存、`expectedStock` 冲突 | `admin-product-drawer-1440.png`、`admin-product-drawer-skus-1440.png` |
| `/admin/categories` | 父子缩进、商品数、排序、状态 | 表格 | 条目 | 无法删除的原因直接显示 | `admin-categories-1440.png` |
| `/admin/coupons` | 券名/券码、规则、门槛、核销/名额、有效期可比 | 表格 | 条目 | 「减 5%」与「95 折」一致、元/% 后缀、北京时间 | `admin-coupons-1440.png`、`admin-coupons-1440-extra.png` |
| `/admin/orders` | 待处理摘要 → 筛选 → 表格；状态变化后旧动作不可提交 | 表格 | 条目 | 筛选、搜索、分页、录入物流就近校验 | `admin-orders-1440.png`、`admin-orders-390.png`、`admin-orders-fold-390.png` |
| 订单抽屉 | 状态/金额/操作 → 商品 → 收货 → 备注 → 物流 → 时间线 → 邮件，840px | 抽屉 | 全宽 | 待发货录入物流、已取消原因、运单校验 | `admin-order-drawer-1440.png`、`admin-order-drawer-cancelled-1440.png`、`admin-ship-validation-1440.png` |
| `/admin/customers` | 身份、等级、累计消费、订单数、最近登录可比 | 表格 | 条目 | 会员与账号状态筛选 | `admin-customers-1440.png` |
| `/admin/reviews` | 评价、回复、公开状态三块分开 | 表格 | 条目 | 长正文与晒图完整呈现 | `admin-reviews-1440.png`、`admin-review-drawer-1440.png` |
| `/admin/logs` | 浏览与搜索 / 购买分段；热门词一行；不做图表墙 | 表格 | 条目 | 两种日志切换、关键词筛选 | `admin-logs-1440.png`、`admin-logs-browse-1440.png` |
| `/admin/emails` | 状态 chip 组；正文仍在受限 iframe | 表格 | 条目 | MOCKED 与容器限宽限高 | `admin-emails-1440.png`、`admin-email-drawer-1440.png` |

## 四、跨页一致性抽查

- **白釉杯**：首页早餐场景、日常精选、目录、详情、购物袋、结算、订单与后台商品列表显示同一款光面白釉与细棕杯沿。
- **台灯路径**：首页白点 → 快捷选购/详情 → 购物袋 → 结算 → 订单详情 → 后台商品与订单，缩略图、名称、规格、金额逐层可对上。
- **长内容**：20 字商品名、长邮箱、大金额、长订单号、零库存、无优惠时，价格与操作仍对齐。
- **键盘**：弹窗与抽屉可用 Esc 关闭，焦点回到触发点；页面级焦点环不被圆角容器裁剪。

## 五、素材缺口

以下是仍未替换成实拍的素材，正式销售前需要补齐：

1. `client/src/assets/home/*.webp`（书桌、早餐、随行、四张棚拍拼图）为 AI 生成的视觉样图，需核对款式、颜色与规格后换为实物拍摄。
2. `client/public/images/products/spu-01…16.svg` 仍是「商品图待替换」占位；目录、详情、购物袋、结算改为展示样板棚拍图，**后台与订单快照仍显示占位图**，让运营者看得出该商品还没有真实主图。
3. 商家回复、评价晒图、子分类、售罄 SKU、SENT/FAILED 邮件在演示数据中不存在，这些状态用响应拦截验证并截图。

## 六、未完成与未实测项

1. **没有提交或推送**，工作区停留在当前分支 `main` 的未提交状态，保留全部既有未跟踪资产。
2. **未做真实支付**：付款、取消、确认收货、提交评价、图片上传、发货、禁用账号、优惠券启停只做了渲染与拦截核对，未写入开发库。
3. **演示数据缺失的状态**：子分类缩进、顶级会员、SENT/FAILED 邮件、多图相册、售罄 SKU、商家回复仅用拦截或 mock 验证。
4. **后台订单与商品抽屉**复用了占位缩略图（不替换为样板图），这是刻意的：后台要能区分「真实主图」与「待替换占位」。
5. **首页整页仍有 4–5px 亚像素漂移**：来自标题行高与卡片间隙的整数化，视觉不可辨，未再继续微调以免偏离可维护的字号体系。
6. **`pnpm test:integration` 未运行**：需要先用 DBA 账号初始化测试库；本次未改动服务端与交易流程。
7. `tools/clean-css.mjs` 是本次新增的保守清理脚本（删除所有选择器都不再被 TSX 引用的规则块），可重复运行。

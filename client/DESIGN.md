---
name: 落木 · LUOMU
description: Warm-neutral Chinese lifestyle storefront (white paper, oak,陶釉) paired with a dense white operations workspace that shares the same brand voice.
colors:
  canvas-white: "#ffffff"
  warm-paper: "#f8f7f4"
  search-field: "#f6f5f2"
  gallery-stone: "#f4f3ef"
  ink: "#28271f"
  ink-secondary: "#45443b"
  ink-muted: "#666459"
  placeholder: "#6f6d61"
  hairline: "#e7e6df"
  hairline-subtle: "#f0efe9"
  line-strong: "#c8c6ba"
  line-field: "#aeaca0"
  primary: "#302e27"
  primary-hover: "#534838"
  brand-seal: "#784535"
  pottery-red: "#a0412e"
  pottery-red-tint: "#fbf3f0"
  pine-success: "#15803d"
  amber-warning: "#96601a"
  crimson-danger: "#a8321f"
typography:
  display:
    fontFamily: "Luomu Serif, Songti SC, SimSun, serif"
    fontSize: "clamp(38px, 4.2vw, 76px)"
    fontWeight: 500
    lineHeight: 1.3
    note: "仅首页首图标题；本地 Noto Serif SC 17 字形子集"
  page-title:
    fontFamily: "Manrope, PingFang SC, Microsoft YaHei UI, system-ui"
    fontSize: "28px / 手机 22px"
    fontWeight: 600
    lineHeight: 1.25
  admin-title:
    fontFamily: "Manrope, PingFang SC, Microsoft YaHei UI, system-ui"
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.3
  section-title:
    fontFamily: "Manrope, PingFang SC, Microsoft YaHei UI, system-ui"
    fontSize: "18px"
    fontWeight: 600
  body:
    fontFamily: "Manrope, PingFang SC, Microsoft YaHei UI, system-ui"
    fontSize: "14–16px"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontSize: "13–14px"
    fontWeight: 500
rounded:
  xs: "4px"
  sm: "5px"
  md: "6px"
  lg: "8px"
  pill: "999px"
spacing:
  inline: "4 / 8 / 12 / 16 / 24px"
  section: "32 / 48 / 64 / 80px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    height: "44px / 后台 34px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  search-pill:
    backgroundColor: "{colors.search-field}"
    rounded: "{rounded.pill}"
    height: "40px"
  product-tile:
    backgroundColor: "{colors.gallery-stone}"
    rounded: "{rounded.xs}"
  admin-table-header:
    height: "38–44px"
    backgroundColor: "{colors.warm-paper}"
  admin-table-row:
    height: "48–56px"
---

# 落木 · LUOMU 设计规范

商城与管理后台共享同一套品牌：白纸底、暖灰工作区、墨色操作、陶红只做关键信息。
实际令牌见 [tokens.css](src/styles/tokens.css)，首页场景样式见 [home.css](src/styles/home.css)。
本规范替代此前「纯白搜索优先」的旧约定；交易规则、权限、接口契约与 URL 参数不受视觉改造影响。

## 一、颜色、材料与光

- 主画布 `#ffffff`，次级背景与后台工作区 `#f8f7f4`，搜索底 `#f6f5f2`，商品图底 `#f4f3ef`。
- 暖色只来自陶釉、浅橡木、棉麻、纸张与自然光。**不给全屏套黄褐色滤镜**，不叠加装饰渐变或毛玻璃。
- 主文字 `#28271f`，辅助 `#45443b`，次要信息 `#666459`（白底 6.3∶1），占位 `#6f6d61`（≥4.5∶1）。
- 分隔线 `#e7e6df` 只辅助分组，不承担控件辨识；输入框另有 `#aeaca0` 描边与聚焦环。
- 主按钮 `#302e27` 配白字，悬停 `#534838`；品牌印记 `#784535`。
- 陶红 `#a0412e` 只用于关键价格、优惠、已收藏与购物袋角标。交易正文金额默认用墨色，只有关键合计强调。
- 成功、风险、错误、禁用、库存预警沿用语义色并**必须配文字或图标**，不能只靠颜色。

## 二、中文与数字

- 中文品牌字与固定场景标题用本地 Noto Serif SC 子集（`public/fonts/luomu-home-serif.woff2`，仅 17 字形：落木 / 给书桌留点白 / 早餐，慢慢吃 / 轻装去走走）。**新增固定宋体标题前必须先补字形并保留授权**。动态商品名、订单、表格、表单、正文与数字一律用系统中文无衬线 + 本地 Manrope。
- 字号区间：商城页标题桌面 28–36px、手机 22–28px；后台页标题 22–26px；区块标题 18–24px；正文 14–16px；次要信息 13–14px。标题字重 500–600，正文 400。
- 价格、数量、库存、金额用等宽数字（`tabular-nums`）；订单编号可复制、可换行。
- 正文行高 1.5–1.75。短标题按语义换行，避免「元 / 折 / 件」、货币符号或标点单独掉行；不为了塞满一行缩小字号。商品长标题最多两行，金额、地址、错误原因与关键操作必须完整可读。

## 三、构图

- 桌面商城内容区左右对齐：1440px 时左右各 90px，上限 1540px（`--lm-content` / `--lm-edge`）。交易与账户可缩窄到 1180px（`.lm-container narrow`）。表单 380–480px，不把短输入拉满。
- 以内距 4/8/12/16/24px、区块间距 32/48/64/80px 组织层次。方图圆角 4px，按钮 4–6px，弹窗 8px。圆形只用于图标操作与场景白点；搜索框沿用两端全圆角。
- 桌面主操作高 44–48px，后台紧凑操作 32–38px；触屏目标尽量 44×44px。
- 全站统一 1.5–1.8px 线宽 Lucide 图标，图标按钮必须有中文可访问名称。
- 反馈 150–220ms，浮层 180–260ms，场景淡入 350–450ms，支持 `prefers-reduced-motion`。图片悬停可轻微放大，不能挤动文字与相邻商品。
- 静态内容靠留白、标题与对齐分组；**取消多层卡片、整页描边、厚投影与发光**。只有真正悬浮的菜单、提示、抽屉和弹窗带 `--lm-shadow-md` / `--lm-shadow-drawer`。

## 四、商城

| 区域 | 设计要求 |
| --- | --- |
| 页头 | 全站同一条单行页头：印记 + 落木 LUOMU + 分类导航 + 搜索 + 账户 / 收藏 / 购物袋。当前栏目用细实线与字重标记，不把每项做成按钮。921px 以下分类与搜索折叠进菜单，保留菜单、品牌、搜索、收藏、购物袋；订单、登录与退出从账户菜单与抽屉可达。 |
| 首页 | 首次打开为「给书桌留点白」。场景（书桌 / 早餐 / 随行）手动切换不自动播放，白点跟随图像坐标，售罄商品撤下白点。宽屏露出精选方图，窄屏用独立竖构图。顺序：场景 → 日常精选 → 生活灵感 → 购物优惠 → 服务 → 页脚。 |
| 目录 | 标题与结果数 → 紧凑筛选与排序 → 第一排商品。四列（必要时三列），手机两列。图片与标题进详情，独立加号打开快捷选购。保留筛选标签、单项移除、清空、排序与分页；手机把次要筛选收进抽屉。面包屑只在真正的层级（子分类、分类读取失败）出现；搜索词与当前类目由标题表达，不再重复目录小标题与说明段落。 |
| 商品详情 | 桌面左图右文约 56∶44，左侧暖石色大图 + 缩略图；样板棚拍图下方写明「商品示意图，已选…」。右侧按名称、短说明、价格与评价、优惠、规格、数量与库存、购买操作排列，免运费 / 库存保留 / 会员折扣 / 评价规则**只在主操作下方合并成一处**，首屏露出价格、可选规格与主按钮。下半页顺序为「使用场景（仅已核对款式的商品）→ 规格信息 → 购买评价 → 同类在售」，没有数据就不渲染对应分区。主按钮「立即购买」，次按钮「加入购物袋」，收藏降权；规格未确认时主操作先引导到规格区而不是直接购买。手机先图后价，底部购买栏显示所选规格、合计与主操作，滚到页脚时收起。 |
| 购物袋与结算 | 购物袋桌面两列（商品行 + 费用汇总），手机分层排布 + 底部栏（已选件数、金额、去结算）。结算按地址 → 商品确认 → 优惠券与备注 → 费用 → 最终核对组织，桌面双列、手机单列加可展开费用栏。报价变化或过期必须重新试算并要求核对。 |
| 订单与账户 | 订单详情首屏回答「当前状态、应付或实付多少、下一步做什么」。账户页桌面窄侧栏、手机栏目切换。评价保留星级、正文、晒图与商家回复，长评行高良好。 |

## 五、管理后台

- 白色侧栏 208–236px，浅暖灰工作区，白色数据区。侧栏保留「运营 / 目录 / 记录」分组，当前项用浅底 + 字重 + 左侧短线。920px 以下改抽屉导航，收起时焦点归还触发按钮。
- 所有列表遵循「标题与主操作 → 筛选 → 结果与分页」。能从标题理解的页面不再占一行重复解释；筛选入口对齐并显示当前条件与清除方式。
- 表格表头 38–44px、数据行 48–56px；文字左对齐，数字与金额右对齐且同列同精度。状态用短文本 + 低饱和标记。表格允许在内容区局部横滚，**禁止整页横向溢出**。
- 编辑抽屉按内容给宽度：简单表单 420–520px，复杂商品与订单 720–880px；窄屏全宽。内容区滚动，底部动作不遮最后一个输入框。
- 成交额与订单量分开切换，明确单位、时间范围与付款口径。趋势用安静坐标线与单主色；品类贡献用按大小排序的横条。无数据、正常库存与加载失败必须呈现不同含义。
- 优惠券同时给出「减 5%」与「打 95 折」两种表述并保持一致；金额字段旁标明元 / 百分比 / 最高减免 / 北京时间。

## 六、商品图片优先级

`components/ProductPhoto.tsx` 是唯一入口，判定逻辑在 `lib/productPhotoSource.ts`（纯函数，可单测），规则如下：

1. 真实上传主图、商品相册、订单快照、评价晒图优先使用。
2. 只有在 `spuCode` 与其默认封面 `/images/products/spu-XX.svg` **同时吻合**时，才替换为 `src/assets/home/{daily,objects,office,reading}.webp` 拼图对应的方图（左上 / 右上 / 左下 / 右下顺序）。
3. `spuCode` 非空但不符合 `LM-SPU-XX` 时（后台夹具、临时商品、自定义编码），一律使用封面，**即使封面看起来像某件商品的默认图也不借用样板图**。
4. 只有完全缺少 `spuCode` 时，才用精确路径白名单反推编号；带查询串或大小写不符的路径不算。
5. 有 `coverUrl` / `imageUrl` 但不在默认图白名单内时，原样使用，不做猜测。
6. 禁止按标题、数组下标或数据库自增 ID 推断图片；禁止为每张缩略图额外请求一次商品详情；**没有已核实的 SKU 到图片映射时，不按所选颜色换图**。
7. 样板棚拍图只说明大致款式：详情主图旁与快捷选购里必须用一句短说明写清「商品示意图，已选{规格}；实际颜色与细节以收到的商品为准」，不用 CSS 滤镜伪造颜色，也不替顾客改选默认颜色。
8. 样板拼图自身加载失败时回退到真实封面路径，再缺图则落到安静的图标占位。
9. 后台在同一组件上传 `label` 标出「样板图」，让运营者分得清图片来自样图还是上传；目录、详情、购物袋、结算与后台共用同一套判断。

样板棚拍图为 AI 生成的视觉样图，正式销售前需核对款式、颜色与规格。

## 七、窄屏行为

| 视口 | 商城浏览 | 交易 / 账户 / 后台 |
| --- | --- | --- |
| ≥1280 | 单行完整导航、目录四列、详情图文并排 | 交易双列、账户侧栏、后台常驻导航 |
| 921–1279 | 压缩列间距，三到四列 | 汇总并排，表格只在内容区滚动 |
| 681–920 | 首页维持横幅、精简导航、双列精选；目录两到三列 | 交易单列，后台收起侧栏 |
| 320–680 | 约 5vw 边距、独立竖幅、双列商品、详情单列 | 全宽表单与抽屉，固定操作栏留安全区 |

手机不靠缩小桌面截图或整页横滚适配。表格中的金额、时间与操作若不能同时容纳，必须保留主键、状态与主要动作，其余通过具名详情或局部滚动可达。

## 八、可访问性与状态

- 键盘焦点始终可见（2px 墨色环 + 2px 偏移，不被圆角容器裁剪），对话框打开时约束焦点、关闭后归还触发点，支持 Esc 退出。
- 加载、已选、提交中、保存成功、失败与重试都有明确反馈；加载占位先预留图片比例，避免数据返回时按钮移位。
- 缺货、接口故障、无结果、未勾选必须写成不同含义，并各给一条有效的返回或恢复路径。
- 正文与占位文字对比度至少 4.5∶1；控件边界与聚焦状态可辨识；状态不能只靠颜色。

## 九、与首页样板的关系

首页「给书桌留点白」是本次改造的视觉样板，现在已推广到全站：

- `tokens.css` 承载全站共享的颜色、字号、间距、圆角、投影与动效；`store.css` 承载页头、页脚、按钮、表单、弹窗、商品卡与空态；`admin.css` 承载后台侧栏、顶栏、表格与抽屉。
- `home.css` 只保留首页专用规则（场景裁切、白点、精选货架、生活灵感、购物优惠、服务带）。`.is-home` 不再独占通用品牌、导航与按钮规则。
- 目录、详情、购物袋、结算、订单、账户与后台的页面级样式分别位于 `store-catalog.css`、`store-detail.css`、`store-checkout.css`、`store-account.css`、`admin-catalog.css`、`admin-records.css`，在共享层之后加载。`store-detail.css` 只承载详情页新增的使用场景、规格信息、同类在售与引导提示。
- 首页基线与参考图对照：1440×900 首屏逐像素一致；整页存在累计 4–5px 的亚像素行高漂移（0.2%），裁切、配色、字号与布局关系一致。

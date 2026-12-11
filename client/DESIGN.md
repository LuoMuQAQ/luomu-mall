---
name: 落木 · LUOMU
description: Pure-white search-first Chinese lifestyle department store paired with a precision white SaaS operations workspace.
colors:
  ink-black: "#18181b"
  ink-hover: "#27272a"
  ink-secondary: "#3f3f46"
  vermilion-price: "#c23a2b"
  vermilion-deep: "#a52f22"
  vermilion-tint: "#fdf2f0"
  vermilion-border: "#e6b8b2"
  canvas-white: "#ffffff"
  workspace-alabaster: "#f7f7f8"
  surface-mist: "#f5f5f7"
  surface-mist-hover: "#ebebee"
  gallery-stone: "#f4f3ef"
  slate-muted: "#5c5c66"
  slate-placeholder: "#686872"
  hairline-zinc: "#e4e4e7"
  hairline-subtle: "#f0f0f2"
  hairline-strong: "#d4d4d8"
  pine-success: "#15803d"
  pine-tint: "#ecfdf3"
  amber-warning: "#b45309"
  amber-tint: "#fffbeb"
  crimson-danger: "#b91c1c"
  crimson-tint: "#fef2f2"
typography:
  display:
    fontFamily: "Manrope, PingFang SC, Hiragino Sans GB, Microsoft YaHei UI, Segoe UI, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 750
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Manrope, PingFang SC, Hiragino Sans GB, Microsoft YaHei UI, Segoe UI, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 750
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Manrope, PingFang SC, Hiragino Sans GB, Microsoft YaHei UI, Segoe UI, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: 1.35
    letterSpacing: "-0.015em"
  numeral:
    fontFamily: "Manrope, PingFang SC, Microsoft YaHei UI, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 750
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Manrope, PingFang SC, Hiragino Sans GB, Microsoft YaHei UI, Segoe UI, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  label:
    fontFamily: "Manrope, PingFang SC, Microsoft YaHei UI, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.02em"
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  xxl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.ink-black}"
    textColor: "{colors.canvas-white}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.ink-hover}"
    textColor: "{colors.canvas-white}"
  button-secondary:
    backgroundColor: "{colors.canvas-white}"
    textColor: "{colors.ink-black}"
    rounded: "{rounded.sm}"
    padding: "8px 16px"
    height: "40px"
  search-command:
    backgroundColor: "#f8f8f5"
    textColor: "{colors.ink-black}"
    rounded: "{rounded.md}"
    height: "42px"
    padding: "0 4px 0 12px"
  catalog-filter:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    padding: "0 2px"
    height: "40px"
  voucher-row:
    textColor: "{colors.vermilion-price}"
  product-tile:
    backgroundColor: "{colors.gallery-stone}"
    rounded: "{rounded.md}"
---

# 落木 · LUOMU 设计规范

商城以中文搜索、场景导购和商品浏览为主。后台服务于高密度的运营任务。两端共享墨色操作、朱红价格和 Manrope 数字。实际令牌见 [tokens.css](src/styles/tokens.css)。

## 颜色与排版

- 商城主背景 `#ffffff`，后台工作区 `#f7f7f8`，商品图底 `#f4f3ef`。分隔线使用 `#e4e4e7`，次要文字使用 `#5c5c66`。
- 主要按钮用墨色 `#18181b`。朱红 `#c23a2b` 用于价格、券面额、已收藏状态和购物袋数量。语义状态保留对应文字。
- 主要标题独立呈现。分类或辅助说明放在标题下方或旁边。Manrope 搭配中文系统无衬线字体使用，价格、规格编号、库存、倒计时和 KPI 使用等宽数字。
- 布局以 `6 / 12 / 16 / 24 / 32 / 48px` 间距组织。常规控件圆角 `6–8px`。静态卡片、表格与表单保持平面，浮层、抽屉和工具提示使用投影。

## 商城

| 区域 | 设计要求 |
| --- | --- |
| 页头与首页 | 吸顶搜索使用暖灰底，固定文字提交键，聚焦时显示推荐搜索。首页先呈现书桌主题，再给出分类、商品与优惠。 |
| 商品卡 | 图幅固定 `1:1` 且 `object-fit: contain`。标题预留两行，价格独立呈现。窄屏允许口碑信息换行。无可购规格时标为售罄。 |
| 筛选与规格 | 目录保留可移除的筛选标签、更新中和重试状态。规格选中用描边、勾选及文字表达，售罄规格禁用。 |
| 结算 | 展示签名报价中的地址与实付。手机底栏常驻，可展开费用明细，查询原提交和异常恢复操作保持可达。 |

## 管理后台

- 白色侧栏与浅灰工作区。成交总额、已支付订单优先显示，低库存摘要直达筛选后的商品列表。
- 成交额与订单量单独切换。品类贡献用降序横条直接标注金额与占比。表头和表格内数值统一右对齐，状态与行操作分组展示。
- 详情抽屉匹配当前记录，切换记录时显示加载状态。跨宽度检查表格、筛选、抽屉和键盘焦点。

## 可访问性

键盘焦点始终可见。对比、文字和图标共同传达状态，测试窄屏中文换行、触控区域及 `prefers-reduced-motion`。布局验收使用真实商品和状态数据。

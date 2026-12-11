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

# Design System: 落木 · LUOMU

## Overview

**Creative North Star: "The Architectural Daily Shelf"**

「落木 · LUOMU」 pairs a quiet Chinese lifestyle storefront with a restrained white operations console for `/admin`. The storefront opens with a compact search header, then a curated 「让书桌更利落」 hero whose four real in-stock desk products (keyboard, stand, cable box, lamp) give the first viewport a concrete shopping reason, a primary 「选购书桌好物」 CTA entering `/products?topic=desk`, and direct links on each row into those products. Category links with live counts, a sortable in-sale shelf, a 热销单品 + voucher band, and uncropped 1:1 product tiles follow in one continuous reading path.

Both surfaces speak one unified architectural grammar: pure white grounds, warm-stone square gallery frames calibrated to hold the store's 1:1 product assets without cropping, crisp 1px zinc hairlines, ink-black primary actions, and disciplined vermilion pricing set in self-hosted tabular numerals. The admin workspace strips away legacy dark-green sidebars in favor of a pure-white navigation rail, alabaster working ground, hairline-divided KPI strips, and grayscale data visualizations.

**Key Characteristics:**
- Pure-white borderless retail gallery on `#ffffff` with uncropped 1:1 warm-stone `#f4f3ef` product tiles
- Compact search header, a curated desk-topic hero with real prices, flat category links (scrollable pills on mobile), a single sort control, and a separate section for the cumulative-sales hot product and offers
- High-contrast ink-black primary controls (`#18181b`) with vermilion (`#c23a2b`) reserved strictly for prices, voucher values, favorite hearts, and cart counts
- Tabular `Manrope` self-hosted numerals paired with native Chinese sans-serif stacks across both storefront and `/admin`
- Flat hairline-layered white SaaS admin workspace sharing the exact token foundation

## Colors

An achromatic architectural palette anchored in pure white, ink black, and calibrated zinc hairlines, punctuated solely by disciplined vermilion for commercial value and semantic status tones where state must be read at a glance.

### Primary
- **Ink Black** (`#18181b`): Primary typography, solid primary action buttons, active category underlines, and selected SKU controls.
- **Ink Hover** (`#27272a`): Hover fill for solid primary buttons.

### Secondary
- **Vermilion Price** (`#c23a2b`): Disciplined retail emphasis used exclusively for selling prices, voucher face amounts, active favorite hearts, shopping bag count badges, and active chart focus dots.
- **Vermilion Deep** (`#a52f22`): Selected checkout coupon inner highlight and high-contrast promo text on light tint.
- **Vermilion Tint** (`#fdf2f0`) & **Vermilion Border** (`#e6b8b2`): Selected coupon states and subtle text selection warmth.

### Neutral
- **Canvas White** (`#ffffff`): Primary storefront ground, sticky header, admin sidebar rail, and elevated panels.
- **Workspace Alabaster** (`#f7f7f8`): Sticky summary panel, admin working canvas, and table headers.
- **Surface Mist** (`#f5f5f7`) & **Surface Mist Hover** (`#ebebee`): Hover fills, inactive tag chips, and admin active navigation states.
- **Gallery Stone** (`#f4f3ef`): 1:1 product tile and thumbnail backdrop. A 60% mix with white warms the search field and home offers section.
- **Ink Secondary** (`#3f3f46`), **Slate Muted** (`#5c5c66`), **Slate Placeholder** (`#686872`): Secondary labels, metadata, and input placeholders calibrated to exceed 4.5:1 contrast on both white and alabaster grounds.
- **Hairline Zinc** (`#e4e4e7`), **Hairline Subtle** (`#f0f0f2`), **Hairline Strong** (`#d4d4d8`): 1px structural dividers, form borders, and interactive control outlines.

### Semantic Statuses
- **Pine Success** (`#15803d` on `#ecfdf3`): Completed orders, active records, delivered emails, and valid form feedback.
- **Amber Warning** (`#b45309` on `#fffbeb`): Pending payment countdowns, low-stock alerts (`≤ 10` units), and unavailable cart item notices.
- **Crimson Danger** (`#b91c1c` on `#fef2f2`): Destructive actions, failed mail delivery, and form validation errors.

### Named Rules
**The Vermilion Restraint Rule.** Vermilion (`#c23a2b`) appears only on prices, voucher values, cart count badges, and active favorite hearts—never on primary submit buttons, navigation bars, or generic decorative banners.

**The Zero-Green Legacy Rule.** All legacy forest-green chrome (`#1c2923`, `#266449`, `#438064`) is permanently retired from `/admin`; both storefront and admin share the same neutral ink-and-white palette.

## Typography

**Display & Body Font:** Self-hosted variable `Manrope` (Latin & tabular numerals) paired with Native Chinese UI Sans (`"Manrope", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif`)
**Numeral & Latin Wordmark Font:** Self-hosted variable `Manrope` (`/fonts/manrope-latin.woff2`, `/fonts/manrope-latin-ext.woff2`, weights 200–800, CSP-safe same-origin)
**Code & Identifier Font:** System Monospace (`ui-monospace, "SFMono-Regular", "Cascadia Mono", Consolas, monospace`)

**Character:** Calm, modern Chinese editorial legibility paired with crisp geometric tabular figures so prices, SKU codes, payment countdowns, and KPI readouts align cleanly without jitter.

### Hierarchy
- **Display** (`750`, `30px` / `1.875rem`, `1.25` line-height, `-0.02em` tracking): Product detail titles and page-level storefront headers.
- **Homepage heading** (`700`, `34–46px`, `1.12` line-height): 「让书桌更利落」 hero title. Shelf headings use `18–21px` at weight `700`.
- **Headline** (`750`, `24px` / `1.5rem`, `1.25` line-height, `-0.02em` tracking): `/admin` page headings.
- **Title** (`700`, `17–21px`, `1.3` line-height): Section headings (`更多日常器物`), summary panels, drawers, and modal titles.
- **Numeral** (`750`, `16–32px`, `Manrope`, `tabular-nums`): Prices, discount amounts, countdown clocks, and admin KPI figures.
- **Body** (`400`, `14px`, `1.55` line-height, `65–72ch` prose max): Product descriptions, reviews, and table rows.
- **Label** (`600`, `12–13px`, `1.4` line-height): Filter pills, status badges, table headers, and `LUOMU` uppercase brand tracking (`0.12em`).

### Named Rules
**The Tabular Figures Rule.** Every currency amount, SKU code, stock count, 30-minute payment timer, and admin KPI inherits `font-variant-numeric: tabular-nums` so live updates never shift surrounding layout.

**The Heading Speaks Alone Rule.** Never place decorative kickers, uppercase English eyebrows, or tag pills above `h1`–`h3` headings; category or metadata belongs below or beside the title.

**The Chinese Fallback Rule.** Manrope covers Latin glyphs and tabular numerals only; Chinese falls back to the native sans stack. Chinese legibility comes from weight contrast, `1.38–1.6` line-heights, `text-wrap: pretty`, and stable reserved line boxes (two-line card titles, fixed price rows)—never from fake letter-spacing on CJK text. Prices, stock counts, order numbers, countdowns, and report figures keep tabular alignment in every context.

## Layout

- **Storefront Container:** Centered `min(1320px, calc(100% - 48px))` on desktop, tightening to `calc(100% - 36px)` below `1120px` and `calc(100% - 28px)` below `680px`.
- **Storefront header:** Single sticky row at desktop widths, with brand, search capped at `500px`, and account shortcuts. At `≤ 920px`, the navigation drawer holds account links and discovery pages place search below the brand row.
- **Homepage hierarchy:** The desk-topic hero distinguishes loading, fetch failure (with retry), empty state, and partial off-shelf/out-of-stock state; 「选购书桌好物」 navigates to `/products?topic=desk` while each product row opens that item. Five category links with live counts sit below; at `≤ 680px` they become a horizontally scrollable pill row with zero page-level horizontal overflow. Sorting uses one native `<select>` and keeps the current shelf mounted while refreshing. The 热销单品 + voucher band reads `quickBuySku` from catalog summaries without triggering `PRODUCT_DETAIL` browse logs on `/`, routing sold-out or multi-spec items to their detail page.
- **Product Gallery Grid:** Borderless 4-column grid (`gap: 30px 22px`) on desktop, 3 columns at `≤ 920px`, and 2 columns at `≤ 680px`. Filter and sort updates inside `/products` preserve reading scroll position (`StoreLayout` resets scroll only on pathname changes) while browser back/forward restores URL conditions. Refetches opt into `keepPreviousData` (`aria-busy` + `正在更新…`), the latest request wins, and failures keep the last results labeled `当前显示上次结果` with retry while hiding stale totals and pagination.
- **Commerce & Account Split:** Two-column layout pairing main list/forms with a sticky `320px` right summary card (`top: 96px`), collapsing cleanly to one column below `920px`. Newly saved checkout addresses remain explicitly selected without reverting to default during refresh or failure, and submit unlocks only after address sync and quote succeed for the active input (`cartItemIds` or `skuId + quantity` instant buy). On mobile checkout, a fixed bottom bar orders `.lm-sticky-row` (`实付金额 + 提交订单`, `aria-live="polite"`) before `.lm-sticky-panel` in DOM with `flex-direction: column-reverse` so waiting/missing-address/error reasons stay visible above the bar and keyboard Tab moves naturally from the breakdown toggle to recovery buttons. Page bottom padding reserves clearance above the bar.
- **Admin Operations Grid:** Sticky `228px` pure-white left sidebar beside a fluid workspace (`max-width: 1480px`). The KPI band splits into a primary row（成交总额 / 已支付订单，`32px` desktop / `28px` ≤1120px / `26px` ≤440px at weight `800`） and a secondary row（客单价 / 商品浏览 / 新增顾客 / 下单转化率，`19px` / `18px` / `17px` at weight `650` on alabaster tint）; a full-width status strip surfaces per-SKU low-stock alerts (`处理低库存` → `/admin/products?lowStock=1`) or switches to healthy `库存状态正常` (`查看商品库存`) when zero alerts exist. Drawers and edit forms strictly match the active record ID and display a loading state across switches or reopens. Trend metric toggles 成交额 / 订单量; category contribution renders descending horizontal bars. The grid collapses at `≤ 960px`.

## Elevation & Depth

Surfaces are **flat and hairline-layered by default**. Spatial separation relies on pure white vs. alabaster (`#f7f7f8`) tonal contrast and 1px zinc borders (`#e4e4e7`) rather than drop shadows.

### Shadow Vocabulary
- **Overlay Elevation** (`0 10px 28px -6px rgb(24 24 27 / 10%), 0 2px 6px rgb(24 24 27 / 4%)`): Reserved strictly for transient floating surfaces—account popovers, modals, and Recharts tooltips.
- **Drawer Elevation** (`-12px 0 36px rgb(24 24 27 / 12%)`): Slide-over `<dialog>` detail/editor drawers inside `/admin`.

### Named Rules
**The Flat-By-Default Rule.** Product cards, KPI bands, tables, and form panels carry zero drop shadow at rest; shadows enter only for true z-axis overlays (popovers, modals, drawers, chart tooltips).

## Shapes

Storefront corners use `4px` for compact tags, `6px` for buttons and form controls, `8px` for search and product tiles, and `12px` for product detail media, home offers, and modals. The cart count retains a pill shape. Product tiles remain square and use `object-fit: contain` to show the entire image.

## Components

Tactile, restrained, and immediately legible—every interactive control exposes clear default, hover, active/pressed, disabled, and `2px solid #18181b` keyboard focus-visible states.

### Buttons
- **Shape:** Subtle corner radius (`6px`), minimum height `40px` storefront / `36px` admin (`32–34px` compact).
- **Primary:** Solid Ink Black (`#18181b`) with Canvas White text; darkens cleanly to `#27272a` on hover.
- **Secondary:** Canvas White with `1px solid #d4d4d8` border; shifts to Surface Mist (`#f5f5f7`) and `#3f3f46` border on hover.
- **Danger:** Crimson text (`#b91c1c`) with Crimson Tint hover surface.

### Search
- **Shape:** Warm stone-tinted surface (`#f4f3ef` 60% mix), `8px` corners, a fine border, and inline text submit. Focus strengthens the border and whitens the field.
- **Suggestions:** On discovery pages, focusing an empty search reveals 推荐搜索 terms (static configuration, each verified to return real results). Escape closes the suggestions; clear and submit stay reachable on desktop and mobile.

### Product Card
- **Structure:** Completely borderless on pure `#ffffff` canvas—no outer card box or shadow.
- **Media Stage:** `1:1` Gallery Stone (`#f4f3ef`) tile with `8px` corners and a circular favorite button inset from the upper-right corner (`36px` desktop, `40px` touch target on mobile). A product whose active SKUs are all out of stock carries a `暂时售罄` pill at the upper-left; the button keeps clear unselected / selected / hover / focus states.
- **Typography:** Reading order is title → one selling-point subtitle → price → rating/sales. Titles reserve two lines (`-webkit-line-clamp: 2`, `min-height: 2.76em`) and subtitles one truncated line so price rows align at a steady baseline across every row. Displayed prices (`minPriceCents` / `maxPriceCents`) and price filters derive from active in-stock SKUs (falling back to all active SKUs only when fully sold out); ranges show the minimum with `起`. Price uses vermilion tabular figures on its own row above `.lm-card-stats`. When reviews exist the meta line shows `★ 5.0（1 条评价）` and `已售 3` (separated by `·` at `≥ 681px`, wrapping cleanly onto two lines at `320px`–`680px` with zero horizontal overflow); with no reviews it converges to sales only.

### Voucher Row & Checkout Coupons
- **Homepage Voucher Row:** Hairline-separated rows inside a warm surface. Each row displays the vermilion face value, threshold (plus `最高减 ¥...` cap when capped), minute-precision expiration (`YYYY/MM/DD HH:mm`), code, and text copy action.
- **Checkout Coupon Cards:** White hairline-bordered cards (`.lm-checkout-coupon`, shifting to `#fdf2f0` + `#a52f22` border/inner ring when selected) displaying face value + `最高减 ¥...` cap, coupon title, threshold + minute-precision expiration, and live calculated saving (`本单减 ¥...` or shortfall).

### Filter & SKU Controls
- **Catalog filters:** Plain category buttons use an ink underline for the current category (horizontally scrollable on mobile). Applied keyword / category / price conditions also appear as removable chips in one `已用筛选` row with `清除全部` when several apply; editing the price inputs marks them `输入尚未生效` until `筛选` applies them. All state lives in URL params.
- **SKU Options:** `6px` rounded rectangular buttons; the selected spec carries an ink outline + inner ring, a check icon, an `已选` legend, and a color swatch when the spec value has a reliable color mapping. Sold-out specs disable with a dashed border and `售罄` label. The internal SKU code lives in the spec table, not beside the quantity control.
- **Quick add:** Only a product with exactly one in-stock spec may be added directly, and the button names that spec and its real price. Multi-spec products route to the detail page to choose first.

### Admin Data Surfaces & Drawers
- **Tables & KPIs:** Single white bordered container with `#f7f7f8` table headers, row hover tint, and tabular alignment—never cards nested inside cards. Money, quantity, and percent columns align right (header and cells) via the shared table's column alignment; primary actions, filters, helper text, and row actions stay visually distinct in toolbars.
- **Drawers:** Native `<dialog>` slide-over (`720px` max width) with sticky header and footer action bar, Escape handling, and dashed drag-and-drop image upload zones.

## Do's and Don'ts

### Do:
- **Do** keep every product image container strictly `1:1` on `#f4f3ef` with `object-fit: contain` so both `480×480` placeholder SVGs and uploaded photos stay intact without cropping borders.
- **Do** reserve `#c23a2b` exclusively for prices, voucher values, cart count pills, and active favorite hearts.
- **Do** use self-hosted `Manrope` with `font-variant-numeric: tabular-nums` for all prices, countdowns, and KPI numbers, keeping zero external CDN URLs for Helmet CSP compliance.
- **Do** render product cards borderless directly on pure `#ffffff` so the gallery breathes.
- **Do** use `lucide-react` stroke icons or `<BrandMark />` SVG consistently across both storefront and `/admin`.

### Don't:
- **Don't** place kickers, eyebrows, or small category labels above `h1`–`h3` headings.
- **Don't** nest bordered or shadowed cards inside other bordered cards.
- **Don't** crop square product assets into `5:4` or `16:9` frames with `object-fit: cover`.
- **Don't** introduce legacy dark-green admin tones, gradient text, decorative colored side bars on rounded boxes, or emoji icons.
- **Don't** leave permanent default underlines on navigation, card titles, breadcrumbs, or footer links; reveal underlines on hover/focus.

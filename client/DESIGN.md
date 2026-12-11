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
    backgroundColor: "{colors.canvas-white}"
    textColor: "{colors.ink-black}"
    rounded: "{rounded.pill}"
    height: "44px"
    padding: "0 5px 0 16px"
  pill-filter:
    backgroundColor: "{colors.canvas-white}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    padding: "4px 13px"
    height: "32px"
  pill-filter-active:
    backgroundColor: "{colors.ink-black}"
    textColor: "{colors.canvas-white}"
  voucher-ticket:
    backgroundColor: "{colors.canvas-white}"
    textColor: "{colors.vermilion-price}"
    rounded: "{rounded.sm}"
    padding: "5px 10px"
  product-tile:
    backgroundColor: "{colors.gallery-stone}"
    rounded: "{rounded.md}"
---

# Design System: 落木 · LUOMU

## Overview

**Creative North Star: "The Architectural Daily Shelf"**

「落木 · LUOMU」 pairs the calm, zero-friction merchandising clarity of leading Chinese lifestyle department stores (网易严选, 小米有品) with a restrained white SaaS operations console for `/admin`. Rather than competing for attention with oversized marketing banners or dark decorative chrome, the storefront places command search, category wayfinding, real vouchers, and an uncropped 1:1 product gallery directly in the visitor's opening viewport.

Both surfaces speak one unified architectural grammar: pure white grounds, warm-stone square gallery frames calibrated to hold the store's 1:1 product assets without cropping, crisp 1px zinc hairlines, ink-black primary actions, and disciplined vermilion pricing set in self-hosted tabular numerals. The admin workspace strips away legacy dark-green sidebars in favor of a pure-white navigation rail, alabaster working ground, hairline-divided KPI strips, and grayscale data visualizations.

**Key Characteristics:**
- Pure-white borderless retail gallery on `#ffffff` with uncropped 1:1 warm-stone `#f4f3ef` product tiles
- Command-search first viewport with 5-column hairline category ribbon, single-row quick-add offer bar, and dashed voucher tickets
- High-contrast ink-black primary controls (`#18181b`) with vermilion (`#c23a2b`) reserved strictly for prices, voucher values, favorite hearts, and cart counts
- Tabular `Manrope` self-hosted numerals paired with native Chinese sans-serif stacks across both storefront and `/admin`
- Flat hairline-layered white SaaS admin workspace sharing the exact token foundation

## Colors

An achromatic architectural palette anchored in pure white, ink black, and calibrated zinc hairlines, punctuated solely by disciplined vermilion for commercial value and semantic status tones where state must be read at a glance.

### Primary
- **Ink Black** (`#18181b`): Primary typography, solid primary action buttons, active sort/category pills, selected SKU controls, and command-search outline.
- **Ink Hover** (`#27272a`): Hover fill for solid primary buttons.

### Secondary
- **Vermilion Price** (`#c23a2b`): Disciplined retail emphasis used exclusively for selling prices, voucher face amounts, active favorite hearts, shopping bag count badges, and active chart focus dots.
- **Vermilion Deep** (`#a52f22`): Selected checkout coupon inner highlight and high-contrast promo text on light tint.
- **Vermilion Tint** (`#fdf2f0`) & **Vermilion Border** (`#e6b8b2`): Dashed voucher ticket borders, selected coupon backgrounds, and subtle text selection warmth.

### Neutral
- **Canvas White** (`#ffffff`): Primary storefront ground, sticky header, category ribbon, admin sidebar rail, and elevated panel cards.
- **Workspace Alabaster** (`#f7f7f8`): Top utility bar, offer/coupon strip, sticky summary panel, admin working canvas, and table headers.
- **Surface Mist** (`#f5f5f7`) & **Surface Mist Hover** (`#ebebee`): Hover fills, hot-search pills, inactive tag chips, and admin active navigation states.
- **Gallery Stone** (`#f4f3ef`): Dedicated 1:1 product tile and thumbnail backdrop matching the store's local placeholder SVGs seamlessly.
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
- **Headline** (`750`, `24px` / `1.5rem`, `1.25` line-height, `-0.02em` tracking): Storefront primary shelf title (`全部在售精选`) and `/admin` page headings.
- **Title** (`700`, `17–21px`, `1.3` line-height): Section headings (`更多日常器物`), summary panels, drawers, and modal titles.
- **Numeral** (`750`, `16–32px`, `Manrope`, `tabular-nums`): Prices, discount amounts, countdown clocks, and admin KPI figures.
- **Body** (`400`, `14px`, `1.55` line-height, `65–72ch` prose max): Product descriptions, reviews, and table rows.
- **Label** (`600`, `12–13px`, `1.4` line-height): Filter pills, status badges, table headers, and `LUOMU` uppercase brand tracking (`0.12em`).

### Named Rules
**The Tabular Figures Rule.** Every currency amount, SKU code, stock count, 30-minute payment timer, and admin KPI inherits `font-variant-numeric: tabular-nums` so live updates never shift surrounding layout.

**The Heading Speaks Alone Rule.** Never place decorative kickers, uppercase English eyebrows, or tag pills above `h1`–`h3` headings; category or metadata belongs below or beside the title.

## Layout

- **Storefront Container:** Centered `min(1320px, calc(100% - 48px))` on desktop, tightening to `calc(100% - 36px)` below `1120px` and `calc(100% - 28px)` below `680px`.
- **Two-Tier Command Header + Ribbon:** `32px` alabaster utility bar above a sticky 3-column command-search header (`210px | 1fr | auto`, search pill capped at `620px`) and a full-width 5-column `48px` hairline category ribbon. Below `920px`, utility links fold into an accessible modal drawer and categories transition to a smooth horizontally scrollable pill strip.
- **Product Gallery Grid:** Borderless 4-column grid (`gap: 28px 20px`) on desktop, 3 columns at `≤ 920px`, and 2 columns at `≤ 680px`.
- **Commerce & Account Split:** Two-column layout pairing main list/forms with a sticky `320px` right summary card (`top: 96px`), collapsing cleanly to one column below `920px`.
- **Admin Operations Grid:** Sticky `228px` pure-white left sidebar beside a fluid workspace (`max-width: 1480px`), 6-column hairline-divided KPI band (`3×2` at `≤ 960px`, `2×3` at `≤ 440px`), and `2fr / 1fr` analytics grid collapsing at `≤ 960px`.

## Elevation & Depth

Surfaces are **flat and hairline-layered by default**. Spatial separation relies on pure white vs. alabaster (`#f7f7f8`) tonal contrast and 1px zinc borders (`#e4e4e7`) rather than drop shadows.

### Shadow Vocabulary
- **Overlay Elevation** (`0 10px 28px -6px rgb(24 24 27 / 10%), 0 2px 6px rgb(24 24 27 / 4%)`): Reserved strictly for transient floating surfaces—account popovers, modals, and Recharts tooltips.
- **Drawer Elevation** (`-12px 0 36px rgb(24 24 27 / 12%)`): Slide-over `<dialog>` detail/editor drawers inside `/admin`.

### Named Rules
**The Flat-By-Default Rule.** Product cards, KPI bands, tables, and form panels carry zero drop shadow at rest; shadows enter only for true z-axis overlays (popovers, modals, drawers, chart tooltips).

## Shapes

Restrained architectural rounding tuned by element scale: `4px` (`xs`) for micro tags and badges, `6px` (`sm`) for buttons, form controls, and voucher tickets, `8px` (`md`) for 1:1 product tiles and primary panels, `12px` (`lg`) for product detail media stages and modals, and `999px` (`pill`) for the command-search bar, sort/filter pills, and shopping bag count badge. Every product tile maintains a strict `1:1` aspect ratio with `object-fit: contain` so square placeholder SVG borders and uploaded photos render complete and uncropped.

## Components

Tactile, restrained, and immediately legible—every interactive control exposes clear default, hover, active/pressed, disabled, and `2px solid #18181b` keyboard focus-visible states.

### Buttons
- **Shape:** Subtle corner radius (`6px`), minimum height `40px` storefront / `36px` admin (`32–34px` compact).
- **Primary:** Solid Ink Black (`#18181b`) with Canvas White text; darkens cleanly to `#27272a` on hover.
- **Secondary:** Canvas White with `1px solid #d4d4d8` border; shifts to Surface Mist (`#f5f5f7`) and `#3f3f46` border on hover.
- **Danger:** Crimson text (`#b91c1c`) with Crimson Tint hover surface.

### Command Search Bar
- **Shape:** Full pill (`999px`), `44px` height, `1.5px solid #18181b` outline housing a leading search icon, clean borderless input, clear button, and embedded solid ink-black submit pill.
- **Discovery Companion:** Clickable Surface Mist hot-search pills sit directly beneath on discovery pages.

### Product Card
- **Structure:** Completely borderless on pure `#ffffff` canvas—no outer card box or shadow.
- **Media Stage:** `1:1` Gallery Stone (`#f4f3ef`) tile (`8px` radius) with subtle `scale(1.025)` hover zoom (`220ms cubic-bezier(0.22, 1, 0.36, 1)`, disabled under `prefers-reduced-motion`) and a circular white top-right favorite button (`30×30px` desktop / `26×26px` mobile) seated inside the tile's inner hairline frame.
- **Typography:** Single-line truncated title (no permanent underline; underline on hover), muted subtitle, and fixed bottom baseline pairing crimson Manrope price with star rating and sales count.

### Voucher Ticket
- **Style:** Canvas White surface with `1px dashed #e6b8b2` border (`6px` radius), bold vermilion face value (`减 ¥20` / `95 折`), muted threshold, monospace coupon code, and compact copy button (`复制` → `已复制`).

### Filter & SKU Controls
- **Filter Pills:** Full pill (`999px`), `32px` height; `aria-pressed="true"` flips to solid Ink Black fill with white text.
- **SKU Options:** `6px` rounded rectangular buttons; selected fills Ink Black, sold-out disables cleanly with `售罄` label.

### Admin Data Surfaces & Drawers
- **Tables & KPIs:** Single white bordered container with `#f7f7f8` table headers, row hover tint, and tabular alignment—never cards nested inside cards.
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

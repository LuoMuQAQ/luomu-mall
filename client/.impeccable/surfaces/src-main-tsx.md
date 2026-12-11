---
version: 1
slug: "src-main-tsx"
primary_target: "src/main.tsx"
related_targets: ["src/pages/admin/AdminApp.tsx"]
---

# Surface Brief: LuoMu Storefront & Admin Rebuild

- **Scope:** Full ground-up rebuild of both the customer storefront (`/`, `/products`, `/products/:id`, `/cart`, `/checkout`, `/orders`, `/orders/:orderNo`, `/account`, `/login`, `/register`) and the unified white SaaS admin workspace (`/admin/*`). Backend (`server/`) and the 16-table MySQL database remain untouched.
- **Mode:** Persuade (Storefront landing & catalog discovery) + Operate (Checkout, Orders, Account, and `/admin` operations).
- **Audience & Job:** Chinese lifestyle shoppers and course reviewers browsing, searching, filtering, selecting SKUs, applying coupons and member discounts, completing the 30-minute countdown payment and review lifecycle, and operators managing products/SKUs, orders, logs, emails, and Recharts analytics.
- **Benchmarks:** 网易严选 + 小米有品 (Storefront); Modern white SaaS admin (`/admin`).
- **Chosen Sketch:** `.impeccable/mocks/decision/dealt-search-shelf.html` (code-led build; user explicitly selected Search-First Department Storefront & Instant Shelf while keeping the 16 existing 1:1 `#F4F3EF` placeholder SVGs intact).

## Direction contract

- **THESIS:** Search-first domestic lifestyle department store (网易严选 / 小米有品) paired with a precision white SaaS admin—refusing cramped hero grey-boxes, cropped 5:4 placeholder tiles, nested bordered cards, and old dark-green admin chrome so shoppers reach search, categories, coupons, and an uncropped 4-column gallery immediately in the first viewport.
- **OWN-WORLD:** Pure `#FFFFFF` canvas, `#F7F7F8` subtle structural surfaces, uncropped 1:1 `#F4F3EF` architectural product tiles (matching `spu-01.svg`–`spu-16.svg`), `#18181B` ink-black primary controls and headings, `#E4E4E7` 1px hairlines, `#5C5C66` high-contrast muted metadata, and disciplined `#C23A2B` vermilion-crimson strictly for prices, coupon faces, active favorite hearts, and the shopping bag badge; self-hosted Manrope Latin/tabular numerals paired with Chinese system sans-serif across storefront and white-rail `/admin`.
- **STORY:** Within three seconds a visitor sees the「落木 LUOMU」mark, a compact warm search bar with clickable verified 推荐搜索 terms (`无线键盘`, `调光台灯`, `双肩包`, `手冲咖啡杯`, `便携笔记本`), then the curated 「让书桌更利落」hero listing four real in-stock desk products with prices (off-shelf items drop out automatically) and a primary route into the first of them. All 5 categories follow with live counts (scrollable pills on mobile), then a live-sortable in-sale shelf, the cumulative-sales 热销单品 (direct add only when exactly one spec is in stock, otherwise route to detail), and 3 copyable real vouchers (`WELCOME20`, `LUOMU95`, `SAVE50`)—ready to browse, filter, compare, buy, track, review, or manage in `/admin`.
- **FIRST VIEWPORT:** Pure-white sticky header with `<BrandMark />` + `落木 LUOMU` left, capped `500px` warm-stone search with text submit center (+ 推荐搜索 panel on focus), shopping bag badge + orders + account right; below it the desk-topic hero (title, concrete reason, primary CTA, four hairline-divided real product rows with vermilion starting prices), the five category links, and the `在售商品` shelf heading opening straight into borderless 4-column 1:1 product cards. Refetches keep the shelf mounted with `aria-busy`; mobile checkout adds a fixed 实付金额 + 提交订单 bar sharing the same server quote.
- **FORM:** Search-First Department Storefront & Instant Shelf (`dealt-search-shelf`, candidate 4 of 7, chosen explicitly on the decision board; code-led build anchored to `.impeccable/mocks/decision/dealt-search-shelf.html`; signature interactions: instant homepage sort + one-click hero quick-add to bag, live SKU price/stock sync, real-time `/orders/preview` coupon/member recalculation, and exact tabular 30-minute payment countdown), `seed:0d38bfa9f99b6e5f`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

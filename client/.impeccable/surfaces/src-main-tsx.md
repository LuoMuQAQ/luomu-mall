---
version: 1
slug: "src-main-tsx"
primary_target: "src/main.tsx"
related_targets: ["src/pages/admin/AdminApp.tsx"]
---

# Surface Brief: LuoMu Storefront & Admin Redesign

- **Scope:** Customer storefront (`/`, `/products`, `/products/:id`, `/cart`, `/checkout`, `/orders`, `/orders/:orderNo`, `/account`, `/login`, `/register`) and unified Admin workspace (`/admin/*`).
- **Mode:** Persuade (Storefront landing & catalog) + Operate (Checkout, Orders, Account, Admin workspace).
- **Audience & Job:** Online shoppers and course evaluators completing the full retail lifecycle (browse → search/filter → SKU select → favorite → cart → coupon/member checkout → 30-min payment countdown → delivery confirmation & email preview → photo review) and store operators managing catalog, orders, logs, and Recharts analytics.
- **Benchmarks:** 网易严选 + 小米有品 (Storefront); Modern white SaaS admin (Admin).
- **Chosen Sketch:** `.impeccable/mocks/decision/canon.html` (code-led build).

## Direction contract

- **THESIS:** Pure-white modern Chinese lifestyle retail executed with zero-friction domestic commerce conventions (网易严选 / 小米有品) paired with a crisp white SaaS admin—refusing dark-mode gimmicks, old dark-green admin chrome, and loud mega-marketplace visual clutter.
- **OWN-WORLD:** Pure `#FFFFFF` canvas, `#F6F6F7` soft gallery frames, `#18181B` primary ink and `#111827` action buttons, `#E4E4E7` 1px borders, `#71717A` muted specs, and disciplined `#C23A2B` price/coupon emphasis (`tabular-nums` throughout) with the geometric square「落木 LUOMU」seal mark shared seamlessly across storefront and white-sidebar `/admin`.
- **STORY:** Within three seconds a visitor recognizes「落木」as a trustworthy daily-objects department store, sees real pricing, active coupons (`WELCOME20`, `LUOMU95`, `SAVE50`), and 5 categories, searches or filters effortlessly, selects SKUs with real stock, completes checkout/payment/review, and switches cleanly to a matching white SaaS `/admin`.
- **FIRST VIEWPORT:** Matches `.impeccable/mocks/decision/canon.html`—a crisp 72px full-width top header (brand seal, 5 categories, rounded search bar, cart count / orders / account / admin links), a rounded `#F6F6F6` two-column feature showcase banner with direct purchase/browse CTAs and real featured object, a compact claimable coupon strip, and the opening row of the 4-column product gallery with tabular prices and ratings.
- **FORM:** Category Standard (`canon`, chosen explicitly on the decision board; code-led build anchored to `.impeccable/mocks/decision/canon.html` with interactive SKU live-sync, coupon preview calculation, and 30-minute countdown precision as signature interactions), `seed:bffe5d4a50964486`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

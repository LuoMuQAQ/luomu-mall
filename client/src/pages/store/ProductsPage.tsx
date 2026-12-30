import { Fragment, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ArrowRight, ChevronDown, ChevronRight, SlidersHorizontal, X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { query, useResource } from "../../lib/api";
import { number } from "../../lib/format";
import { ProductCard } from "./ProductCard";
import { QuickShop } from "./HomeQuickShop";
import { useQuickPick } from "./useQuickPick";
import { useStore } from "./StoreContext";
import { Empty, Feedback, Pagination, ResourceState } from "./StoreUI";
import type { Category, Page, ProductSummary } from "./types";

const sorts = [
  ["default", "综合排序"],
  ["sales", "销量优先"],
  ["rating", "评分最高"],
  ["price_asc", "价格从低到高"],
  ["price_desc", "价格从高到低"],
  ["newest", "最新上架"],
] as const;

function readCents(value: string) {
  if (!value) return undefined;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : NaN;
}

function validateRange(min: number | undefined, max: number | undefined) {
  if (Number.isNaN(min) || Number.isNaN(max)) return "请输入非负金额，最多保留两位小数。";
  if (min !== undefined && max !== undefined && min > max) return "最低价不能高于最高价。";
  return "";
}

/** 浏览器网络错误是英文的，列表里换成能读懂的中文说明；服务端文案原样保留。 */
function readableError(error: string) {
  return /failed to fetch|networkerror|load failed|fetch failed/i.test(error)
    ? "网络连接中断，未能读取商品列表。"
    : error;
}

function PriceForm({
  id,
  min,
  max,
  apply,
  onDraftChange,
  hideSubmit = false,
  dirtyHint = "输入尚未生效，点「筛选」应用",
}: {
  id: string;
  min: string;
  max: string;
  apply: (min: string, max: string) => void;
  onDraftChange?: (dirty: boolean) => void;
  hideSubmit?: boolean;
  dirtyHint?: string;
}) {
  const [error, setError] = useState("");
  const [low, setLow] = useState(min);
  const [high, setHigh] = useState(max);
  const dirty = low.trim() !== min || high.trim() !== max;
  useEffect(() => {
    onDraftChange?.(dirty);
  }, [dirty, onDraftChange]);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextLow = low.trim();
    const nextHigh = high.trim();
    const problem = validateRange(readCents(nextLow), readCents(nextHigh));
    setError(problem);
    if (!problem) apply(nextLow, nextHigh);
  }
  return (
    <form id={id} onSubmit={submit} className="lm-price-form cat-price-form">
      <span className="lm-filter-label cat-price-label">价格（元）</span>
      <input
        name="min"
        inputMode="decimal"
        aria-label="最低价（元）"
        placeholder="最低价"
        maxLength={18}
        value={low}
        onChange={(event) => {
          setLow(event.target.value);
          setError("");
        }}
      />
      <span className="cat-price-dash" aria-hidden="true">
        –
      </span>
      <input
        name="max"
        inputMode="decimal"
        aria-label="最高价（元）"
        placeholder="最高价"
        maxLength={18}
        value={high}
        onChange={(event) => {
          setHigh(event.target.value);
          setError("");
        }}
      />
      {!hideSubmit && (
        <button type="submit" className="lm-btn compact" data-dirty={dirty ? "true" : undefined}>
          筛选
        </button>
      )}
      {dirty && !error && <span className="lm-price-dirty">{dirtyHint}</span>}
      <Feedback error={error} />
    </form>
  );
}

function CategoryTabs({
  categories,
  categoryId,
  topId,
  update,
}: {
  categories: Category[];
  categoryId: number | undefined;
  topId: number | undefined;
  update: (values: Record<string, string | undefined>) => void;
}) {
  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const subCategories = topId === undefined ? [] : categories.filter(({ parentId }) => parentId === topId);
  return (
    <div className="cat-tabs-block">
      <div className="cat-tabs" role="group" aria-label="商品分类">
        <button
          type="button"
          className="cat-tab"
          aria-pressed={!categoryId}
          onClick={() => update({ categoryId: undefined })}
        >
          全部
        </button>
        {topCategories.map(({ id, name }) => (
          <button
            type="button"
            key={id}
            className="cat-tab"
            aria-pressed={topId === id}
            onClick={() => update({ categoryId: String(id) })}
          >
            {name}
          </button>
        ))}
      </div>
      {topId !== undefined && subCategories.length > 0 && (
        <div className="cat-tabs cat-tabs-sub" role="group" aria-label="商品子分类">
          <span className="cat-tabs-label" aria-hidden="true">
            子类
          </span>
          <button
            type="button"
            className="cat-tab"
            aria-pressed={categoryId === topId}
            onClick={() => update({ categoryId: String(topId) })}
          >
            全部
          </button>
          {subCategories.map(({ id, name }) => (
            <button
              type="button"
              key={id}
              className="cat-tab"
              aria-pressed={id === categoryId}
              onClick={() => update({ categoryId: String(id) })}
            >
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterDrawer({
  open,
  onClose,
  count,
  dirty,
  formId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  count: number | undefined;
  dirty: boolean;
  formId: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="cat-drawer"
      aria-label="价格筛选"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open && (
        <div className="cat-drawer-panel">
          <header className="cat-drawer-head">
            <h2>价格筛选</h2>
            <button type="button" className="lm-icon-btn" aria-label="关闭筛选" onClick={onClose}>
              <X size={19} aria-hidden="true" />
            </button>
          </header>
          <div className="cat-drawer-body">{children}</div>
          <div className="cat-drawer-foot">
            {dirty ? (
              <button type="submit" form={formId} className="lm-btn primary">
                应用并查看
              </button>
            ) : (
              <button type="button" className="lm-btn primary" onClick={onClose}>
                查看{typeof count === "number" ? ` ${number(count)} ` : ""}件商品
              </button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}

function ResultCount({
  products,
  priceError,
  page,
}: {
  products: ReturnType<typeof useResource<Page<ProductSummary>>>;
  priceError: string;
  page: number;
}) {
  if (priceError) return null;
  if (products.data) {
    return (
      <span className="cat-count" role="status">
        共 <strong>{number(products.data.total)}</strong> 件商品
        {products.refreshing && <span className="cat-count-note">正在更新…</span>}
        {products.stale && products.error && <span className="cat-count-note">当前显示上次结果</span>}
        {!products.refreshing && !products.stale && products.data.totalPages > 1 && (
          <span className="cat-count-note">
            第 {number(page)} / {number(products.data.totalPages)} 页
          </span>
        )}
      </span>
    );
  }
  if (products.error) return <span className="cat-count">数量暂不可用</span>;
  return <span className="cat-count">正在载入…</span>;
}

function CatalogSkeleton() {
  return (
    <>
      <p className="cat-loading-note" role="status">
        正在加载商品…
      </p>
      <div className="lm-grid cat-skeleton" aria-hidden="true">
        {Array.from({ length: 8 }, (_, index) => (
          <div className="cat-sk-card" key={index}>
            <span className="cat-sk-tile" />
            <span className="cat-sk-line" />
            <span className="cat-sk-line is-short" />
          </div>
        ))}
      </div>
    </>
  );
}

function CatalogError({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div className="cat-error" role="alert">
      <div className="cat-error-copy">
        <strong>商品没有加载出来</strong>
        <p>{readableError(error)}</p>
        <p className="cat-error-hint">请先检查网络后重试；如果持续失败，可以稍后再来或先返回首页。</p>
      </div>
      <button type="button" className="lm-btn" onClick={retry}>
        重新加载
      </button>
    </div>
  );
}

export function ProductsPage() {
  const [params, setParams] = useSearchParams();
  const { categories, categoryResource } = useStore();
  const [filterOpen, setFilterOpen] = useState(false);
  const [drawerDirty, setDrawerDirty] = useState(false);
  const keyword = params.get("keyword")?.trim().slice(0, 160) || "";
  const topic = params.get("topic") === "desk" ? "desk" : undefined;
  const rawCategoryId = Number(params.get("categoryId"));
  const categoryId = Number.isSafeInteger(rawCategoryId) && rawCategoryId > 0 ? rawCategoryId : undefined;
  const activeCategory = categories.find(({ id }) => id === categoryId);
  const topId = activeCategory?.parentId ?? categoryId;
  const parentCategory = activeCategory?.parentId
    ? categories.find(({ id }) => id === activeCategory.parentId)
    : undefined;
  const min = params.get("minPrice") ?? "";
  const max = params.get("maxPrice") ?? "";
  const minPriceCents = readCents(min);
  const maxPriceCents = readCents(max);
  const priceError = validateRange(minPriceCents, maxPriceCents);
  const sort = sorts.find(([value]) => value === params.get("sort"))?.[0] ?? "default";
  const rawPage = Number(params.get("page"));
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1_000_000 ? rawPage : 1;

  const products = useResource<Page<ProductSummary>>(
    priceError
      ? null
      : "/catalog/products" +
          query({
            keyword,
            categoryId,
            topic,
            minPriceCents,
            maxPriceCents,
            sort,
            page,
            pageSize: 12,
          }),
    { keepPreviousData: true },
  );
  // 登录回跳、刷新与前进后退都从地址恢复同一件商品的选购弹窗。
  const { pick, open: openQuickShop, close: closeQuickShop, commit } = useQuickPick(
    Boolean(products.data),
  );

  function update(values: Record<string, string | undefined>) {
    setParams((existing) => {
      const next = new URLSearchParams(existing);
      next.delete("page");
      for (const [key, value] of Object.entries(values)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      return next;
    });
  }

  const priceApplied = !priceError && (min !== "" || max !== "");
  const appliedCount =
    (keyword ? 1 : 0) + (categoryId !== undefined ? 1 : 0) + (priceApplied ? 1 : 0);
  // 分类本身已经由标题与当前分类页签表达；只有和别的条件同时存在、或分类读取失败时
  // 才补一枚可移除的标签，避免正常分类页出现标题、页签、标签三处重复。
  const categoryUnknown = categoryId !== undefined && !categoryResource.loading && activeCategory === undefined;
  const showCategoryChip = categoryId !== undefined && (categoryUnknown || appliedCount > 1);
  const chipCount = (showCategoryChip ? 1 : 0) + (keyword ? 1 : 0) + (priceApplied ? 1 : 0);
  const priceLabel = priceApplied
    ? min && max
      ? `¥${min} – ¥${max}`
      : min
        ? `¥${min} 起`
        : `¥${max} 以内`
    : "";
  const headingTitle =
    activeCategory?.name ??
    (topic === "desk"
      ? "书桌好物"
      : categoryId !== undefined
        ? "分类商品"
        : keyword
          ? `搜索「${keyword}」`
          : "全部商品");
  // 只在真正表达层级时保留面包屑：子分类与分类读取失败各有一条有效路径。
  // 「首页 › 全部商品」对默认目录没有信息量，搜索词与当前类目已由标题表达。
  const crumbs: { label: string; to?: string }[] = [{ label: "首页", to: "/" }];
  const showBreadcrumb = Boolean(parentCategory) || categoryUnknown;
  if (parentCategory && activeCategory) {
    crumbs.push(
      { label: "全部商品", to: "/products" },
      { label: parentCategory.name, to: `/products?categoryId=${parentCategory.id}` },
      { label: activeCategory.name },
    );
  } else if (categoryUnknown) {
    crumbs.push({ label: "全部商品", to: "/products" }, { label: "分类暂不可用" });
  }
  // 低信息量的说明文字不再占位；只有分类读不到这种需要解释的状态才留一行。
  const lead = categoryUnknown
    ? categoryResource.loading
      ? "正在读取所选分类。"
      : "所选分类暂不可用，可清除分类后继续浏览。"
    : "";

  function clearAll() {
    update({
      keyword: undefined,
      topic: undefined,
      categoryId: undefined,
      minPrice: undefined,
      maxPrice: undefined,
    });
  }
  function clearCategory() {
    // Removing a subcategory falls back to its parent; removing a top category clears to 全部.
    if (activeCategory?.parentId) update({ categoryId: String(activeCategory.parentId) });
    else update({ categoryId: undefined });
  }
  function closeFilter() {
    setFilterOpen(false);
    setDrawerDirty(false);
  }

  const desktopPriceForm = (
    <PriceForm
      key={`desktop-${JSON.stringify([min, max])}`}
      id="catalog-desktop-price-form"
      min={min}
      max={max}
      apply={(minPrice, maxPrice) => update({ minPrice, maxPrice })}
    />
  );
  const drawerPriceForm = (
    <PriceForm
      key={`drawer-${JSON.stringify([min, max])}`}
      id="catalog-drawer-price-form"
      min={min}
      max={max}
      apply={(minPrice, maxPrice) => {
        update({ minPrice, maxPrice });
        closeFilter();
      }}
      onDraftChange={setDrawerDirty}
      hideSubmit
      dirtyHint="输入尚未生效，点下方「应用并查看」"
    />
  );

  return (
    <div className="lm-container lm-page lm-catalog">
      {showBreadcrumb && (
        <nav className="lm-breadcrumb cat-breadcrumb" aria-label="面包屑导航">
          {crumbs.map((crumb, index) => (
            <Fragment key={`${crumb.label}-${index}`}>
              {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
              {crumb.to ? (
                <Link to={crumb.to}>{crumb.label}</Link>
              ) : (
                <span aria-current={index === crumbs.length - 1 ? "page" : undefined}>{crumb.label}</span>
              )}
            </Fragment>
          ))}
        </nav>
      )}

      {topic ? (
        <section className="cat-topic" aria-labelledby="cat-topic-title">
          <div className="cat-topic-copy">
            <p className="cat-kicker">落木 · 书桌专题</p>
            <h1 id="cat-topic-title">书桌好物</h1>
            <p className="cat-topic-lead">一盏灯，几件常用的器物，留一方安静的桌面。</p>
            <div className="cat-topic-foot">
              <ResultCount products={products} priceError={priceError} page={page} />
              <Link className="cat-topic-exit" to="/products">
                浏览全部商品 <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>
          </div>
          <div
            className="cat-topic-media"
            role="img"
            aria-label="日光下的原木书桌，放着台灯、花器、书本与键盘"
          />
        </section>
      ) : (
        <header className="cat-head">
          <div className="cat-head-line">
            <h1>{headingTitle}</h1>
            <ResultCount products={products} priceError={priceError} page={page} />
          </div>
          {lead && <p className="cat-lead">{lead}</p>}
        </header>
      )}

      <section className="cat-toolbar" aria-label="筛选与排序">
        <ResourceState {...categoryResource} retry={categoryResource.reload} />
        <div className="cat-bar">
          <CategoryTabs categories={categories} categoryId={categoryId} topId={topId} update={update} />
          {desktopPriceForm}
          <button
            type="button"
            className="cat-filter-trigger"
            aria-haspopup="dialog"
            aria-expanded={filterOpen}
            onClick={() => {
              setDrawerDirty(false);
              setFilterOpen(true);
            }}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            价格筛选
          </button>
          <label className="cat-sort">
            <span className="cat-sort-prefix" aria-hidden="true">
              排序
            </span>
            <span className="cat-sort-value">{sorts.find(([value]) => value === sort)?.[1]}</span>
            <ChevronDown size={15} aria-hidden="true" />
            <select
              aria-label="排序方式"
              data-pick-fallback
              value={sort}
              onChange={(event) =>
                update({ sort: event.target.value === "default" ? undefined : event.target.value })
              }
            >
              {sorts.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {chipCount > 0 && (
          <div className="cat-applied" aria-label="已用筛选">
            <span className="cat-applied-label" aria-hidden="true">
              已选
            </span>
            {showCategoryChip && (
              <button
                type="button"
                className="cat-chip"
                aria-label={`清除分类 ${activeCategory?.name ?? "所选分类"}`}
                onClick={clearCategory}
              >
                <span>{activeCategory?.name ?? "所选分类"}</span>
                <X size={13} aria-hidden="true" />
              </button>
            )}
            {keyword && (
              <button
                type="button"
                className="cat-chip"
                aria-label={`清除关键词 ${keyword}`}
                onClick={() => update({ keyword: undefined })}
              >
                <span>搜索「{keyword}」</span>
                <X size={13} aria-hidden="true" />
              </button>
            )}
            {priceApplied && (
              <button
                type="button"
                className="cat-chip"
                aria-label={`清除价格条件 ${priceLabel}`}
                onClick={() => update({ minPrice: undefined, maxPrice: undefined })}
              >
                <span>{priceLabel}</span>
                <X size={13} aria-hidden="true" />
              </button>
            )}
            {appliedCount > 1 && (
              <button type="button" className="lm-text-btn cat-clear-all" onClick={clearAll}>
                清除全部
              </button>
            )}
          </div>
        )}
      </section>

      <div className="cat-results lm-results-region" aria-busy={products.refreshing || undefined}>
        {products.error && products.data && products.stale && (
          <div className="cat-stale" role="alert">
            <div className="cat-stale-copy">
              <strong>当前显示上次结果</strong>
              <span>{readableError(products.error)}</span>
            </div>
            <button type="button" className="lm-btn compact" onClick={products.reload}>
              重试
            </button>
          </div>
        )}
        {priceError ? (
          <Empty title="价格条件有误">
            <p>{priceError}已输入的价格不会生效，请修正后重新筛选，或清除价格条件。</p>
            <button
              type="button"
              className="lm-btn primary"
              onClick={() => update({ minPrice: undefined, maxPrice: undefined })}
            >
              清除价格条件
            </button>
          </Empty>
        ) : products.loading && !products.data ? (
          <CatalogSkeleton />
        ) : products.error && !products.data ? (
          <CatalogError error={products.error} retry={products.reload} />
        ) : products.data?.items.length ? (
          <div className={products.stale && !products.refreshing ? "lm-grid-stale" : undefined}>
            <div className="lm-grid cat-grid">
              {products.data.items.map((product, index) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  eager={index < 4}
                  onQuickShop={openQuickShop}
                />
              ))}
            </div>
          </div>
        ) : (
          products.data &&
          !products.error &&
          !products.stale &&
          !products.refreshing && (
            <Empty title="未找到匹配商品">
              <p>
                {keyword ? `没有找到与「${keyword}」匹配的商品。` : "当前条件没有匹配的商品。"}
                可以放宽价格、清除某个条件，或换个关键词重新搜索。
              </p>
              <div className="lm-actions">
                {keyword && (
                  <button type="button" className="lm-btn" onClick={() => update({ keyword: undefined })}>
                    清除关键词
                  </button>
                )}
                {priceApplied && (
                  <button
                    type="button"
                    className="lm-btn"
                    onClick={() => update({ minPrice: undefined, maxPrice: undefined })}
                  >
                    放宽价格
                  </button>
                )}
                <button type="button" className="lm-btn primary" onClick={clearAll}>
                  清除全部筛选
                </button>
                <Link className="lm-text-btn" to="/products">
                  重新搜索全部商品
                </Link>
              </div>
            </Empty>
          )
        )}
      </div>

      {products.data && !products.stale && !products.refreshing && !products.error && !priceError && (
        <Pagination
          page={page}
          totalPages={products.data.totalPages}
          onChange={(value) => update({ page: value > 1 ? String(value) : undefined })}
        />
      )}

      <FilterDrawer
        open={filterOpen}
        onClose={closeFilter}
        count={products.data?.total}
        dirty={drawerDirty}
        formId="catalog-drawer-price-form"
      >
        {drawerPriceForm}
        {(min || max) && (
          <button
            type="button"
            className="lm-text-btn cat-drawer-clear"
            onClick={() => {
              update({ minPrice: undefined, maxPrice: undefined });
              closeFilter();
            }}
          >
            清除价格条件
          </button>
        )}
      </FilterDrawer>

      {pick && <QuickShop key={pick.id} pick={pick} onClose={closeQuickShop} onCommitted={commit} />}
    </div>
  );
}

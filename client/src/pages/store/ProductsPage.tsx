import { useState } from "react";
import type { FormEvent } from "react";
import { ChevronRight, X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { query, useResource } from "../../lib/api";
import { number } from "../../lib/format";
import { ProductsGrid } from "./ProductCard";
import { useStore } from "./StoreContext";
import { Empty, Feedback, Pagination, ResourceState } from "./StoreUI";
import type { Page, ProductSummary } from "./types";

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

function PriceForm({
  min,
  max,
  apply,
}: {
  min: string;
  max: string;
  apply: (min: string, max: string) => void;
}) {
  const [error, setError] = useState("");
  const [low, setLow] = useState(min);
  const [high, setHigh] = useState(max);
  const dirty = low.trim() !== min || high.trim() !== max;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextLow = low.trim();
    const nextHigh = high.trim();
    const problem = validateRange(readCents(nextLow), readCents(nextHigh));
    setError(problem);
    if (!problem) apply(nextLow, nextHigh);
  }
  return (
    <form onSubmit={submit} className="lm-price-form">
      <span className="lm-filter-label">价格（元）</span>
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
      <span aria-hidden="true">–</span>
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
      <button type="submit" className="lm-btn compact" data-dirty={dirty ? "true" : undefined}>
        筛选
      </button>
      {dirty && !error && <span className="lm-price-dirty">输入尚未生效，点「筛选」应用</span>}
      <Feedback error={error} />
    </form>
  );
}

export function ProductsPage() {
  const [params, setParams] = useSearchParams();
  const { categories, categoryResource } = useStore();
  const keyword = params.get("keyword")?.trim().slice(0, 160) || "";
  const topic = params.get("topic") === "desk" ? "desk" : undefined;
  const rawCategoryId = Number(params.get("categoryId"));
  const categoryId = Number.isSafeInteger(rawCategoryId) && rawCategoryId > 0 ? rawCategoryId : undefined;
  const activeCategory = categories.find(({ id }) => id === categoryId);
  const topId = activeCategory?.parentId ?? categoryId;
  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const subCategories =
    topId === undefined ? [] : categories.filter(({ parentId }) => parentId === topId);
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
    (keyword ? 1 : 0) +
    (topic ? 1 : 0) +
    (categoryId !== undefined ? 1 : 0) +
    (priceApplied ? 1 : 0);
  const priceLabel = priceApplied
    ? min && max
      ? `¥${min} – ¥${max}`
      : min
        ? `¥${min} 起`
        : `¥${max} 以内`
    : "";
  const headingTitle = activeCategory?.name ?? (topic === "desk" ? "书桌好物" : "全部商品");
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

  return (
    <div className="lm-container lm-page lm-catalog">
      <nav className="lm-breadcrumb" aria-label="面包屑导航">
        <Link to="/">首页</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span aria-current="page">{headingTitle}</span>
      </nav>

      <header className="lm-page-head">
        <h1>{headingTitle}</h1>
        {!priceError &&
          (products.refreshing ? (
            <span className="lm-result-count" role="status">
              <span className="lm-refresh-note">正在更新…</span>
            </span>
          ) : products.stale && products.error ? (
            <span className="lm-result-count" role="status">
              当前显示上次结果
            </span>
          ) : (
            products.data && (
              <span className="lm-result-count" role="status">
                共 {number(products.data.total)} 件商品
              </span>
            )
          ))}
      </header>

      <section className="lm-filter-panel" aria-label="商品筛选条件">
        <ResourceState {...categoryResource} retry={categoryResource.reload} />
        <div className="lm-filter-row lm-filter-tabs" role="group" aria-label="一级分类">
          <button
            type="button"
            className="lm-filter-tab"
            aria-pressed={!categoryId}
            onClick={() => update({ categoryId: undefined })}
          >
            全部
          </button>
          {topCategories.map(({ id, name }) => (
            <button
              type="button"
              key={id}
              className="lm-filter-tab"
              aria-pressed={topId === id}
              onClick={() => update({ categoryId: String(id) })}
            >
              {name}
            </button>
          ))}
        </div>

        {subCategories.length > 0 && (
          <div className="lm-filter-row lm-filter-tabs" role="group" aria-label="二级分类">
            <button
              type="button"
              className="lm-filter-tab"
              aria-pressed={categoryId === topId}
              onClick={() => update({ categoryId: String(topId) })}
            >
              全部子类
            </button>
            {subCategories.map(({ id, name }) => (
              <button
                type="button"
                key={id}
                className="lm-filter-tab"
                aria-pressed={id === categoryId}
                onClick={() => update({ categoryId: String(id) })}
              >
                {name}
              </button>
            ))}
          </div>
        )}

        <div className="lm-filter-bottom">
          <PriceForm
            key={JSON.stringify([min, max])}
            min={min}
            max={max}
            apply={(minPrice, maxPrice) => update({ minPrice, maxPrice })}
          />

          <label className="lm-sort-select">
            <span className="lm-filter-label">排序</span>
            <select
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

        <Feedback error={priceError} />

        {appliedCount > 0 && (
          <div className="lm-applied-filters" aria-label="已用筛选">
            <span className="lm-filter-label">已用筛选</span>
            {topic === "desk" && (
              <button
                type="button"
                className="lm-pill lm-applied-pill"
                aria-label="清除专题 书桌好物"
                onClick={() => update({ topic: undefined })}
              >
                <span>专题「书桌好物」</span>
                <X size={14} aria-hidden="true" />
              </button>
            )}
            {keyword && (
              <button
                type="button"
                className="lm-pill lm-applied-pill"
                aria-label={`清除关键词 ${keyword}`}
                onClick={() => update({ keyword: undefined })}
              >
                <span>搜索「{keyword}」</span>
                <X size={14} aria-hidden="true" />
              </button>
            )}
            {categoryId !== undefined && activeCategory && (
              <button
                type="button"
                className="lm-pill lm-applied-pill"
                aria-label={`清除分类 ${activeCategory.name}`}
                onClick={clearCategory}
              >
                <span>{activeCategory.name}</span>
                <X size={14} aria-hidden="true" />
              </button>
            )}
            {priceApplied && (
              <button
                type="button"
                className="lm-pill lm-applied-pill"
                aria-label={`清除价格条件 ${priceLabel}`}
                onClick={() => update({ minPrice: undefined, maxPrice: undefined })}
              >
                <span>{priceLabel}</span>
                <X size={14} aria-hidden="true" />
              </button>
            )}
            {appliedCount > 1 && (
              <button type="button" className="lm-text-btn lm-clear-all" onClick={clearAll}>
                清除全部
              </button>
            )}
          </div>
        )}
      </section>

      <div className="lm-results-region" aria-busy={products.refreshing || undefined}>
        {products.refreshing && (
          <p className="lm-refresh-banner" role="status">
            正在更新商品列表…
          </p>
        )}
        {products.error && products.data && products.stale ? (
          <div className="lm-stale-banner" role="alert">
            <div className="lm-stale-copy">
              <strong>当前显示上次结果</strong>
              <span>{products.error}</span>
            </div>
            <button type="button" className="lm-btn compact" onClick={products.reload}>
              重试
            </button>
          </div>
        ) : (
          <ResourceState loading={products.loading} error={products.error} retry={products.reload} />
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
        ) : products.data?.items.length ? (
          <div className={products.stale && !products.refreshing ? "lm-grid-stale" : undefined}>
            <ProductsGrid products={products.data.items} />
          </div>
        ) : (
          products.data &&
          !products.error &&
          !products.stale &&
          !products.refreshing && (
            <Empty title="未找到匹配商品">
              <p>当前条件没有匹配的商品，可以放宽价格、清除某个条件，或换个关键词重新搜索。</p>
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
    </div>
  );
}

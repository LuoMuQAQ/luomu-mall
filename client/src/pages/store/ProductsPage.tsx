import { useState } from "react";
import type { FormEvent } from "react";
import { X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { query, useResource } from "../../lib/api";
import { number } from "../../lib/format";
import { ProductsGrid } from "./ProductCard";
import { useStore } from "./StoreContext";
import { Empty, Feedback, Pagination, ResourceState } from "./StoreUI";
import type { Page, ProductSummary } from "./types";

const sorts = [
  ["default", "综合排序"], ["sales", "销量优先"], ["rating", "评分最高"],
  ["price_asc", "价格从低到高"], ["price_desc", "价格从高到低"], ["newest", "最新上架"],
];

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

function PriceForm({ min, max, apply }: { min: string; max: string; apply: (min: string, max: string) => void }) {
  const [error, setError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entries = new FormData(event.currentTarget);
    const low = String(entries.get("min")).trim();
    const high = String(entries.get("max")).trim();
    const problem = validateRange(readCents(low), readCents(high));
    setError(problem);
    if (!problem) apply(low, high);
  }
  return <form onSubmit={submit} className="store-price-filter">
    <span>价格区间（元）</span>
    <input name="min" inputMode="decimal" aria-label="最低价（元）" placeholder="最低价" maxLength={18} defaultValue={min} />
    <span aria-hidden="true">–</span>
    <input name="max" inputMode="decimal" aria-label="最高价（元）" placeholder="最高价" maxLength={18} defaultValue={max} />
    <button type="submit" className="store-button">筛选</button>
    <Feedback error={error} />
  </form>;
}

export function ProductsPage() {
  const [params, setParams] = useSearchParams();
  const { categories, categoryResource } = useStore();
  const keyword = params.get("keyword")?.trim().slice(0, 160) || "";
  const rawCategoryId = Number(params.get("categoryId"));
  const categoryId = Number.isSafeInteger(rawCategoryId) && rawCategoryId > 0 ? rawCategoryId : undefined;
  const activeCategory = categories.find(({ id }) => id === categoryId);
  const topId = activeCategory?.parentId ?? categoryId;
  const topCategories = categories.filter(({ parentId }) => parentId === null);
  const subCategories = topId === undefined ? [] : categories.filter(({ parentId }) => parentId === topId);
  const min = params.get("minPrice") ?? "";
  const max = params.get("maxPrice") ?? "";
  const minPriceCents = readCents(min);
  const maxPriceCents = readCents(max);
  const priceError = validateRange(minPriceCents, maxPriceCents);
  const sort = sorts.find(([value]) => value === params.get("sort"))?.[0] ?? "default";
  const rawPage = Number(params.get("page"));
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1_000_000 ? rawPage : 1;
  const products = useResource<Page<ProductSummary>>(priceError ? null : "/catalog/products" + query({
    keyword, categoryId, minPriceCents, maxPriceCents, sort, page, pageSize: 12,
  }));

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

  return <div className="store-container store-page store-catalog">
    <div className="store-heading"><h1>{activeCategory?.name ?? "全部商品"}</h1><p>按品类、价格或关键词找到需要的日常器物。</p></div>
    <div className="store-catalog-filters">
      <ResourceState {...categoryResource} retry={categoryResource.reload} />
      <div className="store-filter-line" aria-label="一级分类"><span>分类</span>
        <button type="button" className="store-chip" aria-pressed={!categoryId} onClick={() => update({ categoryId: undefined })}>全部</button>
        {topCategories.map(({ id, name }) => <button type="button" key={id} className="store-chip" aria-pressed={topId === id} onClick={() => update({ categoryId: String(id) })}>{name}</button>)}
      </div>
      {subCategories.length > 0 && <div className="store-filter-line" aria-label="二级分类"><span>细分类</span>
        <button type="button" className="store-chip" aria-pressed={categoryId === topId} onClick={() => update({ categoryId: String(topId) })}>全部子类</button>
        {subCategories.map(({ id, name }) => <button type="button" key={id} className="store-chip" aria-pressed={id === categoryId} onClick={() => update({ categoryId: String(id) })}>{name}</button>)}
      </div>}
      <PriceForm key={JSON.stringify([min, max])} min={min} max={max} apply={(minPrice, maxPrice) => update({ minPrice, maxPrice })} />
      <Feedback error={priceError} />
      {keyword && <div className="store-filter-line"><span>关键词</span><button type="button" className="store-chip store-keyword" aria-label={`清除关键词 ${keyword}`} onClick={() => update({ keyword: undefined })}>{keyword}<X size={15} /></button></div>}
    </div>
    <div className="store-catalog-sort"><label>排序 <select value={sort} onChange={(event) => update({ sort: event.target.value === "default" ? undefined : event.target.value })}>
      {sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>{products.data && <span>共 {number(products.data.total)} 件商品</span>}</div>
    <ResourceState {...products} retry={products.reload} />
    {products.data?.items.length ? <ProductsGrid products={products.data.items} /> : (products.data || priceError) && <Empty title="未找到匹配商品"><Link className="store-button" to="/products">重置筛选</Link></Empty>}
    {products.data && <Pagination page={page} totalPages={products.data.totalPages} onChange={(value) => update({ page: value > 1 ? String(value) : undefined })} />}
  </div>;
}

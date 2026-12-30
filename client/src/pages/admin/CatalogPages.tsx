import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, FormEvent } from "react";
import { ImagePlus, Plus, Search, Upload, X } from "lucide-react";
import { useSearchParams } from "react-router";
import { ProductPhoto } from "../../components/ProductPhoto";
import { api, ApiError, message, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import { couponValue } from "../store/StoreUI";
import {
  Badge,
  DataTable,
  Drawer,
  Feedback,
  FilterForm,
  money,
  number,
  Options,
  PageHead,
  Paging,
  productStatuses,
  Progress,
} from "./ui";

interface Category {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  sortOrder: number;
  isActive: boolean | number;
  productCount: number;
  archivedProductCount: number;
  descendantCount: number;
  canDelete: boolean;
  deleteBlockedReason: string | null;
}

interface ProductRow {
  id: number;
  spuCode: string;
  title: string;
  brand: string;
  categoryName: string;
  categoryId: number;
  status: keyof typeof productStatuses;
  coverUrl: string | null;
  minPriceCents: number | null;
  skuCount: number;
  stock: number | string | null;
  lowStockSkuCount?: number | string | null;
}

type Sku = {
  id?: number;
  skuCode: string;
  specSummary: string;
  specs: Record<string, string>;
  priceCents: number;
  originalPriceCents: number | null;
  costCents: number;
  stock: number;
  lowStockThreshold: number;
  isActive: number | boolean;
};

type Product = ProductRow & {
  subtitle: string | null;
  description: string;
  gallery: string[];
  attributes: Record<string, string>;
  skus: Sku[];
};

function str(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
function asYuan(value: number | null | undefined) {
  return value == null ? "" : (value / 100).toFixed(2);
}
function toCents(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error("金额最多填写两位小数。");
  const [whole, digits = ""] = value.split(".");
  return Number(whole) * 100 + Number(digits.padEnd(2, "0"));
}
function asPairs(record: Record<string, string>) {
  return Object.entries(record)
    .map(([label, value]) => `${label}=${value}`)
    .join("\n");
}
function toPairs(text: string) {
  return Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const separator = line.indexOf("=");
        if (separator < 1 || separator === line.length - 1) {
          throw new Error("规格属性请按「名称=内容」逐行填写。");
        }
        return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
      }),
  );
}
const isPlaceholder = (src?: string | null) => src?.startsWith("/images/products/spu-");

type EditableSku = {
  key: string;
  id?: number;
  skuCode: string;
  specSummary: string;
  specs: string;
  price: string;
  original: string;
  cost: string;
  stock: string;
  expectedStock?: number;
  threshold: string;
  isActive: boolean;
};

// 草稿键只在本页区分表单行，IP 备用站通过 HTTP 打开时也能新增规格。
let nextSkuDraftKey = 0;

function skuFields(sku?: Sku): EditableSku {
  return {
    key: sku?.id ? String(sku.id) : `draft-${++nextSkuDraftKey}`,
    id: sku?.id,
    skuCode: sku?.skuCode ?? "",
    specSummary: sku?.specSummary ?? "",
    specs: asPairs(sku?.specs ?? {}),
    price: asYuan(sku?.priceCents),
    original: asYuan(sku?.originalPriceCents),
    cost: asYuan(sku?.costCents ?? 0),
    stock: String(sku?.stock ?? 0),
    expectedStock: sku?.stock,
    threshold: String(sku?.lowStockThreshold ?? 10),
    isActive: Boolean(sku?.isActive ?? true),
  };
}

function ImageUploader({
  cover,
  gallery,
  changeCover,
  changeGallery,
  blocked,
  setUploading,
}: {
  cover: string | null;
  gallery: string[];
  changeCover: (url: string | null) => void;
  changeGallery: (value: (current: string[]) => string[]) => void;
  blocked: boolean;
  setUploading: (state: boolean) => void;
}) {
  const upload = useAction();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function receive(files: FileList | null, kind: "cover" | "gallery") {
    if (!files?.length || blocked || upload.busy) return;
    const picked = Array.from(files);
    setUploading(true);
    void upload.run(async () => {
      try {
        if (kind === "gallery" && picked.length + gallery.length > 10) {
          throw new Error("图集最多保存 10 张图片。");
        }
        for (const file of kind === "cover" ? picked.slice(0, 1) : picked) {
          const form = new FormData();
          form.append("image", file);
          const { url } = await api<{ url: string }>("/admin/upload", {
            method: "POST",
            body: form,
          });
          if (!mounted.current) return;
          if (kind === "cover") changeCover(url);
          else changeGallery((current) => [...current, url]);
        }
      } finally {
        if (mounted.current) setUploading(false);
      }
    }, "图片已上传，保存商品后生效。");
  }

  const drop = (event: DragEvent, kind: "cover" | "gallery") => {
    event.preventDefault();
    receive(event.dataTransfer.files, kind);
  };
  const choose = (event: ChangeEvent<HTMLInputElement>, kind: "cover" | "gallery") => {
    receive(event.target.files, kind);
    event.target.value = "";
  };

  return (
    <div className="adc-media-grid">
      <div className="adc-upload-col">
        <div className="adc-media-label">
          <span className="adc-label-title">主图</span>
          <span className="adc-media-hint">用于列表与购物袋</span>
        </div>
        <label
          className="adc-upload"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => drop(event, "cover")}
        >
          {cover ? <img src={cover} alt="当前主图预览" /> : <ImagePlus size={22} strokeWidth={1.6} aria-hidden="true" />}
          <strong>{cover ? "替换主图" : "上传主图"}</strong>
          <small>拖放或点击选择，JPEG / PNG / WebP，≤ 5 MB</small>
          {isPlaceholder(cover) && <small className="adc-upload-placeholder">当前为默认占位图</small>}
          <input
            aria-label="上传主图"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={blocked || upload.busy}
            onChange={(event) => choose(event, "cover")}
          />
        </label>
        {cover && (
          <button
            className="adm-text-btn danger"
            type="button"
            disabled={blocked || upload.busy}
            onClick={() => changeCover(null)}
          >
            移除主图
          </button>
        )}
      </div>

      <div className="adc-upload-col">
        <div className="adc-media-label">
          <span className="adc-label-title">图集</span>
          <span className="adc-media-hint">{gallery.length} / 10 张</span>
        </div>
        <label
          className="adc-upload"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => drop(event, "gallery")}
        >
          <Upload size={20} strokeWidth={1.6} aria-hidden="true" />
          <strong>添加图集图片</strong>
          <small>拖放或点击选择，最多 10 张</small>
          <input
            aria-label="上传图集"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            disabled={blocked || upload.busy || gallery.length >= 10}
            onChange={(event) => choose(event, "gallery")}
          />
        </label>
        {gallery.length > 0 && (
          <div className="adc-gallery">
            {gallery.map((url, index) => (
              <div className="adc-gallery-item" key={url}>
                <img src={url} alt={`图集第 ${index + 1} 张`} loading="lazy" />
                <button
                  className="adc-gallery-del"
                  type="button"
                  aria-label={`移除图集图片 ${index + 1}`}
                  disabled={blocked || upload.busy}
                  onClick={() => changeGallery((current) => current.filter((item) => item !== url))}
                >
                  <X size={12} strokeWidth={1.7} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <Feedback error={upload.error} notice={upload.notice} />
      {upload.busy && (
        <p className="adc-upload-status" role="status">
          正在上传图片…
        </p>
      )}
    </div>
  );
}

function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function ProductForm({
  product,
  expectedProductId,
  categories,
  instance,
  saved,
  failed,
}: {
  product?: Product;
  expectedProductId?: number;
  categories: Category[];
  instance: number;
  saved: (instance: number) => void;
  failed: (instance: number, reason: unknown) => void;
}) {
  const [skus, setSkus] = useState(() =>
    product?.skus.length ? product.skus.map(skuFields) : [skuFields()],
  );
  const [cover, setCover] = useState(product?.coverUrl ?? null);
  const [gallery, setGallery] = useState(product?.gallery ?? []);
  const [uploading, setUploading] = useState(false);
  const action = useAction();
  const stockAction = useAction();
  const identityMismatch = product?.id !== expectedProductId;
  const busy = action.busy || stockAction.busy || uploading || identityMismatch;
  const imagesDirty =
    cover !== (product?.coverUrl ?? null) || gallery.join("\n") !== (product?.gallery ?? []).join("\n");
  const imageState = imagesDirty
    ? product
      ? "图片有改动，保存商品后生效"
      : "图片已上传，保存商品后生效"
    : product
      ? "图片与已保存商品一致"
      : "尚未上传图片";

  function update(key: string, patch: Partial<EditableSku>) {
    setSkus((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identityMismatch) return;
    const targetId = expectedProductId;
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      if (product?.id !== targetId) throw new Error("商品记录已切换，请重新打开后再保存。");
      const body = {
        spuCode: str(form, "spuCode"),
        categoryId: Number(str(form, "categoryId")),
        title: str(form, "title"),
        subtitle: str(form, "subtitle") || null,
        brand: str(form, "brand"),
        status: str(form, "status"),
        description: str(form, "description"),
        attributes: toPairs(str(form, "attributes")),
        coverUrl: cover,
        gallery,
        skus: skus.map((sku) => ({
          id: sku.id,
          skuCode: sku.skuCode,
          specSummary: sku.specSummary,
          specs: toPairs(sku.specs),
          priceCents: toCents(sku.price),
          originalPriceCents: sku.original ? toCents(sku.original) : null,
          costCents: toCents(sku.cost),
          stock: Number(sku.stock),
          expectedStock: sku.expectedStock,
          lowStockThreshold: Number(sku.threshold),
          isActive: sku.isActive,
        })),
      };
      try {
        await api("/admin/products" + (targetId !== undefined ? "/" + targetId : ""), {
          method: targetId !== undefined ? "PUT" : "POST",
          json: body,
        });
        saved(instance);
      } catch (error) {
        failed(instance, error);
        throw error;
      }
    });
  }

  return (
    <form className="adm-editor adc-product-form" onSubmit={submit}>
      <nav className="adc-section-nav" aria-label="商品编辑分区">
        <span className="adc-section-nav-label">编辑内容</span>
        <button type="button" onClick={() => scrollToSection("adc-product-basics")}>
          基本资料
        </button>
        <button type="button" onClick={() => scrollToSection("adc-product-media")}>
          主图和图集
        </button>
        <button type="button" onClick={() => scrollToSection("adc-product-skus")}>
          销售规格
        </button>
      </nav>

      {identityMismatch && (
        <p className="adm-feedback error" role="alert">
          商品记录已切换，请关闭抽屉后重新打开。
        </p>
      )}

      <section className="adc-form-section" id="adc-product-basics" aria-labelledby="adc-basics-title">
        <header className="adc-section-head">
          <span className="adc-step" aria-hidden="true">
            01
          </span>
          <div>
            <h3 id="adc-basics-title">基本资料</h3>
            <p>名称、分类与商品文案；SPU 编号需保持唯一。</p>
          </div>
        </header>
        <fieldset className="adc-fields" aria-label="基本资料" disabled={action.busy}>
          <div className="adc-form-grid">
            <label className="adm-field">
              商品名称
              <input name="title" defaultValue={product?.title} required maxLength={180} />
            </label>
            <label className="adm-field">
              SPU 编号
              <input
                name="spuCode"
                defaultValue={product?.spuCode}
                required
                pattern="[A-Za-z0-9_\-]+"
                maxLength={40}
              />
            </label>
            <label className="adm-field">
              商品分类
              <select name="categoryId" defaultValue={product?.categoryId ?? ""} required>
                <option value="" disabled>
                  选择分类
                </option>
                {categories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.parentId ? "子分类 · " : ""}
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="adm-field">
              品牌
              <input name="brand" required maxLength={80} defaultValue={product?.brand ?? "落木"} />
            </label>
            <label className="adm-field">
              状态
              <select name="status" defaultValue={product?.status ?? "DRAFT"}>
                <Options values={productStatuses} />
              </select>
            </label>
            <label className="adm-field">
              副标题
              <input name="subtitle" defaultValue={product?.subtitle ?? ""} maxLength={255} />
            </label>
            <label className="adm-field span-all">
              商品描述
              <textarea
                name="description"
                rows={3}
                defaultValue={product?.description}
                required
                maxLength={12000}
              />
            </label>
            <label className="adm-field span-all">
              商品属性
              <textarea
                name="attributes"
                rows={2}
                defaultValue={asPairs(product?.attributes ?? {})}
                placeholder="名称=内容，每行一项"
              />
              <small className="adc-field-hint">每行一项，例如「材质=榉木」。</small>
            </label>
          </div>
        </fieldset>
      </section>

      <section className="adc-form-section" id="adc-product-media" aria-labelledby="adc-media-title">
        <header className="adc-section-head">
          <span className="adc-step" aria-hidden="true">
            02
          </span>
          <div>
            <h3 id="adc-media-title">主图和图集</h3>
            <p>主图决定列表缩略图；图集最多保存 10 张。</p>
          </div>
          <span className={"adc-save-state" + (imagesDirty ? " is-dirty" : " is-clean")}>{imageState}</span>
        </header>
        <ImageUploader
          cover={cover}
          gallery={gallery}
          changeCover={setCover}
          changeGallery={setGallery}
          blocked={action.busy}
          setUploading={setUploading}
        />
      </section>

      <section className="adc-form-section" id="adc-product-skus" aria-labelledby="adc-skus-title">
        <header className="adc-section-head">
          <span className="adc-step" aria-hidden="true">
            03
          </span>
          <div>
            <h3 id="adc-skus-title">销售规格</h3>
            <p>{skus.length} 个规格 · 每个规格独立设置价格、库存与预警阈值。</p>
          </div>
          <button
            className="adm-btn compact"
            type="button"
            disabled={busy || skus.length >= 100}
            onClick={() => setSkus((current) => [...current, skuFields()])}
          >
            <Plus size={14} strokeWidth={1.7} aria-hidden="true" /> 添加规格
          </button>
        </header>
        <fieldset className="adc-fields" aria-label="销售规格" disabled={action.busy}>
          {skus.map((sku, index) => {
            const lowStock =
              sku.isActive &&
              sku.stock !== "" &&
              sku.threshold !== "" &&
              Number(sku.stock) <= Number(sku.threshold);
            return (
              <section className="adc-sku" key={sku.key}>
                <header className="adc-sku-head">
                  <div className="adc-sku-title">
                    <span className="adc-sku-code">{sku.skuCode || `新规格 ${index + 1}`}</span>
                    <span className={"adc-sku-state" + (sku.isActive ? " is-on" : " is-off")}>
                      {sku.isActive ? "启用" : "停用"}
                    </span>
                    {lowStock && (
                      <span className="adc-low-pill">
                        库存 {sku.stock} ≤ 阈值 {sku.threshold}
                      </span>
                    )}
                  </div>
                  {sku.id === undefined && skus.length > 1 && (
                    <button
                      className="adm-text-btn danger"
                      type="button"
                      onClick={() => setSkus((current) => current.filter((item) => item.key !== sku.key))}
                    >
                      移除规格
                    </button>
                  )}
                </header>
                <div className="adc-form-grid adc-form-grid--sku">
                  <label className="adm-field">
                    SKU 编号
                    <input
                      value={sku.skuCode}
                      required
                      pattern="[A-Za-z0-9_\-]+"
                      maxLength={40}
                      onChange={(e) => update(sku.key, { skuCode: e.target.value })}
                    />
                  </label>
                  <label className="adm-field">
                    规格名称
                    <input
                      value={sku.specSummary}
                      required
                      maxLength={160}
                      onChange={(e) => update(sku.key, { specSummary: e.target.value })}
                    />
                  </label>
                  <label className="adm-field span-all">
                    规格属性
                    <textarea
                      rows={2}
                      value={sku.specs}
                      placeholder="颜色=岩灰"
                      onChange={(e) => update(sku.key, { specs: e.target.value })}
                    />
                    <small className="adc-field-hint">每行一项，例如「颜色=岩灰」。</small>
                  </label>
                  <label className="adm-field">
                    售价（元）
                    <input
                      type="number"
                      required
                      min={0}
                      step="0.01"
                      value={sku.price}
                      onChange={(e) => update(sku.key, { price: e.target.value })}
                    />
                  </label>
                  <label className="adm-field">
                    原价（元）
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={sku.original}
                      onChange={(e) => update(sku.key, { original: e.target.value })}
                    />
                  </label>
                  <label className="adm-field">
                    成本（元）
                    <input
                      type="number"
                      required
                      min={0}
                      step="0.01"
                      value={sku.cost}
                      onChange={(e) => update(sku.key, { cost: e.target.value })}
                    />
                  </label>
                  <label className="adm-field">
                    可售库存
                    <input
                      type="number"
                      required
                      min={0}
                      step="1"
                      value={sku.stock}
                      onChange={(e) => update(sku.key, { stock: e.target.value })}
                    />
                  </label>
                  <label className="adm-field">
                    预警阈值
                    <input
                      type="number"
                      required
                      min={0}
                      step="1"
                      value={sku.threshold}
                      onChange={(e) => update(sku.key, { threshold: e.target.value })}
                    />
                  </label>
                  <label className="adm-check">
                    <input
                      type="checkbox"
                      checked={sku.isActive}
                      onChange={(e) => update(sku.key, { isActive: e.target.checked })}
                    />
                    <span>启用规格</span>
                  </label>
                </div>
                {product && sku.id !== undefined && (
                  <div className="adc-stock-save">
                    <button
                      className="adm-btn compact"
                      type="button"
                      disabled={
                        busy ||
                        sku.stock === "" ||
                        !Number.isSafeInteger(Number(sku.stock)) ||
                        Number(sku.stock) < 0 ||
                        Number(sku.stock) === sku.expectedStock
                      }
                      onClick={() => {
                        const targetProductId = expectedProductId;
                        if (targetProductId === undefined || product?.id !== targetProductId) return;
                        void stockAction.run(async () => {
                          if (product?.id !== targetProductId) throw new Error("商品记录已切换，请重新打开。");
                          await api(`/admin/products/${targetProductId}/skus/${sku.id}/stock`, {
                            method: "PATCH",
                            json: { stock: Number(sku.stock), expectedStock: sku.expectedStock },
                          });
                          update(sku.key, { expectedStock: Number(sku.stock) });
                        }, `${sku.skuCode} 库存已更新。`);
                      }}
                    >
                      单独保存库存
                    </button>
                    <span className="adc-inline-hint">
                      {stockAction.busy
                        ? "正在保存库存…"
                        : Number(sku.stock) === sku.expectedStock
                          ? "库存未变化。"
                          : "仅提交此规格库存，不改动商品资料。"}
                    </span>
                  </div>
                )}
              </section>
            );
          })}
        </fieldset>
      </section>

      <Feedback error={stockAction.error || action.error} notice={stockAction.notice} />
      <footer className="adm-editor-foot adc-editor-foot">
        <span className="adc-foot-hint">保存商品会一并提交图片与规格；单个规格库存可单独保存。</span>
        <button className="adm-btn primary" disabled={busy}>
          {action.busy ? "正在保存…" : "保存商品"}
        </button>
      </footer>
    </form>
  );
}

export function CatalogPage() {
  const emptyFilters = { keyword: "", categoryId: "", status: "" };
  const [filters, setFilters] = useState(emptyFilters);
  const [draft, setDraft] = useState(emptyFilters);
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const edit = params.get("edit");
  const lowStockOnly = params.get("lowStock") === "1";
  const editId =
    edit && edit !== "new" && /^[1-9]\d*$/.test(edit) && Number.isSafeInteger(Number(edit))
      ? Number(edit)
      : undefined;
  const validEdit = edit === "new" || editId !== undefined;
  const list = useResource<Page<ProductRow>>(
    "/admin/products" +
      query({
        keyword: filters.keyword,
        categoryId: filters.categoryId,
        status: filters.status,
        lowStock: lowStockOnly ? "1" : undefined,
        page,
      }),
    {
      keepPreviousData: true,
    },
  );
  const cat = useResource<Category[]>("/admin/categories");
  const detail = useResource<Product>(editId !== undefined ? "/admin/products/" + editId : null);
  const action = useAction();
  const [lateNotice, setLateNotice] = useState("");
  // 晚到的失败必须使用错误样式，不能以成功提示呈现。
  const [lateError, setLateError] = useState("");
  // 每次 edit 参数变化（含关闭、切换、浏览器前进后退）都生成新的编辑实例标识。
  const editEpoch = useRef(0);
  const editValue = useRef<string | null>(null);
  if (editValue.current !== edit) {
    editValue.current = edit;
    editEpoch.current += 1;
  }
  const editInstance = editEpoch.current;
  const categoryName =
    filters.categoryId &&
    cat.data?.find((item) => String(item.id) === filters.categoryId)?.name;
  const criteria = [
    filters.keyword ? `搜索「${filters.keyword}」` : "",
    filters.categoryId ? `分类 ${categoryName || filters.categoryId}` : "",
    filters.status
      ? `状态 ${productStatuses[filters.status as keyof typeof productStatuses] ?? filters.status}`
      : "",
    lowStockOnly ? "仅看低库存" : "",
  ].filter(Boolean);
  const hasCriteria = criteria.length > 0;

  function open(id: string | number) {
    setLateNotice("");
    setLateError("");
    action.clear();
    setParams((existing) => {
      const next = new URLSearchParams(existing);
      next.set("edit", String(id));
      return next;
    });
  }
  function close() {
    setLateNotice("");
    setLateError("");
    action.clear();
    setParams((existing) => {
      const next = new URLSearchParams(existing);
      next.delete("edit");
      return next;
    });
  }
  function toggleLowStock(checked: boolean) {
    setPage(1);
    setParams((existing) => {
      const next = new URLSearchParams(existing);
      if (checked) next.set("lowStock", "1");
      else next.delete("lowStock");
      return next;
    });
  }
  function clearFilters() {
    setFilters(emptyFilters);
    setDraft(emptyFilters);
    setPage(1);
    setParams((existing) => {
      const next = new URLSearchParams(existing);
      next.delete("lowStock");
      return next;
    });
  }

  return (
    <div className="adc-page adc-page--catalog">
      <PageHead
        title="商品管理"
        meta={
          list.data
            ? `共 ${number(list.data.total)} 件商品 · 标注「样板图」的仍使用默认占位主图`
            : "商品、规格与可售库存"
        }
        action={
          <button type="button" className="adm-btn primary" onClick={() => open("new")}>
            <Plus size={15} strokeWidth={1.7} aria-hidden="true" /> 新增商品
          </button>
        }
      />
      <Feedback error={action.error || lateError} notice={action.notice || lateNotice} />

      <section className="adc-list" aria-label="商品列表">
        <div className="adc-filterbar">
          <FilterForm
            submitLabel="筛选"
            apply={(value) => {
              setPage(1);
              setFilters({
                keyword: value.keyword ?? "",
                categoryId: value.categoryId ?? "",
                status: value.status ?? "",
              });
              setDraft({
                keyword: value.keyword ?? "",
                categoryId: value.categoryId ?? "",
                status: value.status ?? "",
              });
            }}
          >
            <label className="adc-search">
              <Search size={15} strokeWidth={1.7} aria-hidden="true" />
              <input
                name="keyword"
                aria-label="搜索商品"
                placeholder="搜索商品名称或 SPU"
                value={draft.keyword}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, keyword: event.target.value }))
                }
              />
            </label>
            <select
              name="categoryId"
              aria-label="商品分类"
              value={draft.categoryId}
              onChange={(event) =>
                setDraft((current) => ({ ...current, categoryId: event.target.value }))
              }
            >
              <option value="">全部分类</option>
              {cat.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <select
              name="status"
              aria-label="商品状态"
              value={draft.status}
              onChange={(event) =>
                setDraft((current) => ({ ...current, status: event.target.value }))
              }
            >
              <Options values={productStatuses} all="全部状态" />
            </select>
          </FilterForm>
          <label className="adc-low-filter">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(event) => toggleLowStock(event.target.checked)}
            />
            <span>仅看低库存预警</span>
          </label>
        </div>

        <div className="adc-filter-summary">
          <span className="adc-summary-label">当前条件</span>
          <span className="adc-summary-text">
            {hasCriteria ? criteria.join(" · ") : "全部商品 · 按创建时间倒序"}
          </span>
          {hasCriteria && (
            <button type="button" className="adm-text-btn" onClick={clearFilters}>
              清除筛选
            </button>
          )}
          <span className="adc-result-count">
            {list.refreshing
              ? "正在刷新…"
              : list.data
                ? `共 ${number(list.data.total)} 件`
                : list.loading
                  ? "正在统计…"
                  : ""}
          </span>
        </div>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <div className="adc-table">
                <DataTable
                  headers={["商品", "分类", "状态", "起售价", "可售库存", "操作"]}
                  align={["left", "left", "left", "right", "right", "left"]}
                  empty="没有符合条件的商品。可清除筛选或调整关键词后重试。"
                  body={list.data.items.map((item) => [
                    <button
                      type="button"
                      className="adc-product"
                      onClick={() => open(item.id)}
                      aria-label={`编辑商品 ${item.title}`}
                    >
                      <span className="adc-thumb">
                        <ProductPhoto product={item} label />
                      </span>
                      <span className="adc-product-copy">
                        <strong>{item.title}</strong>
                        <small>
                          {item.spuCode}
                          {!item.coverUrl
                            ? " · 未上传主图"
                            : isPlaceholder(item.coverUrl)
                              ? " · 样板图待替换"
                              : " · 已上传主图"}
                        </small>
                      </span>
                    </button>,
                    <span className="adc-cell-text">{item.categoryName}</span>,
                    <Badge value={item.status} />,
                    money(item.minPriceCents),
                    <span className="adc-stock-cell">
                      <strong>{number(item.stock)}</strong>
                      <small>
                        {number(item.skuCount)} 个规格
                        {Number(item.lowStockSkuCount) > 0 && (
                          <span className="adc-low-tag">
                            {" "}
                            · {number(item.lowStockSkuCount)} 个低库存
                          </span>
                        )}
                      </small>
                    </span>,
                    <div className="adm-row-actions adc-actions">
                      <button type="button" className="adm-text-btn" onClick={() => open(item.id)}>
                        编辑
                      </button>
                      <button
                        type="button"
                        className="adm-text-btn"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            await api(`/admin/products/${item.id}/status`, {
                              method: "PATCH",
                              json: { status: item.status === "ON_SALE" ? "OFF_SHELF" : "ON_SALE" },
                            });
                            list.reload();
                          }, "商品状态已更新。")
                        }
                      >
                        {item.status === "ON_SALE" ? "下架" : "上架"}
                      </button>
                      <button
                        type="button"
                        className="adm-text-btn danger"
                        disabled={action.busy}
                        onClick={() => {
                          if (window.confirm(`移除「${item.title}」？历史订单仍保留快照。`)) {
                            void action.run(async () => {
                              await api(`/admin/products/${item.id}`, { method: "DELETE" });
                              if (list.data?.items.length === 1 && page > 1) setPage(page - 1);
                              else list.reload();
                            }, "商品已移除。");
                          }
                        }}
                      >
                        移除
                      </button>
                    </div>,
                  ])}
                />
              </div>
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </section>

      {edit && (
        <Drawer
          key={`${editInstance}:${edit}`}
          size="lg"
          title={edit === "new" ? "新增商品" : "编辑商品"}
          subtitle={
            edit === "new"
              ? "新建商品 · 保存后生成 SPU 记录"
              : detail.data
                ? `${detail.data.spuCode} · ${detail.data.title}`
                : `商品编号 ${editId ?? "—"}`
          }
          close={close}
        >
          <Progress
            loading={validEdit && (cat.loading || detail.loading)}
            error={!validEdit ? "商品编号无效。" : cat.error || detail.error}
            retry={
              validEdit
                ? () => {
                    cat.reload();
                    detail.reload();
                  }
                : undefined
            }
          >
            {validEdit &&
              cat.data &&
              (edit === "new" || (detail.data && detail.data.id === editId)) && (
                <ProductForm
                  key={`${editInstance}:${edit === "new" ? "new" : `product-${detail.data!.id}`}`}
                  product={edit === "new" ? undefined : detail.data}
                  expectedProductId={edit === "new" ? undefined : editId}
                  categories={cat.data}
                  instance={editInstance}
                  saved={(fromInstance) => {
                    if (fromInstance !== editEpoch.current) {
                      // 迟到结果只刷新列表，不关闭当前抽屉，也不重置当前草稿与焦点。
                      setLateNotice("商品已保存；当前编辑未关闭，草稿保持不变。");
                      setLateError("");
                      list.reload();
                      return;
                    }
                    setLateError("");
                    close();
                    setLateNotice("商品已保存。");
                    setPage(1);
                    list.reload();
                  }}
                  failed={(fromInstance, reason) => {
                    if (fromInstance !== editEpoch.current) {
                      setLateNotice("");
                      setLateError(`商品保存失败：${message(reason)}`);
                    }
                  }}
                />
              )}
          </Progress>
        </Drawer>
      )}
    </div>
  );
}

export function CategoriesPage() {
  const list = useResource<Category[]>("/admin/categories");
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  const [lateNotice, setLateNotice] = useState("");
  // 晚到的失败必须使用错误样式，不能以成功提示呈现。
  const [lateError, setLateError] = useState("");
  const [term, setTerm] = useState("");
  const [scope, setScope] = useState<"all" | "active" | "inactive">("all");
  const action = useAction();
  const drawer = useAction();
  const editorEpoch = useRef(0);
  const current = typeof edit === "object" && edit !== null ? edit : undefined;
  const all = list.data ?? [];
  const parents = all.filter((item) => item.parentId === null);
  const childrenOf = (id: number) => all.filter((item) => item.parentId === id);
  const keyword = term.trim().toLowerCase();
  const matches = (item: Category) => {
    const termHit =
      !keyword ||
      item.name.toLowerCase().includes(keyword) ||
      item.slug.toLowerCase().includes(keyword);
    const scopeHit =
      scope === "all" ||
      (scope === "active" ? Boolean(item.isActive) : !Boolean(item.isActive));
    return termHit && scopeHit;
  };
  const filtering = Boolean(keyword) || scope !== "all";
  const groups = parents.flatMap((parent) => {
    const children = childrenOf(parent.id);
    const parentMatches = matches(parent);
    const shownChildren = filtering ? children.filter(matches) : children;
    if (!parentMatches && shownChildren.length === 0) return [];
    return [{ parent, children: shownChildren }];
  });
  const visibleCount = groups.reduce((total, group) => total + 1 + group.children.length, 0);

  function openEditor(value: Category | "new") {
    editorEpoch.current += 1;
    setLateNotice("");
    setLateError("");
    action.clear();
    setEdit(value);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const instance = editorEpoch.current;
    void drawer.run(async () => {
      await api("/admin/categories" + (current ? "/" + current.id : ""), {
        method: current ? "PUT" : "POST",
        json: {
          name: str(form, "name"),
          slug: str(form, "slug"),
          parentId: str(form, "parentId") ? Number(str(form, "parentId")) : null,
          sortOrder: Number(str(form, "sortOrder")),
          isActive: form.has("isActive"),
        },
      });
      if (instance === editorEpoch.current) {
        setLateNotice(current ? "分类已更新。" : "分类已创建。");
        setLateError("");
        setEdit(null);
      } else {
        setLateNotice("分类已保存；当前编辑未关闭。");
      }
      list.reload();
    });
  }

  function row(item: Category, depth: 0 | 1, childCount: number) {
    const parent = item.parentId ? all.find((entry) => entry.id === item.parentId) : undefined;
    const deleteBlocker = item.canDelete
      ? ""
      : item.deleteBlockedReason ?? "存在关联，不能删除";
    return [
      <span className={"adc-cat-cell" + (depth === 1 ? " is-child" : "")}>
        <button type="button" className="adc-cat-name" onClick={() => openEditor(item)}>
          {item.name}
        </button>
        <small>
          {depth === 1
            ? `上级：${parent?.name ?? "—"}`
            : `一级分类${childCount > 0 ? ` · ${number(childCount)} 个子分类` : ""}`}
        </small>
      </span>,
      <code className="adc-code">{item.slug}</code>,
      number(item.productCount),
      number(item.sortOrder),
      <span className="adc-state-cell">
        <Badge value={item.isActive ? "ENABLED" : "SUSPENDED"} />
        {depth === 1 && parent && !parent.isActive && <small>上级已停用</small>}
      </span>,
      <div className="adm-row-actions adc-actions adc-actions--wrap">
        <button type="button" className="adm-text-btn" onClick={() => openEditor(item)}>
          编辑
        </button>
        <button
          type="button"
          className="adm-text-btn"
          disabled={action.busy}
          onClick={() =>
            void action.run(async () => {
              await api(`/admin/categories/${item.id}`, {
                method: "PUT",
                json: {
                  name: item.name,
                  slug: item.slug,
                  parentId: item.parentId,
                  sortOrder: item.sortOrder,
                  isActive: !Boolean(item.isActive),
                },
              });
              list.reload();
            }, item.isActive ? "分类已停用。" : "分类已启用。")
          }
        >
          {item.isActive ? "停用" : "启用"}
        </button>
        <button
          type="button"
          className="adm-text-btn danger"
          disabled={action.busy || !item.canDelete}
          title={deleteBlocker ? `${deleteBlocker}，不能删除；可先停用` : `删除分类「${item.name}」`}
          onClick={() => {
            if (!item.canDelete) return;
            if (window.confirm(`删除分类「${item.name}」？此操作不可撤销。`)) {
              void action.run(async () => {
                try {
                  await api(`/admin/categories/${item.id}`, { method: "DELETE" });
                } catch (error) {
                  if (error instanceof ApiError && error.code === "CATEGORY_IN_USE") {
                    await list.reload();
                    throw new Error("分类已有关联，已刷新列表；可先停用该分类。");
                  }
                  throw error;
                }
                await list.reload();
              }, "分类已删除。");
            }
          }}
        >
          删除
        </button>
        {deleteBlocker && <span className="adc-action-note">{deleteBlocker}，不可删除，可停用</span>}
      </div>,
    ];
  }

  const rows = groups.flatMap(({ parent, children }) => [
    row(parent, 0, childrenOf(parent.id).length),
    ...children.map((child) => row(child, 1, 0)),
  ]);
  const activeCount = all.filter((item) => Boolean(item.isActive)).length;
  const childCount = all.filter((item) => item.parentId !== null).length;
  const hasChildren = Boolean(current && all.some((item) => item.parentId === current.id));

  return (
    <div className="adc-page adc-page--categories">
      <PageHead
        title="商品分类"
        meta={
          list.data
            ? `共 ${number(all.length)} 个分类 · 一级 ${number(parents.length)} · 二级 ${number(childCount)}`
            : "两级分类与前台目录顺序"
        }
        action={
          <button type="button" className="adm-btn primary" onClick={() => openEditor("new")}>
            <Plus size={15} strokeWidth={1.7} aria-hidden="true" /> 新增分类
          </button>
        }
      />
      <Feedback error={action.error || lateError} notice={action.notice || lateNotice} />

      <section className="adc-list" aria-label="分类列表">
        <div className="adc-filterbar">
          <label className="adc-search">
            <Search size={15} strokeWidth={1.7} aria-hidden="true" />
            <input
              aria-label="搜索分类"
              placeholder="搜索分类名称或标识"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
            />
          </label>
          <select
            aria-label="分类状态"
            value={scope}
            onChange={(event) => setScope(event.target.value as "all" | "active" | "inactive")}
          >
            <option value="all">全部状态</option>
            <option value="active">已启用</option>
            <option value="inactive">已停用</option>
          </select>
          {(keyword || scope !== "all") && (
            <button
              type="button"
              className="adm-text-btn"
              onClick={() => {
                setTerm("");
                setScope("all");
              }}
            >
              清除筛选
            </button>
          )}
          <span className="adc-result-count">
            {filtering ? `显示 ${number(visibleCount)} 个` : `共 ${number(all.length)} 个`}
          </span>
        </div>

        <div className="adc-filter-summary">
          <span className="adc-summary-label">当前条件</span>
          <span className="adc-summary-text">
            {[keyword ? `搜索「${term.trim()}」` : "", scope === "active" ? "仅已启用" : scope === "inactive" ? "仅已停用" : ""]
              .filter(Boolean)
              .join(" · ") || "全部分类 · 按排序与层级展示"}
          </span>
          <span className="adc-result-count">启用 {number(activeCount)} 个</span>
        </div>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <div className="adc-table">
                <DataTable
                  headers={["分类名称", "标识", "商品数", "排序", "状态", "操作"]}
                  align={["left", "left", "right", "right", "left", "left"]}
                  empty="没有符合条件的分类。可清除筛选后查看全部。"
                  body={rows}
                />
              </div>
              <div className="adc-list-foot">
                <span>
                  共 {number(all.length)} 个分类 · 一级 {number(parents.length)} 个 · 二级 {number(childCount)} 个
                </span>
                <span>列表按上级分类与显示顺序排列</span>
              </div>
            </>
          )}
        </Progress>
      </section>

      {edit && (
        <Drawer
          key={current?.id ?? "new"}
          size="sm"
          title={current ? "编辑分类" : "新增分类"}
          subtitle={
            current
              ? `分类 #${current.id} · ${current.parentId ? "二级分类" : "一级分类"}`
              : "新建分类 · 最多两级"
          }
          close={() => setEdit(null)}
        >
          <form className="adm-editor adc-simple-form" onSubmit={save}>
            <div className="adm-form-grid">
              <label className="adm-field">
                分类名称
                <input name="name" defaultValue={current?.name} required maxLength={80} />
              </label>
              <label className="adm-field">
                分类标识
                <input
                  name="slug"
                  defaultValue={current?.slug}
                  required
                  pattern="[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*"
                  maxLength={100}
                />
                <small className="adc-field-hint">小写字母、数字与连字符，例如 stationery-books。</small>
              </label>
              <label className="adm-field">
                上级分类
                <select name="parentId" defaultValue={current?.parentId ?? ""} disabled={hasChildren}>
                  <option value="">一级分类</option>
                  {parents
                    .filter((item) => item.id !== current?.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
                {hasChildren && (
                  <small className="adc-field-hint">
                    该分类下已有子分类，只能保留为一级分类。
                  </small>
                )}
              </label>
              <label className="adm-field">
                显示顺序
                <input name="sortOrder" type="number" required defaultValue={current?.sortOrder ?? 0} />
                <small className="adc-field-hint">数字越小越靠前，同级按此排序。</small>
              </label>
              <label className="adm-check">
                <input
                  name="isActive"
                  type="checkbox"
                  defaultChecked={Boolean(current?.isActive ?? true)}
                />
                <span>启用分类</span>
              </label>
            </div>
            <Feedback error={drawer.error} />
            <footer className="adm-editor-foot adc-editor-foot">
              <span className="adc-foot-hint">停用后前台目录不再展示该分类，已有商品不会被下架。</span>
              <button className="adm-btn primary" disabled={drawer.busy}>
                {drawer.busy ? "正在保存…" : "保存分类"}
              </button>
            </footer>
          </form>
        </Drawer>
      )}
    </div>
  );
}

type Coupon = {
  id: number;
  code: string;
  title: string;
  discountType: "FIXED" | "PERCENT";
  discountValue: number;
  minOrderCents: number;
  maxDiscountCents: number | null;
  totalQuota: number | null;
  usedCount: number;
  startsAt: string;
  endsAt: string;
  isActive: number;
};

const shanghaiTime = (value: string | number) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date(value))
    .replace(" ", "T");

const couponMoment = (value: string) => shanghaiTime(value).replace("T", " ");

function couponStage(item: Coupon) {
  if (!item.isActive) return "已停用";
  const now = Date.now();
  if (now < Date.parse(item.startsAt)) return "未开始";
  if (now >= Date.parse(item.endsAt)) return "已结束";
  return "进行中";
}

function couponToggleBody(item: Coupon) {
  return {
    code: item.code,
    title: item.title,
    discountType: item.discountType,
    discountValue: item.discountValue,
    minOrderCents: item.minOrderCents,
    maxDiscountCents: item.maxDiscountCents,
    totalQuota: item.totalQuota,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    isActive: !Boolean(item.isActive),
  };
}

function CouponForm({
  coupon,
  instance,
  saved,
  failed,
}: {
  coupon?: Coupon;
  instance: number;
  saved: (instance: number) => void;
  failed: (instance: number, reason: unknown) => void;
}) {
  const [type, setType] = useState<Coupon["discountType"]>(coupon?.discountType ?? "FIXED");
  const [amount, setAmount] = useState(() =>
    coupon
      ? coupon.discountType === "FIXED"
        ? asYuan(coupon.discountValue)
        : String(coupon.discountValue)
      : "",
  );
  const [minOrder, setMinOrder] = useState(asYuan(coupon?.minOrderCents ?? 0));
  const [maxDiscount, setMaxDiscount] = useState(asYuan(coupon?.maxDiscountCents));
  const action = useAction();

  const amountNumber = Number(amount);
  const amountValid =
    amount.trim() !== "" &&
    Number.isFinite(amountNumber) &&
    amountNumber >= (type === "FIXED" ? 0.01 : 1) &&
    (type === "FIXED" || amountNumber <= 100);
  const minCents = Math.round((Number(minOrder) || 0) * 100);
  const capCents =
    maxDiscount.trim() !== "" && Number.isFinite(Number(maxDiscount))
      ? Math.round(Number(maxDiscount) * 100)
      : null;
  const previewCoupon: Coupon = {
    id: 0,
    code: "",
    title: "",
    discountType: type,
    discountValue: amountValid ? (type === "FIXED" ? Math.round(amountNumber * 100) : amountNumber) : 0,
    minOrderCents: minCents,
    maxDiscountCents: capCents,
    totalQuota: null,
    usedCount: 0,
    startsAt: "",
    endsAt: "",
    isActive: 1,
  };
  const sampleCents = Math.max(minCents, 10000);
  const rawDiscount = amountValid
    ? type === "FIXED"
      ? Math.round(amountNumber * 100)
      : Math.round((sampleCents * amountNumber) / 100)
    : 0;
  const sampleDiscount = capCents === null ? rawDiscount : Math.min(rawDiscount, capCents);
  const samplePayable = Math.max(0, sampleCents - sampleDiscount);

  function pickType(next: Coupon["discountType"]) {
    if (next === type) return;
    setType(next);
    setAmount("");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const cap = str(form, "maxDiscountCents");
      const quota = str(form, "totalQuota");
      try {
        await api("/admin/coupons" + (coupon ? "/" + coupon.id : ""), {
          method: coupon ? "PUT" : "POST",
          json: {
            code: str(form, "code"),
            title: str(form, "title"),
            discountType: type,
            discountValue:
              type === "FIXED" ? toCents(str(form, "amount")) : Number(str(form, "amount")),
            minOrderCents: toCents(str(form, "minOrderCents")),
            maxDiscountCents: cap ? toCents(cap) : null,
            totalQuota: quota ? Number(quota) : null,
            startsAt: new Date(str(form, "startsAt") + "+08:00").toISOString(),
            endsAt: new Date(str(form, "endsAt") + "+08:00").toISOString(),
            isActive: form.has("isActive"),
          },
        });
        saved(instance);
      } catch (error) {
        failed(instance, error);
        throw error;
      }
    });
  }

  return (
    <form className="adm-editor adc-simple-form" onSubmit={submit}>
      <div className="adm-form-grid">
        <label className="adm-field">
          优惠券标题
          <input name="title" required maxLength={100} defaultValue={coupon?.title} />
        </label>
        <label className="adm-field">
          优惠码
          <input
            name="code"
            required
            maxLength={40}
            pattern="[A-Za-z0-9_\-]+"
            defaultValue={coupon?.code}
          />
          <small className="adc-field-hint">用于结算输入，保存后不可与已有券重复。</small>
        </label>
        <fieldset className="adc-type-group">
          <legend>优惠类型</legend>
          <div className="adc-type-options">
            <label className={type === "FIXED" ? "adc-type-option is-active" : "adc-type-option"}>
              <input
                type="radio"
                name="discountType"
                value="FIXED"
                checked={type === "FIXED"}
                onChange={() => pickType("FIXED")}
              />
              <span>
                <strong>固定减免</strong>
                <small>按元直接减，例如减 ¥50</small>
              </span>
            </label>
            <label className={type === "PERCENT" ? "adc-type-option is-active" : "adc-type-option"}>
              <input
                type="radio"
                name="discountType"
                value="PERCENT"
                checked={type === "PERCENT"}
                onChange={() => pickType("PERCENT")}
              />
              <span>
                <strong>百分比减免</strong>
                <small>按比例减，5% 即 95 折</small>
              </span>
            </label>
          </div>
        </fieldset>
        <label className="adm-field">
          {type === "FIXED" ? "减免金额" : "减免比例"}
          <span className="adc-input-suffix">
            <input
              name="amount"
              type="number"
              required
              min={type === "FIXED" ? 0.01 : 1}
              step={type === "FIXED" ? "0.01" : "1"}
              max={type === "FIXED" ? undefined : 100}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <span aria-hidden="true">{type === "FIXED" ? "元" : "%"}</span>
          </span>
          <small className="adc-field-hint">
            {type === "FIXED"
              ? "按元填写，最多两位小数。"
              : "填写 1–100 的整数；5 表示减 5%，即 95 折。"}
          </small>
        </label>
        <label className="adm-field">
          最低消费
          <span className="adc-input-suffix">
            <input
              name="minOrderCents"
              type="number"
              required
              min="0"
              step="0.01"
              value={minOrder}
              onChange={(event) => setMinOrder(event.target.value)}
            />
            <span aria-hidden="true">元</span>
          </span>
          <small className="adc-field-hint">0 表示无门槛。</small>
        </label>
        <label className="adm-field">
          最高减免
          <span className="adc-input-suffix">
            <input
              name="maxDiscountCents"
              type="number"
              min="0"
              step="0.01"
              placeholder="留空不设上限"
              value={maxDiscount}
              onChange={(event) => setMaxDiscount(event.target.value)}
            />
            <span aria-hidden="true">元</span>
          </span>
          <small className="adc-field-hint">百分比减免建议填写；留空表示不设上限。</small>
        </label>
        <label className="adm-field">
          总名额
          <input
            name="totalQuota"
            type="number"
            min={coupon?.usedCount ?? 0}
            placeholder="留空不限"
            defaultValue={coupon?.totalQuota ?? ""}
          />
          <small className="adc-field-hint">
            留空不限额；已核销 {number(coupon?.usedCount ?? 0)} 张，名额不能少于已核销数量。
          </small>
        </label>
        <label className="adm-field">
          开始时间（北京时间）
          <input
            name="startsAt"
            type="datetime-local"
            required
            defaultValue={shanghaiTime(coupon?.startsAt ?? Date.now())}
          />
          <small className="adc-field-hint">按北京时间保存与展示。</small>
        </label>
        <label className="adm-field">
          结束时间（北京时间）
          <input
            name="endsAt"
            type="datetime-local"
            required
            defaultValue={shanghaiTime(coupon?.endsAt ?? Date.now() + 30 * 86_400_000)}
          />
          <small className="adc-field-hint">必须晚于开始时间。</small>
        </label>
        <label className="adm-check">
          <input
            name="isActive"
            type="checkbox"
            defaultChecked={Boolean(coupon?.isActive ?? true)}
          />
          <span>启用优惠券</span>
        </label>
      </div>

      <section className="adc-coupon-preview" aria-live="polite" aria-labelledby="adc-preview-title">
        <div className="adc-preview-head">
          <h3 id="adc-preview-title">前台文案预览</h3>
          <span>与首页、购物袋、结算展示一致</span>
        </div>
        {amountValid ? (
          <>
            <strong className="adc-preview-rule">{couponValue(previewCoupon)}</strong>
            <p className="adc-preview-line">
              {type === "PERCENT" ? `减 ${number(amountNumber)}%` : "固定减免"}
              {minCents > 0 ? ` · 满 ${money(minCents).replace(/\.00$/, "")} 可用` : " · 无门槛"}
              {capCents !== null ? ` · 最高减 ${money(capCents)}` : ""}
            </p>
            <p className="adc-preview-example">
              示例：订单 {money(sampleCents)}，减 {money(sampleDiscount)}，应付{" "}
              {money(samplePayable)}。
            </p>
          </>
        ) : (
          <p className="adc-preview-empty">
            填写有效的减免金额或比例后，这里会显示与前台一致的优惠文案。
          </p>
        )}
      </section>

      <Feedback error={action.error} />
      <footer className="adm-editor-foot adc-editor-foot">
        <span className="adc-foot-hint">保存后立即生效；时间按北京时间提交。</span>
        <button className="adm-btn primary" disabled={action.busy}>
          {action.busy ? "正在保存…" : "保存优惠券"}
        </button>
      </footer>
    </form>
  );
}

export function CouponsPage() {
  const list = useResource<Coupon[]>("/admin/coupons");
  const [edit, setEdit] = useState<Coupon | "new" | null>(null);
  const [lateNotice, setLateNotice] = useState("");
  // 晚到的失败必须使用错误样式，不能以成功提示呈现。
  const [lateError, setLateError] = useState("");
  const [term, setTerm] = useState("");
  const [scope, setScope] = useState<"all" | "active" | "inactive">("all");
  const action = useAction();
  const editorEpoch = useRef(0);
  const all = list.data ?? [];
  const keyword = term.trim().toLowerCase();
  const filtered = all.filter((item) => {
    const termHit =
      !keyword ||
      item.title.toLowerCase().includes(keyword) ||
      item.code.toLowerCase().includes(keyword);
    const scopeHit =
      scope === "all" ||
      (scope === "active" ? Boolean(item.isActive) : !Boolean(item.isActive));
    return termHit && scopeHit;
  });
  const activeCount = all.filter((item) => Boolean(item.isActive)).length;
  const filtering = Boolean(keyword) || scope !== "all";

  function openEditor(value: Coupon | "new") {
    editorEpoch.current += 1;
    setLateNotice("");
    setLateError("");
    action.clear();
    setEdit(value);
  }

  return (
    <div className="adc-page adc-page--coupons">
      <PageHead
        title="优惠券"
        meta={
          list.data
            ? `共 ${number(all.length)} 张优惠券 · 启用 ${number(activeCount)} 张 · 时间均为北京时间`
            : "满减规则、有效时段与核销名额"
        }
        action={
          <button type="button" className="adm-btn primary" onClick={() => openEditor("new")}>
            <Plus size={15} strokeWidth={1.7} aria-hidden="true" /> 新增优惠券
          </button>
        }
      />
      <Feedback error={action.error || lateError} notice={action.notice || lateNotice} />

      <section className="adc-list" aria-label="优惠券列表">
        <div className="adc-filterbar">
          <label className="adc-search">
            <Search size={15} strokeWidth={1.7} aria-hidden="true" />
            <input
              aria-label="搜索优惠券"
              placeholder="搜索券名或优惠码"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
            />
          </label>
          <select
            aria-label="优惠券状态"
            value={scope}
            onChange={(event) => setScope(event.target.value as "all" | "active" | "inactive")}
          >
            <option value="all">全部状态</option>
            <option value="active">已启用</option>
            <option value="inactive">已停用</option>
          </select>
          {filtering && (
            <button
              type="button"
              className="adm-text-btn"
              onClick={() => {
                setTerm("");
                setScope("all");
              }}
            >
              清除筛选
            </button>
          )}
          <span className="adc-result-count">
            {filtering ? `显示 ${number(filtered.length)} 张` : `共 ${number(all.length)} 张`}
          </span>
        </div>

        <div className="adc-filter-summary">
          <span className="adc-summary-label">当前条件</span>
          <span className="adc-summary-text">
            {[keyword ? `搜索「${term.trim()}」` : "", scope === "active" ? "仅已启用" : scope === "inactive" ? "仅已停用" : ""]
              .filter(Boolean)
              .join(" · ") || "全部优惠券 · 按创建时间倒序"}
          </span>
          <span className="adc-result-count">启用 {number(activeCount)} 张</span>
        </div>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <div className="adc-table">
                <DataTable
                  headers={["优惠券", "减免规则", "最低消费", "核销 / 名额", "有效期", "状态", "操作"]}
                  align={["left", "left", "right", "right", "left", "left", "left"]}
                  empty="没有符合条件的优惠券。可清除筛选后查看全部。"
                  body={filtered.map((item) => [
                    <span className="adc-coupon-cell">
                      <strong>{item.title}</strong>
                      <small className="adc-code">{item.code}</small>
                    </span>,
                    <span className="adc-rule-cell">
                      <strong>{couponValue(item)}</strong>
                      <small>
                        {item.discountType === "PERCENT"
                          ? `减 ${number(item.discountValue)}%`
                          : "固定减免"}
                        {item.maxDiscountCents !== null
                          ? ` · 最高减 ${money(item.maxDiscountCents)}`
                          : ""}
                      </small>
                    </span>,
                    item.minOrderCents > 0 ? money(item.minOrderCents) : "无门槛",
                    <span className="adc-quota-cell">
                      <strong>
                        {number(item.usedCount)} / {item.totalQuota === null ? "不限" : number(item.totalQuota)}
                      </strong>
                      <small>
                        {item.totalQuota === null
                          ? "不限额"
                          : `剩余 ${number(Math.max(0, item.totalQuota - item.usedCount))} 张`}
                      </small>
                    </span>,
                    <span className="adc-period-cell">
                      <span>{couponMoment(item.startsAt)}</span>
                      <span>至 {couponMoment(item.endsAt)}</span>
                    </span>,
                    <span className="adc-state-cell">
                      <Badge value={item.isActive ? "ENABLED" : "SUSPENDED"} />
                      <small>{couponStage(item)}</small>
                    </span>,
                    <div className="adm-row-actions adc-actions">
                      <button type="button" className="adm-text-btn" onClick={() => openEditor(item)}>
                        编辑
                      </button>
                      <button
                        type="button"
                        className="adm-text-btn"
                        disabled={action.busy}
                        onClick={() =>
                          void action.run(async () => {
                            await api(`/admin/coupons/${item.id}`, {
                              method: "PUT",
                              json: couponToggleBody(item),
                            });
                            list.reload();
                          }, item.isActive ? "优惠券已停用。" : "优惠券已启用。")
                        }
                      >
                        {item.isActive ? "停用" : "启用"}
                      </button>
                      <button
                        type="button"
                        className="adm-text-btn danger"
                        disabled={action.busy}
                        onClick={() => {
                          if (window.confirm(`移除优惠券「${item.code}」？关联过订单的券将停用。`)) {
                            void action.run(async () => {
                              await api(`/admin/coupons/${item.id}`, { method: "DELETE" });
                              list.reload();
                            }, "优惠券已处理。");
                          }
                        }}
                      >
                        移除
                      </button>
                    </div>,
                  ])}
                />
              </div>
              <div className="adc-list-foot">
                <span>
                  共 {number(all.length)} 张 · 启用 {number(activeCount)} 张 · 停用{" "}
                  {number(all.length - activeCount)} 张
                </span>
                <span>减免计算与商城前台使用同一套规则</span>
              </div>
            </>
          )}
        </Progress>
      </section>

      {edit && (
        <Drawer
          key={editorEpoch.current + ":" + (edit === "new" ? "new" : `coupon-${edit.id}`)}
          size="sm"
          title={edit === "new" ? "新增优惠券" : "编辑优惠券"}
          subtitle={
            edit === "new"
              ? "新建优惠券 · 时间按北京时间保存"
              : `${edit.code} · ${edit.isActive ? "启用中" : "已停用"}`
          }
          close={() => setEdit(null)}
        >
          <CouponForm
            key={editorEpoch.current + ":" + (edit === "new" ? "new" : `coupon-${edit.id}`)}
            coupon={edit === "new" ? undefined : edit}
            instance={editorEpoch.current}
            saved={(fromInstance) => {
              if (fromInstance !== editorEpoch.current) {
                setLateNotice("优惠券已保存；当前编辑未关闭，草稿保持不变。");
                setLateError("");
                list.reload();
                return;
              }
              setLateNotice("优惠券已保存。");
              setLateError("");
              setEdit(null);
              list.reload();
            }}
            failed={(fromInstance, reason) => {
              if (fromInstance !== editorEpoch.current) {
                setLateNotice("");
                setLateError(`优惠券保存失败：${message(reason)}`);
              }
            }}
          />
        </Drawer>
      )}
    </div>
  );
}

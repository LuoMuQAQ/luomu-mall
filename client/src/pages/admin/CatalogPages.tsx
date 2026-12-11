import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, FormEvent } from "react";
import { ImagePlus, Plus, Upload, X } from "lucide-react";
import { useSearchParams } from "react-router";
import { api, message, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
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
  Thumbnail,
} from "./ui";

interface Category {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  sortOrder: number;
  isActive: boolean | number;
  productCount: number;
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

function skuFields(sku?: Sku): EditableSku {
  return {
    key: sku?.id ? String(sku.id) : crypto.randomUUID(),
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
    <fieldset className="adm-fieldset">
      <legend>商品图片</legend>
      <div className="adm-form-grid">
        <div className="adm-upload-col">
          <span className="adm-label-title">主图</span>
          <label
            className="adm-upload"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => drop(event, "cover")}
          >
            {cover ? <img src={cover} alt="当前主图" /> : <ImagePlus size={22} />}
            <span>{cover ? "拖放或点击替换主图" : "拖放或点击上传主图"}</span>
            {isPlaceholder(cover) && <small>当前为本地占位图</small>}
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
              className="adm-text-btn"
              type="button"
              disabled={blocked || upload.busy}
              onClick={() => changeCover(null)}
            >
              移除主图
            </button>
          )}
        </div>

        <div className="adm-upload-col">
          <span className="adm-label-title">多图画廊 · {gallery.length}/10</span>
          <label
            className="adm-upload"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => drop(event, "gallery")}
          >
            <Upload size={20} />
            <span>拖放或点击添加图集</span>
            <small>JPEG、PNG、WebP，单张 ≤ 5 MB</small>
            <input
              aria-label="上传图集"
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              disabled={blocked || upload.busy}
              onChange={(event) => choose(event, "gallery")}
            />
          </label>
          {gallery.length > 0 && (
            <div className="adm-gallery">
              {gallery.map((url, index) => (
                <div key={url}>
                  <Thumbnail src={url} />
                  <button
                    className="adm-icon-btn adm-gallery-del"
                    type="button"
                    aria-label={`移除图集图片 ${index + 1}`}
                    disabled={blocked || upload.busy}
                    onClick={() => changeGallery((current) => current.filter((item) => item !== url))}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <Feedback error={upload.error} notice={upload.notice} />
      {upload.busy && <p role="status">正在上传图片…</p>}
    </fieldset>
  );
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
    <form className="adm-editor" onSubmit={submit}>
      <fieldset className="adm-fieldset" disabled={action.busy}>
        <legend>基本资料</legend>
        <div className="adm-form-grid">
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
          </label>
        </div>
      </fieldset>

      <ImageUploader
        cover={cover}
        gallery={gallery}
        changeCover={setCover}
        changeGallery={setGallery}
        blocked={action.busy}
        setUploading={setUploading}
      />

      <fieldset className="adm-fieldset" disabled={action.busy}>
        <legend>销售规格（SKU）</legend>
        {skus.map((sku, index) => (
          <section className="adm-sku-block" key={sku.key}>
            <header>
              <strong>
                {sku.skuCode || `新规格 ${index + 1}`}
                {sku.isActive &&
                  sku.stock !== "" &&
                  sku.threshold !== "" &&
                  Number(sku.stock) <= Number(sku.threshold) && (
                    <span className="adm-low-pill">低库存（≤ 阈值 {sku.threshold}）</span>
                  )}
              </strong>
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
            <div className="adm-form-grid">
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
              <button
                className="adm-btn compact adm-sku-save"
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
            )}
          </section>
        ))}
        <button
          className="adm-btn compact"
          type="button"
          disabled={skus.length >= 100}
          onClick={() => setSkus((current) => [...current, skuFields()])}
        >
          <Plus size={15} /> 添加规格
        </button>
      </fieldset>

      <Feedback error={stockAction.error || action.error} notice={stockAction.notice} />
      <footer className="adm-editor-foot">
        <button className="adm-btn primary" disabled={busy}>
          {action.busy ? "正在保存…" : "保存商品"}
        </button>
      </footer>
    </form>
  );
}

export function CatalogPage() {
  const [filters, setFilters] = useState<Record<string, string>>({});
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
    "/admin/products" + query({ ...filters, lowStock: lowStockOnly ? "1" : undefined, page }),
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

  function open(id: string | number) {
    setLateNotice("");
    setLateError("");
    setParams((existing) => {
      const next = new URLSearchParams(existing);
      next.set("edit", String(id));
      return next;
    });
  }
  function close() {
    setLateNotice("");
    setLateError("");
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

  return (
    <>
      <PageHead
        title="商品管理"
        description="维护商品 SPU、多规格 SKU、可售库存与实物图片。"
        action={
          <button type="button" className="adm-btn primary" onClick={() => open("new")}>
            <Plus size={15} /> 新增商品
          </button>
        }
      />
      <Feedback error={action.error || lateError} notice={action.notice || lateNotice} />
      <div className="adm-surface">
        <div className="adm-split-bar">
          <FilterForm
            apply={(value) => {
              setPage(1);
              setFilters(value);
            }}
          >
            <input name="keyword" aria-label="搜索商品" placeholder="搜索商品名称或 SPU" />
            <select name="categoryId" aria-label="商品分类">
              <option value="">全部分类</option>
              {cat.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <select name="status" aria-label="商品状态">
              <Options values={productStatuses} all="全部状态" />
            </select>
          </FilterForm>
          <label className="adm-check adm-low-filter">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(event) => toggleLowStock(event.target.checked)}
            />
            <span>仅看低库存预警</span>
          </label>
        </div>

        <Progress {...list} retry={list.reload}>
          {list.data && (
            <>
              <DataTable
                headers={["商品", "分类", "状态", "起售价", "在售库存", "操作"]}
                align={["left", "left", "left", "right", "right", "left"]}
                body={list.data.items.map((item) => [
                  <button
                    type="button"
                    className="adm-item-cell"
                    onClick={() => open(item.id)}
                  >
                    <Thumbnail src={item.coverUrl} />
                    <span>
                      <strong>{item.title}</strong>
                      <small>
                        {item.spuCode}
                        {isPlaceholder(item.coverUrl) ? " · 占位图待替换" : ""}
                      </small>
                    </span>
                  </button>,
                  item.categoryName,
                  <Badge value={item.status} />,
                  money(item.minPriceCents),
                  <span>
                    {number(item.stock)}
                    <small>
                      {number(item.skuCount)} 个规格
                      {Number(item.lowStockSkuCount) > 0 && (
                        <span className="adm-low-tag">
                          {" "}
                          · {number(item.lowStockSkuCount)} 个低库存
                        </span>
                      )}
                    </small>
                  </span>,
                  <div className="adm-row-actions">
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
              <Paging result={list.data} setPage={setPage} />
            </>
          )}
        </Progress>
      </div>

      {edit && (
        <Drawer
          key={`${editInstance}:${edit}`}
          title={edit === "new" ? "新增商品" : "编辑商品"}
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
                    close();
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
    </>
  );
}

export function CategoriesPage() {
  const list = useResource<Category[]>("/admin/categories");
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  const [lateNotice, setLateNotice] = useState("");
  // 晚到的失败必须使用错误样式，不能以成功提示呈现。
  const [lateError, setLateError] = useState("");
  const action = useAction();
  const drawer = useAction();
  const editorEpoch = useRef(0);
  const current = typeof edit === "object" && edit !== null ? edit : undefined;

  function openEditor(value: Category | "new") {
    editorEpoch.current += 1;
    setLateNotice("");
    setLateError("");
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
      if (instance === editorEpoch.current) setEdit(null);
      else setLateNotice("分类已保存；当前编辑未关闭。");
      list.reload();
    });
  }

  return (
    <>
      <PageHead
        title="商品分类"
        description="维护两级商品分类与前台目录展示顺序。"
        action={
          <button type="button" className="adm-btn primary" onClick={() => openEditor("new")}>
            <Plus size={15} /> 新增分类
          </button>
        }
      />
      <Feedback error={action.error || lateError} notice={action.notice || lateNotice} />
      <Progress {...list} retry={list.reload}>
        {list.data && (
          <div className="adm-surface">
            <DataTable
              headers={["分类名称", "标识", "层级", "商品数", "排序", "状态", "操作"]}
              align={["left", "left", "center", "right", "right", "left", "left"]}
              body={list.data.map((item) => [
                <strong className={item.parentId ? "adm-child-cat" : ""}>{item.name}</strong>,
                item.slug,
                item.parentId
                  ? list.data?.find((parent) => parent.id === item.parentId)?.name ?? "二级"
                  : "一级",
                number(item.productCount),
                number(item.sortOrder),
                <Badge value={item.isActive ? "ACTIVE" : "DISABLED"} />,
                <div className="adm-row-actions">
                  <button type="button" className="adm-text-btn" onClick={() => openEditor(item)}>
                    编辑
                  </button>
                  <button
                    type="button"
                    className="adm-text-btn danger"
                    disabled={action.busy}
                    onClick={() => {
                      if (window.confirm(`删除分类「${item.name}」？`)) {
                        void action.run(async () => {
                          await api(`/admin/categories/${item.id}`, { method: "DELETE" });
                          list.reload();
                        }, "分类已删除。");
                      }
                    }}
                  >
                    删除
                  </button>
                </div>,
              ])}
            />
          </div>
        )}
      </Progress>

      {edit && (
        <Drawer
          key={current?.id ?? "new"}
          title={current ? "编辑分类" : "新增分类"}
          close={() => setEdit(null)}
        >
          <form className="adm-editor" onSubmit={save}>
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
              </label>
              <label className="adm-field">
                上级分类
                <select name="parentId" defaultValue={current?.parentId ?? ""}>
                  <option value="">一级分类</option>
                  {list.data
                    ?.filter((item) => item.parentId === null && item.id !== current?.id)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="adm-field">
                显示顺序
                <input name="sortOrder" type="number" required defaultValue={current?.sortOrder ?? 0} />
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
            <footer className="adm-editor-foot">
              <button className="adm-btn primary" disabled={drawer.busy}>
                保存分类
              </button>
            </footer>
          </form>
        </Drawer>
      )}
    </>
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
  const action = useAction();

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
    <form className="adm-editor" onSubmit={submit}>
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
        </label>
        <label className="adm-field">
          优惠类型
          <select
            value={type}
            onChange={(e) => setType(e.target.value as Coupon["discountType"])}
          >
            <option value="FIXED">固定减免</option>
            <option value="PERCENT">百分比减免</option>
          </select>
        </label>
        <label className="adm-field">
          减免{type === "FIXED" ? "金额（元）" : "比例（%）"}
          <input
            key={type}
            name="amount"
            type="number"
            required
            min={type === "FIXED" ? 0.01 : 1}
            step={type === "FIXED" ? "0.01" : "1"}
            max={type === "FIXED" ? undefined : 100}
            defaultValue={
              type === coupon?.discountType
                ? type === "FIXED"
                  ? asYuan(coupon.discountValue)
                  : coupon.discountValue
                : ""
            }
          />
        </label>
        <label className="adm-field">
          最低消费（元）
          <input
            name="minOrderCents"
            type="number"
            required
            min="0"
            step="0.01"
            defaultValue={asYuan(coupon?.minOrderCents ?? 0)}
          />
        </label>
        <label className="adm-field">
          最高减免（元）
          <input
            name="maxDiscountCents"
            type="number"
            min="0"
            step="0.01"
            placeholder="留空不限"
            defaultValue={asYuan(coupon?.maxDiscountCents)}
          />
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
        </label>
        <label className="adm-check">
          <input
            name="isActive"
            type="checkbox"
            defaultChecked={Boolean(coupon?.isActive ?? true)}
          />
          <span>启用优惠券</span>
        </label>
        <label className="adm-field">
          开始时间（北京时间）
          <input
            name="startsAt"
            type="datetime-local"
            required
            defaultValue={shanghaiTime(coupon?.startsAt ?? Date.now())}
          />
        </label>
        <label className="adm-field">
          结束时间（北京时间）
          <input
            name="endsAt"
            type="datetime-local"
            required
            defaultValue={shanghaiTime(coupon?.endsAt ?? Date.now() + 30 * 86_400_000)}
          />
        </label>
      </div>
      <Feedback error={action.error} />
      <footer className="adm-editor-foot">
        <button className="adm-btn primary" disabled={action.busy}>
          保存优惠券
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
  const action = useAction();
  const editorEpoch = useRef(0);

  function openEditor(value: Coupon | "new") {
    editorEpoch.current += 1;
    setLateNotice("");
    setLateError("");
    setEdit(value);
  }

  return (
    <>
      <PageHead
        title="优惠券"
        description="管理满减规则、有效时段与核销名额。"
        action={
          <button type="button" className="adm-btn primary" onClick={() => openEditor("new")}>
            <Plus size={15} /> 新增优惠券
          </button>
        }
      />
      <Feedback error={action.error || lateError} notice={action.notice || lateNotice} />
      <Progress {...list} retry={list.reload}>
        {list.data && (
          <div className="adm-surface">
            <DataTable
              headers={["优惠券", "减免", "最低消费", "核销 / 名额", "有效期", "状态", "操作"]}
              align={["left", "right", "right", "right", "left", "left", "left"]}
              body={list.data.map((item) => [
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.code}</small>
                </span>,
                item.discountType === "FIXED"
                  ? money(item.discountValue)
                  : `${item.discountValue}%`,
                money(item.minOrderCents),
                `${number(item.usedCount)} / ${item.totalQuota === null ? "不限" : number(item.totalQuota)}`,
                <span>
                  {shanghaiTime(item.startsAt).slice(0, 10)} 至 {shanghaiTime(item.endsAt).slice(0, 10)}
                </span>,
                <Badge value={item.isActive ? "ACTIVE" : "DISABLED"} />,
                <div className="adm-row-actions">
                  <button type="button" className="adm-text-btn" onClick={() => openEditor(item)}>
                    编辑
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
        )}
      </Progress>

      {edit && (
        <Drawer
          key={editorEpoch.current + ":" + (edit === "new" ? "new" : `coupon-${edit.id}`)}
          title={edit === "new" ? "新增优惠券" : "编辑优惠券"}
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
    </>
  );
}

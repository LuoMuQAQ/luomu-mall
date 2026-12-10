import { useState } from "react";
import type { ChangeEvent, DragEvent, FormEvent } from "react";
import { ImagePlus, Plus, Upload, X } from "lucide-react";
import { useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import { Badge, DataTable, Drawer, Feedback, FilterForm, heading, money, number, Options, Paging, productStatuses, Progress, Thumbnail } from "./ui";

interface Category { id: number; parentId: number | null; name: string; slug: string; sortOrder: number; isActive: boolean | number; productCount: number }
interface ProductRow {
  id: number; spuCode: string; title: string; brand: string; categoryName: string; categoryId: number; status: keyof typeof productStatuses;
  coverUrl: string | null; minPriceCents: number | null; skuCount: number; stock: number | string | null;
}
type Sku = { id?: number; skuCode: string; specSummary: string; specs: Record<string, string>; priceCents: number; originalPriceCents: number | null;
  costCents: number; stock: number; lowStockThreshold: number; isActive: number | boolean };
type Product = ProductRow & { subtitle: string | null; description: string; gallery: string[]; attributes: Record<string, string>; skus: Sku[] };

function str(form: FormData, name: string) { return String(form.get(name) ?? "").trim(); }
function asYuan(value: number | null | undefined) { return value == null ? "" : (value / 100).toFixed(2); }
function toCents(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error("金额最多填写两位小数。");
  const [whole, digits = ""] = value.split(".");
  return Number(whole) * 100 + Number(digits.padEnd(2, "0"));
}
function asPairs(record: Record<string, string>) { return Object.entries(record).map(([label, value]) => label + "=" + value).join("\n"); }
function toPairs(text: string) {
  return Object.fromEntries(text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const separator = line.indexOf("=");
    if (separator < 1 || separator === line.length - 1) throw new Error("规格属性请按「名称=内容」逐行填写。");
    return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
  }));
}
const demoImage = (src?: string | null) => src?.startsWith("/images/products/spu-");

type EditableSku = { key: string; id?: number; skuCode: string; specSummary: string; specs: string; price: string; original: string;
  cost: string; stock: string; expectedStock?: number; threshold: string; isActive: boolean };
function skuFields(sku?: Sku): EditableSku {
  return { key: sku?.id ? String(sku.id) : crypto.randomUUID(), id: sku?.id, skuCode: sku?.skuCode ?? "", specSummary: sku?.specSummary ?? "",
    specs: asPairs(sku?.specs ?? {}), price: asYuan(sku?.priceCents), original: asYuan(sku?.originalPriceCents),
    cost: asYuan(sku?.costCents ?? 0), stock: String(sku?.stock ?? 0), expectedStock: sku?.stock,
    threshold: String(sku?.lowStockThreshold ?? 10), isActive: Boolean(sku?.isActive ?? true) };
}

function Images({ cover, gallery, changeCover, changeGallery, blocked, setUploading }: {
  cover: string | null; gallery: string[]; changeCover: (url: string | null) => void;
  changeGallery: (value: (current: string[]) => string[]) => void; blocked: boolean; setUploading: (state: boolean) => void;
}) {
  const upload = useAction();
  function receive(files: FileList | null, kind: "cover" | "gallery") {
    if (!files?.length || blocked || upload.busy) return;
    const picked = Array.from(files);
    setUploading(true);
    void upload.run(async () => {
      try {
        if (kind === "gallery" && picked.length + gallery.length > 10) throw new Error("图集最多保存 10 张图片。");
        for (const file of kind === "cover" ? picked.slice(0, 1) : picked) {
          const form = new FormData();
          form.append("image", file);
          const { url } = await api<{ url: string }>("/admin/upload", { method: "POST", body: form });
          if (kind === "cover") changeCover(url);
          else changeGallery((current) => [...current, url]);
        }
      } finally { setUploading(false); }
    }, "图片已上传，保存商品后生效。");
  }
  const drop = (event: DragEvent, kind: "cover" | "gallery") => { event.preventDefault(); receive(event.dataTransfer.files, kind); };
  const choose = (event: ChangeEvent<HTMLInputElement>, kind: "cover" | "gallery") => { receive(event.target.files, kind); event.target.value = ""; };
  return <fieldset className="form-section"><legend>商品图片</legend>
    <div className="form-grid">
      <div><div className="field-title">主图</div>
        <label className="upload-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => drop(event, "cover")}>
          {cover ? <img src={cover} alt="当前主图" /> : <ImagePlus size={23} />}
          <span>{cover ? "拖放或点击替换主图" : "拖放或点击上传主图"}</span>
          {demoImage(cover) && <small>当前为占位图</small>}
          <input aria-label="上传主图" type="file" accept="image/jpeg,image/png,image/webp" disabled={blocked || upload.busy} onChange={(event) => choose(event, "cover")} />
        </label>
        {cover && <button className="text-button" type="button" disabled={blocked || upload.busy} onClick={() => changeCover(null)}>移除主图</button>}
      </div>
      <div><div className="field-title">多图画廊 · {gallery.length}/10</div>
        <label className="upload-zone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => drop(event, "gallery")}>
          <Upload size={21} /><span>拖放或点击添加图片</span><small>JPEG、PNG、WebP，单张 ≤ 5 MB</small>
          <input aria-label="上传图集" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={blocked || upload.busy} onChange={(event) => choose(event, "gallery")} />
        </label>
        {gallery.length > 0 && <div className="gallery-list">{gallery.map((url, index) => <div key={url}>
          <Thumbnail src={url} /><button className="icon-button" type="button" aria-label={`移除图集图片 ${index + 1}`} disabled={blocked || upload.busy}
            onClick={() => changeGallery((current) => current.filter((item) => item !== url))}><X size={13} /></button>
        </div>)}</div>}
      </div>
    </div>
    <Feedback error={upload.error} notice={upload.notice} />{upload.busy && <p role="status">正在上传图片…</p>}
  </fieldset>;
}

function ProductForm({ product, categories, saved }: { product?: Product; categories: Category[]; saved: () => void }) {
  const [skus, setSkus] = useState(() => product?.skus.length ? product.skus.map(skuFields) : [skuFields()]);
  const [cover, setCover] = useState(product?.coverUrl ?? null);
  const [gallery, setGallery] = useState(product?.gallery ?? []);
  const [uploading, setUploading] = useState(false);
  const action = useAction();
  const stockAction = useAction();
  const busy = action.busy || stockAction.busy || uploading;
  function update(key: string, patch: Partial<EditableSku>) {
    setSkus((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const body = {
        spuCode: str(form, "spuCode"), categoryId: Number(str(form, "categoryId")), title: str(form, "title"),
        subtitle: str(form, "subtitle") || null, brand: str(form, "brand"), status: str(form, "status"),
        description: str(form, "description"), attributes: toPairs(str(form, "attributes")), coverUrl: cover, gallery,
        skus: skus.map((sku) => ({ id: sku.id, skuCode: sku.skuCode, specSummary: sku.specSummary, specs: toPairs(sku.specs),
          priceCents: toCents(sku.price), originalPriceCents: sku.original ? toCents(sku.original) : null,
          costCents: toCents(sku.cost), stock: Number(sku.stock), expectedStock: sku.expectedStock,
          lowStockThreshold: Number(sku.threshold), isActive: sku.isActive })),
      };
      await api("/admin/products" + (product ? "/" + product.id : ""), { method: product ? "PUT" : "POST", json: body });
      saved();
    });
  }
  return <form className="editor" onSubmit={submit}>
    <fieldset className="form-section" disabled={action.busy}><legend>基本资料</legend>
      <div className="form-grid">
        <label>商品名称<input name="title" defaultValue={product?.title} required maxLength={180} /></label>
        <label>SPU 编号<input name="spuCode" defaultValue={product?.spuCode} required pattern="[A-Za-z0-9_\-]+" maxLength={40} /></label>
        <label>商品分类<select name="categoryId" defaultValue={product?.categoryId ?? ""} required>
          <option value="" disabled>选择分类</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.parentId ? "子分类 · " : ""}{item.name}</option>)}
        </select></label>
        <label>品牌<input name="brand" required maxLength={80} defaultValue={product?.brand ?? "落木"} /></label>
        <label>状态<select name="status" defaultValue={product?.status ?? "DRAFT"}><Options values={productStatuses} /></select></label>
        <label>副标题<input name="subtitle" defaultValue={product?.subtitle ?? ""} maxLength={255} /></label>
        <label className="span-all">商品描述<textarea name="description" rows={3} defaultValue={product?.description} required maxLength={12000} /></label>
        <label className="span-all">商品属性<textarea name="attributes" rows={2} defaultValue={asPairs(product?.attributes ?? {})} placeholder="名称=内容，每行一项" /></label>
      </div>
    </fieldset>
    <Images cover={cover} gallery={gallery} changeCover={setCover} changeGallery={setGallery} blocked={action.busy} setUploading={setUploading} />
    <fieldset className="form-section" disabled={action.busy}><legend>销售规格</legend>
      {skus.map((sku, index) => <section className="sku-editor" key={sku.key}>
        <header><strong>{sku.skuCode || `新规格 ${index + 1}`}</strong>
          {sku.id === undefined && skus.length > 1 && <button className="text-button danger" type="button" onClick={() => setSkus((current) => current.filter((item) => item.key !== sku.key))}>移除规格</button>}
        </header>
        <div className="form-grid">
          <label>SKU 编号<input value={sku.skuCode} required pattern="[A-Za-z0-9_\-]+" maxLength={40} onChange={(e) => update(sku.key, { skuCode: e.target.value })} /></label>
          <label>规格名称<input value={sku.specSummary} required maxLength={160} onChange={(e) => update(sku.key, { specSummary: e.target.value })} /></label>
          <label className="span-all">规格属性<textarea rows={2} value={sku.specs} placeholder="颜色=岩灰" onChange={(e) => update(sku.key, { specs: e.target.value })} /></label>
          <label>售价（元）<input type="number" required min={0} step="0.01" value={sku.price} onChange={(e) => update(sku.key, { price: e.target.value })} /></label>
          <label>原价（元）<input type="number" min={0} step="0.01" value={sku.original} onChange={(e) => update(sku.key, { original: e.target.value })} /></label>
          <label>成本（元）<input type="number" required min={0} step="0.01" value={sku.cost} onChange={(e) => update(sku.key, { cost: e.target.value })} /></label>
          <label>可售库存<input type="number" required min={0} step="1" value={sku.stock} onChange={(e) => update(sku.key, { stock: e.target.value })} /></label>
          <label>预警阈值<input type="number" required min={0} step="1" value={sku.threshold} onChange={(e) => update(sku.key, { threshold: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={sku.isActive} onChange={(e) => update(sku.key, { isActive: e.target.checked })} />启用规格</label>
        </div>
        {product && sku.id !== undefined && <button className="button compact" type="button" disabled={busy || sku.stock === "" || !Number.isSafeInteger(Number(sku.stock)) ||
          Number(sku.stock) < 0 || Number(sku.stock) === sku.expectedStock} onClick={() => void stockAction.run(async () => {
            await api(`/admin/products/${product.id}/skus/${sku.id}/stock`, { method: "PATCH", json: { stock: Number(sku.stock), expectedStock: sku.expectedStock } });
            update(sku.key, { expectedStock: Number(sku.stock) });
          }, `${sku.skuCode} 的库存已更新。`)}>单独保存库存</button>}
      </section>)}
      <button className="button" type="button" disabled={skus.length >= 100} onClick={() => setSkus((current) => [...current, skuFields()])}><Plus size={16} />添加规格</button>
    </fieldset>
    <Feedback error={stockAction.error || action.error} notice={stockAction.notice} />
    <footer className="editor-actions"><button className="button primary" disabled={busy}>{action.busy ? "正在保存…" : "保存商品"}</button></footer>
  </form>;
}

export function CatalogPage() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const edit = params.get("edit");
  const list = useResource<Page<ProductRow>>("/admin/products" + query({ ...filters, page }));
  const cat = useResource<Category[]>("/admin/categories");
  const detail = useResource<Product>(edit && edit !== "new" ? "/admin/products/" + encodeURIComponent(edit) : null);
  const action = useAction();
  function open(id: string | number) { setParams({ edit: String(id) }); }
  function close() { setParams({}); }
  return <>
    {heading("商品管理", "维护商品资料、销售规格和可售库存。", <button className="button primary" onClick={() => open("new")}><Plus size={17} />新增商品</button>)}
    <Feedback error={action.error} notice={action.notice} />
    <div className="surface">
      <FilterForm apply={(value) => { setPage(1); setFilters(value); }}>
        <input name="keyword" aria-label="搜索商品" placeholder="搜索商品或 SPU" />
        <select name="categoryId" aria-label="商品分类"><option value="">全部分类</option>{cat.data?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select name="status" aria-label="商品状态"><Options values={productStatuses} all="全部状态" /></select>
      </FilterForm>
      <Progress {...list} retry={list.reload}>{list.data && <>
        <DataTable headers={["商品", "分类", "状态", "起售价", "在售库存", "操作"]} body={list.data.items.map((item) => [
          <button className="item-with-image" onClick={() => open(item.id)}><Thumbnail src={item.coverUrl} />
            <span><strong>{item.title}</strong><small>{item.spuCode}{demoImage(item.coverUrl) ? " · 占位图待替换" : ""}</small></span></button>,
          item.categoryName, <Badge value={item.status} />, money(item.minPriceCents),
          <span>{number(item.stock)}<small>{number(item.skuCount)} 个规格</small></span>,
          <div className="row-actions"><button className="text-button" onClick={() => open(item.id)}>编辑</button>
            <button className="text-button" disabled={action.busy} onClick={() => void action.run(async () => {
              await api(`/admin/products/${item.id}/status`, { method: "PATCH", json: { status: item.status === "ON_SALE" ? "OFF_SHELF" : "ON_SALE" } });
              list.reload();
            }, "商品状态已更新。")}>{item.status === "ON_SALE" ? "下架" : "上架"}</button>
            <button className="text-button danger" disabled={action.busy} onClick={() => {
              if (window.confirm(`移除「${item.title}」？历史订单会保留购买时的商品资料。`)) void action.run(async () => {
                await api(`/admin/products/${item.id}`, { method: "DELETE" });
                if (list.data?.items.length === 1 && page > 1) setPage(page - 1);
                else list.reload();
              }, "商品已移除。");
            }}>移除</button></div>,
        ])} />
        <Paging result={list.data} setPage={setPage} />
      </>}</Progress>
    </div>
    {edit && <Drawer key={edit} title={edit === "new" ? "新增商品" : "编辑商品"} close={close}>
      <Progress loading={cat.loading || detail.loading} error={cat.error || detail.error} retry={() => { cat.reload(); detail.reload(); }}>
        {cat.data && (edit === "new" || detail.data) && <ProductForm product={detail.data} categories={cat.data} saved={() => { close(); setPage(1); list.reload(); }} />}
      </Progress>
    </Drawer>}
  </>;
}

export function CategoriesPage() {
  const list = useResource<Category[]>("/admin/categories");
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  const action = useAction();
  const drawer = useAction();
  const current = typeof edit === "object" ? edit : undefined;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void drawer.run(async () => {
      await api("/admin/categories" + (current ? "/" + current.id : ""), { method: current ? "PUT" : "POST", json: {
        name: str(form, "name"), slug: str(form, "slug"), parentId: str(form, "parentId") ? Number(str(form, "parentId")) : null,
        sortOrder: Number(str(form, "sortOrder")), isActive: form.has("isActive"),
      } });
      setEdit(null); list.reload();
    });
  }
  return <>
    {heading("商品分类", "管理两级分类和商品目录的展示顺序。", <button className="button primary" onClick={() => setEdit("new")}><Plus size={17} />新增分类</button>)}
    <Feedback error={action.error} notice={action.notice} />
    <Progress {...list} retry={list.reload}>{list.data && <div className="surface">
      <DataTable headers={["分类名称", "标识", "层级", "商品数", "排序", "状态", "操作"]} body={list.data.map((item) => [
        <strong className={item.parentId ? "child-name" : ""}>{item.name}</strong>, item.slug,
        item.parentId ? list.data?.find((parent) => parent.id === item.parentId)?.name ?? "二级" : "一级",
        number(item.productCount), number(item.sortOrder), <Badge value={item.isActive ? "ACTIVE" : "DISABLED"} />,
        <div className="row-actions"><button className="text-button" onClick={() => setEdit(item)}>编辑</button>
          <button className="text-button danger" disabled={action.busy} onClick={() => {
            if (window.confirm(`删除分类「${item.name}」？`)) void action.run(async () => {
              await api(`/admin/categories/${item.id}`, { method: "DELETE" }); list.reload();
            }, "分类已删除。");
          }}>删除</button></div>,
      ])} />
    </div>}</Progress>
    {edit && <Drawer key={current?.id ?? "new"} title={current ? "编辑分类" : "新增分类"} close={() => setEdit(null)}>
      <form className="editor" onSubmit={save}><div className="form-grid">
        <label>分类名称<input name="name" defaultValue={current?.name} required maxLength={80} /></label>
        <label>分类标识<input name="slug" defaultValue={current?.slug} required pattern="[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*" maxLength={100} /></label>
        <label>上级分类<select name="parentId" defaultValue={current?.parentId ?? ""}><option value="">一级分类</option>
          {list.data?.filter((item) => item.parentId === null && item.id !== current?.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>显示顺序<input name="sortOrder" type="number" required defaultValue={current?.sortOrder ?? 0} /></label>
        <label className="check"><input name="isActive" type="checkbox" defaultChecked={Boolean(current?.isActive ?? true)} />启用分类</label>
      </div><Feedback error={drawer.error} /><footer className="editor-actions"><button className="button primary" disabled={drawer.busy}>保存分类</button></footer></form>
    </Drawer>}
  </>;
}

type Coupon = { id: number; code: string; title: string; discountType: "FIXED" | "PERCENT"; discountValue: number;
  minOrderCents: number; maxDiscountCents: number | null; totalQuota: number | null; usedCount: number; startsAt: string; endsAt: string; isActive: number };
const shanghaiTime = (value: string | number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value)).replace(" ", "T");

function CouponForm({ coupon, saved }: { coupon?: Coupon; saved: () => void }) {
  const [type, setType] = useState<Coupon["discountType"]>(coupon?.discountType ?? "FIXED");
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const code = str(form, "code");
      const cap = str(form, "maxDiscountCents");
      const quota = str(form, "totalQuota");
      await api("/admin/coupons" + (coupon ? "/" + coupon.id : ""), { method: coupon ? "PUT" : "POST", json: {
        code, title: str(form, "title"), discountType: type, discountValue: type === "FIXED" ? toCents(str(form, "amount")) : Number(str(form, "amount")),
        minOrderCents: toCents(str(form, "minOrderCents")), maxDiscountCents: cap ? toCents(cap) : null, totalQuota: quota ? Number(quota) : null,
        startsAt: new Date(str(form, "startsAt") + "+08:00").toISOString(), endsAt: new Date(str(form, "endsAt") + "+08:00").toISOString(),
        isActive: form.has("isActive"),
      } });
      saved();
    });
  }
  return <form className="editor" onSubmit={submit}>
    <div className="form-grid">
      <label>优惠券标题<input name="title" required maxLength={100} defaultValue={coupon?.title} /></label>
      <label>优惠码<input name="code" required maxLength={40} pattern="[A-Za-z0-9_\-]+" defaultValue={coupon?.code} /></label>
      <label>优惠类型<select value={type} onChange={(e) => setType(e.target.value as Coupon["discountType"])}><option value="FIXED">固定减免</option><option value="PERCENT">百分比减免</option></select></label>
      <label>减免{type === "FIXED" ? "金额（元）" : "比例（%）"}<input key={type} name="amount" type="number" required min={type === "FIXED" ? 0.01 : 1}
        step={type === "FIXED" ? "0.01" : "1"} max={type === "FIXED" ? undefined : 100}
        defaultValue={type === coupon?.discountType ? type === "FIXED" ? asYuan(coupon.discountValue) : coupon.discountValue : ""} /></label>
      <label>最低消费（元）<input name="minOrderCents" type="number" required min="0" step="0.01" defaultValue={asYuan(coupon?.minOrderCents ?? 0)} /></label>
      <label>最高减免（元）<input name="maxDiscountCents" type="number" min="0" step="0.01" placeholder="留空不限" defaultValue={asYuan(coupon?.maxDiscountCents)} /></label>
      <label>总名额<input name="totalQuota" type="number" min={coupon?.usedCount ?? 0} placeholder="留空不限" defaultValue={coupon?.totalQuota ?? ""} /></label>
      <label className="check"><input name="isActive" type="checkbox" defaultChecked={Boolean(coupon?.isActive ?? true)} />启用优惠券</label>
      <label>开始时间（北京时间）<input name="startsAt" type="datetime-local" required defaultValue={shanghaiTime(coupon?.startsAt ?? Date.now())} /></label>
      <label>结束时间（北京时间）<input name="endsAt" type="datetime-local" required defaultValue={shanghaiTime(coupon?.endsAt ?? Date.now() + 30 * 86_400_000)} /></label>
    </div><Feedback error={action.error} /><footer className="editor-actions"><button className="button primary" disabled={action.busy}>保存优惠券</button></footer>
  </form>;
}

export function CouponsPage() {
  const list = useResource<Coupon[]>("/admin/coupons");
  const [edit, setEdit] = useState<Coupon | "new" | null>(null);
  const action = useAction();
  return <>
    {heading("优惠券", "管理减免规则、可用时段和核销名额。", <button className="button primary" onClick={() => setEdit("new")}><Plus size={17} />新增优惠券</button>)}
    <Feedback error={action.error} notice={action.notice} />
    <Progress {...list} retry={list.reload}>{list.data && <div className="surface">
      <DataTable headers={["优惠券", "减免", "最低消费", "核销 / 名额", "有效期", "状态", "操作"]} body={list.data.map((item) => [
        <span><strong>{item.title}</strong><small>{item.code}</small></span>,
        item.discountType === "FIXED" ? money(item.discountValue) : item.discountValue + "%",
        money(item.minOrderCents), `${number(item.usedCount)} / ${item.totalQuota === null ? "不限" : number(item.totalQuota)}`,
        <span>{shanghaiTime(item.startsAt).slice(0, 10)} 至 {shanghaiTime(item.endsAt).slice(0, 10)}</span>,
        <Badge value={item.isActive ? "ACTIVE" : "DISABLED"} />, <div className="row-actions">
          <button className="text-button" onClick={() => setEdit(item)}>编辑</button>
          <button className="text-button danger" disabled={action.busy} onClick={() => {
            if (window.confirm(`移除优惠券「${item.code}」？有订单关联的优惠券将停用。`)) void action.run(async () => {
              await api(`/admin/coupons/${item.id}`, { method: "DELETE" }); list.reload();
            }, "优惠券已处理。");
          }}>移除</button>
        </div>,
      ])} />
    </div>}</Progress>
    {edit && <Drawer title={edit === "new" ? "新增优惠券" : "编辑优惠券"} close={() => setEdit(null)}>
      <CouponForm coupon={edit === "new" ? undefined : edit} saved={() => { setEdit(null); list.reload(); }} />
    </Drawer>}
  </>;
}

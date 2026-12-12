import { useState } from "react";
import { ArrowRight, Check, ChevronDown, Copy, Package, Plus, RefreshCw, Ticket, Truck } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { useResource } from "../../lib/api";
import { date, money } from "../../lib/format";
import { ProductPhoto } from "../../components/ProductPhoto";
import { QuickShop } from "./HomeQuickShop";
import type { Pick } from "./HomeQuickShop";
import { Cover, MoreStories } from "./HomeStories";
import { FavoriteButton, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import { couponValue, Empty, Feedback, ResourceState } from "./StoreUI";
import type { Page, ProductSummary } from "./types";

const featured = ["06", "11", "08", "07", "05", "01", "12", "10"].map((code) => "LM-SPU-" + code);
const sorts = [
  ["featured", "编辑推荐"],
  ["sales", "销量优先"],
  ["newest", "最新上架"],
  ["rating", "评分最高"],
  ["price_asc", "价格从低到高"],
];

function Goods({ item, open }: { item: ProductSummary; open: () => void }) {
  return (
    <article className="home-item">
      <div className="home-stage">
        <button type="button" className="home-preview" onClick={open}
          aria-label={`快速选购${item.title}`} aria-haspopup="dialog">
          <ProductPhoto product={item} />
        </button>
        {item.totalStock <= 0 && <span className="lm-card-stock">暂时售罄</span>}
        <FavoriteButton id={item.id} />
      </div>
      <div className="home-item-info">
        <h3><Link to={`/products/${item.id}`}>{item.title}</Link></h3>
        <strong className="lm-price">{money(item.minPriceCents).replace(/\.00$/, "")}
          {item.maxPriceCents > item.minPriceCents && <small> 起</small>}
        </strong>
        <button type="button" onClick={open} disabled={item.totalStock <= 0}
          aria-label={`选择${item.title}的规格`} aria-haspopup="dialog">
          <Plus size={19} strokeWidth={1.5} />
        </button>
      </div>
    </article>
  );
}

function Offers() {
  const { coupons, couponResource } = useStore();
  const copy = useCopyCoupon();
  if (couponResource.data && !coupons.length) return null;
  return (
    <section className="home-offers lm-container home-section" id="home-offers" aria-labelledby="offers-title">
      <h2 id="offers-title">购物优惠</h2>
      <ResourceState {...couponResource} retry={couponResource.reload} />
      <ul>
        {coupons.slice(0, 3).map((coupon) => {
          const copied = copy.copied === coupon.code;
          return (
            <li key={coupon.code}>
              <div>
                <strong>{couponValue(coupon)}</strong>
                <span>{coupon.minOrderCents ? `满 ${money(coupon.minOrderCents).replace(/\.00$/, "")} 可用` : "无门槛"}
                  {coupon.maxDiscountCents !== null && ` · 最高减 ${money(coupon.maxDiscountCents)}`}
                </span>
              </div>
              <small>有效至 {date(coupon.endsAt)}</small>
              <button type="button" disabled={copy.busy} onClick={() => copy.copy(coupon.code)}
                aria-label={`复制优惠码 ${coupon.code}`}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "已复制" : coupon.code}
              </button>
            </li>
          );
        })}
      </ul>
      <Feedback error={copy.error} notice={copy.copied ? "优惠码已复制，结算时可直接使用。" : undefined} />
    </section>
  );
}

export function HomePage() {
  const [params, setParams] = useSearchParams();
  const [pick, setPick] = useState<Pick | null>(() => {
    const id = Number(params.get("pick"));
    const skuId = Number(params.get("sku"));
    const quantity = Number(params.get("qty"));
    return [id, skuId, quantity].every((n) => Number.isSafeInteger(n) && n > 0) && quantity <= 999
      ? { id, skuId, quantity } : null;
  });
  const [sort, setSort] = useState("featured");
  const [batch, setBatch] = useState(0);
  const catalog = useResource<Page<ProductSummary>>("/catalog/products?pageSize=100");
  const sorted = useResource<Page<ProductSummary>>(
    sort === "featured" ? null : `/catalog/products?pageSize=8&sort=${sort}`,
  );
  const products = catalog.data?.items ?? [];
  const byCode = new Map(products.map((product) => [product.spuCode, product]));
  const picks = featured.flatMap((code) => byCode.get(code) ?? []);
  const list = sort === "featured"
    ? [...picks, ...products.filter((p) => !featured.includes(p.spuCode))].slice(0, 8)
    : sorted.data?.items ?? [];
  const shelf = sort === "featured" ? catalog : sorted;
  const start = batch * 4 < list.length ? batch * 4 : 0;
  const open = (id: number) => setPick({ id });

  return (
    <>
      <Cover products={products} onPick={open} />
      <section className="lm-container home-section home-shelf" aria-labelledby="home-shelf-title">
        <div className="home-shelf-head">
          <h2 id="home-shelf-title">日常精选</h2>
          <div className="home-shelf-tools">
            <label className="home-sort">
              {sorts.find(([value]) => value === sort)?.[1]}<ChevronDown size={15} />
              <select aria-label="排序" value={sort} onChange={(event) => { setSort(event.target.value); setBatch(0); }}>
                {sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <Link to={sort === "featured" ? "/products" : `/products?sort=${sort}`}>
              查看全部 <ArrowRight size={17} strokeWidth={1.6} />
            </Link>
          </div>
        </div>
        <ResourceState {...shelf} retry={shelf.reload} />
        {shelf.data && !list.length && <Empty title="暂无在售商品" />}
        <div className="home-grid" aria-live="polite" aria-busy={shelf.loading}>
          {list.slice(start, start + 4).map((item) => <Goods key={item.id} item={item} open={() => open(item.id)} />)}
        </div>
        {list.length > 4 && (
          <button type="button" className="home-more" onClick={() => setBatch(start === 0 ? 1 : 0)}>
            <RefreshCw size={15} strokeWidth={1.5} /> 换一组
          </button>
        )}
      </section>
      <MoreStories />
      <Offers />
      <div className="home-services lm-container">
        <div><Truck /><span><strong>全场免运费</strong>无需凑单，单件也包邮</span></div>
        <div><Package /><span><strong>库存保留 30 分钟</strong>下单后请在半小时内完成支付</span></div>
        <div>
          <Ticket />
          <span><strong>会员折扣</strong><span>累计实付满 ¥500 享 98 折，</span><span>满 ¥2,000 享 95 折</span></span>
        </div>
      </div>
      {pick && <QuickShop key={pick.id} pick={pick} onClose={() => {
        setPick(null);
        if (params.has("pick")) {
          const next = new URLSearchParams(params);
          for (const key of ["pick", "sku", "qty"]) next.delete(key);
          setParams(next, { replace: true });
        }
      }} />}
    </>
  );
}

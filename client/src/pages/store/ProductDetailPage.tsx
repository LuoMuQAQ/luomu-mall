import { useEffect, useRef, useState } from "react";
import {
  BadgePercent,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Maximize2,
  MessageSquare,
  ShoppingBag,
  Ticket,
  TriangleAlert,
  Truck,
} from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { api, newSubmissionKey, query, useAction, useResource } from "../../lib/api";
import { date, money, number } from "../../lib/format";
import { productPhotoSource } from "../../lib/productPhotoSource";
import {
  buildProductGallery,
  frameIndexForSpec,
  frameNotice,
} from "../../lib/productMediaSource";
import { frameUrl, mediaCatalog, mediaUrl } from "../../assets/products/media";
import {
  readQuickPick,
  resolveQuickPick,
  withoutQuickPickHref,
} from "../../lib/pickRedirect";
import { ProductPhoto, productPhotoNotice } from "../../components/ProductPhoto";
import type { ProductPhotoBranch } from "../../components/ProductPhoto";
import { ProductGallery, PhotoViewer } from "../../components/ProductGallery";
import type { GalleryImage } from "../../components/ProductGallery";
import { markCheckoutBegin } from "./checkoutStorage";
import { FavoriteButton, ProductCard, useCopyCoupon } from "./ProductCard";
import { useStore } from "./StoreContext";
import {
  couponValue,
  Empty,
  Feedback,
  Pagination,
  Quantity,
  Rating,
  ResourceState,
  ReviewPhotos,
} from "./StoreUI";
import type { QuantityControl, QuantityDraftState } from "./StoreUI";
import type { Page, ProductDetail, ProductSummary, Review, Sku } from "./types";

const swatches: Record<string, string> = {
  岩灰: "#6b6f76",
  米白: "#efe6d4",
  墨黑: "#232327",
  白色: "#ffffff",
  黑色: "#171717",
  灰色: "#9a9da3",
  蓝色: "#31597f",
  绿色: "#4d7a52",
  红色: "#a33b32",
  棕色: "#7a5636",
  粉色: "#e3a7b8",
  黄色: "#d9b441",
};

/** 有可靠颜色对应时给出色样，避免凭空猜测未知的规格配色。 */
function skuSwatch(sku: Sku): string | undefined {
  const values = [...Object.values(sku.specs), sku.specSummary];
  return values.map((value) => swatches[value.trim()]).find(Boolean);
}

/**
 * 使用场景与局部图改为读 `assets/products/catalog.json`：
 * 每张图的来源、用途、适用颜色与待核实项都登记在那里，页面只消费结论。
 * 编码或封面不再吻合（商家换过主图、编码不合规则）时整块自然收掉，不借用别的商品。
 */
interface ProductReviews extends Page<Review & { nickname: string }> {
  distribution: { rating: number; count: number }[];
}

function clampQuantity(value: number, stock: number) {
  return Math.max(1, Math.min(value, stock, 999));
}

/**
 * 规格信息：只列接口里已有的真实数据——可选的颜色、规格数、价格区间、库存、
 * 编号与分类。没有材质、尺寸、照度、功率等字段时不补空行，也不写没有依据的描述。
 */
function specRows(product: ProductDetail): { name: string; value: string }[] {
  const rows: { name: string; value: string }[] = [];
  const names = [...new Set(product.skus.flatMap((sku) => Object.keys(sku.specs)))];
  for (const name of names) {
    const values = [
      ...new Set(
        product.skus
          .map((sku) => sku.specs[name])
          .filter((value): value is string => Boolean(value?.trim())),
      ),
    ];
    if (!values.length) continue;
    rows.push({
      name: names.length === 1 ? `可选${name}` : name,
      value:
        names.length === 1
          ? `${values.join(" / ")}（共 ${product.skus.length} 种）`
          : values.join(" / "),
    });
  }
  if (names.length > 1) rows.push({ name: "规格组合", value: `共 ${product.skus.length} 种可选` });

  const prices = product.skus.map((sku) => sku.priceCents);
  if (prices.length) {
    const low = Math.min(...prices);
    const high = Math.max(...prices);
    rows.push({
      name: "价格区间",
      value: low === high ? money(low) : `${money(low)} – ${money(high)}`,
    });
  }

  if (product.skus.length) {
    const stock = product.skus.reduce((sum, sku) => sum + Math.max(0, sku.stock), 0);
    rows.push({
      name: "库存状态",
      value: stock > 0 ? `现货在售，共 ${number(stock)} 件` : "全部规格暂时售罄",
    });
  }

  const taken = new Set(rows.map((row) => row.name));
  for (const [name, value] of Object.entries(product.attributes ?? {})) {
    if (!taken.has(name) && value) rows.push({ name, value });
  }

  if (product.spuCode) rows.push({ name: "商品编码", value: product.spuCode });
  const classification = [product.categoryName, product.brand].filter(Boolean).join(" · ");
  if (classification) rows.push({ name: "分类与品牌", value: classification });
  return rows;
}

function ReviewsSection({ product }: { product: ProductDetail }) {
  const [page, setPage] = useState(1);
  const reviews = useResource<ProductReviews>(
    `/catalog/products/${product.id}/reviews?page=${page}&pageSize=10`,
    { keepPreviousData: true },
  );
  const total = reviews.data?.total ?? product.reviewCount;

  return (
    <section className="dtl-section" aria-labelledby="product-reviews-title">
      <div className="dtl-section-head">
        <h2 id="product-reviews-title">购买评价</h2>
        <span className="dtl-section-note">
          {reviews.data ? (total > 0 ? `${number(total)} 条评价` : "暂无评价") : "评价载入中"}
        </span>
      </div>
      <ResourceState {...reviews} retry={reviews.reload} />
      {reviews.data &&
        (total > 0 ? (
          <>
            <div className="dtl-rating-overview">
              <div className="dtl-rating-big">
                <strong>{product.avgRating.toFixed(1)}</strong>
                <Rating value={product.avgRating} />
                <span>综合评分</span>
              </div>
              <div className="dtl-rating-bars">
                {[...reviews.data.distribution].reverse().map(({ rating, count }) => (
                  <div key={rating}>
                    <span>{rating} 星</span>
                    <meter
                      min={0}
                      max={reviews.data!.total}
                      value={count}
                      aria-label={`${rating} 星评价占比`}
                    />
                    <span>{number(count)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="dtl-review-list">
              {reviews.data.items.map((review) => (
                <article key={review.id} className="dtl-review">
                  <header className="dtl-review-head">
                    <strong>{review.nickname}</strong>
                    <Rating value={review.rating} />
                    <span className="dtl-review-spec">{review.specSummary}</span>
                    <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
                  </header>
                  <p className="dtl-review-body">{review.content}</p>
                  <ReviewPhotos images={review.images} />
                  {review.adminReply && (
                    <div className="dtl-review-reply">
                      <div className="dtl-reply-head">
                        <strong>商家回复</strong>
                        {review.repliedAt && <time>{date(review.repliedAt)}</time>}
                      </div>
                      <p>{review.adminReply}</p>
                    </div>
                  )}
                </article>
              ))}
            </div>
            <Pagination page={page} totalPages={reviews.data.totalPages} onChange={setPage} />
          </>
        ) : (
          <div className="dtl-reviews-empty">
            <MessageSquare size={20} aria-hidden="true" />
            <div>
              <strong>还没有顾客评价</strong>
              <p>确认收货后，可以在订单详情里分享使用体验与晒图。</p>
            </div>
          </div>
        ))}
    </section>
  );
}

/**
 * 同类在售：同分类里其它还在售的商品，用现有目录接口一次取回。
 * 接口没有搭配关系数据，因此这里只陈述「同分类在售」，不叫搭配推荐、不编组合卖点。
 * 没有其它同分类商品时整块不渲染，让页面结构随数据自然收放。
 */
function RelatedSection({ product }: { product: ProductDetail }) {
  const related = useResource<Page<ProductSummary>>(
    `/catalog/products?categoryId=${product.categoryId}&pageSize=4`,
  );
  const items = (related.data?.items ?? [])
    .filter((item) => item.id !== product.id && item.totalStock > 0)
    .slice(0, 3);
  if (!items.length) return null;

  return (
    <section className="dtl-section dtl-related" aria-labelledby="product-related-title">
      <div className="dtl-section-head">
        <h2 id="product-related-title">同类在售</h2>
        <span className="dtl-section-note">
          {product.categoryName}分类下的其他在售商品
          <Link className="dtl-related-link" to={`/products?categoryId=${product.categoryId}`}>
            查看全部
            <ChevronRight size={13} aria-hidden="true" />
          </Link>
        </span>
      </div>
      <div className="dtl-related-grid">
        {items.map((item) => (
          <ProductCard key={item.id} product={item} />
        ))}
      </div>
    </section>
  );
}

function ProductView({ product }: { product: ProductDetail }) {
  const { user, loading, refreshCart, coupons, sessionGeneration, isSessionCurrent } = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [restored] = useState(() => {
    const pick = readQuickPick(params);
    return pick ? resolveQuickPick(pick, product, { pageProductId: product.id }) : null;
  });
  const [skuId, setSkuId] = useState<number | undefined>(restored?.skuId);
  const [quantity, setQuantity] = useState(restored?.quantity ?? 1);
  const [liveQuantity, setLiveQuantity] = useState<number | null>(null);
  const [restoreNotice, setRestoreNotice] = useState(restored?.notice ?? "");
  // 数量来自库存调整或损坏参数时，先让顾客明确确认；确认只解除拦截，不发请求。
  const [needsQuantityConfirm, setNeedsQuantityConfirm] = useState(
    restored?.needsQuantityConfirm ?? false,
  );
  /**
   * 同一个点击里 setState 还没生效，拦截判定读到的就会是旧值；
   * 这里用 ref 同步记录「是否仍需确认」，避免输入框失焦先提交、随后点击仍被拦下的错觉。
   */
  const confirmGate = useRef(restored?.needsQuantityConfirm ?? false);
  /** 顾客是否在待确认状态下主动改过数量；改过即视为接受调整。 */
  const quantityEdited = useRef(false);
  const setConfirm = (value: boolean) => {
    confirmGate.current = value;
    setNeedsQuantityConfirm(value);
  };
  // 显式规格失效、属于其它商品或全部售罄时，顾客主动选规格前不预选任何颜色。
  const [selectionBlocked, setSelectionBlocked] = useState(
    restored?.status === "reselect" || restored?.status === "soldout",
  );
  const [guideNotice, setGuideNotice] = useState("");
  const [photo, setPhoto] = useState(0);
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const [heroFallbackBranch, setHeroFallbackBranch] = useState<ProductPhotoBranch | undefined>(undefined);
  const [standardBranch, setStandardBranch] = useState<ProductPhotoBranch | undefined>(undefined);
  /** 查看大图时正在看的那张；null 表示没打开。关闭后规格、数量与滚动位置都不变。 */
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [showCoupons, setShowCoupons] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const specsRef = useRef<HTMLFieldSetElement>(null);
  const buyRef = useRef<HTMLElement>(null);
  const quantityControl = useRef<QuantityControl>(null);
  const action = useAction();
  const copy = useCopyCoupon();

  const galleryDepsKey = `${product.id}|${product.spuCode}|${product.coverUrl ?? ""}|${(product.gallery ?? []).join("|")}`;
  useEffect(() => {
    setFailedUrls([]);
    setHeroFallbackBranch(undefined);
    setStandardBranch(undefined);
  }, [galleryDepsKey]);

  // 回跳参数只用于恢复一次选择；清掉它们但保留业务参数、重复参数和锚点。
  useEffect(() => {
    if (!params.has("pick") && !params.has("sku") && !params.has("qty")) return;
    navigate(withoutQuickPickHref(location), { replace: true, preventScrollReset: true });
  }, [location, navigate, params]);

  // 接近页面底部时收起移动端购买栏，避免遮住页脚。
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => setAtEnd(entries[0]?.isIntersecting ?? false),
      { rootMargin: "0px 0px -40px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const sku =
    product.skus.find(({ id, stock }) => id === skuId && stock > 0) ??
    (selectionBlocked ? undefined : product.skus.find(({ stock }) => stock > 0));
  const soldOut = product.skus.every(({ stock }) => stock <= 0);
  const prices = product.skus.map(({ priceCents }) => priceCents);
  const minPrice = prices.length ? Math.min(...prices) : undefined;
  const maxPrice = prices.length ? Math.max(...prices) : undefined;
  const priceLabel =
    minPrice === undefined
      ? undefined
      : maxPrice !== undefined && maxPrice !== minPrice
        ? `${money(minPrice)} – ${money(maxPrice)}`
        : money(minPrice);
  const shownQuantity = sku ? clampQuantity(quantity, sku.stock) : quantity;
  const displayQuantity = sku ? clampQuantity(liveQuantity ?? shownQuantity, sku.stock) : shownQuantity;

  // ── 统一图库：商家真实上传优先，仅在无上传且吻合编码+默认封面时采用样板清单 ─────
  const resolved = buildProductGallery(product, mediaCatalog, mediaUrl, sku?.specSummary);
  const markUrlFailed = (url: string) => {
    setFailedUrls((current) => (current.includes(url) ? current : [...current, url]));
  };

  let galleryImages: GalleryImage[] = [];
  let viewerFrames: GalleryImage[] = [];
  let activeGalleryNotice: ReturnType<typeof frameNotice> | undefined;

  if (resolved.mode === "uploaded") {
    const valid = resolved.galleryImages.filter((item) => !failedUrls.includes(item.url));
    galleryImages = valid;
    viewerFrames = valid;
  } else if (resolved.mode === "catalog") {
    galleryImages = resolved.galleryImages;
    const failedHero = galleryImages.some(
      (item) => item.role === "hero" && failedUrls.includes(item.url),
    );
    const activeStageItem = galleryImages[Math.min(photo, Math.max(0, galleryImages.length - 1))];
    if (activeStageItem?.role === "hero" && failedUrls.includes(activeStageItem.url)) {
      activeGalleryNotice = productPhotoNotice(
        product,
        sku?.specSummary,
        heroFallbackBranch ?? "sheet",
      );
    }
    viewerFrames = resolved.viewerFrames.filter((item) => !failedUrls.includes(item.url));
    void failedHero;
  } else {
    const photoSource = productPhotoSource(product);
    const hasCover = Boolean(product.coverUrl?.trim());
    const standardNotice = productPhotoNotice(product, sku?.specSummary, standardBranch);
    const standardAlt = standardNotice
      ? `${product.title}，${standardNotice.badge}${sku ? `，已选${sku.specSummary}` : ""}`
      : `${product.title} 商品图`;
    if (hasCover || photoSource.kind === "sample") {
      const renderPhoto = () => (
        <ProductPhoto
          product={{ spuCode: product.spuCode, coverUrl: product.coverUrl }}
          eager
          alt={standardAlt}
          onBranchChange={setStandardBranch}
        />
      );
      const singleItem: GalleryImage = {
        id: `standard-${product.id}`,
        role: "hero",
        url: product.coverUrl?.trim() ?? "",
        alt: standardAlt,
        notice: standardNotice,
        render: renderPhoto,
      };
      galleryImages = [singleItem];
      if (photoSource.kind === "sample" || (hasCover && !failedUrls.includes(singleItem.url))) {
        viewerFrames = [
          {
            ...singleItem,
            render: () => (
              <span className="lm-photo-viewer-box">
                <ProductPhoto
                  product={{ spuCode: product.spuCode, coverUrl: product.coverUrl }}
                  eager
                  alt={standardAlt}
                />
              </span>
            ),
          },
        ];
      }
    }
  }

  const detailFrame = resolved.detailFrame;
  const sceneFrame = resolved.sceneFrame;
  const detailUrl = detailFrame ? frameUrl(detailFrame) : undefined;
  const sceneUrl = sceneFrame ? frameUrl(sceneFrame) : undefined;
  const detailVisible = Boolean(detailFrame && detailUrl && !failedUrls.includes(detailUrl));
  const sceneVisible = Boolean(sceneFrame && sceneUrl && !failedUrls.includes(sceneUrl));

  const detailNotice = detailFrame ? frameNotice(detailFrame, sku?.specSummary) : null;
  const sceneNotice = sceneFrame ? frameNotice(sceneFrame, sku?.specSummary) : null;
  const sceneLine =
    sceneFrame?.sceneLine ??
    (product.description && product.description !== product.subtitle ? product.description : "");
  const rows = specRows(product);
  const stockNote = sku
    ? sku.stock <= 10
      ? `仅剩 ${number(sku.stock)} 件`
      : `库存充足（${number(sku.stock)} 件）`
    : soldOut
      ? "暂时售罄"
      : "选择规格后查看库存";
  const noticeIsWarning = needsQuantityConfirm || selectionBlocked;

  function chooseSku(option: Sku) {
    if (action.busy) return;
    // 重复点击同一颜色保留当前数量与「待确认」状态；真正换到另一件规格才回到 1 件，
    // 并清掉上一件规格留下的提示，避免用一次点击绕过数量确认。
    if (sku?.id !== option.id) {
      setQuantity(1);
      setLiveQuantity(null);
      setRestoreNotice("");
      setConfirm(false);
      quantityEdited.current = false;
    }
    setSkuId(option.id);
    setSelectionBlocked(false);
    setGuideNotice("");
    action.clear();
    // 换规格后优先定位到该规格可用的主图；没有专属配色映射时停在第一张。
    const nextGallery = buildProductGallery(product, mediaCatalog, mediaUrl, option.specSummary);
    const targetList =
      nextGallery.mode === "uploaded"
        ? nextGallery.galleryImages.filter((item) => !failedUrls.includes(item.url))
        : nextGallery.galleryImages;
    setPhoto(frameIndexForSpec(targetList, option.specSummary));
  }

  function handleDraftChange(state: QuantityDraftState) {
    if (!state.dirty) {
      setLiveQuantity(null);
      return;
    }
    if (action.notice || action.error) action.clear();
    if (state.validValue !== undefined) {
      setLiveQuantity(state.validValue);
      if (state.validValue !== quantity || state.raw !== String(quantity)) {
        quantityEdited.current = true;
      }
    }
  }

  function changeQuantity(value: number) {
    // 主动改了数量就视为接受调整；提示与确认按钮先留在原位，
    // 否则失焦瞬间的布局位移会让随后的点击落空。
    quantityEdited.current = true;
    setQuantity(value);
    setLiveQuantity(null);
    // 引导提示只换文案、不整体移除：同一处高度变化同样会吃掉紧随其后的点击。
    setGuideNotice((current) => (current ? `已按 ${value} 件。` : current));
    action.clear();
  }

  function confirmQuantity() {
    quantityEdited.current = true;
    setConfirm(false);
    setRestoreNotice("");
    action.clear();
  }

  /** 从图库或查看大图回到右侧购买信息，同时把焦点交还给购买区。 */
  function backToBuy() {
    setViewerId(null);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const node = buyRef.current;
        if (!node) return;
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        node.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
        node.focus({ preventScroll: true });
      }),
    );
  }

  /** 不直接购买：提示并把焦点送回规格区，等顾客确认规格与数量。 */
  function guideToSpecs() {
    setGuideNotice(sku ? "请先确认数量。" : soldOut ? "该商品暂时售罄。" : "请先选择可购买的规格。");
    const node = specsRef.current;
    if (!node) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    node.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
    node.focus({ preventScroll: true });
  }

  function buy(immediate: boolean) {
    if (!sku) {
      if (!soldOut) guideToSpecs();
      return;
    }
    // 输入框可能尚未失焦（尤其触屏）：先提交最终值，再按这个值展示与提交。
    // 提交结果区分未改动、有效输入与无效输入；无效时既不购买也不加购。
    const committed = quantityControl.current?.commit();
    if (committed?.status === "invalid") {
      quantityControl.current?.focusInput?.();
      return;
    }
    // 库存减少或参数损坏时先把顾客拉回确认；只有「主动改过数量」或本次提交了有效输入才放行。
    const confirmed = !confirmGate.current || quantityEdited.current || committed?.status === "changed";
    if (!confirmed) {
      guideToSpecs();
      return;
    }
    if (confirmGate.current) {
      // 放行之后才收起确认提示：点击已经落定，不会把按钮挤走而吃掉这次点击。
      setConfirm(false);
      setRestoreNotice("");
      setGuideNotice("");
    }
    const targetQuantity = clampQuantity(committed?.value ?? quantity, sku.stock);
    if (committed?.status === "changed") {
      setQuantity(targetQuantity);
      setConfirm(false);
      setRestoreNotice("");
    }
    if (immediate) {
      // 每次明确点击「立即购买」都开启一次新的购买尝试，即使 SKU 与件数完全相同。
      const submission = newSubmissionKey();
      // 标记本标签页刚发起的新购买：登录回跳或刷新后不应把结算页误判成恢复链接。
      markCheckoutBegin(submission, user?.id);
      const checkoutUrl =
        "/checkout" +
        query({ skuId: sku.id, quantity: targetQuantity, submission });
      if (!user) {
        navigate("/login" + query({ redirect: checkoutUrl }));
        return;
      }
      navigate(checkoutUrl);
      return;
    }
    if (!user) {
      // 登录前把当前商品、规格与数量编码进回跳地址；回跳后由详情页校验恢复，等顾客确认再写入。
      const next = new URLSearchParams(location.search);
      next.set("pick", String(product.id));
      next.set("sku", String(sku.id));
      next.set("qty", String(targetQuantity));
      const redirect = location.pathname + (next.size ? `?${next}` : "") + location.hash;
      navigate("/login" + query({ redirect }));
      return;
    }
    setGuideNotice("");
    setRestoreNotice("");
    setConfirm(false);
    const generation = sessionGeneration;
    void action.run(async () => {
      await api<{ id: number }>("/cart/items", {
        method: "POST",
        json: { skuId: sku.id, quantity: targetQuantity },
      });
      // 旧会话、已卸载或切换商品后的成功响应不得显示「已加入购物袋」，也不刷新角标。
      if (!isSessionCurrent(generation)) return false;
      await refreshCart();
      if (!isSessionCurrent(generation)) return false;
    }, "已加入购物袋。");
  }

  return (
    <>
      <nav className="lm-breadcrumb dtl-breadcrumb" aria-label="面包屑导航">
        <Link to="/">首页</Link>
        <ChevronRight size={13} aria-hidden="true" />
        <Link to={`/products?categoryId=${product.categoryId}`}>{product.categoryName}</Link>
        <ChevronRight size={13} aria-hidden="true" />
        <span aria-current="page">{product.title}</span>
      </nav>

      <div className="lm-detail-layout dtl-layout">
        <ProductGallery
          title={product.title}
          images={galleryImages}
          index={Math.min(photo, Math.max(0, galleryImages.length - 1))}
          onIndexChange={setPhoto}
          onZoom={(id) => {
            if (viewerFrames.length > 0) setViewerId(id);
          }}
          onImageError={(image) => markUrlFailed(image.url)}
          canZoom={viewerFrames.length > 0}
          activeNotice={activeGalleryNotice}
          fallback={
            resolved.mode === "catalog" ? (
              <ProductPhoto
                product={{ spuCode: product.spuCode, coverUrl: product.coverUrl }}
                eager
                skipHero
                alt={`${product.title}，商品示意图${sku ? `，已选${sku.specSummary}` : ""}`}
                onBranchChange={setHeroFallbackBranch}
              />
            ) : undefined
          }
        />

        <section
          className="lm-detail-buy dtl-buy"
          aria-label="商品购买信息"
          ref={buyRef}
          tabIndex={-1}
          id="product-buy"
        >
          <header className="dtl-title">
            <p className="dtl-kicker">
              <span>{product.categoryName}</span>
              {product.brand && <span>{product.brand}</span>}
            </p>
            <h1>{product.title}</h1>
            {product.subtitle && <p className="dtl-sub">{product.subtitle}</p>}
          </header>

          <div className="dtl-price-block">
            <div className="dtl-price-row">
              {sku ? (
                <strong className="lm-price dtl-price">{money(sku.priceCents)}</strong>
              ) : priceLabel ? (
                <strong className="lm-price dtl-price">{priceLabel}</strong>
              ) : null}
              {sku?.originalPriceCents != null && sku.originalPriceCents > sku.priceCents && (
                <del className="dtl-was">{money(sku.originalPriceCents)}</del>
              )}
            </div>
            <div className="dtl-meta">
              {product.reviewCount > 0 ? (
                <a className="dtl-rating-link" href="#product-reviews-title">
                  <Rating value={product.avgRating} />
                  <span>{number(product.reviewCount)} 条评价</span>
                </a>
              ) : (
                <span className="dtl-no-rating">暂无评价</span>
              )}
              <span>已售 {number(product.salesCount)}</span>
            </div>
          </div>

          {restoreNotice && (
            <div
              className={noticeIsWarning ? "dtl-restore is-warning" : "dtl-restore"}
              data-tone={noticeIsWarning ? "warning" : "info"}
              role="status"
            >
              {noticeIsWarning ? (
                <TriangleAlert size={15} aria-hidden="true" />
              ) : (
                <Check size={15} aria-hidden="true" />
              )}
              <span>{restoreNotice}</span>
              {needsQuantityConfirm && sku && (
                <button type="button" className="lm-btn compact lm-confirm-qty" onClick={confirmQuantity}>
                  确认数量 {shownQuantity} 件
                </button>
              )}
            </div>
          )}

          {coupons.length > 0 && (
            <div className="dtl-offers">
              <div className="dtl-coupon">
                <button
                  type="button"
                  className="dtl-coupon-toggle"
                  aria-expanded={showCoupons}
                  onClick={() => setShowCoupons((open) => !open)}
                >
                  <Ticket size={16} aria-hidden="true" />
                  {showCoupons ? "收起可用优惠券" : `查看可用优惠券（${coupons.length}）`}
                  <ChevronDown
                    className={showCoupons ? "dtl-coupon-caret is-open" : "dtl-coupon-caret"}
                    size={15}
                    aria-hidden="true"
                  />
                </button>
                {showCoupons && (
                  <ul className="dtl-coupons">
                    {coupons.map((coupon) => (
                      <li key={coupon.code}>
                        <span className="dtl-coupon-copy">
                          <strong className="lm-price">{couponValue(coupon)}</strong>
                          {coupon.maxDiscountCents !== null && `（最高减 ${money(coupon.maxDiscountCents)}）`}
                          {" · "}
                          {coupon.title} ·{" "}
                          {coupon.minOrderCents ? `满 ${money(coupon.minOrderCents)} 可用` : "无门槛"} · 至{" "}
                          {date(coupon.endsAt)}
                        </span>
                        <button
                          type="button"
                          className="lm-voucher-btn"
                          disabled={copy.busy}
                          onClick={() => copy.copy(coupon.code)}
                        >
                          {copy.copied === coupon.code ? (
                            <>
                              <Check size={12} aria-hidden="true" /> 已复制
                            </>
                          ) : (
                            <>
                              <Copy size={12} aria-hidden="true" /> {coupon.code}
                            </>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <Feedback
                notice={copy.copied ? `${copy.copied} 已复制，结算页可用。` : undefined}
                error={copy.error}
              />
            </div>
          )}

          {guideNotice && (
            <p className="dtl-guide" role="status">
              {guideNotice}
            </p>
          )}

          <fieldset className="dtl-specs" ref={specsRef} tabIndex={-1}>
            <legend>
              选择规格
              <span className="dtl-spec-selected">{sku ? `已选 ${sku.specSummary}` : "暂无可选规格"}</span>
            </legend>
            <div className="dtl-spec-list">
              {product.skus.map((option) => {
                const selected = sku?.id === option.id;
                const swatch = skuSwatch(option);
                const soldOut = option.stock <= 0;
                return (
                  <button
                    type="button"
                    key={option.id}
                    className={soldOut ? "dtl-spec is-soldout" : "dtl-spec"}
                    disabled={soldOut || action.busy}
                    aria-pressed={selected}
                    onClick={() => chooseSku(option)}
                  >
                    {selected && <Check size={15} aria-hidden="true" />}
                    {swatch && (
                      <span
                        className="dtl-swatch"
                        style={{ backgroundColor: swatch }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="dtl-spec-name">{option.specSummary}</span>
                    {soldOut && <span className="dtl-spec-out">售罄</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="dtl-qty">
            <div className="dtl-qty-main">
              <Quantity
                key={sku?.id}
                value={shownQuantity}
                max={sku?.stock ?? 0}
                onDraftChange={handleDraftChange}
                onChange={changeQuantity}
                disabled={!sku || action.busy}
                controlRef={quantityControl}
              />
              <span role="status" className={sku && sku.stock > 10 ? "dtl-stock" : "dtl-stock is-low"}>
                {stockNote}
              </span>
            </div>
            {sku && (
              <span className="dtl-subtotal">
                合计 <strong className="lm-price">{money(sku.priceCents * displayQuantity)}</strong>
              </span>
            )}
          </div>

          <div className="dtl-purchase">
            <div className="dtl-cta">
              <button
                type="button"
                className="lm-btn primary dtl-buy-now"
                disabled={loading || action.busy || soldOut}
                onClick={() => buy(true)}
              >
                立即购买
              </button>
              {action.notice ? (
                <Link className="lm-btn dtl-cart-link" to="/cart">
                  查看购物袋
                </Link>
              ) : (
                <button
                  type="button"
                  className="lm-btn dtl-add-cart"
                  disabled={loading || action.busy || soldOut}
                  onClick={() => buy(false)}
                >
                  <ShoppingBag size={17} aria-hidden="true" /> 加入购物袋
                </button>
              )}
            </div>
            <FavoriteButton id={product.id} labeled />
          </div>

          <Feedback error={action.error} notice={action.notice} />

          {/* 免运费、库存保留、会员折扣与评价规则只在这里出现一次。 */}
          <ul className="dtl-service" aria-label="配送、会员与评价服务">
            <li>
              <Truck size={14} aria-hidden="true" />
              <span>全场免运费 · 下单后为你保留库存 30 分钟</span>
            </li>
            <li>
              <BadgePercent size={14} aria-hidden="true" />
              <span>会员折扣 白银满 ¥500 享 98 折 · 黄金满 ¥2,000 享 95 折</span>
            </li>
            <li>
              <MessageSquare size={14} aria-hidden="true" />
              <span>确认收货后可评分，最多 5 张晒图</span>
            </li>
          </ul>
        </section>
      </div>

      {/* 下半页：一幅生活场景 → 一个值得看近的局部 → 规格与评价 → 同类在售。 */}
      {sceneVisible && sceneFrame && sceneUrl && (
        <section className="dtl-section dtl-scene" aria-labelledby="product-scene-title">
          <div className="dtl-section-head">
            <h2 id="product-scene-title">使用场景</h2>
            <span className="dtl-section-note">{sceneFrame.place ?? "生活场景"}</span>
          </div>
          <div className="dtl-scene-body">
            <figure
              className="dtl-scene-media"
              style={
                sceneFrame.size
                  ? { aspectRatio: `${sceneFrame.size[0]} / ${sceneFrame.size[1]}` }
                  : undefined
              }
            >
              <img
                src={sceneUrl}
                alt={sceneFrame.alt ?? `${product.title} 的使用场景`}
                loading="lazy"
                decoding="async"
                onError={() => markUrlFailed(sceneUrl)}
              />
              <button
                type="button"
                className="dtl-zoom is-onfigure"
                aria-label="放大查看使用场景"
                onClick={() => setViewerId(sceneFrame.id)}
              >
                <Maximize2 size={15} aria-hidden="true" />
                看大图
              </button>
            </figure>
            <div className="dtl-scene-copy">
              {sceneLine && <p className="dtl-scene-line">{sceneLine}</p>}
              {sceneNotice && (
                <p
                  className={
                    sceneNotice.tone === "warning" ? "dtl-scene-source is-warning" : "dtl-scene-source"
                  }
                >
                  <span className="dtl-photo-badge">{sceneNotice.badge}</span>{" "}
                </p>
              )}
              {!detailVisible && (
                <button type="button" className="dtl-back-buy" onClick={backToBuy}>
                  回到购买信息
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {detailVisible && detailFrame && detailUrl && (
        <section className="dtl-section dtl-closeup" aria-labelledby="product-closeup-title">
          <div className="dtl-section-head">
            <h2 id="product-closeup-title">看近一点</h2>
            <span className="dtl-section-note">{detailFrame.caption ?? "局部细节"}</span>
          </div>
          <div className="dtl-closeup-body">
            <figure
              className="dtl-closeup-media"
              style={detailFrame.size ? { maxWidth: `${detailFrame.size[0]}px` } : undefined}
            >
              <button
                type="button"
                aria-label="放大查看局部图"
                onClick={() => setViewerId(detailFrame.id)}
              >
                <img
                  src={detailUrl}
                  alt={detailFrame.alt ?? `${product.title} 的局部`}
                  loading="lazy"
                  decoding="async"
                  onError={() => markUrlFailed(detailUrl)}
                />
              </button>
            </figure>
            <div className="dtl-closeup-copy">
              {detailNotice && <p className="dtl-closeup-note">{detailNotice.badge}</p>}
              <button type="button" className="dtl-back-buy" onClick={backToBuy}>
                回到购买信息
                <ChevronRight size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="dtl-section dtl-specinfo" aria-labelledby="product-specinfo-title">
        <div className="dtl-section-head">
          <h2 id="product-specinfo-title">规格信息</h2>
          {sku && <span className="dtl-section-note">当前规格：{sku.specSummary}</span>}
        </div>
        {product.description && product.description !== product.subtitle && (
          <p className="dtl-desc">{product.description}</p>
        )}
        <dl className="dtl-attrs">
          {rows.map(({ name, value }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <ReviewsSection product={product} />

      <RelatedSection product={product} />

      {viewerId && viewerFrames.length > 0 && (
        <PhotoViewer
          title={product.title}
          frames={viewerFrames}
          activeId={viewerId}
          onChange={setViewerId}
          onClose={() => setViewerId(null)}
          onBackToBuy={backToBuy}
          onImageError={(frame) => markUrlFailed(frame.url)}
        />
      )}

      <div ref={sentinelRef} className="dtl-bar-sentinel" aria-hidden="true" />

      <div className="dtl-buybar" data-hidden={atEnd ? "true" : undefined}>
        <div className="dtl-buybar-inner">
          <div className="dtl-buybar-price">
            <span>
              合计{sku && <small>{sku.specSummary}</small>}
            </span>
            <strong className="lm-price">{sku ? money(sku.priceCents * displayQuantity) : "—"}</strong>
          </div>
          <div className="dtl-buybar-actions">
            {action.notice ? (
              <Link className="lm-btn dtl-buybar-add" to="/cart">
                查看购物袋
              </Link>
            ) : (
              <button
                type="button"
                className="lm-btn dtl-buybar-add"
                aria-label="加入购物袋"
                disabled={loading || action.busy || soldOut}
                onClick={() => buy(false)}
              >
                <ShoppingBag size={17} aria-hidden="true" />
                <span>购物袋</span>
              </button>
            )}
            <button
              type="button"
              className="lm-btn primary dtl-buybar-buy"
              disabled={loading || action.busy || soldOut}
              onClick={() => buy(true)}
            >
              立即购买
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

export function ProductDetailPage() {
  const { id } = useParams();
  const valid = id && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
  const productId = valid ? Number(id) : undefined;
  const product = useResource<ProductDetail>(valid ? `/catalog/products/${id}` : null);
  const matched = Boolean(product.data && product.data.id === productId);
  return (
    <div className="lm-container narrow lm-page lm-detail-page">
      {!valid ? (
        <Empty title="商品不存在">
          <Link className="lm-btn primary" to="/products">
            返回商品列表
          </Link>
        </Empty>
      ) : (
        <>
          <ResourceState
            loading={product.loading}
            error={product.error}
            retry={product.reload}
          />
          {matched && product.data && (
            <ProductView key={product.data.id} product={product.data} />
          )}
        </>
      )}
    </div>
  );
}

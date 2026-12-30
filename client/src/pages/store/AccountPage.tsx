import { startTransition, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Heart, MapPin, MessageSquare, Plus, UserRound } from "lucide-react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, query, useAction, useResource } from "../../lib/api";
import type { Page } from "../../lib/api";
import {
  date,
  memberDiscount,
  memberTier,
  money,
  number,
  validPassword,
} from "../../lib/format";
import { AddressForm } from "./AddressForm";
import { ProductCard } from "./ProductCard";
import { ProductPhoto } from "../../components/ProductPhoto";
import { notifyStoreIdentityMayChange } from "../../lib/storeSessionSync";
import { useStore } from "./StoreContext";
import {
  ConfirmButton,
  Empty,
  Feedback,
  Pagination,
  ProductImage,
  Rating,
  ResourceState,
  ReviewPhotos,
} from "./StoreUI";
import type { Address, Favorite, ProductSummary, Review, User } from "./types";

const tabs = [
  { id: "profile", title: "账号与会员", icon: UserRound },
  { id: "addresses", title: "收货地址", icon: MapPin },
  { id: "favorites", title: "我的收藏", icon: Heart },
  { id: "reviews", title: "我的评价", icon: MessageSquare },
] as const;

type AccountTab = (typeof tabs)[number]["id"];
type MyReview = Review & { title: string; orderNo: string; isAnonymous: number; isVisible: number };

const nextMembership = {
  BRONZE: { tier: "SILVER", minimum: 50_000 },
  SILVER: { tier: "GOLD", minimum: 200_000 },
  GOLD: null,
} as const;

function accountHref(tab: AccountTab, page = 1) {
  return `/account${query({
    tab: tab === "profile" ? undefined : tab,
    page: page === 1 ? undefined : page,
  })}`;
}

function MembershipCard({ user }: { user: User }) {
  const next = nextMembership[user.memberTier];
  return (
    <section className="acc-member" aria-labelledby="account-membership-title">
      <div className="acc-member-main">
        <p className="acc-label">会员等级</p>
        <h2 id="account-membership-title">{memberTier[user.memberTier]}会员</h2>
        <p className="acc-member-perk">
          {user.memberTier === "BRONZE"
            ? memberDiscount.BRONZE
            : `全站商品享 ${memberDiscount[user.memberTier]}`}
        </p>
      </div>
      <dl className="acc-member-spent">
        <dt>累计实付</dt>
        <dd>{money(user.totalSpentCents)}</dd>
      </dl>
      {next ? (
        <div className="acc-member-progress">
          <progress
            aria-label={`距${memberTier[next.tier]}会员的累计消费进度`}
            value={Math.min(next.minimum, user.totalSpentCents)}
            max={next.minimum}
          />
          <div className="acc-member-caption">
            <span>
              距{memberTier[next.tier]}会员还差{" "}
              <strong>{money(Math.max(0, next.minimum - user.totalSpentCents))}</strong>
            </span>
            <span>累计实付满 {money(next.minimum)} 自动升级</span>
          </div>
        </div>
      ) : (
        <p className="acc-member-top">已达最高会员等级，长期享受全场 {memberDiscount.GOLD}。</p>
      )}
    </section>
  );
}

function isIdentityConflict(error: unknown) {
  return error instanceof ApiError &&
    error.status === 409 &&
    (error.code === "ACCOUNT_CHANGED" || error.code === "PROFILE_REFRESH_REQUIRED");
}

function ProfileTab({
  user,
  onIdentityNotice,
}: {
  user: User;
  onIdentityNotice: (message: string) => void;
}) {
  const {
    setUser,
    isSessionCurrent,
    sessionGeneration,
    identityChecking,
    reconcileIdentity,
  } = useStore();
  const navigate = useNavigate();
  // 表单打开时的顾客 ID；之后即使共享 Cookie 已换成另一个账号，也只用它校验而不选择写入对象。
  const openedUserId = useRef(user.id).current;
  const [nickname, setNickname] = useState(user.nickname);
  const [phone, setPhone] = useState(user.phone ?? "");
  const details = useAction();
  const security = useAction();
  const busy = details.busy || security.busy || identityChecking;

  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identityChecking) return;
    const generation = sessionGeneration;
    void details.run(async () => {
      if (!isSessionCurrent(generation)) return false;
      if (!nickname.trim()) throw new Error("请输入昵称。");
      try {
        const updated = await api<User>("/auth/profile", {
          method: "PATCH",
          json: {
            expectedUserId: openedUserId,
            nickname: nickname.trim(),
            phone: phone.trim() || null,
          },
        });
        if (!isSessionCurrent(generation)) return false;
        onIdentityNotice("");
        setUser(updated);
        setNickname(updated.nickname);
        setPhone(updated.phone ?? "");
      } catch (reason) {
        if (!isSessionCurrent(generation)) return false;
        if (isIdentityConflict(reason)) {
          onIdentityNotice("登录账号已变化，已刷新当前身份，请重新填写。");
          await reconcileIdentity();
          return false;
        }
        throw reason;
      }
    }, "基本资料已保存。");
  }

  function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identityChecking) return;
    const fields = new FormData(event.currentTarget);
    const currentPassword = String(fields.get("currentPassword"));
    const newPassword = String(fields.get("newPassword"));
    const generation = sessionGeneration;
    void security.run(async () => {
      if (!isSessionCurrent(generation)) return false;
      if (new TextEncoder().encode(currentPassword).length > 72) {
        throw new Error("当前密码不能超过 72 字节。");
      }
      if (!validPassword(newPassword)) {
        throw new Error("新密码须至少 8 位，包含英文字母和数字，且不超过 72 字节。");
      }
      if (newPassword !== fields.get("confirmation")) {
        throw new Error("两次输入的新密码不一致。");
      }
      try {
        await api<User>("/auth/profile", {
          method: "PATCH",
          json: { expectedUserId: openedUserId, currentPassword, newPassword },
        });
      } catch (reason) {
        if (!isSessionCurrent(generation)) return false;
        if (isIdentityConflict(reason)) {
          onIdentityNotice("登录账号已变化，已刷新当前身份，请重新填写。");
          await reconcileIdentity();
          return false;
        }
        throw reason;
      }
      if (!isSessionCurrent(generation)) return false;
      onIdentityNotice("");
      notifyStoreIdentityMayChange();
      startTransition(() => {
        setUser(null);
        navigate(`/login${query({ redirect: "/account" })}`, {
          replace: true,
          state: {
            email: user.email,
            notice: "密码已更新，原会话已退出，请使用新密码重新登录。",
          },
        });
      });
    });
  }

  return (
    <div className="acc-stack">
      <MembershipCard user={user} />
      <div className="acc-forms">
        <section className="acc-sec" aria-labelledby="account-profile-title">
          <h2 id="account-profile-title">基本资料</h2>
          <dl className="acc-meta is-inline">
            <div>
              <dt>登录邮箱</dt>
              <dd>{user.email}</dd>
            </div>
          </dl>
          <form className="acc-form" onSubmit={saveProfile}>
            <label className="lm-field">
              昵称
              <input
                name="nickname"
                autoComplete="nickname"
                required
                maxLength={80}
                disabled={busy}
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
              />
              <small className="lm-field-hint">结算与评价时展示这个昵称。</small>
            </label>
            <label className="lm-field">
              手机号（选填）
              <input
                name="phone"
                type="tel"
                autoComplete="tel"
                maxLength={24}
                disabled={busy}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
            <Feedback error={details.error} notice={details.notice} />
            <button className="lm-btn primary" disabled={busy}>
              {details.busy ? "正在保存…" : "保存资料"}
            </button>
          </form>
        </section>

        <section className="acc-sec" aria-labelledby="account-security-title">
          <h2 id="account-security-title">修改密码</h2>
          <p className="acc-note">修改成功后，所有设备上的登录会话都将立即退出。</p>
          <form className="acc-form" onSubmit={changePassword}>
            <label className="lm-field">
              当前密码
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
                disabled={busy}
              />
            </label>
            <div className="lm-field">
              <label htmlFor="account-new-password">新密码</label>
              <input
                id="account-new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                aria-describedby="account-new-password-hint"
                required
                disabled={busy}
              />
              <small id="account-new-password-hint" className="lm-field-hint">
                至少 8 位，含英文字母和数字，不超过 72 字节。
              </small>
            </div>
            <label className="lm-field">
              确认新密码
              <input
                name="confirmation"
                type="password"
                autoComplete="new-password"
                required
                disabled={busy}
              />
            </label>
            <Feedback error={security.error} notice={security.notice} />
            <button className="lm-btn primary" disabled={busy}>
              {security.busy ? "正在更新…" : "更新密码"}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

function AddressesTab() {
  const addresses = useResource<Address[]>("/addresses");
  const [editor, setEditor] = useState<{ address?: Address } | null>(null);
  const action = useAction();

  return (
    <section className="acc-panel" aria-labelledby="account-addresses-title">
      <header className="acc-panel-head">
        <div>
          <h2 id="account-addresses-title">收货地址</h2>
          <p className="acc-panel-note">结算时可从已保存的地址中直接选用。</p>
        </div>
        <button
          type="button"
          className="lm-btn primary compact"
          disabled={action.busy}
          onClick={() => setEditor({})}
        >
          <Plus size={15} aria-hidden="true" /> 新增收货地址
        </button>
      </header>
      <Feedback error={action.error} notice={action.notice} />
      <ResourceState loading={addresses.loading} error={addresses.error} retry={addresses.reload} />
      {addresses.data &&
        (addresses.data.length > 0 ? (
          <ul className="acc-addr-list">
            {addresses.data.map((address) => (
              <li className="acc-addr" key={address.id}>
                <div className="acc-addr-main">
                  <div className="acc-addr-top">
                    <strong>{address.recipientName}</strong>
                    <span className="acc-mono">{address.phone}</span>
                    {Boolean(address.isDefault) && <span className="acc-badge">默认收货地址</span>}
                  </div>
                  <p className="acc-addr-detail">
                    {address.province} {address.city} {address.district} {address.detail}
                  </p>
                </div>
                <div className="acc-addr-actions">
                  {!address.isDefault && (
                    <button
                      type="button"
                      className="lm-btn compact"
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(async () => {
                          await api(`/addresses/${address.id}/default`, { method: "POST" });
                          addresses.reload();
                        }, "默认地址已更新。")
                      }
                    >
                      设为默认
                    </button>
                  )}
                  <button
                    type="button"
                    className="lm-btn compact"
                    disabled={action.busy}
                    onClick={() => setEditor({ address })}
                  >
                    编辑
                  </button>
                  <ConfirmButton
                    title="删除收货地址？"
                    description={`确认删除 ${address.recipientName} 的收货地址？不会影响已有订单快照。`}
                    disabled={action.busy}
                    onConfirm={() =>
                      void action.run(async () => {
                        await api(`/addresses/${address.id}`, { method: "DELETE" });
                        addresses.reload();
                      }, "收货地址已删除。")
                    }
                  >
                    删除
                  </ConfirmButton>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="还没有收货地址">
            <p>新增收货地址后，结算时可直接选用。</p>
          </Empty>
        ))}

      {editor && (
        <AddressForm
          address={editor.address}
          onClose={() => setEditor(null)}
          onSave={() => {
            setEditor(null);
            addresses.reload();
          }}
        />
      )}
    </section>
  );
}

function FavoritesTab() {
  const { toggleFavorite, favoritePending } = useStore();
  const favorites = useResource<Favorite[]>("/favorites");
  /* 收藏接口只带封面与价格；用一次目录请求补齐 ProductCard 需要的字段，
     不逐件查询，也不按标题或下标猜测商品。 */
  const catalog = useResource<Page<ProductSummary>>(
    favorites.data?.length ? "/catalog/products?pageSize=100" : null,
  );
  const action = useAction();
  const products = new Map((catalog.data?.items ?? []).map((product) => [product.id, product]));
  const items = favorites.data ?? [];
  const available = items.filter((item) => item.available);
  const gone = items.filter((item) => !item.available);
  const preparing = available.length > 0 && catalog.loading && !catalog.data;

  function remove(favorite: Favorite) {
    void action.run(async () => {
      await toggleFavorite(favorite.productId, false);
      favorites.reload();
    }, "已取消收藏。");
  }

  return (
    <section className="acc-panel" aria-labelledby="account-favorites-title">
      <header className="acc-panel-head">
        <div>
          <h2 id="account-favorites-title">我的收藏</h2>
          <p className="acc-panel-note">收藏在这里只做保存，不会占用库存。</p>
        </div>
        {favorites.data && <span className="acc-panel-count">共 {number(items.length)} 件</span>}
      </header>
      <Feedback error={action.error} notice={action.notice} />
      <ResourceState loading={favorites.loading} error={favorites.error} retry={favorites.reload} />

      {preparing && (
        <p className="lm-loading" role="status">
          正在整理收藏…
        </p>
      )}

      {favorites.data && !preparing && items.length > 0 && (
        <>
          {available.length > 0 && (
            <ul className="acc-fav-grid">
              {available.map((favorite) => {
                const product = products.get(favorite.productId);
                const pending = action.busy || favoritePending.has(favorite.productId);
                return (
                  <li className="acc-fav" key={favorite.productId}>
                    {product ? (
                      <ProductCard product={product} />
                    ) : (
                      <div className="acc-fav-plain">
                        <span className="acc-fav-plain-media">
                          <ProductPhoto product={{ coverUrl: favorite.coverUrl }} />
                        </span>
                        <h3>{favorite.title}</h3>
                        {favorite.minPriceCents !== null && (
                          <strong className="acc-money">{money(favorite.minPriceCents)}</strong>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      className="acc-fav-remove"
                      aria-label={`取消收藏 ${favorite.title}`}
                      disabled={pending}
                      onClick={() => remove(favorite)}
                    >
                      <Heart size={13} fill="currentColor" aria-hidden="true" />
                      取消收藏
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {gone.length > 0 && (
            <section className="acc-fav-gone" aria-labelledby="account-favorites-gone">
              <header>
                <h3 id="account-favorites-gone">已下架或失效</h3>
                <span className="acc-panel-count">共 {number(gone.length)} 件</span>
              </header>
              <p className="acc-note">这些商品暂时无法购买，可保留或取消收藏。</p>
              <ul>
                {gone.map((favorite) => (
                  <li key={favorite.productId}>
                    <span className="acc-fav-gone-media">
                      <ProductPhoto product={{ coverUrl: favorite.coverUrl }} />
                    </span>
                    <div className="acc-fav-gone-copy">
                      <strong>{favorite.title}</strong>
                      <span className="lm-tag">已下架</span>
                    </div>
                    <button
                      type="button"
                      className="acc-fav-remove"
                      aria-label={`取消收藏 ${favorite.title}`}
                      disabled={action.busy || favoritePending.has(favorite.productId)}
                      onClick={() => remove(favorite)}
                    >
                      <Heart size={13} fill="currentColor" aria-hidden="true" />
                      取消收藏
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {favorites.data && items.length === 0 && (
        <Empty title="还没有收藏商品">
          <p>逛商品时点亮心形图标，即可收藏到这里。</p>
          <Link to="/products" className="lm-btn primary">
            去逛商品
          </Link>
        </Empty>
      )}
    </section>
  );
}

function ReviewsTab({ page, onPage }: { page: number; onPage: (page: number) => void }) {
  const { loading, error, data, reload } = useResource<Page<MyReview>>(
    `/reviews/mine${query({ page, pageSize: 10 })}`,
  );
  if (data && page > Math.max(1, data.totalPages)) {
    return <Navigate to={accountHref("reviews", Math.max(1, data.totalPages))} replace />;
  }

  return (
    <section className="acc-panel" aria-labelledby="account-reviews-title">
      <header className="acc-panel-head">
        <div>
          <h2 id="account-reviews-title">我的评价</h2>
          <p className="acc-panel-note">公开评价会展示在对应商品页，可点图片放大查看。</p>
        </div>
        {data && <span className="acc-panel-count">共 {number(data.total)} 条</span>}
      </header>
      <ResourceState loading={loading} error={error} retry={reload} />
      {data &&
        (data.items.length > 0 ? (
          <>
            <ul className="acc-reviews">
              {data.items.map((review) => (
                <li className="acc-review" key={review.id}>
                  <div className="acc-review-top">
                    <h3>{review.title}</h3>
                    <span className="acc-review-state">
                      <span className="lm-tag">{review.isVisible ? "已公开" : "已隐藏"}</span>
                      {Boolean(review.isAnonymous) && <span className="lm-tag">匿名</span>}
                    </span>
                  </div>
                  <div className="acc-review-head">
                    <Rating value={review.rating} />
                    {review.specSummary && (
                      <span className="acc-review-spec">{review.specSummary}</span>
                    )}
                    <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
                    <Link className="acc-review-order" to={`/orders/${review.orderNo}`}>
                      订单 {review.orderNo}
                    </Link>
                  </div>
                  <p className="acc-review-body">{review.content}</p>
                  <ReviewPhotos images={review.images} />
                  {review.adminReply && (
                    <div className="acc-review-reply">
                      <div>
                        <strong>商家回复</strong>
                        {review.repliedAt && (
                          <time dateTime={review.repliedAt}>{date(review.repliedAt)}</time>
                        )}
                      </div>
                      <p>{review.adminReply}</p>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <Pagination page={page} totalPages={data.totalPages} onChange={onPage} />
          </>
        ) : (
          <Empty title="还没有发表评价">
            <p>确认收货后，可在订单详情中对已购商品评分晒图。</p>
            <Link to="/orders" className="lm-btn primary">
              查看我的订单
            </Link>
          </Empty>
        ))}
    </section>
  );
}

export function AccountPage() {
  const { user } = useStore();
  const [identityNotice, setIdentityNotice] = useState("");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const requestedTab = params.get("tab");
  const tab = tabs.find(({ id }) => id === requestedTab)?.id ?? "profile";
  const requestedPage = params.get("page");
  const page =
    requestedPage && /^[1-9][0-9]{0,6}$/.test(requestedPage)
      ? Math.min(Number(requestedPage), 1_000_000)
      : 1;
  if (!user) return null;

  return (
    <div className="lm-container narrow lm-page acc-account">
      <header className="acc-account-head">
        <div>
          <h1>个人中心</h1>
          <p className="acc-account-who">
            {user.nickname}
            <span aria-hidden="true"> · </span>
            <span className="acc-account-mail">{user.email}</span>
          </p>
        </div>
        <Link className="acc-account-orders" to="/orders">
          我的订单 <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </header>

      {identityNotice && <Feedback error={identityNotice} />}

      <div className="acc-shell">
        <nav className="acc-side" aria-label="个人中心栏目">
          {tabs.map(({ id, title, icon: Icon }) => (
            <Link key={id} to={accountHref(id)} aria-current={tab === id ? "page" : undefined}>
              <Icon size={17} aria-hidden="true" strokeWidth={1.7} />
              <span>{title}</span>
            </Link>
          ))}
        </nav>
        <div className="acc-main" key={user.id}>
          {tab === "profile" && <ProfileTab user={user} onIdentityNotice={setIdentityNotice} />}
          {tab === "addresses" && <AddressesTab />}
          {tab === "favorites" && <FavoritesTab />}
          {tab === "reviews" && (
            <ReviewsTab page={page} onPage={(next) => navigate(accountHref("reviews", next))} />
          )}
        </div>
      </div>
    </div>
  );
}

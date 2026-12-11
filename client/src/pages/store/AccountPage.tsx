import { startTransition, useState } from "react";
import type { FormEvent } from "react";
import { Heart, MapPin, MessageSquare, Plus, UserRound } from "lucide-react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { api, query, useAction, useResource } from "../../lib/api";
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
import type { Address, Favorite, Review, User } from "./types";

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
    <section className="lm-member-card" aria-labelledby="account-membership-title">
      <div className="lm-member-top">
        <div>
          <h2 id="account-membership-title">{memberTier[user.memberTier]}会员</h2>
          <p className="lm-muted">
            {user.memberTier === "BRONZE"
              ? memberDiscount.BRONZE
              : `全站商品享 ${memberDiscount[user.memberTier]}`}
          </p>
        </div>
        <dl className="lm-member-spent">
          <dt>累计实付</dt>
          <dd>{money(user.totalSpentCents)}</dd>
        </dl>
      </div>
      {next ? (
        <div className="lm-member-progress">
          <progress
            aria-label={`距${memberTier[next.tier]}会员的累计消费进度`}
            value={Math.min(next.minimum, user.totalSpentCents)}
            max={next.minimum}
          />
          <div className="lm-member-caption">
            <span>
              距{memberTier[next.tier]}会员还差{" "}
              <strong>{money(Math.max(0, next.minimum - user.totalSpentCents))}</strong>
            </span>
            <span>累计实付满 {money(next.minimum)} 自动升级</span>
          </div>
        </div>
      ) : (
        <p className="lm-muted">已达最高会员等级，长期享受全场 95 折。</p>
      )}
    </section>
  );
}

function ProfileTab({ user }: { user: User }) {
  const { setUser } = useStore();
  const navigate = useNavigate();
  const [nickname, setNickname] = useState(user.nickname);
  const [phone, setPhone] = useState(user.phone ?? "");
  const details = useAction();
  const security = useAction();
  const busy = details.busy || security.busy;

  function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void details.run(async () => {
      if (!nickname.trim()) throw new Error("请输入昵称。");
      const updated = await api<User>("/auth/profile", {
        method: "PATCH",
        json: { nickname: nickname.trim(), phone: phone.trim() || null },
      });
      setUser(updated);
      setNickname(updated.nickname);
      setPhone(updated.phone ?? "");
    }, "基本资料已保存。");
  }

  function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const currentPassword = String(fields.get("currentPassword"));
    const newPassword = String(fields.get("newPassword"));
    void security.run(async () => {
      if (new TextEncoder().encode(currentPassword).length > 72) {
        throw new Error("当前密码不能超过 72 字节。");
      }
      if (!validPassword(newPassword)) {
        throw new Error("新密码须至少 8 位，包含英文字母和数字，且不超过 72 字节。");
      }
      if (newPassword !== fields.get("confirmation")) {
        throw new Error("两次输入的新密码不一致。");
      }
      await api<User>("/auth/profile", {
        method: "PATCH",
        json: { currentPassword, newPassword },
      });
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
    <div className="lm-account-stack">
      <MembershipCard user={user} />
      <div className="lm-profile-forms">
        <section className="lm-surface lm-panel" aria-labelledby="account-profile-title">
          <h2 id="account-profile-title">基本资料</h2>
          <dl className="lm-meta-dl">
            <div>
              <dt>登录邮箱</dt>
              <dd>{user.email}</dd>
            </div>
          </dl>
          <Feedback error={details.error} notice={details.notice} />
          <form className="lm-stack-form" onSubmit={saveProfile}>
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
            <button className="lm-btn primary" disabled={busy}>
              {details.busy ? "正在保存…" : "保存资料"}
            </button>
          </form>
        </section>

        <section className="lm-surface lm-panel" aria-labelledby="account-security-title">
          <h2 id="account-security-title">修改密码</h2>
          <p className="lm-muted">修改成功后，所有设备上的登录会话都将立即退出。</p>
          <Feedback error={security.error} />
          <form className="lm-stack-form" onSubmit={changePassword}>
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
    <section className="lm-account-stack" aria-labelledby="account-addresses-title">
      <header className="lm-section-head">
        <h2 id="account-addresses-title">收货地址</h2>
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
          <ul className="lm-addr-list">
            {addresses.data.map((address) => (
              <li className="lm-surface lm-addr-card" key={address.id}>
                <div>
                  <div className="lm-addr-top">
                    <strong>{address.recipientName}</strong>
                    <span className="lm-muted">{address.phone}</span>
                    {Boolean(address.isDefault) && <span className="lm-tag">默认地址</span>}
                  </div>
                  <p className="lm-addr-detail">
                    {address.province} {address.city} {address.district} {address.detail}
                  </p>
                </div>
                <div className="lm-actions">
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
  const action = useAction();

  return (
    <section className="lm-account-stack" aria-labelledby="account-favorites-title">
      <header className="lm-section-head">
        <h2 id="account-favorites-title">我的收藏</h2>
        {favorites.data && <span className="lm-muted">共 {number(favorites.data.length)} 件</span>}
      </header>
      <Feedback error={action.error} notice={action.notice} />
      <ResourceState loading={favorites.loading} error={favorites.error} retry={favorites.reload} />
      {favorites.data &&
        (favorites.data.length > 0 ? (
          <ul className="lm-fav-grid">
            {favorites.data.map((favorite) => (
              <li className="lm-fav-card" key={favorite.productId}>
                {favorite.available ? (
                  <Link className="lm-fav-link" to={`/products/${favorite.productId}`}>
                    <span className="lm-card-media">
                      <ProductImage src={favorite.coverUrl} />
                    </span>
                    <h3>{favorite.title}</h3>
                  </Link>
                ) : (
                  <div className="lm-fav-link">
                    <span className="lm-card-media">
                      <ProductImage src={favorite.coverUrl} />
                    </span>
                    <h3>{favorite.title}</h3>
                  </div>
                )}
                <div className="lm-fav-meta">
                  {favorite.minPriceCents !== null ? (
                    <strong className="lm-price">
                      {money(favorite.minPriceCents)} <small>起</small>
                    </strong>
                  ) : (
                    <span className="lm-muted">暂无价格</span>
                  )}
                  <span className="lm-tag">{favorite.available ? "在售" : "已下架"}</span>
                </div>
                <button
                  type="button"
                  className="lm-btn compact lm-unfav-btn"
                  aria-label={`取消收藏 ${favorite.title}`}
                  disabled={action.busy || favoritePending.has(favorite.productId)}
                  onClick={() =>
                    void action.run(async () => {
                      await toggleFavorite(favorite.productId, false);
                      favorites.reload();
                    }, "已取消收藏。")
                  }
                >
                  <Heart size={14} fill="currentColor" aria-hidden="true" /> 取消收藏
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="还没有收藏商品">
            <p>逛商品时点亮心形图标，即可收藏到这里。</p>
            <Link to="/products" className="lm-btn primary">
              去逛商品
            </Link>
          </Empty>
        ))}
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
    <section className="lm-account-stack" aria-labelledby="account-reviews-title">
      <header className="lm-section-head">
        <h2 id="account-reviews-title">我的评价</h2>
        {data && <span className="lm-muted">共 {number(data.total)} 条</span>}
      </header>
      <ResourceState loading={loading} error={error} retry={reload} />
      {data &&
        (data.items.length > 0 ? (
          <>
            <ul className="lm-review-list">
              {data.items.map((review) => (
                <li className="lm-review-item" key={review.id}>
                  <div className="lm-review-top">
                    <h3>{review.title}</h3>
                    <span className="lm-tag">
                      {review.isVisible ? "已公开" : "已隐藏"}
                      {review.isAnonymous ? " · 匿名" : ""}
                    </span>
                  </div>
                  <div className="lm-review-head">
                    <Rating value={review.rating} />
                    {review.specSummary && <span className="lm-muted">{review.specSummary}</span>}
                    <time dateTime={review.createdAt}>{date(review.createdAt)}</time>
                    <Link to={`/orders/${review.orderNo}`}>订单 {review.orderNo}</Link>
                  </div>
                  <p className="lm-review-body">{review.content}</p>
                  <ReviewPhotos images={review.images} />
                  {review.adminReply && (
                    <div className="lm-review-reply">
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
    <div className="lm-container lm-page lm-account">
      <header className="lm-page-head">
        <div>
          <h1>个人中心</h1>
        </div>
      </header>
      <div className="lm-account-layout">
        <nav className="lm-account-nav" aria-label="个人中心栏目">
          {tabs.map(({ id, title, icon: Icon }) => (
            <Link
              key={id}
              to={accountHref(id)}
              aria-current={tab === id ? "page" : undefined}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{title}</span>
            </Link>
          ))}
        </nav>
        <div className="lm-account-body" key={user.id}>
          {tab === "profile" && <ProfileTab user={user} />}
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

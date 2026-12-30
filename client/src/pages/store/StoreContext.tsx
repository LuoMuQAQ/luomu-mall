import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { api, ApiError, bindApiSession, message, query, useResource } from "../../lib/api";
import type { Resource } from "../../lib/api";
import { resolveCartRefresh } from "../../lib/sessionScope";
import { notifyStoreIdentityMayChange, subscribeStoreIdentityMayChange } from "../../lib/storeSessionSync";
import type { CartRefreshScope } from "../../lib/sessionScope";
import type { CartItem, Category, Coupon, Favorite, User } from "./types";

interface StoreState {
  user: User | null;
  loading: boolean;
  sessionError: string;
  /** 当前登录会话代次；账户切换或退出后重新登录都会递增。 */
  sessionGeneration: number;
  /** 响应到达时用它判断发起请求的登录会话是否仍然有效。 */
  isSessionCurrent: (generation: number) => boolean;
  /** 正在通过 /api/auth/me 核对身份时，旧表单应暂停写入。 */
  identityChecking: boolean;
  setUser: (user: User | null) => void;
  refreshUser: () => Promise<void>;
  reconcileIdentity: () => Promise<void>;
  refreshCart: () => Promise<void>;
  cartCount: number;
  favoriteIds: ReadonlySet<number>;
  favoritePending: ReadonlySet<number>;
  toggleFavorite: (productId: number, next?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  loginHref: string;
  categories: Category[];
  coupons: Coupon[];
  categoryResource: Resource<Category[]>;
  couponResource: Resource<Coupon[]>;
}

function useStoreState(): StoreState {
  const [user, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [identityChecking, setIdentityChecking] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [cartCount, setCartCount] = useState(0);
  const [favoriteIds, setFavoriteIds] = useState<ReadonlySet<number>>(() => new Set());
  const [favoritePending, setFavoritePending] = useState<ReadonlySet<number>>(() => new Set());
  const session = useRef(0);
  const identityCheck = useRef<{
    controller: AbortController;
    promise: Promise<void>;
    queueRecheck: (reportError: boolean) => void;
  } | null>(null);
  const currentId = useRef<number | undefined>(undefined);
  const cartRequest = useRef(0);
  const favoriteChanges = useRef<Map<number, boolean> | null>(null);
  const pendingFavorites = useRef(new Set<number>());
  const navigate = useNavigate();
  const location = useLocation();
  const loginHref = "/login" + query({ redirect: location.pathname + location.search + location.hash });
  const categoryResource = useResource<Category[]>("/catalog/categories");
  const couponResource = useResource<Coupon[]>("/catalog/coupons/available");

  const isSessionCurrent = useCallback((generation: number) => generation === session.current, []);

  // 让 `api()` 在派发全局登录失效之前比对会话代次：旧会话晚到的 401 不得退出新账户。
  useEffect(() => {
    bindApiSession(() => session.current);
  }, []);

  const setUser = useCallback((next: User | null) => {
    if (next?.id !== currentId.current) {
      currentId.current = next?.id;
      session.current++;
      favoriteChanges.current = null;
      pendingFavorites.current.clear();
      setCartCount(0);
      setFavoriteIds(new Set());
      setFavoritePending(new Set());
    }
    setCurrentUser(next);
    setSessionError("");
    setLoading(false);
  }, []);

  const checkIdentity = useCallback((reportError: boolean) => {
    const active = identityCheck.current;
    if (active) {
      // 首次加载与后续核对共用同一个请求；进行中触发只合并排队一次补查。
      active.queueRecheck(reportError);
      return active.promise;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let recheck = false;
    let showError = reportError;
    const promise = (async () => {
      setIdentityChecking(true);
      try {
        do {
          recheck = false;
          const generation = session.current;
          // 若收到新通知，本次响应已不能确认当前身份，连 401 或错误也留给补查决定。
          const isObsolete = () => signal.aborted || recheck || generation !== session.current;
          try {
            const next = await api<User>("/auth/me", { signal, manualAuth: true });
            if (!isObsolete()) setUser(next);
          } catch (error) {
            if (isObsolete()) continue;
            if (error instanceof ApiError && error.status === 401) setUser(null);
            else if (showError) {
              setSessionError(message(error));
              setLoading(false);
            }
            /* 后台核对失败时保留当前界面，后续触发可再次核对。 */
          }
        } while (recheck && !signal.aborted);
      } finally {
        if (!signal.aborted) {
          identityCheck.current = null;
          setIdentityChecking(false);
        }
      }
    })();
    identityCheck.current = {
      controller,
      promise,
      queueRecheck(nextReportError) {
        recheck = true;
        showError ||= nextReportError;
      },
    };
    return promise;
  }, [setUser]);

  const refreshUser = useCallback(() => checkIdentity(true), [checkIdentity]);
  const reconcileIdentity = useCallback(() => checkIdentity(false), [checkIdentity]);

  useEffect(() => {
    const onSignout = () => setUser(null);
    const check = () => void reconcileIdentity();
    const unsubscribe = subscribeStoreIdentityMayChange(check);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("luomu:store-signout", onSignout);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    void refreshUser();
    return () => {
      unsubscribe();
      window.removeEventListener("luomu:store-signout", onSignout);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      identityCheck.current?.controller.abort();
      identityCheck.current = null;
    };
  }, [reconcileIdentity, refreshUser, setUser]);

  const refreshCart = useCallback(async (signal?: AbortSignal) => {
    if (currentId.current === undefined) return;
    const generation = session.current;
    const request = ++cartRequest.current;
    // 购物袋刷新自行处理认证错误：迟到的旧会话 401 不得派发全局退出，
    // 也只有仍属当前会话、仍是当前请求且未被取消的响应才能改动界面。
    const scope = (): CartRefreshScope => ({
      generation,
      currentGeneration: session.current,
      request,
      currentRequest: cartRequest.current,
      aborted: Boolean(signal?.aborted),
    });
    try {
      const { items } = await api<{ items: CartItem[] }>("/cart", {
        signal,
        manualAuth: true,
      });
      if (resolveCartRefresh(scope(), { ok: true }) === "apply") {
        setCartCount(items.reduce((count, item) => count + item.quantity, 0));
      }
    } catch (error) {
      const outcome = resolveCartRefresh(scope(), {
        ok: false,
        status: error instanceof ApiError ? error.status : undefined,
        code: error instanceof ApiError ? error.code : undefined,
      });
      // 当前会话真实失效时沿用项目现有的登录失效流程；迟到或非认证错误只是忽略。
      if (outcome === "signout") window.dispatchEvent(new Event("luomu:store-signout"));
      /* 其他购物袋错误由购物袋页面直接展示。 */
    }
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (userId === undefined) return;
    const controller = new AbortController();
    const generation = session.current;
    const changes = new Map<number, boolean>();
    favoriteChanges.current = changes;
    void refreshCart(controller.signal);
    api<Favorite[]>("/favorites", { signal: controller.signal })
      .then((items) => {
        if (controller.signal.aborted || generation !== session.current) return;
        const ids = new Set(items.map((item) => item.productId));
        for (const [id, saved] of changes) {
          if (saved) ids.add(id);
          else ids.delete(id);
        }
        setFavoriteIds(ids);
      })
      .catch(() => {
        /* Account favorites tab surfaces retry if needed. */
      })
      .finally(() => {
        if (favoriteChanges.current === changes) favoriteChanges.current = null;
      });
    return () => controller.abort();
  }, [userId, refreshCart]);

  async function toggleFavorite(productId: number, next = !favoriteIds.has(productId)) {
    if (!user) {
      navigate(loginHref);
      return;
    }
    if (pendingFavorites.current.has(productId)) return;
    const generation = session.current;
    pendingFavorites.current.add(productId);
    setFavoritePending(new Set(pendingFavorites.current));
    try {
      await api(`/favorites/${productId}`, { method: next ? "POST" : "DELETE" });
      if (session.current !== generation) return;
      favoriteChanges.current?.set(productId, next);
      setFavoriteIds((current) => {
        const ids = new Set(current);
        if (next) ids.add(productId);
        else ids.delete(productId);
        return ids;
      });
    } finally {
      if (session.current === generation) {
        pendingFavorites.current.delete(productId);
        setFavoritePending(new Set(pendingFavorites.current));
      }
    }
  }

  async function logout() {
    const generation = session.current;
    await api("/auth/logout", { method: "POST" });
    // 退出请求返回前若另一个标签页已切换账号，迟到的旧响应不得清掉新身份。
    if (generation !== session.current) return;
    notifyStoreIdentityMayChange();
    setUser(null);
  }

  const categories = categoryResource.data ?? [];

  return {
    user,
    loading,
    sessionError,
    sessionGeneration: session.current,
    isSessionCurrent,
    identityChecking,
    setUser,
    refreshUser,
    reconcileIdentity,
    refreshCart,
    cartCount,
    favoriteIds,
    favoritePending,
    toggleFavorite,
    logout,
    loginHref,
    categories,
    coupons: couponResource.data ?? [],
    categoryResource,
    couponResource,
  };
}

const StoreContext = createContext<StoreState | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const store = useStoreState();
  return <StoreContext value={store}>{children}</StoreContext>;
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) throw new Error("StoreProvider is missing");
  return context;
}

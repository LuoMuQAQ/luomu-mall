import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { api, ApiError, message, query, useResource } from "../../lib/api";
import type { Resource } from "../../lib/api";
import type { CartItem, Category, Coupon, Favorite, Page, ProductSummary, User } from "./types";

interface StoreState {
  user: User | null;
  loading: boolean;
  sessionError: string;
  /** 当前登录会话代次；账户切换或退出后重新登录都会递增。 */
  sessionGeneration: number;
  /** 响应到达时用它判断发起请求的登录会话是否仍然有效。 */
  isSessionCurrent: (generation: number) => boolean;
  setUser: (user: User | null) => void;
  refreshUser: () => Promise<void>;
  refreshCart: () => Promise<void>;
  cartCount: number;
  favoriteIds: ReadonlySet<number>;
  favoritePending: ReadonlySet<number>;
  toggleFavorite: (productId: number, next?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  loginHref: string;
  categories: Category[];
  categoryCounts: Readonly<Record<number, number>>;
  coupons: Coupon[];
  categoryResource: Resource<Category[]>;
  couponResource: Resource<Coupon[]>;
}

function useStoreState(): StoreState {
  const [user, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState("");
  const [cartCount, setCartCount] = useState(0);
  const [favoriteIds, setFavoriteIds] = useState<ReadonlySet<number>>(() => new Set());
  const [favoritePending, setFavoritePending] = useState<ReadonlySet<number>>(() => new Set());
  const session = useRef(0);
  const currentId = useRef<number | undefined>(undefined);
  const cartRequest = useRef(0);
  const favoriteChanges = useRef<Map<number, boolean> | null>(null);
  const pendingFavorites = useRef(new Set<number>());
  const navigate = useNavigate();
  const location = useLocation();
  const loginHref = "/login" + query({ redirect: location.pathname + location.search + location.hash });
  const categoryResource = useResource<Category[]>("/catalog/categories");
  const couponResource = useResource<Coupon[]>("/catalog/coupons/available");
  const catalogIndex = useResource<Page<ProductSummary>>("/catalog/products?pageSize=100");

  const isSessionCurrent = useCallback((generation: number) => generation === session.current, []);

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

  const refreshUser = useCallback(async (signal?: AbortSignal) => {
    const generation = session.current;
    try {
      const next = await api<User>("/auth/me", { signal });
      if (!signal?.aborted && generation === session.current) setUser(next);
    } catch (error) {
      if (signal?.aborted || generation !== session.current) return;
      if (error instanceof ApiError && error.status === 401) setUser(null);
      else {
        setSessionError(message(error));
        setLoading(false);
      }
    }
  }, [setUser]);

  useEffect(() => {
    const controller = new AbortController();
    const onSignout = () => setUser(null);
    window.addEventListener("luomu:store-signout", onSignout);
    void refreshUser(controller.signal);
    return () => {
      controller.abort();
      window.removeEventListener("luomu:store-signout", onSignout);
    };
  }, [refreshUser, setUser]);

  const refreshCart = useCallback(async (signal?: AbortSignal) => {
    if (currentId.current === undefined) return;
    const generation = session.current;
    const request = ++cartRequest.current;
    try {
      const { items } = await api<{ items: CartItem[] }>("/cart", { signal });
      if (!signal?.aborted && generation === session.current && request === cartRequest.current) {
        setCartCount(items.reduce((count, item) => count + item.quantity, 0));
      }
    } catch {
      /* Cart page surfaces cart errors directly. */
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
    await api("/auth/logout", { method: "POST" });
    setUser(null);
  }

  const categories = categoryResource.data ?? [];
  const categoryCounts: Record<number, number> = {};
  if (catalogIndex.data) {
    const parentOf = new Map<number, number | null>(categories.map((c) => [c.id, c.parentId]));
    for (const product of catalogIndex.data.items) {
      const topId = parentOf.get(product.categoryId) ?? product.categoryId;
      categoryCounts[topId] = (categoryCounts[topId] ?? 0) + 1;
    }
  }

  return {
    user,
    loading,
    sessionError,
    sessionGeneration: session.current,
    isSessionCurrent,
    setUser,
    refreshUser,
    refreshCart,
    cartCount,
    favoriteIds,
    favoritePending,
    toggleFavorite,
    logout,
    loginHref,
    categories,
    categoryCounts,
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

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import {
  hasQuickPick,
  readQuickPick,
  withoutQuickPickHref,
} from "../../lib/pickRedirect";
import type { Pick } from "./HomeQuickShop";

const ENTRY_KEY = "luomu.quickPick.entry.v1";
const ENTRY_MAX_AGE = 6 * 60 * 60 * 1000;

interface StoredEntry {
  id: number;
  entry: string;
  at: number;
}

function entryStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

/** 记住真实触发入口（白点 / 日常精选加号 / 目录加号），跨登录返回仍按入口类型查找。 */
function rememberEntry(id: number, element: HTMLElement | null) {
  const entry = element?.dataset.pickEntry;
  if (!entry) return;
  const box = entryStorage();
  if (!box) return;
  try {
    box.setItem(ENTRY_KEY, JSON.stringify({ id, entry, at: Date.now() } satisfies StoredEntry));
  } catch {
    /* 浏览器禁止存储时只依赖当前页面里的真实元素。 */
  }
}

function storedEntry(id: number): string | undefined {
  const box = entryStorage();
  if (!box) return undefined;
  try {
    const value = JSON.parse(box.getItem(ENTRY_KEY) ?? "null") as Partial<StoredEntry> | null;
    if (value?.id !== id || typeof value.entry !== "string") return undefined;
    if (!Number.isFinite(value.at) || Date.now() - Number(value.at) > ENTRY_MAX_AGE) return undefined;
    return value.entry;
  } catch {
    return undefined;
  }
}

function usable(element: HTMLElement) {
  if (!element.isConnected || element.hasAttribute("disabled")) return false;
  if (element.getAttribute("aria-hidden") === "true" || element.closest("[hidden]")) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0;
}

function inViewport(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

/**
 * 找到关闭后应归还焦点的控件：
 * 1. 原地打开时真实点击的元素；
 * 2. 跨登录返回时按记录下来的入口类型（白点 / 加号）；
 * 3. 同一商品仍在页面中的可见入口；
 * 4. 原入口消失时，回到页面提供的最近可用控件。
 */
function pickTarget(id: number, explicit: HTMLElement | null): HTMLElement | null {
  const candidates = [...document.querySelectorAll<HTMLElement>(`[data-pick-id="${id}"]`)].filter(
    usable,
  );
  if (explicit && usable(explicit) && explicit.dataset.pickId === String(id)) return explicit;
  const hint = storedEntry(id);
  if (hint) {
    const hinted = candidates.find((node) => node.dataset.pickEntry === hint);
    if (hinted) return hinted;
  }
  const visible = candidates.find(inViewport);
  if (visible) return visible;
  if (candidates[0]) return candidates[0];
  return [...document.querySelectorAll<HTMLElement>("[data-pick-fallback]")].find(usable) ?? null;
}

function focusTarget(element: HTMLElement) {
  element.focus({ preventScroll: true });
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const rect = element.getBoundingClientRect();
  if (rect.top < 0 || rect.bottom > window.innerHeight) {
    element.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  }
}

/**
 * 让地址里的 `pick` / `sku` / `qty` 与快捷选购弹窗保持同步。
 *
 * - 登录回跳、刷新、前进后退：按地址重新打开同一件商品，由状态机按当前库存复核；
 * - 关闭或加购成功：只移除这三个参数，用 replace 写历史并保留业务参数与锚点；
 * - 成功后清理地址不会关掉弹窗：成功反馈与地址清理相互独立，顾客自己关窗；
 * - 关闭时把焦点还给真实入口；入口消失时退到同一商品的其它可见入口或页面兜底控件。
 */
export function useQuickPick(ready = true) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const pickKey = params.toString();
  const [pick, setPick] = useState<Pick | null>(() => readQuickPick(params));
  const trigger = useRef<HTMLElement | null>(null);
  const keepAfterCommit = useRef(false);
  const revealed = useRef<number | null>(null);

  useEffect(() => {
    const fromUrl = readQuickPick(new URLSearchParams(pickKey));
    if (fromUrl) {
      keepAfterCommit.current = false;
      setPick(fromUrl);
      return;
    }
    if (keepAfterCommit.current) {
      // 加购成功主动清掉参数：弹窗继续展示结果，等顾客自己关闭。
      keepAfterCommit.current = false;
      return;
    }
    setPick((current) => (current?.restored ? null : current));
  }, [pickKey]);

  useEffect(() => {
    if (!ready || !pick?.restored || revealed.current === pick.id) return;
    revealed.current = pick.id;
    // 地址带锚点时优先保留浏览器的定位，不把页面拉到商品卡。
    if (location.hash) return;
    const target = pickTarget(pick.id, null);
    if (!target) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    target.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  }, [ready, pick, location.hash]);

  const clearParams = useCallback(() => {
    if (!hasQuickPick(params)) return false;
    navigate(withoutQuickPickHref(location), { replace: true, preventScrollReset: true });
    return true;
  }, [location, navigate, params]);

  /** 加购成功：清理地址但不关闭弹窗。 */
  const commit = useCallback(() => {
    keepAfterCommit.current = true;
    if (!clearParams()) keepAfterCommit.current = false;
  }, [clearParams]);

  const open = useCallback((id: number, element?: HTMLElement | null) => {
    const source =
      element ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    trigger.current = source;
    rememberEntry(id, source);
    setPick({ id });
  }, []);

  const close = useCallback(() => {
    const id = pick?.id;
    const element = trigger.current;
    trigger.current = null;
    setPick(null);
    clearParams();
    if (id === undefined) return;
    // 等原生 dialog 卸载并解除页面 inert 后再归还焦点。
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const target = pickTarget(id, element);
        if (target) focusTarget(target);
      }),
    );
  }, [clearParams, pick?.id]);

  return { pick, open, close, clearParams, commit };
}

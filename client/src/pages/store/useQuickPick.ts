import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { hasQuickPick, readQuickPick, withoutQuickPick } from "../../lib/pickRedirect";
import type { Pick } from "./HomeQuickShop";

/**
 * 让地址里的 `pick` / `sku` / `qty` 与快捷选购弹窗保持同步。
 *
 * - 登录回跳、刷新、前进后退：按地址重新打开同一件商品的弹窗，由弹窗按当前库存复核；
 * - 关闭或加购成功：只移除这三个参数，用 replace 写历史，返回键不会反复重开弹窗；
 * - 列表数据到位后把该商品滚回视口中间，尽量回到原来的位置；
 * - 关闭时把焦点还给触发按钮（弹窗打开后焦点在弹窗里，原生 dialog 只在点击打开时能自动归还）。
 */
export function useQuickPick(ready = true) {
  const [params, setParams] = useSearchParams();
  const pickKey = params.toString();
  const [pick, setPick] = useState<Pick | null>(() => readQuickPick(params));
  const revealed = useRef<number | null>(null);

  useEffect(() => {
    const fromUrl = readQuickPick(new URLSearchParams(pickKey));
    setPick((current) => fromUrl ?? (current?.restored ? null : current));
  }, [pickKey]);

  useEffect(() => {
    if (!ready || !pick?.restored || revealed.current === pick.id) return;
    revealed.current = pick.id;
    document
      .querySelector<HTMLElement>(`[data-pick-id="${pick.id}"]`)
      ?.scrollIntoView({ block: "center" });
  }, [ready, pick]);

  const clearParams = useCallback(() => {
    setParams((existing) => (hasQuickPick(existing) ? withoutQuickPick(existing) : existing), {
      replace: true,
    });
  }, [setParams]);

  const open = useCallback((id: number) => setPick({ id }), []);

  const close = useCallback(() => {
    const id = pick?.id;
    setPick(null);
    clearParams();
    if (id === undefined) return;
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-pick-id="${id}"]`)?.focus({ preventScroll: true });
    });
  }, [clearParams, pick?.id]);

  return { pick, open, close, clearParams };
}

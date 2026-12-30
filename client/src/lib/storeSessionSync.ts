/**
 * 商城顾客标签页之间的会话变更通知。
 *
 * 只广播「身份可能变化」这一无信息量事件，不携带 Cookie、用户 ID、昵称或任何资料。
 * 接收方收到后通过 `/api/auth/me` 向服务端核对；后台使用独立 Cookie 与独立入口，不参与此通道。
 */
const channelName = "luomu-store-session";
const fallbackKey = "luomu.store.identity.ping";
const message = "identity-may-change";

function fallbackNotify() {
  try {
    if (typeof localStorage === "undefined") return;
    // 值只用于触发 storage 事件，不包含凭据或顾客资料。
    localStorage.setItem(fallbackKey, Date.now().toString(36));
  } catch {
    /* 存储被禁用时无法通知其他标签页，重新可见或聚焦时仍会核对身份。 */
  }
}

export function notifyStoreIdentityMayChange() {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(channelName);
      channel.postMessage(message);
      channel.close();
      return;
    }
  } catch {
    /* 回退到 storage 事件。 */
  }
  fallbackNotify();
}

export function subscribeStoreIdentityMayChange(listener: () => void): () => void {
  let channel: BroadcastChannel | undefined;
  const onMessage = (event: MessageEvent) => {
    if (event.data === message) listener();
  };
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(channelName);
      channel.addEventListener("message", onMessage);
    }
  } catch {
    channel = undefined;
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === fallbackKey && event.newValue) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    if (channel) {
      channel.removeEventListener("message", onMessage);
      channel.close();
    }
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

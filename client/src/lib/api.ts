import { useCallback, useEffect, useRef, useState } from "react";

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function message(error: unknown): string {
  if (error instanceof Error) {
    // 浏览器网络错误是英文的，换成顾客能理解、能采取行动的说明。
    return /failed to fetch|networkerror|load failed|fetch failed/i.test(error.message)
      ? "网络连接中断，请检查网络后重试。"
      : error.message;
  }
  return "请求失败，请稍后再试。";
}

function randomToken(): string {
  const cryptoObject = globalThis.crypto as Crypto | undefined;
  if (cryptoObject && typeof cryptoObject.randomUUID === "function") return cryptoObject.randomUUID();
  if (cryptoObject && typeof cryptoObject.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObject.getRandomValues(bytes);
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/** 为一次用户明确发起的购买生成稳定提交标识，与试算刷新序号相互独立。 */
export const newSubmissionKey = randomToken;

/**
 * 每次前端提交尝试的唯一身份。同一购买继续复用 submissionKey，但先后两次尝试
 * 必须能区分，以免迟到的成功/失败响应改动新一次尝试的记录或界面。
 */
export const newAttemptId = randomToken;

/**
 * 登录会话代次。旧会话（退出、切换账户或重新登录后）晚到的 401 不得把当前账户踢下线，
 * 所以派发全局登录失效事件之前要比对发起请求时的代次。后台没有代次的概念，
 * 未绑定时读到的始终是 0，行为与改造前一致。
 */
let sessionEpochReader: () => number = () => 0;

/** 由 `StoreProvider` 绑定当前登录会话代次；只读，不参与任何业务判断。 */
export function bindApiSession(reader: () => number) {
  sessionEpochReader = reader;
}

export async function api<T>(path: string, options: RequestInit & { json?: unknown; manualAuth?: boolean } = {}): Promise<T> {
  const { json, manualAuth, ...init } = options;
  const headers = json === undefined ? init.headers : new Headers(init.headers);
  if (headers instanceof Headers && json !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const epoch = sessionEpochReader();
  const response = await fetch("/api" + path, {
    ...init,
    headers,
    body: json === undefined ? init.body : JSON.stringify(json),
  });
  if (!response.ok) {
    const payload: { error?: string; code?: string } = await response.json().catch(() => ({}));
    // 发起请求的会话已经结束：这次 401 属于旧会话，只影响它自己的响应。
    const stale = sessionEpochReader() !== epoch;
    if (response.status === 401 && !manualAuth && !init.signal?.aborted && !stale) {
      if (path.startsWith("/admin/")) {
        window.dispatchEvent(new Event("luomu:admin-signout"));
      } else if (
        payload.code === "AUTH_REQUIRED" &&
        /^\/(?:cart|addresses|orders|favorites|reviews|auth\/profile)(?:[/?]|$)/.test(path)
      ) {
        window.dispatchEvent(new Event("luomu:store-signout"));
      }
    }
    throw new ApiError(response.status, payload.error ?? "服务暂时无法处理请求。", payload.code);
  }
  return response.status === 204 ? (undefined as T) : response.json();
}

export function query(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== "") params.set(name, String(value));
  }
  return params.size ? "?" + params : "";
}

export interface ResourceOptions {
  /** Only keep previous path's data during refetch/failure within the same list view. */
  keepPreviousData?: boolean;
}

export interface Resource<T> {
  /** Latest usable data. Matches current path strictly unless keepPreviousData is true. */
  data?: T;
  error?: string;
  /** True only while loading with no data to display. */
  loading: boolean;
  /** True while a request is in flight for the current path and previous data is still shown. */
  refreshing: boolean;
  /** True when displayed data belongs to a prior query or precedes a failed reload. */
  stale: boolean;
  /** 重新请求当前数据，并等待本次请求落定；成功时返回新数据，失败时返回 undefined。 */
  reload: () => Promise<T | undefined>;
}

export function useResource<T>(path: string | null, options?: ResourceOptions): Resource<T> {
  const keepPreviousData = options?.keepPreviousData ?? false;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; path: string; data?: T; error?: string }>();
  const [lastData, setLastData] = useState<{ path: string; data: T }>();
  const [pendingKey, setPendingKey] = useState<string>();
  const requestSeq = useRef(0);
  const revisionRef = useRef(0);
  const waitersRef = useRef(new Map<number, (data?: T) => void>());
  const settleWaiter = useCallback((rev: number, data?: T) => {
    const waiter = waitersRef.current.get(rev);
    if (!waiter) return;
    waitersRef.current.delete(rev);
    waiter(data);
  }, []);
  const reload = useCallback((): Promise<T | undefined> => {
    // A newer reload supersedes any promise still waiting on an older revision,
    // so a double trigger cannot leave a caller waiting forever.
    for (const [revisionKey, resolve] of waitersRef.current) {
      waitersRef.current.delete(revisionKey);
      resolve();
    }
    const next = revisionRef.current + 1;
    revisionRef.current = next;
    const promise = new Promise<T | undefined>((resolve) => {
      waitersRef.current.set(next, resolve);
    });
    setRevision(next);
    return promise;
  }, []);

  useEffect(() => {
    const seq = ++requestSeq.current;
    if (!path) {
      setState(undefined);
      setLastData(undefined);
      setPendingKey(undefined);
      settleWaiter(revision);
      return;
    }
    const key = `${revision}:${path}`;
    const controller = new AbortController();
    setPendingKey(key);
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted || requestSeq.current !== seq) return;
        setState({ key, path, data });
        setLastData({ path, data });
        settleWaiter(revision, data);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestSeq.current !== seq) return;
        setState({ key, path, error: message(error) });
        settleWaiter(revision);
      })
      .finally(() => {
        if (!controller.signal.aborted && requestSeq.current === seq) {
          setPendingKey((current) => (current === key ? undefined : current));
        }
      });
    return () => {
      controller.abort();
      settleWaiter(revision);
    };
  }, [path, revision, settleWaiter]);

  if (!path) return { loading: false, refreshing: false, stale: false, reload };
  const currentKey = `${revision}:${path}`;
  const currentSettled = state?.key === currentKey ? state : undefined;
  const samePath = state?.path === path ? state : undefined;
  const data = keepPreviousData
    ? (currentSettled?.data ?? samePath?.data ?? lastData?.data)
    : (currentSettled?.data ?? samePath?.data);
  const dataPath =
    currentSettled?.data !== undefined || samePath?.data !== undefined
      ? path
      : keepPreviousData
        ? lastData?.path
        : undefined;
  const error = currentSettled?.error;
  const inFlight = pendingKey === currentKey || currentSettled === undefined;
  return {
    data,
    error,
    loading: data === undefined && !error,
    refreshing: data !== undefined && !error && inFlight,
    stale: Boolean(data !== undefined && (dataPath !== path || error !== undefined)),
    reload,
  };
}

/**
 * 一次界面操作的结果。回调返回 `false` 表示这次操作应当被忽略
 * （过期会话、请求已中止、组件已卸载或已不是当前商品），既不算成功也不算失败。
 */
export type ActionOutcome =
  | { status: "done" }
  | { status: "ignored" }
  | { status: "failed"; message: string };

export function useAction() {
  const running = useRef(false);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function run(action: () => Promise<boolean | void>, success = ""): Promise<ActionOutcome> {
    if (running.current) return { status: "ignored" };
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      // 回调中途提前返回时不得被外层当成成功：过期会话的成功响应既不写提示，
      // 也不刷新角标、不清理地址，更不让新请求沿用这次操作的忙碌状态。
      if (result === false) return { status: "ignored" };
      if (mounted.current) setNotice(success);
      return { status: "done" };
    } catch (reason) {
      const text = message(reason);
      if (mounted.current) setError(text);
      return { status: "failed", message: text };
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return { busy, error, notice, run, clear: () => { setError(""); setNotice(""); } };
}

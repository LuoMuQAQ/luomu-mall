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
  return error instanceof Error ? error.message : "请求失败，请稍后再试。";
}

export async function api<T>(path: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...init } = options;
  const headers = json === undefined ? init.headers : new Headers(init.headers);
  if (headers instanceof Headers && json !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch("/api" + path, {
    ...init,
    headers,
    body: json === undefined ? init.body : JSON.stringify(json),
  });
  if (!response.ok) {
    const payload: { error?: string; code?: string } = await response.json().catch(() => ({}));
    if (response.status === 401 && !init.signal?.aborted) {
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
  reload: () => void;
}

export function useResource<T>(path: string | null, options?: ResourceOptions): Resource<T> {
  const keepPreviousData = options?.keepPreviousData ?? false;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; path: string; data?: T; error?: string }>();
  const [lastData, setLastData] = useState<{ path: string; data: T }>();
  const [pendingKey, setPendingKey] = useState<string>();
  const requestSeq = useRef(0);
  const reload = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    const seq = ++requestSeq.current;
    if (!path) {
      setState(undefined);
      setLastData(undefined);
      setPendingKey(undefined);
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
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestSeq.current !== seq) return;
        setState({ key, path, error: message(error) });
      })
      .finally(() => {
        if (!controller.signal.aborted && requestSeq.current === seq) {
          setPendingKey((current) => (current === key ? undefined : current));
        }
      });
    return () => controller.abort();
  }, [path, revision]);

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

export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function run(action: () => Promise<void>, success = "") {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (reason) {
      setError(message(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { busy, error, notice, run, clear: () => { setError(""); setNotice(""); } };
}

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

export interface Resource<T> {
  /** Latest successfully loaded data. Kept on screen while a newer request is in flight or fails. */
  data?: T;
  error?: string;
  /** True only before any data has loaded for this resource. */
  loading: boolean;
  /** True while a refetch (new path or reload) is running but previous data is still shown. */
  refreshing: boolean;
  reload: () => void;
}

export function useResource<T>(path: string | null): Resource<T> {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ key: string; path: string; data?: T; error?: string }>();
  const [lastData, setLastData] = useState<{ path: string; data: T }>();
  const [pendingKey, setPendingKey] = useState<string>();
  const reload = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!path) return;
    const key = `${revision}:${path}`;
    const controller = new AbortController();
    setPendingKey(key);
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({ key, path, data });
        setLastData({ path, data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // Preserve the previous successful data so a failed refetch never blanks the shelf.
        setState((previous) => ({
          key,
          path,
          error: message(error),
          data: previous?.data ?? lastData?.data,
        }));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setPendingKey((current) => (current === key ? undefined : current));
        }
      });
    return () => controller.abort();
    // lastData is read only as a fallback snapshot when a request fails.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, revision]);

  if (!path) return { loading: false, refreshing: false, reload };
  const settled = state?.path === path ? state : undefined;
  const data = settled?.data ?? lastData?.data;
  const refreshing = Boolean(
    pendingKey === `${revision}:${path}` || (settled === undefined && state !== undefined),
  );
  return {
    data,
    error: settled?.error,
    loading: data === undefined && !settled?.error,
    refreshing: data !== undefined && refreshing,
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

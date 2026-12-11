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
  data?: T;
  error?: string;
  loading: boolean;
  reload: () => void;
}

export function useResource<T>(path: string | null): Resource<T> {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>();
  const reload = useCallback(() => {
    setState(undefined);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setState({ path, data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ path, error: message(error) });
      });
    return () => controller.abort();
  }, [path, revision]);

  const current = state?.path === path ? state : undefined;
  return {
    data: current?.data,
    error: current?.error,
    loading: Boolean(path && !current),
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

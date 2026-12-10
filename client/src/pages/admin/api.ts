import { useCallback, useEffect, useState } from "react";

export interface Page<T> { items: T[]; total: number; page: number; pageSize: number; totalPages: number }

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "请求失败，请稍后再试。";
}

export async function api<T>(path: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...init } = options;
  const response = await fetch("/api" + path, {
    ...init,
    headers: json === undefined ? init.headers : { ...init.headers, "Content-Type": "application/json" },
    body: json === undefined ? init.body : JSON.stringify(json),
  });
  if (!response.ok) {
    const payload: { error?: string } = await response.json().catch(() => ({}));
    if (response.status === 401 && path.startsWith("/admin/")) window.dispatchEvent(new Event("luomu:signout"));
    throw new ApiError(response.status, payload.error ?? "服务暂时无法处理请求。");
  }
  return response.status === 204 ? undefined as T : response.json();
}

export function query(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined && value !== "") params.set(name, String(value));
  }
  return params.size ? "?" + params : "";
}

export function useResource<T>(path: string | null) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ path: string; data?: T; error?: string }>();
  const reload = useCallback(() => { setState(undefined); setRevision((value) => value + 1); }, []);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ path, data }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ path, error: message(error) }); });
    return () => controller.abort();
  }, [path, revision]);
  const current = state?.path === path ? state : undefined;
  return { data: current?.data, error: current?.error, loading: Boolean(path && !current), reload };
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function run(action: () => Promise<void>, success = "") {
    setBusy(true); setError(""); setNotice("");
    try { await action(); setNotice(success); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }
  return { busy, error, notice, run };
}

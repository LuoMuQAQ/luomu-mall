import { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router";

const AdminApp = lazy(() => import("./pages/admin/AdminApp"));

function App() {
  const [status, setStatus] = useState("正在检查服务连接…");

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/health", { signal: controller.signal })
      .then((response) => {
        if (response.ok) {
          setStatus("后端与数据库连接正常。");
        } else {
          setStatus(response.status === 503 ? "后端暂时无法连接数据库。" : "暂时无法连接后端。");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStatus("暂时无法连接后端。");
        }
      });

    return () => controller.abort();
  }, []);

  return (
    <main>
      <h1>落木 · LuoMu</h1>
      <p role="status">{status}</p>
      <Link to="/admin">进入管理后台</Link>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("缺少应用挂载点。");

createRoot(root).render(
  <BrowserRouter>
    <Routes>
      <Route path="/admin/*" element={<Suspense fallback={<p role="status">正在打开管理后台…</p>}><AdminApp /></Suspense>} />
      <Route path="*" element={<App />} />
    </Routes>
  </BrowserRouter>,
);

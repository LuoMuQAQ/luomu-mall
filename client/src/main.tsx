import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import "./styles/tokens.css";

const AdminApp = lazy(() => import("./pages/admin/AdminApp"));
const StoreApp = lazy(() => import("./pages/store/StoreApp"));

function Loading() {
  return (
    <div role="status" style={{ padding: "48px 16px", textAlign: "center", color: "var(--lm-muted)" }}>
      正在打开落木…
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("缺少应用挂载点。");

createRoot(root).render(
  <BrowserRouter>
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="*" element={<StoreApp />} />
      </Routes>
    </Suspense>
  </BrowserRouter>,
);

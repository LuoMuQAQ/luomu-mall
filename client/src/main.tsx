import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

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
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("缺少应用挂载点。");

createRoot(root).render(<App />);

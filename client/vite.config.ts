import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const workspaceRoot = fileURLToPath(new URL("../", import.meta.url));

export default defineConfig(({ mode }) => {
  const { PORT = "3000" } = loadEnv(mode, workspaceRoot, "PORT");
  const api = `http://127.0.0.1:${PORT}`;

  return {
    plugins: [react()],
    envDir: workspaceRoot,
    server: {
      host: "127.0.0.1",
      strictPort: true,
      proxy: {
        "/api": { target: api, changeOrigin: false },
        "/uploads": api,
      },
    },
  };
});

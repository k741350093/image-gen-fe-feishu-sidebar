import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), "");
    return {
        base: env.VITE_PUBLIC_BASE || (mode === "production" ? "/image-gen-sidebar/" : "/"),
        plugins: [vue()],
        resolve: {
            alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
        },
        server: {
            proxy: {
                "/api": {
                    target: env.API_PROXY_TARGET || "http://127.0.0.1:8081/image-gen",
                    changeOrigin: true,
                },
            },
        },
    };
});

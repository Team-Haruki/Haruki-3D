import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The example page. HARUKI_MIRROR: the address of a raw-bundle mirror's android/ folder, given to the page as /mirror/.
const mirror = process.env.HARUKI_MIRROR;
export default defineConfig({
  base: "./",
  root: fileURLToPath(new URL("./example", import.meta.url)),
  build: { outDir: fileURLToPath(new URL("./dist-example", import.meta.url)), emptyOutDir: true, target: "es2022" },
  worker: { format: "es" },
  server: {
    host: "127.0.0.1",
    proxy: mirror ? { "/mirror/": { target: new URL(mirror).origin, changeOrigin: true, rewrite: path => path.replace("/mirror/", new URL(mirror).pathname.replace(/\/?$/, "/")) } } : undefined,
  },
});

import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The package: one entry, three.js stays outside.
export default defineConfig({
  base: "./",
  build: {
    lib: {
      entry: { "haruki-3d-engine-costume-shop": fileURLToPath(new URL("./src/costume_shop/index.ts", import.meta.url)) },
      formats: ["es"],
    },
    rollupOptions: { external: ["three"] },
  },
  worker: { format: "es" },
});

// `node build.mjs chrome|firefox` writes dist_<browser>.

import react from "@vitejs/plugin-react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const browser = process.argv[2];
if (!["chrome", "firefox"].includes(browser)) throw new Error("usage: node build.mjs chrome|firefox");

const outDir = resolve(here, `dist_${browser}`);

await build({
  configFile: false,
  root: resolve(here, "src"),
  base: "./",
  publicDir: resolve(here, "public"),
  plugins: [react()],
  build: {
    outDir,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: {
      input: {
        background: resolve(here, "src/pages/background/index.ts"),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
      },
    },
  },
});

const manifest = JSON.parse(readFileSync(resolve(here, "manifest.json"), "utf8"));
manifest.version = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8")).version;
if (browser === "chrome") {
  manifest.background = { service_worker: "background.js", type: "module" };
} else {
  manifest.background = { scripts: ["background.js"], type: "module" };
}
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

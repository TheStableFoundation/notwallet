// `node build.mjs chrome|firefox` writes dist_<browser>.
//
// NOTWALLET_RPC points a test build at another RPC endpoint, such as a local
// validator. Never set it for a build that will be published.

import react from "@vitejs/plugin-react";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const browser = process.argv[2];
if (!["chrome", "firefox"].includes(browser)) throw new Error("usage: node build.mjs chrome|firefox");

const DEFAULT_RPC = "https://app.notwallet.eu/api/rpc";
const rpc = process.env.NOTWALLET_RPC || DEFAULT_RPC;
const outDir = resolve(here, `dist_${browser}`);

await build({
  configFile: false,
  root: resolve(here, "src"),
  base: "./",
  publicDir: resolve(here, "public"),
  define: { __RPC_URL__: JSON.stringify(rpc) },
  plugins: [react()],
  // The screens live in packages/browser-wallet; one copy of React.
  resolve: { dedupe: ["react", "react-dom"] },
  build: {
    outDir,
    emptyOutDir: true,
    assetsInlineLimit: 0,
    modulePreload: false,
    rollupOptions: {
      input: {
        popup: resolve(here, "src/popup.html"),
        wallet: resolve(here, "src/wallet.html"),
        background: resolve(here, "src/background.ts"),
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
  manifest.minimum_chrome_version = "116";
} else {
  manifest.background = { scripts: ["background.js"], type: "module" };
  // 128: host permissions are granted at install and MAIN world scripts work.
  manifest.browser_specific_settings = {
    gecko: { id: "wallet@notwallet.eu", strict_min_version: "128.0" },
  };
}
if (rpc !== DEFAULT_RPC) {
  const origin = new URL(rpc).origin;
  console.warn(`TEST BUILD: RPC is ${rpc}`);
  manifest.name += " (test build)";
  manifest.host_permissions = [`${new URL(rpc).protocol}//${new URL(rpc).hostname}/*`];
  manifest.content_security_policy.extension_pages = manifest.content_security_policy.extension_pages.replace(
    "https://app.notwallet.eu",
    origin,
  );
}
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

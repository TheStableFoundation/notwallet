// `node build.mjs chrome|firefox|safari` writes dist_<browser>.
//
// NOTWALLET_RPC points a test build at another RPC endpoint, such as a local
// validator. Never set it for a build that will be published.

import react from "@vitejs/plugin-react";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { thirdPartyNotices } from "./notices.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const browser = process.argv[2];
if (!["chrome", "firefox", "safari"].includes(browser)) throw new Error("usage: node build.mjs chrome|firefox|safari");

const DEFAULT_RPC = "https://app.notwallet.eu/api/rpc";
const rpc = process.env.NOTWALLET_RPC || DEFAULT_RPC;
// A test build sends every network to the one address it was given.
const rpcFor = (network) => (rpc === DEFAULT_RPC ? `${DEFAULT_RPC}/${network}` : rpc);
// Safari is a test network beta on TestFlight, and its texts promise no real money.
const networks = browser === "safari" ? ["devnet", "testnet"] : ["devnet", "testnet", "mainnet"];
const rpcUrls = Object.fromEntries(networks.map((network) => [network, rpcFor(network)]));
const shared = { __NETWORKS__: JSON.stringify(networks) };
const outDir = resolve(here, `dist_${browser}`);

// Everything that ends up in a bundle, for the third-party notices.
const bundled = new Set();
const collect = {
  name: "collect-modules",
  buildEnd() {
    for (const id of this.getModuleIds()) bundled.add(id);
  },
};

// Safari has its own icons, which replace the shared ones after the build.
const iconDir = resolve(here, browser === "safari" ? "icons-safari" : "public");
const icon = readFileSync(resolve(iconDir, "icon-32.png")).toString("base64");

await build({
  configFile: false,
  root: resolve(here, "src"),
  base: "./",
  publicDir: resolve(here, "public"),
  define: { ...shared, __RPC_URLS__: JSON.stringify(rpcUrls) },
  plugins: [react(), collect],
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
        approve: resolve(here, "src/approve.html"),
        background: resolve(here, "src/background.ts"),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
      },
    },
  },
});

// Content scripts can't be modules, so each is bundled on its own.
for (const name of ["content", "inpage"]) {
  await build({
    configFile: false,
    publicDir: false,
    plugins: [collect],
    define: { ...shared, __ICON__: JSON.stringify(`data:image/png;base64,${icon}`) },
    build: {
      outDir,
      emptyOutDir: false,
      lib: {
        entry: resolve(here, `src/${name}.ts`),
        formats: ["iife"],
        name: `notwallet_${name}`,
        fileName: () => `${name}.js`,
      },
    },
  });
}

const manifest = JSON.parse(readFileSync(resolve(here, "manifest.json"), "utf8"));
manifest.version = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8")).version;
if (browser === "chrome") {
  manifest.background = { service_worker: "background.js", type: "module" };
  manifest.minimum_chrome_version = "116";
} else if (browser === "safari") {
  manifest.background = { scripts: ["background.js"], type: "module" };
  manifest.description = "A self-custody wallet for Solana's test networks, devnet and testnet. Distributed by Splitfire AB.";
  // 18: the first Safari that runs content scripts in the page's own world.
  manifest.browser_specific_settings = { safari: { strict_min_version: "18.0" } };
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
if (browser === "safari") {
  for (const file of Object.values(manifest.icons)) copyFileSync(resolve(iconDir, file), resolve(outDir, file));
}
writeFileSync(resolve(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
copyFileSync(resolve(here, "LICENSE"), resolve(outDir, "LICENSE"));
writeFileSync(
  resolve(outDir, "THIRD_PARTY_NOTICES.txt"),
  thirdPartyNotices(bundled, resolve(here, "../../crates/wallet-wasm/Cargo.toml")),
);

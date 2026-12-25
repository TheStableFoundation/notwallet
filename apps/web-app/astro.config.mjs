import { defineConfig, envField } from "astro/config";
import node from "@astrojs/node";

// https://astro.build/config
export default defineConfig({
  output: "server",
  adapter: node({ mode: "standalone" }),
  site: "https://app.notwallet.eu",
  // Secrets are read from the process environment at runtime, never baked
  // into dist/ at build time.
  env: {
    schema: {
      STRIPE_SECRET_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      TRANSAK_API_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      TRANSAK_API_SECRET: envField.string({ context: "server", access: "secret", optional: true }),
      TRANSAK_ENVIRONMENT: envField.string({ context: "server", access: "secret", optional: true }),
      XLP_BASE_URL: envField.string({ context: "server", access: "secret", optional: true }),
      XLP_API_KEY: envField.string({ context: "server", access: "secret", optional: true }),
    },
  },
  // The content security policy allows no inline script or style.
  build: { inlineStylesheets: "never" },
  vite: {
    build: { assetsInlineLimit: 0 },
    worker: { format: "es" },
    // The wallet's source is shared with the extension, outside this folder.
    server: { fs: { allow: ["../.."] } },
  },
  redirects: {
    "/a": "/a/solana",
    "/t": "/t/solana",
  },
});

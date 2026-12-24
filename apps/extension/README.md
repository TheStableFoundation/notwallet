# NotWallet browser extension

The same wallet as app.notwallet.eu: the Rust in `crates/wallet-*` compiled to WebAssembly and the
screens in `packages/browser-wallet`. Devnet only. Its vault is separate from the web app's; the
same recovery phrase restores either one.

The background worker owns the unlocked wallet. It reaches the network only through
`app.notwallet.eu/api/rpc`.

Websites can find it through Wallet Standard. Each site asks once to connect and again for every
signature, in the extension's own window. It signs SOL and token transfers and token account
creation, and refuses any transaction it can't describe, which includes swaps.

```sh
cd apps/extension
pnpm install
pnpm build:chrome    # output in dist_chrome
pnpm build:firefox   # output in dist_firefox
```

Building needs Rust with the `wasm32-unknown-unknown` target and `wasm-pack`. Load `dist_chrome`
with "Load unpacked" in `chrome://extensions`, or `dist_firefox/manifest.json` with "Load Temporary
Add-on" in `about:debugging`.

Set `NOTWALLET_RPC=http://127.0.0.1:8899` to test against a local validator. Never publish such a
build.

## Chrome Web Store

`pnpm package:chrome` builds and writes `notwallet-chrome-<version>.zip`, the file to upload. It
refuses a test build. Raise `version` in `package.json` for every upload; the store rejects a
version it has seen. Uploads are manual.

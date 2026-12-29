# NotWallet browser extension

The same wallet as app.notwallet.eu: the Rust in `crates/wallet-*` compiled to WebAssembly and the
screens in `packages/browser-wallet`. It works on Solana's mainnet, devnet and testnet, with a switch
in the header. The Safari build is on the test networks only. Its vault is separate from the web app's; the same recovery phrase restores
either one.

The background worker owns the unlocked wallet. It reaches the network only through
`app.notwallet.eu/api/rpc/<network>`.

Websites can find it through Wallet Standard. Each site asks once to connect and again for every
signature, in the extension's own window. It signs SOL and token transfers and token account
creation, and refuses any transaction it can't describe, which includes swaps.

```sh
cd apps/extension
pnpm install
pnpm build:chrome    # output in dist_chrome
pnpm build:firefox   # output in dist_firefox
pnpm build:safari    # output in dist_safari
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

## Safari

A Mac app in `safari/` wraps `dist_safari`. It needs Safari 18 and goes to TestFlight only while
the wallet is on test networks only: the App Store does not take betas.

From the repository root:

```sh
make safari-build     # app for this Mac
make safari-archive   # signed for App Store Connect
make safari-upload    # uploads that archive
```

Set `APPLE_DEVELOPMENT_TEAM` in `.env.appstore` so the local build is signed with your development
certificate; Safari did not list an ad-hoc one. To try it, turn on "Allow unsigned extensions" in Safari's Developer settings, open the
app, and turn the extension on. Safari lets the user withhold access to app.notwallet.eu, so the
wallet asks for it when it is missing.

The Xcode project lists the files of `dist_safari` one by one. A new top-level file in the build has
to be added to it; CI fails if one is missing.

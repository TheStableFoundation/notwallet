# app.notwallet.eu

The NotWallet web app: the browser wallet (devnet and testnet), Solana address and token lookup, and Buy Crypto. The marketing site is
`apps/web`.

```sh
cd apps/web-app
pnpm install
pnpm build:wallet           # needs Rust, the wasm32 target and wasm-pack
pnpm dev                    # development
pnpm build && pnpm start    # production server, reads .env if present
```

The wallet's screens and keys live in `packages/browser-wallet` and `crates/wallet-*`. It reaches
the network only through `/api/rpc/devnet` and `/api/rpc/testnet`. The extension also uses
`/api/rpc/mainnet`, which the web app itself doesn't offer. `/api/rpc` stays on devnet for
released extensions.

Buy Crypto redirects to Stripe's hosted onramp and needs `STRIPE_SECRET_KEY` (see
`.env.example`), read when the server runs. In production it comes from the smbCloud console.
The Stripe account also needs an approved onramp application.

Transak appears as a second provider when `TRANSAK_API_KEY` and `TRANSAK_API_SECRET` are set.
Transak also needs the server's IP address on its allow list. Do not set production keys before
counsel has cleared the referral fee.

Deploy from the repository root: `smb -e production deploy --project notwallet-app`.

# app.notwallet.eu

The NotWallet web app: Solana address and token lookup, and Buy Crypto. The marketing site is
`apps/web`.

```sh
cd apps/web-app
pnpm install
pnpm dev                    # development
pnpm build && pnpm start    # production server, reads .env if present
```

Buy Crypto needs `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` (see `.env.example`). They are
read when the server runs. In production they come from the smbCloud console.

Deploy from the repository root: `smb -e production deploy --project notwallet-app`.

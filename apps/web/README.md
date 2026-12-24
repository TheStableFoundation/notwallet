# NotWallet Crypto

Not just a crypto wallet: Self-custody, Simplified. ❄️

## Download

- [Apple App Store](https://apps.apple.com/se/app/notwallet-crypto/id6749607570)
- [Google Play Store](https://play.google.com/store/apps/details?id=xyz.notwallet.NotWallet)
- [Microsoft Store](https://apps.microsoft.com/detail/xpdcnnd1ql3vm7)
- [Apple App Store (Apple Watch only)](https://apps.apple.com/se/app/notwallet-crypto-watch/id6749650386)

---

Made with ❄️ in Stockholm

## Monorepo

This site lives in the `notwallet` monorepo at `apps/web`. It has its own `pnpm-workspace.yaml`,
so install and build from this folder, not the repo root:

```sh
cd apps/web
pnpm install
pnpm dev
pnpm build
```

The product pages (`/a`, `/t`, `/buy-crypto`) live in `apps/web-app`; `src/middleware.ts`
redirects the old URLs there.

Deploy from the repository root: `smb -e production deploy --project notwallet-web`. It runs as
the `notwallet-web` systemd user unit in `deploy/`.

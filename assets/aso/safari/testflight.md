# TestFlight texts (Safari, Mac)

App name: `NotWallet for Safari Beta`. Bundle ID: `xyz.notwallet.NotWalletSafari`.

## Beta app description

```text
THIS IS A BETA FOR TESTING.

NotWallet is a Solana wallet in Safari. This beta works only on Solana's test networks, devnet and testnet. Their coins have no value, and you cannot hold or send real money with it.

Your recovery phrase and private keys are encrypted with your password and stored in Safari. We never receive them, so we cannot reset your password or recover your wallet.

NotWallet takes 0.25% of transfers you make in the wallet. It is shown before you send.

Distributed by Splitfire AB.
```

## What to Test

```text
1. Open the app, then turn the extension on in Safari's settings.
2. Open NotWallet from Safari's toolbar, allow access to app.notwallet.eu, and create a wallet.
3. On a website that supports Solana wallets on devnet or testnet, click the NotWallet icon, allow the site and reload the page. Then connect: decline once, then approve.
4. Switch between devnet and testnet at the top of the wallet, and check your address stays the same.
5. Lock and unlock. Quit Safari, reopen it, and check the wallet is locked.
```

## Review notes

```text
No login is needed. This beta uses Solana's test networks only, devnet and testnet, so no real money is involved.

1. Open the app and press "Open Safari settings". Turn on the extension.
2. Click the NotWallet icon in Safari's toolbar. Allow access to app.notwallet.eu if asked.
3. Choose "Create a wallet", set a password, and enter the recovery words it asks for.

The extension asks to run on all websites because any website can offer "connect wallet", and the wallet has to announce itself (Wallet Standard) for the site to find it. Its scripts do not read or change page content. A site gets no address until the user approves it, and every signature needs approval.

The only server contacted is https://app.notwallet.eu, which forwards balance lookups and signed transactions to Solana devnet or testnet.
```

## Links

| Field | Value |
|---|---|
| Privacy policy | `https://notwallet.eu/privacy` |
| Marketing URL | `https://notwallet.eu` |
| Feedback email | `privacy@notwallet.eu` (check it receives mail first) |

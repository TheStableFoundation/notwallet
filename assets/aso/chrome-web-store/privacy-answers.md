# Privacy tab

## Single purpose

```text
A Solana wallet: it holds your keys, sends and receives on Solana's test networks, and lets websites you connect ask you to sign.
```

## Permission justifications

`storage`

```text
Keeps the encrypted wallet, the chosen network and the list of connected sites. While the wallet is unlocked, keeps the unlock key in session memory so it survives the service worker being stopped.
```

`alarms`

```text
Locks the wallet after 15 minutes without use.
```

Host permission

```text
https://app.notwallet.eu is the only server the extension contacts. It forwards balance lookups and signed transactions to Solana devnet or testnet.
```

Content scripts on all https sites (also `localhost` and `127.0.0.1`, for people building sites)

```text
Any website can offer "connect wallet", so the wallet has to announce itself (Wallet Standard) before the page runs. The scripts do not read or change page content. A site gets no address until the user approves it, and every signature needs approval.
```

Remote code: **No**. All JavaScript and WebAssembly is inside the package.

## Data usage

Tick these. Check each against the definition the form shows, since you are the one certifying.

| Type | Why |
|---|---|
| Financial and payment information | Addresses, balances and transactions |
| Authentication information | Password, recovery phrase and keys. They never leave the browser, and Google counts local data too |
| Location | The server logs IP addresses for up to 14 days |
| Web history | The list of sites the user has connected, kept in the browser. Ticking it is the cautious reading |

Leave the other types unticked. Tick all three certifications: no sale to third parties, no use
unrelated to the single purpose, no use for creditworthiness or lending.

Privacy policy URL: `https://notwallet.eu/privacy`

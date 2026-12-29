# Spec: Browser wallet

| Field        | Value |
| ------------ | ----- |
| Status       | In Progress |
| Owner        | Seto Elkahfi |
| Created      | 2026-12-23 |
| Last updated | 2026-12-29 |
| Services     | `crates/wallet-keys`, `crates/wallet-tx`, `crates/wallet-wasm`, `packages/browser-wallet`, `apps/web-app`, `apps/extension` |

## 1. Summary

app.notwallet.eu and the browser extension become one non-custodial Solana wallet in two shells.
Keys, the vault and transaction checks are Rust compiled to WebAssembly. The screens and the
message protocol are one TypeScript package. The server relays RPC and swap requests and never
sees a key. It runs on Solana's devnet and testnet, and the Chrome and Firefox extension also on
mainnet.

How to read this spec: §5 and §6 are the contract. §10 lists the invariants that must hold in
production, each with the test and the production check that verify them. §8 holds risks and open
items, each with what closes it. All six phases are built for the test networks. Swaps have checks in Rust
but no screen.

## 2. Problem & Motivation

The only wallet is the Tauri app. Its commands hand the private key to the frontend
(`SolanaWallet.privkey`) and it stores recovery phrases and keys unencrypted in `.notwallet.dat`.
Neither is acceptable on a web origin. The extension is a shell: placeholder seed words, no
storage, a background script that only logs, a box drawn on every page and a replaced new tab.

## 3. Goals

- Create, import, unlock, send, receive, swap and buy in Chrome and Firefox, on the web and in the
  extension.
- One Rust implementation of derivation and signing, shared with the native app.
- A recovery phrase gives the same addresses in the Tauri app, the web app and the extension.
- The user sees recipient, amount and fees before anything is signed.

## 4. Non-Goals

- The Amethyst chat, hardware wallets, and sync between devices.
- Changing how the Tauri app stores keys (open item 1).
- Mainnet in the web app and the Safari extension. A release with mainnet waits for the gate in §5.
- Protecting an unlocked wallet from malware on the device or a malicious browser extension.

## 5. Requirements

### Threat model

| Threat | Answer |
|--------|--------|
| Stolen browser profile or storage dump | Only the encrypted vault is stored. Strength then rests on the password and Argon2id. |
| Script injected into the wallet origin | Strict CSP, no third-party scripts, keys held only in the worker. Injected script could still ask a running worker to act while unlocked (open item 3). |
| Compromised server or RPC provider | It never receives keys. Rust builds or checks every transaction, so a false response can cause failure or a wrong balance display, not a different recipient. |
| Malicious or altered swap transaction | Rejected by the swap checks below. |
| Site asking the extension to sign | Per-origin approval, and a confirmation for every signature. |
| Compromised build or deploy of the web app | Not defended. The extension does not load code from the server. |

### Keys and vault (locked)

| Item | Value |
|------|-------|
| Phrase | BIP-39, `DEFAULT_WORDS` = 12. Import accepts 12 to 24 words. Empty BIP-39 passphrase. |
| Derivation | `m/44'/501'/{account}'/0'`, matching `derive_keypair_default` |
| KDF | Argon2id, `KDF_MEMORY_KIB` = 65536, `KDF_ITERATIONS` = 3, `KDF_PARALLELISM` = 1, 16-byte random salt |
| Cipher | XChaCha20-Poly1305, 32-byte key, 24-byte random nonce, new on every write |
| Envelope | `{ v: 1, kdf: { m, t, p, salt }, nonce, ciphertext }`, binary fields base64 |
| Associated data | `"notwallet-vault"`, `v` as one byte, `m`, `t`, `p` as u32 little-endian, then the salt |
| Accepted on read | `v` = 1, `m` from 19456 to 1048576, `t` from 2 to 10, `p` = 1. Anything else is an error. |
| Plaintext | Seeds (id, phrase, created or imported, time) and accounts (id, seed id, index, name). No derived private keys. |
| Password | At least `MIN_PASSWORD_LENGTH` = 10 characters |
| Auto-lock | `AUTO_LOCK_MINUTES` = 15 without a user command, and on browser restart |
| Storage | IndexedDB on the web, `chrome.storage.local` in the extension. Never `localStorage`. |
| Concurrent writes | A write replaces the envelope only if its nonce is still the one the session loaded. A session whose vault changed or was removed elsewhere locks. |

Web and extension vaults are separate and never synced. The same recovery phrase restores either.

### Message protocol

The UI talks only to the worker: `{ v: 1, id, command, args }` answered by
`{ id, ok: true, result }` or `{ id, ok: false, error: { code, message } }`. Unknown commands and
versions are rejected. No result carries a private key, and only `reveal_recovery_phrase` carries a
phrase.

| Command | Unlocked | Notes |
|---------|----------|-------|
| `get_status` | no | `empty`, `locked` or `unlocked`, the network and the offered networks |
| `set_network` | no | A network the shell offers. Discards anything prepared. |
| `onboarding_create_wallet` | no | Takes the password. Returns the phrase once, for confirmation. |
| `import_solana_wallet` | no | Takes phrase and password. A phrase already in the vault is refused. |
| `unlock`, `lock` | no | Failed unlocks do not say why |
| `reveal_recovery_phrase` | yes | Requires the password again |
| `get_all_keypairs`, `derive_next_keypair`, `set_active_keypair`, `update_username` | yes | Public data only |
| `prepare_transfer`, `prepare_swap` | yes | Returns a summary and a `pending_id` |
| `confirm_transaction` | yes | Signs and sends exactly the pending message. A `pending_id` works once, for `PENDING_TTL_SECONDS` = 60. |
| `get_swap_quote` | yes | |
| `get_assets_for`, `build_transfer` | no | For a signer held elsewhere: public data and an unsigned transaction |
| `prepare_site_transaction` | yes | Describes a site's transaction for the active account and returns a `pending_id` |
| `sign_transaction` | yes | Signs the pending message and returns it without sending |
| `sign_message` | yes | Shows the message first. Refuses bytes that parse as a transaction message. |
| `destroy_all_wallets` | no | Requires typed confirmation in the UI |

The Tauri names are kept where the meaning is the same. `send_token` and `send_swap_transaction`
are not: they sign in one step, and here signing needs a prepared and confirmed transaction.

### Networks

| Rule | Value |
|------|-------|
| Choice | `devnet`, `testnet` or `mainnet`. Keys, vault and addresses are the same on all. |
| Offered | Chrome and Firefox extension: all three. Web app and Safari: `devnet` and `testnet`. A stored choice that isn't offered reads as `devnet`. |
| Default | `devnet`, so a wallet from before the switch does not move |
| Stored | Beside the vault, unencrypted (`network` in IndexedDB or `chrome.storage.local`) |
| Prepared transactions | Sent only on the network they were prepared on, even if the stored choice changes in another tab. `set_network` discards them. |

### Transfers

| Rule | Value |
|------|-------|
| Amounts | Integers in the smallest unit (`u64`). No floating point. |
| Fee | `FEE_BPS` = 25, rounded down, taken out of the amount, to `THE_STABLE_FOUNDATION_TREASURY_WALLET_FEE`. No fee instruction when it rounds to 0. |
| Token accounts | Associated token accounts, created idempotently for recipient and treasury, paid by the sender |
| Token fees | A Token-2022 mint that takes its own transfer fee is refused: the summary could not say what arrives |
| Summary | Amount, recipient, amount received, fee, network fee, account rent |

The native `create_token_account` creates a random, non-associated account. `wallet-tx` must not
copy that.

### Swaps

Jupiter transactions are untrusted input. Today's app adds no NotWallet fee to swaps, and neither
does this. `prepare_swap` rejects a transaction unless all of these hold, and says which failed:

1. The fee payer is the active account and it is the only required signer.
2. Every program is System, Token, Token-2022, Associated Token Account, Compute Budget or the
   Jupiter aggregator. Address lookup tables are resolved before the check.
3. A System transfer or token account close only moves funds between the user's own accounts
   (wrapping and unwrapping SOL).
4. No token `Approve` or `SetAuthority` instruction.
5. A simulation shows the input balance falling by no more than the quoted amount and the output
   rising by at least the quoted minimum.

### Connected sites (extension only)

| Rule | Value |
|------|-------|
| Who is asking | The origin of the frame as the browser reports it. Top frames only, `https` or localhost. |
| Connect | Asked once per origin. The site gets the address of the account that was active. |
| Signing | Every request opens an approval window. One window at a time, closed or unanswered after 5 minutes means declined. |
| Transactions | Signed only when every instruction can be described: SOL transfer, `TransferChecked`, idempotent associated token account creation, and compute budget with a capped priority fee. The active account is the only signer. Anything else is refused. |
| Messages | Shown as text. Bytes that are not UTF-8 are refused in the window. |
| Chain | The offered networks: `solana:devnet`, `solana:testnet`, and `solana:mainnet` in Chrome and Firefox. A request runs on the chain it names, or the chosen network if it names none, and the window shows which. Any other chain is refused. |

The chain a site names is not trusted: signed bytes work on whichever network knows their
blockhash. A transaction is refused unless the named network says the blockhash is valid.

The web app using the extension builds the transfer itself and keeps no vault for it.

### Safari

The same extension, inside a Mac app (`apps/extension/safari`), for Safari 18 and macOS 14 or
later. Test networks only, so it is distributed through TestFlight and not the App Store. Not built for
iPhone or iPad: Safari there cannot open the approval window.

Safari lets the user withhold a host permission. The wallet and approval pages check for
`app.notwallet.eu` and show only a request for it until it is granted, because the server sends no
CORS headers. The app itself has no network entitlement.

### Origin and server

The wallet pages send
`default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`
and load no analytics or third-party script. Every page on the host gets the policy, because they
share the wallet's origin. Buy Crypto redirects to Stripe's hosted page at `crypto.link.com`, the
`redirect_url` of an onramp session.

| Route on app.notwallet.eu | Rule |
|---------------------------|------|
| `/api/rpc/devnet`, `/api/rpc/testnet`, `/api/rpc/mainnet` | Forward to that network's public RPC. Any other name is a 404. They share one limit. |
| `/api/rpc` | Devnet, for good: released extensions call it. |
| All three | Only `getBalance`, `getAccountInfo`, `getMultipleAccounts`, `getTokenAccountsByOwner`, `getLatestBlockhash`, `isBlockhashValid`, `getFeeForMessage`, `getMinimumBalanceForRentExemption`, `simulateTransaction`, `sendTransaction`, `getSignatureStatuses`. 120 requests a minute per address. |
| `/api/swap/quote`, `/api/swap/build` | Relays to Jupiter. Added with mainnet. |
| `/api/balances`, `/api/assets` | Added with mainnet for prices and names; API keys stay on the server. Test network balances come from the RPC routes. |

Wallet addresses, signatures and request bodies are not logged.

### Mainnet gate (locked)

Releasing mainnet needs all of:

| Condition | State (2026-12-29) |
|-----------|--------------------|
| A review of the vault and signing code by someone other than its author | Open: no reviewer named |
| An RPC provider configured on the server | Solana's public mainnet endpoint, chosen by the owner |
| The owner's go-ahead | Given |

Until the review, `notwallet-app` is not deployed with the mainnet route and no store gets a build
that offers mainnet.

## 6. Design / Proposed Solution

```
 crates/wallet-keys   seed, derivation, vault          pure Rust, no network
 crates/wallet-tx     build and check transactions     pure Rust, no network
 crates/wallet-wasm   wasm-bindgen layer
          |
 packages/browser-wallet   client, storage adapters, React screens
          |                               |
 apps/web-app                      apps/extension
 dedicated Web Worker              background worker
          \______ app.notwallet.eu/api ______/
```

The worker does the fetching and hands account data to Rust. Rust builds the message, keeps it
under `pending_id`, and signs those bytes on confirmation. `wallet-core` re-exports `wallet-keys`,
so native and browser derivation are one function.

The web app's decrypted vault lives in worker memory and goes with the tab. Browsers stop idle
extension workers, so the extension keeps the derived vault key in `storage.session` (memory only)
until auto-lock.

The extension requests `storage`, `alarms` (for auto-lock) and the `app.notwallet.eu` host
permission. The new tab override,
devtools panel and injected box go. A Wallet Standard provider asks for approval per origin, and
the web app can use the extension as its signer. The provider needs content scripts on every
`https` page and on localhost; they relay requests and hold nothing.

## 7. Implementation Plan

1. **`wallet-keys`** (`crates`). Move derivation and phrase creation, add the vault.
   Done when: `wallet-core` re-exports it and vector, wrong-password and tamper tests pass.
2. **`wallet-tx`** (`crates`). Transfers and swap checks.
   Done when: SOL instructions match the native output for the same input, and each swap rule has a
   rejected fixture.
3. **`wallet-wasm` and `packages/browser-wallet`.** Protocol and worker.
   Done when: CI builds the WASM and runs its tests in Chrome and Firefox.
4. **Server routes, then wallet screens** (`apps/web-app`), from 360 px wide.
   Done when: a devnet create, send, reload, unlock and restore works on the live site.
5. **Extension** (`apps/extension`).
   Done when: it loads unpacked in both browsers and survives a worker restart.
6. **Connect to sites** (`apps/extension`, `apps/web-app`).
   Done when: app.notwallet.eu signs through the extension after approval.

## 8. Risks, Tradeoffs & Open Questions

A web wallet trusts its server to ship honest code on every load. The extension does not, which is
why the web app offers it as a signer. A hosted custodial wallet was not considered. A passkey
instead of a password is left for later because the vault must restore across browsers.

### Open items

1. **The native app stores phrases and keys unencrypted.** The password is only a screen lock. The
   vault in `wallet-keys` can replace it.
   Done when: `.notwallet.dat` holds no plaintext phrase or key after migration, in a test.
2. **The native app logs part of a new private key.** `command_onboarding_create_wallet.rs` writes
   the first 8 characters at debug level. Remove the line.
   Done when: no log statement in `src-tauri` or `crates` formats a key or phrase.
3. **Script running in the wallet origin can drive an unlocked worker.** It cannot read keys, but
   it could prepare and confirm a transfer. Asking for the password above a value threshold, or
   using the extension, would narrow this.
   Done when: a decision is recorded in §5.
4. **The hosted onramp has not been tried with this account.** Stripe's docs require an approved
   onramp application, sandboxes included.
   Done when: a test purchase opens from app.notwallet.eu/buy-crypto.
5. **The Argon2id cost is not measured in WASM on a low-end phone.** 64 MiB and 3 passes are a
   proposal with no baseline.
   Done when: unlock time on a real low-end phone is recorded here and is under 3 seconds.
6. **The swap program list is not checked against real Jupiter output.** Routes may use programs
   the list rejects.
   Done when: recorded mainnet transactions for SOL, USDC and BACH pairs pass, as fixtures.
7. **No mainnet reviewer is chosen, and the public RPC will not scale.** It answers 403 to web
   origins, so the server forwards to it and all users share its limits.
   The RPC may be NotWallet's own service in front of other providers (NotDAX developer API spec). That
   spec does not offer raw JSON-RPC or transaction sending yet, which this wallet needs.
   Done when: the reviewer is named in §5, and the owner has decided when to move to a paid
   provider.
8. **The approval flow has no test in CI.** It was checked by hand in Chromium with a scripted
   browser. Firefox has been built and linted, not run.
   Done when: CI loads the extension and covers decline, approve and refusal.

## 9. Dependencies & Sequencing

`apps/web-app` is live on app.notwallet.eu (see the monorepo structure spec). Phases run in order.
The extension store uploads are done by hand by the owner.

## 10. Validation & Success Criteria

### Invariants

| # | Invariant | Verified by | Production check |
|---|-----------|-------------|------------------|
| I1 | No private key crosses the worker boundary, and a phrase only does after the password. | `packages/browser-wallet/src/protocol.test.ts` | Search storage, messages, console and network traffic of a devnet session for the test phrase and key: no hits outside the reveal screen |
| I2 | The only secret persisted is the encrypted envelope. Beside it: the network choice and the connected sites. | `packages/browser-wallet/src/storage.test.ts` | Dump IndexedDB and `chrome.storage.local` after onboarding: envelope fields, `network` and `sites` only |
| I3 | A wrong password or an altered envelope yields no plaintext. | `crates/wallet-keys/tests/vault.rs` | none needed |
| I4 | One phrase gives one set of addresses everywhere. | `crates/wallet-keys/tests/vectors.rs` | Restore a devnet phrase in the Tauri app, web and extension and compare the first 3 addresses |
| I5 | The bytes signed are the bytes summarised, once. | `crates/wallet-wasm/tests/signing.rs` | One devnet transfer decoded on-chain matches its summary |
| I6 | A swap breaking any swap rule is never signed. | `crates/wallet-tx/tests/swap.rs` | Recorded real transactions, not hand-built ones, pass the same checks |
| I7 | Only a shell that offers mainnet reaches it, and no release does before the gate. | `packages/browser-wallet/src/protocol.test.ts`; `apps/extension/release-check.mjs` for Safari | `/api/rpc/mainnet` answers 404 until the gate is met |
| I8 | RPC and Jupiter fixtures have the shape the real services return. | none yet (open item 6) | Fixtures are recorded from live responses, with the date in the file |
| I9 | A site gets a signature only after approval, and only for a fully described transaction. | `crates/wallet-tx/tests/describe.rs` for the description; the approval flow is open item 8 | On devnet, a memo transaction from a test page cannot be approved |
| I10 | Without access to the server, no wallet screen is shown, only the request for it. | none yet (open item 8) | In Safari, deny access, open the wallet, then allow it |

### Debugging "my wallet will not unlock"

1. **Check which wallet.** Web and extension vaults are separate. `get_status` returning `empty`
   means this shell never had a vault: restore from the phrase.
2. **Check the envelope exists** in IndexedDB or `chrome.storage.local`. Missing means the browser
   cleared site data, and only the phrase restores it.
3. **Read `v` and `kdf`.** Values outside §5 are rejected on purpose.
4. Otherwise the password is wrong. It cannot be recovered.

### Acceptance

- Every phase's condition holds and I1 to I9 pass on devnet.

## 11. References

- [Monorepo structure](../monorepo-structure/spec.md)

### Code

- `crates/wallet-keys/src/create_seed_phrase.rs`
- `crates/wallet-keys/src/derive_keypair.rs`
- `crates/wallet-tx/src/describe.rs`
- `apps/extension/src/sites.ts`
- `apps/extension/src/inpage.ts`
- `crates/wallet-kit/src/transactions.rs`
- `crates/wallet-kit/src/fee.rs`
- `crates/wallet-kit/src/swap.rs`
- `src-tauri/src/wallet/command_onboarding_create_wallet.rs`
- `apps/extension/manifest.json`
- `crates/wallet-keys`
- `crates/wallet-tx`
- `crates/wallet-wasm`
- `packages/browser-wallet`
- `apps/web-app/src/pages/api/rpc.ts`

### Tests

- `crates/wallet-keys/tests/vault.rs`
- `crates/wallet-keys/tests/vectors.rs`
- `crates/wallet-tx/tests/swap.rs`
- `crates/wallet-wasm/tests/signing.rs`
- `crates/wallet-tx/tests/describe.rs`
- `packages/browser-wallet/src/protocol.test.ts`
- `packages/browser-wallet/src/storage.test.ts`
- `apps/web-app/src/lib/rpc-proxy.test.ts`

---
name: releases
description: "Use when cutting or shipping a NotWallet release: bumping versions, choosing which release/* branch to push, direct download vs Mac App Store, iOS App Store, Google Play or Microsoft Store, or running the local make pipelines. Covers where each channel's version lives and the credentials a release build needs."
---

# Releases (notwallet)

Nothing releases on a push to `main` or `development`. Each CI channel has its own `release/*`
branch plus a manual Run workflow button. Apple and Android store builds can also run locally
through `make`.

## Channels

| Channel | How | Trigger | Version source |
|---|---|---|---|
| Direct desktop (macOS arm64 and x64, Linux, Windows) | CI `release-notwallet-desktop-direct.yml` | push `release/desktop-direct` or Run workflow | `tauri.prod-macos.conf.json`, `tauri.prod-linux.conf.json`, `tauri.prod-windows.conf.json` (must match) |
| Microsoft Store | CI `release-notwallet-desktop-windows-microsoft-store.yml` | push `release/desktop-windows-microsoft-store` or Run workflow. It still uploads the package to R2, which is being retired: the Store build should produce only the MSIX, and direct distribution moves to a GitHub release linked from the website `/download` page (using a PAT). Submitting in Partner Center is a separate step | `tauri.prod-windows-microsoftstore.conf.json` |
| Google Play | CI `release-notwallet-mobile-android-playstore.yml` | push `release/mobile-android-playstore` or Run workflow | `tauri.prod-android-playstore.conf.json` `version`; the `versionCode` there is overridden at build time by `YYYYMMDDhh` (UTC) |
| iOS App Store | CI `release-notwallet-mobile-ios-appstore.yml`, or local `make asios` | push `release/mobile-ios-appstore` or Run workflow | `tauri.prod-ios-appstore.conf.json` |
| Mac App Store | local `make asmacos` | local | `tauri.prod-macos-appstore.conf.json` and the version string in `Info.plist` |

All files live in `src-tauri/`. Bump every overlay of a channel together; the macOS store needs
a new `Info.plist` version string on every upload, which Tauri does not do for you.

## Local make targets

`make asmacos` (build, sign, upload), `make asios` (clean, init, icons, override, build,
fixplist, upload), `make psmobile` (clean, init, icons, override, keystore, `.aab`),
`make release-macos|release-linux|release-windows|release-windows-msstore`. The step targets
(`asios-build`, `asios-fixplist`, `psmobile-keystore`, ...) run one stage. The header of the
`Makefile` is the list.

The iOS and Mac pipelines read `.env.appstore` (see `.env.appstore.example`). Use the release
Xcode from `.xcode-version`; `asios-fixplist` rewrites beta toolchain stamps if a beta slipped in.

## Credentials a release build needs

- Onramp: `STRIPE_PUBLISHABLE_KEY`. The secret key is set on `notwallet-app` in smbCloud and never
  goes into a build.
- RPC URLs for mainnet, testnet and devnet, read at compile time by `dotenv_codegen` in
  `crates/wallet-constants` from `.env` (see `.env.example`).
- Backend `DEPLOY_KEY` and base URL in `src-tauri/src/constants/network.rs`; Birdeye key in the
  constants crate.
- Android upload keystore: stored encrypted under `secrets/`, decrypted with `scripts/decrypt-keystore.sh`.
  See `docs/android-keystore-encryption.md`.

Details and screenshots for the iOS flow are in `docs/ios-release-appstore.md`.

## iOS icons

The App Store icon must have no alpha channel. `pnpm gim` regenerates icons for mobile.

## Build traps

Found releasing 1.3.0. Each one cost a failed build.

- Run Apple builds as `env -u SDKROOT -u MACOSX_DEPLOYMENT_TARGET DEVELOPER_DIR=<release Xcode>/Contents/Developer`.
  An exported `SDKROOT` beats `DEVELOPER_DIR` and pulls in the Xcode 27 SDK ("tapi error: malformed file").
- `.env.appstore` goes stale. Before `make asmacos`, check that `APP_SIGNING_IDENTITY` and `SIGNING_IDENTITY`
  (installer) are not expired (`security find-identity`) and that `PROVISIONPROFILE_PATH` is a current profile whose
  certificate is in the keychain. `asc profiles download <id> --output <file>` fetches it. Expired values give
  `productbuild` "Could not find appropriate signing identity" or altool `90284`.
- iOS export needs an iOS App Store profile for `xyz.notwallet.NotWalletApp` and the ASC key in the environment
  (`APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_PATH`). Without them `exportArchive` says "No Accounts".
- Android: put the NDK `bin` on `PATH` and export `CC_`, `AR_` and `RANLIB_` for the four Android triples, or the
  vendored OpenSSL build fails. The Gradle overrides in `src-tauri/gen-override/android` (compileSdk 36,
  Kotlin `jvmTarget` 11, no lint-vital) are required with AGP 9.3 and tauri-android 2.12.
- The `.jks` in `google-certificates` is not NotWallet's upload key. Signing needs `secrets/upload-keystore.jks.gpg`
  and its password, which only the CI lane has. Without them, run the Android CI lane instead.
- `release/desktop-direct` stops in `prepare` when `app-v<version>` is already published. Bump the version
  rather than reusing the tag.

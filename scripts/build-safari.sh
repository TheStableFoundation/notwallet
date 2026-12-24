#!/usr/bin/env bash
# The Safari extension and the Mac app around it (apps/extension/safari).
#
#   build    for trying on this Mac
#   archive  signed for App Store Connect
#   upload   sends that archive to App Store Connect
#
# archive and upload read APPLE_DEVELOPMENT_TEAM, ASC_API_KEY and ASC_ISSUER_ID
# from the environment or the untracked .env.appstore. They may register bundle
# ids and profiles in the Apple account.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXTENSION="$ROOT/apps/extension"
NAME="NotWallet for Safari"
PROJECT="$EXTENSION/safari/$NAME/$NAME.xcodeproj"
OUT="$ROOT/target/safari"
ARCHIVE="$OUT/NotWalletSafari.xcarchive"

if [[ -f "$ROOT/.env.appstore" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env.appstore"
  set +a
fi

# App Store Connect rejects beta toolchains.
if [[ -z "${DEVELOPER_DIR:-}" && "$(xcode-select -p)" == *[Bb]eta* ]]; then
  echo "xcode-select points at a beta Xcode: set DEVELOPER_DIR to a release one." >&2
  exit 1
fi

version() { node -p "require('$EXTENSION/package.json').version"; }

extension() {
  unset NOTWALLET_RPC
  (cd "$EXTENSION" && pnpm install --frozen-lockfile && pnpm build:safari)
}

build() {
  extension
  # Safari did not list an ad-hoc signed build. A development certificate works and
  # changes nothing in the Apple account.
  local identity=""
  [[ -n "${APPLE_DEVELOPMENT_TEAM:-}" ]] &&
    identity="$(security find-identity -v -p codesigning | awk '!/REVOKED/ && /"Apple Development:/ {print $2; exit}')"
  xcodebuild -project "$PROJECT" -scheme "$NAME" -configuration Release -derivedDataPath "$OUT/dd" \
    MARKETING_VERSION="$(version)" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="${identity:--}" \
    DEVELOPMENT_TEAM="${identity:+$APPLE_DEVELOPMENT_TEAM}" build
  echo "$OUT/dd/Build/Products/Release/$NAME.app"
}

credentials() {
  : "${APPLE_DEVELOPMENT_TEAM:?}" "${ASC_API_KEY:?}" "${ASC_ISSUER_ID:?}"
  AUTH=(-allowProvisioningUpdates
    -authenticationKeyPath "$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_API_KEY.p8"
    -authenticationKeyID "$ASC_API_KEY" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
}

archive() {
  credentials
  extension
  # A build number can be used once.
  xcodebuild -project "$PROJECT" -scheme "$NAME" -configuration Release -archivePath "$ARCHIVE" \
    MARKETING_VERSION="$(version)" CURRENT_PROJECT_VERSION="$(date +%Y%m%d%H%M)" \
    DEVELOPMENT_TEAM="$APPLE_DEVELOPMENT_TEAM" "${AUTH[@]}" archive
}

upload() {
  credentials
  [[ -d "$ARCHIVE" ]] || { echo "No archive: run archive first." >&2; exit 1; }
  local options="$OUT/ExportOptions.plist"
  cat > "$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$APPLE_DEVELOPMENT_TEAM</string>
</dict></plist>
PLIST
  xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$options" \
    -exportPath "$OUT/export" "${AUTH[@]}"
}

case "${1:-}" in
  build | archive | upload) "$1" ;;
  *) echo "Usage: $0 build|archive|upload" >&2; exit 1 ;;
esac

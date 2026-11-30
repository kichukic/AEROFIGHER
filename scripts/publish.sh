#!/usr/bin/env bash
# Builds the release APK and publishes it to GitHub Releases with a version.json
# manifest that an in-app updater can poll.
set -euo pipefail

cd "$(dirname "$0")/.."

VERSION=$(python3 -c "import json;print(json.load(open('app.json'))['expo']['version'])")
CODE=$(python3 -c "import json;print(json.load(open('app.json'))['expo']['android']['versionCode'])")
REPO="kichukic/AEROFIGHER"
APK="android/app/build/outputs/apk/release/app-release.apk"
TAG="v${VERSION}"
ASSET="AeroFighter-${VERSION}.apk"
MANIFEST="version.json"

echo "==> syncing android/app/build.gradle to $VERSION / code $CODE"
python3 - <<PY
from pathlib import Path
import re
p = Path("android/app/build.gradle")
text = p.read_text()
text = re.sub(r'(^\s*versionCode\s+)\d+', rf'\g<1>{int("$CODE")}', text, count=1, flags=re.M)
text = re.sub(r'(^\s*versionName\s+)"[^"]*"', rf'\g<1>"$VERSION"', text, count=1, flags=re.M)
p.write_text(text)
PY

echo "==> building release APK ($VERSION / code $CODE)"
(cd android && JAVA_HOME="${JAVA_HOME_AERO:-/home/hijack/Android/jdk-21}" ANDROID_HOME="${ANDROID_HOME:-/home/hijack/Android/Sdk}" ./gradlew assembleRelease --console=plain --no-daemon --max-workers=2 -Dorg.gradle.parallel=false "-Dorg.gradle.jvmargs=-Xmx2560m -XX:MaxMetaspaceSize=768m" -Pandroid.enableMinifyInReleaseBuilds=false -PreactNativeArchitectures="${ARCHS:-arm64-v8a,armeabi-v7a}")

if [ ! -f "$APK" ]; then
  echo "APK not found at $APK" >&2; exit 1
fi
SIZE=$(stat -c %s "$APK")
SHA256=$(sha256sum "$APK" | cut -d ' ' -f1)
URL="https://github.com/$REPO/releases/download/$TAG/$ASSET"

cat > "$MANIFEST" <<JSON
{
  "version": "$VERSION",
  "versionCode": $CODE,
  "url": "$URL",
  "size": $SIZE,
  "sha256": "$SHA256",
  "notes": "AeroFighter release $VERSION (versionCode $CODE)."
}
JSON
echo "==> manifest:"; cat "$MANIFEST"

# Keep the repository version.json updated so Fastly CDN (raw.githubusercontent.com)
# has instant, reliable manifest availability worldwide with zero 504 risk.
git add -f "$MANIFEST"
git commit -m "chore(release): manifest for $VERSION ($CODE)" || true
git push origin HEAD || true

# Rename the APK to the versioned name and copy into a staging dir.
STAGE="$(mktemp -d)"
cp "$APK" "$STAGE/$ASSET"
cp "$MANIFEST" "$STAGE/$MANIFEST"

echo "==> publishing release $TAG to $REPO"
if gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
  # The iOS workflow (.github/workflows/ios-release.yml) may have created this
  # release first; just add the APK + manifest next to the IPA.
  gh release upload "$TAG" "$STAGE/$ASSET" "$STAGE/$MANIFEST" --repo "$REPO" --clobber
else
  gh release create "$TAG" \
    "$STAGE/$ASSET" \
    "$STAGE/$MANIFEST" \
    --repo "$REPO" \
    --title "AeroFighter $VERSION" \
    --notes "Release $VERSION (versionCode $CODE)." \
    --latest
fi

echo "==> done: https://github.com/$REPO/releases/tag/$TAG"
rm -rf "$STAGE"

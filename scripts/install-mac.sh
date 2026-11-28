#!/usr/bin/env bash
set -euo pipefail

project="$(cd "$(dirname "$0")/.." && pwd)"
node_path="$(command -v node)"
product_name="$(node -p 'require(process.argv[1]).productName' "$project/package.json")"
target="${1:-$project/build/${product_name} 浏览器启动器.app}"
mkdir -p "$(dirname "$target")"
if [[ -e "$target" ]]; then
  printf '目标已存在：%s\n' "$target" >&2
  exit 1
fi

source_path="$(mktemp)"
trap 'rm -f "$source_path"' EXIT
MINDMAP_LAUNCHER_PROJECT="$project" MINDMAP_LAUNCHER_NODE="$node_path" MINDMAP_LAUNCHER_PRODUCT="$product_name" node --input-type=module - <<'JS' > "$source_path"
const node = JSON.stringify(process.env.MINDMAP_LAUNCHER_NODE)
const launcher = JSON.stringify(`${process.env.MINDMAP_LAUNCHER_PROJECT}/scripts/launch.mjs`)
const errorTitle = JSON.stringify(`无法启动${process.env.MINDMAP_LAUNCHER_PRODUCT}`)
console.log(`on launchMap(argumentsText)
  try
    do shell script quoted form of ${node} & " " & quoted form of ${launcher} & argumentsText
  on error messageText
    display alert ${errorTitle} message messageText
  end try
end launchMap

on run
  launchMap("")
end run

on open droppedFiles
  repeat with selectedFile in droppedFiles
    launchMap(" " & quoted form of POSIX path of selectedFile)
  end repeat
end open`)
JS

/usr/bin/osacompile -o "$target" "$source_path"
plist="$target/Contents/Info.plist"
cp "$project/desktop/app-icon.icns" "$target/Contents/Resources/app-icon.icns"
cp "$project/design/sizhi-smm-file.icns" "$target/Contents/Resources/sizhi-smm-file.icns"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIconFile app-icon.icns' "$plist"
if /usr/libexec/PlistBuddy -c 'Print :CFBundleIconName' "$plist" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c 'Delete :CFBundleIconName' "$plist"
fi
if /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c 'Set :CFBundleIdentifier io.localmindmap.launcher' "$plist"
else
  /usr/libexec/PlistBuddy -c 'Add :CFBundleIdentifier string io.localmindmap.launcher' "$plist"
fi
if /usr/libexec/PlistBuddy -c 'Print :CFBundleDocumentTypes' "$plist" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c 'Delete :CFBundleDocumentTypes' "$plist"
fi
/usr/libexec/PlistBuddy -c 'Add :CFBundleDocumentTypes array' \
  -c 'Add :CFBundleDocumentTypes:0 dict' \
  -c 'Add :CFBundleDocumentTypes:0:CFBundleTypeName string SimpleMindMap' \
  -c 'Add :CFBundleDocumentTypes:0:CFBundleTypeRole string Editor' \
  -c 'Add :CFBundleDocumentTypes:0:CFBundleTypeIconFile string sizhi-smm-file.icns' \
  -c 'Add :CFBundleDocumentTypes:0:LSHandlerRank string Alternate' \
  -c 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions array' \
  -c 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions:0 string smm' "$plist"
/usr/bin/codesign --force --sign - "$target"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$target"
printf '启动器已生成：%s\n' "$target"

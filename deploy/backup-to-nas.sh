#!/usr/bin/env bash
# 把容器每天產的 user.db 備份推到 NAS，NAS 那邊只留最近 14 份。
# 用法：backup-to-nas.sh <本機備份資料夾> <ssh 主機> <NAS 資料夾>
set -euo pipefail
SRC="$1"; HOST="$2"; DEST="$3"
latest=$(ls -1 "$SRC"/user-*.db 2>/dev/null | sort | tail -1)
[ -n "$latest" ] || { echo "沒有備份檔：$SRC" >&2; exit 1; }
ssh "$HOST" "mkdir -p '$DEST'"
scp -O -q "$latest" "$HOST:$DEST/"
remote_size=$(ssh "$HOST" "stat -c %s '$DEST/$(basename "$latest")'")
[ "$remote_size" = "$(stat -c %s "$latest")" ] || { echo "NAS 上大小不符" >&2; exit 1; }
ssh "$HOST" "ls -1 '$DEST'/user-*.db | sort | head -n -14 | xargs -r rm -f"
echo "已推 $(basename "$latest")（$remote_size bytes）"

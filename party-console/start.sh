#!/usr/bin/env sh
# 派對主機一鍵啟動（macOS / Linux）
set -e
cd "$(dirname "$0")"
PORT="${PORT:-3000}"
IP="$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
if [ -n "$IP" ]; then
  export HOST_IP="$IP"
  export PUBLIC_URL="http://$IP:$PORT"
  echo "手機加入網址：$PUBLIC_URL"
fi
export PORT
docker compose up -d --build
echo "主畫面：http://localhost:$PORT"

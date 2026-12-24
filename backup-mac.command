#!/bin/bash
# پشتیبان‌گیری از اطلاعات دفتر — برای مک و لینوکس (دوبار کلیک کنید)
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  ------------------------------------------------------------"
  echo "   Node.js روی این کامپیوتر نصب نیست."
  echo "   یک بار نصبش کنید و بعد همین فایل را دوباره بزنید:"
  echo ""
  echo "   https://nodejs.org/en/download"
  echo "  ------------------------------------------------------------"
  echo ""
  open "https://nodejs.org/en/download" 2>/dev/null || true
  read -n 1 -s -r -p "برای بستن Enter بزنید..."
  exit 1
fi

node "tools/backup-now.js"

echo ""
read -n 1 -s -r -p "برای بستن Enter بزنید..."

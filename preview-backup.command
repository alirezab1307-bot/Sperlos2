#!/bin/bash
# Show backup locally — macOS / Linux (double-click)
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "   Node.js is not installed. Install the LTS version from https://nodejs.org and try again."
  echo ""
  open "https://nodejs.org/en/download" 2>/dev/null || true
  read -n 1 -s -r -p "Press Enter to close..."
  exit 1
fi

node "tools/restore-preview.js"
echo ""
read -n 1 -s -r -p "Press Enter to close..."

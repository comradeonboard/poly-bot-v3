#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
mkdir -p "$root/docs"
cp "$root/app/index.html" "$root/docs/index.html"
cp "$root/app/app.js" "$root/docs/app.js"
cp "$root/app/style.css" "$root/docs/style.css"
echo "Built docs/ from app/"

#!/usr/bin/env bash
# Builds the whole public site for its own address (Cloudflare Pages):
#   /        the website        (apps/marketing)
#   /app/    the web app        (apps/web)
# The project links (repodeck.config.json) are on GitHub Pages; see deploy.yml.
# Output: dist-site/. Run `./scripts/build-wasm.sh` first on a fresh clone.
# Publish: npx wrangler pages deploy dist-site --project-name onemark --branch master
set -euo pipefail
cd "$(dirname "$0")/.."
site="${ONEMARK_SITE_URL:-https://onemark.pages.dev/}"
out=dist-site

ONEMARK_BASE=/app/ pnpm --filter @onemark/web build
node scripts/check-bundle.mjs
ONEMARK_BASE='' ONEMARK_APP_PATH=/app/ ONEMARK_SITE_URL="$site" pnpm --filter @onemark/marketing build
node scripts/check-marketing.mjs

rm -rf "$out"
mkdir -p "$out/app"
cp -R apps/marketing/out/. "$out/"
cp -R apps/web/dist/. "$out/app/"
echo '/links/* https://adhamhaithameid.github.io/onemark/ 302' > "$out/_redirects"

# The app has its own content policy in its page. These are for every page.
cat > "$out/_headers" <<'HEADERS'
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(), geolocation=(), microphone=(self)
/_next/static/*
  Cache-Control: public, max-age=31536000, immutable
/app/assets/*
  Cache-Control: public, max-age=31536000, immutable
/app/sw.js
  Cache-Control: no-cache
HEADERS
echo "site ready: $out ($(find "$out" -type f | wc -l | tr -d ' ') files)"

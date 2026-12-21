#!/usr/bin/env bash
# Deploy exports/kk-title-index.json.gz to the Cloudflare Pages project.
# Requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
set -euo pipefail
export WRANGLER_HIDE_BANNER=true
export CI=1

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
index_file="$repo_root/exports/kk-title-index.json.gz"
project_name="${PAGES_PROJECT_NAME:-kitty-kats-title-index}"
branch="${PAGES_BRANCH:-main}"
wrangler_cmd="${WRANGLER_CMD:-npx --yes wrangler@latest}"

if [[ ! -f "$index_file" ]]; then
  echo "Missing $index_file; run tools/build-index.mjs first." >&2
  exit 1
fi
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  echo "CLOUDFLARE_API_TOKEN is not set." >&2
  exit 1
fi
if [[ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "CLOUDFLARE_ACCOUNT_ID is not set." >&2
  exit 1
fi

staging_dir="$(mktemp -d)"
cleanup() {
  rm -rf "$staging_dir"
}
trap cleanup EXIT

cp "$index_file" "$staging_dir/kk-title-index.json.gz"
post_index_dir="$repo_root/exports/post-index"
if [[ -d "$post_index_dir" ]]; then
  cp -R "$post_index_dir"/. "$staging_dir"/
fi
cat > "$staging_dir/_headers" <<'EOF'
/*
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=60
/kk-title-index.json.gz
  Access-Control-Allow-Origin: *
  Cache-Control: public, max-age=300
EOF

cd "$repo_root"
# shellcheck disable=SC2086
$wrangler_cmd pages deploy "$staging_dir" \
  --project-name "$project_name" \
  --branch "$branch" \
  --commit-dirty=true

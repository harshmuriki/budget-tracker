#!/usr/bin/env bash
# Copy the production database into the staging one (budget-staging), with Plaid access tokens removed
# so staging can never reach the banks. Replaces everything in staging.
# Costs one full read of production (about as many rows as the database holds) against the shared
# daily D1 read limit.
#   bash scripts/refresh-staging.sh
set -euo pipefail
cd "$(dirname "$0")/.."

wrangler() { uv tool run --from nodejs-wheel npx wrangler "$@"; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "Exporting production..."
wrangler d1 export budget --remote --config wrangler.toml --output "$tmp/prod.sql" >/dev/null

# Plaid access tokens look like access-production-<uuid>; replace them before anything is uploaded.
sed -E "s/'access-(production|sandbox|development)-[^']*'/'removed-for-staging'/g" "$tmp/prod.sql" > "$tmp/staging.sql"
if grep -qE "access-(production|sandbox|development)-" "$tmp/staging.sql"; then
  echo "A Plaid token survived the scrub; stopping." >&2
  exit 1
fi

echo "Clearing staging..."
wrangler d1 execute budget-staging --remote --env staging --config wrangler.toml --json \
  --command "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'" \
  > "$tmp/tables.json"
python3 -c '
import json, sys
rows = json.load(open(sys.argv[1]))[0]["results"]
print("".join(f"DROP TABLE IF EXISTS \"{r["name"]}\";\n" for r in rows))
' "$tmp/tables.json" > "$tmp/drop.sql"
if [ -s "$tmp/drop.sql" ] && grep -q DROP "$tmp/drop.sql"; then
  wrangler d1 execute budget-staging --remote --env staging --config wrangler.toml --file "$tmp/drop.sql" -y >/dev/null
fi

echo "Importing into staging..."
wrangler d1 execute budget-staging --remote --env staging --config wrangler.toml --file "$tmp/staging.sql" -y >/dev/null
# Belt and braces: whatever the token format, staging keeps none.
wrangler d1 execute budget-staging --remote --env staging --config wrangler.toml \
  --command "UPDATE items SET access_token = 'removed-for-staging'" >/dev/null

echo "Staging now mirrors production (without Plaid tokens)."

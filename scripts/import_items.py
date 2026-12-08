"""Copy the connections you made in the link test (plaid-test/items.json) into the app,
then pull their full history. Re-using them means no new Plaid connection slots are used.

Usage:
  uv run scripts/import_items.py http://127.0.0.1:8787           (local, password read from .dev.vars)
  uv run scripts/import_items.py https://budget.<you>.workers.dev  (asks for the app password)
"""
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///

import getpass
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def password_for(url):
    # The deployed app uses the same APP_PASSWORD as .dev.vars (copied with `wrangler secret bulk`)
    dev = ROOT / ".dev.vars"
    if dev.exists():
        for line in dev.read_text().splitlines():
            if line.startswith("APP_PASSWORD="):
                return line.split("=", 1)[1].strip().strip('"')
    return getpass.getpass("App password: ")


def call(base, path, pw, body=None):
    req = urllib.request.Request(
        base.rstrip("/") + path,
        data=json.dumps(body or {}).encode(),
        headers={"Authorization": f"Bearer {pw}", "Content-Type": "application/json", "User-Agent": "budget-import/1.0"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    base = sys.argv[1]
    pw = password_for(base)
    items = [i for i in json.loads((ROOT / "plaid-test" / "items.json").read_text()) if i.get("environment") == "production"]
    payload = [{k: i[k] for k in ("item_id", "access_token", "institution", "kind")} for i in items]
    print(call(base, "/api/admin/import-items", pw, {"items": payload}))
    for i in items:
        for _ in range(40):
            r = call(base, f"/api/items/{i['item_id']}/sync", pw)
            print(f"  {i['institution']}: {r['total']} transactions" + (f"  ERROR {r['error']}" if r.get("error") else ""))
            if not r["hasMore"] or r.get("error"):
                break
    print("Done.")


if __name__ == "__main__":
    main()

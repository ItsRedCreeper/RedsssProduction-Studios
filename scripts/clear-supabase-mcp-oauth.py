"""
Clear stuck Supabase MCP OAuth dynamic-client registration from Cursor state.

The unrecognized client_id lives in Electron safeStorage-encrypted blobs under
mcpOAuth.* / secret:// keys for plugin-supabase-supabase and URL-based
https://mcp.supabase.com/mcp. Cursor stores many of those keys as base64
labels, so we match both plaintext and the base64 fragments.

Close Cursor fully before running when possible, then restart after.
"""

from __future__ import annotations

import os
import shutil
import sqlite3
import time
from pathlib import Path

DB = Path(os.environ["APPDATA"]) / "Cursor" / "User" / "globalStorage" / "state.vscdb"
GROK_AUTH = Path.home() / ".grok" / "build-desktop" / "plugin-mcp" / "mcp-auth.json"

# Plaintext + base64 fragments for "supabase" / plugin-supabase / mcp.supabase.com
MATCH = (
    "supabase",
    "plugin-supabase",
    "mcp.supabase.com",
    "zdXBhYmFzZS",  # base64 chunk of "supabase"
    "W3BsdWdpbi1zdXBhYmFzZS",  # base64([plugin-supabase...)
    "aHR0cHM6Ly9tY3Auc3VwYWJhc2UuY29tL21jcA",  # base64(https://mcp.supabase.com/mcp)
)


def should_delete(key: str) -> bool:
    low = key.lower()
    return any(m.lower() in low for m in MATCH)


def main() -> int:
    if not DB.exists():
        print("Missing", DB)
        return 1

    stamp = time.strftime("%Y%m%d-%H%M%S")
    backup = DB.with_suffix(f".vscdb.bak-supabase-oauth-{stamp}")
    shutil.copy2(DB, backup)
    print("Backup:", backup)

    con = sqlite3.connect(str(DB))
    cur = con.cursor()
    rows = cur.execute("SELECT key FROM ItemTable").fetchall()
    deleted = []
    for (key,) in rows:
        if should_delete(key):
            cur.execute("DELETE FROM ItemTable WHERE key = ?", (key,))
            deleted.append(key)
    con.commit()
    con.close()

    print(f"Deleted {len(deleted)} keys:")
    for key in deleted:
        print(" -", key)

    if GROK_AUTH.exists():
        text = GROK_AUTH.read_text(encoding="utf-8").strip()
        if text not in ("{}", ""):
            grok_bak = GROK_AUTH.with_suffix(f".json.bak-{stamp}")
            shutil.copy2(GROK_AUTH, grok_bak)
            GROK_AUTH.write_text("{}\n", encoding="utf-8")
            print("Cleared Grok plugin MCP auth seal:", GROK_AUTH)
            print("Grok backup:", grok_bak)
        else:
            print("Grok mcp-auth.json already empty")
    else:
        print("No Grok mcp-auth.json present")

    print("\nNext:")
    print("1. Fully quit Cursor (all windows), then reopen.")
    print("2. Set User env SUPABASE_ACCESS_TOKEN to your PAT (or tell the agent to write mcp.local.json).")
    print("3. Disable the Grok/Cursor 'Supabase' plugin MCP toggle if it still forces OAuth.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

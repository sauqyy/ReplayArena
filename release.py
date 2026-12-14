# Publishes an update to GitHub for the app's "Check for updates" button. No price data goes into it.
# First raise "version" in src-tauri/tauri.conf.json, then: python release.py "What changed"
import base64
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = "sauqyy/ReplayArena"
root = Path(__file__).resolve().parent
tauri = os.environ.get("TAURI_CLI", str(root.parent / "Dynamic Island/node_modules/@tauri-apps/cli/tauri.js"))
key = os.environ.get("NQ_SIGNING_KEY", str(Path.home() / ".tauri" / "nqreplay.key"))
conf = json.loads((root / "src-tauri" / "tauri.conf.json").read_text())
version = conf["version"]
notes = sys.argv[1] if len(sys.argv) > 1 else f"ReplayArena {version}"


def run(*command, cwd=root):
    subprocess.run(command, cwd=cwd, check=True)


run("npx.cmd" if os.name == "nt" else "npx", "vite", "build", cwd=root / "frontend")
run("node", tauri, "build")
setup = root / "src-tauri" / "target" / "release" / "bundle" / "nsis" / f"ReplayArena_{version}_x64-setup.exe"
if setup.stat().st_size > 100e6:
    raise SystemExit("This build is far too large: it may contain price data. Not publishing.")
run("node", tauri, "signer", "sign", "-f", key, "-p", "", str(setup))

name = f"ReplayArena_{version}_x64-setup.exe"  # GitHub renames files with spaces
out = root / "dist" / "update"
out.mkdir(parents=True, exist_ok=True)
(out / name).write_bytes(setup.read_bytes())
(out / "latest.json").write_text(json.dumps({
    "version": version,
    "notes": notes,
    "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    "platforms": {"windows-x86_64": {
        "signature": Path(f"{setup}.sig").read_text().strip(),
        "url": f"https://github.com/{REPO}/releases/download/v{version}/{name}",
    }},
}, indent=2))
run("gh", "release", "create", f"v{version}", str(out / name), str(out / "latest.json"),
    "--repo", REPO, "--title", f"ReplayArena {version}", "--notes", notes)

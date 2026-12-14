# Appends the packaged app to the setup window, making the single file "dist/ReplayArena Setup.exe".
# Run after building the app (src-tauri) and then the installer.
import json
import shutil
import struct
from pathlib import Path

root = Path(__file__).resolve().parent.parent
release = root / "src-tauri" / "target" / "release"
version = json.loads((root / "src-tauri" / "tauri.conf.json").read_text())["version"]
payload = release / "bundle" / "nsis" / f"ReplayArena_{version}_x64-setup.exe"
if payload.stat().st_size < 100e6:
    raise SystemExit("The app was built without price data. Build it with --config src-tauri/tauri.data.conf.json first.")
out = root / "dist" / "ReplayArena Setup.exe"
out.parent.mkdir(exist_ok=True)
with out.open("wb") as f:
    for part in (release / "nq-replay-setup.exe", payload):
        with part.open("rb") as src:
            shutil.copyfileobj(src, f, 1 << 20)
    f.write(struct.pack("<Q", payload.stat().st_size) + b"NQPAYLD1")
print(f"{out} ({out.stat().st_size / 1e6:.0f} MB)")

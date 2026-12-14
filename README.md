# ReplayArena

Local bar-replay backtester for NQ/MNQ, using the Databento parquet files in `data/`.

## Desktop app

The Windows app (`src-tauri/`) has its own Rust server, so it needs no Python. Price data is not in this repository.

- **Check for updates** (dashboard) installs the newest GitHub release. An update carries the app only; the data already on the computer stays.
- **Publish an update:** raise `version` in `src-tauri/tauri.conf.json`, commit, then `python release.py "What changed"`. It signs with `~/.tauri/nqreplay.key`; keep a backup of that file, because installed apps reject updates signed with any other key.
- **Full setup with price data** (for your own computers, do not publish it): build the frontend, then `tauri build --config src-tauri/tauri.data.conf.json`, then `tauri build --no-bundle` in `installer/` with `CARGO_TARGET_DIR` set to `src-tauri/target`, then `python installer/pack.py`.

**Cloud sync (optional):** run `supabase/schema.sql` once in the Supabase SQL editor, then sign in under **Edit profile**. It copies progress and profile between computers; journal screenshots stay on the computer that took them.

## Run from source

```
python -m uvicorn backend.app:app --port 8000     # data API (from this folder)
npm run dev --prefix frontend                     # UI at http://localhost:5173
```

First time only: `pip install fastapi uvicorn duckdb` and `npm install --prefix frontend`.

The app opens on a dashboard (net P&L, win rate, profit factor, expectancy, max drawdown, equity curve, P&L by hour and weekday, rules status, recent trades). **Start backtesting** opens the replay, optionally from a date you pick. The **Dashboard** button in the replay top bar returns to it.

## Data

- `data/nq_1m_YYYY.parquet`: 1-minute bars, 2020 to Oct 2026 (`python pull_nq.py pull`).
- `data/nq_1s_YYYY-MM.parquet`: 1-second bars, Jul 2024 onward (`python pull_nq_1s.py pull`).
- Both scripts read the key from the `DATABENTO_API_KEY` environment variable.

Replay uses 1s bars from Jul 2024 and 1m bars before that. 15s and 30s charts only exist on 1s data.

## How it works

- Chart: KLineChart 9. Drawings and indicators are its built-ins plus a custom VWAP.
- The backend aggregates any timeframe on the fly with DuckDB. No future bars are sent to the browser.
- The forming candle is built bar by bar from base data, so a 1h candle grows second by second.
- Fills are checked against every base bar. If one bar touches both stop and target, the stop fills first.
- NQ is $20/pt, MNQ $2/pt. Commission is $2.50 (NQ) / $0.50 (MNQ) per side.
- Rules tab (off by default): profit target, trailing drawdown (peak equity or end-of-day balance, optionally locked at the starting balance) and daily loss limit. Warns at 80%, closes the position at the limit price on a breach, then locks trading until Reset. The trading day rolls at 22:00 UTC. Defaults are placeholders: enter your plan's numbers.
- Account, trades, journal notes and replay position are saved in the browser's localStorage. The dashboard has a Session picker (New, Rename, Delete): each session keeps its own account, trades, drawings and journal shots.

## Keys

Space: play/pause. Right arrow: one base bar. Shift+Right: finish the current candle. Right-click a drawing for its menu (Remove is in there, or press Del).

## Accounts

The app signs people in with Supabase accounts (email and password), so every account, name and picture is in
the project: see Authentication and the `profiles` table. Progress is mirrored there too and also saved on the
computer, so a signed-in app works offline. Set up the tables once with `supabase/schema.sql`. Friends who join
a race by link only pick a nickname.


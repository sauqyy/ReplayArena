"""Data API for the NQ replay backtester. Serves bars from data/*.parquet via DuckDB.

Run: python -m uvicorn backend.app:app --port 8000
"""
from pathlib import Path

import duckdb
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend import accounts, lobbies

ROOT = Path(__file__).resolve().parent.parent
DATA = (ROOT / "data").as_posix()
DIST = ROOT / "frontend" / "dist"

# Daily bars roll at 22:00 UTC, which is the CME maintenance break in both DST regimes.
DAY_ORIGIN = 22 * 3600
TF_MAX_SEC = 86400
LAST_1S_GLOB = f"{DATA}/nq_1s_*.parquet"
ONE_MIN_GLOB = f"{DATA}/nq_1m_*.parquet"

db = duckdb.connect()
app = FastAPI()
app.include_router(accounts.router)
app.include_router(lobbies.router)
app.middleware("http")(accounts.require_login)


def _range(glob):
    lo, hi = db.cursor().execute(
        f"select epoch(min(ts_event)::timestamptz), epoch(max(ts_event)::timestamptz) from read_parquet('{glob}')"
    ).fetchone()
    return int(lo), int(hi)


R1M = _range(ONE_MIN_GLOB)
R1S = _range(LAST_1S_GLOB)
lobbies.data_range = R1S


def _pack(rows):
    return {k: [r[i] for r in rows] for i, k in enumerate("tohlcv")}


@app.get("/api/meta")
def meta():
    return {"min_1m": R1M[0], "max_1m": R1M[1], "min_1s": R1S[0], "max_1s": R1S[1]}


@app.get("/api/bars")
def bars(tf: int, end: int, limit: int = 500):
    """Aggregated OHLCV bars with bucket start < end (epoch seconds), oldest first."""
    if tf < 1 or tf > TF_MAX_SEC or limit < 1 or limit > 5000:
        raise HTTPException(400, "bad tf/limit")
    if tf < 60:
        if end <= R1S[0]:
            raise HTTPException(400, "sub-minute data only exists from the 1s range")
        glob, lo_bound = LAST_1S_GLOB, R1S[0]
    else:
        glob, lo_bound = ONE_MIN_GLOB, R1M[0]
    origin = DAY_ORIGIN if tf == 86400 else 0
    start = max(lo_bound, int(end - tf * limit * 1.6 - 4 * 86400))
    rows = db.cursor().execute(
        f"""
        select bucket, o, h, l, c, v from (
          select floor((epoch(ts_event::timestamptz) - {origin}) / {tf}) * {tf} + {origin} as bucket,
                 arg_min(open, ts_event) o, max(high) h, min(low) l,
                 arg_max(close, ts_event) c, sum(volume)::bigint v
          from read_parquet('{glob}')
          where ts_event >= to_timestamp({start})::timestamptz_ns and ts_event < to_timestamp({end})::timestamptz_ns
          group by 1
          order by 1 desc
          limit {limit}
        ) order by bucket
        """
    ).fetchall()
    return _pack(rows)


@app.get("/api/base")
def base(start: int, end: int, res: str):
    """Raw base bars in [start, end) for replay. res is '1s' or '1m'."""
    if res not in ("1s", "1m") or end - start > 5 * 86400:
        raise HTTPException(400, "bad res or window too large")
    glob = LAST_1S_GLOB if res == "1s" else ONE_MIN_GLOB
    rows = db.cursor().execute(
        f"""
        select epoch(ts_event::timestamptz)::bigint, open, high, low, close, volume::bigint
        from read_parquet('{glob}')
        where ts_event >= to_timestamp({start})::timestamptz_ns and ts_event < to_timestamp({end})::timestamptz_ns
        order by ts_event
        """
    ).fetchall()
    return _pack(rows)


if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/")
    def index():
        return FileResponse(DIST / "index.html")

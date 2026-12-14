"""Race lobbies: players join with a code, share rules and a countdown, and report their profit while they play.

Lobbies are kept in memory, so restarting the server ends them. Each player's chart runs in their own browser and
reports its own result, which is fine for racing friends but is not cheat-proof.
"""
import random
import secrets
import threading
import time
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend import accounts

router = APIRouter(prefix="/api/lobby")
lock = threading.Lock()
lobbies: dict[str, dict] = {}

ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
SESSIONS = {"asia", "london", "ny", "nypm"}
COUNTDOWN = 5  # seconds between "start" and the race
GRACE = 6  # seconds after the end in which the last result is still accepted
KEEP = 12 * 3600
data_range = (0, 0)  # first and last 1-second bar, set by app.py


class Settings(BaseModel):
    duration: int = Field(15, ge=1, le=240)  # minutes of real time for the whole game
    account: int = Field(50000, ge=1000, le=1_000_000)
    drawdown: int = Field(2000, ge=100, le=1_000_000)
    trailing: bool = True
    contract: str = Field("NQ", pattern="^(NQ|MNQ)$")
    sessions: list[str] = []
    max: int = Field(4, ge=2, le=8)
    date: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}$")


class Ready(BaseModel):
    ready: bool


class Chat(BaseModel):
    text: str = Field(min_length=1, max_length=120)


class Report(BaseModel):
    round: int
    equity: float = Field(ge=-1e9, le=1e9)
    trades: int = Field(ge=0, le=100_000)
    wins: int = Field(ge=0, le=100_000)
    best: float = Field(ge=-1e9, le=1e9)
    worst_drawdown: float = Field(ge=0, le=1e9)
    position: int = Field(ge=-10_000, le=10_000)  # contracts, negative when short
    out: bool = False
    final: bool = False


def _fresh(name: str, host: bool = False) -> dict:
    return {
        "name": name, "host": host, "ready": host, "equity": None, "trades": 0, "wins": 0, "best": 0,
        "worst_drawdown": 0, "position": 0, "out": False, "final": False, "history": [],
    }


def _start_ts(settings: Settings) -> int:
    lo, hi = data_range[0] + 8 * 86400, data_range[1] - 30 * 86400
    if settings.date:
        day = datetime.strptime(settings.date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        ts = int(day.timestamp()) + 13 * 3600 + 1800  # 13:30 UTC, around the New York open
        if not lo <= ts <= hi:
            raise HTTPException(400, "No 1-second data for that date")
        return ts
    while True:
        day = datetime.fromtimestamp(random.randint(lo, hi), timezone.utc)
        if day.weekday() < 5:
            return int(day.replace(hour=13, minute=30, second=0, microsecond=0).timestamp())


def _status(lobby: dict) -> str:
    if lobby["start_at"] is None:
        return "waiting"
    now = time.time()
    if now < lobby["start_at"]:
        return "countdown"
    everyone_done = all(p["final"] for p in lobby["players"].values())
    if everyone_done or now > lobby["end_at"] + GRACE:
        return "done"
    return "running"


def _view(lobby: dict, me: str) -> dict:
    return {
        "code": lobby["code"], "round": lobby["round"], "status": _status(lobby), "settings": lobby["settings"],
        "start_ts": lobby["start_ts"], "start_at": lobby["start_at"], "end_at": lobby["end_at"], "now": time.time(),
        "me": me, "players": list(lobby["players"].values()), "chat": lobby["chat"][-50:],
    }


def _name(request: Request) -> str:
    return accounts.user_of(request)[1]


def _get(code: str, name: str | None = None) -> dict:
    lobby = lobbies.get(code.upper())
    if not lobby:
        raise HTTPException(404, "No lobby with that code")
    if name and name not in lobby["players"]:
        raise HTTPException(403, "You are not in this lobby")
    return lobby


@router.post("")
def create(settings: Settings, request: Request):
    name = _name(request)
    settings.sessions = [s for s in settings.sessions if s in SESSIONS]
    start_ts = _start_ts(settings)
    with lock:
        now = time.time()
        for code in [c for c, l in lobbies.items() if now - l["created"] > KEEP]:
            del lobbies[code]
        if len(lobbies) >= 200:
            raise HTTPException(429, "Too many lobbies are open")
        code = "".join(secrets.choice(ALPHABET) for _ in range(6))
        lobbies[code] = {
            "code": code, "created": now, "round": 1, "settings": settings.model_dump(), "start_ts": start_ts,
            "start_at": None, "end_at": None, "players": {name: _fresh(name, True)}, "chat": [],
        }
        return _view(lobbies[code], name)


@router.get("/{code}")
def state(code: str, request: Request):
    name = _name(request)
    with lock:
        return _view(_get(code, name), name)


@router.post("/{code}/join")
def join(code: str, request: Request):
    name = _name(request)
    with lock:
        lobby = _get(code)
        if name not in lobby["players"]:
            if _status(lobby) != "waiting":
                raise HTTPException(409, "That race has already started")
            if len(lobby["players"]) >= lobby["settings"]["max"]:
                raise HTTPException(409, "That lobby is full")
            lobby["players"][name] = _fresh(name)
        return _view(lobby, name)


@router.post("/{code}/leave")
def leave(code: str, request: Request):
    name = _name(request)
    with lock:
        lobby = _get(code, name)
        if _status(lobby) in ("waiting", "done"):
            was_host = lobby["players"].pop(name)["host"]
            if not lobby["players"]:
                del lobbies[lobby["code"]]
            elif was_host:
                next(iter(lobby["players"].values())).update(host=True, ready=True)
        else:
            lobby["players"][name]["final"] = True  # leaving mid-race keeps the last result
        return {}


@router.post("/{code}/ready")
def ready(code: str, body: Ready, request: Request):
    name = _name(request)
    with lock:
        lobby = _get(code, name)
        lobby["players"][name]["ready"] = body.ready
        return _view(lobby, name)


@router.post("/{code}/chat")
def chat(code: str, body: Chat, request: Request):
    name = _name(request)
    with lock:
        lobby = _get(code, name)
        lobby["chat"] = [*lobby["chat"], [name, body.text.strip()]][-50:]
        return _view(lobby, name)


@router.post("/{code}/start")
def start(code: str, request: Request):
    name = _name(request)
    with lock:
        lobby = _get(code, name)
        players = lobby["players"]
        if not players[name]["host"]:
            raise HTTPException(403, "Only the host can start")
        if _status(lobby) != "waiting":
            raise HTTPException(409, "Already started")
        if len(players) < 2 or not all(p["ready"] for p in players.values()):
            raise HTTPException(409, "Everyone has to be ready, and you need at least two players")
        lobby["start_at"] = time.time() + COUNTDOWN
        lobby["end_at"] = lobby["start_at"] + lobby["settings"]["duration"] * 60
        return _view(lobby, name)


@router.post("/{code}/again")
def again(code: str, request: Request):
    """Back to the waiting room with the same rules and a new chart date."""
    name = _name(request)
    with lock:
        lobby = _get(code, name)
        if _status(lobby) == "done":
            lobby["round"] += 1
            lobby["start_at"] = lobby["end_at"] = None
            lobby["start_ts"] = _start_ts(Settings(**lobby["settings"]))
            lobby["players"] = {n: _fresh(n, p["host"]) for n, p in lobby["players"].items()}
        return _view(lobby, name)


@router.post("/{code}/report")
def report(code: str, body: Report, request: Request):
    name = _name(request)
    with lock:
        lobby = _get(code, name)
        player = lobby["players"][name]
        if body.round == lobby["round"] and _status(lobby) == "running" and not player["final"]:
            player.update(body.model_dump(exclude={"round", "final"}))
            player["final"] = body.final and time.time() >= lobby["end_at"] - 1 or body.out
            t = round(time.time() - lobby["start_at"])
            history = player["history"]
            if player["final"] or not history or t - history[-1][0] >= max(2, lobby["settings"]["duration"] // 3):
                history.append([t, body.equity])
        return _view(lobby, name)

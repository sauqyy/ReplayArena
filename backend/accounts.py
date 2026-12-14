"""Accounts and per-user progress, kept in one SQLite file (userdata/accounts.db). Nothing to pay for or set up.

Passwords are stored as salted scrypt hashes, sign-ins as hashed random tokens in an HttpOnly cookie.
Set NQ_INVITE to require an invite code for new accounts (do this before putting the app on the internet).
"""
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("NQ_DB") or ROOT / "userdata" / "accounts.db")
INVITE = os.environ.get("NQ_INVITE", "")
COOKIE = "nq_session"
DAYS = 30
MAX_VALUE = 4_000_000  # characters in one saved item
MAX_TOTAL = 25_000_000  # characters saved by one account
NAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,32}$")
OPEN_PATHS = {"/api/config", "/api/login", "/api/register", "/api/logout", "/api/me"}

router = APIRouter()


@contextmanager
def db():
    con = sqlite3.connect(DB_PATH, timeout=10)
    try:
        with con:
            yield con
    finally:
        con.close()


DB_PATH.parent.mkdir(parents=True, exist_ok=True)
with db() as c:
    c.executescript(
        """
        create table if not exists users (id integer primary key, name text unique collate nocase, salt blob, hash blob);
        create table if not exists tokens (hash text primary key, user_id integer, expires integer);
        create table if not exists progress (user_id integer, key text, value text, updated integer, primary key (user_id, key));
        """
    )


def _hash(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def user_of(request: Request):
    """(id, name) of the signed-in user, or None."""
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    with db() as c:
        return c.execute(
            "select u.id, u.name from tokens t join users u on u.id = t.user_id where t.hash = ? and t.expires > ?",
            (_token_hash(token), int(time.time())),
        ).fetchone()


async def require_login(request: Request, call_next):
    """Middleware: the price data and saved progress are for signed-in users only."""
    path = request.url.path
    if path.startswith("/api/") and path not in OPEN_PATHS and not user_of(request):
        return JSONResponse({"detail": "not signed in"}, status_code=401)
    return await call_next(request)


# slows down password guessing: ten wrong tries from one address locks it for five minutes
_fails: dict[str, list[float]] = {}


def _check_rate(ip: str):
    recent = [t for t in _fails.get(ip, []) if time.time() - t < 300]
    _fails[ip] = recent
    if len(recent) >= 10:
        raise HTTPException(429, "Too many tries. Wait a few minutes")


def _sign_in(request: Request, response: Response, user_id: int, name: str):
    token = secrets.token_urlsafe(32)
    with db() as c:
        c.execute("delete from tokens where expires < ?", (int(time.time()),))
        c.execute("insert into tokens values (?, ?, ?)", (_token_hash(token), user_id, int(time.time()) + DAYS * 86400))
    https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(COOKIE, token, max_age=DAYS * 86400, httponly=True, samesite="strict", secure=https)
    return {"name": name}


class Login(BaseModel):
    name: str
    password: str
    invite: str = ""


@router.get("/api/config")
def config():
    return {"invite": bool(INVITE)}


@router.get("/api/me")
def me(request: Request):
    user = user_of(request)
    if not user:
        raise HTTPException(401, "not signed in")
    return {"name": user[1]}


@router.post("/api/register")
def register(body: Login, request: Request, response: Response):
    ip = request.client.host if request.client else "?"
    _check_rate(ip)
    if INVITE and not hmac.compare_digest(body.invite.encode(), INVITE.encode()):
        _fails.setdefault(ip, []).append(time.time())
        raise HTTPException(403, "Wrong invite code")
    name = body.name.strip()
    if not NAME_RE.match(name):
        raise HTTPException(400, "Name: 3 to 32 letters, numbers, dot, dash or underscore")
    if not 8 <= len(body.password) <= 200:
        raise HTTPException(400, "Password: at least 8 characters")
    salt = secrets.token_bytes(16)
    try:
        with db() as c:
            user_id = c.execute(
                "insert into users (name, salt, hash) values (?, ?, ?)", (name, salt, _hash(body.password, salt))
            ).lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(409, "That name is taken")
    return _sign_in(request, response, user_id, name)


@router.post("/api/login")
def login(body: Login, request: Request, response: Response):
    ip = request.client.host if request.client else "?"
    _check_rate(ip)
    with db() as c:
        row = c.execute("select id, name, salt, hash from users where name = ?", (body.name.strip(),)).fetchone()
    # hash even for an unknown name, so the answer takes as long either way
    given = _hash(body.password[:200], row[2] if row else b"0" * 16)
    if not row or not hmac.compare_digest(given, row[3]):
        _fails.setdefault(ip, []).append(time.time())
        raise HTTPException(401, "Wrong name or password")
    return _sign_in(request, response, row[0], row[1])


@router.post("/api/logout")
def logout(request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        with db() as c:
            c.execute("delete from tokens where hash = ?", (_token_hash(token),))
    response.delete_cookie(COOKIE)
    return {}


class Progress(BaseModel):
    # who the browser thinks it is saving for, so a save can never land in someone else's account
    name: str
    # storage key -> saved text, or null when the item was deleted
    items: dict[str, str | None]


@router.get("/api/progress")
def read_progress(request: Request):
    user = user_of(request)
    with db() as c:
        rows = c.execute("select key, value from progress where user_id = ?", (user[0],)).fetchall()
    return {"items": dict(rows)}


@router.post("/api/progress")
def write_progress(body: Progress, request: Request):
    user = user_of(request)
    if body.name.lower() != user[1].lower():
        raise HTTPException(409, "signed in as someone else")
    with db() as c:
        for key, value in body.items.items():
            if not key.startswith("nq-replay") or len(key) > 120:
                raise HTTPException(400, "bad key")
            if value is None:
                c.execute("delete from progress where user_id = ? and key = ?", (user[0], key))
                continue
            if len(value) > MAX_VALUE:
                raise HTTPException(413, "too much to save")
            c.execute("insert or replace into progress values (?, ?, ?, ?)", (user[0], key, value, int(time.time())))
        total = c.execute("select coalesce(sum(length(value)), 0) from progress where user_id = ?", (user[0],)).fetchone()[0]
        if total > MAX_TOTAL:
            raise HTTPException(413, "account is full")  # raising rolls the whole save back
    return {}

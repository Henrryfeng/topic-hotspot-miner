import gzip
import json
import os
import sqlite3
import time
import zlib
from collections import defaultdict, deque
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.client import RemoteDisconnected
from pathlib import Path
from threading import Lock
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

TZ = timezone(timedelta(hours=8))
ROOT = Path(__file__).resolve().parents[1]
STORE = Path(os.environ.get("RADAR_STORE", Path.home() / ".topic-radar"))
STORE.mkdir(exist_ok=True, parents=True)
DAYS = set((ROOT / "server/trading-days.txt").read_text().split())
locks = defaultdict(Lock)
memory = {}
failures = {}
status = {}
host_next = {}
gate = Lock()
host_blocked = {}
host_failures = {}
host_calls = defaultdict(deque)


def now():
    return datetime.now(TZ)


def session(t=None):
    t = t or now()
    if t.date().isoformat() not in DAYS:
        return "非交易日"
    hm = t.strftime("%H:%M")
    if hm < "09:30":
        return "盘前"
    if hm < "11:30":
        return "上午盘中"
    if hm < "13:00":
        return "午休"
    if hm < "15:00":
        return "下午盘中"
    return "收盘"


def trading(t=None):
    return session(t) in ("上午盘中", "下午盘中")


@contextmanager
def db():
    c = sqlite3.connect(STORE / "radar.sqlite", timeout=20)
    try:
        with c:
            yield c
    finally:
        c.close()


with db() as c:
    c.execute("pragma journal_mode=WAL")
    for sql in [
        "create table if not exists kv(k text primary key,v text)",
        "create table if not exists frames(t text,kind text,v text,primary key(t,kind))",
        "create table if not exists quota(day text,pool text,n integer,primary key(day,pool))",
    ]:
        c.execute(sql)
    c.execute(
        "delete from frames where t<?",
        ((now().date() - timedelta(days=13)).isoformat(),),
    )


def get(k, default=None):
    with db() as c:
        row = c.execute("select v from kv where k=?", (k,)).fetchone()
    return json.loads(row[0]) if row else default


def put(k, v):
    with db() as c:
        c.execute(
            "insert or replace into kv values(?,?)",
            (k, json.dumps(v, ensure_ascii=False, allow_nan=False)),
        )


DAYS = DAYS | set(get("calendar-extension", []))


def refresh_calendar():
    """Keep the bundled exchange dates when the optional calendar feed is unavailable."""
    global DAYS
    t = now()
    end = datetime.fromisoformat(max(DAYS)).date()
    if (end - t.date()).days > 14 or t.timestamp() - get("calendar-check", 0) < 86400:
        return
    put("calendar-check", t.timestamp())
    try:
        import akshare

        dates = {
            d.isoformat()
            for d in akshare.calendar_trade_date_hist_sina()["trade_date"]
            if d > end
        }
        if dates:
            put(
                "calendar-extension", sorted(set(get("calendar-extension", [])) | dates)
            )
            DAYS = DAYS | dates
    except (ImportError, OSError, ValueError, TypeError, KeyError) as exc:
        status["calendar"] = {
            "status": "沿用本地交易日历",
            "time": str(end),
            "error": type(exc).__name__,
        }


def http(url, params=None, body=None, headers=None, raw=False, encoding="utf-8-sig"):
    if params:
        url += "?" + urlencode(params, safe=",")
    host = urlsplit(url).hostname
    with gate:
        ts = time.monotonic()
        if host.endswith(("eastmoney.com", "gtimg.cn", "cls.cn", "10jqka.com.cn")):
            if ts < host_blocked.get(host, 0):
                raise OSError("行情源冷却中")
            calls = host_calls[host]
            while calls and calls[0] <= ts - 60:
                calls.popleft()
            if len(calls) >= 20:
                raise OSError("公共源分钟预算已用完")
            calls.append(ts)
        start = max(time.monotonic(), host_next.get(host, 0))
        host_next[host] = start + 0.4
    time.sleep(max(0, start - time.monotonic()))
    req = Request(
        url,
        data=json.dumps(body, ensure_ascii=False).encode()
        if body is not None
        else None,
        headers={
            "User-Agent": "Mozilla/5.0",
            "Content-Type": "application/json",
            **(headers or {}),
        },
    )
    try:
        with urlopen(req, timeout=35 if body is not None else 8) as r:
            blob = r.read()
            if blob.startswith(b"\x1f\x8b"):
                blob = gzip.decompress(blob)
            elif r.headers.get("Content-Encoding") == "deflate":
                blob = zlib.decompress(blob)
            content = blob.decode(encoding)
        if host.endswith(("eastmoney.com", "gtimg.cn", "cls.cn", "10jqka.com.cn")):
            with gate:
                host_failures.pop(host, None)
    except (HTTPError, RemoteDisconnected, ConnectionResetError) as exc:
        if host.endswith(
            ("eastmoney.com", "gtimg.cn", "cls.cn", "10jqka.com.cn")
        ) and getattr(exc, "code", 429) in (
            403,
            429,
            503,
        ):
            with gate:
                n = host_failures.get(host, 0) + 1
                host_failures[host] = n
                host_blocked[host] = time.monotonic() + min(
                    2400, 300 * 2 ** min(n - 1, 3)
                )
        raise
    return content if raw else json.loads(content)


def cached(key, ttl, loader):
    with locks[key]:
        t = now()
        previous = memory.get(key) or get("cache:" + key)
        slot = t.date().isoformat() + session(t)
        if previous:
            age = t.timestamp() - previous["at"]
            quiet = session(t) in ("盘前", "午休", "非交易日") and not key.startswith(
                ("mx:", "search:")
            )
            if (trading(t) and age < ttl) or (
                not trading(t) and (previous["slot"] == slot or quiet)
            ):
                memory[key] = previous
                return {
                    **previous,
                    "status": "缓存 · 备用源" if previous.get("backup") else "缓存",
                }
        retry = failures.get(key, 0)
        if t.timestamp() >= retry:
            try:
                value, source, stamp = loader()
                entry = dict(
                    data=value,
                    source=source,
                    time=stamp or t.isoformat(timespec="seconds"),
                    timeKind="数据" if stamp else "采集",
                    at=t.timestamp(),
                    slot=slot,
                    status="已更新",
                )
                entry["backup"] = source in (
                    "push2delay.eastmoney.com",
                    "data.eastmoney.com",
                    "腾讯分时",
                    "腾讯行情",
                    "本地分钟实录",
                )
                if entry["backup"]:
                    entry["status"] = "已更新 · 备用源"
                put("cache:" + key, entry)
                memory[key] = entry
                status[key] = {k: entry[k] for k in ("source", "time", "status")}
                return entry
            except Exception as exc:
                failures[key] = t.timestamp() + max(ttl, 90 if trading(t) else 900)
                status[key] = {
                    "status": "降级",
                    "error": type(exc).__name__,
                    "time": previous["time"] if previous else None,
                }
        return {
            **(previous or {"data": None, "source": key, "time": None}),
            "status": "降级缓存" if previous else "暂无数据",
        }


def frames(kind, day):
    with db() as c:
        return [
            {"time": t, "rows": json.loads(v)}
            for t, v in c.execute(
                "select t,v from frames where kind=? and substr(t,1,10)=? order by t",
                (kind, day),
            )
        ]


def record(t, kind, entry):
    if not trading(t) or not entry.get("data"):
        return
    buckets = defaultdict(list)
    for r in entry["data"]:
        stamp = r.get("f124")
        if not isinstance(stamp, (int, float)) or not isinstance(
            r.get("f62"), (int, float)
        ):
            continue
        tick = datetime.fromtimestamp(stamp, TZ)
        if not 0 <= (t - tick).total_seconds() < 120 or not trading(tick):
            continue
        buckets[tick.strftime("%Y-%m-%d %H:%M")].append(
            [r["f12"], r["f14"], r["f62"], r.get("f2")]
        )
    if not buckets:
        return
    minute, rows = max(buckets.items(), key=lambda item: (len(item[1]), item[0]))
    with db() as c:
        c.execute(
            "insert or ignore into frames values(?,?,?)",
            (minute, kind, json.dumps(rows, ensure_ascii=False)),
        )
        c.execute(
            "delete from frames where t<?",
            ((t.date() - timedelta(days=13)).isoformat(),),
        )

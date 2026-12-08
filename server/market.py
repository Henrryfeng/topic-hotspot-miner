import hashlib
import json
import math
import re
import statistics
import time
from datetime import datetime
from urllib.parse import urlencode

from . import core
from .core import TZ, cached, db, frames, http, memory, now

NOISE = re.compile(
    "融资融券|沪股通|深股通|MSCI|富时|标普|HS300|中证\\d+|上证\\d+|深证\\d+|深成\\d*|创业板综|创业成份|创业\\d+|科创\\d+|大盘[股成长价值]|中盘[股成长价值]|小盘[股成长价值]|微盘股|风格|机构重仓|基金|养老金|标准普尔|百元股|低价股|高价股|股价|昨日|高振幅|破净|破发|ST股|B股|AB股|AH股|回购|中报|季报|年报|预盈|预增|预亏|预减|可转债",
    re.I,
)
FIELDS = "f1,f2,f3,f6,f8,f12,f13,f14,f18,f20,f24,f62,f66,f100,f104,f105,f109,f124,f128,f136,f152,f160,f164,f165,f174"
HOSTS = ["push2.eastmoney.com", "push2delay.eastmoney.com"]
STOCKS = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81"


def checked(value, pattern):
    if not re.fullmatch(pattern, value):
        raise ValueError("参数无效")
    return value


def source(candidates):
    for name, load in candidates:
        try:
            data = load()
            if data is not None:
                return data, name, None
        except (ValueError, OSError, TypeError, KeyError, IndexError):
            pass
    raise ValueError("公共源未返回可用数据")


def rows(j):
    r = j["data"]["diff"]
    if not r:
        raise ValueError("缺少行情")
    return list(r.values()) if isinstance(r, dict) else r


def clist(fs, n=1000, order=1, full=False):
    params = dict(
        pn=1, pz=n, po=order, np=1, fltt=2, invt=2, fid="f62", fs=fs, fields=FIELDS
    )

    def mirror():
        response = http(
            "https://data.eastmoney.com/dataapi/bkzj/getbkzj",
            {"key": FIELDS, "code": fs},
        )
        r = rows(response)
        if len(r) < response["data"]["total"]:
            raise ValueError("备用源横截面不完整")
        for d in r:
            for f in ("f2", "f18", "f3", "f8", "f24", "f109", "f136", "f160", "f165"):
                if isinstance(d.get(f), (float, int)):
                    d[f] /= 10 ** d.get("f1" if f in ("f2", "f18") else "f152", 2)
        return r

    def primary(host):
        j = http("https://" + host + "/api/qt/clist/get", params)
        out = rows(j)
        if full and len(out) < j["data"]["total"]:
            raise ValueError("截断")
        return out

    r, s, _ = source(
        [(h, lambda h=h: primary(h)) for h in HOSTS] + [("data.eastmoney.com", mirror)]
    )
    r = [d for d in r if d.get("f12") and isinstance(d.get("f62"), (int, float))]
    if not r:
        raise ValueError("资金数据为空")
    r.sort(key=lambda d: d["f62"], reverse=bool(order))
    stamp = max(
        (d.get("f124") or 0 for d in r if isinstance(d.get("f124"), int)), default=0
    )
    return r[:n], s, datetime.fromtimestamp(stamp, TZ).isoformat() if stamp else None


def score_rows(rows, previous):
    last = {r["f12"]: r for r in previous}
    scores = [0.0] * len(rows)

    def number(v):
        return v if isinstance(v, (int, float)) else 0

    def factors(d):
        up, down = number(d.get("f104")), number(d.get("f105"))
        prior = last.get(d["f12"], {})
        elapsed = number(d.get("f124")) - number(prior.get("f124"))
        delta = d["f62"] - prior["f62"] if 0 < elapsed <= 180 else 0
        return [
            number(d.get("f3")),
            d["f62"] / max(1, number(d.get("f6"))),
            up / max(1, up + down),
            delta,
        ]

    for col, weight in zip(zip(*(factors(d) for d in rows)), (0.35, 0.35, 0.2, 0.1)):
        ordered = sorted(col)
        n = len(col) - 1
        lo, hi = ordered[int(0.025 * n)], ordered[math.ceil(0.975 * n)]
        v = [min(hi, max(lo, x)) for x in col]
        mean = statistics.mean(v)
        std = statistics.pstdev(v) or 1
        for i, x in enumerate(v):
            scores[i] += weight * min(3, max(-3, (x - mean) / std))
    for d, score in zip(rows, scores):
        d.update(strength=round(score, 4), scoreVersion=2)


def boards(kind):
    checked(kind, "concept|industry")

    def load():
        r, s, t = clist("m:90+t:" + ("3" if kind == "concept" else "2"), full=True)
        previous = (memory.get("boards:" + kind) or {}).get("data", [])
        score_rows(r, previous)
        return r, s, t

    entry = cached("boards:" + kind, 60, load)
    if entry["data"] and not entry["data"][0].get("scoreVersion"):
        rows = [dict(d) for d in entry["data"]]
        score_rows(rows, [])
        entry = {**entry, "data": rows}
    return entry


def rotation(kind):
    checked(kind, "concept|industry")

    def load():
        entry = boards(kind)
        if not entry["data"] or entry["status"] == "降级缓存":
            raise ValueError("板块源降级")
        return (
            {r["f12"]: [r.get("f164"), r.get("f174")] for r in entry["data"]},
            entry["source"],
            entry["time"],
        )

    return cached("rotation:" + kind, 900, load)


def stockid(code):
    checked(code, r"(BK\d{4,5}|\d{6})")
    return (
        "90."
        if code.startswith("BK")
        else "1."
        if code.startswith(("6", "900"))
        else "0."
    ) + code


def series(code, kind):
    secid = stockid(code)
    urls = {
        "trend": ("trends2/get", "trends", dict(ndays=1, iscr=0)),
        "kline": ("kline/get", "klines", dict(klt=101, fqt=1, lmt=520, end=20500101)),
        "flow": ("fflow/kline/get", "klines", dict(klt=1, lmt=0)),
    }
    path, field, args = urls[kind]
    params = dict(
        ut="fa5fd1943c7b386f172d6893dbfba10b",
        secid=secid,
        fields1="f1,f2,f3,f7",
        fields2=",".join("f" + str(n) for n in range(51, 66 if kind == "flow" else 62)),
        **args,
    )

    def load(h):
        arr = http("https://" + h + "/api/qt/stock/" + path, params)["data"][field]
        if not arr:
            raise ValueError()
        return arr

    def load_series():
        candidates = [
            (h, lambda h=h: load(h)) for h in [*HOSTS, "push2his.eastmoney.com"]
        ]
        if kind == "trend" and code.isdigit():
            candidates.append(("腾讯分时", lambda: tencent_minutes(code)))
        if kind == "trend" and code.startswith("BK"):

            def recorded():
                with db() as con:
                    day = con.execute(
                        "select max(substr(t,1,10)) from frames"
                    ).fetchone()[0]
                if not day:
                    return None
                for k in ("concept", "industry"):
                    result = []
                    for frame in frames(k, day):
                        row = next(
                            (
                                r
                                for r in frame["rows"]
                                if r[0] == code
                                and len(r) > 3
                                and isinstance(r[3], (int, float))
                            ),
                            None,
                        )
                        if row:
                            result.append(f"{frame['time']},{row[3]},{row[3]}")
                    if result:
                        return result

            candidates.append(("本地分钟实录", recorded))
        data, provider, _ = source(candidates)
        return data, provider, data[-1].split(",")[0]

    return cached(kind + ":" + code, 900 if kind == "kline" else 45, load_series)


def tencent_minutes(code):
    symbol = (
        "sh"
        if stockid(code).startswith("1.")
        else "bj"
        if code.startswith(("4", "8", "92"))
        else "sz"
    ) + code
    data = http(
        "https://web.ifzq.gtimg.cn/appstock/app/minute/query", {"code": symbol}
    )["data"][symbol]["data"]
    day = datetime.strptime(data["date"], "%Y%m%d").date().isoformat()
    previous = 0
    rows = []
    for line in data["data"]:
        minute, price, lots, amount, *extra = line.split()
        lots = int(lots)
        if lots < previous:
            raise ValueError()
        avg = float(amount) / (lots * 100) if lots else price
        rows.append(
            f"{day} {minute[:2]}:{minute[2:]},{price},{price},,,{lots - previous},{amount},{avg}"
        )
        previous = lots
    return rows or None


def members(code):
    checked(code, r"BK\d{4,5}")
    return cached("members:" + code, 60, lambda: clist("b:" + code, 10))


def top(direction):
    checked(direction, "in|out")

    def load():
        desc = direction == "in"

        def archive():
            q = dict(
                reportName="RPT_DMSK_TS_STOCKNEW",
                columns="SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE,CHANGE_RATE,CLOSE_PRICE,PRIME_INFLOW",
                source="WEB",
                client="WEB",
                sortColumns="PRIME_INFLOW",
                sortTypes="-1" if desc else "1",
                pageSize=50,
                p=1,
            )
            data = http("https://datacenter-web.eastmoney.com/api/data/v1/get", q)[
                "result"
            ]["data"]
            if len(data) != 50 or len({r["TRADE_DATE"] for r in data}) != 1:
                raise ValueError("截面不完整")
            return [
                dict(
                    f12=r["SECURITY_CODE"],
                    f14=r["SECURITY_NAME_ABBR"],
                    f2=r["CLOSE_PRICE"],
                    f3=r["CHANGE_RATE"],
                    f62=r["PRIME_INFLOW"],
                    day=r["TRADE_DATE"][:10],
                )
                for r in data
            ]

        def live(h):
            params = dict(
                pn=1,
                pz=50,
                po=int(desc),
                np=1,
                fltt=2,
                invt=2,
                fid="f62",
                fs="m:0+t:6,m:1+t:2,m:0+t:80,m:1+t:23",
                fields=FIELDS,
            )
            data = rows(http("https://" + h + "/api/qt/clist/get", params))
            if len(data) != 50 or any(
                not re.fullmatch(r"(?:00|30|60|68)\d{4}", r["f12"]) for r in data
            ):
                raise ValueError()
            return data

        from .core import trading

        candidates = [(h, lambda h=h: live(h)) for h in HOSTS]
        dc = ("东财数据中心 · 日终", archive)
        candidates = candidates + [dc] if trading() else [dc] + candidates
        rows_, provider, _ = source(candidates)
        return rows_, provider, rows_[0].get("day")

    return cached("stock-ranking:" + direction, 600, load)


def quotes(ids):
    if not ids:
        return [], "东方财富", None
    q = dict(secids=",".join(ids), fields=FIELDS, fltt=2, invt=2)

    def complete(data):
        if {x.get("f12") for x in data} != {i.split(".")[1] for i in ids}:
            raise ValueError("批量行情不完整")
        return data

    data, provider, _ = source(
        [
            (
                h,
                lambda h=h: complete(
                    rows(http("https://" + h + "/api/qt/ulist.np/get", q))
                ),
            )
            for h in HOSTS
        ]
        + [("腾讯行情", lambda: complete(tencent(ids)))]
    )
    times = [
        d["f124"] for d in data if isinstance(d.get("f124"), int) and d["f124"] > 0
    ]
    return (
        data,
        provider,
        datetime.fromtimestamp(max(times), TZ).isoformat() if times else None,
    )


def tencent(ids):
    syms = [
        (
            "sh"
            if i.startswith("1.")
            else "sz"
            if not i.split(".")[1].startswith(("8", "4", "92"))
            else "bj"
        )
        + i.split(".")[1]
        for i in ids
    ]
    text = http("https://qt.gtimg.cn/q=" + ",".join(syms), raw=True, encoding="gbk")
    out = []
    for line in text.splitlines():
        v = line.split('"')[1].split("~")
        if len(v) > 32 and v[3]:
            out.append(
                dict(
                    depth={
                        "bid": [[v[i], v[i + 1]] for i in range(9, 19, 2)],
                        "ask": [[v[i], v[i + 1]] for i in range(19, 29, 2)],
                    },
                    f12=v[2],
                    f14=v[1],
                    f2=float(v[3]),
                    f18=float(v[4]),
                    f3=float(v[32]),
                    f124=int(
                        datetime.strptime(v[30], "%Y%m%d%H%M%S")
                        .replace(tzinfo=TZ)
                        .timestamp()
                    ),
                )
            )
    if not out:
        raise ValueError()
    return out


def indices():
    entry = cached(
        "indices",
        600,
        lambda: quotes(["1.000001", "0.399001", "0.399006", "1.000300", "1.000905"]),
    )

    stamps = [
        r["f124"]
        for r in (entry["data"] or [])
        if isinstance(r.get("f124"), int) and r["f124"] > 0
    ]
    if stamps:
        entry = {
            **entry,
            "time": datetime.fromtimestamp(max(stamps), TZ).isoformat(),
            "timeKind": "数据",
        }
    return entry


def ths(code, period, span):
    checked(code, r"\d{6}")
    checked(period, "01|11|21")
    checked(span, "all|last")

    def load():
        text = http(
            f"https://d.10jqka.com.cn/v6/line/bk_{code}/{period}/{span}.js",
            headers={"Referer": "https://q.10jqka.com.cn/"},
            raw=True,
        )
        j = json.loads(text[text.index("{") : text.rindex("}") + 1])
        return j, "同花顺", None

    return cached(f"ths:{code}:{period}:{span}", 900, load)


def news():
    def load():
        p = dict(
            app="CailianpressWeb",
            category="",
            last_time=int(time.time()),
            os="web",
            refresh_type=1,
            rn=30,
            sv="8.4.6",
        )
        p["sign"] = hashlib.md5(
            hashlib.sha1(urlencode(p).encode()).hexdigest().encode()
        ).hexdigest()
        r = http(
            "https://www.cls.cn/v1/roll/get_roll_list",
            p,
            headers={"Referer": "https://www.cls.cn/telegraph"},
        )["data"]["roll_data"]
        out = [
            dict(
                id=str(x["id"]),
                title=x.get("title", ""),
                text=re.sub("<[^>]*>", "", x["content"]),
                time=datetime.fromtimestamp(x["ctime"], TZ).isoformat(),
                level=x.get("level"),
            )
            for x in r
            if x.get("content")
        ]
        if not out:
            raise ValueError()
        return out, "财联社", out[0]["time"]

    return cached("news", 90, load)


def trade_day():
    day = now().date().isoformat()
    return max(
        x
        for x in core.DAYS
        if x <= day and (x != day or now().strftime("%H:%M") >= "09:30")
    )


def pool(side):
    checked(side, "up|down")

    def load():
        day = trade_day()
        url = "https://push2ex.eastmoney.com/" + (
            "getTopicZTPool" if side == "up" else "getTopicDTPool"
        )
        data = http(
            url,
            dict(
                ut="7eea3edcaed734bea9cbfc24409ed989",
                dpt="wz.ztzt",
                Pageindex=0,
                pagesize=10000,
                sort="fbt:asc" if side == "up" else "fund:asc",
                date=day.replace("-", ""),
            ),
        )["data"]
        if data.get("tc", 0) > len(data["pool"]):
            raise ValueError("涨跌停池数据不完整")
        return data["pool"], "东方财富涨跌停池", day

    return cached("pool-v2:" + side, 90, load)


def dragon(days=5):
    if days not in (1, 3, 5, 10):
        raise ValueError("支持 1、3、5、10 个交易日")

    def load():
        dates = sorted(x for x in core.DAYS if x <= trade_day())
        filt = f"(TRADE_DATE>='{dates[-days]}')(TRADE_DATE<='{dates[-1]}')"
        params = dict(
            reportName="RPT_DAILYBILLBOARD_DETAILSNEW",
            columns="TRADE_DATE,SECURITY_CODE,SECURITY_NAME_ABBR,EXPLANATION,BILLBOARD_NET_AMT",
            filter=filt,
            pageSize=500,
            sortColumns="TRADE_DATE,SECURITY_CODE",
            sortTypes="-1,1",
        )
        url = "https://datacenter-web.eastmoney.com/api/data/v1/get"
        first = http(url, {**params, "pageNumber": 1})["result"]
        out = list(first["data"])
        for page in range(2, int(first["pages"]) + 1):
            out.extend(http(url, {**params, "pageNumber": page})["result"]["data"])
        return out, "东财数据中心", dates[-1]

    return cached("dragon" if days == 5 else "dragon:" + str(days), 900, load)

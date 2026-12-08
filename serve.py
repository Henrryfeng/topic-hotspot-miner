"""Local single-process A-share dashboard."""

import argparse
import json
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from server import core as c
from server import intelligence as ai
from server import market as m


def health():
    with c.db() as db:
        entries = {
            k[6:]: dict(source=source, time=stamp, status=state)
            for k, source, stamp, state in db.execute(
                "select k,json_extract(v, '$.source'),json_extract(v, '$.time'),json_extract(v, '$.status') from kv where k like 'cache:%'"
            )
        }
    return dict(
        session=c.session(),
        trading=c.trading(),
        time=c.now().isoformat(),
        calendarThrough=max(c.DAYS),
        openDates=sorted(d for d in c.DAYS if d >= c.now().date().isoformat())[:10],
        sources={**entries, **c.status},
        quota=ai.quota(),
        newsAuto=c.get("news-auto", False),
        deepseek=bool(ai.secret("DEEPSEEK_API_KEY")),
        mx=bool(ai.secret("MX_APIKEY")),
    )


def read(path, q):
    kind = q.get("kind", "concept")
    code = q.get("code", "")
    if path == "health":
        return health()
    if path == "boards":
        return m.boards(kind)
    if path == "rotation":
        return m.rotation(kind)
    if path == "members":
        return m.members(code)
    if path in ("trend", "kline", "flow"):
        return m.series(code, path)
    if path == "top":
        return m.top(q.get("direction", "in"))
    if path == "indices":
        return m.indices()
    if path == "news":
        return ai.analyzed()
    if path == "report":
        day = q.get("day", c.now().date().isoformat())
        return dict(
            opening=c.get("opening:" + day, []), closing=c.get("report:" + day, {})
        )
    if path == "pool":
        return m.pool(q.get("side", "up"))
    if path == "dragon":
        return m.dragon(int(q.get("days", "5")))
    if path == "ths":
        return m.ths(code, q.get("period", "01"), q.get("span", "all"))
    if path == "depth":

        def depth():
            row = m.tencent([m.stockid(code)])[0]
            return (
                row["depth"],
                "腾讯五档",
                c.datetime.fromtimestamp(row["f124"], c.TZ).isoformat(),
            )

        return c.cached("depth:" + code, 60, depth)
    if path == "portfolio":
        from server.portfolio import snapshot

        return snapshot()
    if path == "labels":
        with c.db() as con:
            return {
                k[6:]: json.loads(v)
                for k, v in con.execute("select k,v from kv where k like 'label:%'")
            }
    if path == "search":
        term = q.get("q", "").strip()[:20]
        if not term:
            return {"data": []}

        def load():
            j = c.http(
                "https://searchapi.eastmoney.com/api/suggest/get",
                dict(
                    input=term,
                    type=14,
                    count=12,
                    token="D43BF722C8E33BDC906FB84D85E326E8",
                ),
            )
            return (
                [
                    dict(code=x["Code"], name=x["Name"])
                    for x in j["QuotationCodeTable"]["Data"] or []
                    if x.get("SecurityTypeName")
                    in ("沪A", "深A", "京A", "科创板", "创业板")
                    or x.get("Classify") == "AStock"
                ],
                "东财搜索",
                None,
            )

        return c.cached("search:" + term, 600, load)
    if path == "frames":
        with c.db() as db:
            dates = [
                r[0]
                for r in db.execute(
                    "select distinct substr(t,1,10) from frames where kind=? order by 1 desc",
                    (kind,),
                )
            ]
        return dict(
            dates=dates,
            data=c.frames(kind, q.get("day") or (dates[0] if dates else "")),
        )
    raise KeyError()


def change(path, p, key):
    if path == "portfolio":
        return ai.edit(p)
    if path == "cruise":
        c.put("cruise", p.get("enabled") is True)
        return ai.quota()
    if path in ("research", "ai/research"):
        target = str(p.get("target", ""))[:180]
        mode = p.get("mode", "research")
        if mode == "watch":
            return ai.mx(mode, "")
        leaders = (
            ai.mx("leaders", target)
            if mode == "risk"
            and not target[:1].isdigit()
            and not any(target in (r["name"], r["code"]) for r in ai.book())
            else None
        )
        result = ai.mx(mode, target)
        if leaders:
            result = {**result, "leaders": leaders}
        if not result["data"] or not (key or ai.secret("DEEPSEEK_API_KEY")):
            return result
        import hashlib

        cachekey = (
            "interpret:"
            + hashlib.sha256((mode + target + str(result["time"])).encode()).hexdigest()
        )

        def synthesize():
            news = [r for r in ai.analyzed()["data"] if target in str(r)][:8]
            evidence = dict(target=target, primary=result, news=news)
            return (
                ai.reasoning(
                    "依据证据给出简短研判、催化与风险，标出来源及日期。", evidence, key
                ),
                "DeepSeek + 妙想",
                None,
            )

        text = c.cached(cachekey, 1800, synthesize)
        return {**result, "text": text["data"]}
    if path == "news-auto":
        c.put("news-auto", p.get("enabled") is True)
        return {"enabled": c.get("news-auto")}
    if path == "ai/news":
        return ai.analyze(key)
    if path == "ai/chat":
        return ai.chat(p, key)
    if path == "ai/context":
        target = str(p.get("target", ""))[:80]
        if not (key or ai.secret("DEEPSEEK_API_KEY")):
            raise ValueError("未配置 DeepSeek Key")
        return dict(
            news=[x for x in ai.analyzed()["data"] if target in str(x)][:6],
            research=ai.mx("research", target),
        )
    if path == "ai/portfolio":
        from server.review import compare

        kind = m.checked(p["kind"], "watch|holding")
        local = compare(kind)
        rows = local.pop("rows")
        if not (key or ai.secret("DEEPSEEK_API_KEY")):
            return {
                **local,
                "text": local["text"] + "\n未配置 DeepSeek，公告与研报联合研判待启用。",
            }
        evidence = ai.mx(
            "risk" if kind == "holding" else "research",
            "、".join(r["name"] or r["code"] for r in rows),
        )
        return {
            "text": ai.reasoning(
                "逐只分析主线匹配、风险、盈亏及跟踪位"
                if kind == "holding"
                else "按题材热度、资金承接、真实催化排序并解释",
                dict(
                    stocks=rows,
                    news=ai.analyzed()["data"],
                    research=evidence,
                    boards=[
                        (r["f14"], r["f62"])
                        for r in (m.boards("concept")["data"] or [])[:30]
                    ],
                ),
                key,
            )
        }
    raise KeyError()


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path)
        if not self.safehost():
            return self.send_error(403)
        if not path.path.startswith("/api/"):
            if path.path not in (
                "/",
                "/index.html",
                "/app.js",
                "/favicon.ico",
            ) and not (
                path.path.startswith("/assets/")
                and ".." not in self.translate_path(path.path)
                and (c.ROOT / "assets")
                in c.Path(self.translate_path(path.path)).resolve().parents
            ):
                return self.send_error(404)
            return super().do_GET()
        self.api(
            lambda: read(
                path.path[5:], {k: v[-1] for k, v in parse_qs(path.query).items()}
            )
        )

    def safehost(self):
        return self.headers.get("Host") in [
            f"{h}:{self.server.server_port}" for h in ("localhost", "127.0.0.1")
        ]

    def do_POST(self):
        if (
            not self.safehost()
            or self.headers.get("Origin") != "http://" + self.headers["Host"]
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send_error(403)

        def run():
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= 200000:
                raise ValueError("请求大小无效")
            return change(
                urlsplit(self.path).path[5:],
                json.loads(self.rfile.read(n)),
                self.headers.get("Authorization", "").removeprefix("Bearer ").strip(),
            )

        self.api(run)

    def api(self, fn):
        try:
            v = fn()
            code = 200
        except KeyError:
            v = {"error": "接口或参数不存在"}
            code = 400
        except ValueError as exc:
            v = {"error": str(exc)[:120]}
            code = 400
        except Exception as exc:
            v = {"error": "请求暂不可用", "type": type(exc).__name__}
            code = 503
        raw = json.dumps(v, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        try:
            self.wfile.write(raw)
        except OSError:
            pass


def background():
    while True:
        try:
            if c.trading():
                for kind in ("concept", "industry"):
                    m.boards(kind)
                    entry = c.memory.get("boards:" + kind)
                    if entry:
                        c.record(c.now(), kind, entry)
        except Exception as exc:
            c.status["recorder"] = {"status": type(exc).__name__}
        time.sleep(max(1, 60 - time.time() % 60))


def ai_worker():
    while True:
        try:
            c.refresh_calendar()
            ai.cruise()
            if (
                c.trading()
                and c.get("news-auto", False)
                and ai.secret("DEEPSEEK_API_KEY")
            ):
                ai.analyze("", minimum=5)
        except Exception as exc:
            c.status["ai-worker"] = {"status": type(exc).__name__}
        time.sleep(100)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", default=18766, type=int)
    args = p.parse_args()
    server = ThreadingHTTPServer(
        ("127.0.0.1", args.port), partial(Handler, directory=str(c.ROOT))
    )
    Thread(target=background, daemon=True).start()
    Thread(target=ai_worker, daemon=True).start()
    server.serve_forever()

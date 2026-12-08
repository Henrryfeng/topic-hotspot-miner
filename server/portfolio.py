from datetime import datetime

from . import market as m
from .core import TZ, cached, http
from .intelligence import book


def memberships(code):
    def load(host):
        return m.rows(
            http(
                "https://" + host + "/api/qt/slist/get",
                dict(
                    secid=m.stockid(code), spt=3, fields="f12,f14", pn=1, pz=100, fltt=2
                ),
            )
        )

    def f10():
        prefix = (
            "SH"
            if m.stockid(code).startswith("1.")
            else "BJ"
            if code.startswith(("4", "8", "92"))
            else "SZ"
        )
        j = http(
            "https://emweb.securities.eastmoney.com/PC_HSF10/CoreConception/PageAjax",
            {"code": prefix + code},
        )
        rows = [
            {
                "f12": "BK" + str(r["BOARD_CODE"]).zfill(4),
                "f14": r["BOARD_NAME"],
                "precise": str(r.get("IS_PRECISE")) == "1",
            }
            for r in j["ssbk"]
            if r.get("SECURITY_CODE") == code
        ]
        return rows or None

    return cached(
        "membership-core:" + code,
        900,
        lambda: m.source(
            [("东财 F10", f10)] + [(h, lambda h=h: load(h)) for h in m.HOSTS]
        ),
    )


def snapshot():
    from .intelligence import portfolio

    links_by_code = {
        code: memberships(code) for code in sorted({r["code"] for r in book()})
    }
    data = portfolio()
    if not data["data"]:
        return data
    missing = sorted(
        {
            r["code"]
            for r in data["data"]
            if r["quote"] and not isinstance(r["quote"].get("f62"), (float, int))
        }
    )
    if missing:

        def add_flows():
            listed = ",".join('"' + code + '"' for code in missing)
            p = dict(
                reportName="RPT_DMSK_TS_STOCKNEW",
                columns="SECURITY_CODE,TRADE_DATE,PRIME_INFLOW",
                filter=f"(SECURITY_CODE in ({listed}))",
                source="WEB",
                client="WEB",
                pageSize=len(missing),
                p=1,
            )
            rows = http("https://datacenter-web.eastmoney.com/api/data/v1/get", p)[
                "result"
            ]["data"]
            return (
                {r["SECURITY_CODE"]: r for r in rows},
                "东财日终资金",
                max(r["TRADE_DATE"] for r in rows)[:10],
            )

        flows = cached("closing-flow:" + ",".join(missing), 900, add_flows)
        for row in data["data"]:
            flow = (flows["data"] or {}).get(row["code"])
            stamp = row["quote"].get("f124")
            if (
                flow
                and stamp
                and datetime.fromtimestamp(stamp, TZ).date().isoformat()
                == flow["TRADE_DATE"][:10]
            ):
                row["quote"] = {
                    **row["quote"],
                    "f62": flow["PRIME_INFLOW"],
                    "flowTime": flow["TRADE_DATE"][:10],
                }
    bykind = {k: m.boards(k)["data"] or [] for k in ("industry", "concept")}
    index = {}
    for kind, rows in bykind.items():
        ranks = {}
        for f in ("f62", "f164"):
            ranked = sorted(
                (r for r in rows if isinstance(r.get(f), (int, float))),
                key=lambda r: r[f],
                reverse=True,
            )
            ranks[f] = {r["f12"]: i for i, r in enumerate(ranked, 1)}
        for b in rows:
            index[b["f12"]] = dict(
                name=b["f14"],
                kind=kind,
                change=b.get("f3"),
                flow=b.get("f62"),
                today=ranks["f62"].get(b["f12"]),
                five=ranks["f164"].get(b["f12"]),
                strength=b.get("strength"),
            )
    for r in data["data"]:
        ref = links_by_code[r["code"]]
        links = [
            {**index[b["f12"]], "precise": b.get("precise", False)}
            for b in (ref["data"] or [])
            if b["f12"] in index
        ]
        for kind in bykind:
            options = [
                d for d in links if d["kind"] == kind and not m.NOISE.search(d["name"])
            ]
            preferred = next((d for d in options if d["name"] == r["theme"]), None)
            if kind == "concept":
                precise = [d for d in options if d["precise"]]
                aligned = [
                    d
                    for d in precise
                    if any(
                        d["name"] in i["name"] for i in links if i["kind"] == "industry"
                    )
                ]
                options = aligned or precise or options
            r[kind] = preferred or min(
                options, key=lambda d: d["today"] or 9999, default=None
            )
        r["mappingTime"] = ref["time"]
    return data

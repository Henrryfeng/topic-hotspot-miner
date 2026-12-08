"""Evidence used by the local portfolio summary and optional AI interpretation."""

from . import intelligence as ai
from . import market
from .portfolio import snapshot


def compare(kind):
    entry = snapshot()
    assets = [r for r in entry["data"] if r["kind"] == kind]
    if not assets:
        raise ValueError("列表为空")
    sectors = market.boards("concept")["data"] or []

    def value(row, field):
        val = row.get(field)
        return val if isinstance(val, (int, float)) else 0

    def ranks(field):
        ordered = sorted(sectors, key=lambda r: value(r, field))
        return {
            r["f14"]: 100 * i / max(1, len(ordered) - 1) for i, r in enumerate(ordered)
        }

    change, week, amount = map(ranks, ("f3", "f109", "f6"))
    heat = {}
    for r in sectors:
        up, down = value(r, "f104"), value(r, "f105")
        n = r["f14"]
        heat[n] = (
            0.32 * change[n]
            + 0.20 * week[n]
            + 0.26 * amount[n]
            + 0.22 * (100 * up / (up + down) if up + down else 50)
        )
    news = ai.analyzed()["data"]
    flow_pool = [
        abs(r["quote"]["f62"])
        for r in assets
        if isinstance(r["quote"].get("f62"), (int, float))
    ]
    rows = []
    for r in assets:
        q = r["quote"]
        theme = (r.get("concept") or {}).get("name") or r["theme"]
        net = q.get("f62")
        price = q.get("f2")
        cost = r["cost"]
        qty = r["quantity"]
        hits = [
            item
            for item in news
            if any(
                s and s in (item["text"] + " " + str(item.get("themes", [])))
                for s in (r["code"], r["name"], theme)
            )
        ]
        positive = sum(i.get("direction") == "利好" for i in hits)
        negative = sum(i.get("direction") == "利空" for i in hits)
        catalyst = min(1.3, max(0.7, 1 + 0.1 * (positive - negative)))
        flow = None
        if isinstance(net, (int, float)) and flow_pool:
            size = sum(v <= abs(net) for v in flow_pool) / len(flow_pool)
            flow = 0.5 + (0.5 if net > 0 else -0.5 if net < 0 else 0) * size
        score = (
            round(heat[theme] * flow * catalyst, 2)
            if theme in heat and flow is not None
            else None
        )
        rows.append(
            {
                **r,
                "theme": theme,
                "heat": round(heat[theme], 1) if theme in heat else None,
                "score": score,
                "hits": len(hits),
                "positive": positive,
                "negative": negative,
                "pnl": round((price - cost) * qty, 2)
                if isinstance(price, (int, float))
                else None,
            }
        )
    rows.sort(key=lambda r: r["score"] if r["score"] is not None else -1, reverse=True)
    total = sum((r["quote"].get("f2") or 0) * r["quantity"] for r in rows)
    lines = []
    for i, r in enumerate(rows, 1):
        q = r["quote"]
        c = r.get("concept") or {}
        p = q.get("f2")
        name = r["name"] or r["code"]
        lines.append(f"{i}. {name}（{r['code']}） · {r['theme'] or '待映射'}")
        if kind == "holding":
            weight = f"{p * r['quantity'] / total:.1%}" if p and total else "—"
            lines.append(
                f"浮盈亏 {r['pnl'] if r['pnl'] is not None else '—'} 元 · 持仓占比 {weight}"
            )
            if p and r["stop"] and p <= r["stop"]:
                lines.append("已触及记录的止损观察位")
            if p and r["target"] and p >= r["target"]:
                lines.append("已触及记录的目标观察位")
        else:
            lines.append(
                f"机会分 {r['score'] if r['score'] is not None else '待补数据'} · 题材热度 {r['heat'] if r['heat'] is not None else '—'}"
            )
        lines.append(
            f"今日 / 5日资金排名 {c.get('today') or '—'} / {c.get('five') or '—'} · 关联快讯 {r['hits']} 条（已判利好 {r['positive']} / 利空 {r['negative']}）"
        )
        lines.append("")
    if kind == "watch":
        lines.append(
            "机会分 = 题材热度 × 个股净流入在自选池中的方向与分位系数 × 已分级新闻系数。未判方向的快讯按中性系数计入。"
        )
    return {
        "text": "\n".join(lines),
        "source": "本地量价与快讯统计",
        "time": entry["time"],
        "status": entry["status"],
        "rows": rows,
    }

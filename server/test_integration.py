"""Single-flight, quota, persistence, trading-hours and offline regression checks."""

import concurrent.futures
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

from server import core, intelligence, market


class RadarTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.patcher = patch.object(core, "STORE", Path(folder.name))
        self.patcher.start()
        self.addCleanup(self.patcher.stop)
        with core.db() as c:
            c.executescript(
                "create table kv(k text primary key,v text);create table quota(day text,pool text,n integer,primary key(day,pool));create table frames(t text,kind text,v text,primary key(t,kind));"
            )
        core.memory.clear()
        core.failures.clear()
        self.t = datetime(2026, 12, 8, 10, 0, tzinfo=core.TZ)

    def test_market_hours_and_capture(self):
        for hour, minute, expected in [
            (9, 15, "盘前"),
            (9, 30, "上午盘中"),
            (11, 30, "午休"),
            (13, 0, "下午盘中"),
            (15, 0, "收盘"),
        ]:
            self.assertEqual(
                core.session(self.t.replace(hour=hour, minute=minute)), expected
            )
        self.assertEqual(core.session(self.t.replace(day=6)), "非交易日")
        e = {
            "data": [
                dict(f12="BK0001", f14="校验", f62=100, f2=10, f124=self.t.timestamp())
            ]
        }
        core.record(self.t, "concept", e)
        core.record(self.t, "concept", e)
        core.record(self.t.replace(hour=12), "concept", e)
        self.assertEqual(len(core.frames("concept", "2026-12-08")), 1)

    def test_single_flight_and_offline_restart(self):
        calls = []

        def load():
            calls.append(1)
            time.sleep(0.04)
            return [1], "test", "2026-12-08 10:00"

        with patch.object(core, "now", return_value=self.t):
            with concurrent.futures.ThreadPoolExecutor(12) as pool:
                out = list(
                    pool.map(lambda _: core.cached("check", 45, load), range(24))
                )
        self.assertEqual(len(calls), 1)
        self.assertTrue(all(r["data"] == [1] for r in out))
        core.memory.clear()
        with patch.object(core, "now", return_value=self.t.replace(minute=2)):

            def down():
                raise OSError()

            result = core.cached("check", 45, down)
            self.assertEqual(result["status"], "降级缓存")
            self.assertEqual(result["data"], [1])

    def test_quota_reservation(self):
        with core.db() as c:
            c.execute(
                "insert into quota values(?,?,?)",
                (core.now().date().isoformat(), "auto", 199),
            )

        def reserve(_):
            try:
                intelligence.reserve("auto")
                return 1
            except ValueError:
                return 0

        with concurrent.futures.ThreadPoolExecutor(8) as pool:
            self.assertEqual(sum(pool.map(reserve, range(16))), 1)
        self.assertEqual(intelligence.quota()["remaining"], 100)
        for _ in range(100):
            intelligence.reserve("manual")
        with self.assertRaises(ValueError):
            intelligence.reserve("manual")

    def test_book_batch_and_pnl(self):
        intelligence.edit(
            dict(code="600519", name="贵州茅台", kind="holding", cost=100, quantity=10)
        )
        intelligence.edit(dict(code="000001", name="平安银行", kind="watch"))

        def quotes(ids):
            self.assertEqual(set(ids), {"1.600519", "0.000001"})
            return (
                [
                    dict(f12="600519", f2=110, f18=108),
                    dict(f12="000001", f2=12, f18=11),
                ],
                "test",
                None,
            )

        with patch.object(market, "quotes", side_effect=quotes) as batch:
            first = intelligence.portfolio()["data"]
            core.memory.clear()
            self.assertEqual(intelligence.portfolio()["data"], first)
            batch.assert_called_once()
        h = first[0]
        self.assertEqual((h["quote"]["f2"] - h["cost"]) * h["quantity"], 100)
        self.assertEqual((h["quote"]["f2"] - h["quote"]["f18"]) * h["quantity"], 20)

    def test_cruise_schedule(self):
        clock = self.t
        rows = [dict(f12=str(i), f14="测试" + str(i), f164=10 - i) for i in range(5)]
        result = {"data": [{"title": "测试记录"}], "time": "2026-12-08"}
        with (
            patch.object(intelligence, "now", side_effect=lambda: clock),
            patch.object(intelligence, "secret", return_value=""),
            patch.object(market, "boards", return_value={"data": rows}),
            patch.object(intelligence, "mx", return_value=result) as mx,
        ):
            for minute in range(15, 29):
                clock = self.t.replace(hour=9, minute=minute)
                intelligence.cruise()
            self.assertEqual(mx.call_count, 4)
            clock = self.t.replace(hour=12, minute=5)
            intelligence.cruise()
            self.assertEqual(mx.call_count, 4)
            holding = dict(
                kind="holding",
                name="测试持仓",
                code="600519",
                theme="",
                quote=dict(f3=4, f124=self.t.timestamp()),
            )
            clock = self.t
            with patch.object(
                intelligence, "portfolio", return_value={"data": [holding]}
            ):
                intelligence.cruise()
                self.assertEqual(mx.call_args.args, ("research", "测试持仓", "auto"))
            for minute in range(5, 29, 2):
                clock = self.t.replace(hour=15, minute=minute)
                intelligence.cruise()
            self.assertEqual(len(core.get("report:2026-12-08")["rows"]), 10)

    def test_news_dedup(self):
        rows = [dict(id=str(i), text="校验", time="2026-12-08") for i in range(6)]
        resp = {
            "items": [
                dict(
                    id=r["id"],
                    grade="B",
                    direction="中性",
                    themes=[],
                    summary="校验",
                    resonance="未知",
                )
                for r in rows
            ]
        }
        with (
            patch.object(intelligence, "bulletins", return_value={"data": rows}),
            patch.object(market, "boards", return_value={"data": []}),
            patch.object(
                intelligence, "reasoning", return_value=core.json.dumps(resp)
            ) as reason,
        ):
            self.assertEqual(intelligence.analyze("test"), {"count": 6})
            self.assertEqual(intelligence.analyze("test"), {"count": 0})
            reason.assert_called_once()


if __name__ == "__main__":
    unittest.main()

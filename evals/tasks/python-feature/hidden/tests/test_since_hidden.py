import os
import subprocess
import sys
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path

from logstats.parser import read_entries
from logstats.report import summarize

ROOT = Path(__file__).resolve().parent.parent

LOG = """\
2026-02-28T22:10:00 INFO api: started
2026-03-01T08:00:00 INFO api: GET /orders 200
2026-03-01T09:30:12 WARN payments: retrying charge for order 1180
2026-03-01T23:59:59 ERROR payments: card declined for order 1181
garbage
2026-03-02T00:00:00 INFO api: GET /orders 200
2026-03-02T10:45:00 ERROR api: timeout calling inventory
2026-03-03T07:05:30 DEBUG inventory: cache warmed
2026-03-03T18:20:00 ERROR payments: card declined for order 1199
"""


def log_file(test_case):
    handle = tempfile.NamedTemporaryFile("w", suffix=".log", delete=False, encoding="utf-8")
    handle.write(LOG)
    handle.close()
    test_case.addCleanup(os.unlink, handle.name)
    return handle.name


def cli(*args):
    return subprocess.run(
        [sys.executable, "-m", "logstats", *args], cwd=ROOT, capture_output=True, text=True, timeout=30
    )


class SinceApiHiddenTest(unittest.TestCase):
    def setUp(self):
        self.entries, _ = read_entries(log_file(self))

    def test_since_is_inclusive_by_entry_date(self):
        summary = summarize(self.entries, since=date(2026, 3, 2))
        self.assertEqual(summary["total"], 4)
        self.assertEqual(summary["by_level"], {"DEBUG": 1, "INFO": 1, "ERROR": 2})
        self.assertEqual(summary["by_service"], {"api": 2, "inventory": 1, "payments": 1})
        self.assertEqual(summary["first"], datetime(2026, 3, 2, 0, 0, 0))
        self.assertEqual(summary["last"], datetime(2026, 3, 3, 18, 20))

    def test_since_combines_with_level(self):
        summary = summarize(self.entries, level="ERROR", since=date(2026, 3, 1))
        self.assertEqual(summary["total"], 3)
        self.assertEqual(summary["first"], datetime(2026, 3, 1, 23, 59, 59))

    def test_no_since_keeps_everything(self):
        self.assertEqual(summarize(self.entries, since=None)["total"], 8)
        self.assertEqual(summarize(self.entries, since=date(2020, 1, 1))["total"], 8)

    def test_since_after_every_entry(self):
        summary = summarize(self.entries, since=date(2026, 4, 1))
        self.assertEqual(summary["total"], 0)
        self.assertIsNone(summary["first"])
        self.assertEqual(summary["by_level"], {})


class SinceCliHiddenTest(unittest.TestCase):
    def test_summary_since(self):
        result = cli("summary", log_file(self), "--since", "2026-03-02")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("Entries: 4\nFrom: 2026-03-02 00:00:00\n"), result.stdout)

    def test_since_with_level_in_either_order(self):
        path = log_file(self)
        first = cli("summary", path, "--since", "2026-03-01", "--level", "ERROR")
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertTrue(first.stdout.startswith("Entries: 3\n"), first.stdout)
        second = cli("summary", path, "--level", "ERROR", "--since", "2026-03-03")
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertTrue(second.stdout.startswith("Entries: 1\n"), second.stdout)

    def test_since_after_every_entry(self):
        result = cli("summary", log_file(self), "--since", "2026-04-01")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(result.stdout.startswith("Entries: 0\n"), result.stdout)

    def test_invalid_dates_are_usage_errors(self):
        path = log_file(self)
        for bad in ["2026-02-30", "yesterday", "03/02/2026", "2026-13-01", ""]:
            with self.subTest(bad=bad):
                result = cli("summary", path, "--since", bad)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertEqual(result.stdout, "")
                if bad:
                    self.assertIn(bad, result.stderr)


if __name__ == "__main__":
    unittest.main()

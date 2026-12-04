import unittest
from datetime import datetime

from helpers import write_log
from logstats.parser import read_entries
from logstats.report import errors, format_summary, summarize


class SummarizeTest(unittest.TestCase):
    def setUp(self):
        self.entries, _ = read_entries(write_log(self))

    def test_counts_everything(self):
        summary = summarize(self.entries)
        self.assertEqual(summary["total"], 8)
        self.assertEqual(summary["by_level"], {"DEBUG": 1, "INFO": 3, "WARN": 1, "ERROR": 3})
        self.assertEqual(summary["by_service"], {"api": 4, "inventory": 1, "payments": 3})
        self.assertEqual(summary["first"], datetime(2026, 2, 28, 22, 10))
        self.assertEqual(summary["last"], datetime(2026, 3, 3, 18, 20))

    def test_filters_by_level(self):
        summary = summarize(self.entries, level="ERROR")
        self.assertEqual(summary["total"], 3)
        self.assertEqual(summary["by_service"], {"api": 1, "payments": 2})

    def test_empty(self):
        summary = summarize([])
        self.assertEqual(summary["total"], 0)
        self.assertIsNone(summary["first"])

    def test_format(self):
        text = format_summary(summarize(self.entries, level="WARN"), skipped=1)
        self.assertEqual(
            text,
            "Entries: 1\n"
            "From: 2026-03-01 09:30:12\n"
            "To: 2026-03-01 09:30:12\n"
            "By level:\n"
            "  WARN: 1\n"
            "By service:\n"
            "  payments: 1\n"
            "Skipped lines: 1",
        )


class ErrorsTest(unittest.TestCase):
    def test_filters_by_service(self):
        entries, _ = read_entries(write_log(self))
        self.assertEqual(len(errors(entries)), 3)
        self.assertEqual([e.service for e in errors(entries, service="api")], ["api"])


if __name__ == "__main__":
    unittest.main()
